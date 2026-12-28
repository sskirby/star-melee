// Campaigns that were saved by the releases before this one still load, and go on. Those in test/golden/campaigns/ are real: each was played by a
// computer for some turns on the release that its name tells, and saved twice, on the map and at the start of a battle.
//
// They are what players have in their browsers, so never change one to make a test pass: have `parseCampaign` (src/campaign.ts) read it.
// When a campaign saves something new, add one of this release: RECORD_CAMPAIGN=1 node --test test/old-campaigns.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { Campaign, howItWent, parseCampaign, type CampaignBattle, type CampaignState } from '../src/campaign.ts';
import { loadConfig } from '../src/config.ts';
import { flyBattle, playTurn, worldOf } from './campaign-player.ts';
import { readJson } from './helpers.ts';

interface Saved { map: CampaignState; battle: CampaignState }

const FOLDER = new URL('golden/campaigns/', import.meta.url);
const { game, ships, campaign: rules, gauntlet: { upgrades } } = await loadConfig(readJson);

if (process.env.RECORD_CAMPAIGN) await record();
const saves = new Map<string, Saved>();
for (const file of (await readdir(FOLDER)).sort()) saves.set(file.replace('.json', ''), JSON.parse(await readFile(new URL(file, FOLDER), 'utf8')) as Saved);

/** Loads a campaign as the game does when the page opens. */
function load(state: CampaignState): Campaign {
  const c = parseCampaign(JSON.stringify(state), rules, ships, upgrades);
  assert.ok(c, 'it is refused, so a player would lose this campaign');
  return c;
}
/** A battle that is broken off as soon as it begins: that takes no time, and all fly home. */
const brokenOff = (battle: CampaignBattle) => howItWent(worldOf(game, battle));

for (const [release, { map, battle }] of saves) {
  test(`a campaign saved by release ${release} loads with the same turn, ships and metal`, () => {
    const { state } = load(map);
    assert.deepEqual([state.turn, state.fleet.map((s) => s.id), state.metal], [map.turn, map.fleet.map((s) => s.id), map.metal]);
  });

  test(`a campaign saved by release ${release} can be played on`, () => {
    const c = load(map);
    playTurn(c, brokenOff);
    assert.equal(c.state.turn, map.turn + 1);
  });

  test(`a battle under way in release ${release} is still on, and can be fought`, () => {
    const c = load(battle);
    assert.ok(c.battle, 'the battle is gone');
    c.settle(...brokenOff(c.battle));
    assert.equal(c.battle, null);
  });

  test(`a campaign of release ${release} is the same when this release saves it and loads it again`, () => {
    const c = load(battle), again = load(c.state);
    assert.deepEqual([again.state, again.battle], [c.state, c.battle]);
  });
}

test('there is a saved campaign with everything that a new one saves', () => {
  const kept = new Set([...saves.values()].flatMap(({ map, battle }) => [...Object.keys(map), ...Object.keys(battle)]));
  const missing = Object.keys(Campaign.start(rules, ships, 1, upgrades).state).filter((key) => !kept.has(key));
  assert.deepEqual(missing, [], 'A campaign saves something new. Add one that has it: RECORD_CAMPAIGN=1 node --test test/old-campaigns.test.ts');
});

/** Has a computer play a campaign on this release, and adds it to the others. */
async function record(): Promise<void> {
  const c = Campaign.start(rules, ships, 1, upgrades), text = () => JSON.stringify(c.state);
  let map = text(), battle: string | undefined;
  for (let turn = 0; turn < 14 && c.state.over === null; turn++) {
    map = text();
    playTurn(c, (b) => { battle = text(); return flyBattle(game, b); });
  }
  assert.ok(battle, 'it came to no battle');
  await writeFile(new URL(`${new Date().toISOString().slice(0, 16).replace('T', '-').replace(':', '')}.json`, FOLDER), `{"map":${map},\n"battle":${battle}}\n`);
}
