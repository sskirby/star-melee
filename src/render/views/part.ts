// What a part of the flagship (src/sim/ship/flagship-hull.ts) has on top of the hull, which draws its armour (src/render/models/hulls/flagship.ts):
// the guns that turn, the line along which the nose gun is about to fire, and a small bar that says how much the part can
// still take. While the flagship is behind its shield, and nothing can hurt it, there are no bars.

import * as THREE from 'three';
import { normAngle } from '../../maths/angles.ts';
import { approach, clamp01 } from '../../maths/curves.ts';
import { freeTree } from '../dispose.ts';
import { box, joined } from '../joined.ts';
import { BEAM_HEIGHT } from '../fx/beams.ts';
import { AimingLine } from '../fx/aiming-line.ts';
import { kit } from '../models/models.ts';
import { isPartGuarded } from '../../sim/ship/flagship-hull.ts';
import { partReach } from '../../sim/turn/flagship.ts';
import { PARTS } from '../../sim/world/parts.ts';
import type { Part, World } from '../../sim/world/world.ts';
import { healthBar } from './health-bar.ts';
import type { EntityView, ViewHost } from './view.ts';
import type { Color } from '../../config/types.ts';
import { hot } from '../fx/shaders.ts';

/** The bar, in arena units. */
const BAR = { width: 46, height: 5, lift: 0 };
const IN_FRONT = 14;
/** The bar turns from this to this as the armour goes. */
const WHOLE = new THREE.Color('#ffd166'),
  BROKEN = new THREE.Color('#ff4d3d');
/** How high the guns stand over the middle of the hull, in shares of its size. */
const DECK = 0.165;
/** How quickly a gun swings to where it points. */
const SWING_RATE = 9;

/** The guns that turn: where their barrels are, side by side, how long and thick each is, and the size of it all, in shares of the hull's. */
const GUNS = {
  nose: { barrels: [0], long: 1.7, thick: 0.34, scale: 0.066 },
  battery: { barrels: [-0.32, 0, 0.32], long: 1.35, thick: 0.17, scale: 0.1 },
};

export class PartView implements EntityView<Part> {
  obj = new THREE.Group();
  private readonly gun?: THREE.Group;
  private readonly charge?: THREE.Mesh;
  private readonly line?: AimingLine;
  private readonly bar = new THREE.Group();
  private readonly left: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;

  constructor(host: ViewHost, e: Part) {
    const { kind } = PARTS[e.name],
      { nose, size } = e.owner.cfg.flagship!,
      { color } = e.owner.cfg.model;
    if (kind === 'nose' || kind === 'battery') {
      this.gun = gunOf(GUNS[kind], size, color);
      this.obj.add(this.gun);
    }
    if (this.gun && kind === 'nose') {
      this.charge = chargeIn(nose.color);
      this.gun.add(this.charge);
      this.line = new AimingLine(nose.color, nose.range);
      this.obj.add(this.line.obj);
    }
    const { back, left } = healthBar(BAR, 1, WHOLE, IN_FRONT, 0.85);
    this.left = left;
    this.bar.add(back, left);
    this.bar.position.z = BEAM_HEIGHT;
    this.obj.add(this.bar);
    host.root.add(this.obj);
  }

  update(e: Part, world: World, frameDt: number): void {
    if (this.gun) this.swing(this.gun, e, frameDt);
    this.takeAim(e, world);
    this.bar.visible = !isPartGuarded(e);
    const share = clamp01(e.hp / e.maxHp);
    this.left.scale.x = Math.max(0.001, share);
    this.left.material.color.lerpColors(BROKEN, WHOLE, share);
  }

  /** A gun stays on what it is about to fire at, and otherwise turns there. */
  private swing(gun: THREE.Group, e: Part, frameDt: number): void {
    const off = normAngle(e.angle - gun.rotation.z);
    gun.rotation.z = e.aim > 0 ? e.angle : gun.rotation.z + approach(0, off, SWING_RATE, frameDt);
  }

  /** The nose gun glows, and shows where it will fire. */
  private takeAim(e: Part, world: World): void {
    const aiming = e.aim > 0;
    if (this.charge) this.charge.visible = aiming;
    this.line?.update(
      aiming,
      e,
      aiming ? partReach(world, e) : 0,
      aiming ? clamp01(1 - e.aim / e.owner.cfg.flagship!.nose.aimSeconds) : 0,
    );
  }

  cut(): void {
    if (this.gun) this.gun.rotation.z = 0;
  }

  dispose(): void {
    freeTree(this.obj);
  }
}

/** A gun on the deck of a hull of this size. */
function gunOf(
  { barrels, long, thick, scale }: (typeof GUNS)[keyof typeof GUNS],
  size: number,
  color: Color,
): THREE.Group {
  const gun = new THREE.Group(),
    ring = new THREE.CylinderGeometry(1, 1.08, 0.3, 24).rotateX(Math.PI / 2),
    barrel = [
      ring,
      ...barrels.map((y) => box([long, thick, thick], [0.6 + long / 2, y, 0.42])),
      ...barrels.map((y) => box([0.22, thick * 1.5, thick * 1.5], [0.5 + long, y, 0.42])),
    ],
    turret = [box([1.3, 1.5, 0.5], [-0.05, 0, 0.36]), box([0.7, 1, 0.2], [-0.3, 0, 0.7])];
  gun.add(
    new THREE.Mesh(joined(barrel), kit.dark({ color: '#30353f' })),
    new THREE.Mesh(joined(turret), kit.hull(new THREE.Color(color).multiplyScalar(1.15))),
  );
  gun.scale.setScalar(size * scale);
  gun.position.z = size * DECK;
  return gun;
}

/** The glow at the muzzle of the nose gun as it is about to fire. */
const chargeIn = (color: Color) =>
  new THREE.Mesh(
    new THREE.SphereGeometry(0.6, 14, 10).translate(2.6, 0, 0.42),
    new THREE.MeshBasicMaterial({
      color: hot(color, 3),
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
