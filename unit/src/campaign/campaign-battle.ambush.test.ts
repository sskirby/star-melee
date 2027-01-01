// Which battles of the campaign have an ambush, or more power-ups (src/campaign/campaign-battle.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Campaign } from '../../../src/campaign/campaign.ts';
import { campaignRules, type CampaignRules } from '../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { Fight } from '../../../src/sim/fight.ts';
import { powerUpWait } from '../../../src/sim/hazards/power-up.ts';
import { byId, calm } from '../sim/arena.ts';
import { readJson } from '../../support/helpers.ts';
import { battleTheme } from '../../../src/fight-setup/battle-setting.ts';
import { arkAt } from './ark.set-up.ts';

const loaded = loadConfig(readJson),
  { ships } = loaded,
  campaign = campaignRules(loaded),
  spec = campaign.ambushes;
const A = byId('iron_swarm'),
  B = byId('chrome_raider');

// ---------------------------------------------------------------- in the campaign

/** A campaign whose only place is one of this kind, with the ark there, and this terrain under it. */
function there(id: string, terrain?: string, change: (rules: CampaignRules) => void = () => {}): Campaign {
  const kind = campaign.places.find((p) => p.id === id)!,
    rules: CampaignRules = {
      ...structuredClone(campaign),
      places: [{ ...structuredClone(kind), count: 1 }],
      terrain: [],
    };
  change(rules);
  const c = Campaign.start(rules, ships, 1),
    [p] = c.state.places;
  arkAt(c, p);
  if (terrain) {
    rules.terrain.push(...campaign.terrain.filter((t) => t.id === terrain));
    c.state.terrain = [{ kind: terrain, hexes: [{ row: p.row, col: p.col }] }];
  }
  p.guards = c.kindOf(p).options.map((o) => (o.guards ? [A.id, B.id] : []));
  return c;
}
const fight = (c: Campaign) => {
  c.act(c.kindOf(c.state.places[0]).options.findIndex((o) => o.guards));
  return c.battle!;
};

for (const [id, terrain, waits] of [
  ['derelict', undefined, true],
  ['mine', undefined, false],
  ['mine', 'nebula', true],
  ['colony', 'nebula', false],
  ['mine', 'belt', false],
  ['station', 'nebula', false],
  ['barracks', 'nebula', false],
  ['convoy', 'nebula', false],
] as const) {
  const where = terrain ? ` in a ${terrain}` : '';
  test(`those who guard a ${id}${where} ${waits ? 'lie in wait' : "don't lie in wait"}`, () => {
    const b = fight(there(id, terrain));
    assert.equal(!!b.ambush, waits);
    if (waits)
      assert.deepEqual(
        b.seats.map((s) => s.arrives),
        b.seats.map((s) => (s.side ? spec.after : undefined)),
      );
    assert.ok(!('ambush' in (b.setting ?? {})));
  });
}

test('a place can do without the ambush of its nebula', () => {
  const c = there('mine', 'nebula', (rules) => {
    rules.places[0].options.find((o) => o.guards)!.guards!.ambush = false;
  });
  assert.equal(fight(c).ambush, undefined);
});

test('a duel in a nebula has no ambush', () => {
  const post = there('listening-post', 'nebula');
  post.state.places[0].guards = [[A.id]];
  assert.equal(fight(post).ambush, undefined, 'a duel is as it is');
});

test('the last battle has no ambush, also in a nebula', () => {
  const c = there('mine', 'nebula');
  arkAt(c, c.state.flagship);
  c.state.terrain![0].hexes.push({ ...c.state.flagship });
  assert.ok(c.attackFlagship());
  assert.deepEqual([c.battle!.ambush, c.battle!.seats.some((s) => s.arrives)], [undefined, false]);
});

/** How long it takes for a power-up to come, in a battle whose setting asks for this many times as many. */
const powerUpWaitWith = (powerUps?: number) =>
  powerUpWait(new Fight(calm, [A, B], { seed: 5, theme: battleTheme(calm, 'normal', 5, { powerUps, asteroids: 2 }) }));

test('a battle at a shipyard is set to have twice the power-ups, and one elsewhere is not', () => {
  const yard = fight(there('shipyard')),
    mine = fight(there('mine'));
  assert.equal(yard.setting?.powerUps, 2);
  assert.equal(mine.setting?.powerUps, undefined);
});

test('power-ups come as many times as often as the setting of a battle says', () => {
  assert.equal(powerUpWaitWith(2), powerUpWaitWith() / 2);
  assert.equal(battleTheme(calm, 'normal', 5, { powerUps: 3 })?.powerUps, 3);
});
