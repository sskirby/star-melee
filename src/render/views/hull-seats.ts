// Where what has latched on to a ship sits on its hull as drawn: its limpets (limpets.ts), leeches and boarders (props.ts).
// The simulation has them a little way inside the circle it counts a ship as, or a part of a flagship: under the decks, on a hull with
// any. A rock that hits them does so at the edge (rockHitsHull, src/sim/encounters/bumps.ts), so that is where they are drawn, on top of the hull.

import * as THREE from 'three';
import { middleUnder } from '../../sim/ship/flagship-hull.ts';
import type { Ship } from '../../sim/world/world.ts';
import type { ShipModel } from '../models/models.ts';

/** How near two may sit, as a share of both their sizes: those that come from one side would sit in a heap. */
const ELBOW_ROOM = 0.75;
/** How far round where it sits it looks for the top of the hull, as a share of its size. */
const FEET = 0.6;
/** About how many corners of the hull it chooses from: a detailed one has ten times as many, and they are close together. */
const CORNERS = 20000;
/** Higher than any hull, in its own size. */
const ABOVE = 10;
/** Added to the distance (squared) of a place that is taken: more than any on a hull. */
const TAKEN = 1e6;

/** Something latched on: a drone or a limpet. `x` and `y`: where the simulation has it, in the ship's own frame. */
interface Latched {
  id: number;
  x: number;
  y: number;
  /** The size it is drawn at. */
  r: number;
}

interface Taken {
  /** Moves with the part of the hull it is fixed to, in the body's own size. */
  at: THREE.Object3D;
  x: number;
  y: number;
  /** Where that is, on the body as it was then. */
  seat: THREE.Vector3;
  r: number;
}

export class HullSeats {
  /** By the id of who sits there. */
  private readonly taken = new Map<number, Taken>();
  private readonly model: ShipModel;
  /** The solid parts of the hull: what one can sit on. (Not its lights, which blink.) */
  private readonly hull: {
    mesh: THREE.Mesh;
    /** Does the hull move it, or what it is part of? */
    moves: boolean;
  }[] = [];

  constructor(model: ShipModel) {
    this.model = model;
    model.body.traverse((o) => {
      if (o instanceof THREE.Mesh && !(o.material instanceof THREE.MeshBasicMaterial))
        this.hull.push({ mesh: o, moves: this.moves(o) });
    });
  }

  /** How big something of size 1 is on the body, which is scaled up to the ship. */
  get scale(): number {
    return 1 / this.model.root.scale.x;
  }

  /** The seat of `l` on `ship`, a ship of the size this hull is for, posed as it is now: the same as before, unless the hull under it was shot away or it turns out to have landed elsewhere (online). */
  of(l: Latched, ship: Ship): THREE.Object3D {
    const had = this.taken.get(l.id);
    if (had && had.x === l.x && had.y === l.y && this.shows(had.at.parent)) return had.at;
    this.free(l.id);
    const { body } = this.model,
      size = this.scale,
      under = middleUnder(ship, l);
    // From where a rock would hit it: on a thin hull that is some way out, and the nearest of it is a tip, or an edge.
    const dx = l.x - under.x,
      dy = l.y - under.y,
      out = under.r / (Math.hypot(dx, dy) || 1);
    const { on, seat } = this.seatFor((under.x + dx * out) * size, (under.y + dy * out) * size, l.r * size),
      at = new THREE.Object3D();
    at.position.copy(seat);
    body.add(at);
    on.attach(at);
    this.taken.set(l.id, { at, x: l.x, y: l.y, seat, r: l.r * size });
    return at;
  }

  /** Where in the scene the seat of this drone or limpet (id) is, if it has one here. */
  placeOf(id: number): THREE.Vector3 | undefined {
    return this.taken.get(id)?.at.getWorldPosition(new THREE.Vector3());
  }

  /** Only these still sit here. */
  keep(sits: (id: number) => boolean): void {
    for (const id of this.taken.keys()) if (!sits(id)) this.free(id);
  }

  private free(id: number): void {
    this.taken.get(id)?.at.removeFromParent();
    this.taken.delete(id);
  }

  private moves(o: THREE.Object3D | null): boolean {
    for (; o && o !== this.model.body; o = o.parent) if (o.userData.moving && !o.userData.steady) return true;
    return false;
  }

  /** Whether this part of the hull is there to be seen (whatever hides the whole ship). */
  private shows(o: THREE.Object3D | null): boolean {
    for (; o && o !== this.model.body; o = o.parent) if (!o.visible) return false;
    return !!o;
  }

  /**
   * The point of the hull nearest to this place with nothing else that sits too near it (or the nearest at all, on a full hull),
   * as high as the hull is there, and the part it is on. It looks at the corners of the hull's shapes: much quicker than casting many rays at them.
   */
  private seatFor(x: number, y: number, r: number): { on: THREE.Object3D; seat: THREE.Vector3 } {
    const { body } = this.model,
      others = [...this.taken.values()];
    body.updateWorldMatrix(true, true);
    const toBody = body.matrixWorld.clone().invert();
    const shown = this.hull.filter(({ mesh }) => this.shows(mesh)),
      still = shown.filter((p) => !p.moves);
    const seat = new THREE.Vector3(x, y, 0);
    let on: THREE.Object3D = body,
      top = -Infinity,
      nearest = Infinity;
    // (On a spinning ring it would circle the ship: it takes a part that moves only on a hull with no other.)
    const parts = (still.length ? still : shown).map(({ mesh }) => ({
      mesh,
      at: mesh.geometry.attributes.position,
      m: new THREE.Matrix4().multiplyMatrices(toBody, mesh.matrixWorld).elements,
    }));
    const skip = Math.ceil(parts.reduce((n, { at }) => n + at.count, 0) / CORNERS);
    for (const { at, m } of parts) {
      for (let i = 0; i < at.count; i += skip) {
        const px = at.getX(i),
          py = at.getY(i),
          pz = at.getZ(i);
        const vx = m[0] * px + m[4] * py + m[8] * pz + m[12],
          vy = m[1] * px + m[5] * py + m[9] * pz + m[13];
        let d = (vx - x) ** 2 + (vy - y) ** 2;
        if (d >= nearest) continue;
        if (others.some((o) => (o.seat.x - vx) ** 2 + (o.seat.y - vy) ** 2 < ((r + o.r) * ELBOW_ROOM) ** 2)) d += TAKEN; // any free place comes before these
        if (d < nearest) {
          nearest = d;
          seat.set(vx, vy, 0);
        }
      }
    }
    for (const { mesh, at, m } of parts) {
      for (let i = 0; i < at.count; i++) {
        const px = at.getX(i),
          py = at.getY(i),
          pz = at.getZ(i),
          z = m[2] * px + m[6] * py + m[10] * pz + m[14];
        if (z <= top) continue;
        const vx = m[0] * px + m[4] * py + m[8] * pz + m[12],
          vy = m[1] * px + m[5] * py + m[9] * pz + m[13];
        if ((vx - seat.x) ** 2 + (vy - seat.y) ** 2 <= (r * FEET) ** 2) {
          top = z;
          on = mesh;
        }
      }
    }
    if (on === body) return { on, seat };
    // The middle of a wide flat deck has no corners near it: one ray from above finds that.
    const from = body.localToWorld(seat.clone().setZ(ABOVE)),
      down = new THREE.Vector3(0, 0, -1).transformDirection(body.matrixWorld);
    const [hit] = new THREE.Raycaster(from, down).intersectObjects(
        parts.map((p) => p.mesh),
        false,
      ),
      z = hit ? body.worldToLocal(hit.point.clone()).z : -Infinity;
    return { on: z > top ? hit.object : on, seat: seat.setZ(Math.max(top, z)) };
  }
}
