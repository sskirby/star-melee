// The way up and down of what circles the central body, when that changes (src/sim/hazards/new-body.ts): mines and platforms are
// launched like rockets. They leave the ground straight up, lean over more and more, and slip into their orbit going
// along it. Those of a body that goes come out of theirs the same way, and dive into it nose first.

import { fromDegrees, times, toRadians, turned } from '../../maths/angles.ts';
import { clamp01, lerp } from '../../maths/curves.ts';
import { cos, sin } from '../../maths/trig.ts';
import { isWhole } from '../world/bodies.ts';
import type { Mine, Platform } from '../world/entities.ts';
import type { World } from '../world/world.ts';

/** How far round the body one goes on its way up. */
const SWING = fromDegrees(70);
/** How big one is drawn as it leaves the ground, as a share of its size, and the share of the way that it comes out of it in. */
const SMALL = 0.4,
  EMERGES = 0.1;

/** How much of the way round is behind it: hardly any while it goes straight up, and most once it is high. */
const wayRound = (p: number): number => p * p * p * (4 - 3 * p);

/** How big one is drawn, as a share of its size: it is full grown just as it gets to its orbit. */
export const grown = ({ presence: p }: Mine | Platform): number =>
  SMALL * clamp01(p / EMERGES) + (1 - SMALL) * wayRound(p);

/** Put a mine or a platform where it is on its orbit, or on its way up to it or down from it. */
export function placeInOrbit(world: World, e: Mine | Platform): void {
  const { arena, centralBody: body } = world,
    { presence } = e;
  if (isWhole(e)) {
    const speed = toRadians(e.spec.orbitSpeed) * e.out;
    arena.place(e, body.x + cos(e.orbit) * e.out, body.y + sin(e.orbit) * e.out);
    e.vx = -sin(e.orbit) * speed;
    e.vy = cos(e.orbit) * speed;
    return;
  }
  const { x, y } = e,
    ahead = times(SWING, (1 - wayRound(presence)) * (e.leaving === 'dive' ? 1 : -1)),
    at = turned(e.orbit, ahead),
    out = lerp(body.r, e.out, height(presence));
  arena.place(e, body.x + cos(at) * out, body.y + sin(at) * out);
  e.vx = arena.dx({ x, y }, e) / world.dt;
  e.vy = arena.dy({ x, y }, e) / world.dt;
}

/** How high one is at `presence`: slow at the ground, and level again as it gets to its orbit. */
const height = (p: number): number => p * p * (6 - 8 * p + 3 * p * p);

/** It stands on the ground, ready to go up. */
export function launch(world: World, e: Mine | Platform): void {
  e.presence = 0;
  placeInOrbit(world, e);
  e.vx = e.vy = 0;
  if (e.kind === 'platform') e.angle = world.arena.bearing(world.centralBody, e);
}
