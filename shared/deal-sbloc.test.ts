// shared/deal-sbloc.test.ts — the upfront money borrowed on a credit line.
//
// "Add the option and numbers calculation for using a securities-backed line of
// credit (SBLOC) as the funding for the down payments and capital."
//
// Same round deal as deal-analysis.test.ts, worked longhand: $300,000, 20%
// down, 6% for 30 years, $2,500/mo rent, NOI $25,800. The mortgage on $240,000
// is $1,438.92/mo, $17,267.05 a year, so on your own cash it clears $8,532.95.
import { describe, expect, it } from "vitest";
import {
  analyzeDeal,
  defaultDealInputs,
  maxPriceForCashFlow,
  profitAfterForgone,
  rentNeededForCashFlow,
  sblocGrowthPath,
  sblocStanding,
  type DealInputs,
} from "./deal-analysis.js";
import { compareScenarios } from "./deal-compare.js";

function deal(over: Partial<DealInputs> = {}): DealInputs {
  return {
    ...defaultDealInputs(),
    priceCents: 300_000_00,
    closingCostsCents: 0,
    rehabCents: 0,
    downPayment: 20,
    interestRatePct: 6,
    termYears: 30,
    financeCosts: false,
    monthlyRentCents: 2_500_00,
    vacancyPct: 0,
    taxRatePct: 1,
    insuranceAnnualCents: 1_200_00,
    maintenancePct: 0,
    capexPct: 0,
    managementPct: 0,
    taxBracketPct: 0,
    appreciationPct: 0,
    rentGrowthPct: 0,
    expenseGrowthPct: 0,
    sellingCostPct: 0,
    // The investments earn nothing unless a test says so, to leave the
    // property's own numbers.
    sblocGrowthPct: 0,
    sblocGrowthLongRunPct: 0,
    ...over,
  };
}

/** The same deal with the $60,000 down payment on an 8% line. */
function onLine(over: Partial<DealInputs> = {}): DealInputs {
  return deal({ upfrontFunding: "sbloc", sblocRatePct: 8, ...over });
}

describe("upfront money on the credit line", () => {
  it("changes nothing until it is chosen", () => {
    const terms = { sblocRatePct: 12, sblocSharePct: 50, sblocPortfolioCents: 1_000_000_00 };
    expect(analyzeDeal(deal(terms))).toEqual(analyzeDeal(deal()));
    expect(defaultDealInputs().upfrontFunding).toBe("cash");
  });

  it("borrows the down payment and takes the interest out of cash flow", () => {
    const { financed: r } = analyzeDeal(onLine());
    expect(r.upfrontCapitalCents).toBe(60_000_00);
    expect(r.sblocDrawnCents).toBe(60_000_00);
    expect(r.investedCents).toBe(0);
    // 8% of 60,000.
    expect(r.sblocPaymentCents).toBe(4_800_00);
    // 8,532.95 - 4,800.
    expect(r.annualCashFlowCents).toBeCloseTo(3_732_95, -1);
    // The mortgage is still the mortgage.
    expect(r.loanCents).toBe(240_000_00);
    // 25,800 / (17,267.05 + 4,800).
    expect(r.dscr!).toBeCloseTo(1.169, 3);
  });

  it("covers closing costs and repairs too when they are not in the loan", () => {
    const { financed: r } = analyzeDeal(
      onLine({ closingCostsCents: 12_000_00, rehabCents: 3_000_00 }),
    );
    expect(r.sblocDrawnCents).toBe(75_000_00);
  });

  it("splits the money with your own cash", () => {
    const { financed: r } = analyzeDeal(onLine({ sblocSharePct: 75 }));
    expect(r.sblocDrawnCents).toBe(45_000_00);
    expect(r.investedCents).toBe(15_000_00);
    // (8,532.95 - 3,600) / 15,000.
    expect(r.cashOnCashPct!).toBeCloseTo(32.89, 1);
    expect(r.irrPct).not.toBeNull();
  });

  it("funds the whole purchase when there is no mortgage", () => {
    const { cash } = analyzeDeal(onLine());
    expect(cash.sblocDrawnCents).toBe(300_000_00);
    expect(cash.annualCashFlowCents).toBe(1_800_00); // 25,800 - 24,000
    expect(cash.dscr!).toBeCloseTo(1.075, 3);
  });

  it("gives no percentage return, rather than 0%, when none of the cash is yours", () => {
    const a = analyzeDeal(onLine());
    expect(a.financed.cashOnCashPct).toBeNull();
    expect(a.financed.irrPct).toBeNull();
    // $311/mo after both loans.
    expect(a.verdict).toBe("pays_line");
    expect(a.verdictLine).toContain("none of your own cash");
  });

  it("names the credit line when the rent does not cover it", () => {
    const a = analyzeDeal(onLine({ sblocRatePct: 20 }));
    expect(a.verdict).toBe("negative");
    expect(a.verdictLine).toContain("the mortgage, the credit line and expenses");
    expect(analyzeDeal(onLine({ sblocRatePct: 20 }), "cash").verdictLine).toContain(
      "cover the credit line and expenses",
    );
  });

  it("deducts the line's interest from taxable income", () => {
    const at = (i: DealInputs) => analyzeDeal({ ...i, taxBracketPct: 25 }).financed;
    const own = at(deal());
    const line = at(onLine());
    // 4,800 less cash flow, but 25% of it back in tax.
    expect(own.atcfCents - line.atcfCents).toBeCloseTo(3_600_00, -1);
  });
});

describe("paying the line back", () => {
  it("interest only leaves the whole draw to come out of the sale", () => {
    const own = analyzeDeal(deal()).financed;
    const line = analyzeDeal(onLine()).financed;
    expect(line.years.every((y) => y.sblocBalanceCents === 60_000_00)).toBe(true);
    expect(own.netSaleProceedsCents - line.netSaleProceedsCents).toBe(60_000_00);
    expect(own.years[9]!.equityCents - line.years[9]!.equityCents).toBe(60_000_00);
    // The only lasting cost is the interest: ten years at 4,800.
    expect(own.totalProfitCents - line.totalProfitCents).toBeCloseTo(48_000_00, -2);
  });

  it("paid down over five years, it clears and the payments stop", () => {
    const { financed: r } = analyzeDeal(onLine({ sblocRepayment: "pay_down", sblocPaydownYears: 5 }));
    // 60,000 at 8% over 60 months = 1,216.58/mo.
    expect(r.sblocPaymentCents / 12).toBeCloseTo(1_216_58, -1);
    expect(r.years[3]!.sblocBalanceCents).toBeGreaterThan(0);
    expect(r.years[4]!.sblocBalanceCents).toBe(0);
    const own = analyzeDeal(deal()).financed;
    expect(r.years[5]!.cashFlowCents).toBe(own.years[5]!.cashFlowCents);
  });

  it("works at a 0% rate", () => {
    const { financed: r } = analyzeDeal(
      onLine({ sblocRatePct: 0, sblocRepayment: "pay_down", sblocPaydownYears: 10 }),
    );
    expect(r.sblocPaymentCents).toBe(6_000_00);
    expect(r.years[9]!.sblocBalanceCents).toBe(0);
  });
});

describe("the line's limit", () => {
  it("measures room and the market drop before a call", () => {
    // 50% of 400,000 is a 200,000 limit; 60,000 + 40,000 is half of it, so the
    // portfolio can halve before what is owed reaches the limit.
    const s = sblocStanding(
      onLine({ sblocPortfolioCents: 400_000_00, sblocAdvancePct: 50, sblocOtherBalanceCents: 40_000_00 }),
      60_000_00,
    )!;
    expect(s.limitCents).toBe(200_000_00);
    expect(s.roomCents).toBe(100_000_00);
    expect(s.dropToCallPct).toBeCloseTo(50, 6);
  });

  it("goes negative past the limit, and says nothing without a portfolio", () => {
    const s = sblocStanding(onLine({ sblocPortfolioCents: 100_000_00 }), 60_000_00)!;
    expect(s.roomCents).toBe(-10_000_00);
    expect(s.dropToCallPct).toBe(0);
    expect(sblocStanding(onLine(), 60_000_00)).toBeNull();
  });
});

describe("the solvers count the line", () => {
  it("lowers the price worth paying and raises the rent needed", () => {
    expect(maxPriceForCashFlow(onLine(), 0)!).toBeLessThan(maxPriceForCashFlow(deal(), 0)!);
    // 8% on 60,000 is $400 a month, and nothing here scales with rent.
    expect(rentNeededForCashFlow(onLine(), 0)! - rentNeededForCashFlow(deal(), 0)!).toBe(400_00);
  });
});

describe("plan A against plan B with the line", () => {
  const r = (i: DealInputs) => analyzeDeal(i).financed;

  it("own cash against the line: same money up front, less of it yours", () => {
    const c = compareScenarios(r(deal()), r(onLine()));
    expect(c.extraInvestedCents).toBe(-60_000_00);
    expect(c.extraSblocCents).toBe(60_000_00);
    expect(c.extraUpfrontCents).toBe(0);
    expect(c.verdict).toBe("a_better");
    expect(c.verdictLine).toContain("borrows $60,000 more on the credit line");
  });

  it("does not call an upgrade free because the line paid for it", () => {
    const c = compareScenarios(
      r(onLine()),
      r(onLine({ rehabCents: 40_000_00, monthlyRentCents: 3_300_00 })),
    );
    expect(c.extraInvestedCents).toBe(0);
    expect(c.extraSblocCents).toBe(40_000_00);
    // 800/mo more rent less 3,200/yr interest = 6,400 a year on 40,000.
    expect(c.returnOnExtraPct!).toBeCloseTo(16, 1);
    expect(c.paybackYears!).toBeCloseTo(6.25, 2);
  });
});

describe("the growth of the investments not sold", () => {
  const grows = (pct: number, over: Partial<DealInputs> = {}): DealInputs =>
    onLine({ sblocGrowthPct: pct, sblocGrowthLongRunPct: pct, ...over });

  it("earns on what is borrowed, beside the cash flow and not in it", () => {
    const r = analyzeDeal(grows(10)).financed;
    expect(r.sblocGrowthCents).toBe(6_000_00);
    expect(r.sblocGrowthTenYearCents).toBe(60_000_00);
    expect(r.sblocInterestTenYearCents).toBe(48_000_00);
    const without = analyzeDeal(onLine()).financed;
    expect(r.annualCashFlowCents).toBe(without.annualCashFlowCents);
    expect(r.totalProfitCents).toBe(without.totalProfitCents);
    expect(analyzeDeal(deal()).financed.sblocGrowthTenYearCents).toBe(0);
  });

  it("goes from today's return to the long-run one by year five", () => {
    expect(sblocGrowthPath({ sblocGrowthPct: 30, sblocGrowthLongRunPct: 10 })).toEqual([
      30, 25, 20, 15, 10, 10, 10, 10, 10, 10,
    ]);
    // 150 points over ten years, on 60,000.
    const r = analyzeDeal(onLine({ sblocGrowthPct: 30, sblocGrowthLongRunPct: 10 })).financed;
    expect(r.sblocGrowthTenYearCents).toBe(90_000_00);
    expect(r.sblocGrowthCents).toBe(9_000_00);
  });

  it("shrinks with what is owed, as the interest does", () => {
    const r = analyzeDeal(grows(8, { sblocRepayment: "pay_down", sblocPaydownYears: 5 })).financed;
    // The same rate on the same balances: one exactly cancels the other.
    expect(Math.abs(r.sblocGrowthTenYearCents - r.sblocInterestTenYearCents)).toBeLessThan(100);
  });

  it("makes a deal profitable, and says what still has to be found in cash", () => {
    // 8,532.95 - 12,000 = -3,467.05 a year; 10% of 60,000 puts back 6,000.
    const a = analyzeDeal(grows(10, { sblocRatePct: 20 }));
    expect(a.verdict).toBe("profitable");
    expect(a.verdictLine).toBe(
      "$211/mo counting your investments' growth. In cash, you'd add $289/mo of your own.",
    );
    expect(analyzeDeal(grows(6, { sblocRatePct: 20 })).verdict).toBe("marginal");
    const short = analyzeDeal(grows(5, { sblocRatePct: 20 }));
    expect(short.verdict).toBe("negative");
    expect(short.verdictLine).toContain("even counting your investments' growth");
  });

  it("does not count towards a deal the rent already carries, or one on your own cash", () => {
    expect(analyzeDeal(grows(10)).verdict).toBe("pays_line");
    expect(analyzeDeal(deal()).verdict).toBe("profitable");
  });

  it("decides the line against your own cash", () => {
    const own = (pct: number) =>
      analyzeDeal(deal({ sblocGrowthPct: pct, sblocGrowthLongRunPct: pct })).financed;
    const against = (pct: number) => compareScenarios(own(pct), analyzeDeal(grows(pct)).financed);
    // 10% earned against 8% paid on 60,000, for ten years.
    expect(against(10).extraTotalProfitCents).toBeCloseTo(12_000_00, -2);
    expect(against(10).verdict).toBe("b_better");
    expect(against(5).verdict).toBe("a_better");
  });
});

describe("the growth given up by paying cash", () => {
  const rate = (pct: number, over: Partial<DealInputs> = {}): DealInputs =>
    deal({ sblocGrowthPct: pct, sblocGrowthLongRunPct: pct, ...over });

  it("is what the cash would have earned, kept out of the profit itself", () => {
    const r = analyzeDeal(rate(10)).financed;
    // 10% of 60,000 for ten years.
    expect(r.forgoneGrowthTenYearCents).toBe(60_000_00);
    expect(profitAfterForgone(r)).toBe(r.totalProfitCents - 60_000_00);
    expect(r.totalProfitCents).toBe(analyzeDeal(rate(0)).financed.totalProfitCents);
    expect(r.cashOnCashPct).toBe(analyzeDeal(rate(0)).financed.cashOnCashPct);
  });

  it("follows the share that is yours, and is nothing on the line", () => {
    const line = (share: number) =>
      analyzeDeal(rate(10, { upfrontFunding: "sbloc", sblocSharePct: share })).financed;
    expect(line(100).forgoneGrowthTenYearCents).toBe(0);
    expect(line(75).forgoneGrowthTenYearCents).toBe(15_000_00);
  });

  it("counts the growth once between cash and the line: growth less interest", () => {
    const own = analyzeDeal(rate(10)).financed;
    const line = analyzeDeal(rate(10, { upfrontFunding: "sbloc", sblocRatePct: 8 })).financed;
    expect(profitAfterForgone(line) - profitAfterForgone(own)).toBeCloseTo(60_000_00 - 48_000_00, -2);
  });

  it("counts against a plan that ties up more cash", () => {
    // 40,000 more in for 300 a month: 36,000 back, and nothing added to the value.
    const more = { rehabCents: 40_000_00, monthlyRentCents: 2_800_00, arvCents: 340_000_00 };
    const against = (pct: number) =>
      compareScenarios(
        analyzeDeal(rate(pct, { arvCents: 340_000_00 })).financed,
        analyzeDeal(rate(pct, more)).financed,
      ).extraTotalProfitCents;
    expect(against(0) - against(10)).toBe(40_000_00);
  });

  it("takes a deal out of green when leaving the money invested would do better", () => {
    expect(analyzeDeal(rate(10)).verdict).toBe("profitable");
    const a = analyzeDeal(rate(25));
    expect(a.verdict).toBe("marginal");
    expect(a.verdictLine).toMatch(/cash-on-cash\. But over ten years it comes out \$[\d,]+ behind leaving your money invested\./);
    // Still what it was in every other way, and a losing deal stays a losing one.
    expect(analyzeDeal(rate(25, { monthlyRentCents: 1_000_00 })).verdict).toBe("negative");
  });

  it("says when the ten years lose money outright", () => {
    expect(analyzeDeal(rate(0, { appreciationPct: -12 })).verdictLine).toMatch(/But it loses \$[\d,]+ over ten years/);
  });
});
