// A tow job of the campaign in the real game.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Fight } from '../../src/sim/fight.ts';
import type { Wreck } from '../../src/sim/world/entities.ts';
import { fightAt, onNewMap } from '../support/campaign-game.ts';
import type { BareGame } from '../support/bare-game.ts';
import { atGate } from '../../unit/src/sim/tasks/wreck.set-up.ts';
import { TOW_JOB } from '../../unit/src/campaign/tug.set-up.ts';
import { OURS, type Side, THEIRS } from '../../src/sim/world/sides.ts';
import { questsOf } from '../../src/campaign/quest-state.ts';

/** The real game on the map of a campaign that has a tow job. */
async function withATowJob() {
  const { p, c } = await onNewMap(3);
  c.state.terrain = [];
  return { p, c, g: p.game };
}
/** Put the wreck that is fought over just outside the gate of a side, on its way in. */
function wreckAtGate(world: Fight, side: Side): void {
  const w = world as Fight & { wreck: Wreck };
  w.wreck = w.wrecks[0];
  atGate(w, side);
}
/** Put the wreck against the planet, where it burns up. */
function wreckIntoThePlanet(w: Fight): void {
  const body = w.centralBody;
  w.arena.place(w.wrecks[0], body.x + body.r, body.y);
}
/** Play on until the fight is decided, for six seconds at the most. */
function playToTheResult(p: BareGame): void {
  p.tickUntil(() => p.game.state !== 'playing', 360);
  assert.equal(p.game.state, 'over');
}

for (const [side, what, says] of [
  [OURS, 'the wreck that is brought home', /Towed away/],
  [THEIRS, 'a wreck that they tow away', /They got the wreck/],
] as const) {
  test(`in the game: ${what} is gone from the map`, async () => {
    const { p, c, g } = await withATowJob(),
      { at, world } = fightAt(p, c, 'tug');
    wreckAtGate(world, side);
    playToTheResult(p);
    assert.match(p.text('over'), says);
    assert.equal('towedOff' in g.campaign.news!, side === THEIRS);
    assert.ok(!c.state.places.includes(at));
  });
}

test('in the game: a ship that burns up is a tow job lost', async () => {
  const { p, c, g } = await withATowJob();
  c.state.factions = []; // (so that no trust brings blueprints of its own)
  c.state.quests = [TOW_JOB(c)];
  const n = c.state.fleet.length;
  g.campaign.onMap((one) => one.fightFor(questsOf(one)[0]));
  g.startsIn = 0;
  wreckIntoThePlanet(g.world!);
  playToTheResult(p);
  assert.match(p.text('over'), /It burned up/);
  assert.ok(c.state.fleet.length <= n && !c.state.fleet.some((s) => s.id === 'nova_ascendant'));
  assert.deepEqual(c.state.quests, []);
});
