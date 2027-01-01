// What a part of the flagship (src/sim/ship/flagship-hull.ts) has on top of the hull, which draws its armour (src/render/models/hulls/flagship.ts):
// the guns that turn, the line along which the nose gun is about to fire, and a small bar that says how much the part can
// still take. While the flagship is behind its shield, and nothing can hurt it, there are no bars.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { normAngle } from '../../maths/angles.ts';
import { approach, clamp01 } from '../../maths/curves.ts';
import { freeTree } from '../dispose.ts';
import { BEAM_HEIGHT } from '../fx/beams.ts';
import { AimingLine } from '../fx/aiming-line.ts';
import { kit } from '../models/models.ts';
import { isPartGuarded } from '../../sim/ship/flagship-hull.ts';
import { partReach } from '../../sim/turn/flagship.ts';
import { PARTS } from '../../sim/world/parts.ts';
import { hot, type EntityView, type ViewHost } from './view.ts';
import type { Part, World } from '../../sim/world/world.ts';

/** The bar, in arena units. */
const BAR = { width: 46, height: 5 };
const ON_TOP = { depthTest: false },
  IN_FRONT = 14;
/** The bar turns from this to this as the armour goes. */
const WHOLE = new THREE.Color('#ffd166'),
  BROKEN = new THREE.Color('#ff4d3d');
/** How high the guns stand over the middle of the hull, in shares of its size. */
const DECK = 0.165;
/** How quickly a gun swings to where it points. */
const SWING_RATE = 9;

const box = (length: number, width: number, height: number, x = 0, y = 0, z = 0) =>
  new THREE.BoxGeometry(length, width, height).translate(x, y, z);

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
      const gun = (this.gun = new THREE.Group()),
        { hull, dark } = kit;
      const add = (material: THREE.Material, geos: THREE.BufferGeometry[]) => {
        const m = new THREE.Mesh(mergeGeometries(geos), material);
        for (const geo of geos) geo.dispose();
        gun.add(m);
        return m;
      };
      const barrels = kind === 'nose' ? [0] : [-0.32, 0, 0.32],
        long = kind === 'nose' ? 1.7 : 1.35,
        thick = kind === 'nose' ? 0.34 : 0.17;
      const ring = new THREE.CylinderGeometry(1, 1.08, 0.3, 24).rotateX(Math.PI / 2);
      add(dark({ color: '#30353f' }), [
        ring,
        ...barrels.map((y) => box(long, thick, thick, 0.6 + long / 2, y, 0.42)),
        ...barrels.map((y) => box(0.22, thick * 1.5, thick * 1.5, 0.5 + long, y, 0.42)),
      ]);
      add(hull(new THREE.Color(color).multiplyScalar(1.15)), [
        box(1.3, 1.5, 0.5, -0.05, 0, 0.36),
        box(0.7, 1, 0.2, -0.3, 0, 0.7),
      ]);
      gun.scale.setScalar(size * (kind === 'nose' ? 0.066 : 0.1));
      gun.position.z = size * DECK;
      this.obj.add(gun);
      if (kind === 'nose') {
        this.charge = add(
          new THREE.MeshBasicMaterial({
            color: hot(nose.color, 3),
            transparent: true,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          }),
          [new THREE.SphereGeometry(0.6, 14, 10).translate(2.6, 0, 0.42)],
        );
        this.line = new AimingLine(nose.color, nose.range);
        this.obj.add(this.line.obj);
      }
    }
    const plane = (material: THREE.MeshBasicMaterial, order: number) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(BAR.width, BAR.height).translate(BAR.width / 2, 0, 0), material);
      m.position.x = -BAR.width / 2;
      m.renderOrder = IN_FRONT + order;
      this.bar.add(m);
      return m;
    };
    plane(new THREE.MeshBasicMaterial({ color: '#141c2d', transparent: true, opacity: 0.85, ...ON_TOP }), 0);
    this.left = plane(new THREE.MeshBasicMaterial({ color: WHOLE, transparent: true, ...ON_TOP }), 1);
    this.bar.position.z = BEAM_HEIGHT;
    this.obj.add(this.bar);
    host.root.add(this.obj);
  }

  update(e: Part, world: World, frameDt: number): void {
    const { gun, line, charge } = this;
    if (gun) {
      const off = normAngle(e.angle - gun.rotation.z);
      gun.rotation.z = e.aim > 0 ? e.angle : gun.rotation.z + approach(0, off, SWING_RATE, frameDt);
    }
    const aiming = e.aim > 0;
    if (charge) charge.visible = aiming;
    line?.update(
      aiming,
      e,
      aiming ? partReach(world, e) : 0,
      aiming ? clamp01(1 - e.aim / e.owner.cfg.flagship!.nose.aimSeconds) : 0,
    );
    this.bar.visible = !isPartGuarded(e);
    const share = clamp01(e.hp / e.maxHp);
    this.left.scale.x = Math.max(0.001, share);
    this.left.material.color.lerpColors(BROKEN, WHOLE, share);
  }

  cut(): void {
    if (this.gun) this.gun.rotation.z = 0;
  }

  dispose(): void {
    freeTree(this.obj);
  }
}
