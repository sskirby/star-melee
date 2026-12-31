// How well a computer player flies: easy, normal or hard, picked on the menu for each one. A level
// scales the pilot's settings (game.json `ai`) by its entry in `ai.skillLevels`, so tweaks to those
// settings carry over to every level. Normal is those settings as they are: a normal pilot flies
// exactly as one with no level at all, or the saved fights (test/golden/replays.json) would change.
//
// Pure data: no three.js, so the headless simulator can use it too.

import type { GameConfig, SkillLevel, Skill } from './types.ts';
import { clamp } from './util.ts';
export type { Skill } from './types.ts'; // (for src/gauntlet-fights.ts and src/gauntlet.ts, as any change to those makes a new balance version: tools/balance.ts)

/** The levels, as the menu lists them. */
export const SKILLS: readonly Skill[] = ['easy', 'normal', 'hard'];

/** What the menu and the HUD call them. */
export const SKILL_NAMES: Readonly<Record<Skill, string>> = { easy: 'Easy', normal: 'Normal', hard: 'Hard' };

export const isSkill = (v: unknown): v is Skill => (SKILLS as readonly unknown[]).includes(v);

/** The level that is this many above it, or below it: none is above hard or below easy. */
export const skillAbove = (skill: Skill, by: number): Skill => SKILLS[clamp(SKILLS.indexOf(skill) + by, 0, SKILLS.length - 1)];

const NORMAL: SkillLevel = { reactionTimeMultiplier: 1, aimErrorMultiplier: 1, energyShare: 1, leadsExactly: false };

/** What a level does to the pilot in this config. */
export function skillLevel(game: GameConfig, skill: Skill): SkillLevel {
  return skill === 'normal' ? NORMAL : game.ai.skillLevels[skill];
}
