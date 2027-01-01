-- SHA-256 of the secret that the player's browser made for the run, with which it can be deleted. NULL for a run sent before there were any.
ALTER TABLE runs ADD COLUMN secret_hash TEXT;
CREATE INDEX runs_by_secret ON runs (secret_hash);
-- A run that is taken off now loses all that was sent but its seed and ship (services/leaderboard/cloudflare/erase.ts). So do those that were before.
UPDATE runs SET name = '', release = '', picks = '', keys = '', points = 0, sent_at = 0,
  season = NULL, won = NULL, of = NULL, upgrades = NULL, repairs = NULL, balance = NULL, problem = NULL,
  taken = 0, breakdowns = 0, retry_at = 0 WHERE status = 'removed';
