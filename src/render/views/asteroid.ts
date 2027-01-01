// An asteroid: a tumbling rock that flashes when hit. As it is worn down it darkens, shrinks a little, and glows hot
// along its cracks.

import * as THREE from 'three';
import { buildRock } from '../models/rocks.ts';
import { pickRock, ROCKS, type RockKind } from '../textures/rockgen.ts';
import { FULL_TURN, normAngle, type Radians } from '../../maths/angles.ts';
import { makeRng } from '../../maths/util.ts';
import { drain, lerp } from '../../maths/curves.ts';
import { freeTree } from '../dispose.ts';
import type { Asteroid, World } from '../../sim/world/world.ts';
import type { Theme } from '../../sim/world/theme.ts';
import type { EntityView, RockLook, SolidMesh, ViewHost } from './view.ts';

/** How long a hit keeps the rock glowing, in seconds. */
const HIT_GLOW_TIME = 0.25;
/** Out of the arena, toward the camera. */
const UP = new THREE.Vector3(0, 0, 1);
/** How brightly the cracks glow just after a hit, and in a rock about to break. */
const HIT_HEAT = 2.2,
  WORN_HEAT = 1.1;

/** The look of a rock that was never part of another. Seeded by its id, so it is the same every time. */
export function rockLook(id: number, theme: Theme): RockLook {
  const rng = makeRng(id * 7919),
    shade = 0.8 + rng() * 0.4;
  return { kind: ROCKS[pickRock(rng())].kind, color: new THREE.Color(theme.asteroidColor).multiplyScalar(shade) };
}

export class AsteroidView implements EntityView<Asteroid> {
  host: ViewHost;
  obj: SolidMesh;
  /** What it is made of. */
  kind: RockKind;
  /** The rock's own shade of the match's asteroid colour. */
  color: THREE.Color;
  /** Its material's colour while undamaged. */
  fullColor: THREE.Color;
  /** How it is stretched, on top of its size. */
  stretch: THREE.Vector3;
  /** The axis it tumbles about, and how fast (radians a second). */
  spin: THREE.Vector3;
  spinRate: number;
  lastHp?: number;
  /** Which way the claw that holds it pointed when last seen. */
  clawAngle?: Radians;
  /** Seconds of hit glow left. */
  glow = 0;

  constructor(host: ViewHost, e: Asteroid) {
    this.host = host;
    // Seeded by the asteroid's id, so the same rock looks the same every time.
    const rng = makeRng(e.id * 7919);
    const shade = 0.8 + rng() * 0.4;
    // A piece of a rock that has just broken up is made of the same stuff.
    const parent = host.rockPieces.get(e.id);
    this.color = parent?.color.clone() ?? new THREE.Color(host.theme.asteroidColor).multiplyScalar(shade);
    const which = pickRock(rng(), parent?.kind);
    this.kind = ROCKS[which].kind;
    this.obj = buildRock(which, this.color, e.r);
    this.fullColor = this.obj.material.color.clone();
    this.stretch = new THREE.Vector3(1.08, 0.9 + rng() * 0.2, 0.8 + rng() * 0.25);
    this.spin = new THREE.Vector3(rng() - 0.5, rng() - 0.5, rng() - 0.5).normalize();
    this.spinRate = 0.3 + rng() * 1.2;
    this.obj.setRotationFromEuler(new THREE.Euler(rng() * FULL_TURN, rng() * FULL_TURN, rng() * FULL_TURN));
    host.root.add(this.obj);
  }

  get hull(): THREE.Object3D {
    return this.obj;
  }

  update(e: Asteroid, world: World, frameDt: number): void {
    this.tumble(e, world, frameDt);
    this.noticeHits(e);
    this.glow = drain(this.glow, frameDt);
    this.showWear(e);
  }

  /** It tumbles, but not in the jaws of a claw: there it turns only as the claw does. */
  private tumble(e: Asteroid, world: World, frameDt: number): void {
    const claw = e.held && world.projectiles.find((p) => p.id === e.held!.by);
    if (!claw) this.obj.rotateOnAxis(this.spin, this.spinRate * frameDt);
    else if (this.clawAngle !== undefined) this.obj.rotateOnWorldAxis(UP, normAngle(claw.angle - this.clawAngle));
    this.clawAngle = claw?.angle;
  }

  private noticeHits(e: Asteroid): void {
    if (this.lastHp !== undefined && e.hp < this.lastHp) {
      this.glow = HIT_GLOW_TIME;
      this.host.spawnParticles(e.x, e.y, 6 + 3 * (this.lastHp - e.hp), '#b8a890', 70, 0.5);
    }
    this.lastHp = e.hp;
  }

  private showWear(e: Asteroid): void {
    const health = Math.max(0, e.hp / (e.maxHp ?? e.hp)),
      hit = this.glow / HIT_GLOW_TIME;
    const mat = this.obj.material;
    mat.color.copy(this.fullColor).multiplyScalar(lerp(0.65, 1, health) * (1 + hit));
    mat.emissiveIntensity = (1 - health) * WORN_HEAT + hit * HIT_HEAT;
    // Worn rocks look smaller; a new rock grows in, and a shower rock shrinks away once it has wrapped and is out of sight.
    this.obj.scale.copy(this.stretch).multiplyScalar(e.r * (0.85 + 0.15 * health) * e.presence);
  }

  dispose(): void {
    freeTree(this.obj);
  }
}
