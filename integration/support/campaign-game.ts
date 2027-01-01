// A campaign in the real game (integration/support/bare-game.ts), for the tests of its screens: one that is on the map, and what a test does there.
import assert from 'node:assert/strict';
import { openGame, type BareGame } from './bare-game.ts';
import { NO_RECORD, StartsStore } from '../../src/campaign/campaign-starts.ts';
import { hexesOf } from '../../src/maths/hex.ts';
import type { Config } from '../../src/config/types.ts';
import type { Campaign, Place } from '../../src/campaign/campaign.ts';
import { wellEquipped } from '../../unit/src/campaign/equipped.ts';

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
 * A campaign on the map, always the same one. Dealing out its map takes longer than all the rest of a test, so
 * that is done once, and each game after the first goes on with what the first kept. `rare`: so many rare places.
 * (The player has unlocked every start before, so no news speaks of them: integration/campaign/starts.test.ts is about those.)
 */
export async function campaign(
  options?: Parameters<typeof openGame>[0],
  rare?: number,
): Promise<{ p: BareGame; c: Campaign }> {
  const kept = dealt.get(rare);
  const p = await openGame({ ...options, saved: kept ? { [KEPT]: kept } : {} });
  p.game.campaign.record = { ...NO_RECORD, unlocked: p.game.config.campaign.starts.map((s) => s.id) };
  new StartsStore().save(p.game.campaign.record);
  if (rare !== undefined) p.game.config.campaign.map.rare = rare; // (as a tweak would, but reading a tweaked config takes too long to do for every test)
  p.game.setMode('campaign');
  if (kept) p.game.startMatch();
  else setOut(p.game);
  dealt.set(rare, kept ?? localStorage.getItem(KEPT)!);
  return { p, c: wellEquipped(p.game.campaign.run!) };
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
  p.down('Enter');
  p.tick(70);
  p.up('Enter');
}
/** Go on with other rules and ships, as after a tweak on the menu. */
export function play(p: BareGame, { game, ships, teams, gauntlet, campaign: rules, missions }: Config): void {
  p.game.ownConfig = { game, ships, teams, gauntlet, campaign: rules, missions };
  p.game.useGameConfig(p.game.ownConfig);
}
/** Destroy these ships of the battle, and play on to its result. */
export function lose(p: BareGame, ...ships: number[]): void {
  const world = p.game.world!;
  world.ships.forEach((s, i) => {
    if (!ships.includes(i)) s.invuln = 99;
  }); // (from whatever is flying about)
  p.destroy(...ships);
}
/** Fail unless the element with this id begins with these words. */
export function assertStarts(p: BareGame, id: string, start: string): void {
  const text = p.text(id);
  assert.ok(text.startsWith(start), `${id} doesn't begin with "${start}": ${text}`);
}

/** Space has been pressed at a planet with guards, and the battle for it is on. */
export async function inPlanetBattle() {
  const { p, c } = await campaign(),
    planet = arkAt(p, c, 'planet'),
    foes = planet.guards[0].length;
  p.press('Space');
  return { p, c, planet, foes };
}
/** The result of the battle for a planet: won, with the second ship lost and the first left with 5 crew. */
export async function planetWon() {
  const s = await inPlanetBattle(),
    { p, planet } = s;
  p.game.world!.ships[0].crew = 5;
  lose(p, 1, ...planet.guards[0].map((_, i) => 3 + i));
  return s;
}
/** Back on the map after that battle. */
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
/** The battle against it is won, and its result is up. */
export async function leechBeaten() {
  const s = await atTheLeech();
  s.p.press('Space');
  lose(s.p, 3);
  return s;
}

/** Whether the element with this id is in the campaign's screen. */
export const onScreen = (p: BareGame, id: string) => p.html('id="campaign"').includes(`id="${id}"`);
/** Send the ark at the flagship, and return the world of that battle. */
export function fightTheFlagship(p: BareGame, c: Campaign, crewFlies = false) {
  c.state.ark = { ...c.state.flagship };
  p.game.campaign.onMap((x) => x.attackFlagship(), crewFlies);
  return p.game.world!;
}
