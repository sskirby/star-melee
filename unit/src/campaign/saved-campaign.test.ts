// Campaigns that were saved by the releases before this one still load, with all that is in them, and go on. Those in unit/golden/campaigns/
// are real: a computer played each on the release that its name tells.
//
// They are what players have in their browsers, so never change one to make a test pass: have `parseCampaign` (src/campaign/parse-campaign.ts) read it.
// When a campaign saves something new, keep some that have it: have `playSome` do what brings it about, commit (the file is named after the last
// commit), and run RECORD_CAMPAIGN=1 node --test unit/src/campaign/saved-campaign.test.ts
// An optional field also needs an example in `EVERYTHING` below: without one this doesn't type-check.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { Campaign, type CampaignState, type Place } from '../../../src/campaign/campaign.ts';
import { parseCampaign } from '../../../src/campaign/parse-campaign.ts';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { type CampaignFight } from '../../../src/campaign/campaign-fight.ts';
import { type FightResult, fightResultOf } from '../../../src/campaign/fight-result.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { playTurn, worldOf } from './campaign-player.ts';
import { readJson } from '../../support/helpers.ts';
import { endFight, noneLeft } from './fight-result.set-up.ts';
import { withShipIdsOfNow } from '../../../src/config/old-ship-ids.ts';
import { fromParts } from '../../../src/config/old-ark-parts.ts';
import { boardWaitingAces, honourAll } from '../../../src/campaign/aces.ts';
import { jumpTo } from '../../../src/campaign/ark-moves.ts';
import { allShips, builtAs } from '../../../src/campaign/fleet.ts';
import type { QuestState } from '../../../src/campaign/quest-state.ts';

const FOLDER = new URL('../../golden/campaigns/', import.meta.url);
const loaded = loadConfig(readJson),
  {
    game,
    ships,
    gauntlet: { upgrades },
  } = loaded,
  rules = campaignRules(loaded);

/** What is worth having an example of: everything that is saved, and each kind of fight. */
const traits = (s: CampaignState): string[] => [
  ...Object.entries(s)
    .filter(([, value]) => value && (!Array.isArray(value) || value.length))
    .map(([key]) => key),
  ...(s.fight ? [`fight: ${typeof s.fight === 'string' ? s.fight : Object.keys(s.fight)[0]}`] : []),
];
/** Those of these campaigns that have something which none before them has. */
function withSomethingNew(all: readonly CampaignState[], known = new Set<string>()): CampaignState[] {
  return all.filter((s) => {
    const fresh = traits(s).filter((t) => !known.has(t));
    fresh.forEach((t) => known.add(t));
    return fresh.length > 0;
  });
}

/** Has a computer play three campaigns, and returns how they stood at every turn and fight. It wins all fights, some with the loss of a ship. (And one more: withRareMods.) */
function playSome(): CampaignState[] {
  const all: CampaignState[] = [],
    [first] = rules.starts,
    other = rules.starts.at(-1)!,
    lost = { ace: { name: 'Ann' }, blueprints: [ships[0].id], mods: ['bays'] };
  for (const [seed, start, pilots, bold] of [
    [1, first, undefined, 5],
    [2, other, 2, 5],
    [3, first, undefined, Infinity],
  ] as const) {
    const c = Campaign.start(rules, ships, seed, upgrades, {
        from: start,
        last: lost,
        difficulty: bold === Infinity ? 'hard' : 'normal',
      }),
      keep = () => {
        all.push(structuredClone(c.state));
      };
    if (pilots) c.state.pilots = pilots;
    if (bold === Infinity) c.state.alarm = rules.alarm.max - 10; // so the flagship soon comes for it
    for (let turn = 0; turn < 30 && c.state.over === null; turn++) {
      keep();
      playTurn(
        c,
        (fight) => {
          keep();
          return wonAtOnce(fight, c.state.fights % 3 === 0);
        },
        bold,
      );
    }
  }
  return [...all, ...withRareMods()];
}
/** A campaign whose ark has jumped to the flagship, and lost, and has taken that back. */
function withRareMods(): CampaignState[] {
  const c = Campaign.start(rules, ships, 4, upgrades),
    all: CampaignState[] = [],
    keep = () => {
      all.push(structuredClone(c.state));
    },
    { flagship } = c.state;
  c.state.mods = [
    { id: 'wormhole', level: 1 },
    { id: 'time', level: 1 },
  ];
  c.state.seen.push(flagship.row * rules.map.width + flagship.col);
  jumpTo(c, flagship);
  endFight(c, { ours: noneLeft(c), theirs: c.fight!.teamFleets[1].map((s) => s.crew) });
  keep();
  c.takeBack();
  keep();
  return all;
}
/** A fight that is broken off as soon as it begins, which takes no time. */
const brokenOff = (fight: CampaignFight) => fightResultOf(worldOf(game, fight));
/** Such a fight as if it had been won. `costly`: with the loss of the first ship, if there is more than one. */
function wonAtOnce(fight: CampaignFight, costly: boolean): FightResult {
  const result = brokenOff(fight),
    { ours, theirs } = result.crew,
    left = ours.map((crew, i) => (i === 0 && ours.length > 1 && costly ? 0 : crew));
  return { ...result, crew: { ours: left, theirs: theirs.map(() => 0) } };
}

/** Plays the campaigns, and saves those that have something new, in a file named after the last commit. */
async function record(): Promise<void> {
  const [date, hash] = execFileSync('git', ['show', '-s', '--date=format:%Y-%m-%d-%H%M', '--format=%cd %h'], {
    encoding: 'utf8',
  })
    .trim()
    .split(' ');
  await writeFile(
    new URL(`${date}-${hash}.json`, FOLDER),
    `[\n${withSomethingNew(playSome())
      .map((s) => JSON.stringify(s))
      .join(',\n')}\n]\n`,
  );
}
if (process.env.RECORD_CAMPAIGN) await record();

const saves = new Map<string, CampaignState[]>();
for (const file of (await readdir(FOLDER)).sort())
  saves.set(file.replace('.json', ''), JSON.parse(await readFile(new URL(file, FOLDER), 'utf8')) as CampaignState[]);

/** Loads a campaign as the game does when the page opens. */
function load(state: CampaignState): Campaign {
  const c = parseCampaign(JSON.stringify(state), rules, ships, upgrades);
  assert.ok(c, 'it is refused, so a player would lose this campaign');
  return c;
}

/** What a release that called fights battles has saved. */
type WithBattles = { battle?: CampaignState['fight']; battles?: number };
/** The fight that a saved campaign is in, whatever that release called it. */
const fightIn = (saved: CampaignState & WithBattles) => saved.fight ?? saved.battle;

for (const [release, states] of saves) {
  for (const [nth, saved] of states.entries()) {
    const name = `campaign ${nth + 1} of release ${release} (turn ${saved.turn}${fightIn(saved) ? ', in a fight' : ''})`;

    test(`${name} loads with everything that was saved`, () => {
      assert.deepEqual(lostOf(saved), []);
    });

    test(`${name} can be played on`, () => {
      const c = load(saved);
      if (c.fight) c.settle(brokenOff(c.fight));
      if (c.state.over === null) playTurn(c, brokenOff);
      assert.ok(c.state.over !== null || c.state.turn === saved.turn + 1);
    });

    if (fightIn(saved)) test(`${name} is still in it`, () => assert.ok(load(saved).fight));

    test(`${name} is the same when this release saves it and loads it again`, () => {
      const c = load(saved),
        again = load(c.state);
      assert.deepEqual([again.state, again.fight], [c.state, c.fight]);
    });
  }
}

/** The fields that not every campaign has. */
type Optional = { [K in keyof CampaignState as object extends Pick<CampaignState, K> ? K : never]-?: CampaignState[K] };
/** An example of each: this doesn't type-check until a new field has one too. */
const EVERYTHING: Optional = {
  swung: 1,
  busy: true,
  mods: [{ id: 'bays', level: 2 }],
  modOffers: [['guns', 'docks']],
  modDraws: 3,
  rareOffered: true,
  probed: [5],
  grows: true,
  sized: true,
  pilots: 2,
  waiting: [{ name: 'Ann', wins: 3, winsElsewhere: 1 }],
  fallen: { name: 'Bob', wins: 4 },
  lastArk: { blueprints: [ships[0].id], mods: ['bays'] },
  slowed: { moves: 1, until: 99 },
  stuck: true,
  terrain: [],
  charted: [5],
  probes: { left: 1, next: 3, extra: 1 },
  scans: { [ships.at(-1)!.id]: 1 },
  improved: {},
  offers: [upgrades.slice(0, 2).map((u) => u.id)],
  quests: [],
  called: ['gone'],
  factions: [],
  wrecked: [ships[0].id],
  hunt: { goal: { row: 1, col: 1 } },
  home: { row: 1, col: 2 },
  rebels: [ships[0].id],
  start: rules.starts[0].id,
  questsDone: 2,
  difficulty: 'easy',
  shipsLost: 4,
  acesLost: ['Cyd'],
  given: ['bay-2'],
  tweaked: true,
  odd: true,
  trail: { row: 2, col: 2 },
  spotted: { row: 2, col: 3 },
  tookBack: 3,
  jumped: 4,
  get before() {
    return { ...PLAIN, fight: 'flagship' as const };
  },
};
const PLAIN = Campaign.start(rules, ships, 1, upgrades).state;

for (const [key, value] of Object.entries(EVERYTHING)) {
  test(`a campaign that has saved "${key}" loads with it`, () =>
    assert.deepEqual(lostOf({ ...PLAIN, [key]: value }), []));
}
for (const over of ['won', 'lost'] as const) {
  test(`a campaign that was ${over} loads as one that is over`, () =>
    assert.equal(load({ ...PLAIN, over }).state.over, over));
}

test('a ship that was renamed since is still in the fleet, and so is what was improved on it', () => {
  const [ship] = PLAIN.fleet,
    improved = { scrap_krusha: ['signature:scrap_krusha'] };
  const { state } = load({ ...PLAIN, fleet: [{ ...ship, id: 'scrap_krusha' }], improved });
  assert.deepEqual(
    [state.fleet[0].id, state.improved],
    ['scrap_crusher', { scrap_crusher: ['signature:scrap_crusher'] }],
  );
});

test('a damaged ship is still damaged once the campaign is loaded', () => {
  const [ship] = PLAIN.fleet;
  assert.equal(load({ ...PLAIN, fleet: [{ ...ship, crew: 1 }] }).state.fleet[0].crew, 1);
});

/** What of a saved campaign (its fields) is no longer there once it is loaded, but for what the rules in use change on purpose. */
function lostOf(saved: CampaignState): string[] {
  const c = load(saved),
    now = JSON.parse(JSON.stringify(c.state)) as CampaignState,
    was = JSON.parse(withShipIdsOfNow(JSON.stringify(saved))) as CampaignState;
  allowOtherCrews(was, now, c);
  allowScansUsed(was, now);
  asMods(was);
  asFights(was);
  asOurs(was);
  return (Object.keys(was) as (keyof CampaignState)[]).filter((key) => !holds(now[key], was[key]));
}

/** A ship that has less room for crew by now has lost some. One from before the larger ships had more may have got more. */
function allowOtherCrews(was: CampaignState, now: CampaignState, c: Campaign): void {
  const shipsOf = (s: CampaignState) => [...s.fleet, ...(s.quests ?? []).flatMap((q) => q.lent ?? q.entered ?? [])],
    full = allShips(c).map((ship) => builtAs(c, ship).crew);
  for (const [i, ship] of shipsOf(was).entries()) {
    const { crew } = shipsOf(now)[i];
    if (was.sized ? crew === Math.min(ship.crew, full[i]) : crew >= Math.min(ship.crew, full[i])) ship.crew = crew;
  }
}

/** Places that were held are ours, and a quest's `held` is its `keepUntil`, also in what there is to go back to. */
function asOurs(was: CampaignState): void {
  for (const place of was.places as (Place & { held?: boolean })[]) renameField(place, 'held', 'ours');
  for (const q of (was.quests ?? []) as (QuestState & { held?: number })[]) renameField(q, 'held', 'keepUntil');
  if (was.before) asOurs(was.before);
}

function renameField<T extends object>(of: T, from: keyof T, to: keyof T): void {
  if (!(from in of)) return;
  of[to] = of[from];
  delete of[from];
}

/** Scans that are enough by now have become a blueprint. */
function allowScansUsed(was: CampaignState, now: CampaignState): void {
  for (const [id, n] of Object.entries(was.scans ?? {}))
    if (n >= rules.blueprints.scans && now.blueprints.includes(id)) delete was.scans![id];
}

/** Before the ark had mods it had parts, plans of others, and a market that sold them: these are mods and picks now. */
function asMods(was: CampaignState): void {
  const { refits, plans } = was as { refits?: string[]; plans?: string[] };
  if (refits) was.mods = fromParts(refits);
  if (plans?.length) was.modOffers = [fromParts(plans).map((m) => m.id)];
  if (was.lastArk && 'refits' in was.lastArk) {
    was.lastArk.mods = fromParts(was.lastArk.refits as string[]).map((m) => m.id);
    delete was.lastArk.refits;
  }
  for (const lot of was.places.flatMap(({ market }) => (market ? [...market.shop, market.deal] : [])))
    if (lot && 'refit' in lot.gives) {
      delete lot.gives.refit;
      lot.gives.mods = 1;
    }
  delete (was as { refits?: string[] }).refits;
  delete (was as { plans?: string[] }).plans;
}

/** Fights were called battles, also in what there is to take back. */
function asFights(was: CampaignState & WithBattles): void {
  if (was.before) asFights(was.before);
  if (!('battle' in was)) return;
  Object.assign(was, { fight: was.battle, fights: was.battles });
  delete was.battle;
  delete was.battles;
}

/** Is all of `saved` still in `now`? There may be more. */
function holds(now: unknown, saved: unknown): boolean {
  if (typeof saved !== 'object' || saved === null) return now === saved;
  if (Array.isArray(saved) && saved.some((v) => typeof v === 'string'))
    return Array.isArray(now) && saved.every((v) => count(now, v) >= count(saved, v)); // (ids)
  return (
    typeof now === 'object' &&
    now !== null &&
    Object.entries(saved).every(([key, value]) => holds((now as Record<string, unknown>)[key], value))
  );
}
const count = (list: readonly unknown[], one: unknown) => list.filter((v) => v === one).length;

for (const damaged of ['waiting', 'acesLost'])
  test(`a campaign saved with nothing at all for ${damaged} goes on, and its next ace gets a name`, () => {
    const { state } = Campaign.start(rules, ships, 1, upgrades);
    state.fleet[0].wins = 9;
    const c = parseCampaign(JSON.stringify({ ...state, [damaged]: null }), rules, ships, upgrades)!;
    boardWaitingAces(c);
    assert.ok(honourAll(c)[0].name);
  });

/** A campaign in its third fight, as it was saved when fights were called battles. */
function savedInABattle(): string {
  const { fight, fights, ...others } = { ...PLAIN, fight: 'flagship', fights: 3 };
  return JSON.stringify({ ...others, battle: fight, battles: fights });
}
test('a campaign that was saved in a battle goes on in that fight', () =>
  assert.equal(parseCampaign(savedInABattle(), rules, ships, upgrades)!.state.fight, 'flagship'));
test('the battles that a campaign had are counted as fights', () =>
  assert.equal(parseCampaign(savedInABattle(), rules, ships, upgrades)!.state.fights, 3));
test('a campaign that was saved with battles is saved with fights from then on', () => {
  const { state } = parseCampaign(savedInABattle(), rules, ships, upgrades)!;
  assert.deepEqual(
    [...Object.keys(state)].filter((key) => key.startsWith('battle')),
    [],
  );
});

test('a campaign that was saved with battles, but not with how many, is refused as damaged', () => {
  const { battles: _, ...damaged } = JSON.parse(savedInABattle());
  assert.equal(parseCampaign(JSON.stringify(damaged), rules, ships, upgrades), null);
});
