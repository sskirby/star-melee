-- The balance version of the release the run was flown on (tools/balance.ts). NULL if it couldn't be told.
ALTER TABLE runs ADD COLUMN balance INTEGER;
-- (Every release until now is version 1.)
UPDATE runs SET balance = 1 WHERE status = 'shown';
CREATE INDEX runs_shown_by_balance ON runs (status, season, balance, points DESC, id);
