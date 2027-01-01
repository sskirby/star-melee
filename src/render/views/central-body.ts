// The central body: a planet, a star or a black hole, with the rings that mark
// its slingshot zone and its pull. Each match rolls its own (src/sim/world/theme.ts), and the
// renderer makes a new view when it changes.

import * as THREE from 'three';
import { FULL_TURN, turnIn } from '../../maths/angles.ts';
import { rampUp } from '../../maths/curves.ts';
import { freeTree } from '../dispose.ts';
import { joined } from '../joined.ts';
import { newReveal, revealed, type Reveal } from '../fx/reveal.ts';
import { blackHoleView, starView, type BodyView } from '../fx/bodies.ts';
import { PlanetLook } from '../fx/planet.ts';
import { settings } from '../../settings/settings.ts';
import type { Theme } from '../../sim/world/theme.ts';
import type { CentralBodyKind, Color, GameConfig } from '../../config/types.ts';
import { clamp } from '../../maths/util.ts';

/** The animated look of each kind of body but a planet, which has one of its own (PlanetLook). */
const ANIMATED: Readonly<Record<Exclude<CentralBodyKind, 'planet'>, (p: Theme['centralBody']) => BodyView>> = {
  star: starView,
  blackHole: blackHoleView,
};

/** How far out from the middle the line starts and ends, in radii of the body. */
const REACH = 2.2;
/** How much further out it starts for a body that is coming, whose glow would show already, and the share of the change in which it catches up. */
const HIDDEN = 1.6,
  FIRST = 0.15;
/** Which side of the line is drawn: 1 where it has still to come, -1 where it has been, 0 both. */
const SIDE_SHOWN = { from: 1, to: -1, only: 0 };

/**
 * A dashed circle this far out, as one shape: one draw, and it reaches the GPU whole
 * (as separate meshes, each dash was uploaded only once it came into view).
 */
function dashesAround(r: number): THREE.BufferGeometry {
  const dashes = 48,
    dash = FULL_TURN / dashes;
  return joined(
    Array.from({ length: dashes }, (_, i) => new THREE.RingGeometry(r - 1.2, r + 1.2, 6, 1, i * dash, dash * 0.55)),
  );
}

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
    this.spin = this.addBody(p, lowPower);

    const sling = Math.max(0, at.slingshot?.radiusMultiplier ?? 0),
      color = p.atmosphereColor ?? '#6ab8ff';
    if (sling) this.slingRing = this.addSlingRing(p.radius, sling, color);
    this.addGravityRings(p, clamp(p.mass / at.mass, 0.6, 1.6), sling, color);
    this.reveal = newReveal(at.x, at.y);
    this.revealAll();
  }

  /** Returns what turns of it. */
  private addBody(p: Theme['centralBody'], lowPower: boolean): THREE.Object3D {
    const shown = p.kind === 'planet' ? (this.planet = new PlanetLook(p, lowPower)) : (this.look = ANIMATED[p.kind](p));
    this.obj.add(shown.obj);
    return shown.spin;
  }

  /** The slingshot zone, out to `sling` radii: inside this dashed ring, ships fall faster, and engines are stronger and may pass top speed. */
  private addSlingRing(radius: number, sling: number, color: Color): THREE.Mesh {
    const ring = new THREE.Mesh(
      dashesAround(radius * sling),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.22, depthWrite: false }),
    );
    ring.position.z = -radius;
    this.obj.add(ring);
    return ring;
  }

  /** Their spacing follows the body's size, and their brightness hints at its `pull`. */
  private addGravityRings({ radius }: Theme['centralBody'], pull: number, sling: number, color: Color): void {
    for (const k of [2, 3.2, 4.6]) {
      if (sling && Math.abs(k - sling) < 0.5) continue; // the dashed slingshot ring stands in for it (by default the outer one)
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(radius * k - 0.6, radius * k + 0.6, 128),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: (0.16 / k) * pull, depthWrite: false }),
      );
      ring.position.z = -radius;
      this.gravityRings.add(ring);
    }
    this.obj.add(this.gravityRings);
  }

  /** Have all of it show up and give way along the line. */
  private revealAll(): void {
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
    reveal.side.value = SIDE_SHOWN[as];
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
