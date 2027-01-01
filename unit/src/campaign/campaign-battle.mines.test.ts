// Mines in the battles of a campaign (src/campaign/campaign-battle.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Campaign } from '../../../src/campaign/campaign.ts';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { hexInfo } from '../../../src/campaign/campaign-words.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { run } from '../sim/arena.ts';
import { worldOf } from './campaign-player.ts';
import { readJson } from '../../support/helpers.ts';
import { arkAt } from './ark.set-up.ts';

const loaded = loadConfig(readJson),
  { ships, game } = loaded,
  campaign = campaignRules(loaded);

const colony = campaign.places.find((p) => p.id === 'colony')!,
  ONE_COLONY = { ...campaign, terrain: [], places: [{ ...colony, count: 1 }] };

/** The ark at the only colony of the campaign with this seed, which these ships guard. */
function atColony(seed: number, guards: string[]) {
  const c = Campaign.start(ONE_COLONY, ships, seed),
    [p] = c.state.places;
  arkAt(c, p);
  p.guards = [guards];
  return { c, p };
}
/** The names of what the panel lists of it. */
const facts = ({ c, p }: ReturnType<typeof atColony>) =>
  hexInfo(c, p, (id) => ships.find((s) => s.id === id)).facts.map(([name]) => name);

test('none is laid where a ship starts, not even with the ships in the belt', () => {
  let inBelt = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const { c } = atColony(seed, ['iron_swarm', 'chrome_raider']);
    c.act(0);
    const w = worldOf(game, c.battle!);
    if (w.mines.length < 16) inBelt++;
    assert.ok(w.mines.length >= 6, `${seed}: ${w.mines.length}`);
    run(w, 1);
    assert.deepEqual(
      w.mines.filter((m) => m.fuse > 0),
      [],
      `${seed}`,
    );
  }
  assert.ok(inBelt > 5, `${inBelt}`);
});

test('colonies have mines in place of platforms', () => {
  const { c } = atColony(1, ['iron_swarm']);
  c.act(0);
  assert.deepEqual([c.battle!.mines?.count, c.battle!.platforms], [16, undefined]);
});

test('the panel says that a colony has a minefield while it is guarded', () => {
  const at = atColony(1, ['iron_swarm']);
  at.c.uncover(at.p);
  assert.ok(facts(at).includes('Minefield') && !facts(at).includes('Defenses'));
  at.p.guards = [[]];
  assert.ok(!facts(at).includes('Minefield'));
});
