// The limpets clamped to a ship's hull (Ship.limpets): the same model as one in flight (src/render/models/props.ts), without its
// exhaust. Each is fixed to the part of the hull it sits on (hull-seats.ts), so it turns, swings, blows up and vanishes under a cloak with that.

import * as THREE from 'three';
import { animateParts, buildDrone, EXHAUST } from '../models/props.ts';
import type { Limpet, Ship } from '../../sim/world/world.ts';
import type { ViewHost } from './view.ts';
import type { HullSeats } from './hull-seats.ts';
import type { ShipNumber } from '../../sim/world/seats.ts';

/** How far into the hull its feet go, as a share of its size. */
const SUNK = 0.15;
/** The biggest one is drawn, as a share of the ship's size: at its own, a few would hide a small fighter. */
const BIGGEST = 0.24;

interface Clamped {
  obj: THREE.Object3D;
  moving: THREE.Object3D[];
  player: ShipNumber;
}

export class HullLimpets {
  /** Those that are drawn, by id. */
  private readonly drawn = new Map<number, Clamped>();
  private readonly host: ViewHost;
  private readonly seats: HullSeats;

  constructor(host: ViewHost, seats: HullSeats) {
    this.host = host;
    this.seats = seats;
  }

  /** Draw the limpets on `e`, a ship of the size this hull is for. */
  update(e: Ship, time: number, frameDt: number): void {
    const { limpets } = e;
    if (!limpets && !this.drawn.size) return;
    for (const [id, c] of this.drawn) {
      if (limpets?.some((l) => l.id === id && l.player === c.player)) continue;
      c.obj.removeFromParent();
      this.drawn.delete(id);
    }
    for (const l of limpets ?? []) {
      const r = Math.min(l.r, e.r * BIGGEST),
        at = this.seats.of({ id: l.id, x: l.x, y: l.y, r }, e);
      if (!this.drawn.has(l.id)) this.drawn.set(l.id, this.make(l, r * this.seats.scale));
      const { obj, moving } = this.drawn.get(l.id)!;
      if (obj.parent !== at) at.add(obj);
      animateParts(moving, time, frameDt, l.id);
    }
  }

  private make(l: Limpet, size: number): Clamped {
    const { obj, anim } = buildDrone('limpet', this.host.colors[l.player] ?? '#ffffff', { color: l.hull });
    obj.getObjectByName(EXHAUST)?.removeFromParent();
    obj.traverse((o) => {
      o.userData.fxSkip = true;
    }); // (a flash of the hull leaves it out)
    obj.scale.setScalar(size);
    obj.position.z = -size * SUNK;
    return { obj, moving: anim.filter((o) => o.name !== EXHAUST), player: l.player };
  }
}
