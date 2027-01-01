-- When a check last said what became of the run (milliseconds since 1970). NULL if none has, or that was before this column.
ALTER TABLE runs ADD COLUMN checked_at INTEGER;
-- How the leaderboard is doing (Health, services/leaderboard/cloudflare/worker.ts), as the timer last counted it: `part` is 'runs' or 'cleanUp', `said` JSON.
CREATE TABLE health (part TEXT PRIMARY KEY, at INTEGER NOT NULL, said TEXT NOT NULL);
