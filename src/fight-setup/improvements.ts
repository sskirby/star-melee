// Improvements of the campaign's blueprints: which there are, which a blueprint can still take, and what they make of its
// ships. An improvement is an upgrade of the gauntlet (config/gauntlet.json, src/gauntlet/gauntlet.ts), one of the campaign's own,
// which make a ship cheaper to build, the signature of one ship, which changes its abilities (in the ship's own file), or a graft: the
// special of another ship, in place of its own. What the player has is in the campaign's state (src/campaign/campaign.ts).

import { suits, withUpgrade } from './upgrades.ts';
import type { Ability, FittedShip, GauntletUpgrade, ShipConfig, ShipSignature } from '../config/types.ts';
import type { CampaignConfig, CampaignImprovement } from '../config/campaign-types.ts';
import { withChange } from '../config/config.ts';
import { lookUp } from '../maths/util.ts';

/** An upgrade, or a ship's signature or a graft in the form of one. */
export type Fitting = GauntletUpgrade & {
  signature?: ShipSignature & { ship: string };
  graft?: { from: ShipConfig; special: Ability };
};
/** An improvement as the campaign has it, wherever it comes from. */
export type Improvement = Fitting & { room: number; build?: CampaignImprovement['build'] };

/** A star, for every signature. */
const SIGNATURE_ICON =
  'M12 1.500l3.200 6.900 7.500 0.900-5.500 5.200 1.400 7.400L12 18.200l-6.600 3.700 1.400-7.400L1.300 9.300l7.500-0.900z';

/** The id of a ship's signature among the improvements. */
export const signatureId = (ship: string): string => `signature:${ship}`;

/** Two halves joined, for every graft. */
const GRAFT_ICON = 'M3 9h6V6h2v3h2V6h2v3h6v6h-6v3h-2v-3h-2v3H9v-3H3z';

/** The id of the graft that puts this ship's special on another. */
export const graftId = (from: string): string => `graft:${from}`;
/** Is that the id of a graft, if only one from a ship that is not there now? */
export const isGraft = (id: string): boolean => id.startsWith('graft:');

/** A ship's signature, as something to be fitted. Null if it has none. (No other id has a colon.) */
export const signatureOf = ({ id: ship, signature }: ShipConfig): Fitting | null =>
  signature
    ? {
        id: signatureId(ship),
        name: signature.name,
        icon: SIGNATURE_ICON,
        description: signature.description,
        limit: 1,
        signature: { ...signature, ship },
      }
    : null;

/** The graft of this ship's special, which `does` this. Null if it has none. */
export const graftOf = (from: ShipConfig, does?: string): Fitting | null =>
  from.secondary
    ? {
        id: graftId(from.id),
        name: specialOf(from),
        icon: GRAFT_ICON,
        description: does ? `${does}. ` : '',
        limit: 1,
        graft: { from, special: from.secondary },
      }
    : null;

/** All that the campaign can offer. */
export function improvementsOf(
  { blueprints, improvements }: CampaignConfig,
  upgrades: readonly GauntletUpgrade[],
  ships: readonly ShipConfig[],
): Improvement[] {
  const found = blueprints.upgrades.flatMap((id) => upgrades.find((u) => u.id === id) ?? []);
  return [
    ...found.map((u) => ({ ...u, room: 1 })),
    ...improvements
      .filter(({ id }, i) => !found.some((u) => u.id === id) && improvements.findIndex((one) => one.id === id) === i)
      .map((own) => ({ ...own, limit: 1 })),
    ...ships.flatMap((ship) => {
      const own = signatureOf(ship);
      return own ? [{ ...own, room: 1 }] : [];
    }),
    ...graftsOf(blueprints, ships),
  ];
}

/** A graft for each of these ships that has a special, with what it costs a ship to take it. */
function graftsOf(
  { grafts: { does, room } }: CampaignConfig['blueprints'],
  ships: readonly ShipConfig[],
): Improvement[] {
  const price = `Takes the place of a ship's own special${room > 1 ? `, and the room of ${room} improvements` : ''}`;
  return ships.flatMap((from) => {
    const graft = graftOf(from, lookUp(does, from.id));
    return graft ? [{ ...graft, room, description: `${graft.description}${price}` }] : [];
  });
}

/** The gauntlet's upgrades that can be the perk of an ace. */
export const perksOf = ({ aces }: CampaignConfig, upgrades: readonly GauntletUpgrade[]): GauntletUpgrade[] =>
  aces.perks.flatMap((id) => upgrades.find((u) => u.id === id) ?? []);

/** Can a blueprint of this ship that has these improvements take one more, in a blueprint with room for `most`? */
export function takes(ship: ShipConfig, has: readonly Improvement[], one: Improvement, most: number): boolean {
  if (has.reduce((sum, i) => sum + i.room, one.room) > most || has.filter((i) => i.id === one.id).length >= one.limit)
    return false;
  const graft = has.find((i) => i.graft);
  if (one.graft) return !graft && canGraft(ship, has, one) && !has.some((i) => i.signature?.change.secondary);
  if (one.signature) return one.signature.ship === ship.id && !(graft && one.signature.change.secondary);
  return !!one.build || suits(graft ? grafted(ship, graft.graft!) : ship, one);
}

/** Is there any use in that special for a ship that has these improvements: is it another's, and does its battery hold the energy for it? */
export function canGraft(ship: ShipConfig, has: readonly Fitting[], one: Fitting): boolean {
  if (!ship.secondary || one.graft?.from.id === ship.id) return false;
  const { secondary, energy } = improved(ship, [...has, one]);
  return (secondary!.energyCost ?? 0) <= energy.max;
}

/** What a ship's special is called. */
export const specialOf = (ship: ShipConfig): string => ship.secondary?.name || `Special of the ${ship.name}`;

const grafted = <S extends ShipConfig>(ship: S, { from, special }: NonNullable<Fitting['graft']>): S => ({
  ...ship,
  secondary: special,
  description: `Flies with the special of the ${from.name}, in place of its own.`,
});

/** The ship as it is built from a blueprint with these improvements. A graft and its signature come first, whichever came first: the others make those better too. */
export function improved(ship: ShipConfig, has: readonly Fitting[]): FittedShip {
  const graft = has.find((one) => one.graft)?.graft,
    { change = {} } = has.find((one) => one.signature)?.signature ?? {},
    { secondary: _, ...others } = change; // (what its signature does to the special that has gone is nothing for the new one)
  return has.reduce<FittedShip>(
    withUpgrade,
    graft ? withChange(grafted(ship, graft), others) : withChange(ship, change),
  );
}
