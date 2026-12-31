-- How a ship came to be in a fight answers no question of ours: the fights themselves say which ships people fly.
ALTER TABLE fight_ships DROP COLUMN how_ship_was_picked;

-- The matches that the browser had played: 0, 1, 2, 4, 8, 16, 32 or a multiple of 64, whichever is the last that they had reached. -1 if it can't be told.
-- (An exact number would tell one person's visits from everyone else's.)
ALTER TABLE visits DROP COLUMN matches_played_before;
ALTER TABLE visits ADD COLUMN matches_played_before_at_least INTEGER NOT NULL DEFAULT -1;
