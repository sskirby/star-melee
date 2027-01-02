// The sides of a fight. A `Side` is a plain number when the game runs, but the type checker refuses any other number for it
// (as with the angles in src/maths/angles.ts). When everyone fights for themselves, each player is a side of their own and has
// one of `playerColors`. Otherwise there are two sides, and a name for each that says what is meant: ours and theirs, or the
// two teams of a melee.

import type { GameConfig } from '../../config/types.ts';
import { isGuest, type ShipNumber } from './seats.ts';
import type { World } from './world.ts';

declare const kind: unique symbol;

/** A side of a fight (`Ship.side`). Compare it with the names below, never with a bare 0 or 1. */
export type Side = number & { readonly [kind]: 'side' };

/** Label a number that is known to be a side's: a place in a list that has one for each side, or what was sent or saved. */
export const sideNumber = (n: number): Side => n as Side;

/** The side that the players are on, and that of whatever they are up against: in a mission, a gauntlet or a campaign. */
export const OURS = sideNumber(0),
  THEIRS = sideNumber(1);

/** The teams of a melee: the blue one's ships have round rings, and the orange one's diamonds. */
export const BLUE_TEAM = sideNumber(0),
  ORANGE_TEAM = sideNumber(1);

/** No side: of what belongs to no player (a mine, a neutral platform), so it is everybody's enemy, of a fight that nobody won, and of a wreck that fell. */
export const NO_SIDE = sideNumber(-1);

/** The side of a ship when everyone fights for themselves. */
export const ownSide = (ship: ShipNumber): Side => sideNumber(ship);

/** The other one of two sides. */
export const otherSide = (side: Side): Side => sideNumber(1 - side); // lint-ok bare-number: what the others use instead

/** The teams, by side: their names in the config (match.teamStartPositions, render.teamColors). */
export const TEAMS = ['blue', 'orange'] as const;
export const TEAM_NAMES = ['Blue team', 'Orange team'] as const;

/** Which of its side's players each is: 0 for the first. */
export const placesInTeam = (sides: readonly Side[]): number[] =>
  sides.map((side, i) => sides.slice(0, i).filter((s) => s === side).length);

/** The ship each player starts in: the first of their side's fleet, in the order of its players. */
export function starters<T>(fleets: readonly (readonly T[])[], sides: readonly Side[]): T[] {
  const places = placesInTeam(sides);
  return sides.map((side, i) => fleets[side][places[i]]);
}

/** Each player's colour when they fight for these sides, as two teams. */
export function teamColors(render: GameConfig['render'], sides: readonly Side[]): string[] {
  const places = placesInTeam(sides);
  return sides.map((side, i) => {
    const own = render.teamColors[TEAMS[side]];
    return own[places[i] % own.length];
  });
}

/** Each player's colour in this fight. */
export const fightColors = (world: World): string[] => {
  const { render } = world.game;
  if (!world.teamed) return render.playerColors;
  return teamColors(render, world.sides).map((color, i) => (isGuest(world.seats[i]) ? render.rebelColor : color));
};
