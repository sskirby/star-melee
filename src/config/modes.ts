// The ways to play, as the menu lists them.

/** A campaign (src/campaign/campaign.ts) is for one player, and never online. A gauntlet is for one (src/gauntlet/gauntlet.ts), or for two at one keyboard or online (src/gauntlet/coop.ts). */
export type Mode = MatchMode | 'campaign';

/** Every mode, in the order of the menu. `againstComputer`: one side is the computer's, and brings its own hazards. `online`: can be played online. */
const ABOUT: { readonly [M in Mode]: { againstComputer: boolean; online: M extends MatchMode ? true : false } } = {
  duel: { againstComputer: false, online: true },
  melee: { againstComputer: false, online: true },
  gauntlet: { againstComputer: true, online: true },
  campaign: { againstComputer: true, online: false },
};

export const MODES = Object.keys(ABOUT) as readonly Mode[];

/** The tabs of the menu. A duel is one of the sides to pick for a melee there (MatchFlow.pickSides), with its own rules and screens all the same. */
export type Tab = Exclude<Mode, 'duel'>;
export const TABS: readonly Tab[] = ['melee', 'gauntlet', 'campaign'];
export const tabOf = (mode: Mode): Tab => (mode === 'duel' ? 'melee' : mode);

export const isMode = (v: unknown): v is Mode => (MODES as readonly unknown[]).includes(v);

export const isAgainstComputer = (mode: Mode): boolean => ABOUT[mode].againstComputer;

export const isOnlineMode = (mode: Mode): mode is MatchMode => ABOUT[mode].online;

/** (Online a gauntlet is always the one for two: src/gauntlet/coop.ts.) */
export type MatchMode = 'duel' | 'melee' | 'gauntlet';
