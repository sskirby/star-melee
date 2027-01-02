// Small maps made for each test of the campaign's rules (campaign.<subject>.test.ts): what is on them, and what is done in them.
import assert from 'node:assert/strict';
import { Campaign, type CampaignState, type Outcome, type Place } from '../../../src/campaign/campaign.ts';
import { parseCampaign } from '../../../src/campaign/parse-campaign.ts';
import type { DominionNews } from '../../../src/campaign/dominion.ts';
import { campaignRules, type CampaignRules } from '../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { hexDistance, hexesOf, type Hex } from '../../../src/maths/hex.ts';
import type { ArkMod, CampaignGift, CampaignGuards, CampaignPlace } from '../../../src/config/campaign-types.ts';
import type { ShipSignature } from '../../../src/config/types.ts';
import { readJson, shipById } from '../../support/helpers.ts';
import { arkAt } from './ark.set-up.ts';
import { wellEquipped } from './equipped.ts';
import { moveArk } from '../../../src/campaign/ark-moves.ts';

const loaded = loadConfig(readJson);
export const {
  game,
  ships: shippedShips,
  gauntlet: { upgrades },
} = loaded;
export const shipped = campaignRules(loaded);

/** What two ships have for a signature in these tests: a plain number each, which is easy to tell. */
const PLAIN: Record<string, ShipSignature> = {
  iron_swarm: {
    name: 'Hot lasers',
    description: 'Its lasers hit harder',
    change: { primary: { type: 'projectile', damage: 2 } },
  },
  golden_longshot: {
    name: 'Infinite luck',
    description: 'The Chance Engine takes half the energy',
    change: { secondary: { type: 'gamble', energyCost: 5 } },
  },
};
export const ships = shippedShips.map((s) => (PLAIN[s.id] ? { ...s, signature: PLAIN[s.id] } : s));
export const swarm = shipById(ships, 'iron_swarm'),
  raider = shipById(ships, 'chrome_raider');
/** A ship of the Dominion that the ark has no blueprint of. */
export const LEECH = 'mire_leech';

export const guards: CampaignGuards = { ships: [1, 1], score: [14, 14], skill: 'easy', hazards: 'low' };
export const place = (over: Partial<CampaignPlace> = {}): CampaignPlace => ({
  id: 'spot',
  look: 'wrecks',
  names: ['Spot'],
  description: '',
  count: 1,
  where: [0, 1],
  options: [{ name: 'Search', gives: { metal: 7, crew: 3 } }],
  alarm: 1,
  ...over,
});
/** A place with two guards, that is held once they are beaten. */
export const guarded = (over: Partial<CampaignPlace> = {}) =>
  place({
    options: [{ name: 'Fight', guards: { ...guards, ships: [2, 2] }, gives: { metal: 7 }, holds: true }],
    ...over,
  });
/** A station where this is learnt. */
export const learning = (gives: CampaignGift) => place({ options: [{ name: 'Learn', gives }] });
export const rules = (over: Partial<CampaignRules> = {}): CampaignRules => ({
  ...structuredClone(shipped),
  start: { ...shipped.start, metal: 40, crew: 60, ships: ['iron_swarm', 'chrome_raider'] },
  dominion: ['iron_swarm'],
  terrain: [],
  places: [place()],
  ...over,
});

/** A campaign with the ark on its first place already. */
export function there(over: Partial<CampaignRules> = {}): Campaign {
  const c = wellEquipped(Campaign.start(rules(over), ships, 1));
  arkAt(c, c.state.places[0]);
  c.state.places[0].visited = true;
  return c;
}
/** A new campaign whose ark is at a station that gives this, before the visit. */
export function atStation(gives: CampaignGift, over: Partial<CampaignRules> = {}, from = ships): Campaign {
  const c = Campaign.start(rules({ places: [learning(gives)], ...over }), from, 1, upgrades);
  return arkAt(c, c.state.places[0]);
}
/** A campaign with a choice of these improvements. */
export function offered(...ids: string[]): Campaign {
  const c = Campaign.start(rules(), ships, 1, upgrades);
  c.state.offers = [ids];
  return c;
}
/** The ark has gone onto the flagship's hex and attacked it. */
export function attacksFlagship(c: Campaign): Campaign {
  arkAt(c, c.state.flagship);
  assert.ok(c.attackFlagship());
  return c;
}

export const improvementOf = (c: Campaign, id: string) => c.improvements.find((i) => i.id === id)!;
export const signatureOf = (c: Campaign, ship: string) => c.improvements.find((i) => i.signature?.ship === ship)!;

/** A mod of the ark. */
export const modOf = (id: string): ArkMod => shipped.arkMods.list.find((m) => m.id === id)!;

/** The campaign as it loads from what it saves now, with these fields changed: null if it doesn't load. With the ships of these tests, and no upgrades. */
export const readBack = (c: Campaign, over: object = {}): Campaign | null =>
  parseCampaign(JSON.stringify({ ...c.state, ...over }), c.rules, ships);
/** The same for a campaign that was started with the upgrades. */
export const readUpgraded = (c: Campaign, over: object = {}): Campaign | null =>
  parseCampaign(JSON.stringify({ ...c.state, ...over }), c.rules, ships, upgrades);

/** What came of doing the first thing at the place. */
export const cameOfAct = (c: Campaign): Outcome => c.act(0) as Outcome;
/** What came of the ark's move to this hex. */
export const cameOfMove = (c: Campaign, to: Hex): Outcome => moveArk(c, to) as Outcome;
/** Ends the turn, and returns what the Dominion's ships did. */
export const turnNews = (c: Campaign): DominionNews => c.endTurn() as DominionNews;
/** Ends so many turns, and returns what `look` sees after each. */
export const endTurns = <T = void>(c: Campaign, turns: number, look?: () => T): T[] =>
  Array.from({ length: turns }, () => {
    c.endTurn();
    return look?.() as T;
  });

export const everyHex = () => hexesOf(shipped.map).map((_, i) => i);
export const neighboursOf = (h: Hex) => hexesOf(shipped.map).filter((o) => hexDistance(o, h) === 1);

// ---------------------------------------------------------------- the Dominion's ships

export const flying = place({
  id: 'patrol',
  look: 'patrol',
  names: ['Patrol'],
  alarm: 0,
  moves: 1,
  options: [{ name: 'Attack', guards, gives: { metal: 20 } }],
});
export const base = place({
  id: 'mine',
  look: 'mine',
  names: ['Mine'],
  options: [{ name: 'Take', guards, gives: {}, holds: true }],
  eachTurn: { metal: 4 },
});
export const raiders = { ...flying, id: 'raiders', names: ['Raiders'], count: 0 };

/** A campaign with this on the map and nothing else: the ark at row 4, column 2, the flagship at row 4, column 11. */
export function galaxy(
  places: Partial<Place>[],
  state: Partial<CampaignState> = {},
  over: Partial<CampaignRules> = {},
): Campaign {
  const c = Campaign.start(rules({ places: [flying, base, raiders], ...over }), ships, 3);
  Object.assign(c.state, {
    ark: { row: 4, col: 2 },
    from: { row: 4, col: 2 },
    flagship: { row: 4, col: 11 },
    trail: null,
    noticed: [],
    places: places.map((p) => ({
      kind: 'patrol',
      name: 'Patrol',
      row: 0,
      col: 0,
      ours: false,
      guards: [['iron_swarm']],
      ...p,
    })),
    ...state,
  });
  return c;
}
/** Where something is, as [row, col]. */
export const spot = ({ row, col }: Hex) => [row, col];

// ---------------------------------------------------------------- the shipped campaign's maps

let dealt: Campaign[] | undefined;
/** A hundred new campaigns as they are shipped. They take about a second to deal out, so the tests of a file share them. */
export const shippedMaps = (): Campaign[] =>
  (dealt ??= Array.from({ length: 100 }, (_, seed) => Campaign.start(shipped, shippedShips, seed)));

// ---------------------------------------------------------------- places that raise no alarm

type Option = CampaignPlace['options'][number];
/** A place that raises no alarm and gives this to whoever goes there. */
export const quiet = (gives: Option['gives'] = {}): CampaignPlace =>
  place({ alarm: 0, options: [{ name: 'Go', gives }] });
/** ...once its one guard is beaten. */
export const quietGuarded = (gives: Option['gives'] = {}): CampaignPlace =>
  place({ alarm: 0, options: [{ name: 'Go', gives, guards }] });
/** A campaign of the shipped ships, with nothing but these places on its map, the ark at the first of them and plenty of metal and crew. */
export function wellSupplied(places: CampaignPlace[], over: Partial<CampaignRules> = {}, seed = 1): Campaign {
  const c = Campaign.start(
    { ...shipped, enemyWing: { two: 0, three: 0 }, dominion: ['iron_swarm'], terrain: [], places, ...over },
    shippedShips,
    seed,
    upgrades,
  );
  Object.assign(c.state, { metal: 500, crew: 100 });
  return arkAt(c, c.state.places[0]);
}
