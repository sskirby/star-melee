-- What happened in online games, step by step, as each browser saw it. Those of one room have the same shared_online_room_id, whichever browser they come from.
CREATE TABLE online_steps (
  visit_id                  TEXT NOT NULL,
  step_number_in_visit      INTEGER NOT NULL,
  happened_at               INTEGER NOT NULL,  -- to about a second, and less exactly for a computer that slept
  shared_online_room_id     TEXT,              -- a random number, not the room code. NULL if this browser never heard it: no host was reached, or one with an old copy of the game
  shared_online_match_id    TEXT,              -- as in matches, for 'match-began' and 'match-went-on'. NULL for the others
  browser_role              TEXT NOT NULL,     -- 'host', 'guest' or 'spectator'
  step_name                 TEXT NOT NULL,     -- README.md says what each means
  step_reason               TEXT NOT NULL,     -- how or why, or 'not-applicable'
  other_game_version        TEXT NOT NULL,     -- for 'versions-differ': the other browser's, or 'unknown'. 'not-applicable' for the others
  PRIMARY KEY (visit_id, step_number_in_visit)
) WITHOUT ROWID;
