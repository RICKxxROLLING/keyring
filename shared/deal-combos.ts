// shared/deal-combos.ts — which price, down payment and rent work best together?
//
// The page answers "what does this combination do?". This asks the reverse:
// try many combinations, run each through many possible futures, and say which
// one comes out best for a goal the owner picks.
//
// Two things make that harder than it sounds, and both are handled here:
//
//   1. Left alone, the answer is always "pay nothing and charge a fortune". So
//      the search stays inside ranges the owner sets, and a rent above what the
//      market pays sits empty longer (EMPTY_POINTS_PER_PCT_OVER). A lower price
//      still always wins, because it does, so the result also gives the best
//      down payment and rent at each price — the part that is a real choice.
//   2. What the house is WORTH is not what is paid for it. The page derives one
//      from the other when no value has been entered, which would have a
//      hard-won discount shrink the sale in year ten. Here the worth is held
//      still while the price moves.
//
// Every combination meets the SAME futures, drawn once from a fixed seed. The
// difference between two combinations is then the combinations, not the luck of
// the draw, and running it twice gives the same answer.
import {
  analyzeDeal,
  analyzeWithoutIrr,
  expandBuild,
  sblocStanding,
  type DealInputs,
  type DealScenario,
} from "./deal-analysis.js";

export type ComboGoal = "cash_flow" | "safe_cash_flow" | "return" | "profit";

export interface Combo {
  /** The land, on a build. */
  priceCents: number;
  downPct: number;
  /** Per unit, on a build. */
  rentCents: number;
}

export interface ComboSearch {
  goal: ComboGoal;
  priceLowCents: number;
  priceHighCents: number;
  downLowPct: number;
  downHighPct: number;
  rentLowCents: number;
  rentHighCents: number;
  /** What the place would rent for, best guess. Per unit, on a build. */
  marketRentCents: number;
  /** What the finished place would sell for today, whatever is paid for it. */
  worthCents: number;
  /** Most money available up front, own cash and credit line together. Null for no limit. */
  maxUpfrontCents: number | null;
}

export interface ComboOutcome extends Combo {
  upfrontCents: number;
  /** Year-one monthly cash flow in the middle future. */
  cashFlowCents: number;
  /** The same with bad luck: one future in ten is worse than this. */
  badCashFlowCents: number;
  /** Cash-on-cash, middle future. Null when none of the cash is the owner's. */
  returnPct: number | null;
  /** Ten-year profit, sale included, middle future. */
  profitCents: number;
  /** Share of futures, percent, where the rent covers everything in year one. */
  coversPct: number;
}

export interface ComboResult {
  /** Best inside the ranges, or null when the money limit rules everything out. */
  best: ComboOutcome | null;
  /** The best down payment and rent at each price; null where none is affordable. */
  byPrice: { priceCents: number; best: ComboOutcome | null }[];
  combosTried: number;
}

/** How many futures each combination is run through. */
export const FUTURES = 1000;

/** Points of vacancy added for every 1% the rent is over the market's: about a week a year. */
export const EMPTY_POINTS_PER_PCT_OVER = 2;

/** How far each uncertain thing typically strays (one standard deviation). */
export const SPREAD = {
  /** Percent, on the owner's estimate of the market rent. */
  marketRentPct: 5,
  vacancyPts: 3,
  /** Percent, on repairs and the CapEx reserve. */
  repairsPct: 35,
  insurancePct: 15,
  mortgageRatePts: 0.25,
  /** Wider than the mortgage's: this rate floats for as long as it is owed. */
  sblocRatePts: 1.5,
  /** Ten-year averages, so smaller than one year's swing. */
  appreciationPts: 1.5,
  rentGrowthPts: 1,
  expenseGrowthPts: 1,
} as const;

const PRICE_STEP = 1_000_00;
const RENT_STEP = 25_00;
const DOWN_STEP = 1;
const PRICE_LEVELS = 5;
/** Points tried along each of down payment and rent before closing in. */
const COARSE = 7;

interface Future {
  marketRent: number;
  vacancy: number;
  repairs: number;
  insurance: number;
  mortgageRate: number;
  sblocRate: number;
  appreciation: number;
  rentGrowth: number;
  expenseGrowth: number;
}

/** A small seeded generator (mulberry32): the same futures every time. */
function seeded(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function drawFutures(count: number): Future[] {
  const random = seeded(20270115);
  const normal = (): number =>
    Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
  // Costs multiply rather than add: they can double but never go below zero.
  const multiplier = (pct: number): number => {
    const sd = pct / 100;
    return Math.exp(sd * normal() - (sd * sd) / 2);
  };
  return Array.from({ length: count }, () => ({
    marketRent: 1 + (SPREAD.marketRentPct / 100) * normal(),
    vacancy: SPREAD.vacancyPts * normal(),
    repairs: multiplier(SPREAD.repairsPct),
    insurance: multiplier(SPREAD.insurancePct),
    mortgageRate: SPREAD.mortgageRatePts * normal(),
    sblocRate: SPREAD.sblocRatePts * normal(),
    appreciation: SPREAD.appreciationPts * normal(),
    rentGrowth: SPREAD.rentGrowthPts * normal(),
    expenseGrowth: SPREAD.expenseGrowthPts * normal(),
  }));
}

/** The plan with a combination's price, down payment and rent in place of its own. */
function withCombo(base: DealInputs, combo: Combo): DealInputs {
  return {
    ...base,
    priceCents: combo.priceCents,
    downPaymentMode: "percent",
    downPayment: combo.downPct,
    ...(base.dealKind === "build"
      ? { rentPerUnitCents: combo.rentCents }
      : { monthlyRentCents: combo.rentCents }),
  };
}

/**
 * What to change on the page to be looking at a combination.
 *
 * The worth is written down with the price when the page would otherwise work
 * it out from that price, so the ten-year figures match the ones that won. A
 * build has no such field — its worth is what it cost — so there it is left.
 */
export function comboPatch(
  base: DealInputs,
  scenario: DealScenario,
  combo: Combo,
  worthCents: number,
): Partial<DealInputs> {
  const next = withCombo(base, combo);
  const patch: Partial<DealInputs> = {
    priceCents: next.priceCents,
    monthlyRentCents: next.monthlyRentCents,
    rentPerUnitCents: next.rentPerUnitCents,
  };
  // Without a mortgage the down payment played no part; leave what is there.
  if (scenario === "financed") {
    patch.downPaymentMode = next.downPaymentMode;
    patch.downPayment = next.downPayment;
  }
  if (base.dealKind !== "build" && analyzeDeal(next).arvCents !== worthCents) {
    patch.arvCents = worthCents;
  }
  return patch;
}

/** The value `share` of the way up a sorted list. */
function quantile(sorted: number[], share: number): number {
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))]!;
}

const ascending = (a: number, b: number): number => a - b;
const atLeast0 = (n: number): number => Math.max(0, n);

/**
 * One combination through every future. Takes inputs with utilities already
 * resolved, like analyzeDeal.
 */
export function simulateCombo(
  base: DealInputs,
  scenario: DealScenario,
  combo: Combo,
  search: Pick<ComboSearch, "marketRentCents" | "worthCents">,
  futures: Future[] = drawFutures(FUTURES),
): ComboOutcome {
  // Expanded once, then treated as a finished house, so a build's worth can be
  // held still too.
  const plan: DealInputs = {
    ...expandBuild(withCombo(base, combo)),
    dealKind: "buy",
    arvCents: search.worthCents,
  };
  const expected = analyzeWithoutIrr(plan, scenario);

  const cashFlows: number[] = [];
  const returns: number[] = [];
  const profits: number[] = [];
  let covered = 0;
  for (const f of futures) {
    const market = search.marketRentCents * f.marketRent;
    const overPct = market > 0 ? atLeast0(combo.rentCents / market - 1) * 100 : 0;
    const r = analyzeWithoutIrr(
      {
        ...plan,
        vacancyPct: Math.min(
          100,
          atLeast0(plan.vacancyPct + f.vacancy) + overPct * EMPTY_POINTS_PER_PCT_OVER,
        ),
        maintenancePct: plan.maintenancePct * f.repairs,
        capexPct: plan.capexPct * f.repairs,
        insuranceAnnualCents: expected.insuranceCents * f.insurance,
        interestRatePct: atLeast0(plan.interestRatePct + f.mortgageRate),
        sblocRatePct: atLeast0(plan.sblocRatePct + f.sblocRate),
        appreciationPct: plan.appreciationPct + f.appreciation,
        rentGrowthPct: plan.rentGrowthPct + f.rentGrowth,
        expenseGrowthPct: plan.expenseGrowthPct + f.expenseGrowth,
      },
      scenario,
    );
    cashFlows.push(r.monthlyCashFlowCents);
    profits.push(r.totalProfitCents);
    if (r.cashOnCashPct !== null) returns.push(r.cashOnCashPct);
    if (r.monthlyCashFlowCents >= 0) covered += 1;
  }
  cashFlows.sort(ascending);
  returns.sort(ascending);
  profits.sort(ascending);

  return {
    ...combo,
    upfrontCents: expected.upfrontCapitalCents,
    cashFlowCents: quantile(cashFlows, 0.5),
    badCashFlowCents: quantile(cashFlows, 0.1),
    returnPct: returns.length > 0 ? quantile(returns, 0.5) : null,
    profitCents: quantile(profits, 0.5),
    coversPct: (covered / futures.length) * 100,
  };
}

function score(o: ComboOutcome, goal: ComboGoal): number {
  switch (goal) {
    case "cash_flow":
      return o.cashFlowCents;
    case "safe_cash_flow":
      return o.badCashFlowCents;
    case "return":
      return o.returnPct ?? -Infinity;
    case "profit":
      return o.profitCents;
  }
}

/** Points from low to high inclusive, on round numbers, without repeats. */
function spread(low: number, high: number, points: number, step: number): number[] {
  const out = new Set<number>();
  for (let i = 0; i < points; i += 1) {
    const at = Math.round((low + ((high - low) * i) / (points - 1)) / step) * step;
    out.add(Math.min(high, Math.max(low, at)));
  }
  return [...out];
}

/**
 * The search, as a generator so the page can run it a slice at a time and stay
 * responsive. Yields how far along it is, 0 to 1, and returns the result.
 *
 * At each price it tries an even spread of down payments and rents, then closes
 * in around the best with ever smaller steps, down to 1% and $25.
 */
export function* searchCombos(
  base: DealInputs,
  scenario: DealScenario,
  search: ComboSearch,
): Generator<number, ComboResult, void> {
  const futures = drawFutures(FUTURES);
  const range = (a: number, b: number): [number, number] => [Math.min(a, b), Math.max(a, b)];
  const [priceLow, priceHigh] = range(search.priceLowCents, search.priceHighCents);
  const [rentLow, rentHigh] = range(search.rentLowCents, search.rentHighCents);
  // Without a mortgage there is no down payment to choose, so one will do.
  const [downLow, downHigh] =
    scenario === "cash"
      ? [search.downLowPct, search.downLowPct]
      : range(search.downLowPct, search.downHighPct);

  const affordable = (combo: Combo): boolean => {
    const r = analyzeWithoutIrr(withCombo(base, combo), scenario);
    if (search.maxUpfrontCents !== null && r.upfrontCapitalCents > search.maxUpfrontCents) return false;
    if (r.sblocDrawnCents === 0) return true;
    const line = sblocStanding(base, r.sblocDrawnCents);
    return line === null || line.roomCents >= 0;
  };

  const prices = spread(priceLow, priceHigh, PRICE_LEVELS, PRICE_STEP);
  const byPrice: ComboResult["byPrice"] = [];
  let combosTried = 0;

  for (const [level, priceCents] of prices.entries()) {
    const seen = new Set<string>();
    let best: ComboOutcome | null = null;
    const attempt = (downPct: number, rentCents: number): boolean => {
      const key = `${downPct}/${rentCents}`;
      if (seen.has(key)) return false;
      seen.add(key);
      const combo = { priceCents, downPct, rentCents };
      if (!affordable(combo)) return false;
      combosTried += 1;
      const outcome = simulateCombo(base, scenario, combo, search, futures);
      if (best !== null && score(outcome, search.goal) <= score(best, search.goal)) return false;
      best = outcome;
      return true;
    };

    for (const [i, down] of spread(downLow, downHigh, COARSE, DOWN_STEP).entries()) {
      for (const rent of spread(rentLow, rentHigh, COARSE, RENT_STEP)) {
        attempt(down, rent);
        yield (level + (i / COARSE) * 0.7) / prices.length;
      }
    }

    // Close in. A step that finds nothing better is halved; at the smallest
    // step in both directions, there is nothing left to find.
    const clamp = (n: number, [low, high]: [number, number]): number => Math.min(high, Math.max(low, n));
    let downStep = Math.max(DOWN_STEP, Math.round((downHigh - downLow) / COARSE));
    let rentStep = Math.max(RENT_STEP, Math.round((rentHigh - rentLow) / COARSE / RENT_STEP) * RENT_STEP);
    while (best !== null) {
      const from: ComboOutcome = best;
      let better = false;
      for (const d of [-1, 0, 1]) {
        for (const e of [-1, 0, 1]) {
          const down = clamp(from.downPct + d * downStep, [downLow, downHigh]);
          const rent = clamp(from.rentCents + e * rentStep, [rentLow, rentHigh]);
          if (attempt(down, rent)) better = true;
          yield (level + 0.85) / prices.length;
        }
      }
      if (better) continue;
      if (downStep === DOWN_STEP && rentStep === RENT_STEP) break;
      downStep = Math.max(DOWN_STEP, Math.floor(downStep / 2));
      rentStep = Math.max(RENT_STEP, Math.floor(rentStep / 2 / RENT_STEP) * RENT_STEP);
    }
    byPrice.push({ priceCents, best });
  }

  let best: ComboOutcome | null = null;
  for (const row of byPrice) {
    if (row.best && (best === null || score(row.best, search.goal) > score(best, search.goal))) {
      best = row.best;
    }
  }
  return { best, byPrice, combosTried };
}
