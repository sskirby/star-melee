// The central body: a planet, a star or a black hole, with the rings that mark
// its slingshot zone and its pull. Each match rolls its own (src/sim/world/theme.ts), and the
// renderer makes a new view when it changes.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { FULL_TURN, turnIn } from '../../maths/angles.ts';
import { rampUp } from '../../maths/curves.ts';
import { freeTree } from '../dispose.ts';
import { newReveal, revealed, type Reveal } from '../fx/reveal.ts';
import { blackHoleView, starView, type BodyView } from '../fx/bodies.ts';
import { PlanetLook } from '../fx/planet.ts';
import { settings } from '../../settings/settings.ts';
import type { Theme } from '../../sim/world/theme.ts';
import type { GameConfig } from '../../config/types.ts';
import { clamp } from '../../maths/util.ts';

/** How far out from the middle the line starts and ends, in radii of the body. */
const REACH = 2.2;
/** How much further out it starts for a body that is coming, whose glow would show already, and the share of the change in which it catches up. */
const HIDDEN = 1.6,
  FIRST = 0.15;

export class CentralBodyView {
  obj = new THREE.Group();
  body: Theme['centralBody'];
  /** What turns at the body's rotationSpeed: a planet's surface, a star's, a black hole's horizon. */
  spin: THREE.Object3D;
  /** A planet's look (src/render/fx/planet.ts); null for a star or a black hole. */
  planet: PlanetLook | null = null;
  /** A star's or black hole's animated look (src/render/fx/bodies.ts); null for a planet. */
  look: BodyView | null = null;
  /** The dashed ring marking the slingshot zone (turns slowly). */
  slingRing: THREE.Mesh | null = null;
  /** The faint rings that hint at its pull. */
  gravityRings = new THREE.Group();

  /** The line along which it gives way to another body, or shows up behind one. */
  readonly reveal: Reveal;
  /** The rings, and how strongly each shows. */
  private readonly rings: { material: THREE.MeshBasicMaterial; opacity: number }[] = [];

  /** `lowPower`: make a planet's pictures smaller, for a phone or tablet. */
  constructor(game: GameConfig, p: Theme['centralBody'], lowPower: boolean) {
    const at = game.centralBody;
    this.body = p;
    this.obj.position.set(at.x, at.y, 0);
    const atmoColor = p.atmosphereColor ?? '#6ab8ff';
    if (p.kind === 'planet') {
      this.planet = new PlanetLook(p, lowPower);
      this.obj.add(this.planet.obj);
      this.spin = this.planet.spin;
    } else {
      this.look = p.kind === 'star' ? starView(p) : blackHoleView(p);
      this.obj.add(this.look.obj);
      this.spin = this.look.spin;
    }

    // The slingshot zone: inside this dashed ring, ships fall faster, and engines are stronger and may pass top speed.
    const sling = at.slingshot && at.slingshot.radiusMultiplier > 0 ? at.slingshot.radiusMultiplier : 0;
    if (sling) {
      const r = p.radius * sling,
        dashes = 48,
        mat = new THREE.MeshBasicMaterial({ color: atmoColor, transparent: true, opacity: 0.22, depthWrite: false });
      const dash = FULL_TURN / dashes;
      // One shape for all the dashes: one draw, and it reaches the GPU whole
      // (as separate meshes, each dash was uploaded only once it came into view).
      const parts = Array.from(
        { length: dashes },
        (_, i) => new THREE.RingGeometry(r - 1.2, r + 1.2, 6, 1, i * dash, dash * 0.55),
      );
      const ring = new THREE.Mesh(mergeGeometries(parts), mat);
      for (const g of parts) g.dispose();
      ring.position.z = -p.radius;
      this.obj.add(ring);
      this.slingRing = ring;
    }

    // Ring spacing follows the body's size; brightness hints at its pull.
    const pull = clamp(p.mass / at.mass, 0.6, 1.6);
    for (const k of [2, 3.2, 4.6]) {
      if (sling && Math.abs(k - sling) < 0.5) continue; // the dashed slingshot ring stands in for it (by default the outer one)
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(p.radius * k - 0.6, p.radius * k + 0.6, 128),
        new THREE.MeshBasicMaterial({
          color: atmoColor,
          transparent: true,
          opacity: (0.16 / k) * pull,
          depthWrite: false,
        }),
      );
      ring.position.z = -p.radius;
      this.gravityRings.add(ring);
    }
    this.obj.add(this.gravityRings);
    this.reveal = newReveal(at.x, at.y);
    this.obj.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const { material } = o;
      if (material instanceof THREE.ShaderMaterial) revealed(material, this.reveal);
      else this.rings.push({ material, opacity: material.opacity });
    });
  }

  /** Draw it `r` big: on its own, or as the body that turns into another or that another turns into, which is `k` of the way there (0 to 1). */
  show(r: number, as: 'only' | 'from' | 'to', k: number): void {
    const { reveal, body, obj, rings } = this,
      scale = body.radius > 0 ? r / body.radius : 1,
      there = as === 'from' ? 1 - k : k;
    obj.scale.setScalar(scale);
    reveal.ragged.value = r * 0.45;
    reveal.side.value = as === 'from' ? 1 : as === 'to' ? -1 : 0;
    // (Far enough to begin and end off the glow of the biggest star.)
    reveal.line.value = ((k * 2 - 1) * REACH - (as === 'to' ? HIDDEN * (1 - rampUp(k, FIRST)) : 0)) * r;
    for (const { material, opacity } of rings) material.opacity = opacity * there;
  }

  /** `time`: seconds since the renderer started. `frameDt`: seconds since the last drawn frame. */
  update(time: number, frameDt: number): void {
    const spin = turnIn(this.body.rotationSpeed, frameDt);
    if (this.planet) this.planet.update(time, spin);
    else this.spin.rotation.y += spin;
    if (this.slingRing) this.slingRing.rotation.z += frameDt * 0.15;
    this.look?.update(time);
    this.gravityRings.visible = settings().gravityRings;
  }

  dispose(): void {
    this.planet?.dispose();
    freeTree(this.obj);
  }
}
