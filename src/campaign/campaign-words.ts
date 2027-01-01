// What the campaign's map says and offers: the words for a hex and what is there, and the buttons for it
// (src/campaign/ui/campaign-ui.tsx draws them, Space presses the first of them, and Enter ends the turn). No page here, so the tests read it as it is.

import { underWay } from '../sim/missions/convoy.ts';
import { escortsLeft } from '../sim/world/bodies.ts';
import { secondsToHold } from '../sim/world/task.ts';
import { towerOf } from '../sim/missions/tug.ts';
import { stillHere, wayOutOf } from '../sim/gates/way-out.ts';
import type { Wreck, World } from '../sim/world/world.ts';
import { hexDistance, sameHex, type Hex } from '../maths/hex.ts';
import {
  canHear,
  choose,
  cardOf,
  couldBe,
  giveFor,
  handsFull,
  hasFoes,
  hasSpot,
  lacksShip,
  lend,
  mayFight,
  mayGive,
  mayLend,
  oddityOf,
  questsHere,
  questsOf,
  questText,
  roundsOf,
  stepOf,
  takeReading,
  tellsMore,
  toLend,
  walkAway,
  withNames,
  type QuestNews,
  type QuestState,
} from './quests.ts';
import { isOfUse, marketOf, onTheTable, type Lot } from './market.ts';
import { captainOf, duelOf, placesToTell, type RivalNews, shipTrade } from './rival.ts';
import {
  factionCard,
  type FactionState,
  factionsOf,
  hasReached,
  holdsHome,
  nextStep,
  ownerOf,
  shipPick,
  type ShipPick,
  sized,
  SIZES,
  sizeText,
  stepsWon,
} from './factions.ts';
import { leftAt, nothingLeft } from './last-ark.ts';
import { trialOf } from './vault.ts';
import { listed, counted } from '../maths/util.ts';
import {
  difficultyOf,
  shipsLost,
  guardsOwner,
  MOST_LAUNCHES,
  surelyGuarded,
  type Campaign,
  type FleetShip,
  type Outcome,
  type Place,
  type Scanned,
} from './campaign.ts';
import { isForOnePlayer, levelOf, modChoices, modsAboard, pairsOf, slotsOf, switchedOffBy } from './ark-mods.ts';
import { caughtBy, surprise } from './campaign-fight.ts';
import type { CrewLoss, FightResult, Who } from './fight-result.ts';
import { type DominionNews, type Mover, raidersOf, turnsOf } from './dominion.ts';
import { doneOf, startOf, type StartsRecord } from './campaign-starts.ts';
import { SKILL_NAMES } from '../config/skill.ts';
import type { Mode } from '../config/modes.ts';
import type {
  ArkMod,
  CampaignConfig,
  CampaignGift,
  CampaignOption,
  CampaignQuest,
  CampaignStart,
  ConvoyGift,
  ShipConfig,
  Skill,
} from '../config/types.ts';

const lowerFirst = (text: string): string => text.charAt(0).toLowerCase() + text.slice(1);
const upperFirst = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
export const turnsText = (n: number): string => counted(n, 'turn');
const shipsText = (n: number): string => counted(n, 'ship');
const hexesText = (n: number): string => counted(n, 'hex', 'hexes');
const probesText = (n: number): string => counted(n, 'more probe');
const slowText = (moves: number, turns: number): string =>
  `goes ${moves ? `only ${hexesText(moves)} a turn` : 'nowhere'} for ${turnsText(turns)}`;

/** All that there is to pick from now (a mod, an improvement, an ace's perk, a faction's ship), only to see if there is something else than before. */
export const picksText = (c: Campaign): string =>
  JSON.stringify([
    c.state.modOffers,
    c.state.offers,
    c.newAce?.ship.name,
    c.newAce?.perks.map((p) => p.id),
    shipPick(c)?.ships.map((s) => s.id),
  ]);

/** "1 of 2" scans. */
export const scansText = ({ has, needs }: Scanned): string => `${has} of ${needs}`;

/** What something brings, in words: "20 metal and 1 blueprint". '' for nothing. */
export const goodsText = (goods: CampaignGift & ConvoyGift): string => listed(goodsIn(goods));
/** The same, one by one. */
const goodsIn = ({
  metal = 0,
  crew = 0,
  blueprints = 0,
  improvements = 0,
  rareImprovements = 0,
  mods = 0,
  aces = 0,
}: CampaignGift & ConvoyGift): string[] =>
  [
    metal && `${metal} metal`,
    crew && `${crew} crew`,
    blueprints && counted(blueprints, 'blueprint'),
    improvements && `${improvements === 1 ? 'an improvement' : `${improvements} improvements`} of a blueprint`,
    rareImprovements &&
      `${rareImprovements === 1 ? 'a rare improvement' : `${rareImprovements} rare improvements`} of a blueprint`,
    mods && `${mods === 1 ? 'a mod' : `${mods} mods`} for the ark`,
    aces && `${aces === 1 ? 'an ace pilot' : `${aces} ace pilots`}`,
  ].filter((s): s is string => !!s);

/** What a mod does at a level, from 1 up. (Launch bays for two ships give two players nothing at once, as they have a ship each without them.) */
export function modText(c: Campaign, { levels }: ArkMod, level: number): string {
  const { description, adds } = levels[level - 1];
  return `${description}${adds?.wing && c.pilots > 1 && c.rules.wing + adds.wing <= c.pilots ? ', which two players have already' : ''}.`;
}
/** How things stand with a mod of the ark's that isn't always ready, or whose use changes with the fleet. '' for any other. */
export function modNow(c: Campaign, { levels: [{ takesBack, jumps, sharesPerk }] }: ArkMod): string {
  if (sharesPerk) return c.sharedPerk ? `Now: ${c.sharedPerk.name}.` : 'You have no ace with a perk yet.';
  if (takesBack) return readyText(c.takeBackWait);
  return jumps ? readyText(c.jumpWait) : '';
}
/** `wait`: in turns, null if it is ready, or false if it isn't aboard. */
function readyText(wait: number | null | false): string {
  if (wait === false) return '';
  return wait === null ? 'Ready.' : `Ready again in ${turnsText(wait)}.`;
}
/** Said of a mod that is for ships which fight one at a time, while there are two players. */
export const ONE_PLAYER = 'Does nothing here, as two ships or more always fight side by side.';
/** What picking this mod would do to those aboard, or they to it: what goes well together, and what switches something off. */
export function modHints(c: Campaign, mod: ArkMod): { good: string[]; bad: string[] } {
  const by = switchedOffBy(c, mod),
    off = levelOf(c, mod.id)
      ? []
      : modsAboard(c)
          .filter((m) => m.mod.offWith?.includes(mod.id))
          .map((m) => m.mod.name);
  return {
    good: pairsOf(c, mod.id).map(
      ({ mods, text }) => `With ${listed(mods.filter((m) => m !== mod).map((m) => m.name))}: ${text}.`,
    ),
    bad: [
      isForOnePlayer(c, mod) && ONE_PLAYER,
      by.length && `Does nothing as long as the ark has ${listed(by.map((m) => m.name))}.`,
      off.length && `Switches off ${listed(off)}.`,
    ].filter((s): s is string => !!s),
  };
}
/** How many slots there are, and what opens another. */
export function slotsText(c: Campaign): string {
  const slots = slotsOf(c),
    used = modsAboard(c).length,
    { most } = c.rules.arkMods.slots;
  const more =
    slots < most && c.state.places.some((p) => !p.held && c.weakens(p))
      ? ' A Dominion world that you free opens another.'
      : '';
  return `${used} of ${slots} slots in use.${more} You have ${goodsText({ metal: c.state.metal }) || 'no metal'}.`;
}
/** The ark's mods, for a screen reader. */
export function modsNews(c: Campaign): string {
  const choices = modChoices(c);
  return [
    slotsText(c),
    choices.length > 0 && `Pick one: ${choices.map((m) => modChoiceNews(c, m)).join(' ')}`,
    ...modsAboard(c).map(({ mod, level }) =>
      `Aboard: ${mod.name}, level ${level}. ${modText(c, mod, level)} ${modNow(c, mod)}`.trim(),
    ),
  ]
    .filter(Boolean)
    .join(' ');
}

/** One mod on offer, for a screen reader: what it would do, and what it goes with. */
function modChoiceNews(c: Campaign, m: ArkMod): string {
  const what = `${m.name}${m.rare ? ', rare' : ''}: ${modText(c, m, levelOf(c, m.id) + 1)}`;
  return [what, ...Object.values(modHints(c, m)).flat()].join(' ');
}

/** What a campaign begins with, for the player to pick from. */
export function startText(
  rules: CampaignConfig,
  ships: readonly ShipConfig[],
  { ships: ids, metal, crew, mods = [], ace, alarm, patron }: CampaignStart,
): string {
  const names = ids.flatMap((id) => ships.find((s) => s.id === id)?.name ?? []),
    aboard = rules.arkMods.list.filter((m) => mods.includes(m.id)).map((m) => m.name.toLowerCase());
  return [
    names.length && `${listed(names)}.`,
    `${metal || 'No'} metal, ${crew} crew.`,
    aboard.length && `The ark has: ${listed(aboard)}.`,
    ace && 'The first ship has an ace.',
    alarm && `The alarm starts at ${alarm} of ${rules.alarm.max}.`,
    patron && 'They trust you already.',
    patron && rules.factions.wary > 0 && 'Other factions will take longer.',
  ]
    .filter(Boolean)
    .join(' ');
}
/** What a difficulty changes, next to the rules as they are. Empty if that is nothing. */
export function difficultyText(rules: CampaignConfig, difficulty: Skill): string {
  const { enemySkill, alarmMultiplier } = difficultyOf(rules, difficulty),
    changes = listed(
      [
        enemySkill && `${enemySkill > 0 ? 'better' : 'worse'} enemy pilots`,
        alarmMultiplier !== 1 && `a ${alarmMultiplier > 1 ? 'faster' : 'slower'} alarm`,
      ].filter((s): s is string => !!s),
    );
  return changes && `${upperFirst(changes)}.`;
}
/** In how few turns the player has won from a start (id) on this difficulty. Empty if they haven't, or it wasn't kept in how many. */
export function fewestTurnsText({ wins }: StartsRecord, id: string, difficulty: Skill): string {
  const turns = wins[id]?.[difficulty];
  return turns ? `Won in ${turnsText(turns)} at best.` : '';
}
/** How far the player has come with what unlocks a start. Empty if that says nothing. */
export function progressText(rules: CampaignConfig, record: StartsRecord, start: CampaignStart): string {
  const { unlock } = start,
    done = doneOf(record, start);
  if (unlock!.count < 2 || done <= (unlock!.by === 'bays' ? rules.wing : 0)) return '';
  return ['starts', 'trust'].includes(unlock!.by) ? `${done} of ${unlock!.count}` : `Best so far: ${done}`;
}

/** One line about a thing the ark can do: what it brings, and who is in the way as far as the player may know. */
export function optionText(c: Campaign, place: Place, option: CampaignOption, i: number): string {
  if (option.trades) return 'one of yours for theirs, captain and all';
  if (nothingToTell(c, option)) return "they know of nothing that you don't";
  if (guardedByCaptain(c, place, i))
    return `your first ship against theirs${(option.guards!.multiply?.crew ?? 1) < 1 ? ', short of crew' : ''}. The loser joins the winner`;
  return [gainsText(c, place, option, i), slowingText(c, option), dangerText(c, place, option, i)]
    .filter(Boolean)
    .join(', ');
}

/** What an option brings, for each transport of a convoy and for all of them. */
function gainsText(c: Campaign, place: Place, option: CampaignOption, i: number): string {
  const { transports = 0, all = {} } = option.guards?.convoy ?? {},
    each = listed([leftText(c, place, i), goodsText(option.gives ?? {})].filter(Boolean)),
    more = moreGains(c, option);
  return transports > 1
    ? listed(
        [
          each && `${each} for each of the ${transports} transports that you stop`,
          goodsText(all) && `${goodsText(all)} if you stop them all`,
          ...more,
        ].filter(Boolean),
      )
    : listed([each, goodsText(all), ...more].filter(Boolean));
}

/** What an option brings besides goods. */
function moreGains(c: Campaign, { tells, uncovers, calms }: CampaignOption): string[] {
  const told = placesToTell(c, tells ?? 0).length;
  return [
    told && `${told === 1 ? 'one place' : `${told} places`} marked on your map`,
    uncovers && `a look at everything within ${hexesText(uncovers)}`,
    calms && `${calms} off the alarm`,
  ].filter((s): s is string => !!s);
}

/** What an option costs the ark in speed, if it isn't that slow anyway. */
const slowingText = (c: Campaign, { slows }: CampaignOption) =>
  slows && slows.moves < c.ark.moves && `but the ark ${slowText(slows.moves, slows.turns)}`;

/** Who is in the way of an option, as far as the player may know. (At the wreck of the last ark the same guards are in the way of every option, which its description says.) */
function dangerText(c: Campaign, place: Place, { guards, left }: CampaignOption, i: number): string {
  if (!guards || left) return '';
  if (c.isTrial(place, i)) return 'if you win';
  if (!surelyGuarded(c.kindOf(place).options, i)) return 'perhaps an ambush';
  const n = place.guards[i].length;
  if (!n) return 'its guards are gone';
  if (guards.convoy?.transports) return `escorted by ${shipsText(n)}`;
  const { holdOut } = guards,
    todo = holdOut ? `hold off for ${holdOut.seconds} seconds${holdOut.toTheEnd ? '' : ', or beat'}` : 'beat';
  return `${shipsText(n)} to ${todo}${place.weak ? ', short of crew' : ''}`;
}

/** What an option saves from the wreck of the last ark, if it is about that. */
function leftText(c: Campaign, place: Place, i: number): string {
  const { ace, ship, mods } = leftAt(c, place, i) ?? {},
    perk = ace && c.perks.find((p) => p.id === ace.perk);
  if (ace) return `${ace.name} is alive in there${perk ? `: ${lowerFirst(perk.description)}` : ''}`;
  if (ship) return `the blueprint of the ${ship.name}`;
  return mods ? listed(mods.map((m) => lowerFirst(m.name))).replace(' and ', ' or ') : '';
}

/** Does this option only tell of places, with none left to tell of? */
const nothingToTell = (c: Campaign, { tells, guards, gives, uncovers, calms, slows, holds }: CampaignOption): boolean =>
  !!tells && !guards && !gives && !uncovers && !calms && !slows && !holds && !placesToTell(c, tells).length;

/** Is this option a duel with a captain who isn't the Dominion's? */
const guardedByCaptain = (c: Campaign, place: Place, i: number): boolean => duelOf(c, place) === i;

/** The options at a place that surely have guards standing in the way, by their number. */
function guardedOptions(c: Campaign, place: Place): number[] {
  const { options } = c.kindOf(place);
  return options.flatMap((_, i) => (place.guards[i].length && surelyGuarded(options, i) ? [i] : []));
}

/** What a place that hears ships does while it is held. */
const hearsFacts = (c: Campaign, place: Place): [string, string][] =>
  c.kindOf(place).hears
    ? [
        [
          place.held ? 'It hears' : 'Once it is yours',
          `${place.held ? '' : 'it hears '}every ship of the Dominion on the move: a ? on the map.`,
        ],
      ]
    : [];
/** How much the alarm rises for what is done at a place. */
const alarmFacts = (c: Campaign, place: Place): [string, string][] => {
  const { alarm } = c.kindOf(place);
  return alarm ? [['Alarm', `+${tenths(alarm)}`]] : [];
};

/** The ships that are sure to be in the way of something at a place, as the player can see them. */
export function guardsOf(c: Campaign, place: Place): string[] {
  return c
    .kindOf(place)
    .options.flatMap((_, i, all) => (surelyGuarded(all, i) && guardsOwner(all, i) === i ? place.guards[i] : []));
}

/** What stands before that on the panel. */
export const HEADED = 'Headed for';

/** Where ships that go about are headed, in words: "Iron Shoal, 2 turns away". '' if they stay where they are. A place is named once it is seen. */
export function headingText(c: Campaign, patrol: Mover): string {
  const { goal } = patrol,
    turns = turnsOf(c, patrol),
    own = 'kind' in patrol ? patrol : null; // (null: the flagship)
  if (!goal || (own && !c.patrols.includes(own))) return '';
  const to = headedFor(c, own, goal);
  if (turns) return `${to}, ${turnsText(turns)} away`;
  return own?.raid ? to : '';
}

/** What ships that go about, `own` (null: the flagship), are headed for, by what the player knows of it. */
function headedFor(c: Campaign, own: Place | null, goal: Hex): string {
  const { ark, trail } = c.state,
    there = c.placeAt(goal),
    hunts = !own || !c.kindOf(own).peaceful;
  if (own?.raid) return there!.name;
  if (sameHex(goal, ark)) return hunts ? 'the ark' : 'where the ark is';
  if (hunts && trail && sameHex(goal, trail)) return 'where it last saw the ark';
  if (!c.isSeen(goal)) return 'unexplored space';
  return there && !c.kindOf(there).moves ? there.name : 'empty space';
}

/** The fact written over a place on the map. */
export function factOf(c: Campaign, place: Place): { text: string; tone: 'ours' | 'danger' | 'goods' } | null {
  const { options, eachTurn } = c.kindOf(place);
  const [raider] = raidersOf(c, place);
  if (raider) return { text: `Raid in ${turnsOf(c, raider)}`, tone: 'danger' };
  if (place.held) return eachTurn ? { text: `+${firstOf(goodsText(eachTurn))}`, tone: 'ours' } : null;
  const n = dangersAt(c, place);
  if (n) return { text: shipsText(n), tone: 'danger' };
  if (!c.isKnown(place)) return null;
  const gives = options.map((o) => (o.guards ? '' : goodsText(o.gives ?? {}))).find(Boolean);
  return gives ? { text: firstOf(gives), tone: 'goods' } : null;
}

/** Only the first of some goods: there is no room for more on the map, least of all on a phone. */
const firstOf = (goods: string): string => goods.split(/,| and /)[0];

/** How many ships at a place are a danger: a captain and the other side of a trial are none. */
const dangersAt = (c: Campaign, place: Place): number =>
  guardsOf(c, place).length -
  (captainOf(c, place) ? 1 : 0) -
  c.kindOf(place).options.filter((_, i) => c.isTrial(place, i)).length;

/** The places in sight that have a fact written over them: a click on it is meant for the place. */
export const placesWithFact = (c: Campaign): Place[] => c.state.places.filter((p) => c.isSeen(p) && factOf(c, p));

export interface AtOnce {
  theirs: number;
  ours: number;
}

/** How many fight at a time at a hex against this many ships. Nothing for one ship, which needs no words. */
function atOnce(
  c: Campaign,
  at: Hex,
  ships: number,
  most = c.enemyLaunches(at),
  ours = Math.min(c.state.fleet.length, c.launches),
): Pick<HexInfo, 'atOnce'> {
  return ships > 1 ? { atOnce: { theirs: Math.min(ships, most), ours } } : {};
}
/** The same for the guards of a place, unless they are of several fights. */
function guardsAtOnce(c: Campaign, place: Place, at: Hex = place): Pick<HexInfo, 'atOnce'> {
  const { options } = c.kindOf(place),
    fights = guardedOptions(c, place).filter((i) => guardsOwner(options, i) === i);
  return fights.length === 1 ? atOnce(c, at, guardsOf(c, place).length) : {};
}

/** How many of these ships fight at a time, and against how many: "Two of three fight at a time" and "against one of yours". */
export function atOnceText({ theirs, ours }: AtOnce, ships: number): { who: string; against: string } {
  const who =
    theirs < ships
      ? `${countText(theirs)} of ${countText(ships)} fight${theirs === 1 ? 's' : ''} at a time`
      : `${ships === 2 ? 'both' : `all ${countText(ships)}`} fight at once`;
  return {
    who: upperFirst(who),
    against: ours ? `against ${countText(ours)} of yours` : '',
  };
}

const COUNTS = ['none', 'one', 'two', 'three', 'four', 'five', 'six'];
const countText = (n: number): string => COUNTS[n] ?? String(n);

export interface HexInfo {
  title: string;
  text: string;
  /** Labels and what stands beside them. */
  facts: [string, string][];
  /** The ships there that the player knows of. */
  ships: ShipConfig[];
  /** If several of them are to be fought: how many fight at a time (the first of them), and how many of the player's. */
  atOnce?: AtOnce;
  /** It is about a quest: a screen reader reads its facts too. */
  quest?: boolean;
}

function headedFacts(c: Campaign, place: Mover): [string, string][] {
  const heading = headingText(c, place);
  return heading ? [[HEADED, heading]] : [];
}

/** Where the terrain at a hex leads or goes. */
function goingFacts(c: Campaign, at: Hex): [string, string][] {
  const { heading } = c.terrain.find((t) => t.heading && t.hexes.some((h) => sameHex(h, at))) ?? {};
  return [
    ...(c.isCharted(at) ? [['Leads to', 'the one at the other end of the dotted line'] as [string, string]] : []),
    ...(heading ? [['Drifts', heading > 0 ? 'to the right' : 'to the left'] as [string, string]] : []),
  ];
}

/** The kinds of terrain at a hex, each once: tweaks can lay one storm over another. */
const kindsAt = (c: Campaign, at: Hex) => [...new Set(c.terrainAt(at))];

/** What the terrain at a hex does, by its name, once it is uncovered. */
const terrainFacts = (c: Campaign, at: Hex): [string, string][] =>
  c.isSeen(at) ? [...kindsAt(c, at).map((t): [string, string] => [t.name, t.description]), ...goingFacts(c, at)] : [];

/** Where what is at a place is headed, and what there is to do there. */
const workFacts = (c: Campaign, place: Place): [string, string][] => [
  ...headedFacts(c, place),
  ...captainFacts(c, place),
  ...c
    .kindOf(place)
    .options.flatMap((o, i): [string, string][] =>
      o.quest || o.market || nothingLeft(c, place, i) ? [] : [[o.name, optionText(c, place, o, i)]],
    ),
];

/** Who the captain at a place is, as a fact for the panel. */
function captainFacts(c: Campaign, place: Place): [string, string][] {
  const captain = captainOf(c, place),
    ship = c.ships.find((s) => s.id === captain?.id),
    [perk] = captain ? c.perksOf(captain) : [];
  return ship ? [['Flies', `the ${ship.name}${perk ? `: ${lowerFirst(perk.description)}` : ''}`]] : [];
}

/** Name of the fact that says what readings tell of a hex. */
export const SIGNAL = 'Signal';
/** What the readings for a quest tell so far. */
export function signalText(c: Campaign, q: QuestState): string {
  const n = couldBe(c, q).length,
    taken = q.readings!.length,
    left = n === 1 ? 'It can only come from one hex now.' : `It could come from ${n} hexes.`,
    noUse =
      n > 1 && !c.state.acted && !tellsMore(c, q)
        ? ' All of them are as far from here, so another reading has to be somewhere else.'
        : '';
  return `${counted(taken, 'reading')} so far. ${left}${noUse}`;
}

/** What the odd rule of a fight stands under. */
export const ODD = 'Odd rule';

/** What the player knows of a hex. If a fight is on there, its odd rule comes first. */
export function hexInfo(c: Campaign, at: Hex, shipById: (id: string) => ShipConfig | undefined): HexInfo {
  const info = knownOf(c, at, shipById),
    on = !!c.state.fight && sameHex(at, c.state.ark);
  return {
    ...info,
    ...(on ? fightShips(c, shipById) : {}),
    facts: [...(on ? oddFacts(c) : []), ...signalFacts(c, at), ...spaceFacts(c, at), ...info.facts],
  };
}

/** Who is in the fight that is on, and how many fight at a time: known by then, whoever else is at that hex. (The flagship's panel has its ships.) */
function fightShips(
  c: Campaign,
  shipById: (id: string) => ShipConfig | undefined,
): Pick<HexInfo, 'ships' | 'atOnce'> | undefined {
  const { fight } = c;
  if (!fight || c.state.fight === 'flagship') return undefined;
  const theirs = fight.teamFleets[1],
    seats = fight.seats.filter((s) => !s.empty),
    fly = (side: number) => seats.filter((s) => s.side === side).length;
  return {
    ships: theirs.flatMap((s) => shipById(s.id) ?? []),
    atOnce: undefined,
    ...atOnce(c, c.state.ark, theirs.length, fly(1), fly(0)),
  };
}

/** The odd rule of the fight that is on. */
function oddFacts(c: Campaign): [string, string][] {
  const odd = oddityOf(c);
  return odd ? [[ODD, `${odd.name}. ${odd.text}`]] : [];
}

function signalFacts(c: Campaign, at: Hex): [string, string][] {
  const tracked = questsOf(c).filter((q) => q.signal),
    told = tracked.flatMap((q) => {
      const said = signalFrom(c, q, at),
        whose = tracked.length > 1 ? `${cardOf(c, q.id).name}: ` : '';
      return said ? [`${whose}${said}`] : [];
    });
  return told.length ? [[SIGNAL, told.join('. ')]] : [];
}

/** What the readings for a quest say of a hex: how far from there one heard it, or that it could come from there. Null if neither. */
function signalFrom(c: Campaign, q: QuestState, at: Hex): string | null {
  const heard = q.readings!.find((r) => sameHex(r, at));
  if (heard) return `${hexesText(heard.away)} away from here`;
  const hexes = couldBe(c, q);
  if (!hexes.some((h) => sameHex(h, at))) return null;
  if (hexes.length === 1) return 'it has to come from here';
  return `it could come from here, or from ${hexesText(hexes.length - 1).replace(/ /, ' other ')}`;
}

/** Whose space a hex is in, once it is seen. */
function spaceFacts(c: Campaign, at: Hex): [string, string][] {
  const owner = c.isSeen(at) ? ownerOf(c, at) : undefined;
  return owner
    ? [[sameHex(owner.home, at) ? 'Homeworld of' : 'Space of', inSentence(factionCard(c, owner.id).name)]]
    : [];
}

/** What the next ship of a faction takes, in a few words. */
export function nextShipText(c: Campaign, f: FactionState): string {
  const next = nextStep(c, f);
  if (!next) return 'They have shared all they will.';
  const short = !hasReached(f, next),
    home = next.home && !holdsHome(c, f);
  if (!short && !home) return 'They will share a ship with you now.';
  return `They share a ${next.size} ship ${[short && `at ${next.trust} trust`, home && `once ${f.freed ? 'you hold their homeworld again' : 'their homeworld is free'}`].filter(Boolean).join(', ')}.`;
}

/** What there is to choose from a faction, and what comes of it. */
export const pickText = ({ joins }: ShipPick): string =>
  joins
    ? 'The one you choose joins your fleet with a full crew, and you can build more like it.'
    : 'You can build the one you choose from now on.';

/** A faction's name within a sentence: "the Brood". */
export const inSentence = (name: string): string => name.replace(/^The /, 'the ');

/** How to earn trust. */
export function trustText({
  rules: {
    factions: {
      trust: { fight, quest, home },
    },
  },
}: Campaign): string {
  return `Win fights in their space (+${fight}), finish calls for help heard there (+${quest}) and free their homeworld (+${home}).`;
}

/** What there is at a hex, as far as the player knows. */
function knownOf(c: Campaign, at: Hex, shipById: (id: string) => ShipConfig | undefined): HexInfo {
  const { state } = c,
    place = c.placeAt(at),
    seen = c.isSeen(at);
  if (caughtBy(c) && sameHex(at, state.ark)) return caughtInfo(c, at);
  const caught = state.fight === 'flagship' && !sameHex(state.ark, state.flagship) && sameHex(at, state.ark);
  if (caught || sameHex(at, state.flagship)) return flagshipInfo(c, at, caught, shipById);
  const quest = questsOf(c).find((q) => hasSpot(q) && sameHex(q.at, at));
  // (Ships that are on its hex come first from afar, and once the ark is there what there is to do.)
  if (quest && (!(place && seen) || sameHex(at, state.ark))) return questInfo(c, quest, at, shipById);
  if (place?.quest && seen && c.isKnown(place)) return callInfo(c, place.quest, at, shipById);
  if (place && seen) return placeInfo(c, place, shipById);
  if (place && c.isNoticed(place))
    return { title: 'A signal', text: 'Something is out there. Move closer to see what.', facts: [], ships: [] };
  if (seen && c.terrainAt(at).length) return terrainInfo(c, at);
  return seen
    ? { title: 'Empty space', text: 'Nothing here but starlight.', facts: [], ships: [] }
    : { title: 'Unexplored', text: 'Nobody aboard has been here.', facts: [], ships: [] };
}

/** A hex with nothing but terrain in it. */
function terrainInfo(c: Campaign, at: Hex): HexInfo {
  const [{ name, description }, ...others] = kindsAt(c, at);
  return {
    title: name,
    text: description,
    ships: [],
    facts: [...goingFacts(c, at), ...others.map((t): [string, string] => [t.name, t.description])],
  };
}

/** The ships of these ids that there are. */
const shipsNamed = (ids: string[], shipById: (id: string) => ShipConfig | undefined): ShipConfig[] =>
  ids.flatMap((id) => shipById(id) ?? []);

/** The hex where ships have caught the ark. */
const caughtInfo = (c: Campaign, at: Hex): HexInfo => ({
  title: 'Caught!',
  text: 'These ships have caught the ark. Beat them, and the turn is yours.',
  facts: terrainFacts(c, at),
  ships: [] /* (hexInfo has them) */,
});

/** The hex of the flagship, or where it has caught the ark. */
function flagshipInfo(
  c: Campaign,
  at: Hex,
  caught: boolean,
  shipById: (id: string) => ShipConfig | undefined,
): HexInfo {
  const { flagship, hunter } = c,
    { escorts, rebels } = c,
    weak = c.state.places.filter((p) => c.weakens(p)),
    held = weak.filter((p) => p.held).length;
  return {
    title: caught ? 'Caught!' : 'The flagship',
    text: flagshipWords(c, caught, escorts.length > 0),
    facts: [
      ...(hunter && !caught ? headedFacts(c, hunter) : []),
      ['Crew', String(flagship.crew)],
      ['Energy', String(Math.round(flagship.energy.max))],
      ...(weak.length ? [['Weakened by', `${held} of ${weak.length} worlds`] as [string, string]] : []),
      ...(rebels.length ? [['On your side', counted(rebels.length, 'rebel ship')] as [string, string]] : []),
      ...terrainFacts(c, at),
    ],
    ships: [flagship, ...shipsNamed(escorts, shipById)] as ShipConfig[],
    ...atOnce(c, at, 1 + escorts.length, MOST_LAUNCHES),
  };
}

/** What the panel says of the flagship. `caught`: it has caught the ark. */
function flagshipWords(c: Campaign, caught: boolean, escorted: boolean): string {
  const shield = escorted ? ' Its shield holds until its escorts are beaten.' : '';
  if (caught) return `The flagship has caught the ark. Beat it, and the galaxy is free.${shield}`;
  if (c.hunter) return `It has left home, and it hunts the ark. Beat it, and the galaxy is free.${shield}`;
  if (c.hunted)
    return `The alarm is full: it leaves home to hunt the ark as this turn ends. Beat it, and the galaxy is free.${shield}`;
  return `Beat it, and the galaxy is free. When the alarm is full, it comes for you.${shield}`;
}

/** A hex where a quest of the player's goes on. */
function questInfo(c: Campaign, quest: QuestState, at: Hex, shipById: (id: string) => ShipConfig | undefined): HexInfo {
  const place = c.placeAt(at),
    there = place && c.isSeen(at) ? place : null,
    { text, fight, choose: endings } = stepOf(c, quest);
  return {
    title: cardOf(c, quest.id).name,
    text: questText(c, quest, text),
    quest: true,
    facts: [
      ...roundFacts(c, quest),
      ...(endings ?? []).map((e): [string, string] => [questText(c, quest, e.name), questText(c, quest, e.text)]),
      ...(there && !there.held ? [...workFacts(c, there), ...alarmFacts(c, there)] : []),
      ...terrainFacts(c, at),
    ],
    ships: shipsNamed(
      [...(fight?.ship ? [quest.ship!] : []), ...(quest.guards ?? []), ...(there ? guardsOf(c, there) : [])],
      shipById,
    ),
    ...questAtOnce(c, quest, at, there),
  };
}

/** How many fight at a time for a quest at a hex. `there`: the place there, if its guards are to be seen. Nothing if they and the quest's foes are of two fights. */
function questAtOnce(c: Campaign, quest: QuestState, at: Hex, there: Place | null): Pick<HexInfo, 'atOnce'> {
  const { fight } = stepOf(c, quest),
    foes = (fight?.ship ? 1 : 0) + (quest.guards?.length ?? 0),
    others = there ? guardsOf(c, there).length : 0; // (who are of another fight)
  if (!others) return atOnce(c, at, foes, undefined, fight?.fly ? 1 : undefined);
  return foes ? {} : guardsAtOnce(c, there!);
}

/** A hex where somebody calls for help. */
function callInfo(
  c: Campaign,
  call: NonNullable<Place['quest']>,
  at: Hex,
  shipById: (id: string) => ShipConfig | undefined,
): HexInfo {
  const { name, text, turns } = cardOf(c, call.id);
  return {
    title: name,
    text: questText(c, call, text),
    facts: [['Time', turnsText(turns)], ...terrainFacts(c, at)],
    quest: true,
    ships: shipsNamed(call.ship ? [call.ship] : [], shipById),
  };
}

/** A place that is in sight. What there is to do there is known once the ark has been. */
function placeInfo(c: Campaign, place: Place, shipById: (id: string) => ShipConfig | undefined): HexInfo {
  if (place.held) return heldInfo(c, place, shipById);
  const kind = c.kindOf(place);
  if (!c.isKnown(place))
    return {
      title: place.name,
      text: kind.fromAfar ?? 'Nobody aboard knows what is there to find.',
      facts: [...headedFacts(c, place), ...fightFacts(c, place), ...terrainFacts(c, place)],
      ships: shipsNamed(guardsOf(c, place), shipById),
      ...guardsAtOnce(c, place),
    };
  const each = goodsText(kind.eachTurn ?? {});
  return {
    title: place.name,
    text: kind.description,
    facts: [
      ...workFacts(c, place),
      ...fightFacts(c, place),
      ...hearsFacts(c, place),
      ...alarmFacts(c, place),
      ...(each ? [['Then every turn', each] as [string, string]] : []),
      ...terrainFacts(c, place),
    ],
    ships: shipsNamed(guardsOf(c, place), shipById),
    ...guardsAtOnce(c, place),
  };
}

/** A place that the player holds. */
function heldInfo(c: Campaign, place: Place, shipById: (id: string) => ShipConfig | undefined): HexInfo {
  const each = goodsText(c.kindOf(place).eachTurn ?? {}),
    [raider] = raidersOf(c, place);
  return {
    title: place.name,
    text: raider
      ? `Yours, but raiders get here in ${turnsText(turnsOf(c, raider))}. Meet them, or be here with your fleet.`
      : 'Yours.',
    facts: [
      ...(each ? [['Every turn', each] as [string, string]] : []),
      ...hearsFacts(c, place),
      ...terrainFacts(c, place),
    ],
    ships: raider ? shipsNamed(guardsOf(c, raider), shipById) : [],
    ...(raider ? guardsAtOnce(c, raider, place) : {}),
  };
}

/** What there is to know about the fight for a place besides who is there. */
const fightFacts = (c: Campaign, place: Place): [string, string][] => [
  ...unseenFacts(c, place),
  ...duelFacts(c, place),
  ...crewFacts(c, place),
  ...trialFacts(c, place),
  ...convoyFacts(c, place),
  ...tugFacts(c, place),
  ...platformFacts(c, place),
];

/** That the guards of a place can be surprised, as a fact for the panel. */
function unseenFacts(c: Campaign, place: Place): [string, string][] {
  const { options } = c.kindOf(place);
  return guardedOptions(c, place).some((i) => options[i].guards && surprise(c, place, i))
    ? [['Unseen', "They don't know that you are here. The first of them start short of crew."]]
    : [];
}

/** That only one ship flies against the guards of a place, as a fact for the panel. */
function duelFacts(c: Campaign, place: Place): [string, string][] {
  const { options } = c.kindOf(place);
  return options.some(
    (_, i) => c.isDuel(place, i) && !guardedByCaptain(c, place, i) && !c.isTrial(place, i) && surelyGuarded(options, i),
  )
    ? [['A duel', 'Only the first ship of your fleet flies.']]
    : [];
}

/** That the guards of a place have more or less crew than usual, as a fact for the panel. A captain that the player knows of says so themselves. */
function crewFacts(c: Campaign, place: Place): [string, string][] {
  const { options } = c.kindOf(place),
    crew = guardedOptions(c, place)
      .map((i) => options[i].guards)
      .find((g) => g?.multiply?.crew)?.multiply!.crew;
  return crew && !(captainOf(c, place) && c.isKnown(place))
    ? [['Its crew', crew < 1 ? 'fewer than usual' : `${crew} times as many as usual`]]
    : [];
}

/** What a trial is about, as a fact for the panel. */
function trialFacts(c: Campaign, place: Place): [string, string][] {
  const [id] = place.guards[trialOf(c, place)] ?? [],
    ship = c.ships.find((s) => s.id === id);
  return ship ? [['A duel', `You are lent the ${ship.name}, and so are they. None of your ships is at stake.`]] : [];
}

/** The transports of a convoy, as a fact for the panel. */
function convoyFacts(c: Campaign, place: Place): [string, string][] {
  const { transports } = c.kindOf(place).options.find((o) => o.guards?.convoy)?.guards!.convoy ?? {};
  return transports
    ? [
        [
          'Convoy',
          `${counted(transports, 'unarmed transport')}. Beating the escort doesn't stop ${transports === 1 ? 'it' : 'them'}: shoot out the engines.`,
        ],
      ]
    : [];
}

/** How to win a wreck that is fought over, as a fact for the panel. */
const tugFacts = (c: Campaign, place: Place): [string, string][] => {
  const { options } = c.kindOf(place),
    towed = guardedOptions(c, place).some((i) => {
      const { guards } = options[i];
      return guards?.tug && !guards.holdOut && !guards.convoy;
    });
  return towed
    ? [
        [
          'Tug of war',
          'Whoever tows the wreck through their gate has it. Heavy ships tow best, and beating the others wins too.',
        ],
      ]
    : [];
};

/** The platforms and mines that circle a place, as facts for the panel. */
function platformFacts(c: Campaign, place: Place): [string, string][] {
  const { options } = c.kindOf(place),
    guarded = guardedOptions(c, place),
    most = (what: 'platforms' | 'mines') => Math.max(0, ...guarded.map((i) => options[i].guards?.[what] ?? 0)),
    n = most('platforms');
  const mines: [string, string][] = most('mines')
    ? [
        [
          'Minefield',
          'Mines circle the planet, and blow up on anyone who comes close, the Dominion too. Shoot them from afar.',
        ],
      ]
    : [];
  return n
    ? [
        ...mines,
        [
          'Defenses',
          `${counted(n, 'beam platform')}. ${n === 1 ? 'It aims' : 'They aim'} before ${n === 1 ? 'it fires' : 'they fire'}: get out of the line.`,
        ],
      ]
    : mines;
}

/** A button of the map: `run` is what it does to the campaign (CampaignMode.onMap). */
export interface MapAction {
  id: string;
  label: string;
  /** Leads to a fight, at once. */
  fights?: boolean;
  /** Opens this list, and does nothing to the campaign (CampaignMode.doOnMap). */
  opens?: 'market' | 'rival';
  run: (c: Campaign) => unknown;
}

/** The fight that was just lost is on again (CampaignMode.takeBack). */
export const TAKE_BACK: MapAction = {
  id: 'take-back',
  label: 'Take back the lost fight',
  fights: true,
  run: (c) => c.takeBack(),
};

const ATTACK: MapAction = {
  id: 'flagship',
  label: 'Attack the flagship',
  fights: true,
  run: (c) => c.attackFlagship(),
};

/** What can be done about this hex now. The first is what Space does. `probing`: the player is picking a way for a probe. */
export function actionsAt(c: Campaign, at: Hex, { probing = false }: { probing?: boolean } = {}): MapAction[] {
  const { state } = c,
    here = sameHex(at, state.ark);
  if (state.over) return [];
  if (state.fight)
    return [{ id: 'fight', label: caughtBy(c) ? 'Fight them off' : 'Start the fight', fights: true, run: () => null }];
  if (probing)
    return here || !c.canProbe
      ? []
      : [{ id: 'probe', label: 'Send it this way', run: (x) => x.sendProbe(x.probeTo(at)) }];
  const foes = c.knownFoesAt(at);
  if (c.canMove(at)) return [moveAction(c, at, foes)];
  if (c.canJump(at)) return [jumpAction(at, foes)];
  if (!here) return [];
  return [
    ...questsHere(c).flatMap((q) => questActions(c, q)),
    ...(c.canAttackFlagship && state.fleet.length ? [ATTACK] : []),
    ...c.options.flatMap((o, i) => optionActions(c, o, i)),
    ...marketActions(c),
    ...wayThroughActions(c),
    ...readingActions(c), // (after the way through, which it would close: it is the ark's work for the turn)
    ...(c.canTakeBack ? [TAKE_BACK] : []),
  ];
}

/** The ark moves to a hex. `foes`: who the player knows it meets there. */
function moveAction(c: Campaign, at: Hex, foes: Place | 'flagship' | undefined): MapAction {
  return { id: 'move', label: moveLabel(c, foes), fights: !!foes, run: (x) => x.move(at) };
}
function moveLabel(c: Campaign, foes: Place | 'flagship' | undefined): string {
  if (foes === 'flagship') return ATTACK.label;
  return foes ? c.kindOf(foes).options.find((_, i) => foes.guards[i].length)!.name : 'Move here';
}

/** The ark jumps to a hex. */
function jumpAction(at: Hex, foes: Place | 'flagship' | undefined): MapAction {
  return { id: 'jump', label: jumpLabel(foes), fights: !!foes, run: (x) => x.jump(at) };
}
function jumpLabel(foes: Place | 'flagship' | undefined): string {
  if (foes === 'flagship') return 'Jump in and attack the flagship';
  return foes ? 'Jump in and fight' : 'Jump here';
}

/** The button for an option of the place where the ark is, if there is one to press. */
function optionActions(c: Campaign, o: CampaignOption, i: number): MapAction[] {
  if (o.trades) return shipTrade(c) ? [{ id: 'trade-ships', label: o.name, opens: 'rival', run: () => null }] : [];
  if (isShut(c, o, i)) return [];
  const fights = surelyGuarded(c.options, i) && c.here!.guards[i].length > 0;
  return [{ id: `option-${i}`, label: o.name, fights, run: (x) => x.act(i) }];
}

/** Is an option of the place where the ark is out of the question? (The market has a button of its own.) */
const isShut = (c: Campaign, o: CampaignOption, i: number) =>
  c.needsShips(i) ||
  nothingLeft(c, c.here!, i) ||
  nothingToTell(c, o) ||
  o.market ||
  (o.quest && (!c.here!.quest || handsFull(c)));

/** The button that opens the market where the ark is. */
function marketActions(c: Campaign): MapAction[] {
  if (!marketOf(c)) return [];
  const { name } = c.kindOf(c.here!).options.find((o) => o.market)!;
  return [{ id: 'trade', label: name, opens: 'market', run: () => null }];
}

/** The button for the gate or the black hole where the ark is. */
function wayThroughActions(c: Campaign): MapAction[] {
  if (!c.exit) return [];
  const label = c.exit.through === 'gate' ? 'Go through the gate' : 'Go back through';
  return [{ id: 'through', label, run: (x) => x.goThrough() }];
}

/** The buttons for the signals that the ark can take a reading of where it is. */
function readingActions(c: Campaign): MapAction[] {
  const several = questsOf(c).filter((one) => one.signal).length > 1;
  return canHear(c).map(
    (q): MapAction => ({
      id: `read-${q.id}`,
      label: several ? `Take a reading: ${cardOf(c, q.id).name}` : 'Take a reading',
      run: (x) => takeReading(x, q),
    }),
  );
}

/** How far a fight of several rounds is, and how the ship is that flies them. */
function roundFacts(c: Campaign, q: QuestState): [string, string][] {
  const of = roundsOf(c, q),
    ship = q.entered ?? c.state.fleet[0]; // (which is the one that is in it, while the fight is on)
  if (of === 1) return [];
  return [
    ['Round', `${(q.won ?? 0) + 1} of ${of}`],
    ...(ship ? [[q.won ? 'Your ship' : 'You enter', enteredText(c, ship)] as [string, string]] : []),
  ];
}
export const enteredText = (c: Campaign, ship: FleetShip): string =>
  `${theShip(ship.name, shipName(c, ship.id))}, ${ship.crew} of ${c.builtAs(ship).crew} crew`;

const shipName = (c: Campaign, id: string): string => c.ships.find((s) => s.id === id)!.name;
/** A ship within a sentence, with its ace's name if it has one. */
const theShip = (ace: string | undefined, kind: string): string => `${ace ? `${ace}, the ` : 'the '}${kind}`;

/** What can be done for a quest where the ark is. */
function questActions(c: Campaign, q: QuestState): MapAction[] {
  const { fight, give, lend: turns, choose: endings } = stepOf(c, q);
  if (fight) return fightActions(c, q, fight);
  if (give) return giveActions(c, q, give);
  if (turns) return lendActions(c, q);
  return (endings ?? []).map((e, i) => ({
    id: `quest-${q.id}-${i}`,
    label: questText(c, q, e.name),
    run: (x) => choose(x, q, i),
  }));
}

/** To fight for a quest, and to walk away from its rounds. */
function fightActions(
  c: Campaign,
  q: QuestState,
  fight: NonNullable<CampaignQuest['steps'][number]['fight']>,
): MapAction[] {
  return [
    ...(mayFight(c, q)
      ? [
          {
            id: `quest-${q.id}`,
            label: questText(c, q, fight.name),
            fights: hasFoes(c, q),
            run: (x: Campaign) => x.fightFor(q),
          },
        ]
      : []),
    ...(q.entered && c.canDoQuests
      ? [{ id: `leave-${q.id}`, label: 'Walk away with your ship', run: (x: Campaign) => walkAway(x, q) }]
      : []),
  ];
}

/** To hand over what a quest asks for. */
function giveActions(
  c: Campaign,
  q: QuestState,
  give: NonNullable<CampaignQuest['steps'][number]['give']>,
): MapAction[] {
  if (!mayGive(c, q)) return [];
  const label = `${questText(c, q, give.name)}${goodsText(give) && ` (${goodsText(give)})`}`;
  return [{ id: `quest-${q.id}`, label, run: (x) => giveFor(x, q) ?? true }];
}

/** To lend a quest one of the kinds of ship in the fleet. */
function lendActions(c: Campaign, q: QuestState): MapAction[] {
  if (!mayLend(c)) return [];
  return [...new Set(c.state.fleet.map((s) => s.id))].reverse().map((id) => ({
    id: `lend-${id}`,
    label: `Lend ${theShip(toLend(c, id)?.name, shipName(c, id))}`,
    run: (x) => lend(x, q, id),
  }));
}

/** What something at the market is called, and what it is. */
export function lotText(
  c: Campaign,
  { gives: { blueprint, probes, ...goods } }: Lot,
): { name: string; detail: string } {
  const all = listed([
    ...(blueprint ? [shipName(c, blueprint)] : []),
    ...goodsIn(goods),
    ...(probes ? [probesText(probes)] : []),
  ]);
  return {
    name: upperFirst(all),
    detail: [blueprint && 'its blueprint', goods.mods && 'one of a few, for you to pick'].filter(Boolean).join(', '),
  };
}

/** What the player reads over all there is to trade. */
export const marketText = (c: Campaign): string =>
  `Always open, and it takes none of your turn. You have ${goodsText({ metal: c.state.metal, crew: c.state.crew }) || 'nothing left'}.`;
export const newGoodsText = (c: Campaign, next: number): string => `new in ${turnsText(next - c.state.turn)}`;

/** All there is to trade in the ark's market, for a screen reader. */
export function marketNews(c: Campaign): string {
  const {
      stalls: { deal, shop },
      rules: { swaps },
    } = marketOf(c)!,
    one = (lot: Lot) => {
      const { name, detail } = lotText(c, lot);
      return `${name}${detail && `, ${detail},`} for ${goodsText(lot.takes) || 'nothing'}`;
    },
    open = (lot: Lot) => !lot.sold && isOfUse(c, lot);
  const table = onTheTable(c).map((id) => shipName(c, id)),
    wares = shop.filter(open).map(one);
  return [
    marketText(c),
    deal && open(deal) && `Today's deal: ${one(deal)}.`,
    swaps.length > 0 &&
      `Swaps: ${listed(swaps.map(({ gives, takes }) => `${goodsText(gives)} for ${goodsText(takes)}`))}.`,
    table.length > 0 && `Blueprints to swap one of yours for: ${listed(table)}.`,
    wares.length > 0 && `For sale: ${wares.join('; ')}.`,
  ]
    .filter(Boolean)
    .join(' ');
}

export const END_TURN: MapAction = { id: 'end', label: 'End turn', run: (c) => c.endTurn() };
export const mayEndTurn = (c: Campaign): boolean => !c.state.fight && !c.state.over;
/** Could the ark still move this turn, or do something where it is, other than trade? Then ending the turn takes holding the button, so that nobody skips it by mistake. (Not for a probe or a jump that is ready: it still is in the next turn.) */
export const hasWorkLeft = (c: Campaign): boolean =>
  mayEndTurn(c) && (c.reach.size > 0 || actionsAt(c, c.state.ark).some((a) => a.opens !== 'market'));

/** The six ways of a probe, as `Campaign.probeWay` counts them. */
const WAY_NAMES = [
  'to the right',
  'down and to the right',
  'down and to the left',
  'to the left',
  'up and to the left',
  'up and to the right',
];
export const PROBE_TEXT =
  'It flies straight and uncovers every hex it crosses, until it runs into something. Pick one of the six ways on the map.';
/** The way that is picked for a probe, for a screen reader. '' for none yet. */
export const probeWayText = (c: Campaign, at: Hex): string =>
  sameHex(at, c.state.ark) ? '' : `It goes ${WAY_NAMES[c.probeTo(at)]}.`;

/** Why there is no button for a hex, where the player may wonder. */
export function whyNot(c: Campaign, at: Hex): string {
  const { state } = c,
    here = sameHex(at, state.ark);
  const quests = here && c.canDoQuests ? questsHere(c) : [];
  if (here && lacksShipsHere(c, quests)) return 'You have no ships to fight with. Build one first.';
  const poor = quests.find((q) => stepOf(c, q).give && !mayGive(c, q));
  if (poor) return `You need ${goodsText(stepOf(c, poor).give!)} for this.`;
  if (quests.some((q) => stepOf(c, q).lend) && !mayLend(c))
    return "You can't lend your last ship. Build another first.";
  if (c.options.some((o) => o.quest) && c.here!.quest && here && handsFull(c))
    return `You have ${c.rules.quests.carried} quests already, and that is as many as the ark can take on.`;
  if (state.fight || state.over || actionsAt(c, at).length) return '';
  if (state.acted && !c.movesLeft) return 'The ark has done its work for this turn.';
  if (here) return '';
  if (c.isSeen(at) && c.terrainAt(at).some((t) => t.blocks)) return ''; // (which says so)
  if (!state.fleet.length && c.knownFoesAt(at))
    return "You have no ships to fight them with, and the ark can't get past them.";
  if (hexDistance(state.ark, at) <= c.movesLeft) return 'There is no way there that short.';
  if (state.stuck) return 'The ark is among the rocks, and goes no further this turn.';
  return tooFarText(c, at);
}

/** Is there something to do where the ark is that takes a ship, which it doesn't have? `quests`: those that it can do something for there. */
const lacksShipsHere = (c: Campaign, quests: readonly QuestState[]): boolean =>
  (c.canAttackFlagship && !c.state.fleet.length) ||
  (c.options.some((_, i) => c.needsShips(i)) && !quests.some((q) => mayFight(c, q))) ||
  quests.some((q) => lacksShip(c, q));

/** Why the ark can't get as far as a hex this turn, and when it could jump there. */
function tooFarText(c: Campaign, at: Hex): string {
  const { movesLeft, slowed } = c,
    far = movesLeft
      ? `Too far for this turn: the ark can go ${counted(movesLeft, 'more hex', 'more hexes')}.`
      : "The ark can't go any further this turn.",
    slow = slowed ? ` It is slowed down for this turn${slowed.turns > 1 ? ` and ${slowed.turns - 1} more` : ''}.` : '',
    jump = c.jumpWait && c.isSeen(at) ? ` It can jump again in ${turnsText(c.jumpWait)}.` : '';
  return `${far}${slow}${jump}`;
}

const afterArk = (chasers: readonly string[]): string[] => chasers.map((name) => `The ${name} is after the ark!`);

const tenths = (n: number): number => Math.round(n * 10) / 10;

/** What the Dominion does from so much alarm on. */
export interface AlarmStep {
  at: number;
  /** Beside the alarm's bar, before "at 6". */
  who: string;
  /** Once it is reached. */
  now: string;
  /** It has been so since the flagship left home, whatever the alarm. */
  hunt?: boolean;
}
/** All of that, the first to come first. */
export function alarmSteps({ alarm: { max }, raids, patrols }: CampaignConfig): AlarmStep[] {
  const steps: AlarmStep[] = [
    { at: raids.from, who: 'raiders', now: 'From now on the Dominion sends raiders to take back places you hold.' },
    { at: patrols.huntFrom, who: 'patrols', now: 'From now on patrols go where the ark was last seen.', hunt: true },
  ];
  return [
    ...steps.filter((s) => s.at < max).sort((a, b) => a.at - b.at),
    { at: max, who: 'flagship', now: 'It is full: the flagship leaves home to hunt you down.', hunt: true },
  ];
}

/** What comes next as the alarm rises, in few words, as a phone has little room there. */
export function alarmText({ rules, state: { alarm, hunt } }: Campaign): string {
  if (hunt) return 'flagship hunts you';
  const steps = alarmSteps(rules),
    next = steps.find((s) => alarm < s.at);
  return next
    ? `${listed(steps.filter((s) => s.at === next.at).map((s) => s.who))} at ${next.at}`
    : 'flagship sets out';
}

/** What the player hears of the alarm, which was so high `before` they did something. (The end of a turn always raises it a little, which is no news.) */
export function alarmNews(
  { rules, state: { alarm, turn, hunt, over } }: Campaign,
  before: { alarm: number; turn: number },
): string {
  const rise = tenths(alarm - before.alarm),
    ended = turn !== before.turn;
  if (over || alarm <= before.alarm) return '';
  const reached = alarmSteps(rules).filter((s) => s.at > before.alarm && s.at <= alarm && !(hunt && s.hunt));
  return [
    !ended && rise > 0 && `The alarm rises by ${rise}.`,
    ended && reached.length > 0 && `The alarm is at ${Math.floor(alarm)}.`,
    ...reached.map((s) => s.now),
  ]
    .filter(Boolean)
    .join(' ');
}

/** What came of the last thing that was done, or of the turn that ended. '' if nothing worth a word. */
export function outcomeText(
  came: Outcome | DominionNews,
  shipById: (id: string) => ShipConfig | undefined,
  questsAll: readonly CampaignQuest[],
): string {
  const names = (ids: string[]) => shipNames(ids, shipById);
  const said =
    'taken' in came
      ? [...dominionNews(came), came.came && outcomeText(came.came, shipById, questsAll)]
      : [
          ...moveNews(came),
          ...(came.quests ?? []).flatMap((q) => questNews(q, questsAll, shipById)),
          ...afterArk(came.chasers ?? []),
          ...placeNews(came, names),
          ...goodsNews(came, names, shipById),
          ...(came.trust ?? []).map(({ name, by, now }) => `${name}: ${signed(by)} trust, ${now} now.`),
          ...[...new Set(came.toPick)].map((name) => `${name} will share a ship with you: choose which.`),
          ...lossNews(came, names),
          ...aceNews(came, names),
        ];
  return said.filter(Boolean).join(' ');
}

/** Some of them are only said if there is something to say. */
type Said = string | false | 0 | null | undefined;

/** What the Dominion did in its part of a turn. */
const dominionNews = ({ hunt, taken, raids, chasers = [], caught }: DominionNews): Said[] => [
  hunt && 'The alarm is full: the flagship has left home to hunt you down!',
  taken.length > 0 && `The Dominion took ${listed(taken)} back.`,
  ...raids.map(({ place, turns }) => `Raiders are headed for ${place}: ${turnsText(turns)} away.`),
  ...afterArk(chasers),
  caught && (caught === true ? 'Ships of the Dominion have caught the ark!' : `The ${caught} has caught the ark!`),
];

/** What a way takes the ark through. */
const THROUGH: Record<NonNullable<Outcome['through']>, string> = {
  gate: 'The ark came out of the other gate.',
  hole: 'The ark came out of another black hole.',
  jump: 'The ark has jumped.',
};

/** What the ark, or a probe, met with on its way. */
const moveNews = ({ wreckAhead, through, blocked, met, swung, probe }: Outcome): Said[] => [
  wreckAhead && 'Your last ark is out there somewhere, broken. There may be something left in it to save.',
  through && THROUGH[through],
  blocked && `Something was in the ark's way: ${blocked}.`,
  met && (met === true ? "Ships of the Dominion are in the ark's way!" : `The ${met} is in the ark's way!`),
  swung && `The ark swings round the star: ${counted(swung, 'more hex', 'more hexes')} this turn.`,
  probe && `The probe hit something: ${probe}.`,
  probe === null && 'The probe flew off the map, with nothing in its way.',
];

/** What became of those who were at a place. */
const placeNews = (
  { towedOff, rival, trial, told, joined = [], weakened, convoy }: Outcome,
  names: (ids: string[]) => string,
): Said[] => [
  towedOff && `The Dominion has towed ${towedOff} away.`,
  rival && rivalText(rival, names),
  trial && (trial === 'passed' ? 'You passed the trial.' : 'The vault has seen enough, and shuts for good.'),
  told && toldText(told),
  joined.length > 0 && `The ${names(joined)} ${joined.length > 1 ? 'are' : 'is'} yours.`,
  weakened && `Those who guard ${weakened} are short of crew now.`,
  convoy && stoppedText(convoy),
];

/** Somebody has marked places on the player's map. */
const toldText = ({ name, marked, gone }: NonNullable<Outcome['told']>): string =>
  `${name} marked ${marked === 1 ? 'a place' : `${marked} places`} on your map${gone ? ', and flew on' : ''}.`;

/** How many transports of a convoy were stopped. */
function stoppedText({ stopped, of }: NonNullable<Outcome['convoy']>): string {
  if (!stopped) return 'Every transport got away.';
  return `You stopped ${stopped >= of ? 'every transport' : `${stopped} of ${of} transports`}.`;
}

/** What the ark got or gave, and what it has learnt. */
function goodsNews(
  came: Outcome,
  names: (ids: string[]) => string,
  shipById: (id: string) => ShipConfig | undefined,
): Said[] {
  const { metal, crew, probes, swapped, calmed, uncovered, slowed, blueprints, scanned = [], mods, offer } = came,
    goods = goodsText({ metal, crew });
  return [
    goods && `You got ${goods}.`,
    probes && `You got ${probesText(probes)}.`,
    swapped && `The blueprint of the ${names([swapped])} is theirs now.`,
    calmed && `The alarm falls by ${tenths(calmed)}.`,
    uncovered && 'What lies around here is on the map now.',
    slowed && `The ark ${slowText(slowed.moves, slowed.turns)}.`,
    blueprints.length > 0 && `You can now build the ${names(blueprints)}.`,
    scanned.length > 0 && `Scans: ${listed(scanned.map((s) => `${shipById(s.id)?.name ?? s.id} ${scansText(s)}`))}.`,
    mods && 'There is a mod to pick for the ark.',
    offer && 'There is an improvement to choose for one of your blueprints.',
  ];
}

const signed = (n: number): string => `${n > 0 ? '+' : '−'}${Math.abs(n)}`;

/** Who was lost in a fight, and what the ark's mods made of that. */
const lossNews = ({ lost, gone = [], saved, recruits, scrap }: Outcome, names: (ids: string[]) => string): Said[] => [
  lost.length > 0 && `You lost the ${names(lost)}.`,
  gone.length > 0 && `${listed(gone)} won't come home.`,
  saved && `The sick bay saved ${saved} of the crew.`,
  recruits && `${recruits} of the crew you beat joined you.`,
  scrap && `The salvage yard got ${scrap} metal out of your lost ships.`,
];

/** New aces, and those who were found, got home without their ship or have another now. */
function aceNews(
  { aces = [], found, gotOut = [], boarded = [], noShipFor }: Outcome,
  names: (ids: string[]) => string,
): Said[] {
  const hasShip = (name: string) => boarded.some((b) => b.name === name);
  return [
    ...aces.map(({ id, name, wins }) =>
      wins ? `${name} has won ${wins} fights, and gets another perk.` : `The ${names([id])} is an ace now: ${name}.`,
    ),
    found && `${found} was in the wreck, alive.${hasShip(found) ? '' : ' They wait for a ship without an ace.'}`,
    ...gotOut.filter((name) => !hasShip(name)).map((name) => `${name} got home in a pod.`),
    ...boarded.map(
      ({ id, name }) =>
        `${name} ${gotOut.includes(name) ? 'got home in a pod, and ' : ''}flies the ${names([id])} now.`,
    ),
    noShipFor &&
      `${noShipFor === 1 ? 'An ace pilot was' : `${noShipFor} ace pilots were`} aboard, but you have no ship without one.`,
  ];
}

/** The names of these ships (ids), listed. */
const shipNames = (ids: string[], shipById: (id: string) => ShipConfig | undefined): string =>
  listed(ids.map((id) => shipById(id)?.name ?? id));

/** What came of one quest, and the ship that is back from it. Nothing for a quest that these rules don't have. */
function questNews(
  news: QuestNews,
  questsAll: readonly CampaignQuest[],
  shipById: (id: string) => ShipConfig | undefined,
): (string | undefined)[] {
  const { id, how, back, ship, place } = news,
    card = questsAll.find((q) => q.id === id);
  if (!card) return [];
  const said = {
    taken: 'taken on.',
    next: stepNews(news),
    left: 'you walked away.',
    off: 'called off, as the flagship is here.',
    done: 'done.',
    failed: withNames(card.failed, shipById(ship ?? '')?.name, place),
  }[how];
  return [said && `${card.name}: ${said}`, back && `The ${shipNames([back], shipById)} is back.`];
}

/** How far a quest has come by its last step: rounds of a fight won, or a signal heard. '' for any other. */
function stepNews({ rounds, heard }: QuestNews): string {
  if (rounds) return `round ${rounds.won} of ${rounds.of} is won.`;
  if (!heard) return '';
  const from = heard.left === 1 ? 'only one hex' : hexesText(heard.left);
  return `it is ${hexesText(heard.away)} away, and could come from ${from}.`;
}

/** What came of meeting a rival captain. */
function rivalText({ name, how, gave }: RivalNews, names: (ids: string[]) => string): string {
  if (how === 'joined') return `${name} flies for you now, and the ${names([gave!])} is theirs.`;
  return {
    won: `${name} lost, and flies for you now.`,
    lost: `${name} won, and flew on with what is left of your ship.`,
    neither: `Neither ship came home. That was the last of ${name}.`,
  }[how];
}

/** How many ships the ark has, with one that waits for the next round of a quest's, but not those that are lent. */
export const shipsLeft = (c: Campaign): number => c.state.fleet.length + questsOf(c).filter((q) => q.entered).length;

/** The headline of a result, and the line below it. */
interface Headline {
  title: string;
  sub: string;
}

/** How a trial went, for the headline of its result. */
export const trialHeadline = (passed: boolean): Headline => ({
  title: passed ? 'Trial passed' : 'Trial failed',
  sub: 'None of your ships was at stake.',
});

/** How a campaign that is over ended, for the headline of the result. */
export const overHeadline = (over: 'won' | 'lost'): Headline =>
  over === 'won'
    ? { title: 'The galaxy is free!', sub: 'The flagship is beaten.' }
    : { title: 'The ark is lost', sub: 'The flagship finished it.' };

/** What a fight cost a ship, beside its name. */
export const crewLossText = ({ before, after }: CrewLoss): string => `${before} to ${after}`;

/** What the fight of a quest did for it, if it was one. */
export type QuestResult = 'won' | 'failed' | undefined;

/** How a fight went, for the headline of its result. */
export function fightHeadline(c: Campaign, result: FightResult, quest?: QuestResult): Headline {
  const { winner, gotAway, task } = result,
    won = wasWon(result, quest),
    left = `${shipsText(shipsLeft(c))} left.`;
  if (gotAway && !won) return { title: 'You got away', sub: `${left} ${FALLS_BACK}` };
  if (task.kind === 'ward')
    return task.safe
      ? { title: 'It got away safely', sub: left }
      : { title: 'The ship was destroyed', sub: shipsLeft(c) ? `${left} ${FALLS_BACK}` : NONE_LEFT };
  if (task.kind === 'wreck')
    return { title: WRECK_TITLES[task.to], sub: task.to === 'nobody' ? `${left} ${FALLS_BACK}` : left };
  if (task.kind === 'convoy' && task.over) return { title: won ? 'Convoy stopped' : 'The convoy got away', sub: left };
  if (won) return { title: task.kind === 'lasted' ? 'You held out' : 'Fight won', sub: left };
  if (winner === 'nobody' && c.state.fleet.length && task.kind !== 'convoy' && quest !== 'failed')
    return { title: 'Neither came home', sub: left }; // (a duel for a place: nobody guards it any more)
  return {
    title: winner === 'nobody' ? 'Nobody is left' : 'Fight lost',
    sub: shipsLeft(c) ? FALLS_BACK : NONE_LEFT,
  };
}
const FALLS_BACK = 'The ark falls back.',
  NONE_LEFT = 'The ark falls back, without a ship left. Build more.';
/** What became of a wreck that both sides were after, by who got it. */
const WRECK_TITLES: Record<Who, string> = {
  us: 'Towed away',
  them: 'They got the wreck',
  nobody: 'It burned up',
};

/** Is this a fight that the player won? (A quest may ask for something else than to beat the others.) */
export const wasWon = ({ winner }: FightResult, quest?: QuestResult): boolean => quest === 'won' || winner === 'us';

/** What a campaign that is over came to, line by line. `fewestBefore`: see CampaignMode. */
export function recapFacts(c: Campaign, fewestBefore?: number): [string, string][] {
  const { state } = c,
    { turn, places, acesLost = [] } = state;
  const worlds = places.filter((p) => c.kindOf(p).weakens || c.kindOf(p).finalFight),
    aces = aceNames(c),
    trust = trustWon(c),
    beaten = againstFewest(state, fewestBefore);
  return (
    [
      ['Set off as', `${startOf(c.rules, state.start).name}, on ${SKILL_NAMES[state.difficulty ?? 'normal']}`],
      ['Turns', `${turn}${beaten}`],
      ['Fights', String(state.fights)],
      ['Dominion worlds freed', worlds.length && `${worlds.filter((p) => p.held).length} of ${worlds.length}`],
      ['Trust won', listed(trust)],
      ['Quests finished', state.questsDone && String(state.questsDone)],
      ['Ships', `${c.allShips.length} left, ${shipsLost(state)} lost`],
      ['Aces', someOf(aces)],
      ['Aces lost', someOf(acesLost)],
    ] as [string, string | 0 | undefined][]
  ).flatMap(([what, is]) => (is ? [[what, is]] : []));
}

/** The aces of the fleet, with their ships, and those who wait for one. */
const aceNames = (c: Campaign): string[] => [
  ...c.allShips.flatMap((s) => (s.name ? [`${s.name} (${shipName(c, s.id)})`] : [])),
  ...(c.state.waiting ?? []).map((p) => p.name!),
];

/** How far each faction has come to trust the ark, as far as it does. */
const trustWon = (c: Campaign): string[] =>
  factionsOf(c).flatMap((f) => {
    const won = stepsWon(c, f);
    return won ? [`${factionCard(c, f.id).name} ${won} of ${SIZES.length}`] : [];
  });

/** How the turns of a campaign that was won stand against the fewest there were before. '' if there is nothing to stand against. */
function againstFewest({ turn, over }: Campaign['state'], fewestBefore: number | undefined): string {
  if (over !== 'won' || !fewestBefore) return '';
  return turn < fewestBefore ? `, your fewest yet (${fewestBefore} before)` : `. Your fewest is ${fewestBefore}`;
}

/** The most names that a line of the recap has room for. */
const MOST_NAMES = 5;
const someOf = (names: string[]): string =>
  listed(names.length > MOST_NAMES ? [...names.slice(0, MOST_NAMES), `${names.length - MOST_NAMES} more`] : names);

/** The odd rule of the next fight, in words, for a quest that has them. */
export function oddText(c: Campaign): string {
  const odd = oddityOf(c);
  return odd ? `Next fight: ${odd.name}. ${odd.text}` : '';
}

/** What stands over a fight that is about more than beating the others, or that ours are leaving, on a line each. '' in any other, or once it is decided. `here`: who plays on this screen. */
export const holdText = (world: World | null | undefined, here: readonly number[] = [0]): string =>
  [world && world.leaving !== null && wayOutText(world), goalText(world, here)].filter(Boolean).join('\n');

/** How long to last, how a convoy fares, who has the wreck, when the ship to protect can jump, or what to do about the flagship. (Also as ours leave: those that stay can still do it.) */
function goalText(world: World | null | undefined, here: readonly number[]): string {
  const left = world ? secondsToHold(world) : null,
    convoy = world?.convoys[0];
  if (world?.wrecks.length) return world.endTimer === null ? tugText(world, world.wrecks[0], here) : '';
  if (world?.ward) return left === null ? '' : `Jump drive ready in ${Math.ceil(left)} s`;
  if (convoy) return world.held || world.endTimer !== null ? '' : convoyText(convoy);
  if (left === null) return flagshipText(world);
  return left > 0 || !world!.holdOut!.exit ? `Hold out: ${Math.ceil(left)} s` : '';
}

/** How many transports there are left to stop, and how the others fared. (Short: small screens have little room.) */
const convoyText = (convoy: World['convoys'][number]): string =>
  [
    convoy.caught || convoy.away ? `${underWay(convoy)} to stop` : `${counted(convoy.count, 'transport')} to stop`,
    convoy.caught && `${convoy.caught} stopped`,
    convoy.away && `${convoy.away} got away`,
  ]
    .filter(Boolean)
    .join(', ');

/** Who has the wreck, and what to do about it. (Short, as above.) */
function tugText(world: World, h: Wreck, here: readonly number[]): string {
  const tower = towerOf(world, h);
  if (!tower) return world.tug!.falls ? 'Hook the ship before it falls' : 'Fly to the wreck to hook it';
  if (tower.side !== 0) return 'They have the wreck: stop them';
  return here.includes(tower.player) ? 'Tow it into your gate' : 'Your side tows it: cover them';
}

/** How long it is until the way out opens, and then how many ships still have to fly into it. (Short, for the room between a phone's buttons.) */
function wayOutText(world: World): string {
  const gate = wayOutOf(world, world.leaving!),
    here = stillHere(world);
  if (!gate || !here || world.endTimer !== null) return '';
  return gate.t > 0 ? `Gate opens in ${Math.ceil(gate.t)} s` : `Into the gate: ${here} to go`;
}

/** What to do about the flagship in this phase of its fight, if it is there. */
function flagshipText(world: World | null | undefined): string {
  const boss = world?.ships.find((s) => s.flagship);
  if (!world || !boss?.alive || world.endTimer !== null) return '';
  const { phase } = boss.flagship!,
    escorts = escortsLeft(world, boss);
  return [
    '',
    `Shielded: beat its ${escorts === 1 ? 'last escort' : `${escorts} escorts`}`,
    'Shield down: shoot it apart',
    "Desperate: don't get rammed",
  ][phase === 1 && !escorts ? 2 : phase]; // (the last escort can go before the flagship has noticed)
}

/**
 * What the card of a ship shows: its stats, and a line over them. `own`: it is one of the ark's, as the ark builds it, and
 * perhaps which one of the fleet. In the campaign the larger ships are stronger, whoever has them. Null if there is no such ship.
 */
export function shipCard(
  {
    mode,
    config: { ships, campaign: rules },
    campaign: { run, kept },
  }: {
    mode: Mode;
    config: { ships: readonly ShipConfig[]; campaign: CampaignConfig };
    campaign: { run: Campaign | null; kept: Campaign | null };
  },
  id: string,
  own?: string,
): { ship: ShipConfig; top: string[] } | null {
  const plain = ships.find((s) => s.id === id),
    ark = own === undefined ? null : (run ?? kept);
  if (!plain) return null;
  const at = ark?.state.fleet[Number(own || NaN)],
    one = at?.id === id ? at : undefined,
    size = mode === 'campaign' ? sizeText(rules, id) : '';
  if (!ark) return { ship: mode === 'campaign' ? sized(rules, plain) : plain, top: size ? [size] : [] };
  const ship = one ? ark.builtAs(one) : ark.builtOf(id);
  return {
    ship,
    top: [
      size,
      one?.name ? plain.name : '',
      ...(one ? ark.perksOf(one) : []).map((p) => p.name),
      ...ark.improvementsOf(id).map((i) => i.name),
    ].filter(Boolean),
  };
}

/** What the campaign is about, on the menu, where it has the room of the other modes' words: two lines. */
export const CAMPAIGN_INTRO =
  'Lead an ark ship through a galaxy that the Dominion holds, turn by turn. Build a fleet from the ships you beat, and destroy the flagship before it comes for you. How to play tells you more.';
