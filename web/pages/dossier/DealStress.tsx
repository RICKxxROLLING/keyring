import { useMemo, useState, type ReactElement } from "react";
import type { DealInputs, DealScenario } from "../../../shared/deal-analysis";
import {
  DEFAULT_SWINGS,
  FUTURES,
  stressTest,
  type StressCause,
  type Swings,
} from "../../../shared/deal-stress";
import { Field } from "../../components/Form";
import { NumericInput } from "../../components/NumericInput";
import { Grid, Money, Note, Panel, Stat } from "./DealFurniture";
import { whole } from "./DealSliders";

/**
 * Whether the numbers on the page hold up, as a pass or a fail.
 *
 * Runs as you go, like the rest of the page: a thousand futures take a few
 * milliseconds, so there is no button to press and nothing to go stale.
 */

/** Passing four futures in five is a pass, until told otherwise. */
const DEFAULT_BAR_PCT = 80;

const CAUSES: Record<StressCause, string> = {
  rent: "rent coming in lower than you entered",
  vacancy: "higher vacancy",
  repairs: "higher repairs",
  insurance: "higher insurance",
  mortgageRate: "a higher mortgage rate",
  sblocRate: "a higher credit line rate",
  market: "your investments growing less",
};

/** Rounded, but never to a certainty it has not earned: 99.9% is not "100%". */
function share(pct: number): string {
  if (pct > 99 && pct < 100) return "99%";
  if (pct > 0 && pct < 1) return "1%";
  return `${Math.round(pct)}%`;
}

export function StressTest(props: {
  /** The plan on screen, utilities already worked out. */
  inputs: DealInputs;
  scenario: DealScenario;
}): ReactElement {
  const { inputs, scenario } = props;
  const [minCashFlowCents, setMinCashFlow] = useState(0);
  const [barPct, setBar] = useState(DEFAULT_BAR_PCT);
  const [swings, setSwings] = useState<Swings>(DEFAULT_SWINGS);

  const rent = inputs.dealKind === "build" ? inputs.rentPerUnitCents : inputs.monthlyRentCents;
  const ready = inputs.priceCents > 0 && rent > 0;
  // `inputs` is a new object on every render; what is in it is what matters.
  const key = JSON.stringify(inputs);
  const r = useMemo(
    () => stressTest(JSON.parse(key) as DealInputs, scenario, swings, minCashFlowCents),
    [key, scenario, swings, minCashFlowCents],
  );

  if (!ready) {
    return (
      <Panel title="Stress test">
        <p style={{ margin: 0, fontSize: 13.5, color: "var(--ink-2)" }}>
          Enter a price and a rent, and this shows how often the deal holds up when vacancy, repairs
          and rates vary.
        </p>
      </Panel>
    );
  }

  const pass = r.passPct >= barPct;
  const tone = pass ? { fg: "var(--ok)", bg: "var(--ok-fill)" } : { fg: "var(--crit)", bg: "var(--crit-fill)" };
  const { line } = r;
  // Whether any of your own cash is in, and so any growth given up.
  const usesCash = !line || inputs.sblocSharePct < 100;
  const swing = (name: string, field: keyof Swings): ReactElement => (
    <Percent label={name} value={swings[field]} onChange={(v) => setSwings({ ...swings, [field]: v })} />
  );

  return (
    <Panel title="Stress test">
      <div style={{ padding: "12px 14px", borderRadius: 12, background: tone.bg, border: `1px solid ${tone.fg}` }}>
        <div style={{ display: "flex", alignItems: "baseline", gap: 10, flexWrap: "wrap" }}>
          <span aria-hidden="true" style={{ color: tone.fg, fontWeight: 700 }}>
            {pass ? "✓" : "✕"}
          </span>
          <span style={{ fontSize: 18, fontWeight: 700, color: tone.fg }}>{pass ? "Pass" : "Fail"}</span>
          <span style={{ fontSize: 14.5, fontWeight: 600 }}>
            {`These numbers hold up in ${share(r.passPct)} of ${FUTURES.toLocaleString("en-US")} futures.`}
          </span>
        </div>
        <div
          aria-hidden="true"
          style={{ position: "relative", height: 8, marginTop: 10, borderRadius: 999, overflow: "hidden", background: "var(--crit)" }}
        >
          <div style={{ height: "100%", width: `${r.passPct}%`, background: "var(--ok)" }} />
          {/* The bar to clear. */}
          <div style={{ position: "absolute", top: 0, bottom: 0, left: `calc(${barPct}% - 1px)`, width: 2, background: "var(--ink)" }} />
        </div>
      </div>

      <div style={{ marginTop: 12 }}>
        <Grid>
          <Stat
            label={line ? "With growth, typical" : "Cash flow, typical"}
            value={`${whole(r.typicalCashFlowCents)}/mo`}
            note={`with bad luck: ${whole(r.badCashFlowCents)}/mo`}
            tone={r.typicalCashFlowCents > 0 ? "ok" : "bad"}
          />
          <Stat
            label={usesCash ? "10-yr vs staying invested" : "10-yr profit, typical"}
            value={whole(r.typicalProfitCents)}
            note={`with bad luck: ${whole(r.badProfitCents)}`}
            tone={r.typicalProfitCents > 0 ? "ok" : "bad"}
          />
          <Stat
            label="Falls short monthly"
            value={share(r.cashFlowFailPct)}
            note={r.mainCause ? `most often from ${CAUSES[r.mainCause]}` : "of futures, in year one"}
          />
          <Stat
            label={usesCash ? "Behind staying invested" : "No profit after 10 years"}
            value={share(r.profitFailPct)}
            note={usesCash ? "of futures, after ten years, sale included" : "of futures, sale included"}
          />
          {line && (
            <>
              <Stat
                label="Passes on rent alone"
                value={share(line.passInCashPct)}
                note="of futures, investment growth left out"
              />
              <Stat
                label="Growth covers the interest"
                value={share(line.growthCoversPct)}
                note="of futures, over ten years"
              />
              <Stat
                label="Lender could ask for money"
                value={line.callPct === null ? "—" : share(line.callPct)}
                note={
                  line.callPct === null
                    ? "enter the investments you'd pledge"
                    : "of futures, in at least one of the ten years"
                }
              />
            </>
          )}
        </Grid>
      </div>

      <div style={{ ...COLUMNS, marginTop: 14 }}>
        <Money label="Least cash flow that counts / mo" value={minCashFlowCents} onChange={setMinCashFlow} />
        <Percent label="Must pass this often (%)" value={barPct} onChange={(v) => setBar(Math.min(100, v))} />
      </div>
      <Note>
        A future passes when both are positive: the cash flow, and so your return, in year one, and
        the profit after ten years{usesCash ? ", less what your cash would have earned invested" : ""}. The deal passes when enough of them do. Bad luck means one
        future in ten is worse.
        {line ? " The cash flow counts the growth of the investments you borrow against." : ""}
        {` In each future your investments start at the ${inputs.sblocGrowthPct}% a year they earn now, settle to ${inputs.sblocGrowthLongRunPct}% by year five, and have good and bad market years along the way.`}
      </Note>

      <details style={{ marginTop: 12 }}>
        <summary className="kr-label" style={{ cursor: "pointer", fontSize: 9, color: "var(--ink-3)" }}>
          How much things vary
        </summary>
        <div style={{ ...COLUMNS, marginTop: 10 }}>
          {swing("Rent (±%)", "rentPct")}
          {swing("Vacancy (± points)", "vacancyPts")}
          {swing("Repairs & CapEx (±%)", "repairsPct")}
          {swing("Insurance (±%)", "insurancePct")}
          {scenario === "financed" && swing("Mortgage rate (± points)", "mortgageRatePts")}
          {line && swing("Credit line rate (± points)", "sblocRatePts")}
          {swing("Investments, any one year (± points)", "marketPts")}
          {swing("Yearly growth (± points)", "growthPts")}
        </div>
        <Note>
          Each future starts from your own inputs and moves all of these at random. About two in
          three land within the amounts above, and the rest go further. The starting amounts are
          round figures, not data for this area,
          except the investments, which use how far large US company stocks moved from year to year
          over 1981-2020. Changes here last until you leave the page.
        </Note>
      </details>
    </Panel>
  );
}

const COLUMNS = {
  display: "grid",
  columnGap: 12,
  gridTemplateColumns: "repeat(auto-fit, minmax(min(150px, 100%), 1fr))",
  alignItems: "end",
} as const;

function Percent(props: { label: string; value: number; onChange: (v: number) => void }): ReactElement {
  return (
    <Field label={props.label}>
      <NumericInput value={props.value} onChange={props.onChange} maxFractionDigits={2} min={0} />
    </Field>
  );
}
