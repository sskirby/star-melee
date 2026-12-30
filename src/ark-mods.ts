// The ark's mods in the campaign (arkMods in config/campaign.json): each is built into one of a few slots, and metal raises its
// level. They can't be bought. Now and then the player may pick one of three, and the first time is before the campaign's first turn. A
// Dominion world that is free opens another slot. What a mod does is read off its level by whoever it matters to: `workingOf`.
// (On the screen and here a mod is this. What players change in the game itself are tweaks: src/tweaks.ts.)

import { both, nothing } from './quests.ts';
import { makeRng, shuffled } from './util.ts';
import type { Campaign, CampaignState, Outcome } from './campaign.ts';
import type { ArkMod, ArkModLevel, CampaignConfig } from './types.ts';

/** A mod in one of the ark's slots, as a campaign's state has it: which one (id), and its level from 1 up. */
export interface FittedMod { id: string; level: number }

/** The same with what the config says of it, and what it does at its level. */
export interface ModAboard { mod: ArkMod; level: number; does: ArkModLevel }

/** Sets the draw of what there is to pick from apart from the campaign's others. */
const MOD_SEED = 0x4ef1;
/** The same for whether this campaign has a rare one. */
const RARE_SEED = 0x2a2e;

/** Every mod there is. (Of those with the same id, only the first.) */
const allMods = ({ arkMods: { list } }: CampaignConfig): ArkMod[] => list.filter(({ id }, i) => list.findIndex((m) => m.id === id) === i);

/** These mods as the rules have them. (What a tweak has taken away is left out, and takes no slot until it is back.) */
export const aboardOf = (rules: CampaignConfig, fitted: readonly FittedMod[] = []): ModAboard[] => fitted.flatMap(({ id, level }) => {
  const mod = allMods(rules).find((m) => m.id === id), at = mod && Math.min(level, mod.levels.length);
  return mod ? [{ mod, level: at!, does: mod.levels[at! - 1] }] : [];
});
export const modsAboard = (c: Campaign): ModAboard[] => aboardOf(c.rules, c.state.mods);
export const levelOf = (c: Campaign, id: string): number => modsAboard(c).find((m) => m.mod.id === id)?.level ?? 0;

/** The mods aboard that switch this one off, or would. */
export const switchedOffBy = (c: Campaign, { offWith = [] }: ArkMod): ArkMod[] => modsAboard(c).flatMap(({ mod }) => (offWith.includes(mod.id) ? [mod] : []));
/** Is this a mod for ships that fight one at a time, while there are always two or more in a battle, as with two players? */
export const isForOnePlayer = (c: Campaign, { levels: [{ lone }] }: ArkMod): boolean => !!lone && Math.max(c.rules.wing, c.pilots) > 1;
/** What the mods aboard do, but for those that another one switches off, or a second player. */
export const workingOf = (c: Campaign): ArkModLevel[] => modsAboard(c).filter(({ mod }) => !switchedOffBy(c, mod).length && !isForOnePlayer(c, mod)).map((m) => m.does);

/** How many slots the ark has: a few, and one for each Dominion world that is free. */
export function slotsOf(c: Campaign): number {
  const { start, most } = c.rules.arkMods.slots;
  return Math.max(start, Math.min(most, start + c.state.places.filter((p) => p.held && c.weakens(p)).length));
}
/** (An ark may have more aboard than it has slots, once the Dominion takes a world back.) */
export const freeSlots = (c: Campaign): number => Math.max(0, slotsOf(c) - modsAboard(c).length);

/** The mods that the ark could still do something with: it hasn't got them, or not at their highest level. */
const openMods = (c: Campaign): ArkMod[] => allMods(c.rules).filter((m) => levelOf(c, m.id) < m.levels.length && !isForOnePlayer(c, m));
/** Of these mods (ids), the first few that the ark hasn't got, to pick one of. (No rare ones, or a campaign could have two.) */
export const newMods = (c: Campaign, ids: readonly string[]): ArkMod[] => ids.flatMap((id) => openMods(c).find((m) => m.id === id && !m.rare && !levelOf(c, id)) ?? []).slice(0, c.rules.arkMods.choices);
/** Is there a rare mod among those to pick from now? Only in some campaigns, and there once: the first time that the ark is far enough. */
function isRareDue(c: Campaign): boolean {
  const { rules: { arkMods: { rare }, map: { width } }, state: { seed, ark, rareOffered } } = c;
  return !rareOffered && ark.col / (width - 1) >= rare.from && makeRng(seed + RARE_SEED)() < rare.chance;
}
export const hasModsToOffer = (c: Campaign): boolean => openMods(c).some((m) => !m.rare);

/** Does a mod make a difference in every battle? */
const isForBattles = ({ levels: [{ adds, help, lone, phoenix }] }: ArkMod): boolean => !!adds?.wing || !!help || !!lone || !!phoenix;

/** Let the player pick one of a few, so many times. As long as the ark has none that is for battles, one of them is, also for two players. Once in some campaigns, one is rare. Returns whether there is anything to pick. */
export function offerMods(c: Campaign, count = 1): boolean {
  const { state, rules: { arkMods: { choices } } } = c, rng = c.rngFor(MOD_SEED + (state.modDraws ?? 0));
  state.modDraws = (state.modDraws ?? 0) + 1;
  for (let i = 0; i < count && hasModsToOffer(c); i++) {
    const all = shuffled(openMods(c), rng), open = all.filter((m) => !m.rare), first = modsAboard(c).some((m) => isForBattles(m.mod) && !isForOnePlayer(c, m.mod)) ? undefined : open.find((m) => isForBattles(m) && !m.levels[0].lone);
    const rare = choices > (first ? 1 : 0) && isRareDue(c) ? all.filter((m) => m.rare).slice(0, 1) : [];
    if (rare.length) state.rareOffered = true;
    const drawn = [...first ? [first] : [], ...rare, ...open.filter((m) => m !== first)];
    // (One more than there is to pick from, in case one of them is of no use by then.)
    (state.modOffers ??= []).push([...shuffled(drawn.slice(0, choices), rng), ...drawn.slice(choices, choices + 1)].map((m) => m.id));
  }
  return count > 0 && !!state.modOffers?.length;
}

/** What there is to pick from now: of the first offer, those that are still of use. Empty if there is nothing to pick. */
export function modChoices(c: Campaign): ArkMod[] {
  const open = openMods(c);
  return (c.state.modOffers ?? []).map((ids) => open.filter((m) => ids.includes(m.id)).sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id))).find((mods) => mods.length)?.slice(0, c.rules.arkMods.choices) ?? [];
}

/** The offer that the player has answered goes, and so do those before it with nothing of use in them. */
function answered(c: Campaign): void {
  const { state } = c, now = modChoices(c)[0]?.id;
  const rest = state.modOffers!.slice(state.modOffers!.findIndex((ids) => ids.includes(now)) + 1);
  if (rest.length) state.modOffers = rest; else delete state.modOffers;
}

/** May the player pick this one (id)? A new one needs a free slot, and one that is aboard goes up a level. */
export const canPickMod = (c: Campaign, id: string): boolean => c.canDoQuests && modChoices(c).some((m) => m.id === id) && (levelOf(c, id) > 0 || freeSlots(c) > 0);

/** Pick one of those on offer. That costs nothing. Returns whether it could, or what came of it. */
export function pickMod(c: Campaign, id: string): boolean | Outcome {
  if (!canPickMod(c, id)) return false;
  answered(c);
  return c.remake(() => setLevel(c, id, levelOf(c, id) + 1)) ?? true;
}

/** Take none of those on offer, but a little metal. */
export function skipMods(c: Campaign): Outcome | null {
  if (!c.canDoQuests || !modChoices(c).length) return null;
  const { instead } = c.rules.arkMods;
  answered(c);
  c.state.metal += instead;
  return { ...nothing(), metal: instead };
}

function setLevel({ state }: Campaign, id: string, level: number): void {
  state.mods = level > 1 ? state.mods!.map((m) => (m.id === id ? { id, level } : m)) : [...(state.mods ?? []).filter((m) => m.id !== id), { id, level }];
}

/** What it takes to raise a mod aboard (id) by a level. Null if it can't go any higher. */
export function raisingCost(c: Campaign, id: string): number | null {
  const { mod, level } = modsAboard(c).find((m) => m.mod.id === id) ?? {};
  return mod && level! < mod.levels.length ? mod.levels[level!].metal ?? 0 : null;
}
export function canRaise(c: Campaign, id: string): boolean {
  const cost = raisingCost(c, id);
  return c.canDoQuests && cost !== null && c.state.metal >= cost;
}
export function raiseMod(c: Campaign, id: string): boolean | Outcome {
  if (!canRaise(c, id)) return false;
  c.state.metal -= raisingCost(c, id)!;
  return c.remake(() => setLevel(c, id, levelOf(c, id) + 1)) ?? true;
}

/** The metal that comes back for a mod that is taken out: a part of what its levels cost, also of those that were a pick. */
export function refundOf(c: Campaign, id: string): number {
  const { mod, level } = modsAboard(c).find((m) => m.mod.id === id) ?? {};
  return Math.floor((mod?.levels.slice(1, level) ?? []).reduce((sum, l) => sum + (l.metal ?? 0), 0) * c.rules.arkMods.refund);
}
/** Take a mod out of its slot. It is gone. */
export function takeOutMod(c: Campaign, id: string): boolean | Outcome {
  if (!c.canDoQuests || !levelOf(c, id)) return false;
  const metal = refundOf(c, id);
  c.state.metal += metal;
  return both(metal ? { ...nothing(), metal } : null, c.remake(() => { c.state.mods = c.state.mods!.filter((m) => m.id !== id); })) ?? true;
}

/** Why some of the mods aboard go well together, or would with `more` (id) picked too: which ones, and what for. (Not one that is switched off.) */
export function pairsOf(c: Campaign, more?: string): { mods: ArkMod[]; text: string }[] {
  const all = allMods(c.rules), level = (id: string) => levelOf(c, id) + (id === more ? 1 : 0);
  return c.rules.arkMods.pairs.flatMap(({ needs, text }) => {
    const ids = Object.keys(needs), mods = all.filter((m) => ids.includes(m.id)).sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
    return mods.length === ids.length && ids.every((id) => level(id) >= needs[id]) && (!more || ids.includes(more)) && !mods.some((m) => isForOnePlayer(c, m) || switchedOffBy(c, m).length || m.offWith?.includes(more!)) ? [{ mods, text }] : [];
  });
}

/** What the mods aboard have done for the ark by the player's own work: without what it set off with (`had`, by id), or was given for being from before (`given`). */
export function earnedOf(c: Campaign, had: readonly string[] = []): { wing: number; levels: number } {
  const free = [...had.map((id) => ({ id, level: 1 })), ...fromParts(c.state.given)], wing = (mods: ModAboard[]) => mods.reduce((n, m) => n + (m.does.adds?.wing ?? 0), 0);
  const freeOf = (id: string) => Math.max(0, ...free.filter((m) => m.id === id).map((m) => m.level));
  return {
    wing: Math.max(0, wing(modsAboard(c)) - wing(aboardOf(c.rules, free))),
    levels: modsAboard(c).reduce((n, { mod, level }) => n + Math.max(0, level - freeOf(mod.id)), 0),
  };
}

// ---------------------------------------------------------------- campaigns from before there were mods

/** The parts (ids) that an ark could have before there were slots, and what each comes to: a mod, and the level of it that does what the part did. */
const PARTS: Record<string, [mod: string, level: number]> = {
  'bay-2': ['bays', 1], 'bay-3': ['bays', 2], crates: ['crates', 1], guns: ['guns', 1], scramble: ['scramble', 1], sensors: ['sensors', 1], probe: ['sensors', 1], docks: ['docks', 1], drive: ['drive', 1],
  sickbay: ['sickbay', 1], school: ['school', 1], pods: ['school', 2], smelter: ['salvage', 1], plating: ['stealth', 1], jammer: ['stealth', 2],
};
/** This one let the ark be called twice. */
const TWICE = 'standby', CALLED = ['crates', 'guns', 'scramble'];
/** The parts that every campaign had from before they were bought. */
export const GIVEN_PARTS = ['bay-2', 'bay-3', ...CALLED];

/** The mods that an ark with these parts has now. */
export function fromParts(kept: readonly string[] = []): FittedMod[] {
  const has = kept.flatMap((part) => (Object.hasOwn(PARTS, part) ? [PARTS[part]] : []));
  return [...new Set(has.map(([id]) => id))].map((id) => ({ id, level: CALLED.includes(id) && kept.includes(TWICE) ? 2 : Math.max(...has.filter(([mod]) => mod === id).map(([, level]) => level)) }));
}

/** Give a campaign from before there were mods those that its parts come to, however many slots they take, and picks for the slots that are left. */
export function withMods(c: Campaign, { refits = [], plans = [] }: { refits?: string[]; plans?: string[] }): void {
  const { state } = c, planned = fromParts(plans).map((m) => m.id);
  state.mods = fromParts(refits);
  offerMods(c, freeSlots(c));
  if (planned.length) (state.modOffers ??= []).push(planned);
}

/** Do the parts and plans that a state from before there were mods may have make sense? */
export const partsFit = (from: object = {}): boolean => [(from as { refits?: unknown }).refits, (from as { plans?: unknown }).plans].every((ids) => ids === undefined || (Array.isArray(ids) && ids.every((id) => typeof id === 'string')));

/** Does this make sense in a campaign's state? */
export function modsFit({ mods = [], modOffers = [], modDraws = 0 }: Pick<CampaignState, 'mods' | 'modOffers' | 'modDraws'>): boolean {
  return mods.every((m) => typeof m.id === 'string' && Number.isSafeInteger(m.level) && m.level > 0) && new Set(mods.map((m) => m.id)).size === mods.length
    && modOffers.every((ids) => ids.length > 0 && ids.every((id) => typeof id === 'string')) && Number.isSafeInteger(modDraws) && modDraws >= 0;
}
