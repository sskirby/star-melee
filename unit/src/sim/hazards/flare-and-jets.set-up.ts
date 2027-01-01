// Arenas with hazards, for the tests of them.
import { Fight } from '../../../../src/sim/fight.ts';
import { degrees, radians } from '../../../../src/maths/angles.ts';
import { byId, calm, config, oneBody, put } from '../arena.ts';
import type { CentralBodyKind, GameConfig, IonJetConfig } from '../../../../src/config/types.ts';

/** A `kind` of central body (the shipped type of that name; terran for a planet), no gravity, no asteroids, ships at rest: only the hazard moves them. */
export const weightless = (kind: CentralBodyKind): GameConfig => ({
  ...oneBody({ ...calm, variety: config.variety }, kind === 'planet' ? 'terran' : kind),
  physics: { ...calm.physics, gravitationalConstant: 0 },
  match: { ...calm.match, startOrbiting: false },
  centralBody: { ...calm.centralBody }, // its own, for a test to change
});
const flares = calm.centralBody.solarFlares!;
const jets = calm.centralBody.ionJets!;

/** A world round a `kind` of central body, its ships parked at (x, y), and its hazard just starting its warning, pointing along +x. */
export function around(kind: CentralBodyKind | GameConfig, ...at: [number, number][]) {
  const game = typeof kind === 'string' ? weightless(kind) : kind;
  const cfgs = at.map(() => byId('red_marlin'));
  const w = new Fight(game, cfgs, { seed: 3 });
  at.forEach(([x, y], i) => put(w.ships[i], x, y, { angle: radians(Math.PI / 2) }));
  const h = w.hazards[0];
  const warning = w.hazards[0].type === 'flare' ? flares.warning : jets.warning;
  Object.assign(h, { phase: 'warning', t: warning, duration: warning, angle: radians(0) });
  return { w, h, ships: w.ships };
}

/** These rules with ion jets that don't turn, so that what is in them stays in them. `more` changes them further. */
export function holdingJets(game = weightless('blackHole'), more: Partial<IonJetConfig> = {}): GameConfig {
  game.centralBody.ionJets = { ...jets, precessionDegreesPerSecond: degrees(0), ...more };
  return game;
}

/** A kind of central body whose hazard is firing along +x and stays there, and an enemy pair well out of its way. */
export function firing(kind: 'star' | 'blackHole', a: string, b = 'red_marlin') {
  const game = holdingJets(weightless(kind));
  const w = new Fight(game, [byId(a), byId(b)], { seed: 3 });
  put(w.ships[0], 0, 700, { angle: radians(Math.PI / 2) });
  put(w.ships[1], 0, -700, { angle: radians(Math.PI / 2) });
  const h = Object.assign(w.hazards[0], {
    phase: 'firing',
    t: jets.duration,
    duration: jets.duration,
    angle: radians(0),
    front: w.centralBody.r,
  });
  return { w, h, s: w.ships[0], t: w.ships[1] };
}
