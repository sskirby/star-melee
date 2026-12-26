// The two teams of a melee: what they are called, and whose colour is whose. A side is a number everywhere (Ship.side):
// 0 is the blue team, whose ships have round rings, and 1 the orange team, whose ships have diamonds.
// When everyone fights for themselves, each player is a side of their own and has one of `playerColors`.

import type { GameConfig } from './types.ts';
import type { World } from './sim.ts';

/** The teams, by side: their names in the config (match.teamStartPositions, render.teamColors). */
export const TEAMS = ['blue', 'orange'] as const;
export const TEAM_NAMES = ['Blue team', 'Orange team'] as const;

/** The side whose ships have diamond rings, in place of round ones. */
export const DIAMONDS = 1;

/** Which of its side's players each is: 0 for the first. */
export const placesInTeam = (sides: readonly number[]): number[] => sides.map((side, i) => sides.slice(0, i).filter((s) => s === side).length);

/** The ship each player starts in: the first of their side's fleet, in the order of its players. */
export function starters<T>(fleets: readonly (readonly T[])[], sides: readonly number[]): T[] {
  const places = placesInTeam(sides);
  return sides.map((side, i) => fleets[side][places[i]]);
}

/** Each player's colour when they fight for these sides, as two teams. */
export function teamColors(render: GameConfig['render'], sides: readonly number[]): string[] {
  const places = placesInTeam(sides);
  return sides.map((side, i) => { const own = render.teamColors[TEAMS[side]]; return own[places[i] % own.length]; });
}

/** Each player's colour in this fight. */
export const fightColors = (world: World): string[] => {
  const { render } = world.game;
  if (!world.teamed) return render.playerColors;
  return teamColors(render, world.sides).map((color, i) => { const { joins } = world.seats[i]; return joins ? render.rebelColors[(joins - 1) % render.rebelColors.length] : color; });
};
