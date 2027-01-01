// A battle to hold out in, in the real game: the clock, and the result.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { campaignRules } from '../../src/config/campaign-rules.ts';
import { loadConfig } from '../../src/config/config.ts';
import { damageShip } from '../../src/sim/damage.ts';
import { setOut } from '../support/campaign-game.ts';
import { byId } from '../../unit/src/sim/arena.ts';
import { openGame, type BareGame } from '../support/bare-game.ts';
import { readJson } from '../../unit/support/helpers.ts';
import { wellEquipped } from '../../unit/src/campaign/equipped.ts';

const loaded = loadConfig(readJson),
  campaign = campaignRules(loaded);
const A = byId('iron_swarm'),
  B = byId('chrome_raider');

// ---------------------------------------------------------------- on the screen

/** The ships that the result strikes out. */
const struckOut = (p: BareGame) =>
  [...p.html('id="over"').matchAll(/lost line-through[^>]*>([^<]+)/g)].map((m) => m[1]);

// (One test for the clock and the result, as the fight takes seconds.)
test('the clock counts down over the fight, and the result strikes out only the ships that were beaten', async () => {
  const p = await openGame();
  p.game.setMode('campaign');
  setOut(p.game, 2);
  const c = wellEquipped(p.game.campaign.run!),
    at = c.state.places.find((x) => x.kind === 'station')!;
  c.state.ark = { row: at.row, col: at.col };
  Object.assign(at, { visited: true, guards: [[A.id, B.id]] });
  p.game.campaign.onMap((x) => x.act(0));
  p.game.startsIn = 0;
  p.tick(1);
  assert.equal(p.text('hold-clock'), 'Hold out: 60 s');
  const { world } = p.game;
  /** Nobody is lost, whenever they come in. */
  const safely = (done: () => boolean) =>
    p.tickUntil(() => {
      for (const s of world!.ships) s.invuln = 999;
      return done();
    }, 6000);
  safely(() => world!.time > 30);
  p.game.render();
  assert.equal(p.text('hold-clock'), 'Hold out: 30 s');
  const first = world!.ships.findIndex((s) => s.side === 1);
  world!.ships[first].invuln = 0;
  damageShip(world!, world!.ships[first], 999);
  safely(() => p.shows('over'));
  p.assertSays('over', 'You held out');
  assert.deepEqual(struckOut(p), [A.name]);
});

/** The real game in the battle of Shower season, with this many ships of the Dominion. */
async function shower(theirs: number) {
  const p = await openGame();
  p.game.setMode('campaign');
  setOut(p.game, 2);
  const { state } = wellEquipped(p.game.campaign.run!),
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
  const world = p.game.world!;
  const safely = (done: () => boolean) =>
    p.tickUntil(() => {
      for (const s of world.ships) s.invuln = 999;
      return done();
    }, 6000);
  return { p, world, safely };
}

test('where nobody of theirs is there at the start, only the ships still to come after the first have a dot', async () => {
  for (const theirs of [1, 2]) {
    const { p, world, safely } = await shower(theirs),
      dots = () => (p.all('data-left')[0]?.match(/size-2/g) ?? []).length;
    safely(() => world.ships.some((s) => s.side === 1 && s.alive));
    p.game.render();
    assert.equal(dots(), theirs - 1);
  }
});

test('a ship that never came is not struck out', async () => {
  const { p, world } = await shower(1);
  for (const s of world.ships)
    if (s.side === 0) {
      s.invuln = 0;
      damageShip(world, s, 999);
    }
  p.tickUntil(() => p.shows('over'), 600);
  assert.equal(p.html('id="over"').match(/lost line-through/g)?.length, 3);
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
  assert.ok(world.held);
  p.press('KeyR');
  assert.ok(p.game.rewatch.replay);
  assert.equal(p.shows('hold-clock'), false);
});
