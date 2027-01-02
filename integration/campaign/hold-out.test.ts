// A fight to hold out in, in the real game: the clock, and the result.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { campaignRules } from '../../src/config/campaign-rules.ts';
import { loadConfig } from '../../src/config/config.ts';
import { dotsOfShipsLeft, onNewMap, ourSeats, tickUnhurt } from '../support/campaign-game.ts';
import { byId } from '../../unit/src/sim/arena.ts';
import { arkAt } from '../../unit/src/campaign/ark.set-up.ts';
import type { BareGame } from '../support/bare-game.ts';
import { readJson } from '../../unit/support/helpers.ts';
import { wellEquipped } from '../../unit/src/campaign/equipped.ts';
import { atIt } from '../../unit/src/campaign/ward.set-up.ts';
import { placeOf } from '../../unit/src/campaign/state.set-up.ts';
import { THEIRS } from '../../src/sim/world/sides.ts';

const loaded = loadConfig(readJson),
  campaign = campaignRules(loaded);
const A = byId('iron_swarm'),
  B = byId('chrome_raider');

// ---------------------------------------------------------------- on the screen

/** The ships that the result strikes out. */
const struckOut = (p: BareGame) =>
  [...p.html('id="over"').matchAll(/lost line-through[^>]*>([^<]+)/g)].map((m) => m[1]);

/** The real game, as the station has just begun to hold out against two ships. */
async function holdingTheStation() {
  const { p, c } = await onNewMap(2),
    at = placeOf(wellEquipped(c), 'station');
  arkAt(c, at);
  Object.assign(at, { visited: true, guards: [[A.id, B.id]] });
  p.game.campaign.onMap((x) => x.act(0));
  p.game.startsIn = 0;
  p.tick(1);
  return { p, world: p.game.world! };
}

// (One test for the clock and the result, as the fight takes seconds.)
test('the clock counts down over the fight, and the result strikes out only the ships that were beaten', async () => {
  const { p, world } = await holdingTheStation();
  assert.equal(p.text('hold-clock'), 'Hold out: 60 s');
  /** Nobody is lost, whenever they come in. */
  const safely = (done: () => boolean) => tickUnhurt(p, done, 6000);
  safely(() => world.time > 30);
  p.game.render();
  assert.equal(p.text('hold-clock'), 'Hold out: 30 s');
  p.strike(world.ships.findIndex((s) => s.side === THEIRS));
  safely(() => p.shows('over'));
  p.assertSays('over', 'You held out');
  assert.deepEqual(struckOut(p), [A.name]);
});

/** The real game in the fight of Shower season, with this many ships of the Dominion. */
async function shower(theirs: number) {
  const { p, c } = await onNewMap(2),
    { state } = wellEquipped(c),
    card = campaign.quests.list.find((q) => q.id === 'shower-season')!;
  state.quests = [
    {
      id: card.id,
      step: card.steps.findIndex((s) => s.fight),
      at: { ...state.ark },
      until: 99,
      guards: Array(theirs).fill(A.id),
    },
  ];
  p.game.campaign.onMap((c) => c.fightFor(c.state.quests![0]));
  p.game.startsIn = 0;
  /** Nobody is lost, whenever they come in. */
  const safely = (done: () => boolean) => tickUnhurt(p, done, 6000);
  return { p, world: p.game.world!, safely };
}

for (const theirs of [1, 2]) {
  test(`where nobody of theirs is there at the start, ${theirs - 1} of their ${theirs} have a dot once the first is`, async () => {
    const { p, world, safely } = await shower(theirs);
    safely(() => world.ships.some((s) => s.side === THEIRS && s.alive));
    p.game.render();
    assert.equal(dotsOfShipsLeft(p), theirs - 1);
  });
}

/** How many ships the result strikes out, whatever is written for them. */
const timesStruck = (p: BareGame) => p.html('id="over"').match(/lost line-through/g)?.length;

test('a ship that never came is not struck out', async () => {
  const { p } = await shower(1);
  p.strike(...ourSeats(p));
  p.tickUntil(() => p.shows('over'), 600);
  assert.equal(timesStruck(p), 3);
});

/** The result of Cold start, whose ship to protect is still there, though the only ship of ours was lost. */
async function shipsLostBeforeTheWard() {
  const { p, c } = await onNewMap(2);
  c.state.fleet.length = 1;
  c.state.quests = atIt(c.rules).state.quests!.map((q) => ({ ...q, at: { ...c.state.ark } }));
  p.game.campaign.onMap((x) => x.fightFor(x.state.quests![0]));
  p.game.startsIn = 0;
  p.tick(1);
  p.strike(0);
  p.tickUntil(() => p.shows('over'), 600);
  return { p, world: p.game.world! };
}

test('a fight lost before the ship to protect was stays so when rocks destroy it behind the result', async () => {
  const { p, world } = await shipsLostBeforeTheWard(),
    before = p.text('over');
  assert.equal(p.title('over'), 'Fight lost');
  world.wards = [];
  p.game.render();
  assert.equal(p.text('over'), before);
});

// (One test, as getting to the replay takes seconds.)
test('the clock is there in the fight alone, not over a pause or a replay', async () => {
  const { p, world, safely } = await shower(1);
  p.tick(1);
  assert.ok(p.shows('hold-clock'));
  p.press('Escape');
  assert.equal(p.shows('hold-clock'), false);
  p.press('Escape');
  assert.ok(p.shows('hold-clock'));
  safely(() => p.shows('over'));
  assert.ok(world.decided);
  p.press('KeyR');
  assert.ok(p.game.rewatch.replay);
  assert.equal(p.shows('hold-clock'), false);
});
