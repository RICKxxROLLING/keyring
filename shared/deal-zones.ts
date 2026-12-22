// shared/deal-zones.ts — how far one number can move before the deal changes.
//
// The verdict at the top of the numbers tab judges the plan as it stands. This
// asks for the same verdict at every point along a slider, everything else held
// still, so the slider can show where the deal works, where it is tight and
// where it loses money. It is the page's own verdict, not a second opinion: a
// slider resting on green always sits under a "Profitable" headline.
import {
  analyzeWithoutIrr,
  judge,
  type DealInputs,
  type DealScenario,
  type Verdict,
} from "./deal-analysis.js";

export interface VerdictZone {
  verdict: Verdict;
  /** First and last values in the zone, both on the slider's own steps. */
  from: number;
  to: number;
}

/** Points looked at along a slider. A zone narrower than one gap can be missed. */
const SAMPLES = 60;

/**
 * The verdicts from `min` to `max`, in order, with the edges exact to a step.
 *
 * Sampled rather than solved: more down raises the cash flow but can lower the
 * return on the cash, so a slider may cross the same line twice.
 *
 * Takes inputs with utilities already resolved, like analyzeDeal.
 */
export function verdictZones(
  input: DealInputs,
  scenario: DealScenario,
  change: (value: number) => Partial<DealInputs>,
  range: { min: number; max: number; step: number },
): VerdictZone[] {
  const { min, step } = range;
  const steps = Math.max(0, Math.floor((range.max - min) / step));
  const at = (k: number): number => min + k * step;
  const verdict = (k: number): Verdict =>
    judge(analyzeWithoutIrr({ ...input, ...change(at(k)) }, scenario)).verdict;

  const zones: VerdictZone[] = [];
  let start = 0;
  let previous = 0;
  let current = verdict(0);
  const samples = Math.min(SAMPLES, steps);
  for (let i = 1; i <= samples; i += 1) {
    const k = Math.round((steps * i) / samples);
    const target = verdict(k);
    // There may be a whole zone between two samples, so keep closing in on the
    // next edge until the verdict is the one found at this sample.
    while (current !== target) {
      let low = previous;
      let high = k;
      while (high - low > 1) {
        const mid = Math.floor((low + high) / 2);
        if (verdict(mid) === current) low = mid;
        else high = mid;
      }
      zones.push({ verdict: current, from: at(start), to: at(low) });
      start = high;
      previous = high;
      current = verdict(high);
    }
    previous = k;
  }
  zones.push({ verdict: current, from: at(start), to: at(steps) });
  return zones;
}
