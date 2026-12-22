// shared/deal-stress.ts — do these numbers hold up when things vary?
//
// The page works a deal out once, on the figures entered. This runs the same
// deal through a thousand futures in which vacancy, repairs, rates and the rest
// land a little better or worse, and counts how many it comes through.
//
// It judges the numbers entered; it does not go looking for better ones. An
// earlier version did, and its answer was always the edge of whatever range it
// was given: the lowest price and the most money down.
//
// A future is a pass when both profit and return are positive: the rent leaves
// money over each month in year one (so cash-on-cash is above zero), and the
// ten years end ahead of leaving your own cash invested, sale included.
//
// On the credit line, the growth of the investments not sold counts towards the
// cash flow, set against the interest the line charges. That growth starts from what the
// portfolio earns now and settles to a long-run average, with good and bad years
// around that, and how often the rent manages without it is reported too.
import {
  analyzeWithoutIrr,
  cashFlowWithGrowth,
  expandBuild,
  growthOnLine,
  profitAfterForgone,
  PROJECTION_YEARS,
  sblocGrowthPath,
  type DealInputs,
  type DealScenario,
  type ScenarioResult,
} from "./deal-analysis.js";

/**
 * How far each uncertain thing typically strays from the figure entered: two
 * futures in three land within this much either way.
 */
export interface Swings {
  /** Percent of the rent entered. */
  rentPct: number;
  /** Points of vacancy. */
  vacancyPts: number;
  /** Percent of the repairs and CapEx figures. */
  repairsPct: number;
  /** Percent of the insurance figure. */
  insurancePct: number;
  /** Points on the mortgage rate. */
  mortgageRatePts: number;
  /** Points on the credit line's rate. */
  sblocRatePts: number;
  /** Points on each of appreciation, rent and expense growth: ten-year averages. */
  growthPts: number;
  /** Points on what the investments earn in any one year. */
  marketPts: number;
}

/** Round starting figures, not measured ones, but for the last. The page lets them be changed. */
export const DEFAULT_SWINGS: Swings = {
  rentPct: 5,
  vacancyPts: 3,
  repairsPct: 35,
  insurancePct: 15,
  mortgageRatePts: 0.25,
  // Wider than the mortgage's: this rate floats for as long as it is owed.
  sblocRatePts: 1.5,
  growthPts: 1,
  // One year's swing, not a ten-year average, and measured: the standard
  // deviation of large US company stocks over 1981-2020 was 16.06 points.
  marketPts: 16,
};

export const FUTURES = 1000;

/** What can go wrong in year one, for saying which of them does. */
export type StressCause =
  "rent" | "vacancy" | "repairs" | "insurance" | "mortgageRate" | "sblocRate" | "market";

export interface StressResult {
  /** Percent of futures where both tests are met. */
  passPct: number;
  /** Percent where year-one cash flow falls short, growth counted. */
  cashFlowFailPct: number;
  /** Percent where the ten years end no better than leaving your cash invested. */
  profitFailPct: number;
  /** Year-one monthly cash flow: the middle future, and one in ten is worse than the second. */
  typicalCashFlowCents: number;
  badCashFlowCents: number;
  /** Ten-year profit less the growth given up on your cash, the same two ways. */
  typicalProfitCents: number;
  badProfitCents: number;
  /** What most sets the futures short on cash flow apart from the rest; null if too few to say. */
  mainCause: StressCause | null;
  /** Null when nothing is borrowed on the credit line. */
  line: LineStress | null;
}

export interface LineStress {
  /** Percent of futures that pass on the rent alone, with no help from growth. */
  passInCashPct: number;
  /** Percent where the investments earn at least the interest over ten years. */
  growthCoversPct: number;
  /**
   * Percent where the investments fall far enough, at some year's end, that what
   * is owed passes the lender's limit. Null until a portfolio value is entered.
   */
  callPct: number | null;
}

/** One future, as standard normal draws: 0 is exactly as entered, 1 is one swing up. */
type Draw = Record<StressCause | "appreciation" | "rentGrowth" | "expenseGrowth", number> & {
  /** The investments, year by year. `market` is the ten together, for naming causes. */
  marketYears: number[];
};

/** A small seeded generator (mulberry32). */
function seeded(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Drawn once, from a fixed seed, and used for every run. Fresh luck each time
 * would have the pass rate flicker while a slider is held still; with the same
 * futures, it moves only because the numbers did.
 */
const DRAWS: Draw[] = (() => {
  const random = seeded(20270115);
  const normal = (): number =>
    Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
  return Array.from({ length: FUTURES }, () => {
    const marketYears = Array.from({ length: PROJECTION_YEARS }, normal);
    return {
      marketYears,
      market: marketYears.reduce((sum, z) => sum + z, 0) / Math.sqrt(PROJECTION_YEARS),
      rent: normal(),
      vacancy: normal(),
      repairs: normal(),
      insurance: normal(),
      mortgageRate: normal(),
      sblocRate: normal(),
      appreciation: normal(),
      rentGrowth: normal(),
      expenseGrowth: normal(),
    };
  });
})();

const atLeast0 = (n: number): number => Math.max(0, n);

/** A cost that can double but never go below zero, averaging what was entered. */
function multiplier(pct: number, z: number): number {
  const sd = pct / 100;
  return Math.exp(sd * z - (sd * sd) / 2);
}

/** Which way each cause hurts: less rent is bad, more of anything else is. */
const HURTS: Record<StressCause, 1 | -1> = {
  rent: -1,
  vacancy: 1,
  repairs: 1,
  insurance: 1,
  mortgageRate: 1,
  sblocRate: 1,
  market: -1,
};

/** Fewer failures than this say more about luck than about a cause. */
const ENOUGH_TO_SAY = 20;

/**
 * Run the plan through every future. Takes inputs with utilities already
 * resolved, like analyzeDeal.
 *
 * `minCashFlowCents` is the least monthly cash flow that counts; at 0 it has to
 * be above zero, since breaking even is not a positive return.
 */
export function stressTest(
  input: DealInputs,
  scenario: DealScenario,
  swings: Swings,
  minCashFlowCents = 0,
): StressResult {
  // Expanded once, so a build's rent and insurance are the whole project's.
  const plan: DealInputs = { ...expandBuild(input), dealKind: "buy" };
  const expected = analyzeWithoutIrr(plan, scenario);

  const cashFlows: number[] = [];
  const profits: number[] = [];
  const short: Draw[] = [];
  let passed = 0;
  let unprofitable = 0;
  let passedInCash = 0;
  let growthCovered = 0;
  let called = 0;
  const line = expected.sblocDrawnCents > 0;
  const path = sblocGrowthPath(plan);
  for (const z of DRAWS) {
    const repairs = multiplier(swings.repairsPct, z.repairs);
    const rent = atLeast0(1 + (swings.rentPct / 100) * z.rent);
    const r = analyzeWithoutIrr(
      {
        ...plan,
        monthlyRentCents: plan.monthlyRentCents * rent,
        vacancyPct: Math.min(100, atLeast0(plan.vacancyPct + swings.vacancyPts * z.vacancy)),
        // Entered as a share of the rent, but a new roof costs what it costs:
        // undo the rent's own swing so a low rent does not make repairs cheap.
        maintenancePct: rent > 0 ? (plan.maintenancePct * repairs) / rent : 0,
        capexPct: rent > 0 ? (plan.capexPct * repairs) / rent : 0,
        insuranceAnnualCents:
          expected.insuranceCents * multiplier(swings.insurancePct, z.insurance),
        interestRatePct: atLeast0(plan.interestRatePct + swings.mortgageRatePts * z.mortgageRate),
        sblocRatePct: atLeast0(plan.sblocRatePct + swings.sblocRatePts * z.sblocRate),
        appreciationPct: plan.appreciationPct + swings.growthPts * z.appreciation,
        rentGrowthPct: plan.rentGrowthPct + swings.growthPts * z.rentGrowth,
        expenseGrowthPct: plan.expenseGrowthPct + swings.growthPts * z.expenseGrowth,
      },
      scenario,
    );
    const growth = investments(plan, path, swings.marketPts, z, r);
    const enough = (cents: number): boolean => cents > 0 && cents >= minCashFlowCents;
    const cashFlow = cashFlowWithGrowth({ ...r, ...growth });
    const profit = profitAfterForgone({ ...r, ...growth });
    const flows = enough(cashFlow);
    const profits10 = profit > 0;
    if (enough(r.monthlyCashFlowCents) && profits10) passedInCash += 1;
    if (growth.sblocGrowthTenYearCents >= r.sblocInterestTenYearCents) growthCovered += 1;
    if (growth.called) called += 1;
    if (flows && profits10) passed += 1;
    if (!flows) short.push(z);
    if (!profits10) unprofitable += 1;
    cashFlows.push(cashFlow);
    profits.push(profit);
  }

  const share = (count: number): number => (count / FUTURES) * 100;
  const at = (values: number[], quantile: number): number =>
    values.sort((a, b) => a - b)[Math.floor(FUTURES * quantile)]!;
  return {
    passPct: share(passed),
    cashFlowFailPct: share(short.length),
    profitFailPct: share(unprofitable),
    typicalCashFlowCents: at(cashFlows, 0.5),
    badCashFlowCents: at(cashFlows, 0.1),
    typicalProfitCents: at(profits, 0.5),
    badProfitCents: at(profits, 0.1),
    mainCause: mainCause(short),
    line: line
      ? {
          passInCashPct: share(passedInCash),
          growthCoversPct: share(growthCovered),
          callPct: plan.sblocPortfolioCents > 0 ? share(called) : null,
        }
      : null,
  };
}

type Investments = ReturnType<typeof growthOnLine> & { called: boolean };

/** The investments, kept behind the line or sold for cash, through one future's ten years. */
function investments(
  plan: DealInputs,
  path: number[],
  marketPts: number,
  z: Draw,
  { years, investedCents }: Pick<ScenarioResult, "years" | "investedCents">,
): Investments {
  // Nothing falls below nothing.
  const rates = path.map((rate, i) => Math.max(-100, rate + marketPts * z.marketYears[i]!));
  let value = plan.sblocPortfolioCents;
  const called = years.some((year, i) => {
    value *= 1 + rates[i]! / 100;
    const limit = (value * plan.sblocAdvancePct) / 100;
    return year.sblocBalanceCents + plan.sblocOtherBalanceCents > limit;
  });
  const owed = years.map((year) => year.sblocAverageCents);
  return { ...growthOnLine(rates, owed, investedCents), called };
}

/**
 * The cause leaning hardest the wrong way across the futures that fell short.
 *
 * Every draw averages zero over all the futures, so one that averages well off
 * zero over the failures is what separates them. When nearly every future fails
 * nothing separates them, and the numbers entered are the cause.
 */
function mainCause(short: Draw[]): StressCause | null {
  if (short.length < ENOUGH_TO_SAY || short.length > FUTURES * 0.9) return null;
  let worst: StressCause | null = null;
  let most = 0;
  for (const cause of Object.keys(HURTS) as StressCause[]) {
    const lean = (HURTS[cause] * short.reduce((sum, z) => sum + z[cause], 0)) / short.length;
    if (lean > most) {
      most = lean;
      worst = cause;
    }
  }
  return worst;
}
