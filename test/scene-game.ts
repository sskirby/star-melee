// Fights in the real game with its real Renderer (test/bare-game.ts), for the tests of what is in the scene (test/scene*.test.ts).
import assert from 'node:assert/strict';
import { Mesh } from 'three';
import type { Object3D, RingGeometry } from 'three';
import { openGame } from './bare-game.ts';
import { byId } from './arena.ts';
import { wellEquipped } from './helpers.ts';
import type { Game } from '../src/main.ts';
import type { Ship } from '../src/entities.ts';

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
export function play(k: Game, frames: number, fps = 60): void { for (let i = 0; i < frames; i++) k.tick(1 / fps); }
/** Have a ship lay mines, as none of the game's does. */
export function layMines(s: Ship): void { s.cfg = { ...s.cfg, secondary: byId('mine_layer').secondary }; }
/** Use an ability on a full battery. */
export function use(w: NonNullable<Game['world']>, s: Ship, slot: 'primary' | 'secondary'): void {
  s.energy = s.cfg.energy.max;
  s.cd.primary = s.cd.secondary = 0;
  w.useAbility(s, slot);
}
export const near = (a: number, b: number, off: number, what?: string) => assert.ok(Math.abs(a - b) <= off, `${what ?? 'a number'}: ${a}, not ${b}`);
/** The one situation that `shared` holds: the last that was asked for, so that the games before it can be let go. */
export let held: { make: () => Promise<unknown>; made: Promise<unknown> } | undefined;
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

/** Each ship's start ring after `seconds` of a fresh duel: whether it shows, how far through it is, and the plain ring it ends on. */
export function startRings(k: Game, seconds: number, setup: () => void = () => {}, humans = [true, true]) {
  k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans, seed: 5 });
  k.setRendering(true);
  setup();
  play(k, Math.round(seconds * 60));
  return k.world!.ships.map((s) => {
    const { highlight, model } = k.renderer.shipView(s.id)!;
    if (!highlight) return null;
    const { mesh } = highlight, u = mesh.material.uniforms, size = model.root.scale.x, quad = mesh.scale.x * size; // world units per quad unit
    const { innerRadius, outerRadius } = (model.ring!.geometry as RingGeometry).parameters;
    return { visible: mesh.visible, through: u.uK.value as number, alpha: u.uAlpha.value as number, end: u.uEnd.value * quad, width: u.uW.value * 2 * quad, inner: innerRadius * size, outer: outerRadius * size };
  });
}
export const shown = (rings: ReturnType<typeof startRings>) => rings.map((ring) => ring && ring.visible);

/** The battle of the flagship, in a new campaign with a well-equipped fleet, flown by the player or by the crew. `escorts`: how many come along. */
export function attackFlagship(k: Game, crewFlies = false, escorts?: number): void {
  k.setMode('campaign');
  k.campaign.startNew(7);
  wellEquipped(k.campaign.run!);
  k.campaign.run!.state.ark = { ...k.campaign.run!.state.flagship };
  if (escorts !== undefined) k.campaign.run!.state.escorts.length = escorts;
  k.campaign.onMap((c) => c.attackFlagship(), crewFlies);
}

/** Everything a view is made of. */
export function parts<T>(o: Object3D, of: (m: Mesh) => T): T[] {
  const found: T[] = [];
  o.traverse((x) => { const part = of(x as Mesh); if (part) found.push(part); });
  return found;
}
