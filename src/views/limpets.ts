// The limpets clamped to a ship's hull (Ship.limpets): the same model as one in flight (src/props.ts), without its
// exhaust. Each is fixed to the part of the hull it sits on, so it turns, swings, blows up and vanishes under a cloak with that.

import * as THREE from 'three';
import { animateParts, buildDrone, EXHAUST } from '../props.ts';
import { middleUnder } from '../sim/flagship.ts';
import type { Limpet, Ship } from '../sim.ts';
import type { ShipModel } from '../models.ts';
import type { ViewHost } from './view.ts';

/** How far out from the middle (of the ship, or of the part of a flagship that it is on) it makes for, as a share of how far out it hit: hulls aren't round, and their tips are thin. */
const INWARD = 0.4;
/** How near two may sit, as a share of their size: limpets that come from one side would sit in a heap. */
const ELBOW_ROOM = 1.5;
/** How far round where it sits it looks for the top of the hull, as a share of its size. */
const FEET = 0.6;
/** How far into the hull its feet go, as a share of its size. */
const SUNK = 0.15;
/** The biggest one is drawn, as a share of the ship's size: at its own, a few would hide a small fighter. */
const BIGGEST = 0.24;
/** About how many corners of the hull it chooses from: a detailed one has ten times as many, and they are close together. */
const CORNERS = 20000;
/** Higher than any hull, in its own size. */
const ABOVE = 10;
/** Added to the distance (squared) of a place that is taken: more than any on a hull. */
const TAKEN = 1e6;

interface Clamped { obj: THREE.Object3D; moving: THREE.Object3D[]; x: number; y: number; player: number; /** Where it sits, on the body as it was then. */ seat: THREE.Vector3 }

export class HullLimpets {
  /** Those that are drawn, by id. */
  private readonly drawn = new Map<number, Clamped>();
  private readonly host: ViewHost;
  private readonly model: ShipModel;
  /** The solid parts of the hull: what a limpet can sit on. (Not its lights, which blink.) */
  private readonly hull: { mesh: THREE.Mesh; /** Does the hull move it, or what it is part of? */ moves: boolean }[] = [];

  constructor(host: ViewHost, model: ShipModel) {
    this.host = host;
    this.model = model;
    model.body.traverse((o) => { if (o instanceof THREE.Mesh && !(o.material instanceof THREE.MeshBasicMaterial)) this.hull.push({ mesh: o, moves: this.moves(o) }); });
  }

  /** Draw the limpets on `e`, a ship of the size this hull is for. */
  update(e: Ship, time: number, frameDt: number): void {
    const { limpets } = e;
    if (!limpets && !this.drawn.size) return;
    // One moves if the hull under it is shot away, or if it turns out to have landed elsewhere (online).
    for (const [id, c] of this.drawn) {
      if (limpets?.some((l) => l.id === id && l.x === c.x && l.y === c.y && l.player === c.player) && this.shows(c.obj.parent)) continue;
      c.obj.removeFromParent();
      this.drawn.delete(id);
    }
    for (const l of limpets ?? []) {
      if (!this.drawn.has(l.id)) this.drawn.set(l.id, this.clamp(l, e));
      animateParts(this.drawn.get(l.id)!.moving, time, frameDt, l.id);
    }
  }

  private clamp(l: Limpet, ship: Ship): Clamped {
    const { body, root } = this.model, size = 1 / root.scale.x, r = Math.min(l.r, ship.r * BIGGEST) * size;
    const { obj, anim } = buildDrone('limpet', this.host.colors[l.player] ?? '#ffffff', { color: l.hull });
    obj.getObjectByName(EXHAUST)?.removeFromParent();
    obj.traverse((o) => { o.userData.fxSkip = true; }); // (a flash of the hull leaves it out)
    const from = middleUnder(ship, l), inward = (at: number, middle: number) => (middle + (at - middle) * INWARD) * size;
    const { on, seat } = this.seatFor(inward(l.x, from.x), inward(l.y, from.y), r);
    obj.scale.setScalar(r);
    obj.position.copy(seat).setZ(seat.z - r * SUNK);
    body.add(obj);
    on.attach(obj);
    return { obj, moving: anim.filter((o) => o.name !== EXHAUST), x: l.x, y: l.y, player: l.player, seat };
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
   * The point of the hull nearest to this place with no other limpet too near it (or the nearest at all, on a full hull),
   * as high as the hull is there, and the part it is on. It looks at the corners of the hull's shapes: much quicker than casting many rays at them.
   */
  private seatFor(x: number, y: number, r: number): { on: THREE.Object3D; seat: THREE.Vector3 } {
    const { body } = this.model, others = [...this.drawn.values()].map((c) => c.seat);
    body.updateWorldMatrix(true, true);
    const toBody = body.matrixWorld.clone().invert();
    const shown = this.hull.filter(({ mesh }) => this.shows(mesh)), still = shown.filter((p) => !p.moves);
    const seat = new THREE.Vector3(x, y, 0);
    let on: THREE.Object3D = body, top = -Infinity, nearest = Infinity;
    // (A limpet on a spinning ring would circle the ship: it takes a part that moves only on a hull with no other.)
    const parts = (still.length ? still : shown).map(({ mesh }) => ({ mesh, at: mesh.geometry.attributes.position, m: new THREE.Matrix4().multiplyMatrices(toBody, mesh.matrixWorld).elements }));
    const skip = Math.ceil(parts.reduce((n, { at }) => n + at.count, 0) / CORNERS);
    for (const { at, m } of parts) {
      for (let i = 0; i < at.count; i += skip) {
        const px = at.getX(i), py = at.getY(i), pz = at.getZ(i);
        const vx = m[0] * px + m[4] * py + m[8] * pz + m[12], vy = m[1] * px + m[5] * py + m[9] * pz + m[13];
        let d = (vx - x) ** 2 + (vy - y) ** 2;
        if (d >= nearest) continue;
        if (others.some((o) => (o.x - vx) ** 2 + (o.y - vy) ** 2 < (r * ELBOW_ROOM) ** 2)) d += TAKEN; // any free place comes before these
        if (d < nearest) { nearest = d; seat.set(vx, vy, 0); }
      }
    }
    for (const { mesh, at, m } of parts) {
      for (let i = 0; i < at.count; i++) {
        const px = at.getX(i), py = at.getY(i), pz = at.getZ(i), z = m[2] * px + m[6] * py + m[10] * pz + m[14];
        if (z <= top) continue;
        const vx = m[0] * px + m[4] * py + m[8] * pz + m[12], vy = m[1] * px + m[5] * py + m[9] * pz + m[13];
        if ((vx - seat.x) ** 2 + (vy - seat.y) ** 2 <= (r * FEET) ** 2) { top = z; on = mesh; }
      }
    }
    if (on === body) return { on, seat };
    // The middle of a wide flat deck has no corners near it: one ray from above finds that.
    const from = body.localToWorld(seat.clone().setZ(ABOVE)), down = new THREE.Vector3(0, 0, -1).transformDirection(body.matrixWorld);
    const [deck] = new THREE.Raycaster(from, down).intersectObjects(parts.map((p) => p.mesh), false);
    const z = deck ? body.worldToLocal(deck.point.clone()).z : -Infinity;
    return z > top ? { on: deck.object, seat: seat.setZ(z) } : { on, seat: seat.setZ(top) };
  }
}
