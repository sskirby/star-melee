-- How the game is played (README.md). Rows are only ever added, but for the last table's. Times are in ms since 1970.
-- (WITHOUT ROWID: a table and its key are one, so that a row counts once towards the rows that Cloudflare lets us write a day.)

CREATE TABLE visits (
  visit_id                  TEXT NOT NULL PRIMARY KEY,
  opened_at                 INTEGER NOT NULL,
  page_name                 TEXT NOT NULL,     -- 'game', 'pilot-arena', 'hull-gallery' or 'sound-board'
  game_version              TEXT NOT NULL,
  balance_version           INTEGER NOT NULL,  -- 0 if it isn't known
  matches_played_before     TEXT NOT NULL,     -- '0', '1-4', '5-19', '20-99', '100+' or 'unknown'
  country                   TEXT NOT NULL,     -- 'unknown' if it can't be told
  browser                   TEXT NOT NULL,
  operating_system          TEXT NOT NULL,
  screen_width              INTEGER NOT NULL,
  screen_height             INTEGER NOT NULL,
  window_width              INTEGER NOT NULL,
  window_height             INTEGER NOT NULL,
  pixel_density             REAL NOT NULL,
  has_touch_screen          BOOLEAN NOT NULL,
  referring_site            TEXT NOT NULL      -- 'none' if they came directly
) WITHOUT ROWID;

-- An online match has a row from each player's browser, with the same shared_online_match_id.
CREATE TABLE matches (
  match_id                  TEXT NOT NULL PRIMARY KEY,
  visit_id                  TEXT NOT NULL,
  shared_online_match_id    TEXT,              -- NULL if not online
  browser_role              TEXT NOT NULL,     -- 'local', 'host', 'guest' or 'watching'
  ended_at                  INTEGER NOT NULL,
  mode                      TEXT NOT NULL,     -- 'melee', 'gauntlet', 'campaign' or 'practice'
  melee_sides               TEXT NOT NULL,     -- 'duel', 'free', 'teams', 'pve' or 'not-applicable'
  team_goal                 TEXT NOT NULL,     -- 'last', 'tug', 'convoy', 'tow' or 'not-applicable'
  difficulty                TEXT NOT NULL,     -- or 'not-applicable'
  human_count               INTEGER NOT NULL,
  computer_count            INTEGER NOT NULL,
  hazard_level              TEXT NOT NULL,     -- or 'not-applicable'
  special_rule              TEXT NOT NULL,     -- or 'not-applicable'
  has_changing_central_body BOOLEAN NOT NULL,
  was_finished              BOOLEAN NOT NULL,
  seconds_played            INTEGER NOT NULL,
  changed_settings_json     TEXT NOT NULL,     -- '{}' if none
  tweaked_field_names_json  TEXT NOT NULL,     -- '[]' if none
  other_changed_options_json TEXT NOT NULL     -- '{}' if none
) WITHOUT ROWID;

-- Online, only the host's browser sends fights, so that none counts twice.
CREATE TABLE fights (
  fight_id                  TEXT NOT NULL PRIMARY KEY,
  match_id                  TEXT NOT NULL,
  fight_number_in_match     INTEGER NOT NULL,
  gauntlet_stop_kind        TEXT NOT NULL,     -- 'ship', 'ace', 'mission', 'boss' or 'not-applicable'
  mission_id                TEXT NOT NULL,     -- or 'not-applicable'
  central_body_kind         TEXT NOT NULL,     -- 'planet', 'star', 'blackHole' or 'none'
  seconds_fought            INTEGER NOT NULL
) WITHOUT ROWID;

CREATE TABLE fight_ships (
  fight_id                  TEXT NOT NULL,
  seat_number               INTEGER NOT NULL,
  ship_number_in_seat       INTEGER NOT NULL,  -- in a melee a player flies one ship after another
  team_number               INTEGER NOT NULL,
  ship_id                   TEXT NOT NULL,     -- 'custom' for a player's own ship
  ship_score                INTEGER,           -- NULL for a player's own ship
  how_ship_was_picked       TEXT NOT NULL,     -- 'chosen', 'random', 'drawn' or 'given'
  pilot_kind                TEXT NOT NULL,     -- 'human', 'computer-easy', 'computer-normal' or 'computer-hard'
  fight_result              TEXT NOT NULL,     -- 'won', 'lost', 'draw' or 'unfinished'
  crew_percent_at_start     INTEGER NOT NULL,
  crew_percent_at_end       INTEGER NOT NULL,
  seconds_alive             INTEGER NOT NULL,
  destroyed_by              TEXT NOT NULL,     -- a ship_id, 'planet', 'asteroid'..., or 'nothing' if it survived
  primary_ability_uses      INTEGER NOT NULL,
  special_ability_uses      INTEGER NOT NULL,
  upgrade_ids_json          TEXT NOT NULL,     -- '[]' if none
  PRIMARY KEY (fight_id, seat_number, ship_number_in_seat)
) WITHOUT ROWID;

-- How much was written on each day, counted from 1970: the only rows that change.
-- Cloudflare allows the whole account 100,000 a day and refuses everything beyond, so the leaderboard, on the same account, has the other half.
CREATE TABLE rows_written_by_day (
  day                       INTEGER NOT NULL PRIMARY KEY,
  row_count                 INTEGER NOT NULL CONSTRAINT leaves_the_leaderboard_its_share CHECK (row_count <= 50000)
);
