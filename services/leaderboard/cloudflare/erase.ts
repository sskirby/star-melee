// What becomes of a run that is taken off the leaderboard, by its player (worker.ts) or by the owner (services/leaderboard/github-actions/runs.ts).

/**
 * For an UPDATE: erases all that was sent and all that came of it. The ship and seed stay, or the same run could be sent
 * again. So do the day and the fingerprint of a daily run, until it is deleted a week later. A new column that holds anything of a run belongs here too (a test looks).
 */
export const ERASE = `name = '', release = '', picks = '', keys = '', points = 0, sent_at = 0, secret_hash = NULL,
  season = NULL, won = NULL, of = NULL, upgrades = NULL, repairs = NULL, balance = NULL, problem = NULL,
  taken = 0, breakdowns = 0, retry_at = 0, checked_at = NULL,
  partner = NULL, partner_result = NULL,
  judged = 0, stand_in = 0, refused = NULL, wanted = NULL, name_retry_at = 0`;
