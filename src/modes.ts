// The ways to play, as the menu lists them.
import type { MatchMode } from './protocol.ts';

/** A campaign (src/campaign.ts) is for one player, and never online. A gauntlet is for one (src/gauntlet.ts), or for two at one keyboard or online (src/coop.ts). */
export type Mode = MatchMode | 'campaign';

export const MODES: readonly Mode[] = ['duel', 'team', 'melee', 'gauntlet', 'campaign'];

export const isMode = (v: unknown): v is Mode => (MODES as readonly unknown[]).includes(v);

/** One side is the computer's, and brings its own hazards. */
export const isAgainstComputer = (mode: Mode): boolean => mode === 'gauntlet' || mode === 'campaign';

/** Can be played online. */
export const isOnlineMode = (mode: Mode): mode is MatchMode => mode !== 'campaign';
