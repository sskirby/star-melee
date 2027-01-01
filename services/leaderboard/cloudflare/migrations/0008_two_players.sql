-- Player 2's side of a run of two (SentPartner, src/leaderboard/sent-run.ts) as JSON, or NULL for a run of one. `name` is then of both.
ALTER TABLE runs ADD COLUMN partner TEXT;
-- What the replay came to for player 2, as JSON: the ship, upgrades and repairs.
ALTER TABLE runs ADD COLUMN partner_result TEXT;
-- Each list reads its own runs only.
DROP INDEX runs_shown;
DROP INDEX runs_shown_by_balance;
CREATE INDEX runs_shown ON runs (status, season, points DESC, id) WHERE day IS NULL AND partner IS NULL;
CREATE INDEX runs_shown_by_balance ON runs (status, season, balance, points DESC, id) WHERE day IS NULL AND partner IS NULL;
CREATE INDEX runs_of_two_shown ON runs (status, season, points DESC, id) WHERE day IS NULL AND partner IS NOT NULL;
CREATE INDEX runs_of_two_shown_by_balance ON runs (status, season, balance, points DESC, id) WHERE day IS NULL AND partner IS NOT NULL;
-- What everyone flies on a day in twos (DayRun, src/leaderboard/day.ts): another run than that of one.
CREATE TABLE days_of_two (day INTEGER PRIMARY KEY, seed INTEGER NOT NULL, ship TEXT NOT NULL, partner TEXT NOT NULL, opponents TEXT NOT NULL);
