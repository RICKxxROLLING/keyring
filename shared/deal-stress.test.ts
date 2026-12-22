// shared/deal-stress.test.ts — the pass/fail stress test.
import { describe, expect, it } from "vitest";
import { analyzeDeal, analyzeWithoutIrr, defaultDealInputs, type DealInputs } from "./deal-analysis.js";
import { DEFAULT_SWINGS, stressTest, type Swings } from "./deal-stress.js";

const house: DealInputs = { ...defaultDealInputs(400_000_00), downPayment: 30, monthlyRentCents: 4_200_00, sqft: 1600 };
const still: Swings = { rentPct: 0, vacancyPts: 0, repairsPct: 0, insurancePct: 0, mortgageRatePts: 0, sblocRatePts: 0, growthPts: 0 };
const run = (change: Partial<DealInputs> = {}, swings = DEFAULT_SWINGS, min = 0) =>
  stressTest({ ...house, ...change }, "financed", swings, min);

describe("analyzeWithoutIrr", () => {
  it("gives every figure analyzeDeal does except the IRR", () => {
    for (const input of [house, { ...house, upfrontFunding: "sbloc" as const, sblocSharePct: 60 }]) {
      for (const scenario of ["financed", "cash"] as const) {
        const full = analyzeDeal(input, scenario)[scenario];
        expect({ ...analyzeWithoutIrr(input, scenario), irrPct: full.irrPct }).toEqual(full);
      }
    }
  });
});

describe("stressTest", () => {
  it("is the page's own answer when nothing varies", () => {
    for (const input of [
      house,
      { ...house, upfrontFunding: "sbloc" as const },
      { ...house, dealKind: "build" as const, priceCents: 120_000_00, unitCount: 4, unitSqft: 900, rentPerUnitCents: 1_900_00 },
    ]) {
      for (const scenario of ["financed", "cash"] as const) {
        const page = analyzeDeal(input, scenario)[scenario];
        const r = stressTest(input, scenario, still);
        expect(r.typicalCashFlowCents).toBe(page.monthlyCashFlowCents);
        expect(r.badCashFlowCents).toBe(page.monthlyCashFlowCents);
        expect(r.typicalProfitCents).toBe(page.totalProfitCents);
        expect(r.passPct).toBe(page.monthlyCashFlowCents > 0 && page.totalProfitCents > 0 ? 100 : 0);
      }
    }
  });

  it("gives the same answer twice", () => {
    expect(run()).toEqual(run());
  });

  it("passes more often with a lower price, more rent or less vacancy", () => {
    const { passPct } = run({ downPayment: 20 });
    expect(passPct).toBeGreaterThan(5);
    expect(passPct).toBeLessThan(95);
    expect(run({ downPayment: 20, priceCents: 380_000_00 }).passPct).toBeGreaterThan(passPct);
    expect(run({ downPayment: 20, monthlyRentCents: 4_400_00 }).passPct).toBeGreaterThan(passPct);
    expect(run({ downPayment: 20, vacancyPct: 4 }).passPct).toBeGreaterThan(passPct);
  });

  it("needs a positive cash flow and a positive ten-year profit, both", () => {
    // Plenty of cash each month, but the house loses value every year.
    const sinking = run({ downPayment: 60, appreciationPct: -12 });
    expect(sinking.cashFlowFailPct).toBeLessThan(5);
    expect(sinking.profitFailPct).toBeGreaterThan(90);
    expect(sinking.passPct).toBeLessThan(10);
    // Short every month, but the sale more than makes up for it.
    const waiting = run({ downPayment: 0, appreciationPct: 7 });
    expect(waiting.profitFailPct).toBeLessThan(5);
    expect(waiting.passPct).toBeCloseTo(100 - waiting.cashFlowFailPct, 0);
    expect(waiting.passPct).toBeLessThan(10);
  });

  it("does not count breaking even as positive", () => {
    const nothing = run({ priceCents: 0, closingCostsCents: 0, rehabCents: 0, monthlyRentCents: 0, insuranceAnnualCents: 0 }, still);
    expect(nothing.typicalCashFlowCents).toBe(0);
    expect(nothing.passPct).toBe(0);
  });

  it("asks for more when told to", () => {
    expect(run({}, DEFAULT_SWINGS, 300_00).passPct).toBeLessThan(run().passPct);
  });

  it("names what does the damage", () => {
    const only = (swings: Partial<Swings>): Swings => ({ ...still, ...swings });
    const tight = { downPayment: 20 };
    expect(run(tight, only({ vacancyPts: 12, repairsPct: 5 })).mainCause).toBe("vacancy");
    expect(run(tight, only({ rentPct: 15, vacancyPts: 1 })).mainCause).toBe("rent");
    expect(run(tight, only({ insurancePct: 60, rentPct: 1 })).mainCause).toBe("insurance");
    // Hopeless as entered: no one thing is to blame.
    expect(run({ monthlyRentCents: 1_000_00 }).mainCause).toBeNull();
  });
});
