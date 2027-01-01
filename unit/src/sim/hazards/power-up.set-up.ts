// Fights with power-ups, for the tests of them.
import { config } from '../arena.ts';
import type { GameConfig, PowerUpKind } from '../../../../src/config/types.ts';

/** `rules` with power-ups on. */
export const withPowerUps = (rules: GameConfig, patch: Partial<GameConfig['powerUps']> = {}): GameConfig => ({
  ...rules,
  powerUps: { ...config.powerUps, ...patch },
});

/** The shipped kind of power-up that has this effect. */
export const kindWith = (effect: keyof PowerUpKind): PowerUpKind => config.powerUps.kinds.find((k) => k[effect])!;
