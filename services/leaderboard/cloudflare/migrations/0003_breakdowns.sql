-- 1 while a check has the run (services/leaderboard/github-actions/runs.ts). It stays 1 if that check died before it saved what came of it.
ALTER TABLE runs ADD COLUMN taken INTEGER NOT NULL DEFAULT 0;
-- How often its replay broke down, which may be the machine's doing.
ALTER TABLE runs ADD COLUMN breakdowns INTEGER NOT NULL DEFAULT 0;
-- Not to be checked again before then (milliseconds since 1970).
ALTER TABLE runs ADD COLUMN retry_at INTEGER NOT NULL DEFAULT 0;
