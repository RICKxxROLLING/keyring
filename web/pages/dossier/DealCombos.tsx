import { useEffect, useRef, useState, type CSSProperties, type ReactElement } from "react";
import type {
  DealAnalysis,
  DealInputs,
  DealScenario,
  ScenarioResult,
} from "../../../shared/deal-analysis";
import {
  comboPatch,
  EMPTY_POINTS_PER_PCT_OVER,
  FUTURES,
  searchCombos,
  simulateCombo,
  SPREAD,
  type ComboGoal,
  type ComboOutcome,
  type ComboResult,
  type ComboSearch,
} from "../../../shared/deal-combos";
import { Button } from "../../components/Button";
import { Field, Select } from "../../components/Form";
import { hero } from "../../components/KeyGlyph";
import { NumericInput } from "../../components/NumericInput";
import { Grid, Money, Note, Panel, Stat, Td, Th } from "./DealFurniture";

/**
 * Finding the combination that works: price, down payment and rent.
 *
 * Two ways at the same question. The sliders are for feeling it out — drag one
 * and every answer on the page follows. The finder is for being told: it tries
 * the combinations itself, each against many possible futures, and says which
 * came out best.
 */

const PRICE_STEP = 1_000_00;
const RENT_STEP = 25_00;

/** Whole dollars. Cents that change with every nudge of a slider are only noise. */
function whole(cents: number): string {
  const dollars = Math.round(cents / 100);
  return `${dollars < 0 ? "-" : ""}$${Math.abs(dollars).toLocaleString("en-US")}`;
}

/* ---------------------------------------------------------------- sliders -- */

interface Range {
  min: number;
  max: number;
}

/** Half to one and a half times the value, on whole steps; `empty` when there is none yet. */
function around(value: number, step: number, empty: number): Range {
  if (value <= 0) return { min: 0, max: empty };
  return {
    min: Math.floor((value * 0.5) / step) * step,
    max: Math.ceil((value * 1.5) / step) * step,
  };
}

/**
 * The ends of a slider, which stay put while it is dragged.
 *
 * Worked out from the current value on every render, they would slide away
 * under the thumb. So they move only when the value lands outside them, which
 * a drag cannot do and typing a new figure in the inputs can.
 */
function useSteadyRange(value: number, step: number, empty: number): Range {
  const [range, setRange] = useState(() => around(value, step, empty));
  if (value < range.min || value > range.max) {
    const next = around(value, step, empty);
    setRange(next);
    return next;
  }
  return range;
}

function Slider(props: {
  label: string;
  value: number;
  range: Range;
  step: number;
  /** The value in words, shown above the slider and read out by it. */
  text: string;
  ends: [string, string];
  color: string | null;
  disabled?: boolean;
  onChange: (value: number) => void;
}): ReactElement {
  const { min, max } = props.range;
  const at = ((props.value - min) / Math.max(1, max - min)) * 100;
  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "baseline" }}>
        <span style={{ fontSize: 13, fontWeight: 600, color: "var(--ink-2)" }}>{props.label}</span>
        <span className="kr-tabular" style={{ fontSize: 17, fontWeight: 700 }}>
          {props.text}
        </span>
      </div>
      <input
        type="range"
        className="kr-slider"
        aria-label={`Slide the ${props.label.toLowerCase()}`}
        aria-valuetext={props.text}
        min={min}
        max={max}
        step={props.step}
        value={props.value}
        disabled={props.disabled}
        onChange={(e) => props.onChange(Number(e.target.value))}
        style={
          { "--slider-color": hero.solid(props.color), "--slider-at": `${Math.min(100, at)}%` } as CSSProperties
        }
      />
      <div
        className="kr-tabular"
        aria-hidden="true"
        style={{
          display: "flex",
          justifyContent: "space-between",
          marginTop: -8,
          fontSize: 11,
          color: "var(--ink-3)",
        }}
      >
        <span>{props.ends[0]}</span>
        <span>{props.ends[1]}</span>
      </div>
    </div>
  );
}

/** The inputs a slider can move, for telling whether any has been. */
const SLID = ["priceCents", "downPaymentMode", "downPayment", "monthlyRentCents", "rentPerUnitCents"] as const;

export function NumberSliders(props: {
  inputs: DealInputs;
  /** The same plan as last saved, to go back to. */
  saved: DealInputs | null;
  scenario: DealScenario;
  r: ScenarioResult;
  color: string | null;
  patch: (change: Partial<DealInputs>) => void;
}): ReactElement {
  const { inputs, saved, r, color, patch } = props;
  const isBuild = inputs.dealKind === "build";
  const rentKey = isBuild ? "rentPerUnitCents" : "monthlyRentCents";
  const rent = inputs[rentKey];
  const asPct = inputs.downPaymentMode === "percent";
  const financed = props.scenario === "financed";

  const price = useSteadyRange(inputs.priceCents, PRICE_STEP, 1_000_000_00);
  const rents = useSteadyRange(rent, RENT_STEP, 10_000_00);
  // Everything there is to pay for: the most a down payment can be.
  const allOfIt = Math.max(PRICE_STEP, Math.ceil((r.downPaymentCents + r.loanCents) / PRICE_STEP) * PRICE_STEP);
  const down: Range = asPct ? { min: 0, max: 100 } : { min: 0, max: allOfIt };

  const moved = saved !== null && SLID.some((key) => inputs[key] !== saved[key]);

  return (
    <Panel title="Play with the numbers">
      <div style={{ display: "grid", gap: 14 }}>
        <Slider
          label={isBuild ? "Land price" : "Purchase price"}
          value={inputs.priceCents}
          range={price}
          step={PRICE_STEP}
          text={whole(inputs.priceCents)}
          ends={[whole(price.min), whole(price.max)]}
          color={color}
          onChange={(v) => patch({ priceCents: v })}
        />
        <Slider
          label="Down payment"
          value={inputs.downPayment}
          range={down}
          step={asPct ? 1 : PRICE_STEP}
          text={
            !financed
              ? "No mortgage"
              : asPct
                ? `${Number(inputs.downPayment.toFixed(2))}% · ${whole(r.downPaymentCents)}`
                : whole(inputs.downPayment)
          }
          ends={asPct ? ["0%", "100%"] : [whole(0), whole(down.max)]}
          color={color}
          disabled={!financed}
          onChange={(v) => patch({ downPayment: v })}
        />
        <Slider
          label={isBuild ? "Rent per unit" : "Monthly rent"}
          value={rent}
          range={rents}
          step={RENT_STEP}
          text={`${whole(rent)}/mo`}
          ends={[whole(rents.min), whole(rents.max)]}
          color={color}
          onChange={(v) => patch({ [rentKey]: v })}
        />
      </div>

      {/* Repeated from further down so the answer moves next to the thumb that
          is moving it, on a phone above all. */}
      <div style={{ display: "grid", gap: 8, gridTemplateColumns: "repeat(3, minmax(0, 1fr))", marginTop: 14 }}>
        <Live label="Cash flow/mo" value={whole(r.monthlyCashFlowCents)} good={r.monthlyCashFlowCents >= 0} />
        <Live
          label="Cash-on-cash"
          value={r.cashOnCashPct === null ? "—" : `${r.cashOnCashPct.toFixed(1)}%`}
          good={r.cashOnCashPct === null ? undefined : r.cashOnCashPct >= 0}
        />
        <Live label="10-yr profit" value={whole(r.totalProfitCents)} good={r.totalProfitCents >= 0} />
      </div>

      {moved && (
        <Button
          type="button"
          variant="secondary"
          style={{ marginTop: 12 }}
          onClick={() => patch(Object.fromEntries(SLID.map((key) => [key, saved[key]])))}
        >
          Put these back to the saved numbers
        </Button>
      )}
      <Note>
        Everything on the page follows as you drag. Nothing is kept until you save.
        {isBuild || inputs.arvCents !== null
          ? ""
          : " The after-repair value is worked out from the price, so it moves with it; set it manually to hold it still."}
      </Note>
    </Panel>
  );
}

function Live(props: { label: string; value: string; good?: boolean }): ReactElement {
  return (
    <div style={{ padding: "9px 10px", borderRadius: 11, background: "var(--panel-2)", minWidth: 0 }}>
      <span className="kr-label" style={{ display: "block", fontSize: 8.5 }}>
        {props.label}
      </span>
      <span
        className="kr-tabular"
        style={{
          display: "block",
          marginTop: 3,
          fontSize: 16,
          fontWeight: 700,
          color: props.good === undefined ? "var(--ink)" : props.good ? "var(--ok)" : "var(--crit)",
        }}
      >
        {props.value}
      </span>
    </div>
  );
}

/* ----------------------------------------------------------------- finder -- */

const GOALS: Record<ComboGoal, string> = {
  cash_flow: "Most monthly cash flow",
  safe_cash_flow: "Best cash flow if things go badly",
  return: "Highest return on your cash",
  profit: "Most profit over ten years",
};

/** What the form holds. The limit is 0 when there is none. */
interface Form extends Omit<ComboSearch, "maxUpfrontCents"> {
  limitCents: number;
}

interface Run {
  result: ComboResult;
  now: ComboOutcome;
  /** What it was run on, to tell when the page has moved on since. */
  ranOn: string;
}

/** Everything a run depends on, except the three things it is choosing. */
function dependsOn(inputs: DealInputs, scenario: DealScenario, form: Form): string {
  const rest: Partial<DealInputs> = { ...inputs };
  for (const key of SLID) delete rest[key];
  delete rest.arvCents;
  return JSON.stringify([rest, scenario, form]);
}

/** Longest the search holds the page before letting it draw, in milliseconds. */
const SLICE_MS = 25;

export function ComboFinder(props: {
  /** The plan on screen, utilities already worked out. */
  inputs: DealInputs;
  scenario: DealScenario;
  analysis: DealAnalysis;
  patch: (change: Partial<DealInputs>) => void;
}): ReactElement {
  const { inputs, scenario, analysis, patch } = props;
  const isBuild = inputs.dealKind === "build";
  const financed = scenario === "financed";
  const rent = isBuild ? inputs.rentPerUnitCents : inputs.monthlyRentCents;
  const { downPaymentCents, loanCents } = analysis.financed;
  const downPct =
    inputs.downPaymentMode === "percent"
      ? inputs.downPayment
      : (downPaymentCents / Math.max(1, downPaymentCents + loanCents)) * 100;
  // With the line paying for everything there is no cash to earn a return on.
  const noOwnCash = inputs.upfrontFunding === "sbloc" && inputs.sblocSharePct >= 100;

  /**
   * Null until opened. Filled from the plan then and not kept in step after:
   * using a result changes the plan's rent, and a market rent that followed it
   * would climb a little further with every run.
   */
  const [form, setForm] = useState<Form | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [run, setRun] = useState<Run | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );

  function fromPlan(): Form {
    const to = (value: number, step: number): number => Math.round(value / step) * step;
    return {
      goal: form?.goal ?? "cash_flow",
      limitCents: form?.limitCents ?? 0,
      priceLowCents: to(inputs.priceCents * 0.9, PRICE_STEP),
      priceHighCents: inputs.priceCents,
      // Around what lenders ask on a rental, stretched to take in this plan.
      downLowPct: Math.min(15, Math.floor(downPct)),
      downHighPct: Math.min(100, Math.max(40, Math.ceil(downPct))),
      rentLowCents: to(rent * 0.9, RENT_STEP),
      rentHighCents: to(rent * 1.1, RENT_STEP),
      marketRentCents: rent,
      worthCents: analysis.arvCents,
    };
  }

  const ready = inputs.priceCents > 0 && rent > 0;
  if (!form) {
    return (
      <Panel title="Find the best combination">
        <p style={{ margin: "0 0 12px", fontSize: 13.5, color: "var(--ink-2)" }}>
          {ready
            ? `Tries hundreds of prices, down payments and rents, each against ${FUTURES.toLocaleString("en-US")} possible futures, and shows which works best.`
            : `Enter a price and a rent first, and this can look for the best combination around them.`}
        </p>
        <Button type="button" allowOffline disabled={!ready} onClick={() => setForm(fromPlan())}>
          Set it up
        </Button>
      </Panel>
    );
  }

  const goal: ComboGoal = form.goal === "return" && noOwnCash ? "cash_flow" : form.goal;
  const update = (change: Partial<Form>): void => setForm({ ...form, ...change });
  const key = dependsOn(inputs, scenario, { ...form, goal });
  const running = progress !== null;

  function start(f: Form): void {
    const { limitCents, ...rest } = f;
    const search: ComboSearch = {
      ...rest,
      goal,
      maxUpfrontCents: limitCents > 0 ? limitCents : null,
      ...(financed ? {} : { downLowPct: downPct, downHighPct: downPct }),
    };
    const now = simulateCombo(inputs, scenario, { priceCents: inputs.priceCents, downPct, rentCents: rent }, search);
    const steps = searchCombos(inputs, scenario, search);
    setProgress(0);
    const slice = (): void => {
      const until = performance.now() + SLICE_MS;
      for (;;) {
        const step = steps.next();
        if (step.done) {
          setRun({ result: step.value, now, ranOn: key });
          setProgress(null);
          return;
        }
        if (performance.now() >= until) {
          setProgress(step.value);
          timer.current = setTimeout(slice, 0);
          return;
        }
      }
    };
    timer.current = setTimeout(slice, 0);
  }

  return (
    <Panel title="Find the best combination">
      <div
        style={{
          display: "grid",
          columnGap: 12,
          gridTemplateColumns: "repeat(auto-fit, minmax(min(150px, 100%), 1fr))",
          alignItems: "end",
        }}
      >
        <div style={{ gridColumn: "1 / -1" }}>
          <Field label="What matters most">
            <Select value={goal} onChange={(e) => update({ goal: e.target.value as ComboGoal })}>
              {(Object.keys(GOALS) as ComboGoal[]).map((g) => (
                <option key={g} value={g} disabled={g === "return" && noOwnCash}>
                  {GOALS[g]}
                  {g === "return" && noOwnCash ? " (none of your cash is in)" : ""}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Money label="Price from" value={form.priceLowCents} onChange={(v) => update({ priceLowCents: v })} />
        <Money label="Price to" value={form.priceHighCents} onChange={(v) => update({ priceHighCents: v })} />
        {financed && (
          <>
            <Percent label="Down from (%)" value={form.downLowPct} onChange={(v) => update({ downLowPct: v })} />
            <Percent label="Down to (%)" value={form.downHighPct} onChange={(v) => update({ downHighPct: v })} />
          </>
        )}
        <Money label="Rent from" value={form.rentLowCents} onChange={(v) => update({ rentLowCents: v })} />
        <Money label="Rent to" value={form.rentHighCents} onChange={(v) => update({ rentHighCents: v })} />
        <Money
          label={isBuild ? "Market rent per unit" : "Market rent"}
          value={form.marketRentCents}
          onChange={(v) => update({ marketRentCents: v })}
        />
        <Money
          label={isBuild ? "Worth once built" : "Worth after repairs"}
          value={form.worthCents}
          onChange={(v) => update({ worthCents: v })}
        />
        <Money
          label="Most money up front (0 = no limit)"
          value={form.limitCents}
          onChange={(v) => update({ limitCents: v })}
        />
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <Button type="button" allowOffline onClick={() => start(form)} disabled={running || !ready || form.marketRentCents <= 0}>
          {running ? `Trying combinations… ${Math.round((progress ?? 0) * 100)}%` : run ? "Run it again" : "Find the best"}
        </Button>
        <Button type="button" variant="secondary" disabled={running} onClick={() => setForm(fromPlan())}>
          Reset the ranges to this plan
        </Button>
      </div>

      {run && !running && (
        <Results
          run={run}
          goal={goal}
          stale={run.ranOn !== key}
          form={form}
          financed={financed}
          isBuild={isBuild}
          onUse={(combo) => patch(comboPatch(inputs, scenario, combo, form.worthCents))}
        />
      )}

      <details style={{ marginTop: 12 }}>
        <summary className="kr-label" style={{ cursor: "pointer", fontSize: 9, color: "var(--ink-3)" }}>
          What it assumes
        </summary>
        <Note>
          Each future starts from your own inputs and moves them at random, all at once. Two times in
          three they stay within: market rent {SPREAD.marketRentPct}%, vacancy {SPREAD.vacancyPts}{" "}
          points, repairs and CapEx {SPREAD.repairsPct}%, insurance {SPREAD.insurancePct}%, mortgage
          rate {SPREAD.mortgageRatePts} points, credit line rate {SPREAD.sblocRatePts} points, and
          ten-year growth of {SPREAD.appreciationPts} points for the value and {SPREAD.rentGrowthPts}{" "}
          for rent and expenses.
        </Note>
        <Note>
          Rent above the market sits empty longer: {EMPTY_POINTS_PER_PCT_OVER} more points of vacancy,
          about a week a year, for every 1% over. These are Keyring&apos;s round figures, not data for
          this area. Closing costs stay as entered.
          {isBuild
            ? " The worth is held still here while the land price moves; the rest of the page values a build at what it cost, so its ten-year profit can differ."
            : " The worth is held still while the price moves, so paying less is a gain and not a cheaper house."}
        </Note>
      </details>
    </Panel>
  );
}

function Percent(props: { label: string; value: number; onChange: (v: number) => void }): ReactElement {
  return (
    <Field label={props.label}>
      <NumericInput
        value={props.value}
        onChange={(v) => props.onChange(Math.min(100, v))}
        maxFractionDigits={2}
        min={0}
      />
    </Field>
  );
}

function Results(props: {
  run: Run;
  goal: ComboGoal;
  stale: boolean;
  form: Form;
  financed: boolean;
  isBuild: boolean;
  onUse: (combo: ComboOutcome) => void;
}): ReactElement {
  const { run, form, financed, isBuild } = props;
  const { best, byPrice } = run.result;
  const pct = (n: number): string => `${Number(n.toFixed(1))}%`;

  if (!best) {
    return (
      <p role="alert" style={{ margin: "14px 0 0", fontSize: 13.5, fontWeight: 600, color: "var(--crit)" }}>
        Every combination needs more money up front than
        {form.limitCents > 0 ? " your limit" : " the credit line has left"}. Lower the price or the down
        payment range, or raise the limit.
      </p>
    );
  }

  const downHigh = Math.max(form.downLowPct, form.downHighPct);
  const downLow = Math.min(form.downLowPct, form.downHighPct);
  const edge =
    !financed || downLow === downHigh
      ? null
      : best.downPct >= downHigh
        ? "It picked the top of your down payment range: more down keeps helping this goal, so the real limit is how much money you want tied up in it."
        : best.downPct <= downLow
          ? "It picked the bottom of your down payment range: less down keeps helping this goal, so check the lowest your lender will take."
          : null;

  return (
    <div style={{ marginTop: 16 }}>
      {props.stale && (
        <p role="status" style={{ margin: "0 0 10px", fontSize: 13, fontWeight: 600, color: "var(--warn)" }}>
          The numbers have changed since this ran. Run it again to bring it up to date.
        </p>
      )}
      <p style={{ margin: "0 0 10px", fontSize: 15, fontWeight: 600 }}>
        {`Best: ${whole(best.priceCents)}${isBuild ? " for the land" : ""}, ${financed ? `${pct(best.downPct)} down, ` : ""}renting at ${whole(best.rentCents)}/mo${isBuild ? " a unit" : ""}.`}
      </p>
      <Grid>
        <Stat
          label="Typical cash flow"
          value={`${whole(best.cashFlowCents)}/mo`}
          note={`you started at ${whole(run.now.cashFlowCents)}/mo`}
          tone={best.cashFlowCents >= 0 ? "ok" : "bad"}
        />
        <Stat
          label="If things go badly"
          value={`${whole(best.badCashFlowCents)}/mo`}
          note="one future in ten is worse than this"
          tone={best.badCashFlowCents >= 0 ? "ok" : "bad"}
        />
        <Stat
          label="Pays for itself"
          value={`${Math.round(best.coversPct)}%`}
          note={`of futures, in year one. You started at ${Math.round(run.now.coversPct)}%`}
        />
        <Stat label="Money up front" value={whole(best.upfrontCents)} note={`you started at ${whole(run.now.upfrontCents)}`} />
      </Grid>
      <Button type="button" allowOffline style={{ marginTop: 12 }} onClick={() => props.onUse(best)}>
        Use this combination
      </Button>

      <h4 className="kr-label" style={{ margin: "18px 0 4px", fontSize: 9.5 }}>
        The best at each price
      </h4>
      <div className="kr-scroll-x">
        <table style={{ width: "100%", minWidth: 640, borderCollapse: "collapse", fontSize: 13 }}>
          <thead>
            <tr>
              <Th>{isBuild ? "Land price" : "Price"}</Th>
              {financed && <Th align="right">Down</Th>}
              <Th align="right">Rent /mo</Th>
              <Th align="right">Up front</Th>
              <Th align="right">Cash flow /mo</Th>
              <Th align="right">If bad</Th>
              <Th align="right">Return</Th>
              <Th align="right">10-yr profit</Th>
              <Th align="right">Pays for itself</Th>
            </tr>
          </thead>
          <tbody>
            {byPrice.map((row) => (
              <OutcomeRow
                key={row.priceCents}
                name={
                  row.best ? (
                    <button
                      type="button"
                      aria-label={`Use the best combination at ${whole(row.priceCents)}`}
                      onClick={() => props.onUse(row.best!)}
                      style={{ textDecoration: "underline", fontWeight: row.best === best ? 700 : 500 }}
                    >
                      {whole(row.priceCents)}
                    </button>
                  ) : (
                    whole(row.priceCents)
                  )
                }
                o={row.best}
                financed={financed}
              />
            ))}
            <OutcomeRow name="Where you started" o={run.now} financed={financed} />
          </tbody>
        </table>
      </div>
      <Note>
        A lower price always does better, so each row is the best you can do if that is the price you
        get. Pick a price to put its row on the page. {edge}{" "}
        {`${run.result.combosTried.toLocaleString("en-US")} combinations, ${FUTURES.toLocaleString("en-US")} futures each. The figures are the middle one, so they can sit a little under the rest of the page, where nothing goes wrong.`}
      </Note>
    </div>
  );
}

function OutcomeRow(props: {
  name: ReactElement | string;
  o: ComboOutcome | null;
  financed: boolean;
}): ReactElement {
  const { o } = props;
  return (
    <tr style={{ borderTop: "1px solid var(--line-soft)" }}>
      <Td>{props.name}</Td>
      {o ? (
        <>
          {props.financed && <Td align="right">{`${Number(o.downPct.toFixed(1))}%`}</Td>}
          <Td align="right">{whole(o.rentCents)}</Td>
          <Td align="right">{whole(o.upfrontCents)}</Td>
          <Td align="right" tone={o.cashFlowCents >= 0 ? "ok" : "bad"}>
            {whole(o.cashFlowCents)}
          </Td>
          <Td align="right" tone={o.badCashFlowCents >= 0 ? "ok" : "bad"}>
            {whole(o.badCashFlowCents)}
          </Td>
          <Td align="right">{o.returnPct === null ? "—" : `${o.returnPct.toFixed(1)}%`}</Td>
          <Td align="right">{whole(o.profitCents)}</Td>
          <Td align="right">{`${Math.round(o.coversPct)}%`}</Td>
        </>
      ) : (
        <td colSpan={props.financed ? 8 : 7} style={{ padding: "6px 8px", color: "var(--ink-3)" }}>
          Needs more money up front than you have
        </td>
      )}
    </tr>
  );
}
