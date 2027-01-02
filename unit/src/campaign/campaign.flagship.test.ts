// The flagship of a campaign (src/campaign/campaign.ts): what weakens it, its escorts, and what beating it or failing to does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Campaign } from '../../../src/campaign/campaign.ts';
import { sameHex } from '../../../src/maths/hex.ts';
import type { CampaignGuards } from '../../../src/config/campaign-types.ts';
import { arkAt } from './ark.set-up.ts';
import { endFight, noneLeft } from './fight-result.set-up.ts';
import { attacksFlagship, guards, place, rules, shipped, ships, there } from './campaign.set-up.ts';
import { builtOf, canBuild } from '../../../src/campaign/fleet.ts';

test('each place that weakens the flagship does so while it is held', () => {
  const c = there({ places: [place({ options: [{ name: 'Free', holds: true }], weakens: { crew: 0.5 } })] }),
    wedge = builtOf(c, shipped.flagship.ship);
  const strong = c.flagship;
  assert.equal(strong.crew, Math.round(wedge.crew * shipped.flagship.multiply.crew!));
  c.act(0);
  assert.equal(c.flagship.crew, Math.round(strong.crew / 2));
});

test('the flagship beaten wins the campaign, even if an escort outlives the whole fleet', () => {
  const c = there();
  c.state.escorts = ['iron_swarm'];
  attacksFlagship(c);
  endFight(c, { ours: noneLeft(c), theirs: [0, 5] });
  assert.equal(c.state.over, 'won');
});

test('the flagship has any number of escorts between the least and the most', () => {
  const escorts: CampaignGuards = { ...guards, ships: [1, 3] },
    r = rules({ flagship: { ...shipped.flagship, escorts } });
  const numbers = Array.from({ length: 60 }, (_, seed) => Campaign.start(r, ships, seed).state.escorts.length);
  assert.deepEqual([...new Set(numbers)].sort(), [1, 2, 3]);
});

/** An early attack on the flagship that was lost, after one of its escorts was beaten. */
function attackFailed() {
  const c = attacksFlagship(Campaign.start(rules(), ships, 1));
  endFight(c, { ours: [0, 0], theirs: [50, 0, 3] });
  return c;
}
/** A second attack, with a new ship, that beats all that is left. */
function flagshipBeaten() {
  const c = attackFailed();
  c.state.fleet = [{ id: 'iron_swarm', crew: 8 }];
  arkAt(c, c.state.flagship);
  c.endTurn();
  assert.ok(c.attackFlagship());
  endFight(c, { ours: [1], theirs: [0, 0] });
  return c;
}

test('an early attack that fails is not the end, and its escorts stay beaten', () => {
  const c = attackFailed();
  assert.deepEqual([c.state.over, c.state.escorts.length, sameHex(c.state.ark, c.state.flagship)], [null, 1, false]);
});

test('beating the flagship and all its escorts wins', () => {
  const c = flagshipBeaten();
  assert.equal(c.state.over, 'won');
});

test('nothing can be done in a campaign that is won', () => {
  const c = flagshipBeaten();
  assert.deepEqual([c.endTurn(), c.canAttackFlagship, canBuild(c, 'iron_swarm')], [false, false, false]);
});
