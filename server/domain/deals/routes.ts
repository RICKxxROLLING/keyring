// server/domain/deals/routes.ts — GET/PUT the deal analysis for one property.
//
// The Outer Banks analyzer (invest.hireclan.org), merged in so a deal is worked
// out on the prospect itself instead of in a second tab with the numbers
// retyped. The arithmetic lives in shared/deal-analysis.ts; this file only
// stores the inputs and hands back the computed result with them.
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { getDb, tx } from "../../db/index.js";
import { requireAuth, requireUser } from "../../auth/middleware.js";
import { parseBody, parseParams, zId, zVersion } from "../../lib/validate.js";
import { deleted, notFound, ok, versionConflict } from "../../lib/errors.js";
import { nowIso } from "../../lib/time.js";
import { mapRow } from "../common/rowmap.js";
import { requirePropertyExists } from "../common/access.js";
import { recordMutation, publishAfterCommit } from "../common/crud.js";
import { analyzeDeal, defaultDealInputs, type DealInputs, type DealScenario } from "../../../shared/deal-analysis.js";
import { applyOverrides, type DealOverrides } from "../../../shared/deal-compare.js";
import { resolveUtilities } from "../../../shared/utility-estimate.js";
import type { AppContext } from "../../context.js";

/** Every stored column, camelCased. The analysis inputs plus the row's identity. */
interface DealRow extends DealInputs {
  propertyId: string;
  scenario: DealScenario;
  version: number;
  updatedAt: string;
}

const pct = z.number().min(-1000).max(1000);
const cents = z.number().int().min(0).max(1_000_000_000_00);

const DealInputSchema = z
  .object({
    dealKind: z.enum(["buy", "build"]),
    buildCostPerSqftCents: cents,
    stories: z.number().int().min(1).max(3),
    unitSqft: z.number().int().min(0).max(100_000),
    // Thirty is where the units table stops looking; a lot that takes more is a
    // development, not a rental, and wants a proper pro forma.
    unitCount: z.number().int().min(1).max(30),
    rentPerUnitCents: cents,
    siteWorkCents: cents,
    priceCents: cents,
    closingCostsCents: cents,
    rehabCents: cents,
    arvCents: cents.nullable(),
    arvMode: z.enum(["fixed", "conservative", "aggressive"]),
    downPaymentMode: z.enum(["percent", "amount"]),
    downPayment: z.number().min(0).max(1_000_000_000_00),
    interestRatePct: z.number().min(0).max(100),
    termYears: z.number().int().min(1).max(50),
    financeCosts: z.boolean(),
    upfrontFunding: z.enum(["cash", "sbloc"]),
    sblocSharePct: z.number().min(0).max(100),
    sblocRatePct: z.number().min(0).max(100),
    sblocRepayment: z.enum(["interest_only", "pay_down"]),
    sblocPaydownYears: z.number().int().min(1).max(50),
    sblocPortfolioCents: cents,
    sblocAdvancePct: z.number().min(0).max(100),
    sblocOtherBalanceCents: cents,
    // Below zero is a portfolio that is down on the year.
    sblocGrowthPct: z.number().min(-100).max(1000),
    sblocGrowthLongRunPct: z.number().min(0).max(100),
    bedrooms: z.number().int().min(0).max(50),
    // Halves only: 2.5 is a real bathroom count, 2.37 is a typo.
    bathrooms: z.number().min(0).max(50).multipleOf(0.5),
    utilitiesAuto: z.boolean(),
    utilityPayer: z.enum(["tenant_utilities", "owner_all", "tenant_all"]),
    monthlyRentCents: cents,
    monthlyOtherIncomeCents: cents,
    vacancyPct: pct,
    taxRatePct: pct,
    insuranceAnnualCents: cents.nullable(),
    baseHazardCents: cents,
    windPerSqftCents: cents,
    floodAnnualCents: cents,
    sqft: z.number().int().min(0).max(1_000_000),
    monthlyHoaCents: cents,
    monthlyUtilitiesCents: cents,
    maintenancePct: pct,
    capexPct: pct,
    managementPct: pct,
    taxBracketPct: pct,
    landPct: pct,
    appreciationPct: pct,
    rentGrowthPct: pct,
    expenseGrowthPct: pct,
    sellingCostPct: pct,
    scenario: z.enum(["financed", "cash"]),
    /** Absent on the first save, when there is no row to conflict with. */
    expectedVersion: zVersion.optional(),
  })
  .strict();

const COLUMNS = [
  ["deal_kind", "dealKind"],
  ["build_cost_per_sqft_cents", "buildCostPerSqftCents"],
  ["stories", "stories"],
  ["unit_sqft", "unitSqft"],
  ["unit_count", "unitCount"],
  ["rent_per_unit_cents", "rentPerUnitCents"],
  ["site_work_cents", "siteWorkCents"],
  ["price_cents", "priceCents"],
  ["closing_costs_cents", "closingCostsCents"],
  ["rehab_cents", "rehabCents"],
  ["arv_cents", "arvCents"],
  ["arv_mode", "arvMode"],
  ["down_payment_mode", "downPaymentMode"],
  ["down_payment", "downPayment"],
  ["interest_rate_pct", "interestRatePct"],
  ["term_years", "termYears"],
  ["finance_costs", "financeCosts"],
  ["upfront_funding", "upfrontFunding"],
  ["sbloc_share_pct", "sblocSharePct"],
  ["sbloc_rate_pct", "sblocRatePct"],
  ["sbloc_repayment", "sblocRepayment"],
  ["sbloc_paydown_years", "sblocPaydownYears"],
  ["sbloc_portfolio_cents", "sblocPortfolioCents"],
  ["sbloc_advance_pct", "sblocAdvancePct"],
  ["sbloc_other_balance_cents", "sblocOtherBalanceCents"],
  ["sbloc_growth_pct", "sblocGrowthPct"],
  ["sbloc_growth_long_run_pct", "sblocGrowthLongRunPct"],
  ["bedrooms", "bedrooms"],
  ["bathrooms", "bathrooms"],
  ["utilities_auto", "utilitiesAuto"],
  ["utility_payer", "utilityPayer"],
  ["monthly_rent_cents", "monthlyRentCents"],
  ["monthly_other_income_cents", "monthlyOtherIncomeCents"],
  ["vacancy_pct", "vacancyPct"],
  ["tax_rate_pct", "taxRatePct"],
  ["insurance_annual_cents", "insuranceAnnualCents"],
  ["base_hazard_cents", "baseHazardCents"],
  ["wind_per_sqft_cents", "windPerSqftCents"],
  ["flood_annual_cents", "floodAnnualCents"],
  ["sqft", "sqft"],
  ["monthly_hoa_cents", "monthlyHoaCents"],
  ["monthly_utilities_cents", "monthlyUtilitiesCents"],
  ["maintenance_pct", "maintenancePct"],
  ["capex_pct", "capexPct"],
  ["management_pct", "managementPct"],
  ["tax_bracket_pct", "taxBracketPct"],
  ["land_pct", "landPct"],
  ["appreciation_pct", "appreciationPct"],
  ["rent_growth_pct", "rentGrowthPct"],
  ["expense_growth_pct", "expenseGrowthPct"],
  ["selling_cost_pct", "sellingCostPct"],
  ["scenario", "scenario"],
] as const;

/**
 * Plan B's overrides: any subset of A's inputs, validated exactly as A's are.
 * `scenario` is not overridable — financed-vs-cash is how the two plans are
 * VIEWED, and letting B pick a different one would compare a mortgage with a
 * cash purchase and call the difference the bedroom.
 */
const OverridesSchema = DealInputSchema.omit({ scenario: true, expectedVersion: true })
  .partial()
  .strict();

const VariantSchema = z
  .object({
    label: z.string().trim().min(1, "Name plan B.").max(80),
    overrides: OverridesSchema,
    expectedVersion: zVersion.optional(),
  })
  .strict();

interface VariantRow {
  label: string;
  overrides: DealOverrides;
  version: number;
}

/**
 * Plan B, or null.
 *
 * The stored JSON is re-validated on the way out. An input renamed or removed
 * in a later version of the analyzer would otherwise ride along as an unknown
 * key and be spread over A's inputs, and a value that no longer passes the
 * schema is better dropped than fed into the arithmetic.
 */
function readVariant(propertyId: string): VariantRow | null {
  const row = getDb()
    .prepare(`SELECT label, overrides, version FROM property_deal_variants WHERE property_id = ?`)
    .get(propertyId) as { label: string; overrides: string; version: number } | undefined;
  if (!row) return null;
  let parsed: unknown = {};
  try {
    parsed = JSON.parse(row.overrides);
  } catch {
    parsed = {};
  }
  const checked = OverridesSchema.safeParse(parsed);
  return {
    label: row.label,
    overrides: checked.success ? (checked.data as DealOverrides) : {},
    version: row.version,
  };
}

/** The variant as the client receives it: stored overrides plus B's analysis. */
function variantPayload(
  propertyId: string,
  inputs: DealInputs,
  scenario: DealScenario,
): (VariantRow & { analysis: ReturnType<typeof analyzeDeal> }) | null {
  const v = readVariant(propertyId);
  if (!v) return null;
  return {
    ...v,
    // B's own bedrooms size B's own utilities — resolved after the overrides.
    analysis: analyzeDeal(
      resolveUtilities(applyOverrides(inputs, v.overrides), postalCodeOf(propertyId)),
      scenario,
    ),
  };
}

/** The ZIP the utility estimate prices against. A fact of the house, not an input. */
function postalCodeOf(propertyId: string): string | null {
  const row = getDb().prepare(`SELECT postal_code FROM properties WHERE id = ?`).get(propertyId) as
    | { postal_code: string | null }
    | undefined;
  return row?.postal_code ?? null;
}

function readRow(propertyId: string): DealRow | null {
  const row = getDb()
    .prepare(`SELECT * FROM property_deal_inputs WHERE property_id = ?`)
    .get(propertyId) as Record<string, unknown> | undefined;
  if (!row) return null;
  const mapped = mapRow<Record<string, unknown>>(row);
  // Only the analysis columns and the row's identity. The audit columns
  // (createdAt, createdBy, updatedBy) must not ride along: the client sends the
  // inputs it was given straight back on save, and the strict schema rejects
  // any key it does not know — which made every save after a reload fail.
  const picked: Record<string, unknown> = {};
  for (const [, key] of COLUMNS) picked[key] = mapped[key];
  return {
    ...(picked as unknown as DealInputs & { scenario: DealScenario }),
    // SQLite has no boolean; the column is 0/1.
    financeCosts: Boolean(mapped.financeCosts),
    utilitiesAuto: Boolean(mapped.utilitiesAuto),
    propertyId: mapped.propertyId as string,
    version: mapped.version as number,
    updatedAt: mapped.updatedAt as string,
  };
}

/**
 * The stored inputs, or sensible starting values when nothing is saved yet.
 *
 * Seeding the price from the property's own purchase price means opening the
 * tab on a prospect you have already priced shows a real analysis rather than
 * a wall of zeroes.
 */
function inputsFor(propertyId: string): { inputs: DealInputs; scenario: DealScenario; version: number } {
  const row = readRow(propertyId);
  if (row) {
    const { propertyId: _p, version, scenario, updatedAt: _u, ...inputs } = row;
    return { inputs, scenario, version };
  }
  const property = getDb()
    .prepare(`SELECT purchase_price_cents, sqft FROM properties WHERE id = ?`)
    .get(propertyId) as { purchase_price_cents: number | null; sqft: number | null } | undefined;
  const defaults = defaultDealInputs(property?.purchase_price_cents ?? 0);
  // The layout the property already records, when it records one. Units with
  // no bedroom count leave the typical default in place rather than zeroing it.
  const layout = getDb()
    .prepare(
      `SELECT SUM(bedrooms) AS beds, SUM(bathrooms) AS baths, COUNT(bedrooms) AS counted
         FROM units WHERE property_id = ?`,
    )
    .get(propertyId) as { beds: number | null; baths: number | null; counted: number };
  if (layout.counted > 0) {
    defaults.bedrooms = layout.beds ?? defaults.bedrooms;
    defaults.bathrooms = Math.round((layout.baths ?? defaults.bathrooms) * 2) / 2;
  }
  return {
    inputs: { ...defaults, sqft: property?.sqft ?? 0 },
    scenario: "financed",
    version: 0,
  };
}

export function registerDealRoutes(app: FastifyInstance, _ctx: AppContext): void {
  const db = getDb();

  app.get("/api/properties/:propertyId/deal", { preHandler: [requireAuth] }, async (req) => {
    const { propertyId } = parseParams(req, z.object({ propertyId: zId }).strict());
    requirePropertyExists(propertyId);
    const { inputs, scenario, version } = inputsFor(propertyId);
    return ok({
      propertyId,
      inputs,
      scenario,
      version,
      /** version 0 means nothing has been saved for this property yet. */
      saved: version > 0,
      analysis: analyzeDeal(resolveUtilities(inputs, postalCodeOf(propertyId)), scenario),
      variant: variantPayload(propertyId, inputs, scenario),
    });
  });

  /**
   * Create or replace plan B.
   *
   * PUT for the same reason as A: the overrides are one coherent set, and a
   * half-applied change would compare a plan nobody meant.
   */
  app.put("/api/properties/:propertyId/deal/variant", { preHandler: [requireAuth] }, async (req) => {
    const user = requireUser(req);
    const { propertyId } = parseParams(req, z.object({ propertyId: zId }).strict());
    requirePropertyExists(propertyId);
    const body = parseBody(req, VariantSchema);

    const result = tx(() => {
      const existing = readVariant(propertyId);
      if (existing && body.expectedVersion !== undefined && existing.version !== body.expectedVersion) {
        throw versionConflict("Plan B changed while you were editing it.", existing);
      }
      const at = nowIso();
      const json = JSON.stringify(body.overrides);
      if (existing) {
        getDb()
          .prepare(
            `UPDATE property_deal_variants
                SET label = ?, overrides = ?, updated_at = ?, updated_by = ?, version = version + 1
              WHERE property_id = ?`,
          )
          .run(body.label, json, at, user.id, propertyId);
      } else {
        getDb()
          .prepare(
            `INSERT INTO property_deal_variants (property_id, label, overrides, created_at,
               updated_at, created_by, updated_by, version)
             VALUES (?, ?, ?, ?, ?, ?, ?, 1)`,
          )
          .run(propertyId, body.label, json, at, at, user.id, user.id);
      }
      recordMutation(req, {
        action: existing ? "update" : "create",
        entityType: "property",
        entityId: propertyId,
        propertyId,
        summary: existing
          ? `updated plan B ("${body.label}") in the deal analysis`
          : `added plan B ("${body.label}") to the deal analysis`,
        after: { label: body.label, overrides: body.overrides },
      });
      return readVariant(propertyId)!;
    });

    publishAfterCommit({
      action: "updated",
      entityType: "property",
      entityId: propertyId,
      propertyId,
      version: result.version,
      actorId: user.id,
    });

    const { inputs, scenario } = inputsFor(propertyId);
    return ok(variantPayload(propertyId, inputs, scenario));
  });

  app.delete("/api/properties/:propertyId/deal/variant", { preHandler: [requireAuth] }, async (req) => {
    const user = requireUser(req);
    const { propertyId } = parseParams(req, z.object({ propertyId: zId }).strict());
    requirePropertyExists(propertyId);
    const existing = readVariant(propertyId);
    if (!existing) throw notFound("Plan B");
    tx(() => {
      getDb().prepare(`DELETE FROM property_deal_variants WHERE property_id = ?`).run(propertyId);
      recordMutation(req, {
        action: "delete",
        entityType: "property",
        entityId: propertyId,
        propertyId,
        summary: `removed plan B ("${existing.label}") from the deal analysis`,
        // What it was, so dropping it is recoverable by hand from the log.
        after: { label: existing.label, overrides: existing.overrides },
      });
    });
    publishAfterCommit({
      action: "updated",
      entityType: "property",
      entityId: propertyId,
      propertyId,
      version: 0,
      actorId: user.id,
    });
    return deleted(propertyId);
  });

  /**
   * PUT rather than PATCH: the analysis is one coherent set of assumptions, and
   * a half-applied change would produce a number nobody meant. The whole set is
   * sent each time, guarded by the same expectedVersion contract as every other
   * mutable row here.
   */
  app.put("/api/properties/:propertyId/deal", { preHandler: [requireAuth] }, async (req) => {
    const user = requireUser(req);
    const { propertyId } = parseParams(req, z.object({ propertyId: zId }).strict());
    requirePropertyExists(propertyId);
    const body = parseBody(req, DealInputSchema);
    // scenario is written via COLUMNS with the rest; only pulled out here so
    // the audit payload records the assumptions rather than the whole envelope.
    const { expectedVersion, scenario: _scenario, ...inputs } = body;

    const saved = tx(() => {
      const existing = readRow(propertyId);
      if (existing && expectedVersion !== undefined && existing.version !== expectedVersion) {
        throw versionConflict(
          "This deal analysis changed while you were editing it.",
          {
            ...existing,
            analysis: analyzeDeal(
              resolveUtilities(existing, postalCodeOf(propertyId)),
              existing.scenario,
            ),
          },
        );
      }

      const at = nowIso();
      const values: Record<string, unknown> = { property_id: propertyId, updated_at: at, updated_by: user.id };
      for (const [col, key] of COLUMNS) {
        const v = (body as Record<string, unknown>)[key];
        values[col] = typeof v === "boolean" ? (v ? 1 : 0) : v;
      }

      if (existing) {
        const sets = COLUMNS.map(([col]) => `${col} = @${col}`).join(", ");
        db.prepare(
          `UPDATE property_deal_inputs
              SET ${sets}, updated_at = @updated_at, updated_by = @updated_by, version = version + 1
            WHERE property_id = @property_id`,
        ).run(values);
      } else {
        const cols = COLUMNS.map(([col]) => col).join(", ");
        const marks = COLUMNS.map(([col]) => `@${col}`).join(", ");
        db.prepare(
          `INSERT INTO property_deal_inputs (property_id, ${cols}, created_at, updated_at,
             created_by, updated_by, version)
           VALUES (@property_id, ${marks}, @updated_at, @updated_at, @updated_by, @updated_by, 1)`,
        ).run(values);
      }

      const row = readRow(propertyId)!;
      recordMutation(req, {
        action: existing ? "update" : "create",
        entityType: "property",
        entityId: propertyId,
        propertyId,
        summary: existing ? "updated the deal analysis" : "started a deal analysis",
        after: inputs as unknown as Record<string, unknown>,
      });
      return row;
    });

    publishAfterCommit({
      action: "updated",
      entityType: "property",
      entityId: propertyId,
      propertyId,
      version: saved.version,
      actorId: user.id,
    });

    const { propertyId: _p, version, scenario: savedScenario, updatedAt: _u, ...savedInputs } = saved;
    return ok({
      propertyId,
      inputs: savedInputs,
      scenario: savedScenario,
      version,
      saved: true,
      analysis: analyzeDeal(resolveUtilities(savedInputs, postalCodeOf(propertyId)), savedScenario),
      // B follows A, so saving A changes B's numbers too.
      variant: variantPayload(propertyId, savedInputs, savedScenario),
    });
  });
}
