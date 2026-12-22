-- 2016_deal_sbloc_growth.sql
--
-- "It makes using SBLOC seem unnecessarily bad. I think adding typical
-- portfolio growth to show if that will virtually cover it."
-- "You set how the portfolio is currently doing and it uses that as its starter
-- for the sim, kind of adjusting it to something standard such as the S&P 500."
--
-- What the investments left in place earn a year now, and what that settles to,
-- both percent. Counted only on what is borrowed, and kept apart from the
-- property's cash flow. 10 is the S&P 500's compound return, dividends
-- reinvested, over 1928-2025.

ALTER TABLE property_deal_inputs ADD COLUMN sbloc_growth_pct REAL NOT NULL DEFAULT 10;
ALTER TABLE property_deal_inputs ADD COLUMN sbloc_growth_long_run_pct REAL NOT NULL DEFAULT 10;
