// The ways to play, as the menu lists them.

/** A campaign (src/campaign/campaign.ts) is for one player, and never online. A gauntlet is for one (src/gauntlet/gauntlet.ts), or for two at one keyboard or online (src/gauntlet/coop.ts). */
export type Mode = MatchMode | 'campaign';

export const MODES: readonly Mode[] = ['duel', 'melee', 'gauntlet', 'campaign'];

/** The tabs of the menu. A duel is one of the sides to pick for a melee there (MatchFlow.pickSides), with its own rules and screens all the same. */
export type Tab = Exclude<Mode, 'duel'>;
export const TABS: readonly Tab[] = ['melee', 'gauntlet', 'campaign'];
export const tabOf = (mode: Mode): Tab => (mode === 'duel' ? 'melee' : mode);

export const isMode = (v: unknown): v is Mode => (MODES as readonly unknown[]).includes(v);

/** One side is the computer's, and brings its own hazards. */
export const isAgainstComputer = (mode: Mode): boolean => mode === 'gauntlet' || mode === 'campaign';

/** Can be played online. */
export const isOnlineMode = (mode: Mode): mode is MatchMode => mode !== 'campaign';

/** (Online a gauntlet is always the one for two: src/gauntlet/coop.ts.) */
export type MatchMode = 'duel' | 'melee' | 'gauntlet';
