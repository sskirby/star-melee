-- The totals that the usage page shows, kept for a while: counting them again at every visit would use up the rows that Cloudflare lets us read a day (README.md, Limits).
CREATE TABLE kept_totals (
  totals_shape              INTEGER NOT NULL PRIMARY KEY, -- SHAPE in services/usage/cloudflare/totals.ts
  counted_at                INTEGER NOT NULL,
  rows_read                 INTEGER NOT NULL,             -- what counting them took
  totals_json               TEXT NOT NULL
) WITHOUT ROWID;
