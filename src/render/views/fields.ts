// Things that fill an area or stand in space: gravity wells, psionic storms,
// flak clouds, burning exhaust, tears in spacetime, the ways back from a fold and light walls. Their shaders and shapes are in src/render/fx.

import * as THREE from 'three';
import { wellView, stormView, tearView, foldView, type FieldView } from '../fx/fields.ts';
import { WallSegment } from '../fx/beams.ts';
import { FULL_TURN } from '../../maths/angles.ts';
import { Emission } from '../emission.ts';
import type { Wall, Well, World, Zone } from '../../sim/world/world.ts';
import type { EntityView, ViewHost } from './view.ts';

/** How many specks of matter fall into a gravity well per second. */
const INFALL_RATE = 120;

/** How much of a timed field's life is over: 0 when new, 1 at the end. */
function lifeSpent(e: { t: number; duration: number }): number {
  return 1 - Math.max(0, e.t / e.duration);
}

export class WellView implements EntityView<Well> {
  host: ViewHost;
  obj: THREE.Object3D;
  field: FieldView;
  infall = new Emission();

  constructor(host: ViewHost, e: Well) {
    this.host = host;
    this.field = wellView(e.color, e.radius, e.r);
    this.obj = this.field.obj;
    host.root.add(this.obj);
  }

  update(e: Well, world: World, frameDt: number): void {
    this.field.update(world.time, lifeSpent(e));
    for (let n = this.infall.due(INFALL_RATE, frameDt); n > 0; n--) this.infallingSpeck(e);
  }

  /** A speck of matter starting somewhere in the well's pull and spiralling in to the centre. */
  infallingSpeck(e: Well): void {
    const { rng } = this.host;
    const angle = rng() * FULL_TURN,
      distance = e.radius * (0.35 + 0.4 * rng());
    const speed = 90 + 60 * rng();
    const outX = Math.cos(angle),
      outY = Math.sin(angle);
    // Inward at `speed`, with a sideways part that makes it spiral; it lives just long enough to arrive.
    this.host.spawnParticles(
      e.x + outX * distance,
      e.y + outY * distance,
      1,
      e.color,
      5,
      distance / speed,
      -outX * speed - outY * speed * 0.6,
      -outY * speed + outX * speed * 0.6,
    );
  }

  dispose(): void {
    this.field.dispose();
  }
}

export class StormView implements EntityView<Zone> {
  obj: THREE.Object3D;
  field: FieldView;

  constructor(host: ViewHost, e: Zone) {
    this.field = stormView(e.color, e.radius, e.id);
    this.obj = this.field.obj;
    host.root.add(this.obj);
  }

  update(e: Zone, world: World): void {
    this.field.update(world.time, lifeSpent(e));
  }

  dispose(): void {
    this.field.dispose();
  }
}

/** A cloud that is drawn in a batch with all the others of its kind (src/render/fx/clouds.ts), so it has no meshes of its own. */
class CloudView {
  obj = new THREE.Object3D();
  host: ViewHost;
  color: THREE.Color;

  constructor(host: ViewHost, e: Zone) {
    this.host = host;
    this.color = new THREE.Color(e.color);
  }

  dispose(): void {}
}

export class FlakView extends CloudView implements EntityView<Zone> {
  update(e: Zone): void {
    this.host.clouds.flak(e.x, e.y, e.radius, this.color, e.id, e.duration - e.t, lifeSpent(e));
  }
}

/** A bit of the burning trail behind a ship with a hot exhaust. */
export class FireView extends CloudView implements EntityView<Zone> {
  update(e: Zone): void {
    this.host.clouds.fire(e.x, e.y, e.radius, this.color, e.id, e.duration - e.t, lifeSpent(e));
  }
}

/** A tear in spacetime, where a maneuver left one. */
export class TearView implements EntityView<Zone> {
  obj: THREE.Object3D;
  field: FieldView;

  constructor(host: ViewHost, e: Zone) {
    this.field = tearView(e.color, e.radius, e.id, e.duration);
    this.obj = this.field.obj;
    host.root.add(this.obj);
  }

  update(e: Zone, world: World): void {
    this.field.update(world.time, lifeSpent(e));
  }

  dispose(): void {
    this.field.dispose();
  }
}

/** The place that a ship may still jump back to. */
export class FoldView implements EntityView<Zone> {
  obj: THREE.Object3D;
  field: FieldView;

  constructor(host: ViewHost, e: Zone) {
    this.field = foldView(e.color, e.radius);
    this.obj = this.field.obj;
    host.root.add(this.obj);
  }

  update(e: Zone, world: World): void {
    this.field.update(world.time, lifeSpent(e));
  }

  dispose(): void {
    this.field.dispose();
  }
}

export class WallView implements EntityView<Wall> {
  obj: THREE.Object3D;
  wall: WallSegment;

  constructor(host: ViewHost, e: Wall) {
    this.wall = new WallSegment(host.fxHost, e);
    this.obj = this.wall.mesh;
  }

  update(e: Wall, world: World): void {
    this.wall.update(e, world.time);
  }

  dispose(): void {
    this.wall.dispose();
  }
}
