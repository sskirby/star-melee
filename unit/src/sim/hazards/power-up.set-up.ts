// Fights with power-ups, for the tests of them.
import { config } from '../arena.ts';
import type { GameConfig } from '../../../../src/config/types.ts';

/** `rules` with power-ups on. */
export const withPowerUps = (rules: GameConfig, patch: Partial<GameConfig['powerUps']> = {}): GameConfig => ({
  ...rules,
  powerUps: { ...config.powerUps, ...patch },
});
