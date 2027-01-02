// The claw on a chain: its jaws gape on the way out and snap shut on whatever it catches. (The chain is the
// ship's: KlawChain, src/render/fx/beams.ts.)

import { approach } from '../../maths/curves.ts';
import { CLAW_HEIGHT } from '../models/claw-shape.ts';
import { PropView } from './props.ts';
import type { Drone, Projectile, World } from '../../sim/world/world.ts';

/** How far each jaw swings out from its place when it gapes, when it holds something, and when it comes home empty, in radians. */
const GAPE = 0.55,
  GRIP = 0.12,
  SHUT = -0.22;
/** How fast the jaws move: the share of the way they go each second (see `approach`). */
const SNAP = 22;

export class ClawView extends PropView {
  open = SHUT;

  override update(e: Drone | Projectile, world: World, frameDt: number): void {
    super.update(e, world, frameDt);
    if (e.kind !== 'projectile') return;
    this.obj.position.z = CLAW_HEIGHT;
    const empty = e.returning ? SHUT : GAPE,
      want = e.grip || holdsCargo(world, e) ? GRIP : empty;
    this.open = approach(this.open, want, SNAP, frameDt);
    for (const part of this.moving ?? []) if (part.userData.anim.type === 'jaw') part.rotation.z = this.open;
  }
}

function holdsCargo(world: World, claw: Projectile): boolean {
  return [world.asteroids, world.powerUps].some((list) => list.some((c) => c.carried?.by === claw.id));
}
