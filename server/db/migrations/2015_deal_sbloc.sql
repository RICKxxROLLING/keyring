-- 2015_deal_sbloc.sql
--
-- "Add the option and numbers calculation for using a securities-backed line of
-- credit (SBLOC) as the funding for the down payments and capital for the
-- properties, as this will probably be the main funding for the investment
-- properties."
--
-- upfront_funding says where the money the mortgage does not cover comes from:
-- the owner's cash, or a line of credit against a securities portfolio. Every
-- existing row was worked out as the owner's cash, so it stays 'cash' and
-- nothing saved changes its numbers.
--
-- The other columns only take effect once someone picks the line, and are on
-- screen to be replaced with the lender's own terms. Portfolio value starts at
-- 0, meaning "not entered": the borrowing limit is then left blank rather than
-- guessed.

ALTER TABLE property_deal_inputs ADD COLUMN upfront_funding TEXT NOT NULL DEFAULT 'cash'
  CHECK (upfront_funding IN ('cash', 'sbloc'));
ALTER TABLE property_deal_inputs ADD COLUMN sbloc_share_pct REAL NOT NULL DEFAULT 100;
ALTER TABLE property_deal_inputs ADD COLUMN sbloc_rate_pct REAL NOT NULL DEFAULT 7;
ALTER TABLE property_deal_inputs ADD COLUMN sbloc_repayment TEXT NOT NULL DEFAULT 'interest_only'
  CHECK (sbloc_repayment IN ('interest_only', 'pay_down'));
ALTER TABLE property_deal_inputs ADD COLUMN sbloc_paydown_years INTEGER NOT NULL DEFAULT 10;
ALTER TABLE property_deal_inputs ADD COLUMN sbloc_portfolio_cents INTEGER NOT NULL DEFAULT 0;
ALTER TABLE property_deal_inputs ADD COLUMN sbloc_advance_pct REAL NOT NULL DEFAULT 50;
ALTER TABLE property_deal_inputs ADD COLUMN sbloc_other_balance_cents INTEGER NOT NULL DEFAULT 0;
