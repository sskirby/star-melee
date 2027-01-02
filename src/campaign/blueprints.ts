// Blueprints: which ships they are of, how the ark comes by them, from finds and from scans, and the improvements that the player chooses for them.
// What an improvement does to the ships there are: src/campaign/refits.ts.

import type { Campaign } from './campaign.ts';
import type { ShipConfig } from '../config/types.ts';
import { type Improvement, isGraft, takes } from '../fight-setup/improvements.ts';
import { type Rng, lookUp, shuffled } from '../maths/util.ts';

/** Sets the draws of blueprints apart from those of the map and the fights. */
const BLUEPRINT_SEED = 0xb1e;

/** The same for improvements. */
const IMPROVEMENT_SEED = 0x1f3;

/** A ship (id) that can't be built yet, how many scans of it there are and how many it needs. */
export interface Scanned {
  id: string;
  has: number;
  needs: number;
}

/** A ship as it is before any improvement. */
export function shipOf(c: Campaign, id: string): ShipConfig | undefined {
  return c.ships.find((s) => s.id === id);
}

/** The ships that the ark can't build yet, with a balance score in this range. */
export function shipsToLearn(c: Campaign, [min, max]: readonly number[] = [0, Infinity]): ShipConfig[] {
  return c.ships.filter((s) => s.score >= min && s.score <= max && !c.state.blueprints.includes(s.id));
}

/** Blueprints that are new to the ark: of the ships that were beaten first, then of the local ones, then of any. */
export function rollBlueprints(
  c: Campaign,
  count: number,
  { beaten, local }: { beaten: string[]; local: string[] },
): string[] {
  const { blueprints } = c.state,
    rng = c.rngFor(BLUEPRINT_SEED);
  const fresh = (ids: string[]) =>
    shuffled(
      [...new Set(ids)].filter((id) => !blueprints.includes(id)),
      rng,
    );
  return [...new Set([...fresh(beaten), ...fresh(local), ...fresh(c.ships.map((s) => s.id))])].slice(0, count);
}

/** The ark has the blueprint of this ship (id) from now on. */
export function learnBlueprint(c: Campaign, id: string): void {
  c.state.blueprints.push(id);
  learnFromScansAndTidy(c);
}

/** A scan of each of these ships that can't be built yet. Returns the blueprints that come of it. */
export function addScans(c: Campaign, beaten: readonly string[]): string[] {
  const scans = (c.state.scans ??= {});
  for (const id of beaten) if (!c.state.blueprints.includes(id)) scans[id] = (lookUp(scans, id) ?? 0) + 1;
  return learnFromScansAndTidy(c);
}

/** The scans there are of these ships that still can't be built. */
export function scansMade(c: Campaign, beaten: readonly string[]): { scanned?: Scanned[] } {
  const scanned = [...new Set(beaten)].flatMap((id) => scansOf(c, id) ?? []);
  return scanned.length ? { scanned } : {};
}

/** How many scans the ark has of a ship, out of how many it needs. Null if it can build it. */
export function scansOf(c: Campaign, id: string): Scanned | null {
  return c.state.blueprints.includes(id)
    ? null
    : { id, has: lookUp(c.state.scans ?? {}, id) ?? 0, needs: c.rules.blueprints.scans };
}

/** Make blueprints of the scans that are enough for one, and let go of scans and choices that are of no use any more. Returns those blueprints. */
export function learnFromScansAndTidy(c: Campaign): string[] {
  const {
      state,
      rules: {
        blueprints: { scans: enough },
      },
    } = c,
    { scans = {} } = state;
  const learnt = Object.keys(scans).filter((id) => scans[id] >= enough && !state.blueprints.includes(id));
  state.blueprints.push(...learnt);
  for (const id of state.blueprints) delete scans[id];
  c.hear();
  dropUselessOffers(c);
  return learnt;
}

/** Let go of choices that no blueprint can take. (A signature that its ship can't take now never can. One that a tweak has taken away stays, as the player may undo that.) */
function dropUselessOffers(c: Campaign): void {
  const { state } = c,
    may = (id: string) => {
      const one = improvementById(c, id);
      return !!one && anyBlueprintTakes(c, one);
    };
  if (state.offers)
    state.offers = state.offers
      .map((ids) => ids.filter((id) => may(id) || !improvementById(c, id)?.signature))
      .filter((ids) => ids.some(may));
}

/**
 * Lists of improvements to choose from, of those that any of the blueprints can take. So many of each list are signatures, as far as there are any that no list has yet, and now and then one is a graft.
 * `rare`: as many signatures as there are, and then the rare ones. The others only if there are none of either.
 */
export function offerImprovements(c: Campaign, count: number, { rare = false }: { rare?: boolean } = {}): void {
  const { state } = c,
    rng = c.rngFor(IMPROVEMENT_SEED);
  for (let i = 0; i < count; i++) {
    const drawn = rollImprovements(c, rng, rare);
    if (drawn.length) (state.offers ??= []).push(drawn.map((one) => one.id));
  }
}

/** One of those lists. */
function rollImprovements(c: Campaign, rng: Rng, rare: boolean): Improvement[] {
  const { blueprints } = c.rules,
    all = shuffled(
      c.improvements.filter((one) => anyBlueprintTakes(c, one)),
      rng,
    );
  const isOffered = ({ id }: Improvement) => !!c.state.offers?.some((ids) => ids.includes(id)),
    signatures = all
      .filter((one) => one.signature && !isOffered(one))
      .slice(0, rare ? blueprints.choices : blueprints.signatures),
    others = all.filter((one) => !one.signature && !one.graft);
  const grafts = !rare && rng() < blueprints.grafts.chance ? all.filter((one) => one.graft).slice(0, 1) : [],
    scarce = [...signatures, ...others.filter((one) => blueprints.rare.includes(one.id))];
  return (rare && scarce.length ? scarce : [...signatures, ...grafts, ...others]).slice(0, blueprints.choices);
}

/** The improvements that the player may choose one of now. None if there is no such choice. */
export function improvementChoices(c: Campaign): Improvement[] {
  return (c.state.offers?.[0] ?? []).flatMap((id) => improvementById(c, id) ?? []);
}

export function canImprove(c: Campaign, id: string, improvement: string): boolean {
  const one = improvementChoices(c).find((i) => i.id === improvement);
  return c.free && !!one && c.state.blueprints.includes(id) && blueprintTakes(c, id, one);
}

/** Write one of the improvements on offer into a blueprint, and go on to the next choice, if a blueprint can still take one of those. The ships there are stay as they are: `improveBlueprint` (src/campaign/refits.ts) does both. */
export function addImprovement(c: Campaign, id: string, improvement: string): void {
  const { state } = c;
  state.improved = { ...state.improved, [id]: [...idsOfImprovementsOn(c, id), improvement] };
  state.offers = state.offers!.slice(1);
  learnFromScansAndTidy(c);
}

/** What the blueprint of this ship has been improved with (ids), also what a tweak has taken away for now. */
export function idsOfImprovementsOn(c: Campaign, id: string): readonly string[] {
  return lookUp(c.state.improved ?? {}, id) ?? [];
}

/** The improvements that the blueprint of this ship has. */
export function improvementsOn(c: Campaign, id: string): Improvement[] {
  return idsOfImprovementsOn(c, id).flatMap((has) => improvementById(c, has) ?? []);
}

function improvementById(c: Campaign, id: string): Improvement | undefined {
  return c.improvements.find((i) => i.id === id);
}

/** Has any blueprint room for another improvement? */
export function hasRoomToImprove(c: Campaign): boolean {
  return c.improvements.some((one) => anyBlueprintTakes(c, one));
}

function anyBlueprintTakes(c: Campaign, one: Improvement): boolean {
  return (
    (!one.graft || c.state.blueprints.includes(one.graft.from.id)) &&
    c.state.blueprints.some((id) => blueprintTakes(c, id, one))
  );
}

function blueprintTakes(c: Campaign, id: string, one: Improvement): boolean {
  return (
    !((one.graft || one.signature?.change.secondary) && isGrafted(c, id)) &&
    takes(shipOf(c, id)!, improvementsOn(c, id), one, c.ark.room - keptRoom(c, id))
  );
}

/** Has a blueprint a graft? One that a tweak has taken away for now counts too. */
export function isGrafted(c: Campaign, id: string): boolean {
  return idsOfImprovementsOn(c, id).some(isGraft);
}

/** The room of a blueprint that is kept for what a tweak has taken away for now. */
function keptRoom(c: Campaign, id: string): number {
  const gone = idsOfImprovementsOn(c, id).filter((has) => !improvementById(c, has));
  return gone.reduce((sum, has) => sum + (isGraft(has) ? c.rules.blueprints.grafts.room : 1), 0);
}

/** How much room a blueprint has left for improvements. */
export function roomLeft(c: Campaign, id: string): number {
  return Math.max(0, c.ark.room - keptRoom(c, id) - improvementsOn(c, id).reduce((sum, one) => sum + one.room, 0));
}
