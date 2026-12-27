// The pilot arena's results, for its page (arena.html) and for whoever flies its fights (tools/arena-fights.ts): who took part,
// and the ratings as pilots/run.ts saved them.

import authored from '../pilots/arena/pilots.json' with { type: 'json' };
import rated from '../pilots/arena/results.json' with { type: 'json' };
import type { Skill } from './skill.ts';

export interface ArenaPilot {
  /** For a model, its file in pilots/arena/ without the ".js". */
  id: string;
  name: string;
  /** Who made the model. Missing for the game's own computer pilots. */
  maker?: string;
  /** What the model cost to write it. */
  dollars?: number;
  /** For a computer pilot. */
  skill?: Skill;
  rating: number;
  /** The rating is between these with a chance of 95%. */
  low: number;
  high: number;
  /** Its share of the points. */
  share: number;
}

/** How a run of pilots/run.ts is saved (--save). */
export interface SavedRatings {
  /** The day it was run. */
  date: string;
  /** The balance version of the game it was run on (tools/balance.ts). */
  balance: number | null;
  seed: number;
  fights: number;
  ratings: { id: string; rating: number; low: number; high: number; share: number }[];
}

export const RATED: SavedRatings = rated;

const computer = (id: string): Skill | undefined => (['easy', 'normal', 'hard'] as const).find((skill) => id === `computer: ${skill}`);

/** Everybody who was rated, the best first. */
export const ARENA_PILOTS: readonly ArenaPilot[] = RATED.ratings.map((r): ArenaPilot => {
  const skill = computer(r.id), author = authored.find(({ id }) => id === r.id);
  if (!skill && !author) throw new Error(`pilots/arena/pilots.json doesn't say who ${r.id} is`);
  return { ...r, ...(skill ? { name: `Computer: ${skill}`, skill } : author!) };
}).sort((a, b) => b.rating - a.rating);

const models = ARENA_PILOTS.filter((p) => p.maker);
/** The best of the models, and how many there are, for the game's menu. */
export const LEADER = models[0], MODELS = models.length;

/** A colour for each maker, to tell their models apart. */
const MAKERS: Record<string, string> = { Anthropic: 'bg-anthropic', OpenAI: 'bg-openai', Google: 'bg-google' };
export const makerColor = (p: ArenaPilot): string => MAKERS[p.maker ?? ''] ?? 'bg-computer';

/** Those whose fights can be watched: the models, and the best of the game's own pilots. */
export const WATCHED: readonly ArenaPilot[] = ARENA_PILOTS.filter((p) => !p.skill || p.skill === 'hard');
