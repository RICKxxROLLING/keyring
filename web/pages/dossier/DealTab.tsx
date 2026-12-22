import { useEffect, useRef, useState, type ReactElement } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiClientError, apiDelete, apiGet, apiPut } from "../../lib/api";
import { useDossier } from "../../lib/dossier-context";
import { formatCents } from "../../lib/format";
import { Button } from "../../components/Button";
import { Field, Select, Spinner } from "../../components/Form";
import { hero } from "../../components/KeyGlyph";
import { MoneyInput, NumericInput } from "../../components/NumericInput";
import {
  analyzeDeal,
  buildCosts,
  expandBuild,
  MAX_STORIES,
  MAX_UNITS,
  storyFactor,
  unitsToProfit,
  estimateClosingCosts,
  FLOOD_ZONE_ANNUAL_CENTS,
  maxPriceForCashFlow,
  rentNeededForCashFlow,
  cashFlowWithGrowth,
  profitAfterForgone,
  sblocStanding,
  type DealAnalysis,
  type DealInputs,
  type DealScenario,
  type SblocStanding,
  type ScenarioResult,
  type UnitsToProfit,
} from "../../../shared/deal-analysis";
import { ratesForZip } from "../../../shared/local-rates";
import { applyOverrides, diffInputs, type DealOverrides } from "../../../shared/deal-compare";
import { Derived, Grid, Money, Note, Panel, Stat, Td, Th } from "./DealFurniture";
import { NumberSliders } from "./DealSliders";
import { StressTest } from "./DealStress";
import { PlanComparison, PlanSwitch, type PlanB } from "./DealPlans";
import { UtilityEstimator } from "./UtilityEstimator";
import { LeaveGuard } from "../../components/LeaveGuard";
import { useEntityEvents } from "../../lib/realtime";
import { resolveUtilities } from "../../../shared/utility-estimate";

interface DealPayload {
  inputs: DealInputs;
  scenario: DealScenario;
  version: number;
  saved: boolean;
  analysis: DealAnalysis;
  variant: VariantPayload | null;
}

interface VariantPayload {
  label: string;
  overrides: DealOverrides;
  version: number;
}


/**
 * Will this one make money?
 *
 * Laid out as the original analyzer was, because that shape is right for the
 * task: assumptions down the left, consequences down the right, so you change a
 * number and watch the answer move without either column jumping. On a phone
 * the two stack and the answers come FIRST — you open this to see where you
 * stand, not to fill in a form.
 *
 * Everything recomputes locally on each keystroke. It is pure arithmetic on
 * data already in the browser, so a round trip to see what half a point of
 * interest does would be the wrong shape entirely. The server recomputes
 * independently on save, and its copy is the one of record.
 */
export function DealTab(): ReactElement {
  const dossier = useDossier();
  const propertyId = dossier.property.id;
  const color = dossier.property.heroColor;
  const queryClient = useQueryClient();

  const saved = useQuery({
    queryKey: ["deal", propertyId],
    queryFn: () => apiGet<DealPayload>(`/api/properties/${propertyId}/deal`),
  });

  const [planA, setPlanA] = useState<DealInputs | null>(null);
  const [scenario, setScenario] = useState<DealScenario>("financed");
  const [version, setVersion] = useState(0);
  /**
   * Plan B, if there is one. Stored as overrides of A — see
   * shared/deal-compare.ts for why that and not a second copy.
   */
  const [planB, setPlanB] = useState<PlanB | null>(null);
  const [planBVersion, setPlanBVersion] = useState(0);
  const [editing, setEditing] = useState<"a" | "b">("a");
  const overwrite = useRef(false);
  /**
   * What the server holds, as last loaded or saved, to tell whether the page
   * has changes that would be lost. The numbers recompute as you type, which
   * makes unsaved edits look exactly like saved ones; this is what tells them
   * apart.
   */
  const [baseline, setBaseline] = useState<string | null>(null);

  /** Put the page on what the server holds, both plans, dropping local edits. */
  function adopt(data: DealPayload): void {
    setPlanA(data.inputs);
    setScenario(data.scenario);
    setVersion(data.version);
    setPlanB(data.variant ? { label: data.variant.label, overrides: data.variant.overrides } : null);
    setPlanBVersion(data.variant?.version ?? 0);
    if (!data.variant) setEditing("a");
    setBaseline(snapshot(data.inputs, data.scenario, data.variant));
  }

  useEffect(() => {
    if (saved.data && planA === null) adopt(saved.data);
  }, [saved.data, planA]);

  const save = useMutation({
    // Called with the snapshot of what is being sent, so that edits made while
    // the save is in flight still count as unsaved afterwards.
    mutationFn: async (_sent: string) => {
      const a = await apiPut<DealPayload>(`/api/properties/${propertyId}/deal`, {
        ...planA,
        scenario,
        // Always sent, 0 included: two people opening a prospect nobody has
        // saved yet both hold version 0, and the second save must be told
        // about the first rather than silently replace it.
        expectedVersion: version,
      });
      // A is saved now, whatever happens to B. Take its new version at once:
      // left for onSuccess, a failure saving B would strand the page on A's
      // old version, and every later save would be refused as a conflict.
      setVersion(a.version);
      const b = planB
        ? await apiPut<VariantPayload>(`/api/properties/${propertyId}/deal/variant`, {
            label: planB.label.trim() || "Plan B",
            overrides: planB.overrides,
            expectedVersion: planBVersion,
          })
        : null;
      return { a, b };
    },
    onSuccess: ({ b }, sent) => {
      if (b) setPlanBVersion(b.version);
      setBaseline(sent);
      setRemote("none");
      void queryClient.invalidateQueries({ queryKey: ["deal", propertyId] });
    },
  });

  const removeB = useMutation({
    mutationFn: async () => {
      // Never saved: nothing on the server to remove.
      if (planBVersion > 0) await apiDelete(`/api/properties/${propertyId}/deal/variant`);
    },
    onSuccess: () => {
      setPlanB(null);
      setPlanBVersion(0);
      setEditing("a");
      void queryClient.invalidateQueries({ queryKey: ["deal", propertyId] });
    },
  });

  /**
   * After a conflict: take what is on the server now. Their numbers replace
   * the ones on screen.
   */
  async function loadLatest(): Promise<void> {
    const { data } = await saved.refetch();
    if (data) adopt(data);
    save.reset();
  }

  /**
   * After a conflict: save what is on screen over theirs. Takes the server's
   * current versions first, so the save goes through as a deliberate
   * overwrite, both plans together.
   */
  async function saveMineAnyway(): Promise<void> {
    const { data } = await saved.refetch();
    if (!data) return;
    setVersion(data.version);
    setPlanBVersion(data.variant?.version ?? 0);
    overwrite.current = true;
  }
  // The versions above land on the next render; save from there, not here,
  // or the save would still carry the stale ones.
  useEffect(() => {
    if (overwrite.current) {
      overwrite.current = false;
      save.mutate(current);
    }
  });

  const conflict = save.error instanceof ApiClientError && save.error.status === 409;
  const current = planA ? snapshot(planA, scenario, planB) : "";
  const dirty = baseline !== null && current !== baseline;

  /*
   * Someone else saving. Any change to this property refetches the analysis;
   * if the server then holds a newer version than the page, the page either
   * takes it (nothing unsaved here to lose) or says so (there is), rather than
   * leaving it to the next save to find out.
   */
  const [remote, setRemote] = useState<"none" | "loaded" | "waiting">("none");
  useEntityEvents((e) => {
    if (e.propertyId === propertyId && e.entityType === "property") {
      void queryClient.invalidateQueries({ queryKey: ["deal", propertyId] });
    }
  });
  useEffect(() => {
    const data = saved.data;
    if (!data || planA === null || save.isPending) return;
    const serverB = data.variant?.version ?? 0;
    const newer = data.version > version || serverB > planBVersion || (serverB === 0 && planBVersion > 0);
    if (!newer) return;
    if (dirty) {
      setRemote("waiting");
    } else {
      adopt(data);
      setRemote("loaded");
    }
    // Only a new fetch should trigger this, not every keystroke.
  }, [saved.data]);

  // Leaving the page with unsaved numbers asks first.
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent): void => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  if (saved.isLoading || !planA) return <Spinner />;

  const editingB = editing === "b" && planB !== null;
  /**
   * The plan on screen. Every field below reads from this and writes through
   * patch(), so the whole form edits B without a second copy of the form.
   */
  const inputs: DealInputs = editingB ? applyOverrides(planA, planB.overrides) : planA;

  /**
   * Write to whichever plan is on screen.
   *
   * On B the change is stored as an override, and a field set back to A's own
   * value is un-overridden — B resumes following A for it, rather than staying
   * pinned to a number that merely happens to match today.
   */
  function patch(change: Partial<DealInputs>): void {
    if (editingB) {
      const base = planA!;
      setPlanB((prev) =>
        prev
          ? {
              ...prev,
              overrides: diffInputs(base, { ...applyOverrides(base, prev.overrides), ...change }),
            }
          : prev,
      );
    } else {
      setPlanA((prev) => (prev ? { ...prev, ...change } : prev));
    }
  }

  function set<K extends keyof DealInputs>(key: K, value: DealInputs[K]): void {
    patch({ [key]: value } as Partial<DealInputs>);
  }

  /** The plan on screen as last saved, for the sliders to go back to. */
  const savedInputs = saved.data
    ? editingB
      ? applyOverrides(saved.data.inputs, saved.data.variant?.overrides ?? {})
      : saved.data.inputs
    : null;

  const postalCode = dossier.property.postalCode;
  /**
   * `inputs` is what the form shows and edits; `priced` is what the arithmetic
   * runs on — the same, except that an estimated utilities figure has been
   * worked out for this plan's own layout.
   */
  const priced = resolveUtilities(inputs, postalCode);
  const analysis = analyzeDeal(priced, scenario);
  const r = scenario === "financed" ? analysis.financed : analysis.cash;
  const other = scenario === "financed" ? analysis.cash : analysis.financed;

  // The credit line, when it is paying for the upfront money.
  const onLine = inputs.upfrontFunding === "sbloc";
  const noMortgage = onLine ? "no mortgage" : "all cash";
  const scenarioName = scenario === "financed" ? "financed" : noMortgage;
  const line = onLine
    ? {
        standing: sblocStanding(priced, r.sblocDrawnCents),
        ownCash: analyzeDeal({ ...priced, upfrontFunding: "cash" }, scenario)[scenario],
        rateUp: analyzeDeal({ ...priced, sblocRatePct: priced.sblocRatePct + 2 }, scenario)[scenario],
      }
    : null;

  const breakEven = maxPriceForCashFlow(priced, 0, scenario);
  const plus100 = maxPriceForCashFlow(priced, 100_00, scenario);
  const plus200 = maxPriceForCashFlow(priced, 200_00, scenario);
  const rentNeeded = rentNeededForCashFlow(priced, 0, scenario);

  // Land and build. The analysis runs on the finished project (see expandBuild),
  // so everything below the switch reads the same either way; these are the
  // build's own figures, for the panels only a build has.
  const isBuild = inputs.dealKind === "build";
  const costs = buildCosts(inputs);
  const expanded = expandBuild(priced);
  const units = isBuild ? unitsToProfit(priced, scenario) : null;

  const tone =
    analysis.verdict === "pays_line"
      ? { fg: "var(--best)", bg: "var(--best-fill)", glyph: "★", label: "Rent pays the line too" }
      : analysis.verdict === "profitable"
        ? {
            fg: "var(--ok)",
            bg: "var(--ok-fill)",
            glyph: "✓",
            label: r.sblocDrawnCents > 0 ? "Profitable with growth" : "Profitable",
          }
        : analysis.verdict === "negative"
          ? { fg: "var(--crit)", bg: "var(--crit-fill)", glyph: "✕", label: "Negative" }
          : { fg: "var(--warn)", bg: "var(--warn-fill)", glyph: "!", label: "Marginal" };

  const coastal = inputs.insuranceAnnualCents === null;
  // From the finished project, so a build's wind premium covers every unit.
  const windCents = expanded.sqft * expanded.windPerSqftCents;
  const closing = estimateClosingCosts(inputs, scenario);

  // Local figures for this property's own ZIP, if there are any. Offered, never
  // applied behind your back — these drive the tax, and therefore the verdict.
  const local = ratesForZip(dossier.property.postalCode);
  const propertySqft = dossier.property.sqft ?? 0;
  const localApplied =
    local !== null &&
    inputs.taxRatePct === local.taxRatePct &&
    inputs.windPerSqftCents === local.windPerSqftCents &&
    inputs.baseHazardCents === local.baseHazardCents &&
    inputs.floodAnnualCents === (FLOOD_ZONE_ANNUAL_CENTS[local.floodZone] ?? -1) &&
    (propertySqft === 0 || inputs.sqft === propertySqft);

  function applyLocal(): void {
    if (!local) return;
    patch({
      taxRatePct: local.taxRatePct,
      insuranceAnnualCents: null,
      windPerSqftCents: local.windPerSqftCents,
      baseHazardCents: local.baseHazardCents,
      floodAnnualCents: FLOOD_ZONE_ANNUAL_CENTS[local.floodZone] ?? inputs.floodAnnualCents,
      sqft: propertySqft || inputs.sqft,
    });
  }

  const analysisA = editingB ? analyzeDeal(resolveUtilities(planA, postalCode), scenario) : analysis;
  const analysisB = planB
    ? analyzeDeal(resolveUtilities(applyOverrides(planA, planB.overrides), postalCode), scenario)
    : null;

  return (
    <div>
      <PlanSwitch
        color={color}
        editing={editingB ? "b" : "a"}
        planB={planB}
        onEdit={setEditing}
        onCreate={(label) => {
          setPlanB({ label, overrides: {} });
          setEditing("b");
        }}
        onRename={(label) => setPlanB((prev) => (prev ? { ...prev, label } : prev))}
        onRemove={() => removeB.mutate()}
        removing={removeB.isPending}
      />

      <LeaveGuard when={dirty} what="the numbers" onSave={() => save.mutateAsync(current)} />

      {remote !== "none" && (
        <div
          role="status"
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            flexWrap: "wrap",
            marginBottom: 14,
            padding: "10px 14px",
            borderRadius: 12,
            background: "var(--warn-fill)",
            border: "1px solid var(--warn)",
            fontSize: 13,
          }}
        >
          <span style={{ flex: "1 1 220px" }}>
            {remote === "loaded"
              ? "Someone else just saved these numbers. You're looking at their version."
              : "Someone else just saved these numbers. Yours here aren't saved yet."}
          </span>
          {remote === "waiting" && (
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                if (saved.data) adopt(saved.data);
                setRemote("loaded");
              }}
            >
              Load theirs (drops yours)
            </Button>
          )}
          <Button type="button" variant="secondary" onClick={() => setRemote("none")}>
            {remote === "waiting" ? "Keep mine" : "OK"}
          </Button>
        </div>
      )}

      {/* On a phone the answers come first and the inputs start several
          screens down; this gets you to them, and back, in one tap. */}
      <div className="kr-deal-jump">
        <button type="button" className="kr-deal-jump-btn" onClick={() => jumpTo("deal-inputs")}>
          Jump to the inputs ↓
        </button>
      </div>

      {/* Answers left of centre on desktop, first on mobile — see the note above. */}
      <div className="kr-deal-grid">
        <div className="kr-deal-answers" id="deal-answers">
          {planB && analysisB && (
            <PlanComparison
              scenario={scenario}
              planA={planA}
              planB={planB}
              a={scenario === "financed" ? analysisA.financed : analysisA.cash}
              b={scenario === "financed" ? analysisB.financed : analysisB.cash}
              onReset={(key) => {
                // Always about B, whichever plan is on screen.
                setPlanB((prev) => {
                  if (!prev) return prev;
                  const next = { ...prev.overrides };
                  delete next[key];
                  return { ...prev, overrides: next };
                });
              }}
            />
          )}
          <div
            role="status"
            style={{
              display: "flex",
              alignItems: "baseline",
              gap: 10,
              flexWrap: "wrap",
              padding: "12px 16px",
              borderRadius: 13,
              background: tone.bg,
              border: `1px solid ${tone.fg}`,
            }}
          >
            <span aria-hidden="true" style={{ color: tone.fg, fontWeight: 700 }}>
              {tone.glyph}
            </span>
            <span className="kr-label" style={{ fontSize: 9, color: tone.fg }}>
              {tone.label}
            </span>
            <span style={{ fontSize: 14.5, fontWeight: 600 }}>{analysis.verdictLine}</span>
          </div>

          <div style={{ display: "flex", gap: 6 }}>
            {(["financed", "cash"] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setScenario(s)}
                aria-pressed={scenario === s}
                style={{
                  flex: 1,
                  padding: "9px 12px",
                  borderRadius: 11,
                  fontSize: 13.5,
                  fontWeight: 600,
                  border: `1px solid ${scenario === s ? hero.border(color, 0.45) : "var(--line)"}`,
                  background: scenario === s ? hero.tint(color, 14) : "var(--panel)",
                  color: "var(--ink)",
                }}
              >
                {s === "financed"
                  ? onLine
                    ? "Mortgage + credit line"
                    : "Financed (mortgage)"
                  : onLine
                    ? "No mortgage"
                    : "All cash"}
              </button>
            ))}
          </div>

          <NumberSliders
            inputs={inputs}
            priced={priced}
            saved={savedInputs}
            scenario={scenario}
            r={r}
            color={color}
            patch={patch}
          />

          <StressTest inputs={priced} scenario={scenario} />

          {isBuild && units && (
            <UnitsPanel
              units={units}
              current={inputs.unitCount}
              scenarioName={scenarioName}
              rentNeededPerUnit={rentNeeded}
              color={color}
              onPick={(n) => set("unitCount", n)}
            />
          )}

          <Panel
            title={`${isBuild ? "What the land is worth paying" : "What it's worth paying"} — ${scenarioName}`}
          >
            <Grid>
              <Stat
                label="Break even ($0/mo)"
                value={breakEven === null ? "—" : formatCents(breakEven)}
                note={
                  isBuild
                    ? `most to pay for the land with ${inputs.unitCount} unit${inputs.unitCount === 1 ? "" : "s"}`
                    : "highest price that doesn't lose money"
                }
              />
              <Stat
                label="Target +$100/mo"
                value={plus100 === null ? "—" : formatCents(plus100)}
                note="modest positive cash flow"
                tone={plus100 === null ? undefined : "ok"}
              />
              <Stat
                label="Target +$200/mo"
                value={plus200 === null ? "—" : formatCents(plus200)}
                note="healthy buffer — recommended"
                tone={plus200 === null ? undefined : "ok"}
              />
              <Stat
                label={isBuild ? "Rent needed per unit" : "Rent needed at asking"}
                value={rentNeeded === null ? "—" : `${formatCents(rentNeeded)}/mo`}
                note={
                  isBuild
                    ? "to break even at this land price and unit count"
                    : "to break even at the current price"
                }
              />
            </Grid>
            {plus200 !== null && (
              <Button
                variant="secondary"
                onClick={() => set("priceCents", plus200)}
                style={{ marginTop: 12 }}
              >
                {isBuild ? "Use the +$200/mo land price" : "Use the +$200/mo price"}
              </Button>
            )}
            <Note>
              {isBuild
                ? "Solves for the land price holding the units, build cost, rent and loan terms fixed."
                : "Solves for price holding rent, size, insurance and loan terms fixed. A bigger house carries more wind premium, which lowers what you can afford."}{" "}
              {onLine
                ? "The credit line's payments are included."
                : "All cash supports a higher price — switch above to compare."}
            </Note>
          </Panel>

          <Panel title={`Year one — ${scenarioName}`}>
            <Grid>
              <Stat
                label="Monthly cash flow"
                value={formatCents(r.monthlyCashFlowCents)}
                note={onLine ? "after all expenses, mortgage and credit line" : "after all expenses and loan"}
                tone={r.monthlyCashFlowCents >= 0 ? "ok" : "bad"}
              />
              <Stat
                label="Annual cash flow"
                value={formatCents(r.annualCashFlowCents)}
                note="pre-tax"
                tone={r.annualCashFlowCents >= 0 ? "ok" : "bad"}
              />
              <Stat
                label="Cash-on-cash"
                value={percent(r.cashOnCashPct)}
                note={r.cashOnCashPct === null ? "none of your own cash is in" : "cash flow ÷ cash invested"}
                tone={
                  r.cashOnCashPct === null
                    ? undefined
                    : r.cashOnCashPct >= 6
                      ? "ok"
                      : r.cashOnCashPct < 0
                        ? "bad"
                        : undefined
                }
              />
              <Stat label="Cap rate" value={`${r.capRatePct.toFixed(1)}%`} note="NOI ÷ price" />
              <Stat
                label={onLine ? "Your own cash in" : "Total cash invested"}
                value={formatCents(r.investedCents)}
                note={onLine ? "the rest comes from the credit line" : "down + closing + repairs"}
              />
              <Stat
                label="After-tax cash flow"
                value={formatCents(r.atcfCents)}
                note="incl. depreciation benefit"
                tone={r.atcfCents >= 0 ? "ok" : "bad"}
              />
              <Stat
                label="1% rule"
                value={`${r.onePercentRulePct.toFixed(2)}%`}
                note="rent ÷ price (1%+ ideal)"
                tone={r.onePercentRulePct >= 1 ? "ok" : undefined}
              />
              <Stat
                label="DSCR"
                value={r.dscr === null ? "—" : r.dscr.toFixed(2)}
                note={onLine ? "NOI ÷ all debt, line included (1.25+ ideal)" : "NOI ÷ debt (1.25+ ideal)"}
                tone={r.dscr === null ? undefined : r.dscr >= 1.25 ? "ok" : "bad"}
              />
            </Grid>
          </Panel>

          {line && (
            <CreditLinePanel inputs={priced} r={r} ownCash={line.ownCash} rateUp={line.rateUp} standing={line.standing} />
          )}

          <Panel title="Where the money goes">
            <div className="kr-scroll-x">
              <table style={{ width: "100%", minWidth: 380, borderCollapse: "collapse", fontSize: 13.5 }}>
                <thead>
                  <tr>
                    <Th>Item</Th>
                    <Th align="right">Monthly</Th>
                    <Th align="right">Annual</Th>
                  </tr>
                </thead>
                <tbody>
                  <Row label="Gross rent + other" cents={r.grossAnnualCents} />
                  <Row label="Vacancy loss" cents={-r.vacancyLossCents} />
                  <Row label="Property tax" cents={-r.taxCents} />
                  <Row label="Insurance" cents={-r.insuranceCents} />
                  <Row label="HOA" cents={-r.hoaCents} />
                  <Row label="Repairs & maintenance" cents={-r.maintenanceCents} />
                  <Row label="CapEx reserve" cents={-r.capexCents} />
                  <Row label="Property management" cents={-r.managementCents} />
                  <Row label="Utilities / other" cents={-r.utilitiesCents} />
                  <Row label="NOI" cents={r.noiCents} strong neutral />
                  <Row label="Mortgage (P&I)" cents={-r.debtServiceCents} />
                  {onLine && (
                    <Row
                      label={`Credit line (${inputs.sblocRepayment === "pay_down" ? "P&I" : "interest"})`}
                      cents={-r.sblocPaymentCents}
                    />
                  )}
                  <Row label="Cash flow" cents={r.annualCashFlowCents} strong />
                </tbody>
              </table>
            </div>
          </Panel>

          <Panel title={`Ten years — ${scenarioName}`}>
            <Grid columns={2}>
              <Stat
                label="Total profit at sale (yr 10)"
                value={formatCents(r.totalProfitCents)}
                note="cash flow + equity − invested"
                tone={r.totalProfitCents >= 0 ? "ok" : "bad"}
              />
              {r.investedCents > 0 && (
                <>
                  <Stat
                    label="Growth you give up"
                    value={formatCents(r.forgoneGrowthTenYearCents)}
                    note={`what your ${formatCents(r.investedCents)} would earn if it stayed invested`}
                  />
                  <Stat
                    label="Compared with staying invested"
                    value={formatCents(profitAfterForgone(r))}
                    note="profit less the growth you give up"
                    tone={profitAfterForgone(r) >= 0 ? "ok" : "bad"}
                  />
                </>
              )}
              <Stat
                label="Annualised return (IRR)"
                value={r.irrPct === null ? "—" : `${r.irrPct.toFixed(1)}%`}
                note="incl. sale proceeds"
                tone={r.irrPct === null ? undefined : r.irrPct >= 0 ? "ok" : "bad"}
              />
            </Grid>
            <div className="kr-scroll-x" style={{ marginTop: 12 }}>
              <table style={{ width: "100%", minWidth: onLine ? 690 : 600, borderCollapse: "collapse", fontSize: 13 }}>
                <thead>
                  <tr>
                    <Th>Yr</Th>
                    <Th align="right">Rent /mo</Th>
                    <Th align="right">Value</Th>
                    <Th align="right">Loan bal</Th>
                    {onLine && <Th align="right">Credit line</Th>}
                    <Th align="right">Equity</Th>
                    <Th align="right">Cash flow</Th>
                    <Th align="right">Cumul.</Th>
                  </tr>
                </thead>
                <tbody>
                  {r.years.map((y) => (
                    <tr key={y.year} style={{ borderTop: "1px solid var(--line-soft)" }}>
                      <Td>{y.year}</Td>
                      <Td align="right">{formatCents(y.monthlyRentCents)}</Td>
                      <Td align="right">{formatCents(y.valueCents)}</Td>
                      <Td align="right">{formatCents(y.loanBalanceCents)}</Td>
                      {onLine && <Td align="right">{formatCents(y.sblocBalanceCents)}</Td>}
                      <Td align="right">{formatCents(y.equityCents)}</Td>
                      <Td align="right" tone={y.cashFlowCents >= 0 ? "ok" : "bad"}>
                        {formatCents(y.cashFlowCents)}
                      </Td>
                      <Td align="right" tone={y.cumulativeCashFlowCents >= 0 ? undefined : "bad"}>
                        {formatCents(y.cumulativeCashFlowCents)}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Note>
              Equity is value less {onLine ? "the loan and credit line balances" : "loan balance"}. Year 10 assumes you sell and pay selling costs.
              {onLine && "What is still owed on the credit line is repaid out of that sale. "}
              IRR uses the initial cash out, the annual pre-tax cash flows, and the net sale.
              {r.irrPct === null && r.sblocDrawnCents > 0 && r.investedCents === 0
                ? " There is none here because none of the cash up front is yours."
                : ""}
            </Note>
          </Panel>

          <Panel title={onLine ? "With a mortgage vs without" : "Financed vs all cash"}>
            <div
              style={{
                display: "grid",
                gap: 12,
                gridTemplateColumns: "repeat(auto-fit, minmax(min(210px, 100%), 1fr))",
              }}
            >
              <Compare
                title={onLine ? "Mortgage + credit line" : "Financed"}
                r={analysis.financed}
                // Ranked on profit after the growth given up, not on IRR: the two
                // tie up very different amounts, and the line can leave no
                // percentage at all.
                better={profitAfterForgone(analysis.financed) >= profitAfterForgone(analysis.cash)}
                betterLabel="Comes out ahead"
                color={color}
              />
              <Compare
                title={onLine ? "No mortgage" : "All cash"}
                r={analysis.cash}
                better={profitAfterForgone(analysis.cash) > profitAfterForgone(analysis.financed)}
                betterLabel="Comes out ahead"
                color={color}
              />
            </div>
            <Note>
              {onLine
                ? "Without a mortgage the credit line covers its share of the whole price, so check that against your limit. "
                : "Leverage usually lifts percentage returns but lowers monthly cash flow, because the mortgage comes out of it. All cash gives more monthly income and more safety, and ties up more capital. "}
              You are currently viewing{" "}
              <strong>{scenarioName}</strong>; the other one
              would be {formatCents(other.monthlyCashFlowCents)}/mo.
            </Note>
          </Panel>
        </div>

        <div className="kr-deal-inputs" id="deal-inputs">
          <div className="kr-deal-jump">
            <button type="button" className="kr-deal-jump-btn" onClick={() => jumpTo("deal-answers")}>
              Back to the answers ↑
            </button>
          </div>
          {/* First, because it is what a plan B most often changes, and because
              it now sizes both the wind premium and the utility estimate. */}
          <Panel title="What you're buying">
            <div
              role="group"
              aria-label="What you're buying"
              style={{ gridColumn: "1 / -1", display: "flex", gap: 6 }}
            >
              {(
                [
                  ["buy", "A house"],
                  ["build", "Land to build on"],
                ] as const
              ).map(([kind, label]) => (
                <button
                  key={kind}
                  type="button"
                  aria-pressed={inputs.dealKind === kind}
                  onClick={() => {
                    if (kind === inputs.dealKind) return;
                    // Carry the rent across the first time, so switching does
                    // not open on a build that earns nothing.
                    if (kind === "build" && inputs.rentPerUnitCents === 0 && inputs.monthlyRentCents > 0) {
                      patch({ dealKind: kind, rentPerUnitCents: inputs.monthlyRentCents });
                    } else {
                      set("dealKind", kind);
                    }
                  }}
                  style={{
                    flex: 1,
                    padding: "9px 12px",
                    borderRadius: 11,
                    fontSize: 13.5,
                    fontWeight: 600,
                    border: `1px solid ${inputs.dealKind === kind ? hero.border(color, 0.45) : "var(--line)"}`,
                    background: inputs.dealKind === kind ? hero.tint(color, 14) : "var(--panel)",
                    color: "var(--ink)",
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
            <Note>
              {isBuild
                ? "Bare land, with new units built on it. The price below is the land; the build is costed per square foot."
                : "A house that already stands. Switch to land to cost a new build instead."}
            </Note>
          </Panel>

          {isBuild && (
            <Panel title="The build">
              <Field label="Units on the land" hint={`Up to ${MAX_UNITS}. The answers show how many it takes.`}>
                <NumericInput
                  value={inputs.unitCount}
                  onChange={(v) => set("unitCount", Math.min(MAX_UNITS, Math.max(1, Math.round(v))))}
                  maxFractionDigits={0}
                  min={1}
                />
              </Field>
              <Field
                label="Stories"
                hint={`Units stacked on up to ${MAX_STORIES} floors share one foundation and one roof.`}
              >
                <NumericInput
                  value={inputs.stories}
                  onChange={(v) => set("stories", Math.min(MAX_STORIES, Math.max(1, Math.round(v))))}
                  maxFractionDigits={0}
                  min={1}
                />
              </Field>
              <Field label="Size of each unit (sq ft)" hint="One unit, not the whole building.">
                <NumericInput
                  value={inputs.unitSqft}
                  onChange={(v) => set("unitSqft", Math.max(0, Math.round(v)))}
                  group
                  maxFractionDigits={0}
                  min={0}
                />
              </Field>
              <Field
                label="Build cost per sq ft (one story)"
                hint="What this quality costs built on one level — about $150–$200 for builder-grade wood frame, $250+ for custom. Stacking is taken off below."
              >
                <MoneyInput
                  valueCents={inputs.buildCostPerSqftCents}
                  onChange={(v) => set("buildCostPerSqftCents", v)}
                />
              </Field>
              <Money
                label="Site work & permits"
                value={inputs.siteWorkCents}
                onChange={(v) => set("siteWorkCents", v)}
              />
              <div
                style={{
                  gridColumn: "1 / -1",
                  padding: "10px 12px",
                  borderRadius: 11,
                  background: "var(--panel-2)",
                  border: "1px solid var(--line)",
                }}
              >
                <Derived label="Land" value={formatCents(costs.landCents)} />
                {inputs.stories > 1 && (
                  <Derived
                    label={`Per sq ft on ${inputs.stories} stories (${Math.round((1 - storyFactor(inputs.stories)) * 1000) / 10}% off)`}
                    value={formatCents(costs.effectiveCostPerSqftCents)}
                  />
                )}
                <Derived
                  label={`Construction — ${costs.totalSqft.toLocaleString("en-US")} sq ft`}
                  value={formatCents(costs.constructionCents)}
                />
                {costs.stackingSavingsCents > 0 && (
                  <Derived label="Saved by stacking" value={formatCents(costs.stackingSavingsCents)} />
                )}
                <Derived label="Site work & permits" value={formatCents(costs.siteWorkCents)} />
                <Derived label="Total project cost" value={formatCents(costs.totalCents)} strong />
                <Derived
                  label="Cost per unit, land included"
                  value={formatCents(Math.round(costs.totalCents / Math.max(1, inputs.unitCount)))}
                />
              </div>
              <Note>
                Stacking saves on the foundation and roof, which are sized by the footprint — about
                15% of a one-story building&apos;s cost, spread across the floors. Stairs, fire walls
                and sprinklers that a stacked building needs stay in the per-sq-ft rate. Site work
                is the cost of making bare land buildable — clearing, septic or a sewer tap, the
                driveway, survey, permits and impact fees. Get a builder&apos;s quote for this lot
                before relying on any of it.
              </Note>
            </Panel>
          )}

          <Panel title={isBuild ? "Each unit" : "The house"}>
            <Field label="Bedrooms">
              <NumericInput
                value={inputs.bedrooms}
                onChange={(v) => set("bedrooms", Math.max(0, Math.round(v)))}
                maxFractionDigits={0}
                min={0}
              />
            </Field>
            <Field label="Bathrooms" hint="Halves allowed — 2.5.">
              <NumericInput
                value={inputs.bathrooms}
                // Snapped to the half: the server only stores whole and half baths.
                onChange={(v) => set("bathrooms", Math.max(0, Math.round(v * 2) / 2))}
                maxFractionDigits={1}
                min={0}
              />
            </Field>
            {isBuild ? (
              <Note>Bedrooms and bathrooms of one unit. They size its utility estimate.</Note>
            ) : (
              <Field label="Heated living area (sq ft)" hint="Sizes the wind premium and the utilities.">
                <NumericInput
                  value={inputs.sqft}
                  onChange={(v) => set("sqft", Math.round(v))}
                  group
                  maxFractionDigits={0}
                  min={0}
                />
              </Field>
            )}
          </Panel>

          <Panel title={isBuild ? "Buying the land" : "Purchase"}>
            <Money
              label={isBuild ? "Land price" : "Purchase price"}
              value={inputs.priceCents}
              onChange={(v) => set("priceCents", v)}
            />
            <div style={{ gridColumn: "1 / -1" }}>
              <Money
                label="Closing costs"
                value={inputs.closingCostsCents}
                onChange={(v) => set("closingCostsCents", v)}
              />
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  flexWrap: "wrap",
                  marginTop: 6,
                }}
              >
                <button
                  type="button"
                  onClick={() => set("closingCostsCents", closing.totalCents)}
                  disabled={inputs.closingCostsCents === closing.totalCents}
                  className="kr-label kr-touch-target"
                  style={{
                    padding: "4px 10px",
                    borderRadius: 999,
                    fontSize: 9,
                    border: "1px solid var(--line)",
                    background:
                      inputs.closingCostsCents === closing.totalCents
                        ? "var(--panel-2)"
                        : hero.tint(color, 14),
                    color: "var(--ink-2)",
                  }}
                >
                  {inputs.closingCostsCents === closing.totalCents
                    ? `✓ estimated ${formatCents(closing.totalCents)}`
                    : `Estimate: ${formatCents(closing.totalCents)}`}
                </button>
              </div>
              {/* Itemised, because "4% of price" tells you nothing about
                  whether it is too high for your lender or too low for your
                  title company. No agent commission: on a purchase that comes
                  out of the seller's proceeds. */}
              <details style={{ marginTop: 6 }}>
                <summary
                  className="kr-label"
                  style={{ cursor: "pointer", fontSize: 9, color: "var(--ink-3)" }}
                >
                  What's in the estimate
                </summary>
                <div style={{ marginTop: 6 }}>
                  {closing.items.map((i) => (
                    <div key={i.label} style={{ padding: "3px 0" }}>
                      <Derived label={i.label} value={formatCents(i.cents)} />
                      <span style={{ display: "block", fontSize: 11, color: "var(--ink-3)" }}>
                        {i.basis}
                      </span>
                    </div>
                  ))}
                  <Note>
                    No agent commission — on a purchase your agent is paid from the seller&apos;s
                    proceeds. Add it here only if you have agreed to pay your own. These are
                    typical figures, not a quote; your Loan Estimate and title company will have
                    the real ones well before closing.
                  </Note>
                </div>
              </details>
            </div>
            {/* A build has nothing to repair and is valued at what it cost. */}
            {!isBuild && <Money label="Upfront repairs" value={inputs.rehabCents} onChange={(v) => set("rehabCents", v)} />}
            {!isBuild && <Field label="After-repair value basis">
              <Select
                value={inputs.arvCents === null ? inputs.arvMode : "manual"}
                onChange={(e) => {
                  if (e.target.value === "manual") set("arvCents", analysis.arvCents);
                  else {
                    set("arvCents", null);
                    set("arvMode", e.target.value as DealInputs["arvMode"]);
                  }
                }}
              >
                <option value="fixed">Fixed — price + repairs</option>
                <option value="conservative">Conservative — $1.50 per $1 of repairs</option>
                <option value="aggressive">Aggressive — $2.00 per $1 of repairs</option>
                <option value="manual">Set manually</option>
              </Select>
            </Field>}
            {isBuild ? null : inputs.arvCents !== null ? (
              <Money label="After-repair value" value={inputs.arvCents} onChange={(v) => set("arvCents", v)} />
            ) : (
              <Derived label="After-repair value" value={formatCents(analysis.arvCents)} />
            )}
          </Panel>

          <Panel title="Financing">
            <Field label={inputs.downPaymentMode === "percent" ? "Down payment (%)" : "Down payment ($)"}>
              <div style={{ display: "flex", gap: 8 }}>
                {inputs.downPaymentMode === "percent" ? (
                  <NumericInput
                    value={inputs.downPayment}
                    onChange={(v) => set("downPayment", v)}
                    maxFractionDigits={3}
                    min={0}
                  />
                ) : (
                  <MoneyInput
                    valueCents={inputs.downPayment}
                    onChange={(v) => set("downPayment", v)}
                  />
                )}
                <div style={{ display: "flex", flex: "none" }}>
                  {(["percent", "amount"] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => {
                        // Carry the value across so switching units doesn't
                        // silently reprice the deal.
                        const asPct = inputs.downPaymentMode === "percent";
                        if (m === "amount" && asPct) {
                          set("downPayment", Math.round((inputs.priceCents * inputs.downPayment) / 100));
                        } else if (m === "percent" && !asPct) {
                          set(
                            "downPayment",
                            inputs.priceCents ? (inputs.downPayment / inputs.priceCents) * 100 : 20,
                          );
                        }
                        set("downPaymentMode", m);
                      }}
                      aria-pressed={inputs.downPaymentMode === m}
                      style={{
                        width: 34,
                        fontSize: 13,
                        fontWeight: 600,
                        border: "1px solid var(--line)",
                        borderRadius: m === "percent" ? "9px 0 0 9px" : "0 9px 9px 0",
                        marginLeft: m === "amount" ? -1 : 0,
                        background:
                          inputs.downPaymentMode === m ? hero.tint(color, 16) : "var(--panel)",
                        color: "var(--ink)",
                      }}
                    >
                      {m === "percent" ? "%" : "$"}
                    </button>
                  ))}
                </div>
              </div>
            </Field>
            <Pct label="Interest rate (APR)" value={inputs.interestRatePct} onChange={(v) => set("interestRatePct", v)} />
            <Field label="Loan term (years)">
              <NumericInput
                value={inputs.termYears}
                onChange={(v) => set("termYears", Math.round(v))}
                maxFractionDigits={0}
                min={1}
              />
            </Field>
            <Field label="Closing + repairs" hint="Roll into the loan, or pay in cash?">
              <Select
                value={inputs.financeCosts ? "roll" : "cash"}
                onChange={(e) => set("financeCosts", e.target.value === "roll")}
              >
                <option value="roll">Roll into the loan</option>
                <option value="cash">Pay in cash at closing</option>
              </Select>
            </Field>
            <Derived label="Down payment" value={formatCents(analysis.financed.downPaymentCents)} />
            <Derived label="Loan amount" value={formatCents(analysis.financed.loanCents)} />
            <Derived label="Cash needed at closing" value={formatCents(analysis.financed.upfrontCapitalCents)} strong />
            <Note>
              Rolling costs in applies your down-payment percentage to price + closing + repairs.
              Real lenders cap this — treat it as a best case.
            </Note>
          </Panel>

          <FundingPanel inputs={inputs} r={r} color={color} patch={patch} />

          <Panel title="Income">
            {isBuild ? (
              <>
                <Money
                  label="Rent per unit / mo"
                  value={inputs.rentPerUnitCents}
                  onChange={(v) => set("rentPerUnitCents", v)}
                />
                <Derived
                  label={`Rent from ${inputs.unitCount} unit${inputs.unitCount === 1 ? "" : "s"} / mo`}
                  value={formatCents(expanded.monthlyRentCents)}
                />
              </>
            ) : (
              <Money label="Monthly rent" value={inputs.monthlyRentCents} onChange={(v) => set("monthlyRentCents", v)} />
            )}
            <Money
              label="Other income / mo"
              value={inputs.monthlyOtherIncomeCents}
              onChange={(v) => set("monthlyOtherIncomeCents", v)}
            />
            <Pct label="Vacancy rate" value={inputs.vacancyPct} onChange={(v) => set("vacancyPct", v)} />
            {/* Next to the rent it raises, not down with the other growth
                assumptions: this is the one you set at every renewal. */}
            <Pct
              label="Rent increase / yr"
              value={inputs.rentGrowthPct}
              onChange={(v) => set("rentGrowthPct", v)}
            />
            <Derived
              label="Rent in year 10"
              value={`${formatCents(r.years[r.years.length - 1]?.monthlyRentCents ?? 0)} /mo`}
            />
          </Panel>

          <Panel title="Tax & insurance">
            {/* Offered from the property's ZIP, never applied silently: the tax
                rate drives NOI, the cap rate and the price this page tells you
                to pay. Outside the ZIPs there are real figures for, nothing is
                offered at all — see shared/local-rates.ts. */}
            {local && (
              <div
                style={{
                  gridColumn: "1 / -1",
                  padding: "10px 12px",
                  borderRadius: 11,
                  border: `1px solid ${local.confidence === "partial" ? "var(--warn)" : "var(--line)"}`,
                  background:
                    local.confidence === "partial" ? "var(--warn-fill)" : "var(--panel-2)",
                }}
              >
                <span className="kr-label" style={{ display: "block", fontSize: 9 }}>
                  {local.label}
                </span>
                <span
                  style={{
                    display: "block",
                    fontSize: 12.5,
                    color: "var(--ink-2)",
                    margin: "3px 0 8px",
                  }}
                >
                  {local.note}
                </span>
                <Button
                  variant="secondary"
                  onClick={applyLocal}
                  disabled={localApplied}
                  type="button"
                >
                  {localApplied
                    ? "✓ Using these figures"
                    : `Use ${local.taxRatePct.toFixed(4)}% and the coastal insurance${propertySqft ? ` + ${propertySqft.toLocaleString()} sq ft` : ""}`}
                </Button>
              </div>
            )}
            <Pct label="Property tax rate" value={inputs.taxRatePct} onChange={(v) => set("taxRatePct", v)} />
            <Derived label="Property tax / yr" value={formatCents(r.taxCents)} />
            <Field label="Insurance basis">
              <Select
                value={coastal ? "coastal" : "flat"}
                onChange={(e) => set("insuranceAnnualCents", e.target.value === "coastal" ? null : r.insuranceCents)}
              >
                <option value="coastal">Coastal — hazard + wind + flood</option>
                <option value="flat">One annual figure</option>
              </Select>
            </Field>
            {coastal ? (
              <>
                <Derived
                  label={isBuild ? "Living area (all units)" : "Living area (set under The house)"}
                  value={expanded.sqft > 0 ? `${expanded.sqft.toLocaleString("en-US")} sq ft` : "not set"}
                />
                <Money label={isBuild ? "Base landlord policy / yr, per unit" : "Base landlord policy / yr"} value={inputs.baseHazardCents} onChange={(v) => set("baseHazardCents", v)} />
                <Money label="Wind & hail per sq ft" value={inputs.windPerSqftCents} onChange={(v) => set("windPerSqftCents", v)} />
                <Field label="Flood zone">
                  <Select
                    value={
                      Object.entries(FLOOD_ZONE_ANNUAL_CENTS).find(
                        ([, v]) => v === inputs.floodAnnualCents,
                      )?.[0] ?? "custom"
                    }
                    onChange={(e) => {
                      const v = FLOOD_ZONE_ANNUAL_CENTS[e.target.value];
                      if (v !== undefined) set("floodAnnualCents", v);
                    }}
                  >
                    <option value="X">X — minimal risk</option>
                    <option value="AE">AE — flood plain</option>
                    <option value="VE">VE — coastal, wave action</option>
                    <option value="custom">Custom</option>
                  </Select>
                </Field>
                <Money label={isBuild ? "Flood premium / yr, per unit" : "Flood premium / yr"} value={inputs.floodAnnualCents} onChange={(v) => set("floodAnnualCents", v)} />
                <div
                  style={{
                    marginTop: 10,
                    padding: "10px 12px",
                    borderRadius: 11,
                    background: "var(--panel-2)",
                    border: "1px solid var(--line)",
                  }}
                >
                  <Derived label="Base landlord" value={formatCents(expanded.baseHazardCents)} />
                  <Derived label="Wind & hail" value={formatCents(windCents)} />
                  <Derived label="Flood (NFIP)" value={formatCents(expanded.floodAnnualCents)} />
                  <Derived label="Total insurance / yr" value={formatCents(r.insuranceCents)} strong />
                </div>
                <Note>
                  Coastal premiums vary widely by flood zone and distance to water. This is an
                  estimate — get real quotes before you commit.
                </Note>
              </>
            ) : (
              <Money
                label="Insurance / yr"
                value={inputs.insuranceAnnualCents ?? 0}
                onChange={(v) => set("insuranceAnnualCents", v)}
              />
            )}
          </Panel>

          <Panel title="Operating expenses">
            <Money label="HOA / mo" value={inputs.monthlyHoaCents} onChange={(v) => set("monthlyHoaCents", v)} />
            <UtilityEstimator
              inputs={isBuild ? { ...inputs, sqft: inputs.unitSqft } : inputs}
              postalCode={postalCode}
              onChange={patch}
              perUnit={isBuild}
            />
            <Pct label="Repairs & maintenance" value={inputs.maintenancePct} onChange={(v) => set("maintenancePct", v)} />
            <Pct label="CapEx reserve" value={inputs.capexPct} onChange={(v) => set("capexPct", v)} />
            <Pct label="Property management" value={inputs.managementPct} onChange={(v) => set("managementPct", v)} />
            <Note>
              The percentages are charged against gross rent, except management, which is a cut of
              what you actually collect.
            </Note>
          </Panel>

          <Panel title="Growth & tax">
            <Pct label="Annual appreciation" value={inputs.appreciationPct} onChange={(v) => set("appreciationPct", v)} />
            <Pct label="Annual expense growth" value={inputs.expenseGrowthPct} onChange={(v) => set("expenseGrowthPct", v)} />
            <Pct label="Selling costs on exit" value={inputs.sellingCostPct} onChange={(v) => set("sellingCostPct", v)} />
            <Pct label="Income tax bracket" value={inputs.taxBracketPct} onChange={(v) => set("taxBracketPct", v)} />
            {isBuild ? (
              // Worked out from the land's share of the project cost, so the
              // depreciation is on what was built and nothing else.
              <Derived label="Land % (not depreciable)" value={`${expanded.landPct.toFixed(1)}%`} />
            ) : (
              <Pct label="Land % (not depreciable)" value={inputs.landPct} onChange={(v) => set("landPct", v)} />
            )}
            <Note>
              Depreciation over 27.5 years and the mortgage-interest deduction are estimated to
              show after-tax cash flow. Depreciation recapture on sale is not modelled.
            </Note>
          </Panel>
        </div>
      </div>

      <div
        // Pinned to the bottom of the screen while there is something to save,
        // so a change made at the top of a long page is not a scroll away from
        // being kept.
        className={dirty || save.isError ? "kr-savebar kr-savebar-pinned" : "kr-savebar"}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 12,
          marginTop: 22,
          flexWrap: "wrap",
          paddingTop: 16,
          borderTop: "1px solid var(--line)",
        }}
      >
        <Button onClick={() => save.mutate(current)} disabled={save.isPending}>
          {save.isPending ? "Saving…" : planB ? "Save both plans" : "Save this analysis"}
        </Button>
        <span
          role={save.isError ? "alert" : undefined}
          style={{ fontSize: 12.5, color: save.isError ? "var(--crit)" : "var(--ink-3)" }}
        >
          {save.isError
            ? saveErrorMessage(save.error)
            : dirty
            ? "Unsaved changes."
            : save.isSuccess
            ? "Saved."
            : version > 0
              ? "The numbers update as you type; saving keeps them for everyone."
              : "Nothing saved yet for this property."}
        </span>
        {conflict && (
          <span style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <Button type="button" variant="secondary" onClick={() => void loadLatest()}>
              Load their numbers
            </Button>
            <Button type="button" variant="secondary" onClick={() => void saveMineAnyway()}>
              Save mine over theirs
            </Button>
          </span>
        )}
      </div>

      <p style={{ margin: "18px 0 0", fontSize: 12.5, color: "var(--ink-3)", maxWidth: "68ch" }}>
        Estimates, not financial advice. Confirm tax rates, insurance quotes and rents before you
        commit to anything.
      </p>
    </div>
  );
}

/** Scroll a section of the tab to the top, below the sticky headers. */
function jumpTo(id: string): void {
  document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
}

/** Everything a save writes, as one comparable string. */
function snapshot(
  inputs: DealInputs,
  scenario: DealScenario,
  planB: { label: string; overrides: DealOverrides } | null,
): string {
  return JSON.stringify({
    inputs,
    scenario,
    planB: planB ? { label: planB.label.trim() || "Plan B", overrides: planB.overrides } : null,
  });
}

/**
 * Why a save did not go through, in words. Never silent: a save that fails
 * without saying so looks exactly like one that worked until the page is
 * reloaded and the numbers are gone.
 */
function saveErrorMessage(error: unknown): string {
  if (error instanceof ApiClientError) {
    if (error.status === 409) {
      return `Not saved. ${error.message} Load their numbers (yours here are dropped), or save yours over theirs.`;
    }
    const field = error.fields?.[0];
    if (field?.path) return `Not saved: ${field.path} — ${field.message}`;
    return `Not saved: ${error.message}`;
  }
  return "Not saved: the server could not be reached. Check your connection and try again.";
}

// -------------------------------------------------------------- the build

/**
 * How many units the land needs to make money.
 *
 * The question asked was "how many units on the land are needed to make a
 * profit", so the answer is a count, said first, with the table under it that
 * shows how cash flow climbs as units are added. A row's count is a button:
 * picking one sets it, and the rest of the page follows.
 *
 * When each unit loses money on its own, more units only lose more, and the
 * page says that instead of pointing at a count that does not exist — the
 * lever is then the rent or the build cost, and the rent needed is shown.
 */
function UnitsPanel(props: {
  units: UnitsToProfit;
  current: number;
  scenarioName: string;
  rentNeededPerUnit: number | null;
  color: string | null;
  onPick: (units: number) => void;
}): ReactElement {
  const { units, current, scenarioName, color } = props;
  const { breakEvenUnits: be, profitableUnits: pro } = units;
  const plural = (n: number): string => `${n} unit${n === 1 ? "" : "s"}`;

  const headline =
    pro !== null
      ? be !== null && be < pro
        ? `${plural(be)} to break even, ${plural(pro)} to be profitable.`
        : `${plural(pro)} to be profitable.`
      : be !== null
        ? `${plural(be)} to break even. Up to ${MAX_UNITS} never clears $100/mo at 6% cash-on-cash.`
        : units.marginPerUnitCents <= 0
          ? "No number of units makes this work — each unit costs more to carry than it rents for."
          : `More than ${MAX_UNITS} units — more than this table looks at.`;

  // Enough rows to show the answer and a little past it, and the current count.
  const shown = Math.min(MAX_UNITS, Math.max(6, current + 1, (pro ?? be ?? 0) + 2));
  const rows = units.rows.slice(0, shown);

  return (
    <Panel title={`How many units it takes — ${scenarioName}`}>
      <p style={{ gridColumn: "1 / -1", margin: 0, fontSize: 15, fontWeight: 600 }}>{headline}</p>
      <p style={{ gridColumn: "1 / -1", margin: "4px 0 0", fontSize: 12.5, color: "var(--ink-3)" }}>
        Each unit adds {formatCents(units.marginPerUnitCents)}/mo once the land is paid for.
        {units.marginPerUnitCents <= 0 && props.rentNeededPerUnit !== null
          ? ` At ${plural(current)}, rent needs to reach ${formatCents(props.rentNeededPerUnit)}/mo per unit to break even.`
          : ""}
      </p>
      <div className="kr-scroll-x" style={{ gridColumn: "1 / -1", marginTop: 10 }}>
        <table style={{ width: "100%", minWidth: 420, borderCollapse: "collapse", fontSize: 13 }}>
          <thead>
            <tr>
              <Th>Units</Th>
              <Th align="right">Project cost</Th>
              <Th align="right">Cash flow /mo</Th>
              <Th align="right">Cash-on-cash</Th>
              <Th> </Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const mark = row.units === pro ? "Profitable" : row.units === be ? "Breaks even" : null;
              const isCurrent = row.units === current;
              return (
                <tr
                  key={row.units}
                  style={{
                    borderTop: "1px solid var(--line-soft)",
                    background: isCurrent ? hero.tint(color, 12) : undefined,
                  }}
                >
                  <Td>
                    <button
                      type="button"
                      onClick={() => props.onPick(row.units)}
                      aria-pressed={isCurrent}
                      aria-label={`Plan for ${plural(row.units)}`}
                      style={{
                        fontWeight: isCurrent ? 700 : 500,
                        textDecoration: isCurrent ? "none" : "underline",
                      }}
                    >
                      {row.units}
                    </button>
                  </Td>
                  <Td align="right">{formatCents(row.totalCostCents)}</Td>
                  <Td align="right" tone={row.monthlyCashFlowCents >= 0 ? "ok" : "bad"}>
                    {formatCents(row.monthlyCashFlowCents)}
                  </Td>
                  <Td align="right">{percent(row.cashOnCashPct)}</Td>
                  <Td>
                    {mark && (
                      <span className="kr-label" style={{ fontSize: 9, color: "var(--ok)" }}>
                        {mark}
                      </span>
                    )}
                  </Td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <Note>
        Profitable means the page&apos;s usual bar: $100/mo of cash flow and 6% cash-on-cash. Pick a
        count to plan around it. Whether the lot is zoned for that many units — and has the septic
        capacity for them — is a question for the county before it is one for this table. The
        months of construction before the first rent are not counted.
      </Note>
    </Panel>
  );
}

// ---------------------------------------------------------- the credit line

/**
 * Who puts up the money the mortgage does not cover, and on what terms.
 *
 * Its own panel rather than part of Financing, because it applies with or
 * without a mortgage: a house bought outright can be bought on the line too.
 */
function FundingPanel(props: {
  inputs: DealInputs;
  r: ScenarioResult;
  color: string | null;
  patch: (change: Partial<DealInputs>) => void;
}): ReactElement {
  const { inputs, r, color, patch } = props;
  const onLine = inputs.upfrontFunding === "sbloc";
  const standing = sblocStanding(inputs, r.sblocDrawnCents);
  return (
    <Panel title="Where the upfront money comes from">
      <div role="group" aria-label="Where the upfront money comes from" style={{ display: "flex", gap: 6, marginBottom: 12 }}>
        {(
          [
            ["cash", "Your cash"],
            ["sbloc", "Credit line (SBLOC)"],
          ] as const
        ).map(([funding, label]) => (
          <button
            key={funding}
            type="button"
            aria-pressed={inputs.upfrontFunding === funding}
            onClick={() => patch({ upfrontFunding: funding })}
            style={{
              flex: 1,
              padding: "9px 12px",
              borderRadius: 11,
              fontSize: 13.5,
              fontWeight: 600,
              border: `1px solid ${inputs.upfrontFunding === funding ? hero.border(color, 0.45) : "var(--line)"}`,
              background: inputs.upfrontFunding === funding ? hero.tint(color, 14) : "var(--panel)",
              color: "var(--ink)",
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <Field
        label="Your investments earn now (% a year)"
        hint="How your portfolio is doing. Enter a minus if it is down. If your cash is not coming out of investments, enter 0 here and below."
      >
        <NumericInput
          value={inputs.sblocGrowthPct}
          onChange={(v) => patch({ sblocGrowthPct: Math.min(1000, Math.max(-100, v)) })}
          maxFractionDigits={2}
          min={-100}
        />
      </Field>
      <Field
        label="Settling to (% a year)"
        hint="By year five. 10 is about what the S&P 500 returned a year from 1928 to 2025, dividends reinvested."
      >
        <NumericInput
          value={inputs.sblocGrowthLongRunPct}
          onChange={(v) => patch({ sblocGrowthLongRunPct: Math.min(100, v) })}
          maxFractionDigits={2}
          min={0}
        />
      </Field>
      {!onLine ? (
        <Note>
          The down payment and any closing costs or repairs not in the loan. Switch to the credit
          line to borrow it against your investments instead of selling them. What your cash would
          have earned if it stayed invested counts against the deal over ten years.
        </Note>
      ) : (
        <>
          <Field label="Share from the line (%)" hint="100 borrows all of it. The rest is your own cash.">
            <NumericInput
              value={inputs.sblocSharePct}
              onChange={(v) => patch({ sblocSharePct: Math.min(100, v) })}
              maxFractionDigits={2}
              min={0}
            />
          </Field>
          <Field
            label="Credit line rate (%)"
            hint="A placeholder until you enter your quote. Published rates ran about 5.8% to 8.3% in November 2026, lower for bigger lines."
          >
            <NumericInput
              value={inputs.sblocRatePct}
              onChange={(v) => patch({ sblocRatePct: v })}
              maxFractionDigits={4}
              min={0}
            />
          </Field>
          <Field label="Paying it back">
            <Select
              value={inputs.sblocRepayment}
              onChange={(e) => patch({ sblocRepayment: e.target.value as DealInputs["sblocRepayment"] })}
            >
              <option value="interest_only">Interest only, repaid when you sell</option>
              <option value="pay_down">Pay it down from the rent</option>
            </Select>
          </Field>
          {inputs.sblocRepayment === "pay_down" && (
            <Field label="Years to pay it off">
              <NumericInput
                value={inputs.sblocPaydownYears}
                onChange={(v) => patch({ sblocPaydownYears: Math.min(50, Math.max(1, Math.round(v))) })}
                maxFractionDigits={0}
                min={1}
              />
            </Field>
          )}
          <Money
            label="Investments pledged"
            value={inputs.sblocPortfolioCents}
            onChange={(v) => patch({ sblocPortfolioCents: v })}
          />
          <Field
            label="Lender lends up to (%)"
            hint="Of what you pledge. Usually 50% to 95%, depending on what you hold."
          >
            <NumericInput
              value={inputs.sblocAdvancePct}
              onChange={(v) => patch({ sblocAdvancePct: Math.min(100, v) })}
              maxFractionDigits={2}
              min={0}
            />
          </Field>
          <Money
            label="Already borrowed on the line"
            value={inputs.sblocOtherBalanceCents}
            onChange={(v) => patch({ sblocOtherBalanceCents: v })}
          />
          <Derived label="Upfront money needed" value={formatCents(r.upfrontCapitalCents)} />
          <Derived label="From the credit line" value={formatCents(r.sblocDrawnCents)} />
          <Derived label="From your own cash" value={formatCents(r.investedCents)} />
          <Derived label="Credit line payment / mo" value={formatCents(Math.round(r.sblocPaymentCents / 12))} strong />
          {standing && <Derived label="Borrowing limit" value={formatCents(standing.limitCents)} />}
          <Note>
            Retirement accounts usually can&apos;t be pledged. If you are also taking a mortgage, ask
            that lender how it treats a borrowed down payment. The interest on what is already
            borrowed is not charged to this property.
            {inputs.dealKind === "build" ? " Interest during construction is not counted." : ""}
          </Note>
        </>
      )}
    </Panel>
  );
}

/**
 * What borrowing the upfront money does to the deal.
 *
 * Three questions, in the order they matter: does the rent carry the line as
 * well, does the line stretch to this, and what happens when the rate or the
 * market moves. The last two are the risks particular to this kind of loan:
 * the rate floats, and the lender can demand money when the portfolio falls.
 */
function CreditLinePanel(props: {
  inputs: DealInputs;
  r: ScenarioResult;
  ownCash: ScenarioResult;
  rateUp: ScenarioResult;
  standing: SblocStanding | null;
}): ReactElement {
  const { inputs, r, ownCash, rateUp, standing } = props;
  const earns = ownCash.cashOnCashPct ?? 0;
  const rate = inputs.sblocRatePct;
  const over = standing !== null && standing.roomCents < 0;
  const covers = r.sblocGrowthTenYearCents >= r.sblocInterestTenYearCents;
  return (
    <Panel title="The credit line">
      {r.sblocDrawnCents > 0 && (
        <p style={{ margin: "0 0 10px", fontSize: 14, fontWeight: 600 }}>
          {`The upfront money earns ${earns.toFixed(1)}% a year here and the line costs ${rate}%. `}
          {r.monthlyCashFlowCents >= 0
            ? "The rent covers the line's payment."
            : `The rent falls ${formatCents(-r.monthlyCashFlowCents)} a month short of covering everything.`}
        </p>
      )}
      {r.sblocDrawnCents > 0 && (
        <p style={{ margin: "0 0 10px", fontSize: 14, fontWeight: 600, color: covers ? "var(--ok)" : "var(--crit)" }}>
          {`Over ten years the investments you keep are expected to earn ${formatCents(r.sblocGrowthTenYearCents)} on what you borrowed, ${
            covers ? "which covers" : "which does not cover"
          } the line's ${formatCents(r.sblocInterestTenYearCents)} of interest.`}
        </p>
      )}
      {over && (
        <p role="alert" style={{ margin: "0 0 10px", fontSize: 13.5, fontWeight: 600, color: "var(--crit)" }}>
          This needs {formatCents(-standing.roomCents)} more than the line allows.
        </p>
      )}
      <Grid>
        <Stat label="Borrowed on the line" value={formatCents(r.sblocDrawnCents)} note={`of ${formatCents(r.upfrontCapitalCents)} needed up front`} />
        <Stat
          label="Line payment"
          value={`${formatCents(Math.round(r.sblocPaymentCents / 12))}/mo`}
          note={inputs.sblocRepayment === "pay_down" ? `paid off in ${inputs.sblocPaydownYears} years` : "interest only"}
        />
        <Stat
          label="Investment growth"
          value={`${formatCents(Math.round(r.sblocGrowthCents / 12))}/mo`}
          note="ten-year average, on what you borrowed; it is not cash in hand"
        />
        <Stat
          label="Cash flow with growth"
          value={`${formatCents(cashFlowWithGrowth(r))}/mo`}
          note={`in cash alone: ${formatCents(r.monthlyCashFlowCents)}/mo`}
          tone={cashFlowWithGrowth(r) >= 0 ? "ok" : "bad"}
        />
        <Stat
          label="Left on the line"
          value={standing === null ? "—" : formatCents(Math.max(0, standing.roomCents))}
          note={standing === null ? "enter the investments you'd pledge" : `of a ${formatCents(standing.limitCents)} limit`}
          tone={over ? "bad" : undefined}
        />
        <Stat
          label="Market drop before a call"
          value={standing === null ? "—" : `${standing.dropToCallPct.toFixed(0)}%`}
          note="how far the investments can fall before the lender can ask for money"
          tone={standing !== null && standing.dropToCallPct < 20 ? "bad" : undefined}
        />
        <Stat
          label="If the rate rises 2 points"
          value={`${formatCents(rateUp.monthlyCashFlowCents)}/mo`}
          note="cash flow; these rates float"
          tone={rateUp.monthlyCashFlowCents >= 0 ? "ok" : "bad"}
        />
        <Stat
          label="Same deal on your own cash"
          value={`${formatCents(ownCash.monthlyCashFlowCents)}/mo`}
          note={`${formatCents(profitAfterForgone(ownCash))} over ten years after the growth you would give up, against ${formatCents(profitAfterForgone(r))} on the line`}
        />
      </Grid>
      <Note>
        Borrowing leaves {formatCents(r.sblocDrawnCents)} of your investments in place. Only growth
        on that much is counted, since the rest would grow either way. It is before tax, does not
        compound, and stays in your portfolio, so the line&apos;s payment still has to come from the
        rent or your pocket. The lender can also call the loan, often with only two
        or three days to respond.
      </Note>
    </Panel>
  );
}

/** A percentage, or a dash when there is nothing to take a percentage of. */
function percent(value: number | null): string {
  return value === null ? "—" : `${value.toFixed(1)}%`;
}

// ------------------------------------------------------------------ furniture

function Pct(props: { label: string; value: number; onChange: (pct: number) => void }): ReactElement {
  return (
    <Field label={`${props.label} (%)`}>
      {/* Four decimals: a Dare County rate is 0.5432%, and rounding it to two
          moves the annual tax by hundreds of dollars. */}
      <NumericInput value={props.value} onChange={props.onChange} maxFractionDigits={4} />
    </Field>
  );
}

function Compare(props: {
  title: string;
  r: ScenarioResult;
  better: boolean;
  betterLabel: string;
  color: string | null;
}): ReactElement {
  const { r } = props;
  return (
    <div
      style={{
        border: `1px solid ${props.better ? hero.border(props.color, 0.45) : "var(--line)"}`,
        borderRadius: 12,
        background: "var(--panel-2)",
        padding: "12px 14px",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
        <span style={{ fontSize: 14, fontWeight: 700 }}>{props.title}</span>
        {props.better && (
          <span
            className="kr-label"
            style={{
              marginLeft: "auto",
              fontSize: 8.5,
              padding: "2px 7px",
              borderRadius: 999,
              background: hero.tint(props.color, 18),
              color: "var(--ink-2)",
            }}
          >
            {props.betterLabel}
          </span>
        )}
      </div>
      <Derived label="Cash invested" value={formatCents(r.investedCents)} />
      <Derived label="Monthly cash flow" value={formatCents(r.monthlyCashFlowCents)} />
      <Derived label="Cash-on-cash" value={percent(r.cashOnCashPct)} />
      <Derived label="10-yr IRR" value={r.irrPct === null ? "—" : `${r.irrPct.toFixed(1)}%`} />
      <Derived label="10-yr total profit" value={formatCents(r.totalProfitCents)} />
      <Derived label="Growth given up on your cash" value={formatCents(r.forgoneGrowthTenYearCents)} />
      <Derived label="Profit after that" value={formatCents(profitAfterForgone(r))} strong />
    </div>
  );
}

function Row(props: { label: string; cents: number; strong?: boolean; neutral?: boolean }): ReactElement {
  const tone = props.neutral ? undefined : props.cents >= 0 ? "ok" : "bad";
  return (
    <tr style={{ borderTop: "1px solid var(--line-soft)" }}>
      <Td>{props.strong ? <strong>{props.label}</strong> : props.label}</Td>
      <Td align="right" tone={tone}>
        {formatCents(Math.round(props.cents / 12))}
      </Td>
      <Td align="right" tone={tone}>
        {formatCents(props.cents)}
      </Td>
    </tr>
  );
}
