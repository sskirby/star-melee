// A campaign in the real game (integration/support/bare-game.ts), for the tests of its screens: one that is on the map, and what a test does there.
import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import { openGame, type BareGame } from './bare-game.ts';
import { NO_RECORD, StartsStore } from '../../src/campaign/campaign-starts.ts';
import { hexesOf, type Hex } from '../../src/maths/hex.ts';
import type { Campaign, CampaignState, Place } from '../../src/campaign/campaign.ts';
import type { Replay } from '../../src/replay/replay.ts';
import type { Ship } from '../../src/sim/world/entities.ts';
import type { Fight } from '../../src/sim/fight.ts';
import { unhurt } from '../../unit/src/sim/arena.ts';
import { wellEquipped } from '../../unit/src/campaign/equipped.ts';
import { placeOf } from '../../unit/src/campaign/state.set-up.ts';
import { OURS, THEIRS } from '../../src/sim/world/sides.ts';

export const KEPT = 'starMelee.campaign';

/** Start this new campaign, and leave the ark's first mod: the map is up, with nothing in front of it. */
export function setOut(game: BareGame['game'], seed = 7): void {
  game.campaign.startNew(seed);
  game.campaign.onFleet((c) => {
    delete c.state.modOffers;
  }); // (what the map says stays)
  game.campaign.showList(null);
}

/** New campaigns as they are kept, once each has been dealt out: by how many rare places its map has room for. */
const dealt = new Map<number | undefined, string>();
/**
 * The game on the map of a new campaign, always the same one. Dealing out its map takes longer than all the rest of a
 * test, so that is done once, and each game after the first goes on with what the first kept. `rare`: so many rare
 * places. `first`: what else the game is to have before it sets off.
 */
export async function dealtGame(
  options?: Parameters<typeof openGame>[0],
  rare?: number,
  first: (game: BareGame['game']) => void = () => {},
): Promise<BareGame> {
  const kept = dealt.get(rare);
  const p = await openGame({ ...options, saved: kept ? { [KEPT]: kept } : {} });
  first(p.game);
  if (rare !== undefined) p.game.config.campaign.map.rare = rare; // (as a tweak would, but reading a tweaked config takes too long to do for every test)
  p.game.setMode('campaign');
  if (kept) p.game.startMatch();
  else setOut(p.game);
  dealt.set(rare, kept ?? localStorage.getItem(KEPT)!);
  return p;
}
/**
 * A campaign on the map (`dealtGame`), whose ark is well equipped.
 * (The player has unlocked every start before, so no news speaks of them: integration/campaign/starts.test.ts is about those.)
 */
export async function campaign(
  options?: Parameters<typeof openGame>[0],
  rare?: number,
): Promise<{ p: BareGame; c: Campaign }> {
  const p = await dealtGame(options, rare, (game) => {
    game.campaign.record = { ...NO_RECORD, unlocked: game.config.campaign.starts.map((s) => s.id) };
    new StartsStore().save(game.campaign.record);
  });
  return { p, c: wellEquipped(p.game.campaign.run!) };
}
/** The game on the map of a new campaign that was dealt out from this seed, as a player has it who sets off. */
export async function onNewMap(seed = 7, options?: Parameters<typeof openGame>[0]) {
  const p = await openGame(options);
  p.game.setMode('campaign');
  setOut(p.game, seed);
  return { p, c: p.game.campaign.run! };
}

/** What the browser keeps of the campaign. */
export const keptState = (): CampaignState => JSON.parse(localStorage.getItem(KEPT)!) as CampaignState;
/** The browser now keeps this as the campaign, as another tab or an earlier visit left it. */
export const storeCampaign = (state: object): void => localStorage.setItem(KEPT, JSON.stringify(state));
/** The game opened again, as after the page was closed, with the campaign that was kept. */
export const reopened = (): Promise<BareGame> => openGame({ saved: { [KEPT]: localStorage.getItem(KEPT)! } });
/** From here on the browser's storage takes nothing more. */
export function storageFull(t: TestContext): void {
  t.mock.method(localStorage, 'setItem', () => {
    throw new Error('full');
  });
}

/** Put the ark at the first place of a kind. */
export function arkAt(p: BareGame, c: Campaign, look: string): Place {
  const place = c.state.places.find((x) => c.kindOf(x).look === look)!;
  Object.assign(c.state, { ark: { row: place.row, col: place.col }, moved: 0, acted: false });
  c.state.seen.push(...hexesOf(c.rules.map).keys());
  p.game.campaign.mapCursor = null;
  p.game.render();
  return place;
}
/** The ark has used up its moves for the turn. */
export function haveMoved(p: BareGame, c: Campaign): void {
  c.state.moved = c.ark.moves;
  p.game.render();
}
/** Hold Enter for as long as it takes to end a turn that the ark could still use. */
export function holdEnter(p: BareGame): void {
  p.holdFor('Enter', 70);
}
/** Go on with other rules and ships, as after a tweak on the menu. */
export function play(p: BareGame, config: BareGame['game']['ownConfig']): void {
  const { game, ships, teams, gauntlet, campaign: rules, missions } = config;
  p.game.ownConfig = { game, ships, teams, gauntlet, campaign: rules, missions };
  p.game.useGameConfig(p.game.ownConfig);
}
/** Destroy these ships of the fight, and play on to its result. */
export function lose(p: BareGame, ...ships: number[]): void {
  unhurt(p.game.world!.ships.filter((_, i) => !ships.includes(i))); // (from whatever is flying about)
  p.destroy(...ships);
}

/** Space has been pressed at a planet with guards, and the fight for it is on. */
export async function inPlanetFight() {
  const { p, c } = await campaign(),
    planet = arkAt(p, c, 'planet'),
    foes = planet.guards[0].length;
  p.press('Space');
  return { p, c, planet, foes };
}
/** The result of the fight for a planet: won, with the second ship lost and the first left with 5 crew. */
export async function planetWon() {
  const s = await inPlanetFight(),
    { p, planet } = s;
  p.game.world!.ships[0].crew = 5;
  lose(p, 1, ...planet.guards[0].map((_, i) => 3 + i));
  return s;
}
/** The ships that the result lists, as it shows them: the fleet, and then the enemy's. */
export const listedShips = (p: BareGame): string[] =>
  [...p.html('id="over"').matchAll(/<li [^>]*>(.*?)<\/li>/g)].map(([, ship]) => ship.replace(/<[^>]*>/g, ''));
/** Those of them that it lists as lost. */
export const struckOut = (p: BareGame): string[] =>
  [...p.html('id="over"').matchAll(/<li [^>]*line-through[^>]*>(.*?)<\/li>/g)].map(([, ship]) => ship);
/** Back on the map after that fight. */
export async function mapAfterTheWin() {
  const s = await planetWon();
  s.p.tick(60);
  s.p.press('Enter');
  return s;
}

/** At a station that a Mire Leech guards, which the ark has no blueprint of. */
export async function atTheLeech() {
  const { p, c } = await campaign(),
    station = arkAt(p, c, 'station');
  station.guards = [['mire_leech']];
  p.game.render();
  return { p, c };
}
/** The fight against it is won, and its result is up. */
export async function leechBeaten() {
  const s = await atTheLeech();
  s.p.press('Space');
  lose(s.p, 3);
  return s;
}

/** Whether the element with this id is in the campaign's screen. */
export const onScreen = (p: BareGame, id: string) => p.html('id="campaign"').includes(`id="${id}"`);
/** Send the ark at the flagship, and return the world of that fight. */
export function fightTheFlagship(p: BareGame, c: Campaign, crewFlies = false) {
  c.state.ark = { ...c.state.flagship };
  p.game.campaign.onMap((x) => x.attackFlagship(), crewFlies);
  return p.game.world!;
}

/**
 * The ark does something (`option`, the first if left out) at the first place of this kind, which comes to a fight, past its countdown.
 * `guards`: the ships that wait there, in place of those that were drawn. `crewFlies`: as the player has set it, if left out.
 */
export function fightAt(
  p: BareGame,
  c: Campaign,
  kind: string,
  { guards, option = 0, crewFlies }: { guards?: string[]; option?: number; crewFlies?: boolean } = {},
) {
  const at = placeOf(c, kind);
  c.state.terrain = []; // (no ambush)
  c.state.ark = { row: at.row, col: at.col };
  if (guards) at.guards = [guards];
  p.game.campaign.onMap((x) => x.act(option), crewFlies);
  p.game.startsIn = 0;
  return { at, world: p.game.world! };
}

/** Play on until `done`, for `most` frames at the most, while nobody in the fight can be hurt. */
export function tickUnhurt(p: BareGame, done: () => boolean, most: number): void {
  p.tickUntil(() => {
    unhurt(p.game.world!.ships);
    return done();
  }, most);
}

/** The seats of the other side's ships in the fight. */
export const theirSeats = (p: BareGame): number[] =>
  p.game.world!.sides.flatMap((side, i) => (side === THEIRS ? [i] : []));
/** The seats of the ark's ships in the fight, and of those who are on its side. */
export const ourSeats = (p: BareGame): number[] => p.game.world!.sides.flatMap((side, i) => (side === OURS ? [i] : []));
/** This ship has flown out of the fight. */
export const gotOut = (ship: Ship): void => void Object.assign(ship, { alive: false, flewOff: true });
/** The ship in this seat is a rebel's, who joins in, and no ship of the fleet. */
export const makeRebel = (world: Fight, seat: number): void => void Object.assign(world.seats[seat], { joins: true });
/** The world of a replay once all of it that is left has been played. */
export function toTheEnd(replay: Replay): Fight {
  while (!replay.over) replay.advance();
  return replay.world;
}

/** The player has seen every hex of the map. */
export function seeAll(c: Campaign): void {
  c.state.seen = [...hexesOf(c.rules.map).keys()];
}
/** The player has seen this hex, and no other. */
export function seeOnly(c: Campaign, { row, col }: Hex): void {
  c.state.seen = [row * c.rules.map.width + col];
}
/**
 * The ark is at a place that has been made into this one, with the cursor on it. For a kind that not every map has:
 * any place will do, that stays where it is and has no quest.
 */
export function arkAtMadeInto(
  p: BareGame,
  c: Campaign,
  { kind, name, guards }: { kind: string; name: string; guards: string[][] },
): void {
  const at = c.state.places.find((x) => !c.kindOf(x).moves && !c.kindOf(x).options.some((o) => o.quest))!;
  Object.assign(at, { kind, name, guards, visited: true });
  c.state.ark = { row: at.row, col: at.col };
  c.uncover(at);
  p.game.campaign.pointAt(at);
}

/** Back to the menu, to hold "Give it up" there. */
export function giveUp(p: BareGame): void {
  p.game.showMenu();
  assert.ok(p.game.holdButton('newCampaign'));
  p.tick(120);
}
/** Press a key once the screen has been up long enough to take it. */
export function pressWhenReady(p: BareGame, code = 'Enter'): void {
  p.tick(60);
  p.press(code);
}

/** Whether the map's panel has a button that says this first. */
export const hasButton = (p: BareGame, start: string): boolean =>
  p.buttons('map-panel').some((b) => b.startsWith(start));
/** What a screen reader calls the element with this id. */
export const labelOf = (p: BareGame, id: string): string | undefined =>
  /aria-label="([^"]*)"/.exec(p.html(`id="${id}"`))?.[1];
/** How often the element with this id says these words. */
export const timesSaid = (p: BareGame, id: string, words: string): number => p.text(id).split(words).length - 1;
/** How many dots are full in the part of the screen that counts the ships left. */
export const dotsOfShipsLeft = (p: BareGame): number => (p.all('data-left')[0]?.match(/size-2/g) ?? []).length;
/** Fail unless the panel of the flagship counts scans of its escorts alone, as it can not be scanned itself. */
export function assertNoScansOfTheFlagship(p: BareGame, c: Campaign): void {
  assert.equal(
    [...p.html('id="hex-info"').matchAll(/Scans: \d of 2/g)].length,
    c.state.escorts.filter((id) => c.scansOf(id)).length,
  );
}
