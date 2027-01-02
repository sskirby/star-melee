// What the campaign makes of a convoy (src/campaign/campaign-fight.ts): what it brings, and what becomes of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Campaign } from '../../../src/campaign/campaign.ts';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { fightHeadline } from '../../../src/campaign/fight-words.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { byId } from '../sim/arena.ts';
import { flyFight } from './campaign-player.ts';
import { readJson } from '../../support/helpers.ts';
import { endFight, noneLeft, convoyOver, convoyLeft, WON, LOST, DRAWN } from './fight-result.set-up.ts';
import { reload } from './state.set-up.ts';
import { there, beside, stoppedConvoy, modded } from './convoy.set-up.ts';
import { told } from './words.set-up.ts';
import { THEIRS } from '../../../src/sim/world/sides.ts';

const loaded = loadConfig(readJson),
  { game } = loaded,
  campaign = campaignRules(loaded);
const A = byId('iron_swarm'),
  C = byId('talon_interceptor'),
  spec = campaign.convoys,
  kind = campaign.places.find((p) => p.id === 'convoy')!;
const { transports } = kind.options[0].guards!.mission!.tasks!.convoy as { transports: number },
  all = kind.options[0].givesForAll,
  { crew } = kind.options[0].gives as { crew: number };
const aces = (c: Campaign) => c.state.fleet.filter((s) => s.name).length;
for (let stopped = 1; stopped <= transports; stopped++) {
  const every = stopped === transports,
    what = `with ${stopped} of ${transports} transports stopped`;

  test(`${what}, their crew comes aboard, and the convoy is gone`, () => {
    const { c, had, fought } = stoppedConvoy(stopped);
    assert.deepEqual(fought, { side: THEIRS, count: transports, spec });
    assert.equal(c.state.crew - had, stopped * crew);
    assert.equal(c.state.places.length, 0);
  });

  test(`${what}, the fleet ${every ? 'gets an ace' : 'gets no ace'}`, () => {
    assert.equal(aces(stoppedConvoy(stopped).c), every ? all!.aces : 0);
  });

  test(`${what}, the player reads how many were stopped and the crew they brought`, () => {
    const says = told(stoppedConvoy(stopped).came);
    assert.ok(
      says.startsWith(
        every
          ? 'You stopped every transport. You got 36 crew'
          : `You stopped ${stopped} of ${transports} transports. You got ${stopped * crew} crew`,
      ),
      says,
    );
  });

  test(`${what}, only the ship that was beaten gives a scan`, () => {
    assert.deepEqual(
      stoppedConvoy(stopped).came.scanned?.map((s) => s.id),
      [C.id],
    );
  });

  test(`${what}, both ships that flew count a win`, () => {
    const { c } = stoppedConvoy(stopped);
    assert.ok(c.state.fleet.slice(0, 2).every((s) => s.wins === 1));
  });

  test(`${what}, the result is a stopped convoy`, () => {
    assert.equal(
      fightHeadline(stoppedConvoy(stopped).c, { ...WON, task: convoyOver(stopped) }).title,
      'Convoy stopped',
    );
  });

  test(`${what}, the campaign can be saved`, () => {
    assert.ok(reload(stoppedConvoy(stopped).c));
  });
}

test('beating the escort is no win if every transport got away', () => {
  const c = there();
  c.act(0);
  endFight(c, { theirs: [0, 0], flew: 2, task: convoyOver(0) });
  assert.ok(c.state.fleet.every((s) => !s.wins));
});

/** The ark's ships have fought a convoy, lost none, and stopped no transport. `had` and `ark`: as before. */
function gotAway() {
  const c = there(),
    had = c.state.crew,
    { ark } = c.state;
  c.act(0);
  const came = endFight(c, { theirs: [A.crew, 0], flew: 2, task: convoyOver(0) });
  return { c, had, ark, came };
}

test('a convoy that got away is gone, with nothing won but scans', () => {
  const { c, had, ark, came } = gotAway();
  assert.deepEqual([c.state.crew, c.state.places.length, c.state.fleet.some((s) => s.wins || s.name)], [had, 0, false]);
  assert.match(told(came), /^Every transport got away\./);
  assert.deepEqual(c.state.ark, ark);
  assert.equal(fightHeadline(c, { ...LOST, task: convoyOver(0) }).title, 'The convoy got away');
});

test('after a convoy, a result with nobody left says that the ark falls back', () => {
  const { c } = gotAway();
  c.state.fleet = [{ id: 'mire_leech', crew: 1 }];
  assert.deepEqual(fightHeadline(c, { ...DRAWN, task: convoyLeft(0) }), {
    title: 'Nobody is left',
    sub: 'The ark falls back.',
  });
});

for (const [stopped, left] of [
  [2, A.crew],
  [transports, A.crew],
  [1, 0],
]) {
  const escort = left ? 'an escort left' : 'no escort left';
  test(`with every ship of the ark's lost, ${stopped} stopped transports are still won, with ${escort}`, () => {
    const c = there(),
      had = c.state.crew,
      from = (c.state.from = beside(c, c.state.ark));
    c.act(0);
    const came = endFight(c, { ours: noneLeft(c), theirs: [left, 0], flew: 3, task: convoyLeft(stopped) });
    assert.deepEqual([c.state.crew - had, c.state.places.length, c.state.fleet.length], [stopped * crew, 0, 0]);
    assert.deepEqual([c.state.ark.row, c.state.ark.col], [from.row, from.col], 'the ark falls back');
    assert.match(told(came), /^You stopped .* You lost the /);
    assert.ok(reload(c));
  });
}

test('ships that stop a transport and leave before the convoy is through count no win', () => {
  const c = there();
  c.act(0);
  endFight(c, { theirs: [A.crew, C.crew], flew: 2, task: convoyLeft(1) });
  assert.deepEqual(
    c.state.fleet.map((s) => s.wins),
    c.state.fleet.map(() => undefined),
  );
});

for (const [left, what] of [
  [[A.crew, 0], 'flies on with the escort that is left'],
  [[0, 0], 'is gone for good once its escort is beaten'],
] as const) {
  test(`a convoy of which none was stopped ${what}`, () => {
    const c = there();
    c.act(0);
    endFight(c, { ours: noneLeft(c), theirs: left, flew: 3, task: convoyLeft(0) });
    assert.deepEqual(
      c.state.places.map((p) => p.guards),
      left[0] ? [[[A.id]]] : [],
    );
  });
}

/** Win that fight, with this many transports stopped. */
const winFight = (c: Campaign, stopped: number) => {
  c.act(0);
  return endFight(c, { theirs: [0], flew: 2, task: convoyOver(stopped) });
};

test("a mod's gifts for each transport and for all of them come as one", () => {
  const c = modded({ crew: 1, blueprints: 1 }, { crew: 5, blueprints: 1 }),
    had = c.state.crew,
    came = winFight(c, 2);
  assert.equal(c.state.crew - had, 7);
  assert.equal(new Set(came.blueprints).size, came.blueprints.length, 'none twice');
});

for (const stopped of [0, 1]) {
  test(`a convoy to hold, with ${stopped} transports stopped, is ${stopped ? 'yours' : 'not yours'}`, () => {
    const c = modded({ crew: 1 }, {}, { holds: true }),
      [p] = c.state.places;
    winFight(c, stopped);
    assert.equal(!!p.ours, stopped > 0);
  });
}

/** How many transports computer crews stop with one ship, in the campaign with this seed. */
function stoppedByComputers(seed: number): number {
  const c = there([A.id]);
  c.state.seed = seed;
  c.act(0);
  const { task } = flyFight(game, c.fight!);
  assert.ok(task.kind === 'convoy');
  return task.stopped;
}

test('computer crews stop some of the transports of a convoy', () => {
  const stopped = [1, 2, 3, 4].reduce((sum, seed) => sum + stoppedByComputers(seed), 0);
  assert.ok(stopped >= 4, `${stopped} of 12`);
});
