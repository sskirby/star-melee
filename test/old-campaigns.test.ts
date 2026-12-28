// Campaigns that were saved by the releases before this one still load, with all that is in them, and go on. Those in test/golden/campaigns/
// are real: a computer played each on the release that its name tells.
//
// They are what players have in their browsers, so never change one to make a test pass: have `parseCampaign` (src/campaign.ts) read it.
// When a campaign saves something new, commit your change and add what it saves: RECORD_CAMPAIGN=1 node --test test/old-campaigns.test.ts
// If that says that something is still missing, have `playSome` do what brings it about.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { Campaign, howItWent, parseCampaign, type CampaignBattle, type CampaignState } from '../src/campaign.ts';
import { loadConfig } from '../src/config.ts';
import { playTurn, worldOf } from './campaign-player.ts';
import { readJson } from './helpers.ts';

const FOLDER = new URL('golden/campaigns/', import.meta.url);
const { game, ships, campaign: rules, gauntlet: { upgrades } } = await loadConfig(readJson);

/** What `parseCampaign` changes on purpose in a campaign of an older release. Everything else has to stay. */
const BROUGHT_UP_TO_DATE: (keyof CampaignState)[] = ['grows', 'sized', 'given'];

/** What is worth having an example of: everything that is saved, and each kind of battle. */
const traits = (s: CampaignState): string[] => [
  ...Object.entries(s).filter(([, value]) => value && (!Array.isArray(value) || value.length)).map(([key]) => key),
  ...(s.battle ? [`battle: ${typeof s.battle === 'string' ? s.battle : Object.keys(s.battle)[0]}`] : []),
];
/** Those of these campaigns that have something which none before them has. */
function withSomethingNew(all: readonly CampaignState[], known = new Set<string>()): CampaignState[] {
  return all.filter((s) => {
    const fresh = traits(s).filter((t) => !known.has(t));
    fresh.forEach((t) => known.add(t));
    return fresh.length > 0;
  });
}

/** Has a computer play three campaigns, and returns how they stood at every turn and battle. It wins all battles, some with the loss of a ship. */
function playSome(): CampaignState[] {
  const all: CampaignState[] = [], [first] = rules.starts, other = rules.starts.at(-1)!, lost = { ace: { name: 'Ann' }, blueprints: [ships[0].id], refits: [] };
  for (const [seed, start, pilots, bold] of [[1, first, undefined, 5], [2, other, 2, 5], [3, first, undefined, Infinity]] as const) {
    const c = Campaign.start(rules, ships, seed, upgrades, start, lost), keep = () => { all.push(structuredClone(c.state)); };
    if (pilots) c.state.pilots = pilots;
    if (bold === Infinity) c.state.alarm = rules.alarm.max - 10; // so the flagship soon comes for it
    for (let turn = 0; turn < 30 && c.state.over === null; turn++) {
      keep();
      playTurn(c, (battle) => {
        keep();
        const [[ours, theirs], ...rest] = brokenOff(battle);
        return [[ours.map((crew, i) => (i === 0 && ours.length > 1 && c.state.battles % 3 === 0 ? 0 : crew)), theirs.map(() => 0)], ...rest];
      }, bold);
    }
  }
  return all;
}
/** A battle that is broken off as soon as it begins, which takes no time. */
const brokenOff = (battle: CampaignBattle) => howItWent(worldOf(game, battle));

if (process.env.RECORD_CAMPAIGN) {
  const [date, hash] = execFileSync('git', ['show', '-s', '--date=format:%Y-%m-%d-%H%M', '--format=%cd %h'], { encoding: 'utf8' }).trim().split(' ');
  await writeFile(new URL(`${date}-${hash}.json`, FOLDER), `[\n${withSomethingNew(playSome()).map((s) => JSON.stringify(s)).join(',\n')}\n]\n`);
}
const saves = new Map<string, CampaignState[]>();
for (const file of (await readdir(FOLDER)).sort()) saves.set(file.replace('.json', ''), JSON.parse(await readFile(new URL(file, FOLDER), 'utf8')) as CampaignState[]);

/** Loads a campaign as the game does when the page opens. */
function load(state: CampaignState): Campaign {
  const c = parseCampaign(JSON.stringify(state), rules, ships, upgrades);
  assert.ok(c, 'it is refused, so a player would lose this campaign');
  return c;
}

for (const [release, states] of saves) {
  for (const [nth, saved] of states.entries()) {
    const name = `campaign ${nth + 1} of release ${release} (turn ${saved.turn}${saved.battle ? ', in a battle' : ''})`;

    test(`${name} loads with everything that was saved`, () => {
      const now = JSON.parse(JSON.stringify(load(saved).state)) as CampaignState;
      if (!saved.sized) for (const [i, ship] of now.fleet.entries()) ship.crew = Math.min(ship.crew, saved.fleet[i].crew); // (larger ships have got larger crews)
      const lost = (Object.keys(saved) as (keyof CampaignState)[]).filter((key) => !BROUGHT_UP_TO_DATE.includes(key) && !holds(now[key], saved[key]));
      assert.deepEqual(lost, []);
    });

    test(`${name} can be played on`, () => {
      const c = load(saved);
      if (c.battle) c.settle(...brokenOff(c.battle));
      if (c.state.over === null) playTurn(c, brokenOff);
      assert.ok(c.state.over !== null || c.state.turn === saved.turn + 1);
    });

    if (saved.battle) test(`${name} is still in it`, () => assert.ok(load(saved).battle));

    test(`${name} is the same when this release saves it and loads it again`, () => {
      const c = load(saved);
      assert.deepEqual(load(c.state).state, c.state);
    });
  }
}

test('there is a kept campaign with everything that this release saves', () => {
  const missing = withSomethingNew(playSome(), new Set([...saves.values()].flat().flatMap(traits)));
  assert.deepEqual(missing.map(traits), [], 'A campaign saves something new. How to add one that has it is at the top of this file.');
});

/** Is all of `saved` still in `now`? There may be more. */
function holds(now: unknown, saved: unknown): boolean {
  if (typeof saved !== 'object' || saved === null) return now === saved;
  if (Array.isArray(saved) && saved.some((v) => typeof v === 'string')) return Array.isArray(now) && saved.every((v) => now.includes(v)); // (ids)
  return typeof now === 'object' && now !== null && Object.entries(saved).every(([key, value]) => holds((now as Record<string, unknown>)[key], value));
}
