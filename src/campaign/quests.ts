// The campaign's quests: short jobs that a call for help on the map leads to, each a card in config/campaign.json
// (quests.list) of up to three steps. Here is what becomes of the cards the player has taken on, which are in the
// campaign's state; `Campaign` (src/campaign/campaign.ts) has the map and the fleet, and asks here, as do the fights (src/campaign/campaign-fight.ts).
//
// A step is of one kind: `go` to a hex, or to terrain of a kind, or `track` down one that isn't on the map, which are over on arrival; `give` something, `fight`, `lend` a ship or `choose` an ending,
// all at the hex where the quest is (a fight may be several `rounds`, for one ship that stays there between them); `hold` on to something for some turns, wherever the ark goes. After the last step comes what the card `gives`. To add a kind: `CampaignStep`
// (src/config/campaign-types.ts), then what the type check asks for, its buttons among them (`STEP_ACTIONS` in src/campaign/map-actions.ts), and what begins and ends it here.

import { hexDistance, sameHex, type Hex } from '../maths/hex.ts';
import { hasModsToOffer } from './ark-mods.ts';
import { helped, ownerOf } from './factions.ts';
import { makeRng, shuffled } from '../maths/util.ts';
import type { Campaign, FleetShip, Outcome, Place } from './campaign.ts';
import type {
  CampaignGift,
  CampaignGuards,
  CampaignOddity,
  CampaignPlace,
  CampaignQuest,
  CampaignStep,
} from '../config/campaign-types.ts';
import type { FittedShip } from '../config/types.ts';
import { gifts, isSolid, kindsOf, speaksOfShip } from '../config/campaign-rules.ts';
import { hasRoomToImprove } from './blueprints.ts';
import { builtOf, bunksOf, shipsToLearn } from './fleet.ts';

/** A quest that somebody calls for. */
export interface Call {
  /** Which of the config's quests it is. */
  id: string;
  /** The ship (id) that it is about. */
  ship?: string;
  /** The place that it is about. */
  target?: Hex;
}

/** A quest that the player has taken on. */
export interface QuestState extends Call {
  /** Which of its steps is next. */
  step: number;
  /** Where that step is done. */
  at: Hex;
  /** The faction (id) in whose space it was called for. */
  from?: string;
  /** The turn in which it was taken on. (Campaigns kept by older releases don't have it.) */
  taken?: number;
  /** The last turn for it. */
  until: number;
  /** The crew that this ship has, if it isn't all. */
  crew?: number;
  /** The ships (ids) to beat in the step that is next. */
  guards?: string[];
  /** The ship that is lent, and the turn in which it comes back. */
  lent?: FleetShip & { back: number };
  /** How many rounds of this step's fight have been won, and the ship that is in it: not in the fleet between rounds, so that nobody can mend it. */
  won?: number;
  entered?: FleetShip;
  /** The hex to track down, how far it was from where the ark has taken readings, and where else the ark has been without finding it. */
  signal?: Hex;
  readings?: Reading[];
  tried?: Hex[];
  /** The turn until which what was found has to be kept. */
  keepUntil?: number;
}

/** How many hexes away a signal comes from, as heard from this hex. */
export interface Reading extends Hex {
  away: number;
}

/** What became of a quest, for the player to read. */
export interface QuestNews {
  id: string;
  /** `taken` on, on to its `next` step, or over: `done`, `failed`, `left` by the player, or `off` as its ship is needed against the flagship. */
  how: 'taken' | 'next' | 'done' | 'failed' | 'left' | 'off';
  /** The ship (id) that is back from it. */
  back?: string;
  /** The ship (id) that it was about. */
  ship?: string;
  /** The name of the place that it was about. */
  place?: string;
  /** How many rounds of its fight are won, of how many. */
  rounds?: { won: number; of: number };
  /** How far away its signal is, and how many hexes that leaves. */
  heard?: { away: number; left: number };
}

/** Sets the draws of quests apart from the campaign's others. */
const QUEST_SEED = 0x5e7;
/** The same for the order of odd rules. */
const ODD_SEED = 0x0dd;

export const cardOf = (c: Campaign, id: string): CampaignQuest => c.rules.quests.list.find((q) => q.id === id)!;
/** The step that is next. */
export const stepOf = (c: Campaign, q: QuestState): CampaignStep => cardOf(c, q.id).steps[q.step];
export const questsOf = (c: Campaign): readonly QuestState[] => c.state.quests ?? [];
/** The player has as many quests as they may. */
export const handsFull = (c: Campaign): boolean => questsOf(c).length >= c.rules.quests.carried;
/** The quests that something can be done for where the ark is now. */
export const questsHere = (c: Campaign): QuestState[] =>
  questsOf(c).filter((q) => hasSpot(q) && !stepOf(c, q).go && sameHex(q.at, c.state.ark));
/** Is there a hex on the map where it goes on? Not while a ship is away for it, while it is only a matter of time, or while nobody knows where. */
export const hasSpot = (q: QuestState): boolean => !q.lent && q.keepUntil === undefined && !q.signal;

/** What to look at on the map for a quest: the hex where it goes on, also while a ship is away for it, or the ark, for what is aboard. For a signal, the nearest hex that it could come from. */
export function lookAt(c: Campaign, q: QuestState): Hex {
  const { ark } = c.state;
  if (q.signal) return couldBe(c, q).sort((a, b) => hexDistance(a, ark) - hexDistance(b, ark))[0];
  return q.keepUntil === undefined ? q.at : ark;
}

/** Does one of the quests make fights odd? */
export const hasOdd = (c: Campaign): boolean => questsOf(c).some((q) => cardOf(c, q.id).odd);

/** The odd rule of the fight that is on, or of the next one. Null if there is no quest that makes them odd. They take turns, in an order that is this campaign's own. */
export function oddityOf(c: Campaign): CampaignOddity | null {
  const { seed, fight, fights, odd } = c.state,
    { oddities } = c.rules.quests;
  if (!oddities.length || !(hasOdd(c) || (fight && odd))) return null;
  return shuffled(oddities, makeRng((seed ^ ODD_SEED) >>> 0))[(fight ? fights - 1 : fights) % oddities.length];
}

/** Could a quest weaken this place: can it be taken, and does it still have guards? */
const canWeaken = (c: Campaign, p: Place): boolean =>
  !p.ours && !p.weak && c.kindOf(p).options.some((o, i) => o.holds && p.guards[i].length > 0);

/** The place that a quest can weaken: the nearest there is. */
function targetOf(c: Campaign): Place | undefined {
  const { ark, places } = c.state;
  return places.filter((p) => canWeaken(c, p)).sort((a, b) => hexDistance(a, ark) - hexDistance(b, ark))[0];
}

/** The hexes with terrain of this kind, the nearest to the ark first. */
const hexesWith = (c: Campaign, terrain: string): Hex[] =>
  c.terrain
    .filter((t) => t.kind === terrain)
    .flatMap((t) => t.hexes)
    .sort((a, b) => hexDistance(a, c.state.ark) - hexDistance(b, c.state.ark));

/** Is there still a mod to win, a ship to learn, or a blueprint with room for a rare improvement, if that is what a quest gives? */
const hasPrize = (c: Campaign, card: CampaignQuest): boolean => {
  const given = gifts(card);
  return (
    (!given.some((g) => g.mods) || hasModsToOffer(c)) &&
    (!given.some((g) => g.blueprints) || shipsToLearn(c).length > 0) &&
    (!given.some((g) => g.rareImprovements) || hasRoomToImprove(c))
  );
};

/** Does this quest weaken a place? */
const needsTarget = (card: CampaignQuest): boolean => gifts(card).some((g) => g.weakens);

/** The quest that a call the ark has just come to is about: one that nobody has called for yet. Undefined if there is none left. */
export function rollQuest(c: Campaign): Call | undefined {
  const { state, rules } = c,
    used = [...(state.called ?? []), ...state.places.map((p) => p.quest?.id)];
  const card = c.shuffle(
    rules.quests.list.filter(
      (q) => !used.includes(q.id) && cardOf(c, q.id) === q /* not a second one of that id */ && makesSense(c, q),
    ),
    QUEST_SEED,
  )[0];
  if (!card) return undefined;
  const ship = rollShip(c, card),
    target = needsTarget(card) ? targetOf(c) : undefined;
  return {
    id: card.id,
    ...(ship ? { ship } : {}),
    ...(target ? { target: { row: target.row, col: target.col } } : {}),
  };
}

/** Could this quest be taken on now, as far as what it is about goes? */
const makesSense = (c: Campaign, card: CampaignQuest): boolean =>
  isWhole(card) &&
  hasTerrain(c, card) &&
  hasShip(c, card) &&
  (!needsTarget(card) || !!targetOf(c)) &&
  hasPrize(c, card);

/** Does this card make sense by itself? If it speaks of a ship it has one, each of its steps is of one kind, and only a fight that one ship flies has rounds. */
const isWhole = (card: CampaignQuest): boolean =>
  (card.ship !== undefined || !speaksOfShip(card)) &&
  card.steps.every((s) => kindsOf(s).length === 1 && (!s.fight?.rounds || s.fight.fly === 'first'));

/** Is there terrain for each step that needs some? For the first one, the nearest has to be as far as it says: any of it ends the step. */
const hasTerrain = (c: Campaign, { steps }: CampaignQuest): boolean =>
  steps.every(({ go }, i) => {
    if (!go?.terrain) return true;
    const [nearest] = hexesWith(c, go.terrain),
      n = nearest && hexDistance(nearest, c.state.ark);
    return !!nearest && (i > 0 || (n >= go.distance[0] && n <= go.distance[1]));
  });

/** Is there a ship of the kind that this quest is about, if it is about one: lost by the ark, or new to it? */
function hasShip(c: Campaign, { ship, score }: CampaignQuest): boolean {
  if (ship === undefined) return true;
  if (ship === 'lost') return !!c.state.wrecked?.length;
  return ship === 'new' ? shipsToLearn(c, score).length > 0 : shipsToLearn(c).some((s) => s.id === ship);
}

/** That ship (id). */
function rollShip(c: Campaign, { ship, score }: CampaignQuest): string | undefined {
  if (ship === 'lost') return c.state.wrecked!.at(-1);
  return ship === 'new' ? c.shuffle(shipsToLearn(c, score), QUEST_SEED)[0].id : ship;
}

/** Is what somebody calls for still to be had, or has the player done without it meanwhile? */
export function stillCalled(c: Campaign, { id, ship, target }: Call): boolean {
  const place = target && c.placeAt(target),
    { blueprints, wrecked = [] } = c.state;
  return (
    (!target || (!!place && canWeaken(c, place))) &&
    hasPrize(c, cardOf(c, id)) &&
    (ship === undefined || (cardOf(c, id).ship === 'lost' ? wrecked.includes(ship) : !blueprints.includes(ship)))
  );
}

/** Take on the quest that is called for at a hex. */
export function takeOn(c: Campaign, call: Call, { row, col }: Hex): void {
  const { state } = c,
    card = cardOf(c, call.id),
    q: QuestState = { ...call, step: 0, at: { row, col }, taken: state.turn, until: state.turn + card.turns },
    from = ownerOf(c, { row, col })?.id;
  if (from) q.from = from;
  (state.called ??= []).push(call.id);
  if (card.ship === 'lost') state.wrecked = state.wrecked!.filter((id) => id !== call.ship);
  if (q.target) c.uncover(q.target);
  (state.quests ??= []).push(q);
  begin(c, q);
}

/** Get the step ready that is next. */
function begin(c: Campaign, q: QuestState): void {
  const { go, track, fight, hold } = stepOf(c, q);
  if (hold) {
    q.keepUntil = c.state.turn + hold;
    q.until += hold; // (the steps after it have the time that was left)
  }
  if (go) {
    q.at = rollSpot(c, q, go);
    if (go.terrain) c.uncover(q.at);
  } else if (track) hideSignal(c, q, rollSpot(c, q, track));
  if (fight) q.guards = c.rollGuards(guardsNow(c, q), QUEST_SEED);
}

/** Where a step goes on: on a free hex, or the nearest with the right terrain, as far from the ark as it says, or else as near to that as there is. */
function rollSpot(
  c: Campaign,
  q: QuestState,
  { distance: [least, most], terrain }: NonNullable<CampaignStep['go']>,
): Hex {
  const off = (h: Hex) => {
    const n = hexDistance(h, c.state.ark);
    return Math.max(0, least - n, n - most);
  };
  const open = terrain ? hexesWith(c, terrain) : c.shuffle(unclaimedHexes(c), QUEST_SEED);
  return open.sort((a, b) => off(a) - off(b))[0] ?? q.at;
}
/** The free hexes that no quest is about, but for the one where the ark is. */
function unclaimedHexes(c: Campaign): Hex[] {
  const claimed = questsOf(c).flatMap((q) => (q.signal ? [q.at, q.signal] : [q.at]));
  return c.freeHexes.filter((h) => !sameHex(h, c.state.ark) && !claimed.some((one) => sameHex(one, h)));
}

/** A signal comes from this hex. Whoever asks for it hears it, too. */
function hideSignal(c: Campaign, q: QuestState, { row, col }: Hex): void {
  Object.assign(q, { signal: { row, col }, readings: [], tried: [] });
  hear(c, q);
}

const hear = (c: Campaign, q: QuestState): void => {
  const { row, col } = c.state.ark;
  q.readings!.push({ row, col, away: hexDistance(c.state.ark, q.signal!) });
};

/** The hexes that a signal could come from, as far as the player can know: those that all readings agree on, without anything there that the ark has seen. */
export function couldBe(c: Campaign, { signal, readings = [], tried = [] }: QuestState): Hex[] {
  const { flagship, home = flagship, places } = c.state,
    known = (h: Hex) =>
      sameHex(h, home) /* (where the flagship goes later says nothing) */ ||
      tried.some((t) => sameHex(t, h)) ||
      places.some((p) => sameHex(p, h) && !c.kindOf(p).moves && (c.isSeen(p) || c.isNoticed(p))) ||
      (c.isSeen(h) && c.terrainAt(h).some((t) => isSolid(t) && !t.drifts));
  return c.hexes.filter(
    (h) => sameHex(h, signal!) || (readings.every((r) => hexDistance(r, h) === r.away) && !known(h)),
  );
}

/** Could another reading from where the ark is tell more? Not if all the hexes that are left are as far away. */
export const tellsMore = (c: Campaign, q: QuestState): boolean =>
  new Set(couldBe(c, q).map((h) => hexDistance(h, c.state.ark))).size > 1;
/** The quests with a signal that the ark can take another reading for, here and now. */
export const canHear = (c: Campaign): QuestState[] =>
  !c.canDoQuests || c.state.acted ? [] : questsOf(c).filter((q) => q.signal && tellsMore(c, q));

/** Take a reading where the ark is, which is all of its work for this turn. */
export function takeReading(c: Campaign, q: QuestState): Outcome | null {
  if (!canHear(c).includes(q)) return null;
  c.state.acted = true;
  hear(c, q);
  return {
    ...nothing(),
    quests: [{ id: q.id, how: 'next', heard: { away: q.readings!.at(-1)!.away, left: couldBe(c, q).length } }],
  };
}

/** What the config says of those to beat in the round that is next: each may have others. */
export function guardsNow(c: Campaign, q: QuestState): CampaignGuards {
  const { guards, rounds = [] } = stepOf(c, q).fight!;
  return q.won ? { ...guards, ...rounds[q.won - 1] } : guards;
}
/** How many rounds its fight has. */
export const roundsOf = (c: Campaign, q: QuestState): number => 1 + (stepOf(c, q).fight?.rounds?.length ?? 0);

/** A round of a quest's fight is won: on to its next round, or that step is done. */
export const winQuest = (c: Campaign, q: QuestState): Outcome | null =>
  (q.won ?? 0) + 1 < roundsOf(c, q) ? nextRound(c, q) : advance(c, q);

/** A round of its fight is won, and there are more: the ship, the first of the fleet, stays for them as it is. */
function nextRound(c: Campaign, q: QuestState): Outcome {
  q.won = (q.won ?? 0) + 1;
  q.entered = c.state.fleet.shift()!;
  q.guards = c.rollGuards(guardsNow(c, q), QUEST_SEED + q.won); // (not the same ship again)
  return { ...nothing(), quests: [{ id: q.id, how: 'next', rounds: { won: q.won, of: roundsOf(c, q) } }] };
}

/** Leave a fight between two rounds, with the ship. That is the end of the quest. */
export function walkAway(c: Campaign, q: QuestState): Outcome | null {
  if (!q.entered || !c.canDoQuests || !questsHere(c).includes(q)) return null;
  c.state.busy = true;
  return { ...nothing(), quests: [fail(c, q, 'left')] };
}

/** The ship that a quest is about, with the crew it has left. */
export function borrowed(c: Campaign, { ship, crew = Infinity }: QuestState): FittedShip {
  const built = builtOf(c, ship!);
  return { ...built, aboard: Math.min(built.crew, crew) };
}

/** The step is done: on to the next, or to the end. Returns what the whole quest gave if that was the last. */
export function advance(c: Campaign, q: QuestState, gives?: CampaignGift): Outcome | null {
  finishStep(q);
  if (!gives && ++q.step < cardOf(c, q.id).steps.length) {
    begin(c, q);
    return null;
  }
  end(c, q);
  c.state.questsDone = (c.state.questsDone ?? 0) + 1;
  return both(bringPrize(c, q, gives ?? cardOf(c, q.id).gives ?? {}), helped(c, q.from));
}

/** Forget what was only for the step that is done. */
function finishStep(q: QuestState): void {
  delete q.guards;
  delete q.keepUntil;
  delete q.won;
  if (q.signal) q.at = q.signal; // (what comes next is where it was found)
  delete q.signal;
  delete q.readings;
  delete q.tried;
}

/** Bring what a quest gives at its end: also its ship, or the blueprint of that, and guards who are weaker at the place that it is about. */
function bringPrize(c: Campaign, q: QuestState, gift: CampaignGift): Outcome {
  const target = q.target && c.placeAt(q.target),
    weakens = target && canWeaken(c, target) && gift.weakens;
  if (weakens) target.weak = weakens;
  if (gift.ship && q.ship)
    c.state.fleet.push({ id: q.ship, crew: q.crew === undefined ? bunksOf(c, q.ship) : borrowed(c, q).aboard! });
  const came = c.give(gift, gift.blueprint && q.ship ? [q.ship] : [], gift.blueprint ? 1 : 0);
  return {
    ...came,
    quests: [{ id: q.id, how: 'done' }, ...(came.quests ?? [])],
    ...(gift.ship && q.ship ? { joined: [q.ship] } : {}),
    ...(weakens ? { weakened: target.name } : {}),
  };
}

function end(c: Campaign, q: QuestState): void {
  c.state.quests = questsOf(c).filter((other) => other !== q);
  c.callOff(q.id);
}

/** A quest is over without its end. A ship that is lent comes back. */
export function fail(c: Campaign, q: QuestState, how: 'failed' | 'left' | 'off' = 'failed'): QuestNews {
  const place = q.target && c.placeAt(q.target)?.name;
  end(c, q);
  return {
    id: q.id,
    how,
    ...(q.ship ? { ship: q.ship } : {}),
    ...(place ? { place } : {}),
    ...comeBack(c, q, how !== 'failed'),
  };
}

/** Whoever was after the ark for a quest has caught it: that was the quest. */
export function loseTo(c: Campaign, { after }: Place): Outcome | null {
  const quest = questsOf(c).find((q) => q.id === after);
  return quest ? { ...nothing(), quests: [fail(c, quest)] } : null;
}

/** `first`: a ship that was between two rounds leads the fleet again. Otherwise the player may have made another the first since. */
function comeBack(c: Campaign, q: QuestState, first = false): { back?: string } {
  const { entered } = q;
  if (entered) {
    delete q.entered;
    if (first) c.state.fleet.unshift(entered);
    else c.state.fleet.push(entered);
    return { back: entered.id };
  }
  if (!q.lent) return {};
  const { back: _, ...ship } = q.lent;
  delete q.lent;
  c.state.fleet.push(ship);
  return { back: ship.id };
}

/** The ark has come to a hex: that is the end of a quest's step to go there. Returns what came of it, if a quest ended with that. */
export function arrive(c: Campaign): Outcome | null {
  const { row, col } = c.state.ark;
  for (const q of questsOf(c))
    if (q.signal && !q.tried!.some((h) => sameHex(h, c.state.ark))) q.tried!.push({ row, col });
  // (What one of them gives may bring the ark to look around, and here again: then the others are a step further already, or over.)
  return questsOf(c)
    .filter((q) => isThere(c, q))
    .map((q) => ({ q, step: q.step }))
    .map(({ q, step }) => (questsOf(c).includes(q) && q.step === step ? advance(c, q) : null))
    .reduce(both, null);
}

/** Is the ark where this step ends? Terrain of the right kind will do wherever it is, such as the other of two black holes, where the ark comes out. */
function isThere(c: Campaign, q: QuestState): boolean {
  const { go } = stepOf(c, q),
    { ark } = c.state;
  if (q.signal) return sameHex(q.signal, ark);
  return !!go && (go.terrain ? c.terrainAt(ark).some((t) => t.id === go.terrain) : sameHex(q.at, ark));
}

/** A turn has begun: ships that were lent come back, and quests whose time is up are over. */
export function nextTurn(c: Campaign): Outcome | null {
  const { turn } = c.state;
  return questsOf(c)
    .map((q): Outcome | null => {
      if (!questsOf(c).includes(q)) return null; // (called off by what another has brought)
      if (q.lent) return turn < q.lent.back ? null : endLoan(c, q);
      if (q.keepUntil !== undefined && turn >= q.keepUntil) return advance(c, q) ?? onToNext(q);
      return turn > q.until ? { ...nothing(), quests: [fail(c, q)] } : null;
    })
    .reduce(both, null);
}
const onToNext = (q: QuestState): Outcome => ({ ...nothing(), quests: [{ id: q.id, how: 'next' }] });

/** The ship that was lent is back, and that step is done. */
function endLoan(c: Campaign, q: QuestState): Outcome {
  const back = comeBack(c, q),
    came = advance(c, q) ?? onToNext(q),
    [news, ...others] = came.quests!;
  return { ...came, quests: [{ ...news, ...back }, ...others] };
}

/** How far from the ark those who are after a quest's cargo come up: it has a turn to see them coming. */
const CHASED_FROM = 3;

/** Send others after the ark, for the quests that have somebody after them. They come up on the way to where the quest goes on. Returns their names. `only`: for this quest (id). */
export const sendChasers = (c: Campaign, only?: string): string[] =>
  questsOf(c).flatMap((q) => ((only && q.id !== only) || !isChaseDue(c, q) ? [] : (sendAfter(c, q) ?? [])));

/** Does somebody come after the ark for this quest in this turn: the one in which it was taken on, and then every few? */
function isChaseDue(c: Campaign, q: QuestState): boolean {
  const { chased, turns } = cardOf(c, q.id),
    taken = q.taken ?? q.until - turns;
  return !!chased && (c.state.turn - taken) % chased.every === 0;
}

/** Ships come up that are after the ark for this quest. Returns their name, if there are any and a hex for them. */
function sendAfter(c: Campaign, q: QuestState): string | undefined {
  const { state, rules } = c,
    { chased } = cardOf(c, q.id),
    kind = rules.places.find((p) => p.id === chased!.by);
  if (!kind?.moves) return undefined;
  const guards = kind.options.map((o) => (o.guards ? c.rollGuards(o.guards, QUEST_SEED) : [])),
    at = rollHexToComeUp(c, q.signal ? lookAt(c, q) : q.at);
  if (!at || !guards.some((g) => g.length)) return undefined;
  const name = rollName(c, kind);
  state.places.push({
    row: at.row,
    col: at.col,
    kind: kind.id,
    name,
    guards,
    ours: false,
    after: q.id,
    goal: { ...state.ark },
  });
  c.uncover(at);
  return name;
}
/** A free hex CHASED_FROM the ark, or as near to that as there is, and of those the one nearest to where the quest goes on (`to`). */
function rollHexToComeUp(c: Campaign, to: Hex): Hex | undefined {
  const { ark } = c.state,
    off = (h: Hex) => Math.abs(hexDistance(h, ark) - CHASED_FROM);
  const open = c.freeHexes.filter((h) => !sameHex(h, ark) && !c.keepsOut(h));
  return c.shuffle(open, QUEST_SEED).sort((a, b) => off(a) - off(b) || hexDistance(a, to) - hexDistance(b, to))[0];
}
/** A name for another place of this kind: one that none on the map has, if there is one. */
function rollName(c: Campaign, { id, names }: CampaignPlace): string {
  const taken = c.state.places.filter((p) => p.kind === id).map((p) => p.name),
    drawn = c.shuffle(names, QUEST_SEED);
  return drawn.find((n) => !taken.includes(n)) ?? drawn[0];
}

/** Can a ship be lent? Not the last one. */
export const mayLend = (c: Campaign): boolean => c.state.fleet.length > 1;

/** The ship of a kind that goes when one is lent: an ace only if there is no other. */
export function toLend(c: Campaign, id: string): FleetShip | undefined {
  const those = c.state.fleet.filter((s) => s.id === id).reverse();
  return those.find((s) => !s.name) ?? those[0];
}

/** Lend a ship of this kind (id) to a quest that is where the ark is. */
export function lend(c: Campaign, q: QuestState, id: string): boolean {
  const { lend: turns } = stepOf(c, q),
    { state } = c,
    ship = toLend(c, id);
  if (!c.canDoQuests || !questsHere(c).includes(q) || !turns || !ship || !mayLend(c)) return false;
  state.fleet = state.fleet.filter((s) => s !== ship);
  state.busy = true;
  q.lent = { ...ship, back: state.turn + turns };
  q.until += turns; // (the steps after it have the time that was left)
  return true;
}

/** Choose how a quest ends. */
export function choose(c: Campaign, q: QuestState, ending: number): Outcome | null {
  const { choose: endings } = stepOf(c, q);
  if (!c.canDoQuests || !questsHere(c).includes(q) || !endings?.[ending]) return null;
  c.state.busy = true;
  return advance(c, q, endings[ending].gives);
}

/** Is a ship of the fleet missing for the fight of a quest that is next, or that comes once the player has given something? */
export function lacksShip(c: Campaign, q: QuestState): boolean {
  const { fight = stepOf(c, q).give && cardOf(c, q.id).steps[q.step + 1]?.fight } = stepOf(c, q);
  return !!fight && fight.fly !== 'ship' && !q.entered && !c.state.fleet.length;
}

/** Can the player give what a step asks for? */
export const mayGive = (c: Campaign, q: QuestState): boolean => {
  const { metal, crew } = stepOf(c, q).give!;
  return c.state.metal >= metal && c.state.crew >= crew && !lacksShip(c, q);
};

/** Give what a step asks for. Returns what came of it, if that was all of the quest. */
export function giveFor(c: Campaign, q: QuestState): Outcome | null {
  const { give } = stepOf(c, q),
    { state } = c;
  if (!give || !c.canDoQuests || !questsHere(c).includes(q) || !mayGive(c, q)) return null;
  state.metal -= give.metal;
  state.crew -= give.crew;
  state.busy = true;
  return advance(c, q);
}

/** Is there anybody to beat in the fight of a quest? The guards of a card may be there only at times. */
export const hasFoes = (c: Campaign, q: QuestState): boolean => {
  const { fight } = stepOf(c, q);
  return !!fight?.ship || !!fight?.guards.ward || !!q.guards?.length;
};

/** Can the fight of a quest begin now? The later rounds of a fight are no more work for the ark than the first. */
export function mayFight(c: Campaign, q: QuestState): boolean {
  const { fight } = stepOf(c, q);
  return c.canDoQuests && (!c.state.acted || !!q.won) && questsHere(c).includes(q) && !!fight && !lacksShip(c, q);
}

export const nothing = (): Outcome => ({ metal: 0, crew: 0, blueprints: [], lost: [] });

/** Two things that came of one step, as one. */
export function both(a: Outcome | null, b: Outcome | null): Outcome | null {
  if (!a || !b) return a ?? b;
  const lists = ['scanned', 'joined', 'quests', 'aces', 'gone', 'gotOut', 'boarded', 'trust', 'toPick'] as const;
  return {
    ...a,
    ...b,
    metal: a.metal + b.metal,
    crew: a.crew + b.crew,
    blueprints: [...a.blueprints, ...b.blueprints],
    lost: [...a.lost, ...b.lost],
    ...Object.fromEntries(lists.flatMap((k) => (a[k] || b[k] ? [[k, [...(a[k] ?? []), ...(b[k] ?? [])]]] : []))),
  };
}

/** Is this a call that a campaign with these rules could have? */
export const callFits = (
  { id, ship, target }: Call,
  list: readonly CampaignQuest[],
  { onMap, shipIds }: Checks,
): boolean => {
  const card = list.find((one) => one.id === id);
  return (
    !!card &&
    !!card.ship === (ship !== undefined) &&
    (ship !== undefined || !speaksOfShip(card)) &&
    shipIds(ship === undefined ? [] : [ship]) &&
    (!target || onMap(target))
  );
};

/** What `fits` (src/campaign/parse-campaign.ts) checks things by. */
export interface Checks {
  count: (n: unknown) => boolean;
  amount: (n: unknown) => boolean;
  onMap: (h: Hex) => boolean;
  shipIds: (ids: string[]) => boolean;
}

/** Are these quests that a campaign with these rules could have? May throw if they are nothing like quests. */
export function questsFit(quests: readonly QuestState[], list: readonly CampaignQuest[], is: Checks): boolean {
  return new Set(quests.map((q) => q.id)).size === quests.length && quests.every((q) => questFits(q, list, is));
}
/** Is this one of them, with what the step it is at asks for, and nothing else? */
function questFits(q: QuestState, list: readonly CampaignQuest[], is: Checks): boolean {
  const { count, amount, onMap, shipIds } = is,
    step = list.find((one) => one.id === q.id)?.steps[q.step];
  return (
    !!step &&
    callFits(q, list, is) &&
    count(q.step) &&
    onMap(q.at) &&
    count(q.until) &&
    (q.taken === undefined || count(q.taken)) &&
    shipIds(q.guards ?? []) &&
    (q.crew === undefined || (amount(q.crew) && q.crew > 0)) &&
    !!step.fight === !!q.guards &&
    !!step.hold === (q.keepUntil !== undefined) &&
    (q.keepUntil === undefined || count(q.keepUntil)) &&
    (step.track ? signalFits(q, is) : !q.signal && !q.readings && !q.tried) &&
    roundsFit(q, step, is) &&
    (!q.lent || (!!step.lend && shipFits(q.lent, is) && count(q.lent.back)))
  );
}
/** The rounds of its fight that are won, and the ship that waits for the next. */
const roundsFit = ({ won, entered }: QuestState, { fight }: CampaignStep, is: Checks): boolean =>
  (won === undefined ? !entered : is.count(won) && won > 0 && won <= (fight?.rounds?.length ?? 0)) &&
  (!entered || shipFits(entered, is));
const signalFits = ({ signal, tried, readings }: QuestState, { onMap }: Checks): boolean =>
  onMap(signal!) &&
  tried!.every(onMap) &&
  readings!.length > 0 &&
  readings!.every((r) => onMap(r) && r.away === hexDistance(r, signal!));
const shipFits = ({ id, crew }: FleetShip, { shipIds, amount }: Checks): boolean =>
  shipIds([id]) && amount(crew) && crew > 0;

/** One of a quest's texts, with the names in it. */
export function questText(c: Campaign, { ship, target }: Call, text: string): string {
  return withNames(text, c.ships.find((s) => s.id === ship)?.name, target && c.placeAt(target)?.name);
}
export const withNames = (text: string, ship = 'ship', place = 'the planet'): string =>
  text.replaceAll('{ship}', ship).replaceAll('{place}', place);
