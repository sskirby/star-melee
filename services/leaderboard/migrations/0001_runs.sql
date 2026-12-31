CREATE TABLE runs (
  id INTEGER PRIMARY KEY,
  -- unchecked, then shown (its replay came to the same points), failed (see problem) or removed (by the owner)
  status TEXT NOT NULL DEFAULT 'unchecked',
  name TEXT NOT NULL,
  -- As sent (SentRun, src/leaderboard/sent-run.ts). The points are the replay's once it is checked, and it comes to no others.
  release TEXT NOT NULL,
  ship TEXT NOT NULL,
  seed INTEGER NOT NULL,
  picks TEXT NOT NULL,
  keys TEXT NOT NULL,
  points INTEGER NOT NULL,
  sent_at INTEGER NOT NULL,
  -- What the replay came to.
  season INTEGER,
  won INTEGER,
  of INTEGER,
  upgrades TEXT,
  repairs INTEGER,
  problem TEXT,
  -- The same run can't be sent twice, not even under another name. (Seeds are drawn from four billion.)
  UNIQUE (seed, ship)
);
CREATE INDEX runs_shown ON runs (status, season, points DESC, id);
