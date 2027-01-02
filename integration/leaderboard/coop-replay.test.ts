// A gauntlet run of two played in the real game, at one keyboard or online, and played again from what is sent of it (src/leaderboard/coop-replay.ts).
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  flyCoopRun,
  flyCoopRunFrom,
  flyOnlineRun,
  openForTwo,
  openOnline,
  openWithWingman,
} from '../support/coop-player.ts';
import { flyUntilAMissionFails, withAMissionToFail } from '../support/gauntlet-player.ts';
import type { CoopRun } from '../../src/gauntlet/coop.ts';
import { playRun } from '../../src/leaderboard/gauntlet-replay.ts';
import { SEASON, type SentRun } from '../../src/leaderboard/sent-run.ts';
import type { Config } from '../../src/config/types.ts';

// (A finished run looks its place up on the leaderboard, which these tests don't have.)
const { fetch } = globalThis;
beforeEach(() => {
  globalThis.fetch = () => Promise.reject(new Error('no leaderboard here'));
});
afterEach(() => {
  globalThis.fetch = fetch;
});

/** Played again from what is sent, the run comes to just what it came to in the game. */
function comesToTheSame(config: Config, run: CoopRun, sent: SentRun | null): void {
  assert.ok(sent, 'it can be sent');
  assert.ok(run.won, 'there is something to compare');
  const picked = run.runs.map((r) => ({ upgrades: r.upgrades.map((u) => u.id), repairs: r.repairs }));
  assert.deepEqual(playRun(config, JSON.parse(JSON.stringify(sent)) as SentRun), {
    season: SEASON,
    points: run.points,
    won: run.won,
    of: run.length,
    ...picked[0],
    partner: { ship: run.runs[1].base.id, ...picked[1], ...(run.wingman && { computer: run.wingman }) },
  });
}

test('a run of two at one keyboard comes to the same when it is played again', async () => {
  const p = await openForTwo(2);
  flyCoopRun(p);
  const { coop, config } = p.game;
  comesToTheSame(config, coop.run!, coop.toSend);
});

test('a run with a computer as wingman comes to the same when it is played again', async () => {
  const p = await openWithWingman(2, 'hard');
  flyCoopRun(p);
  const { coop, config } = p.game;
  assert.equal(coop.toSend!.partner!.computer, 'hard');
  comesToTheSame(config, coop.run!, coop.toSend);
});

test('a run of two with a failed mission comes to the same when it is played again', async (t) => {
  const p = await openForTwo(1);
  withAMissionToFail(p); // (nobody at the keys after the first win)
  flyUntilAMissionFails(t, (seed) => flyCoopRunFrom(p, seed));
  const { coop, config } = p.game;
  comesToTheSame(config, coop.run!, coop.toSend);
});

type Room = Awaited<ReturnType<typeof openOnline>>['r'];

/** What the host does while an online run is flown: pauses in the first fight, and goes on a second later. */
const pauseInTheFirstFight = (r: Room) => (fight: number, frame: number) => {
  const { hostTicks } = r.host.online!.fight;
  if (fight === 1 && frame === 90) hostTicks!.request = 'pause';
  if (fight === 1 && frame === 150) hostTicks!.request = 'resume';
};

/** The guest is lost in the middle of the first fight, and the host carries on alone. */
const loseTheGuestInTheFirstFight = (r: Room) => (fight: number, frame: number) => {
  if (fight !== 1 || frame !== 90) return;
  r.hostLink.drop();
  r.host.online!.gauntlet.carryOn();
};

test('an online run comes to the same when it is played again, pauses and all', async () => {
  const { r, game } = await openOnline(2);
  flyOnlineRun(r, { at: pauseInTheFirstFight(r) });
  comesToTheSame(game.config, game.coop.run!, game.coop.toSend);
});

test('an online run comes to the same whose guest was lost in the middle of a fight', async () => {
  const { r, game } = await openOnline(2);
  flyOnlineRun(r, { at: loseTheGuestInTheFirstFight(r) });
  assert.equal(game.coop.run!.over, true);
  comesToTheSame(game.config, game.coop.run!, game.coop.toSend);
});

test('a run of two that was not played like that does not count', async () => {
  // (one test: a run takes seconds to fly)
  const p = await openForTwo(1);
  flyCoopRun(p);
  const { coop, config } = p.game,
    sent = coop.toSend!,
    partner = sent.partner!;
  const play = (change: Partial<SentRun>) => playRun(config, { ...sent, ...change });
  assert.throws(() => play({ partner: { ...partner, keys: 'AAAA' } }), /the keys of one go on/);
  assert.throws(() => play({ keys: 'AAAA', partner: { ...partner, keys: 'AAAA' } }), /the keys end before/);
  assert.throws(() => play({ partner: { ...partner, picks: [] } }), /not offered/);
  assert.throws(() => play({ partner: { ...partner, picks: [...partner.picks, 0] } }), /the run ends before/);
  assert.throws(() => play({ partner: { ...partner, ship: 'death_star' } }), /no such ship/);
  assert.equal(play({ points: 999_999 }).points, sent.points, 'points are what the keys win, whatever is claimed');
});

test("a day's run of two that was drawn before its ships were renamed is played again in those ships", async () => {
  const { config } = (await openForTwo(1)).game;
  const sent = {
      release: '',
      season: SEASON,
      points: 0,
      day: 5,
      seed: 1,
      ship: 'scrap_crusher',
      picks: [],
      keys: 'AAAA',
    },
    partner = { ship: 'grid_racer', picks: [], keys: 'AAAA' },
    of = { day: 5, seed: 1, ship: 'scrap_krusha', partner: 'grid_lightjet', opponents: ['psion_arbiter', 'hex_bloom'] };
  // (It gets as far as the first fight, for which these keys are too few.)
  assert.throws(() => playRun(config, { ...sent, partner, of }), /the keys end before/);
});
