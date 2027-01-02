// Drones and shots: small models from src/render/models/props.ts, a see-through copy of a
// ship for a decoy, or a plain glowing bolt.

import * as THREE from 'three';
import { copyShipModel, type ShipModel } from '../models/models.ts';
import { buildDrone, buildProjectile, animateParts, PROJECTILE_SCALE } from '../models/props.ts';
import { flicker, wave } from '../../maths/curves.ts';
import { freeMaterial, freeTree } from '../dispose.ts';
import type { Drone, Projectile, Ship, World } from '../../sim/world/world.ts';
import type { Color } from '../../config/types.ts';
import { launcherOf, type EntityView, type ViewHost } from './view.ts';

/** A decoy: a see-through copy of the ship that launched it. */
export class DecoyView implements EntityView<Drone> {
  host: ViewHost;
  obj: THREE.Object3D;
  decoy: ShipModel;
  hull: THREE.Object3D;

  constructor(host: ViewHost, e: Drone) {
    this.host = host;
    const model = copyShipModel(host.modelOf(launcherOf(e)), (of) => {
      const mat = of.clone();
      mat.transparent = true;
      mat.opacity = Math.min(mat.opacity ?? 1, 0.55);
      mat.depthWrite = false;
      return mat;
    });
    model.shield.visible = false;
    host.root.add(model.root);
    this.decoy = model;
    this.obj = model.root;
    this.hull = model.body;
  }

  update(e: Drone, world: World): void {
    this.obj.rotation.set(0, 0, e.angle);
    this.decoy.update(world.time);
    for (const flame of this.decoy.flames) flame.scale.set(1, 0.6 + 0.3 * flicker(world.time, e.id), 1);
    this.obj.visible = wave(world.time, 31, e.id) > -0.85; // a faint flicker gives it away
  }

  /** (Its shapes are the ship's: only the materials are its own.) */
  dispose(): void {
    this.obj.traverse((o) => {
      if (o instanceof THREE.Mesh) freeMaterial(o.material);
    });
  }
}

/** As the crew that a ship gets back when a drone docks. */
const CAPTIVE_COLOR = '#7dff8a';

/** The size a shot is drawn at: a flak shell may be smaller than it hits, as its cloud is what matters. */
export const shotSize = (p: Projectile): number => p.r * (p.flak?.shellScale ?? 1);

/**
 * Any other drone, or a shot: it points the way it is heading, and its moving parts move. One subverted by an
 * subverter takes its new owner's colour if it shows one, and a shot its new weapon's, on the hull of the ship that launched it.
 */
export class PropView implements EntityView<Drone | Projectile> {
  host: ViewHost;
  obj: THREE.Object3D;
  /** The weapon's colour `obj` was made with (a drone doesn't show it). */
  color: Color;
  /** Its player's colour, which `obj`'s exhaust was made in, if it shows that. */
  owner?: Color;
  /** The parts that spin, blink or twitch (see animateParts). */
  moving?: THREE.Object3D[];
  /** How many captives it is drawn with, each a pod in tow. */
  pods = 0;

  constructor(host: ViewHost, e: Drone | Projectile) {
    this.host = host;
    this.color = e.color;
    this.owner = this.ownerOf(e);
    this.obj = this.make(e);
  }

  ownerOf(e: Drone | Projectile): Color | undefined {
    return showsOwner(e) ? this.playerColor(e) : undefined;
  }

  playerColor(e: Drone | Projectile): Color {
    return this.host.colors[e.owner.player] ?? '#ffffff';
  }

  /** The meshes for `e`, added to the scene. Sets `moving` to match. */
  make(e: Drone | Projectile): THREE.Object3D {
    const { host } = this,
      hull = launcherOf(e).cfg.model;
    let made: THREE.Object3D;
    if (e.kind === 'drone') {
      const { obj, anim } = buildDrone(e.type, this.playerColor(e), hull);
      obj.scale.setScalar(e.r);
      made = obj;
      this.moving = anim;
    } else {
      // A detailed model where the look has one, else a glowing bolt.
      const size = shotSize(e);
      const prop = buildProjectile(e.look, e.color, hull, this.owner);
      if (prop) {
        prop.obj.scale.setScalar(size * (PROJECTILE_SCALE[e.look] ?? 1));
        made = prop.obj;
        this.moving = prop.anim;
      } else {
        made = new THREE.Mesh(host.geo.bolt, host.material(e.color, 'glow'));
        made.scale.set(size * 3, size, size);
      }
    }
    host.root.add(made);
    return made;
  }

  update(e: Drone | Projectile, world: World, frameDt: number): void {
    if (e.color !== this.color || this.ownerOf(e) !== this.owner) this.recolor(e);
    if (e.kind === 'projectile' && e.look === 'mine') {
      // A mine doesn't point anywhere: it turns slowly and throbs.
      this.obj.rotation.z += frameDt * 2;
      this.obj.scale.setScalar(shotSize(e) * (1 + 0.15 * wave(world.time, 8, e.id)));
    } else {
      this.obj.rotation.set(0, 0, e.angle);
    }
    if (e.kind === 'drone' && e.attached) this.sit(e, e.attached);
    if (e.kind === 'drone' && (e.captives ?? 0) !== this.pods) this.tow(e.captives ?? 0);
    if (this.moving) animateParts(this.moving, world.time, frameDt, e.id);
  }

  /** Latched on: it is drawn on top of the ship's hull, near its edge, and heads for the ship's middle from there. */
  sit(d: Drone, on: Ship): void {
    const at = this.host.seatsOn(on).of({ id: d.id, x: d.offX!, y: d.offY!, r: d.r }, on);
    this.host.root.worldToLocal(at.getWorldPosition(this.obj.position));
    this.obj.rotation.z = Math.atan2(on.y - this.obj.position.y, on.x - this.obj.position.x);
  }

  /** Hang a pod behind the drone for each of its captives. */
  tow(captives: number): void {
    while (this.pods > captives) {
      this.obj.remove(this.obj.children.at(-1)!);
      this.pods--;
    } // (their shape and material are the renderer's)
    for (; this.pods < captives; this.pods++) {
      const pod = new THREE.Mesh(this.host.geo.bolt, this.host.material(CAPTIVE_COLOR, 'glow'));
      pod.position.x = -1.9 - this.pods * 0.95;
      pod.scale.setScalar(0.34);
      this.obj.add(pod);
    }
  }

  /** Make the meshes again in the colours `e` has now, where the old ones were. */
  recolor(e: Drone | Projectile): void {
    const old = this.obj;
    this.host.root.remove(old);
    this.color = e.color;
    this.owner = this.ownerOf(e);
    this.obj = this.make(e);
    this.pods = 0;
    this.obj.position.copy(old.position);
    this.obj.rotation.copy(old.rotation);
    freeTree(old);
  }

  /** Frees nothing as things stand: a model's parts are its cached original's, and a bolt's are the renderer's. */
  dispose(): void {
    freeTree(this.obj);
  }
}

/**
 * Whether a drone's or shot's exhaust is in its player's colour: those that fly or lie about long enough to be mistaken
 * for one's own. Quick shots keep their weapon's colour.
 */
const showsOwner = (e: Drone | Projectile): boolean => e.kind === 'drone' || !!e.homing || e.look === 'mine';
