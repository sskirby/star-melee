// Reading a campaign that was kept as text: is it one that these rules allow, and what an older release kept otherwise is put right.
// Where the browser keeps it: src/campaign/saved-campaign.ts.

import { improvementsOf, isGraft, perksOf, signatureId, type Improvement } from '../fight-setup/improvements.ts';
import { sameHex } from '../maths/hex.ts';
import { callFits, type Checks, questsFit } from './quests.ts';
import { factionsFit } from './factions.ts';
import { stallsFit, type Stalls } from './market.ts';
import { isSkill } from '../config/skill.ts';
import { type LastArk, lastArkFits } from './last-ark.ts';
import { modsFit, partsFit, withMods } from './ark-mods.ts';
import { terrainFits } from './terrain.ts';
import type { CampaignConfig } from '../config/campaign-types.ts';
import type { GauntletUpgrade, ShipConfig } from '../config/types.ts';
import { missionInQuest } from '../config/campaign-missions.ts';
import { type CampaignRules, isTrial } from '../config/campaign-rules.ts';
import { fromParts, GIVEN_PARTS } from '../config/old-ark-parts.ts';
import { withShipIdsOfNow } from '../config/old-ship-ids.ts';
import { Campaign, type CampaignState, type Place, type Pilot, type Cause } from './campaign.ts';
import { fightOf } from './guards.ts';
import { learnFromScansAndTidy } from './blueprints.ts';
import { allShips, builtAs, builtOf } from './fleet.ts';
import { questsOf, type QuestState } from './quest-state.ts';

/** A campaign that was kept as text, to go on with, or null if it makes no sense, or no longer does under these rules. */
export function parseCampaign(
  text: string | null,
  rules: CampaignRules,
  ships: readonly ShipConfig[],
  upgrades: readonly GauntletUpgrade[] = [],
): Campaign | null {
  const s = readState(text, rules, ships, upgrades);
  if (!s) return null;
  visitHere(s);
  keepFightToTakeBack(s, rules, ships, upgrades);
  const campaign = new Campaign(rules, ships, s, upgrades);
  if (!s.sized) growCrews(campaign, ships, upgrades);
  turnPartsIntoMods(campaign);
  // (A ship may have room for fewer than it had, after a tweak or in a newer release.)
  for (const ship of allShips(campaign)) ship.crew = Math.min(ship.crew, builtAs(campaign, ship).crew);
  learnFromScansAndTidy(campaign); // (as a tweak may ask for fewer scans, or leave less room)
  return campaign;
}

/** What was kept, if it makes sense under these rules. */
function readState(
  text: string | null,
  rules: CampaignRules,
  ships: readonly ShipConfig[],
  upgrades: readonly GauntletUpgrade[],
): CampaignState | null {
  try {
    const s = withOurs(withFights(JSON.parse(withShipIdsOfNow(text ?? 'null'))));
    return fits(s, rules, ships, upgrades) ? s : null;
  } catch {
    return null;
  } // (it is no JSON, or something is missing in it)
}

/** A campaign as older releases kept it, with other names for its fight and its count of them. */
// lint-ok retired-word: as it was saved
type WithBattles = Omit<CampaignState, 'fight' | 'fights'> & { battle: CampaignState['fight']; battles: number };

/** A campaign kept by any release, with its fight and its count of them under the names of now. */
function withFights(kept: CampaignState | WithBattles): CampaignState {
  if (!kept || !('battle' in kept)) return kept;
  const { battle, battles, ...others } = kept;
  return { ...others, fight: battle, fights: battles };
}

/** What older releases kept of a place and of a quest, under another name: whether it is ours, and until which turn to keep hold of what was found. */
type WithHeldPlace = Omit<Place, 'ours'> & { held: boolean };
type WithHeldQuest = Omit<QuestState, 'keepUntil'> & { held: number };

/** A campaign kept by any release, with its places and quests under the names of now. */
function withOurs(kept: CampaignState): CampaignState {
  if (!kept) return kept;
  const placeOfNow = (p: Place | WithHeldPlace): Place => {
    if (!('held' in p)) return p;
    const { held, ...others } = p;
    return { ...others, ours: held };
  };
  const questOfNow = (q: QuestState | WithHeldQuest): QuestState => {
    if (!('held' in q)) return q;
    const { held, ...others } = q;
    return { ...others, keepUntil: held };
  };
  return { ...kept, places: kept.places.map(placeOfNow), ...(kept.quests && { quests: kept.quests.map(questOfNow) }) };
}

/** In a campaign kept by a release that didn't keep track of where the ark has been, it has at least been where it is. */
function visitHere(s: CampaignState): void {
  const here = s.places.find((p) => sameHex(p, s.ark));
  if (here) here.visited = true;
}

/** What there is to go back to is a campaign as well: it is read like one, and let go if it makes no sense. */
function keepFightToTakeBack(
  s: CampaignState,
  rules: CampaignRules,
  ships: readonly ShipConfig[],
  upgrades: readonly GauntletUpgrade[],
): void {
  const before =
    s.before && parseCampaign(JSON.stringify({ ...s.before, before: undefined }), rules, ships, upgrades)?.state;
  if (before?.fight) s.before = before;
  else delete s.before;
}

/** In a campaign from before the larger ships were stronger, a full ship stays full, and half a crew half of one. `ships`: as they are outside of the campaign, where a large one is no stronger for its size. */
function growCrews(c: Campaign, ships: readonly ShipConfig[], upgrades: readonly GauntletUpgrade[]): void {
  const { rules, state } = c,
    { middle, great } = rules.sizes,
    sizes = { middle: { ...middle, multiply: {} }, great: { ...great, multiply: {} } },
    as = new Campaign({ ...rules, sizes }, ships, state, upgrades);
  const now = (crew: number, had: number, full: number) =>
    crew >= had ? full : Math.round((crew * full) / had) || crew;
  for (const ship of allShips(c)) ship.crew = now(ship.crew, builtAs(as, ship).crew, builtAs(c, ship).crew);
  for (const q of questsOf(c))
    if (q.ship && q.crew !== undefined) q.crew = now(q.crew, builtOf(as, q.ship).crew, builtOf(c, q.ship).crew);
  state.sized = true;
}

/** A campaign from before launch bays and the ark's help were bought has them all, and one from before there were mods has those that its parts come to. */
function turnPartsIntoMods(c: Campaign): void {
  const { state } = c,
    old = state as { refits?: string[]; plans?: string[] },
    { refits, plans } = old;
  if (!state.grows) {
    state.given = GIVEN_PARTS.filter((id) => !refits?.includes(id));
    state.grows = true;
  }
  for (const { market } of state.places)
    for (const lot of market ? [...market.shop, market.deal] : []) turnLotIntoMod(lot);
  turnLastArksParts(state.lastArk);
  if (!state.mods) withMods(c, { refits: [...(refits ?? []), ...(state.given ?? [])], plans });
  delete old.refits;
  delete old.plans;
}
/** What was for sale was a rare part then. */
function turnLotIntoMod(lot: Stalls['deal']): void {
  if (!lot || !('refit' in lot.gives)) return;
  delete lot.gives.refit;
  lot.gives.mods = 1;
}
/** What was left in a wreck was, too. */
function turnLastArksParts(lastArk: LastArk | undefined): void {
  if (!lastArk || !('refits' in lastArk)) return;
  lastArk.mods = fromParts(lastArk.refits as string[]).map((m) => m.id);
  delete lastArk.refits;
}

/** Is this the state of a campaign that these rules could have come to? May throw if it is nothing like one. */
function fits(
  s: CampaignState,
  rules: CampaignRules,
  ships: readonly ShipConfig[],
  upgrades: readonly GauntletUpgrade[],
): boolean {
  const is = checksFor(rules, ships),
    { quests = [] } = s;
  return (
    s.version === 1 &&
    s.width === rules.map.width &&
    countsFit(s, is) &&
    marksFit(s) &&
    namesFit(s) &&
    spotsFit(s, rules.map, is) &&
    fleetFits(s, quests, perksOf(rules, upgrades), is) &&
    shipsKnownFit(s, is) &&
    improvementsFit(s, improvementsOf(rules, upgrades, ships), ships, is) &&
    modsFit(s) &&
    partsFit(s) &&
    partsFit(s.lastArk) &&
    (s.lastArk === undefined || lastArkFits(s.lastArk)) &&
    s.places.every((p) => placeFits(p, quests, rules, is)) &&
    questsFit(quests, rules.quests.list, is) &&
    factionsFit(s.factions ?? [], rules, is) &&
    terrainFits(s.terrain ?? [], rules.terrain) &&
    probesFit(s.probes, is) &&
    (s.fight === null || fightFits(s, s.fight, rules)) // (last, as it takes the places and quests to make sense)
  );
}

/** What the parts of a state are checked by, under these rules. */
function checksFor({ map: { width, height } }: CampaignConfig, ships: readonly ShipConfig[]): Checks {
  const count = (n: unknown) => Number.isSafeInteger(n) && (n as number) >= 0;
  return {
    count,
    amount: (n) => Number.isFinite(n) && (n as number) >= 0, // (a tweaked ship may take half a crew member)
    onMap: (h) => count(h.row) && count(h.col) && h.row < height && h.col < width,
    shipIds: (ids) => ids.every((id) => ships.some((ship) => ship.id === id)),
  };
}

/** What is counted, and what the ark has so much of. */
const countsFit = (s: CampaignState, { count, amount }: Checks): boolean =>
  [s.seed, s.turn, s.moved, s.fights].every(count) &&
  count(s.shipsLost ?? 0) &&
  [s.questsDone, s.swung, s.tookBack, s.jumped].every((n) => n === undefined || count(n)) &&
  [s.metal, s.crew, s.alarm].every(amount) &&
  (!s.slowed || (count(s.slowed.moves) && count(s.slowed.until)));

/** What is so or isn't: most of them are only there if it is. */
const marksFit = (s: CampaignState): boolean =>
  typeof s.acted === 'boolean' &&
  [s.busy, s.grows, s.sized, s.tweaked, s.odd, s.rareOffered].every((is) => is === undefined || is === true) &&
  [undefined, 2].includes(s.pilots) &&
  [null, 'won', 'lost'].includes(s.over);

/** How it set off, and what is kept by name. (Whatever has such a name may be gone since: the card of a quest that was `called`.) */
const namesFit = (s: CampaignState): boolean =>
  ['string', 'undefined'].includes(typeof s.start) &&
  (s.difficulty === undefined || isSkill(s.difficulty)) &&
  [s.acesLost, s.given, s.called].every((names) => (names ?? []).every((name) => typeof name === 'string'));

/** Where things are, and what has been seen of the map. */
const spotsFit = (s: CampaignState, { width, height }: CampaignConfig['map'], { count, onMap }: Checks): boolean =>
  [s.ark, s.from, s.flagship].every(onMap) &&
  [s.trail, s.spotted, s.home, s.hunt?.goal].every((h) => !h || onMap(h)) &&
  (s.hunt === undefined || !!s.hunt.goal) &&
  s.seen.every((i) => count(i) && i < width * height) &&
  s.noticed.every((i) => count(i) && i < s.places.length) &&
  [s.probed, s.charted].every((hexes) => (hexes ?? []).every(count));

/** The ships of the fleet, and the aces, also those who are away for a quest, wait for a ship or are gone. */
function fleetFits(
  s: CampaignState,
  quests: readonly QuestState[],
  perks: readonly GauntletUpgrade[],
  is: Checks,
): boolean {
  const ids = perks.map((p) => p.id);
  return (
    is.shipIds(s.fleet.map((f) => f.id)) &&
    s.fleet.every((f) => Number.isFinite(f.crew) && f.crew > 0) &&
    [...s.fleet, ...quests.flatMap((q) => q.lent ?? q.entered ?? [])].every((f) => aceFits(f, ids, is)) &&
    (s.waiting ?? []).every((f) => !!f.name && aceFits(f, ids, is)) &&
    fallenFits(s.fallen, is)
  );
}

/** The ships that the ark can build, has scans of or has lost, and those of the flagship's side. */
const shipsKnownFit = (s: CampaignState, { count, shipIds }: Checks): boolean =>
  [s.blueprints, s.escorts, s.rebels ?? [], s.wrecked ?? [], Object.keys(s.scans ?? {})].every((ids) => shipIds(ids)) &&
  Object.values(s.scans ?? {}).every(count);

/** What blueprints have been improved with, and what there is to choose. `all`: the improvements of these rules. */
function improvementsFit(
  s: CampaignState,
  all: readonly Improvement[],
  ships: readonly ShipConfig[],
  { shipIds }: Checks,
): boolean {
  const offered = [
    ...all.map((i) => i.id),
    ...ships.map((ship) =>
      signatureId(ship.id),
    ) /* (a tweak may have left a ship without its own: the game does without) */,
  ];
  const known = (ids: string[]) =>
    ids.every((id) => offered.includes(id) || isGraft(id) /* (nor need the ship that it is from be there any more) */);
  return (
    shipIds(Object.keys(s.improved ?? {})) &&
    Object.values(s.improved ?? {}).every(known) &&
    (s.offers ?? []).every((ids) => ids.length > 0 && known(ids))
  );
}

const aceFits = (f: Pilot, perks: readonly string[], { count }: Checks): boolean =>
  [f.wins, f.winsElsewhere].every((n) => n === undefined || count(n)) &&
  (f.name === undefined || typeof f.name === 'string') &&
  (f.perk === undefined || perks.includes(f.perk)) &&
  (f.more === undefined || (!!f.perk && f.more.every((id) => perks.includes(id)))) &&
  (f.perks === undefined || (f.perks.length > 0 && f.perks.every((id) => perks.includes(id))));

const fallenFits = (fallen: Pilot | undefined, { count }: Checks): boolean =>
  fallen === undefined ||
  (typeof fallen.name === 'string' &&
    ['string', 'undefined'].includes(typeof fallen.perk) &&
    (fallen.wins === undefined || count(fallen.wins)));

const probesFit = (probes: CampaignState['probes'], { count }: Checks): boolean =>
  probes === undefined ||
  (count(probes.left) && count(probes.next) && count(probes.extra ?? 0) && (probes.extra ?? 0) <= probes.left);

function placeFits(p: Place, quests: readonly QuestState[], rules: CampaignConfig, is: Checks): boolean {
  const { onMap, shipIds } = is,
    options = rules.places.find((k) => k.id === p.kind)?.options;
  return (
    onMap(p) &&
    typeof p.name === 'string' &&
    typeof p.ours === 'boolean' &&
    [undefined, true, false].includes(p.visited) &&
    options?.length === p.guards.length &&
    p.guards.every(shipIds) &&
    (!p.goal || onMap(p.goal)) &&
    (!p.raid || !!p.goal) &&
    (p.after === undefined || quests.some((q) => q.id === p.after)) &&
    (p.quest === undefined || (callFits(p.quest, rules.quests.list, is) && options.some((o) => o.quest))) &&
    (p.market === undefined || stallsFit(p.market, is)) &&
    (p.weak === undefined || (p.weak > 0 && p.weak <= 1)) &&
    p.guards.every((g, i) => !g.length || !!options[i].guards)
  );
}

/** Is there an enemy in the fight that is on, and a ship to fly it? */
function fightFits(s: CampaignState, cause: Cause, rules: CampaignRules): boolean {
  const fleet = s.fleet.length > 0;
  if (cause === 'flagship') return fleet;
  if ('quest' in cause) return questFightFits(s, cause.quest, rules);
  const kind = (p: Place) => rules.places.find((k) => k.id === p.kind)!;
  if ('caughtBy' in cause)
    return fleet && s.places.some((p) => p.goal && sameHex(p, cause.caughtBy) && kind(p).moves && fightOf(p) >= 0);
  const here = s.places.find((p) => sameHex(p, s.ark)),
    guards = here?.guards[cause.option] ?? [];
  if (!here || here.ours || !guards.length) return false;
  return fleet || (guards.length === 1 && isTrial(kind(here), cause.option));
}
/** The same for the fight of this quest (id). */
function questFightFits({ quests = [], fleet }: CampaignState, id: string, rules: CampaignRules): boolean {
  const q = quests.find((one) => one.id === id),
    fight = q && rules.quests.list.find((one) => one.id === id)!.steps[q.step].fight;
  if (!fight) return false;
  const hasFoe = !!fight.ship || !!q.guards?.length || !!missionInQuest(rules, fight.guards)?.tasks.ward;
  return hasFoe && (fleet.length > 0 || fight.fly === 'ship');
}
