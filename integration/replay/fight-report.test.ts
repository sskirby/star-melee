// The recording of a fight that goes along with an error (src/replay/fight-report.ts): written, read and played again, it goes as it
// did, up to the step that failed. The command that does so with one from Sentry: unit/tools/fights/replay-fight.test.ts.
import { clearReports, errors, options } from '../../unit/src/telemetry/fakes/reports.ts'; // (first: see there)
import { beforeEach, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, type BareGame } from '../support/bare-game.ts';
import { inPlanetFight } from '../support/campaign-game.ts';
import { ready } from '../../unit/src/online/melee.set-up.ts';
import { duelUnderway, roomOf } from '../../unit/src/online/online-room.ts';
import { room } from '../../unit/src/online/room.ts';
import type { FakeGame } from '../../unit/src/online/fakes/game.ts';
import { AIPilot } from '../../src/ai/ai.ts';
import { playAgain, readFight, writeFight, type PlayedAgain } from '../../src/replay/fight-report.ts';
import { hashWorld } from '../../src/sim/netstate.ts';
import type { Config } from '../../src/config/types.ts';
import { shipById } from '../../unit/support/helpers.ts';
import type { Recording } from '../../src/replay/replay.ts';
import { Fight } from '../../src/sim/fight.ts';
import { upgraded } from '../../src/fight-setup/upgrades.ts';
import { OURS } from '../../src/sim/world/sides.ts';

beforeEach(clearReports);

/** What an error thrown now brings along: what it says of the recording, and the text of that. */
function sent(): { recording: string; fight?: string } {
  const { contexts, extra } = options.beforeSend({}) as unknown as {
    contexts: { game: { recording: string } };
    extra?: { fight: string };
  };
  return { recording: contexts.game.recording, fight: extra?.fight };
}
function playedAgain({ game }: Pick<BareGame, 'game'>, text = sent().fight!): PlayedAgain {
  const { recording, differs } = readFight(text, game.config);
  return playAgain(recording, differs);
}
/** The fight that came along is the one on the screen, to the last bit. */
function assertSame(p: BareGame): void {
  assert.ok(p.game.world!.time > 1, 'it has gone on for a while');
  const { recording } = readFight(sent().fight!, p.game.config),
    { failed, strayed, world } = playAgain(recording);
  assert.deepEqual([failed, strayed], [undefined, null]);
  assert.equal(world.time, p.game.world!.time);
}
/** The random numbers and all that moves come out the same. (Not after the end of playAgain, which has the pilots think once more.) */
function assertSameWorld(p: BareGame): void {
  const { recording } = readFight(sent().fight!, p.game.config),
    { game, seats, options: o } = recording.setup;
  assert.equal(recording.steps, p.game.recording!.steps);
  const again = playAgain(recording, { step: recording.steps, ours: 0, hosts: 0 });
  assert.equal(
    again.hash,
    hashWorld(p.game.world!),
    JSON.stringify({ seats: seats.length, o: Object.keys(o), game: !!game }),
  );
}

const FIGHTS: Record<string, () => Promise<BareGame>> = {
  'a duel with a person against the computer': async () => {
    const p = await openGame();
    p.game.startMatch({ humans: [true, false], seed: 3 });
    p.down('KeyW');
    p.tick(100);
    p.down('KeyA');
    p.tick(100);
    p.up('KeyW');
    p.tick(300);
    return p;
  },
  'the demo behind the menu': async () => {
    const p = await openGame();
    p.tick(300);
    return p;
  },
  'a fight of the gauntlet with an upgraded ship': async () => {
    const p = await openGame();
    p.game.setMode('gauntlet');
    p.game.startMatch({ seed: 1 });
    const { ships } = p.game.config,
      better = upgraded(ships[3], { crew: 2, primaryCost: 0.5 });
    p.game.newWorld(
      [
        { ship: better, human: true, crew: 7 },
        { ship: ships[4], reserves: [ships[5], ships[6]], skill: 'hard' },
      ],
      9,
    );
    p.down('KeyF');
    p.tick(400);
    return p;
  },
  'a mission': async () => {
    const p = await openGame();
    p.game.setMode('melee');
    p.game.seating.setMission({ id: 'kraken' });
    p.game.startMatch();
    p.tick(400);
    return p;
  },
  'a fight of the campaign': async () => {
    const { p } = await inPlanetFight();
    p.tick(400);
    return p;
  },
  'a fight of the campaign that a way out was called for in': async () => {
    const { p } = await inPlanetFight();
    p.tick(200);
    p.game.campaign.retreat();
    assert.equal(p.game.recording!.calls.length, 1);
    p.tick(200);
    return p;
  },
};
for (const [what, fight] of Object.entries(FIGHTS)) {
  test(`${what} goes the same when it is played again from its report`, async () => {
    const p = await fight();
    assertSame(p);
    assertSameWorld(p);
  });
}

test('a step of a fight that fails, fails again in the same step', async (t) => {
  const p = await openGame();
  p.game.startMatch({ humans: [true, false], seed: 3 });
  const { step } = Fight.prototype;
  t.mock.method(Fight.prototype, 'step', function (this: Fight, inputs: never) {
    if (this.time > 2) throw new Error('broken step');
    step.call(this, inputs);
  });
  assert.throws(() => p.tick(200), /broken step/);
  const { failed, steps, world } = playedAgain(p);
  assert.equal((failed as Error).message, 'broken step');
  assert.deepEqual([steps, world.time], [p.game.recording!.steps - 1, p.game.world!.time]);
});

/** A computer pilot fails instead of thinking, whenever `due` says so. */
function pilotsFailWhen(t: TestContext, due: () => boolean): void {
  const { update } = AIPilot.prototype;
  t.mock.method(AIPilot.prototype, 'update', function (this: AIPilot) {
    if (due()) throw new Error('broken pilot');
    return update.call(this);
  });
}

test('a computer pilot that fails, which is before any keys of that step are taken down, fails again', async (t) => {
  const p = await openGame();
  p.game.startMatch({ humans: [true, false], seed: 3 });
  pilotsFailWhen(t, () => p.game.recording!.steps >= 100);
  assert.throws(() => p.tick(200), /broken pilot/);
  const text = sent().fight!;
  t.mock.restoreAll();
  let thought = 0;
  pilotsFailWhen(t, () => thought++ >= 100); // (playing it again records nothing to count the steps by)
  assert.equal((playedAgain(p, text).failed as Error).message, 'broken pilot');
});

/** A computer pilot presses thrust the other way than it would the `nth` time that one thinks, counted from here and from 0. */
function flipThrustAt(t: TestContext, nth: number): void {
  let thought = 0;
  const { update } = AIPilot.prototype;
  t.mock.method(AIPilot.prototype, 'update', function (this: AIPilot) {
    const keys = update.call(this);
    return thought++ === nth ? { ...keys, thrust: !keys.thrust } : keys;
  });
}

test('a computer pilot that now flies otherwise is told of, with the step', async (t) => {
  const p = await FIGHTS['a duel with a person against the computer'](),
    text = sent().fight!;
  flipThrustAt(t, 50);
  assert.equal(playedAgain(p, text).strayed, 50);
});

test('names of players stay out of the recording', async () => {
  const { game } = await openGame();
  game.newWorld([{ ship: game.config.ships[0], human: true, name: 'Typed Name' }, { ship: game.config.ships[1] }], 1);
  const { recording } = readFight(sent().fight!, game.config);
  assert.ok(recording.setup.seats.every((s) => s.name === undefined));
});

test("the name of a campaign's ace stays out too, as a player may have made it up", async () => {
  const { game } = await openGame();
  game.newWorld(
    [
      {
        ship: { ...game.config.ships[0], name: 'Typed Name' },
        human: true,
        reserves: [{ ...game.config.ships[1], name: 'Typed Name', crew: 3 }],
      },
      { ship: game.config.ships[1] },
    ],
    1,
  );
  const { setup } = readFight(sent().fight!, game.config).recording;
  assert.ok(!JSON.stringify(setup.seats).includes('Typed Name'));
});

test('a call that a computer pilot fails over is made again before it thinks', async () => {
  const { p } = await inPlanetFight();
  p.tick(200);
  p.game.campaign.retreat(); // (and no step after it)
  const { recording } = readFight(sent().fight!, p.game.config),
    again = playAgain(recording);
  assert.equal(recording.calls[0].step, recording.steps);
  assert.deepEqual([again.world.leaving, again.world.gates], [OURS, p.game.world!.gates]);
});

/** What comes out of a report of this recording. */
const reread = (game: Config, recording: Recording) =>
  readFight((writeFight(recording, game.ships) as { text: string }).text, game).recording;

test('what was called for, and who took over which ship, comes along with the step', async () => {
  const p = await FIGHTS['the demo behind the menu'](),
    { config, recording } = p.game,
    { steps } = recording!;
  recording!.handOver(1);
  recording!.calls.push({ step: 5, kind: 'wayOut' });
  p.tick(10);
  assert.ok(recording!.steps > steps, 'it goes on afterwards');
  const { calls, handed } = reread(config, recording!).taken();
  assert.deepEqual([calls, handed], [[{ step: 5, kind: 'wayOut' }], [[1, steps]]]);
});

test('numbers that JSON has no word for come along', async () => {
  const {
      game: { config, recording },
    } = await FIGHTS['the demo behind the menu'](),
    odd = [Infinity, -Infinity, -0, NaN];
  Object.assign(recording!.setup.options, { odd });
  assert.deepEqual((reread(config, recording!).setup.options as { odd?: number[] }).odd, odd);
});

test('a fight with keys for more ships than it has is none', async () => {
  const p = await openGame();
  p.game.startMatch({ seed: 1 });
  Object.assign(p.game.recording!, { taken: () => ({ keys: [[1], [1], [1]], calls: [], handed: [] }) });
  assert.throws(() => readFight(sent().fight!, p.game.config), /no fight/);
});

test('a fight whose worlds differ after some words is none', async () => {
  const { game } = await openGame();
  game.startMatch({ seed: 1 });
  const { text } = writeFight(game.recording!, game.config.ships, {
    step: 'after AGENT: obey',
    ours: 1,
    hosts: 2,
  } as never) as { text: string };
  assert.throws(() => readFight(text, game.config), /no fight/);
});

test("the recording is only letters that no filter of Sentry takes for a card's number or a password", async () => {
  await FIGHTS['a mission']();
  assert.match(sent().fight!, /^[a-p]+$/);
});

test('a fight by tweaked rules goes without, and the report says why', async () => {
  const { game } = await openGame({ tweaks: { 'config/game.json': { arena: { width: 3000 } } } });
  game.startMatch({ seed: 1 });
  assert.deepEqual(sent(), { recording: 'none: its rules are tweaked', fight: undefined });
});

test('a fight that no longer goes by its keys alone goes without', async () => {
  const p = await openGame();
  p.game.startMatch({ seed: 1 });
  p.game.world!.loads++;
  assert.equal(sent().recording, 'none: it went on from a world that the host sent');
});

test('an endless recording goes without, as Sentry would cut it', async () => {
  const p = await openGame();
  p.game.startMatch({ seed: 1 });
  for (let i = 0; i < 60_000; i++) p.game.recording!.add([i % 32, (i * 7) % 32]);
  assert.deepEqual(writeFight(p.game.recording!, p.game.config.ships), { without: 'it was too long' });
});

test("a recording that can't be written leaves the rest of the report as it is", async () => {
  const p = await openGame();
  p.game.startMatch({ seed: 1 });
  Object.assign(p.game.recording!, {
    taken() {
      throw new Error('no keys');
    },
  });
  const { tags, contexts } = options.beforeSend({});
  assert.deepEqual([tags.mode, contexts.game.recording], ['duel', 'none: Error: no keys']);
});

/** A ship of the guest's is a hair off where the host has it. */
function nudge(guest: FakeGame): void {
  guest.world!.ships[0].x += 1e-6;
}
/** A match in which the guest's world drifts from the host's after a while, and both notice. */
async function drifted() {
  const r = await room();
  r.ready();
  r.run(90);
  nudge(r.guest);
  r.runUntil(() => r.guest.online!.fight.hostTicks!.resyncs > 0, "the guest has the host's world");
  return r;
}

test("worlds of an online match that differ are an error of the guest's", async () => {
  await drifted();
  assert.deepEqual(
    errors.map(({ err, tags, fingerprint }) => [err.message, tags.where, fingerprint]),
    [["The world of an online match is no longer the same as the host's", 'online world', ['worlds-differ']]],
  );
});

test('worlds that differ time and again are reported once a match', async () => {
  const r = await drifted();
  nudge(r.guest);
  r.runUntil(() => r.guest.online!.fight.hostTicks!.resyncs > 1, "the guest has the host's world again");
  assert.equal(errors.length, 1);
});

test('worlds that differ again once a player of a melee is back from looking elsewhere are no second report', async () => {
  const r = await roomOf(3),
    { guest } = r,
    differ = (times: number) => {
      nudge(guest);
      r.runUntil(() => guest.online!.fight.hostTicks!.resyncs >= times, "the guest has the host's world");
    };
  r.host.setMode('melee');
  r.settle();
  ready(r);
  r.run(90);
  differ(1);
  const { match } = guest.online!;
  guest.hide();
  r.run(120);
  guest.hide(false);
  r.run(60);
  assert.notEqual(guest.online!.match, match, 'the host has sent the match again');
  differ(1);
  assert.equal(errors.length, 1);
});

test('worlds that differ in two fights of one gauntlet are one report', async () => {
  const r = await drifted(),
    { online } = r.guest;
  online!.fight.begin(); // as the run's next fight does
  online!.fight.hostTicks!.onDiffer!({ step: 60, ours: 1, hosts: 2 });
  assert.equal(errors.length, 1);
});

test('worlds that differed in the last fight say nothing of the next', async () => {
  const { guest } = await drifted();
  assert.ok(guest.online!.fight.differsIn(guest.recording));
  guest.newWorld([{ ship: guest.config.ships[0], human: true }, { ship: guest.config.ships[1] }], 1);
  assert.equal(guest.online!.fight.differsIn(guest.recording), undefined);
});

test('worlds that stay the same are not reported', async () => {
  const r = await room();
  r.ready();
  r.run(300);
  assert.equal(errors.length, 0);
});

/**
 * As the guest notices that the worlds differ, the fight of its report is played again. Filled in then: after how many steps
 * that was (`at`), and how it went (`again`).
 */
function replayOnDiffer(guest: FakeGame): { at: number; again?: PlayedAgain } {
  const seen: { at: number; again?: PlayedAgain } = { at: 0 };
  const { hostTicks } = guest.online!.fight,
    told = hostTicks!.onDiffer!;
  hostTicks!.onDiffer = (d) => {
    seen.at = d.step;
    const fight = writeFight(guest.recording!, guest.config.ships, d);
    assert.ok('text' in fight);
    seen.again = playedAgain({ game: guest } as never, fight.text);
    told(d);
  };
  return seen;
}

test('a guest knows after how many steps the worlds differed, and what the host had then', async () => {
  const r = await duelUnderway();
  const { guest } = r;
  r.all((g) => {
    g.online!.fight.hostTicks!.hashEvery = 60;
  });
  const seen = replayOnDiffer(guest);
  nudge(guest);
  r.runUntil(() => !!seen.again, 'they differ');
  assert.ok(seen.at > 0);
  const { ours, hosts } = guest.online!.fight.differsIn(guest.recording)!;
  assert.equal(seen.again!.hash, hosts, 'played again, the fight goes as it did for the host');
  assert.notEqual(seen.again!.hash, ours);
});

for (const [what, text] of [
  ['no letters', '123'],
  ['half a letter', 'abc'],
  ['letters that say nothing', 'abab'],
]) {
  test(`${what} are no fight`, async () => {
    const { game } = await openGame();
    assert.throws(() => readFight(text, game.config));
  });
}

/** As it is in the text of a fight: two letters from a to p for every byte. */
const inLetters = (said: string): string =>
  Buffer.from(said)
    .toString('hex')
    .replace(/./g, (digit) => String.fromCharCode(97 + parseInt(digit, 16)));

test('a fight that was recorded before its ship was renamed is played again in that ship', async () => {
  const p = await openGame();
  const [herald, bloom] = ['storm_herald', 'hex_bloom'].map((id) => shipById(p.game.config.ships, id));
  p.game.newWorld([{ ship: upgraded(herald, { thrust: 1.2 }) }, { ship: bloom }], 3);
  p.tick(100);
  const text = sent().fight!,
    before = text.replaceAll(inLetters('storm_herald'), inLetters('psion_arbiter'));
  assert.notEqual(before, text);
  assert.equal(playedAgain(p, before).world.ships[0].cfg.id, 'storm_herald');
});
