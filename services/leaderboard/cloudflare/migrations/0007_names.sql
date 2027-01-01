-- What Claude says of names (services/leaderboard/github-actions/rude-names/check.ts). 1 once it has judged the run's name, or the new one below. 0 for all runs until now too, so theirs are judged as well.
ALTER TABLE runs ADD COLUMN judged INTEGER NOT NULL DEFAULT 0;
-- 1 while the run goes by a stand-in in `name`, as the name it had was found rude.
ALTER TABLE runs ADD COLUMN stand_in INTEGER NOT NULL DEFAULT 0;
-- The last name that was found rude on this run. It stays once the run has another, as the run can't get this one back.
ALTER TABLE runs ADD COLUMN refused TEXT;
-- What its player would have it called instead. Nobody sees that until it is judged.
ALTER TABLE runs ADD COLUMN wanted TEXT;
-- Claude gave no answer, and is not to be asked again before then (milliseconds since 1970).
ALTER TABLE runs ADD COLUMN name_retry_at INTEGER NOT NULL DEFAULT 0;
