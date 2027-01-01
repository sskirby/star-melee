// Fights in the real game with its real Renderer (integration/support/bare-game.ts), for the tests of what is in the scene (integration/render/).
import assert from 'node:assert/strict';
import { Mesh } from 'three';
import type { Object3D } from 'three';
import { setOut } from './campaign-game.ts';
import { openGame } from './bare-game.ts';
import { byId } from '../../unit/src/sim/arena.ts';
import { wellEquipped } from '../../unit/src/campaign/equipped.ts';
import type { Game } from '../../src/app/main.ts';
import type { Ship } from '../../src/sim/entities.ts';

export const NO_KEYS = { thrust: false, left: false, right: false, primary: false, secondary: false };

/** A fight between two players who press nothing, with its scene kept. */
export function fight(k: Game, ships: [string, string], seed = 2): NonNullable<Game['world']> {
  k.startMatch({ ships, humans: [true, true], seed });
  k.startsIn = 0; // (past the countdown)
  k.setRendering(true);
  return k.world!;
}
export async function fighting(ships?: [string, string], seed?: number) {
  const { game: k } = await openGame();
  const w = fight(k, ships ?? [k.config.ships[0].id, k.config.ships[1].id], seed);
  return { k, w, r: k.renderer };
}
export function play(k: Game, frames: number, fps = 60): void {
  for (let i = 0; i < frames; i++) k.tick(1 / fps);
}
/** Have a ship lay mines, as none of the game's does. */
export function layMines(s: Ship): void {
  s.cfg = { ...s.cfg, secondary: byId('mine_layer').secondary };
}
/** Use an ability on a full battery. */
export function use(w: NonNullable<Game['world']>, s: Ship, slot: 'primary' | 'secondary'): void {
  s.energy = s.cfg.energy.max;
  s.cd.primary = s.cd.secondary = 0;
  w.useAbility(s, slot);
}
export const near = (a: number, b: number, off: number, what?: string) =>
  assert.ok(Math.abs(a - b) <= off, `${what ?? 'a number'}: ${a}, not ${b}`);
/** The one situation that `shared` holds: the last that was asked for, so that the games before it can be let go. */
let held: { make: () => Promise<unknown>; made: Promise<unknown> } | undefined;
/**
 * Sets a slow situation up once, for tests next to each other that look at it: building the hulls for a first frame takes
 * about 100 ms, and those of a campaign's battle half a second.
 */
export function shared<T>(make: () => Promise<T>): () => Promise<T> {
  return () => {
    if (held?.make !== make) held = { make, made: make() };
    return held.made as Promise<T>;
  };
}

/** The battle of the flagship, in a new campaign with a well-equipped fleet, flown by the player or by the crew. `escorts`: how many come along. */
export function attackFlagship(k: Game, crewFlies = false, escorts?: number): void {
  k.setMode('campaign');
  setOut(k);
  wellEquipped(k.campaign.run!);
  k.campaign.run!.state.ark = { ...k.campaign.run!.state.flagship };
  if (escorts !== undefined) k.campaign.run!.state.escorts.length = escorts;
  k.campaign.onMap((c) => c.attackFlagship(), crewFlies);
}

/** Everything a view is made of. */
export function parts<T>(o: Object3D, of: (m: Mesh) => T): T[] {
  const found: T[] = [];
  o.traverse((x) => {
    const part = of(x as Mesh);
    if (part) found.push(part);
  });
  return found;
}
