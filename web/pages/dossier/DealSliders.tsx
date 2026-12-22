import { useState, type CSSProperties, type ReactElement } from "react";
import {
  cashFlowWithGrowth,
  profitAfterForgone,
  type DealInputs,
  type DealScenario,
  type ScenarioResult,
  type Verdict,
} from "../../../shared/deal-analysis";
import { verdictZones, type VerdictZone } from "../../../shared/deal-zones";
import { Button } from "../../components/Button";
import { hero } from "../../components/KeyGlyph";
import { Note, Panel } from "./DealFurniture";

/**
 * Price, down payment and rent, as sliders.
 *
 * For feeling a deal out: drag one and every answer on the page follows. Each
 * track is coloured by the verdict the page would give along it, so how far a
 * number can stretch before the deal changes is there at a glance.
 */

const PRICE_STEP = 1_000_00;
const RENT_STEP = 25_00;

/** Whole dollars. Cents that change with every nudge of a slider are only noise. */
export function whole(cents: number): string {
  const dollars = Math.round(cents / 100);
  return `${dollars < 0 ? "-" : ""}$${Math.abs(dollars).toLocaleString("en-US")}`;
}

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

/** What each stretch of a slider means, in the colours of the verdict above it. */
const ZONES: Record<Verdict, { label: string; onLine?: string; color: string }> = {
  pays_line: { label: "Rent pays the line too", color: "var(--best)" },
  profitable: { label: "Profitable", onLine: "Profitable with growth", color: "var(--ok)" },
  marginal: { label: "Tight", color: "var(--warn)" },
  negative: { label: "Loses money", color: "var(--crit)" },
};

/**
 * The zones as a hard-edged gradient for the track.
 *
 * The thumb's middle runs from half its width inside one end to half inside the
 * other, not from edge to edge, so the stops are placed the same way: the
 * colour under the middle of the thumb is the one that applies. Each edge falls
 * halfway between the last step of one zone and the first of the next.
 */
function zoneTrack(zones: VerdictZone[], range: Range): string {
  const place = (value: number): string => {
    const share = (value - range.min) / Math.max(1, range.max - range.min);
    return `calc(var(--slider-thumb) / 2 + ${share.toFixed(4)} * (100% - var(--slider-thumb)))`;
  };
  const stops = zones.map((zone, i) => {
    const before = zones[i - 1];
    const after = zones[i + 1];
    const from = before ? place((before.to + zone.from) / 2) : "0%";
    const to = after ? place((zone.to + after.from) / 2) : "100%";
    return `${ZONES[zone.verdict].color} ${from} ${to}`;
  });
  return `linear-gradient(to right, ${stops.join(", ")})`;
}

/** The same zones in words, so the colours are never the only way to tell. */
function ZoneKey(props: {
  zones: VerdictZone[];
  onLine: boolean;
  format: (value: number) => string;
}): ReactElement {
  const { zones, onLine, format } = props;
  const last = zones.length - 1;
  return (
    <ul
      style={{
        display: "flex",
        flexWrap: "wrap",
        gap: "2px 14px",
        listStyle: "none",
        margin: "4px 0 0",
        padding: 0,
        fontSize: 12,
        color: "var(--ink-2)",
      }}
    >
      {zones.map((zone, i) => {
        const where =
          last === 0
            ? "all the way along"
            : i === 0
              ? `up to ${format(zone.to)}`
              : i === last
                ? `from ${format(zone.from)}`
                : zone.from === zone.to
                  ? `at ${format(zone.from)}`
                  : `${format(zone.from)} to ${format(zone.to)}`;
        const { label, onLine: lineLabel, color } = ZONES[zone.verdict];
        return (
          <li key={zone.from} className="kr-tabular" style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span
              aria-hidden="true"
              style={{ width: 8, height: 8, borderRadius: 999, flex: "none", background: color }}
            />
            {`${onLine && lineLabel ? lineLabel : label} ${where}`}
          </li>
        );
      })}
    </ul>
  );
}

function Slider(props: {
  label: string;
  value: number;
  range: Range;
  step: number;
  /** The value in words, shown above the slider and read out by it. */
  text: string;
  format: (value: number) => string;
  color: string | null;
  /** Where the deal works along the slider. Null when it has no say in it. */
  zones: VerdictZone[] | null;
  /** Whether the upfront money is on the credit line, which changes what the zones mean. */
  onLine: boolean;
  disabled?: boolean;
  onChange: (value: number) => void;
}): ReactElement {
  const { min, max } = props.range;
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
          {
            "--slider-color": hero.solid(props.color),
            ...(props.zones ? { "--slider-track": zoneTrack(props.zones, props.range) } : {}),
          } as CSSProperties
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
        <span>{props.format(min)}</span>
        <span>{props.format(max)}</span>
      </div>
      {props.zones && <ZoneKey zones={props.zones} onLine={props.onLine} format={props.format} />}
    </div>
  );
}

/** The inputs a slider can move, for telling whether any has been. */
const SLID = ["priceCents", "downPaymentMode", "downPayment", "monthlyRentCents", "rentPerUnitCents"] as const;

export function NumberSliders(props: {
  inputs: DealInputs;
  /** The same, utilities worked out: what the zones are judged on. */
  priced: DealInputs;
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
  const onLine = r.sblocDrawnCents > 0;

  const price = useSteadyRange(inputs.priceCents, PRICE_STEP, 1_000_000_00);
  const rents = useSteadyRange(rent, RENT_STEP, 10_000_00);
  // Everything there is to pay for: the most a down payment can be.
  const allOfIt = Math.max(PRICE_STEP, Math.ceil((r.downPaymentCents + r.loanCents) / PRICE_STEP) * PRICE_STEP);
  const down: Range = asPct ? { min: 0, max: 100 } : { min: 0, max: allOfIt };

  // Worked out afresh as anything moves, so sliding one shifts the others' zones.
  const zonesOf = (key: keyof DealInputs, range: Range, step: number): VerdictZone[] =>
    verdictZones(props.priced, props.scenario, (value) => ({ [key]: value }), { ...range, step });
  const downStep = asPct ? 1 : PRICE_STEP;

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
          format={whole}
          zones={zonesOf("priceCents", price, PRICE_STEP)}
          onLine={onLine}
          color={color}
          onChange={(v) => patch({ priceCents: v })}
        />
        <Slider
          label="Down payment"
          value={inputs.downPayment}
          range={down}
          step={downStep}
          text={
            !financed
              ? "No mortgage"
              : asPct
                ? `${Number(inputs.downPayment.toFixed(2))}% · ${whole(r.downPaymentCents)}`
                : whole(inputs.downPayment)
          }
          format={asPct ? (v) => `${v}%` : whole}
          zones={financed ? zonesOf("downPayment", down, downStep) : null}
          onLine={onLine}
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
          format={whole}
          zones={zonesOf(rentKey, rents, RENT_STEP)}
          onLine={onLine}
          color={color}
          onChange={(v) => patch({ [rentKey]: v })}
        />
      </div>

      {/* Repeated from further down so the answer moves next to the thumb that
          is moving it, on a phone above all. */}
      <div style={{ display: "grid", gap: 8, gridTemplateColumns: "repeat(2, minmax(0, 1fr))", marginTop: 14 }}>
        <Live label={onLine ? "Cash flow/mo, line paid" : "Cash flow/mo"} value={whole(r.monthlyCashFlowCents)} good={r.monthlyCashFlowCents >= 0} />
        {onLine && (
          <Live
            label="With investment growth"
            value={whole(cashFlowWithGrowth(r))}
            good={cashFlowWithGrowth(r) >= 0}
          />
        )}
        <Live
          label="Cash-on-cash"
          value={r.cashOnCashPct === null ? "—" : `${r.cashOnCashPct.toFixed(1)}%`}
          good={r.cashOnCashPct === null ? undefined : r.cashOnCashPct >= 0}
        />
        {!onLine && (
          <Live label="10-yr profit" value={whole(r.totalProfitCents)} good={r.totalProfitCents >= 0} />
        )}
        <Live
          label={r.investedCents > 0 ? "10-yr profit vs staying invested" : "10-yr profit"}
          value={whole(profitAfterForgone(r))}
          good={profitAfterForgone(r) >= 0}
        />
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
        {onLine
          ? "Blue is best: the rent pays the credit line and still leaves $100 a month and 6% cash-on-cash. Green gets there once your investments' growth is counted against the line, so some of the payment may come out of your pocket. Amber covers itself with growth but misses one of those. Red loses money even with growth."
          : "Green is profitable: $100 a month or more and 6% cash-on-cash. Amber is tight: it covers itself but misses one of those. Red loses money each month."}{" "}
        {r.investedCents > 0
          ? `${onLine ? "Blue and green also have" : "Green also has"} to beat leaving your cash invested for ten years. `
          : ""}
       
        Each bar assumes the other
        numbers stay put, so the colors shift as you drag. Nothing is kept until you save.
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
