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

const loaded = loadConfig(readJson),
  { ships, game } = loaded,
  campaign = campaignRules(loaded);

test('none is laid where a ship starts, not even with the ships in the belt', () => {
  const kind = campaign.places.find((p) => p.id === 'colony')!,
    rules = { ...campaign, terrain: [], places: [{ ...kind, count: 1 }] };
  let inBelt = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const c = Campaign.start(rules, ships, seed),
      [p] = c.state.places;
    c.state.ark = { row: p.row, col: p.col };
    p.guards = [['iron_swarm', 'chrome_raider']];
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

test('colonies have them in place of platforms, and the panel says so while they are guarded', () => {
  const c = Campaign.start(
      {
        ...structuredClone(campaign),
        terrain: [],
        places: campaign.places.filter((p) => p.id === 'colony').map((p) => ({ ...p, count: 1 })),
      },
      ships,
      1,
    ),
    [p] = c.state.places;
  c.state.ark = { row: p.row, col: p.col };
  p.guards = [['iron_swarm']];
  c.uncover(p);
  const facts = () => hexInfo(c, p, (id) => ships.find((s) => s.id === id)).facts.map(([name]) => name);
  assert.ok(facts().includes('Minefield') && !facts().includes('Defenses'));
  c.act(0);
  assert.deepEqual([c.battle!.mines?.count, c.battle!.platforms], [16, undefined]);
  p.guards = [[]];
  assert.ok(!facts().includes('Minefield'));
});
