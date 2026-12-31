-- The daily gauntlet. What everyone flies on a day (DayRun, src/leaderboard/day.ts), and the runs that were flown on it: those have a
-- `day`, and their `seed` only tells one try from another.
CREATE TABLE days (day INTEGER PRIMARY KEY, seed INTEGER NOT NULL, ship TEXT NOT NULL, opponents TEXT NOT NULL);
ALTER TABLE runs ADD COLUMN day INTEGER;
-- What tells a daily run from others, as everyone flies the same one: the SHA-256 hash of its keys. It stays when the run is erased.
ALTER TABLE runs ADD COLUMN fingerprint TEXT;
CREATE INDEX runs_by_day ON runs (day, status) WHERE day IS NOT NULL;
CREATE UNIQUE INDEX runs_once_a_day ON runs (day, fingerprint) WHERE day IS NOT NULL;
-- The list of all runs has no daily ones, and is not to read them either.
DROP INDEX runs_shown;
DROP INDEX runs_shown_by_balance;
-- (For whatever else asks by status: the runs that wait, and those that failed.)
CREATE INDEX runs_by_status ON runs (status);
CREATE INDEX runs_shown ON runs (status, season, points DESC, id) WHERE day IS NULL;
CREATE INDEX runs_shown_by_balance ON runs (status, season, balance, points DESC, id) WHERE day IS NULL;
