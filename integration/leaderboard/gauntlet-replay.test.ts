// A gauntlet run played in the real game and played again from what is sent of it (src/leaderboard/gauntlet-replay.ts).
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { flyRun, goodRun, openReleased } from '../support/gauntlet-player.ts';
import { GauntletRun, rulesHash } from '../../src/gauntlet/gauntlet.ts';
import { playRun } from '../../src/leaderboard/gauntlet-replay.ts';
import { KeyLog, readKeys } from '../../src/replay/run-keys.ts';
import { MAX_KEYS_LENGTH, SEASON, type SentRun } from '../../src/leaderboard/sent-run.ts';

// (A finished run looks its place up on the leaderboard, which these tests don't have.)
const { fetch } = globalThis;
beforeEach(() => {
  globalThis.fetch = () => Promise.reject(new Error('no leaderboard here'));
});
afterEach(() => {
  globalThis.fetch = fetch;
});

test('a run comes to the same when it is played again from what is sent', async () => {
  for (const rate of [60, 7]) {
    // (seven frames a second: many steps to a frame, so some fights end in the middle of one)
    const { game } = await goodRun(rate, Infinity),
      run = game.gauntlet.run!,
      sent = game.gauntlet.toSend!;
    assert.equal(sent.points, run.points);
    const played = playRun(game.config, JSON.parse(JSON.stringify(sent)) as SentRun);
    assert.deepEqual(played, {
      season: SEASON,
      points: run.points,
      won: run.won,
      of: 8,
      upgrades: run.upgrades.map((u) => u.id),
      repairs: run.repairs,
    });
    assert.ok(sent.keys.length < MAX_KEYS_LENGTH / 3, 'and is well within what may be sent, long fights and all');
  }
});

test('a run with a failed mission comes to the same when it is played again', async () => {
  const p = await openReleased(1),
    { game } = p;
  // (Nobody at the keys after the first win: the jump ship is lost to the rocks, or the player is.)
  const [first, second, third] = game.config.gauntlet.fights;
  Object.assign(game.config.gauntlet, {
    missions: [{ id: 'jump-ship', worth: 40 }],
    fights: [first, { ...second, stops: ['mission'] }, { ...third, stops: ['ship'] }],
  });
  game.release = { ...game.release, rules: rulesHash(game.config) };
  let seed = 1,
    failed = false;
  const { record } = GauntletRun.prototype;
  for (; !failed && seed < 12; seed++) {
    GauntletRun.prototype.record = function (this: GauntletRun, crew: number, done?: boolean) {
      record.call(this, crew, done);
      failed ||= this.failed;
    };
    try {
      flyRun(p, seed);
    } finally {
      GauntletRun.prototype.record = record;
    }
  }
  assert.ok(failed, 'one of them failed');
  const sent = game.gauntlet.toSend!,
    { points, won } = playRun(game.config, sent);
  assert.deepEqual([points, won], [sent.points, game.gauntlet.run!.won]);
});

test('each run of a page has its own keys, up to its end', async () => {
  const p = await openReleased(),
    { game } = p;
  for (let seed = 1, sent = 0; sent < 2; seed++) {
    flyRun(p, seed);
    const run = game.gauntlet.toSend;
    if (!run) continue; // (nothing won)
    sent++;
    p.tick(60); // (the ships drift on behind the result)
    assert.deepEqual(game.gauntlet.toSend, run);
    assert.equal(playRun(game.config, run).points, run.points);
  }
});

test('a frame that fails as a fight ends adds no key', async () => {
  const p = await openReleased(),
    { game } = p,
    { tick, happened } = game;
  game.tick = (dt) => {
    try {
      tick.call(game, dt);
    } catch {
      /* as Game.frame does: the next one goes on */
    }
  };
  for (let seed = 1; !game.gauntlet.toSend; seed++) {
    game.happened = (ev, world) => {
      if (ev.type !== 'over') return happened.call(game, ev, world);
      game.happened = happened;
      throw new Error('a sound that does not play');
    };
    flyRun(p, seed);
    assert.equal(game.happened, happened, 'it failed');
  }
  assert.equal(playRun(game.config, game.gauntlet.toSend).points, game.gauntlet.toSend.points);
});

test('a run that was not played like that does not count', async () => {
  // (one test: a run takes seconds to fly, and each change is played again)
  const { game } = await goodRun(),
    sent = game.gauntlet.toSend!,
    keys = [...readKeys(sent.keys, 1e6)];
  const text = (list: number[]) => {
    const log = new KeyLog();
    for (const k of list) log.add(k);
    return log.text();
  };
  const play = (change: Partial<SentRun>) => playRun(game.config, { ...sent, ...change });
  assert.throws(() => play({ keys: text(keys.slice(0, -1)) }), /the keys end before/);
  assert.throws(() => play({ keys: text([...keys, 0]) }), /the run ends before/);
  assert.throws(() => play({ picks: [...sent.picks, 0] }), /the run ends before/);
  assert.throws(() => play({ picks: [] }), /not offered/);
  assert.throws(() => play({ picks: [9, ...sent.picks.slice(1)] }), /not offered/);
  assert.throws(() => play({ ship: 'death_star' }), /no such ship/);
  assert.throws(() => play({ keys: 'AAAA' }), /the keys end before/);
  // Points are what the keys win, whatever is claimed.
  assert.equal(play({ points: 999_999 }).points, sent.points);
});

test('only a finished run of the game as released, with a win in it, can be sent', async () => {
  // (one test: the run takes seconds to fly)
  const p = await goodRun(),
    { game } = p;
  assert.ok(game.gauntlet.toSend);
  const { release } = game,
    sendable = () => game.gauntlet['sendable'](game.gauntlet.run!);
  game.release = { ...release, id: 'dev' };
  assert.equal(sendable(), null, 'nobody could tell what it was played on');
  game.release = { ...release, rules: 'other' };
  assert.equal(sendable(), null, "the page had another release's config");
  game.release = release;
  game.tweaksInUse = 1;
  assert.equal(sendable(), null, 'tweaked');
  game.tweaksInUse = 0;
  const log = game.gauntlet['keys'],
    { steps } = log;
  log.steps = 400_001;
  assert.equal(sendable(), null, 'longer than the leaderboard plays');
  log.steps = steps;
  assert.ok(sendable());
  game.startMatch({ seed: 3 });
  assert.equal(game.gauntlet.toSend, null, 'still being flown');
  p.destroy(0);
  assert.equal(game.state, 'over');
  assert.equal(game.gauntlet.toSend, null, 'nothing won');
});
