// shared/deal-zones.test.ts — the coloured stretches on the numbers tab's sliders.
import { describe, expect, it } from "vitest";
import { analyzeDeal, defaultDealInputs, type DealInputs, type DealScenario } from "./deal-analysis.js";
import { verdictZones } from "./deal-zones.js";

const house: DealInputs = { ...defaultDealInputs(300_000_00), monthlyRentCents: 4_200_00, sqft: 1600 };
const price = { min: 150_000_00, max: 450_000_00, step: 1_000_00 };
const rent = { min: 2_100_00, max: 6_300_00, step: 25_00 };
const down = { min: 0, max: 100, step: 1 };

/** Every step's verdict, the slow way, from the page's own analysis. */
function check(input: DealInputs, key: keyof DealInputs, range: typeof price, scenario: DealScenario = "financed"): void {
  const zones = verdictZones(input, scenario, (v) => ({ [key]: v }), range);
  expect(zones[0]!.from).toBe(range.min);
  expect(zones.at(-1)!.to).toBe(range.max);
  zones.slice(1).forEach((z, i) => expect(z.from).toBe(zones[i]!.to + range.step));
  for (let v = range.min; v <= range.max; v += range.step) {
    const zone = zones.find((z) => v >= z.from && v <= z.to)!;
    expect(`${v} ${zone.verdict}`).toBe(`${v} ${analyzeDeal({ ...input, [key]: v }, scenario).verdict}`);
  }
}

describe("verdictZones", () => {
  it("agrees with the page's verdict at every step", () => {
    check(house, "priceCents", price);
    check(house, "monthlyRentCents", rent);
    check(house, "downPayment", down);
    check(house, "priceCents", price, "cash");
  });

  it("agrees on the credit line and on a build", () => {
    check({ ...house, upfrontFunding: "sbloc", sblocSharePct: 60 }, "downPayment", down);
    check({ ...house, upfrontFunding: "sbloc", sblocGrowthPct: 20 }, "priceCents", price);
    const build: DealInputs = { ...house, dealKind: "build", priceCents: 120_000_00, unitCount: 4, unitSqft: 900, rentPerUnitCents: 1_900_00 };
    check(build, "rentPerUnitCents", { min: 950_00, max: 2_850_00, step: 25_00 });
  });

  it("runs from working to losing as the price climbs, and the other way for rent", () => {
    const order = (key: keyof DealInputs, range: typeof price): string[] =>
      verdictZones(house, "financed", (v) => ({ [key]: v }), range).map((z) => z.verdict);
    expect(order("priceCents", price)).toEqual(["profitable", "marginal", "negative"]);
    expect(order("monthlyRentCents", rent)).toEqual(["negative", "marginal", "profitable"]);
  });

  it("has a zone above profitable on the credit line, where the rent pays that too", () => {
    const order = (input: DealInputs): string[] =>
      verdictZones(input, "financed", (v) => ({ monthlyRentCents: v }), rent).map((z) => z.verdict);
    expect(order({ ...house, upfrontFunding: "sbloc" })).toEqual(["negative", "marginal", "profitable", "pays_line"]);
    expect(order(house)).not.toContain("pays_line");
  });

  it("moves with the other numbers", () => {
    const top = (input: DealInputs): number =>
      verdictZones(input, "financed", (v) => ({ priceCents: v }), price).find((z) => z.verdict === "profitable")!.to;
    expect(top({ ...house, monthlyRentCents: 4_600_00 })).toBeGreaterThan(top(house));
  });

  it("gives one zone when nothing on the slider changes the answer", () => {
    expect(verdictZones({ ...house, monthlyRentCents: 0 }, "financed", (v) => ({ priceCents: v }), price)).toEqual([
      { verdict: "negative", from: price.min, to: price.max },
    ]);
  });
});
