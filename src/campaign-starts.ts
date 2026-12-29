// The ways to set off on a campaign (`start` and `starts` of config/campaign.json), and which of them the player has unlocked by
// what they did in campaigns before. That is kept in this browser (localStorage). Of a lost campaign
// the next one can find the wreck, too (src/last-ark.ts).
//
// Pure TypeScript but for StartsStore, so the tests run it in Node.

import { factionsOf, stepsWon } from './factions.ts';
import type { Campaign } from './campaign.ts';
import { keep } from './storage.ts';
import { isSkill, SKILLS, type Skill } from './skill.ts';
import type { CampaignConfig, CampaignFeat, CampaignStart } from './types.ts';

/** The id of the start that is open to everybody, `start` in the config. */
export const FIRST_START = 'first';

/** Can this faction (id) be behind an ark? Not if a mod has done away with it, or with the homeworlds. */
const canBePatron = ({ factions, places }: CampaignConfig, id: string): boolean => factions.list.some((f) => f.id === id) && places.some((p) => p.homeworld && p.count > 0);
/** All starts, the one that is always open first. (Of those with the same id, only the first, and none whose patron the galaxy can't have.) */
export const startsOf = (rules: CampaignConfig): CampaignStart[] => [{ ...rules.start, id: FIRST_START }, ...rules.starts]
  .filter(({ id, patron }, i, all) => all.findIndex((s) => s.id === id) === i && (patron === undefined || canBePatron(rules, patron)));
/** The start with this id, or the first one if there is none. */
export const startOf = (rules: CampaignConfig, id: string | undefined): CampaignStart => startsOf(rules).find((s) => s.id === id) ?? startsOf(rules)[0];

/** A kind of thing that unlocks a start. Trust is another one for each faction (id). */
type Feat = Exclude<CampaignFeat, 'trust'> | `trust:${string}`;
/** What unlocks this start, which has to be a locked one. */
const featOf = ({ unlock, patron }: CampaignStart): Feat => (unlock!.by === 'trust' ? `trust:${patron}` : unlock!.by);
/** The most the player has done in one campaign of what unlocks this start. */
export const doneOf = ({ best }: StartsRecord, start: CampaignStart): number => best[featOf(start)] ?? 0;

/** What the player has done so far. */
export interface StartsRecord {
  /** The starts (ids) that they have unlocked: those stay so, whatever the config asks for later. */
  unlocked: string[];
  /** The starts (ids) from which they have won a campaign: on which difficulties, and in how few turns. 0 is for a win from before those were kept. */
  wins: Record<string, Partial<Record<Skill, number>>>;
  /** The most they have done of each kind of thing in one campaign, by `featOf`. */
  best: Partial<Record<Feat, number>>;
}
export const NO_RECORD: StartsRecord = { unlocked: [], wins: {}, best: {} };
/** The hardest that they have won on from this start (id), if they have. */
export const hardestWin = ({ wins }: StartsRecord, id: string): Skill | undefined => SKILLS.findLast((skill) => wins[id]?.[skill] !== undefined);

const bought = (c: Campaign) => c.refits.filter(({ id }) => !startOf(c.rules, c.state.start).refits?.includes(id) && !c.state.given?.includes(id));

/** How far a campaign has come, for each kind of thing that can unlock a start. (`starts` is about all campaigns, and `trust` about each faction.) */
const FEATS: Record<Exclude<CampaignFeat, 'starts' | 'trust'>, (c: Campaign) => number> = {
  // (What the ark set off with, or was given, is no work of the player's.)
  bays: (c) => bought(c).reduce((n, r) => n + (r.adds?.wing ?? 0), c.rules.wing),
  parts: (c) => bought(c).length,
  wins: (c) => Math.max(0, ...c.allShips.map((s) => (s.wins ?? 0) - (s.winsElsewhere ?? 0))),
  aces: (c) => c.allShips.filter((s) => s.name).length + (c.state.waiting?.length ?? 0),
  quests: (c) => c.state.questsDone ?? 0,
  worlds: (c) => c.state.places.filter((p) => p.held && (c.kindOf(p).weakens || c.kindOf(p).lastBattle)).length,
};

/** The same wins and this one. */
function withWin(wins: StartsRecord['wins'], { rules, state: { start, turn, ...state } }: Campaign): StartsRecord['wins'] {
  const { id } = startOf(rules, start), difficulty: Skill = state.difficulty ?? 'normal', fewest = wins[id]?.[difficulty];
  return { ...wins, [id]: { ...wins[id], [difficulty]: fewest ? Math.min(fewest, turn) : turn } };
}

/** What the player has done, once this campaign counts too as it stands now. */
export function withCampaign(record: StartsRecord, c: Campaign): StartsRecord {
  const wins = c.state.over === 'won' ? withWin(record.wins, c) : record.wins;
  const best: StartsRecord['best'] = { ...record.best, starts: Object.keys(wins).length };
  for (const [feat, of] of Object.entries(FEATS) as [keyof typeof FEATS, (c: Campaign) => number][]) best[feat] = Math.max(best[feat] ?? 0, of(c));
  for (const f of factionsOf(c)) best[`trust:${f.id}`] = Math.max(best[`trust:${f.id}`] ?? 0, stepsWon(c, f));
  const next = { ...record, wins, best };
  return { ...next, unlocked: [...record.unlocked, ...startsOf(c.rules).filter((s) => !isOpen(record, s) && doneOf(next, s) >= s.unlock!.count).map((s) => s.id)] };
}

export const isOpen = ({ unlocked }: StartsRecord, { id, unlock }: CampaignStart): boolean => !unlock || unlocked.includes(id);

/** What this browser kept, whatever it is. (Earlier releases kept only which starts were `won` with, and had no difficulties.) */
export function parseRecord(text: string | null): StartsRecord {
  let kept: Partial<Record<keyof StartsRecord | 'won', unknown>> | null;
  try { kept = JSON.parse(text ?? 'null'); } catch { return NO_RECORD; }
  if (!kept || typeof kept !== 'object') return NO_RECORD;
  const ids = (list: unknown) => (Array.isArray(list) ? [...new Set(list.filter((id) => typeof id === 'string'))] : []);
  /** What there is of an object whose values are counts, from `least` up. */
  const counts = (of: unknown, least: number) => (of && typeof of === 'object' ? Object.fromEntries(Object.entries(of).filter(([, n]) => Number.isSafeInteger(n) && n >= least)) : {});
  const wins: StartsRecord['wins'] = Object.fromEntries(ids(kept.won).map((id) => [id, { normal: 0 }]));
  for (const [id, on] of Object.entries(kept.wins ?? {})) {
    const turns = Object.fromEntries(Object.entries(counts(on, 0)).filter(([skill]) => isSkill(skill)));
    if (Object.keys(turns).length) wins[id] = turns;
  }
  return { unlocked: ids(kept.unlocked), wins, best: counts(kept.best, 1) };
}

const KEY = 'kirbyMelee.campaignStarts';

export class StartsStore {
  /** What the browser wouldn't take (storage blocked or full). It lasts until the page closes. */
  private unsaved: string | null = null;

  load(): StartsRecord {
    let text = this.unsaved;
    try { text ??= localStorage.getItem(KEY); } catch { /* blocked */ }
    return parseRecord(text);
  }

  save(record: StartsRecord): void {
    const text = JSON.stringify({ ...record, won: Object.keys(record.wins) }); // (`won` for a tab that is still on an earlier release, which would drop it all)
    this.unsaved = keep(KEY, text) ? null : text;
  }
}
