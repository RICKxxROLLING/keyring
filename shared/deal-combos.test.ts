// shared/deal-combos.test.ts — the combination search.
import { describe, expect, it } from "vitest";
import { analyzeDeal, analyzeWithoutIrr, defaultDealInputs, type DealInputs, type DealScenario } from "./deal-analysis.js";
import { comboPatch, searchCombos, simulateCombo, type ComboResult, type ComboSearch } from "./deal-combos.js";

const house: DealInputs = {
  ...defaultDealInputs(400_000_00),
  monthlyRentCents: 4_200_00,
  sqft: 1600,
};

const search: ComboSearch = {
  goal: "cash_flow",
  priceLowCents: 360_000_00,
  priceHighCents: 400_000_00,
  downLowPct: 15,
  downHighPct: 40,
  rentLowCents: 3_800_00,
  rentHighCents: 4_600_00,
  marketRentCents: 4_200_00,
  worthCents: 404_000_00,
  maxUpfrontCents: null,
};

function run(base: DealInputs, s: ComboSearch, scenario: DealScenario = "financed"): ComboResult {
  const steps = searchCombos(base, scenario, s);
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
    expect(step.value).toBeGreaterThanOrEqual(0);
    expect(step.value).toBeLessThanOrEqual(1);
  }
}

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

describe("searchCombos", () => {
  it("stays inside the ranges, and gives the same answer twice", () => {
    const a = run(house, search);
    for (const { best } of a.byPrice) {
      expect(best!.downPct).toBeGreaterThanOrEqual(15);
      expect(best!.downPct).toBeLessThanOrEqual(40);
      expect(best!.rentCents).toBeGreaterThanOrEqual(3_800_00);
      expect(best!.rentCents).toBeLessThanOrEqual(4_600_00);
    }
    expect(a.byPrice.map((r) => r.priceCents)).toEqual([360, 370, 380, 390, 400].map((k) => k * 1_000_00));
    expect(run(house, search)).toEqual(a);
  });

  it("finds what trying every single combination finds", () => {
    const s = { ...search, priceLowCents: 400_000_00, downLowPct: 20, downHighPct: 26, rentLowCents: 4_000_00, rentHighCents: 4_300_00 };
    for (const goal of ["cash_flow", "profit"] as const) {
      const value = (o: { cashFlowCents: number; profitCents: number }): number =>
        goal === "profit" ? o.profitCents : o.cashFlowCents;
      let top = -Infinity;
      for (let down = 20; down <= 26; down += 1) {
        for (let rent = 4_000_00; rent <= 4_300_00; rent += 25_00) {
          top = Math.max(top, value(simulateCombo(house, "financed", { priceCents: 400_000_00, downPct: down, rentCents: rent }, s)));
        }
      }
      // Within a few dollars: the middle future jitters between near-equal rents.
      expect(value(run(house, { ...s, goal }).best!)).toBeGreaterThanOrEqual(top - Math.abs(top) * 0.01);
    }
  });

  it("does not answer with the highest rent, because it would sit empty", () => {
    const { best } = run(house, search);
    expect(best!.rentCents).toBeLessThan(4_400_00);
    expect(best!.rentCents).toBeGreaterThan(3_950_00);
  });

  it("keeps to the money there is, and says so when nothing fits", () => {
    const limited = run(house, { ...search, maxUpfrontCents: 100_000_00 });
    expect(limited.best!.upfrontCents).toBeLessThanOrEqual(100_000_00);
    expect(run(house, { ...search, maxUpfrontCents: 10_000_00 }).best).toBeNull();
  });

  it("keeps the draw within what is left on the credit line", () => {
    const line = { ...house, upfrontFunding: "sbloc" as const, sblocPortfolioCents: 200_000_00, sblocAdvancePct: 50, sblocOtherBalanceCents: 30_000_00 };
    const { byPrice } = run(line, search);
    for (const { best } of byPrice) if (best) expect(best.upfrontCents).toBeLessThanOrEqual(70_000_00);
    expect(byPrice.some((r) => r.best !== null)).toBe(true);
  });

  it("has no down payment to choose without a mortgage", () => {
    const { byPrice } = run(house, { ...search, downLowPct: 20, downHighPct: 40 }, "cash");
    expect(new Set(byPrice.map((r) => r.best!.downPct))).toEqual(new Set([20]));
  });

  it("copes with ranges typed the wrong way round, or a single price", () => {
    const swapped = { ...search, priceLowCents: 400_000_00, priceHighCents: 360_000_00, downLowPct: 40, downHighPct: 15 };
    expect(run(house, swapped)).toEqual(run(house, search));
    expect(run(house, { ...search, priceLowCents: 400_000_00 }).byPrice).toHaveLength(1);
  });
});

describe("simulateCombo", () => {
  const at = { priceCents: 400_000_00, downPct: 25, rentCents: 4_200_00 };

  it("centres on the page's own figures, with bad luck below them", () => {
    const o = simulateCombo(house, "financed", at, search);
    expect(o.badCashFlowCents).toBeLessThan(o.cashFlowCents);
    // Asking the market rent is over it half the time, so a little under the page.
    const page = analyzeDeal({ ...house, downPayment: 25 }).financed.monthlyCashFlowCents;
    expect(o.cashFlowCents).toBeLessThanOrEqual(page);
    expect(o.cashFlowCents).toBeGreaterThan(page - 250_00);
  });

  it("counts a discount as a gain, not as a cheaper house", () => {
    const less = simulateCombo(house, "cash", { ...at, priceCents: 360_000_00 }, search);
    const more = simulateCombo(house, "cash", at, search);
    expect(less.profitCents - more.profitCents).toBeGreaterThan(40_000_00);
  });

  it("works on a build, where the price is the land and the rent is per unit", () => {
    const build: DealInputs = { ...house, dealKind: "build", priceCents: 120_000_00, unitCount: 4, unitSqft: 900, rentPerUnitCents: 1_900_00 };
    const s = { marketRentCents: 1_900_00, worthCents: analyzeDeal(build).arvCents };
    const o = simulateCombo(build, "financed", { priceCents: 120_000_00, downPct: 25, rentCents: 1_900_00 }, s);
    const page = analyzeDeal({ ...build, downPayment: 25 }).financed;
    expect(o.upfrontCents).toBe(page.upfrontCapitalCents);
    expect(Math.abs(o.cashFlowCents - page.monthlyCashFlowCents)).toBeLessThan(500_00);
  });
});

describe("comboPatch", () => {
  const combo = { priceCents: 370_000_00, downPct: 30, rentCents: 4_100_00 };

  it("puts the combination on the page, worth held", () => {
    const next = { ...house, ...comboPatch({ ...house, downPaymentMode: "amount", downPayment: 80_000_00 }, "financed", combo, 404_000_00) };
    expect(next).toMatchObject({ priceCents: 370_000_00, downPaymentMode: "percent", downPayment: 30, monthlyRentCents: 4_100_00 });
    expect(analyzeDeal(next).arvCents).toBe(404_000_00);
  });

  it("leaves the after-repair value alone when the page already agrees", () => {
    expect(comboPatch(house, "financed", { ...combo, priceCents: 400_000_00 }, 404_000_00)).not.toHaveProperty("arvCents");
  });

  it("leaves the down payment alone without a mortgage", () => {
    expect(comboPatch(house, "cash", combo, 404_000_00)).not.toHaveProperty("downPayment");
  });

  it("sets the rent per unit on a build", () => {
    const patch = comboPatch({ ...house, dealKind: "build" }, "financed", combo, 1);
    expect(patch).toMatchObject({ rentPerUnitCents: 4_100_00, monthlyRentCents: 4_200_00 });
    expect(patch).not.toHaveProperty("arvCents");
  });
});
