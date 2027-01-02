// Ship explosions: the dying ship's own parts fly apart, spinning and burning,
// inside a layered fireball of textured flame and smoke puffs, with secondary
// blasts, streaking sparks and a soft shockwave.
//
// Debris is taken from whatever meshes the ship model is made of, so any hull
// style (including new ones) breaks apart without extra code. Tunables live in
// game.json under render.explosion.

import * as THREE from 'three';
import { context2d } from './textures/textures.ts';
import { PUFF_SIZE, PUFFS } from './textures/puffgen.ts';
import { runJob } from './textures/texture-jobs.ts';
import { makeRng, type Rng } from '../maths/util.ts';
import type { Color, GameConfig, Range, ExplosionConfig } from '../config/types.ts';
import { FULL_TURN } from '../maths/angles.ts';
import { freeMaterial, freeTree, markShared } from './dispose.ts';
import { partsOf } from './models/hull-merge.ts';
import type { Point } from '../sim/space/motion.ts';
import { ParticlePool, STILL, type Velocity, type Particle, type SpawnParticles } from './particle-pool.ts';
import { lerp, rampUp, rampDown, wave } from '../maths/curves.ts';
import { Emission } from './emission.ts';
import type { Ground } from './fx/ground.ts';
import { reportSurvived } from '../telemetry/telemetry.ts';

/** A flame or smoke puff, before it is drawn. */
interface PuffSpec {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  /** Start and end size. */
  s0: number;
  s1: number;
  life: number;
  delay: number;
  flame: boolean;
  /** Mixed into a flame's colours; for smoke, its colour instead of soot. */
  tint?: THREE.ColorRepresentation | null;
}
interface Puff extends PuffSpec {
  obj: THREE.Sprite;
  t: number;
  spin: number;
}
interface Debris {
  obj: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  vx: number;
  vy: number;
  vz: number;
  trail: Emission;
  axis: THREE.Vector3;
  spin: number;
  t: number;
  life: number;
  scale: THREE.Vector3;
  burn: number;
  size: number;
  /** Its shape is this piece's to free: a part of a merged hull, which is never drawn while the ship is whole. */
  ownShape: boolean;
}
interface Blast {
  t: number;
  x: number;
  y: number;
  size: number;
  vx: number;
  vy: number;
}
interface Shockwave {
  obj: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  t: number;
  duration: number;
  radius: number;
}
interface Mote extends Particle {
  max: number;
  vx: number;
  vy: number;
}

/** The shape of every extra shard: each is scaled and turned its own way. */
const SHARD = markShared(new THREE.TetrahedronGeometry(1, 0));

const MAX_SPARKS = 1500;
const MAX_SMOKE = 1200;
/** How long a spark's streak is, in seconds of its flight. */
const SPARK_TAIL = 0.05;
/** How far from its position a puff of trail smoke reaches (its sprite is 16 across). */
const SMOKE_REACH = 16;
/** How many puffs of dust a rock breaks up in. */
const DUST_PUFFS = 6;
/** How many puffs of fire and smoke the hottest piece of debris trails per second, before it cools. */
const TRAIL_RATE = 54;

/** How far from its middle a piece of wreckage meets the central body, as a share of its size: most are long or flat, so all of it would hold them off too far. */
const PIECE_REACH = 0.5;

/** The most of each in one explosion whatever the config asks for: an online host's could freeze the page. */
const MOST = { extraShards: 500, fireballPuffs: 200, secondaryBlasts: 50, sparks: MAX_SPARKS };

/** The pictures explosions are drawn with: a few puffs of flame or smoke, grey on transparent and tinted per sprite, and the shockwave's soft ring. */
interface Pictures {
  puffs: THREE.DataTexture[];
  ring: THREE.CanvasTexture;
}
/** Made once, and kept for every later renderer: they all draw on the same GPU context. */
let pictures: Pictures | null = null;
let puffsAsked = false;

function explosionPictures(): Pictures {
  return (pictures ??= { puffs: Array.from({ length: PUFFS }, blankPuff), ring: ringTexture() });
}

/** A puff's picture before a worker has made it: nothing to see. */
function blankPuff(): THREE.DataTexture {
  const t = new THREE.DataTexture(new Uint8Array(PUFF_SIZE * PUFF_SIZE * 4), PUFF_SIZE, PUFF_SIZE);
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

/** Start making the puffs' pictures now (in the workers), the first time this is called, and hand them to the GPU as they arrive, not in the middle of a fight. */
export function preparePuffs(gl: THREE.WebGLRenderer): void {
  if (puffsAsked) return;
  puffsAsked = true;
  explosionPictures().puffs.forEach((t, which) => {
    runJob({ kind: 'puff', which }).then(
      (px) => {
        t.image.data = px;
        t.needsUpdate = true;
        gl.initTexture(t);
      },
      (err) => reportSurvived('Could not make an explosion picture', err, 'picture-failed'),
    );
  });
}

/** A soft ring for the shockwave. */
function ringTexture(N = 256) {
  const c = document.createElement('canvas');
  c.width = c.height = N;
  const g = context2d(c);
  const grad = g.createRadialGradient(N / 2, N / 2, 0, N / 2, N / 2, N / 2);
  grad.addColorStop(0, 'rgba(255,255,255,0)');
  grad.addColorStop(0.72, 'rgba(255,255,255,0)');
  grad.addColorStop(0.9, 'rgba(255,255,255,0.9)');
  grad.addColorStop(0.95, 'rgba(255,255,255,0.35)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, N, N);
  return new THREE.CanvasTexture(c);
}

export class Explosions {
  root: THREE.Object3D;
  cfg: ExplosionConfig;
  spawnParticles: SpawnParticles;
  ground: Ground;
  rng = makeRng(4242);
  pictures = explosionPictures();
  /** Flame and smoke puffs. */
  sprites: Puff[] = [];
  /** Flying ship parts. */
  debris: Debris[] = [];
  /** Delayed secondary blasts. */
  pending: Blast[] = [];
  /** Shockwaves. */
  waves: Shockwave[] = [];
  tmp = new THREE.Color();
  private arm = new THREE.Vector3();
  // Sparks: positions, colors and state, MAX_SPARKS of each.
  sPos!: Float32Array;
  sCol!: Float32Array;
  sparkLines!: THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  sparks!: ParticlePool<Mote>;
  // Smoke: the same, MAX_SMOKE of each.
  mPos!: Float32Array;
  mCol!: Float32Array;
  smokePoints!: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;
  smoke!: ParticlePool<Mote>;

  constructor(root: THREE.Object3D, game: GameConfig, spawnParticles: SpawnParticles, ground: Ground) {
    this.root = root;
    this.ground = ground;
    this.cfg = { ...game.render.explosion };
    for (const k of Object.keys(MOST) as (keyof typeof MOST)[]) this.cfg[k] = Math.min(this.cfg[k], MOST[k]);
    this.spawnParticles = spawnParticles;
    this.buildSparks();
    this.buildSmoke();
  }

  // Sparks: short additive streaks, one line segment each.
  buildSparks(): void {
    const g = new THREE.BufferGeometry();
    this.sPos = new Float32Array(MAX_SPARKS * 6);
    this.sCol = new Float32Array(MAX_SPARKS * 6);
    g.setAttribute('position', new THREE.BufferAttribute(this.sPos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.sCol, 3).setUsage(THREE.DynamicDrawUsage));
    this.sparkLines = new THREE.LineSegments(
      g,
      new THREE.LineBasicMaterial({
        vertexColors: true,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.sparkLines.visible = false;
    this.root.add(this.sparkLines);
    this.sparks = new ParticlePool(MAX_SPARKS, () => ({ life: 0, max: 1, x: 0, y: 0, vx: 0, vy: 0 }));
  }

  // Smoke trail particles: dark, soft, normally blended so they dim what's behind.
  buildSmoke(): void {
    const g = new THREE.BufferGeometry();
    this.mPos = new Float32Array(MAX_SMOKE * 3);
    this.mCol = new Float32Array(MAX_SMOKE * 4);
    g.setAttribute('position', new THREE.BufferAttribute(this.mPos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.mCol, 4).setUsage(THREE.DynamicDrawUsage));
    this.smokePoints = new THREE.Points(
      g,
      new THREE.PointsMaterial({
        size: 16,
        map: this.pictures.puffs[0],
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        sizeAttenuation: true,
      }),
    );
    this.smokePoints.visible = false;
    this.root.add(this.smokePoints);
    this.smoke = new ParticlePool(MAX_SMOKE, () => ({ life: 0, max: 1, x: 0, y: 0, vx: 0, vy: 0 }));
  }

  /** Blow up a ship: `body` is its model group. */
  ship(at: Point, size: number, color: Color, body: THREE.Object3D | null | undefined, drift: Velocity = STILL): void {
    const c = this.cfg,
      slower = { vx: drift.vx * 0.3, vy: drift.vy * 0.3 };
    if (body) this.breakApart(body, at, size, drift);
    this.fireball(at, size * 0.32, c.fireballPuffs, slower);
    this.fireball(at, size * 0.2, 4, slower, color);
    this.lightFuses(at, size, drift);
    this.sparkBurst(at, c.sparks, size * 3, drift);
    this.wave(at, size * 2.4, '#ffc890', 0.8);
    this.wave(at, size * 1.4, color, 0.55);
  }

  /** Secondary blasts go off all about a ship in the next second. */
  private lightFuses({ x, y }: Point, size: number, { vx, vy }: Velocity): void {
    const rng = this.rng;
    for (let i = 0; i < this.cfg.secondaryBlasts; i++) {
      const a = rng() * FULL_TURN,
        d = size * (0.15 + rng() * 0.35);
      this.pending.push({
        t: 0.15 + rng() * 0.9,
        x: x + Math.cos(a) * d,
        y: y + Math.sin(a) * d,
        size: size * (0.1 + rng() * 0.1),
        vx,
        vy,
      });
    }
  }

  /** A smaller blast (mines and the like). */
  small(at: Point, size: number): void {
    this.fireball(at, size * 0.35, 6);
    this.sparkBurst(at, 30, size * 4);
    this.wave(at, size * 1.6, '#ffc890', 0.45);
  }

  /** A cluster of flame puffs (and later smoke). */
  fireball({ x, y }: Point, radius: number, count: number, drift: Velocity = STILL, tint: Color | null = null): void {
    const { vx, vy } = drift;
    const rng = this.rng;
    for (let i = 0; i < count; i++) {
      const a = rng() * FULL_TURN,
        d = radius * rng() * 0.6;
      const out = radius * (0.6 + rng() * 1.4);
      this.puff({
        x: x + Math.cos(a) * d,
        y: y + Math.sin(a) * d,
        z: 8 + rng() * 4,
        vx: vx + Math.cos(a) * out,
        vy: vy + Math.sin(a) * out,
        s0: radius * (0.5 + rng() * 0.4),
        s1: radius * (1.6 + rng() * 1.2),
        life: 0.7 + rng() * 0.7,
        delay: rng() * 0.12,
        flame: true,
        tint,
      });
      if (this.cfg.smoke && rng() < 0.6) {
        this.puff({
          x: x + Math.cos(a) * d,
          y: y + Math.sin(a) * d,
          z: 4,
          vx: vx * 0.8 + Math.cos(a) * out * 0.5,
          vy: vy * 0.8 + Math.sin(a) * out * 0.5,
          s0: radius * 0.8,
          s1: radius * (2.4 + rng()),
          life: 1.6 + rng() * 1.2,
          delay: 0.25 + rng() * 0.2,
          flame: false,
        });
      }
    }
  }

  /** The dust of a rock breaking up, drifting on with it. */
  dust({ x, y }: Point, size: number, color: THREE.Color, { vx, vy }: Velocity): void {
    const rng = this.rng;
    for (let i = 0; i < DUST_PUFFS; i++) {
      const a = rng() * FULL_TURN,
        out = size * (0.3 + rng() * 0.8);
      this.puff({
        x: x + Math.cos(a) * size * 0.3,
        y: y + Math.sin(a) * size * 0.3,
        z: 4,
        vx: vx + Math.cos(a) * out,
        vy: vy + Math.sin(a) * out,
        s0: size * (0.6 + rng() * 0.4),
        s1: size * (1.5 + rng()),
        life: 0.8 + rng() * 0.7,
        delay: 0,
        flame: false,
        tint: color,
      });
    }
  }

  puff(p: PuffSpec): void {
    const mat = new THREE.SpriteMaterial({
      map: this.pictures.puffs[Math.floor(this.rng() * PUFFS)],
      transparent: true,
      depthWrite: false,
      opacity: 0,
      blending: p.flame ? THREE.AdditiveBlending : THREE.NormalBlending,
      rotation: this.rng() * FULL_TURN,
    });
    const s = new THREE.Sprite(mat);
    s.position.set(p.x, p.y, p.z);
    s.visible = false;
    this.root.add(s);
    this.sprites.push({ ...p, obj: s, t: -p.delay, spin: (this.rng() - 0.5) * 1.5 });
  }

  sparkBurst({ x, y }: Point, count: number, speed: number, { vx, vy }: Velocity = STILL): void {
    for (let i = 0; i < count; i++) {
      const d = this.sparks.add();
      const a = this.rng() * FULL_TURN,
        s = speed * (0.25 + this.rng() * 0.75);
      d.x = x;
      d.y = y;
      d.vx = vx + Math.cos(a) * s;
      d.vy = vy + Math.sin(a) * s;
      d.max = d.life = 0.35 + this.rng() * 0.6;
    }
  }

  wave({ x, y }: Point, radius: number, color: Color, duration: number): void {
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.MeshBasicMaterial({
        map: this.pictures.ring,
        color: new THREE.Color(color),
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    m.position.set(x, y, 3);
    this.root.add(m);
    this.waves.push({ obj: m, t: 0, duration, radius });
  }

  /** Turn the ship's meshes into loose, tumbling, burning debris. */
  breakApart(body: THREE.Object3D, at: Point, size: number, drift: Velocity): void {
    this.root.updateMatrixWorld(true);
    body.updateMatrixWorld(true);
    const rootInv = this.root.matrixWorld.clone().invert(),
      parts = solidParts(body).slice(0, this.cfg.maxPieces);
    for (const { geometry, material, matrix, own } of parts) {
      const piece = new THREE.Mesh(geometry, wreckOf(material, geometry)),
        isReshaped = placeAt(piece, new THREE.Matrix4().multiplyMatrices(rootInv, matrix));
      this.addDebris(piece, at, size, drift, own || isReshaped);
    }
    if (parts.length) for (const shard of this.shardsOf(body, parts[0], size)) this.addDebris(shard, at, size, drift);
  }

  /** Extra jagged fragments from all over a hull, so that even simple ones shatter convincingly. One at a time: each is thrown by the same chance (`rng`) that shapes the next. */
  private *shardsOf(body: THREE.Object3D, hull: HullPiece, size: number): Generator<Debris['obj']> {
    const rng = this.rng,
      { min, max } = new THREE.Box3().setFromObject(body);
    for (let i = 0; i < this.cfg.extraShards; i++) {
      const piece = new THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>(SHARD, shardPaint(hull));
      const k = size * (0.03 + rng() * 0.05);
      piece.scale.set(k * (0.6 + rng()), k * (0.4 + rng() * 0.5), k * (0.2 + rng() * 0.3));
      piece.position.set(lerp(min.x, max.x, rng()), lerp(min.y, max.y, rng()), 0);
      piece.quaternion.random();
      yield piece;
    }
  }

  /** A piece of what blew up `at` this place flies off. */
  addDebris(piece: Debris['obj'], at: Point, size: number, { vx, vy }: Velocity, ownShape = false): void {
    const c = this.cfg,
      rng = this.rng;
    const [dx, dy] = this.outward(piece.position.x - at.x, piece.position.y - at.y);
    // Smaller parts fly faster.
    const speed = range(rng, c.debrisSpeed) * (0.6 + rng() * 0.8);
    const mat = piece.material;
    mat.emissive = new THREE.Color('#ff6a1a');
    mat.emissiveIntensity = 0;
    mat.userData.baseColor = mat.color.clone();
    this.root.add(piece);
    this.debris.push({
      obj: piece,
      vx: vx + dx * speed,
      vy: vy + dy * speed,
      vz: (rng() - 0.5) * 30,
      trail: new Emission(),
      axis: new THREE.Vector3(rng() - 0.5, rng() - 0.5, rng() - 0.5).normalize(),
      spin: range(rng, c.debrisSpin) * (rng() < 0.5 ? -1 : 1),
      t: 0,
      life: range(rng, c.debrisLife),
      scale: piece.scale.clone(),
      burn: 0.5 + rng() * 0.5,
      size,
      ownShape,
    });
  }

  /** Which way a piece flies that is this far from the middle of the blast: straight out, or any way from the middle itself. */
  private outward(dx: number, dy: number): [x: number, y: number] {
    const len = Math.hypot(dx, dy);
    if (len >= 1e-3) return [dx / len, dy / len];
    const a = this.rng() * FULL_TURN;
    return [Math.cos(a), Math.sin(a)];
  }

  /** (Not its shape: that is three.js's own, which all sprites share.) */
  private freePuff({ obj }: Puff): void {
    this.root.remove(obj);
    freeMaterial(obj.material);
  }

  private freeWave({ obj }: Shockwave): void {
    this.root.remove(obj);
    freeTree(obj);
  }

  freeDebris(d: Debris): void {
    this.root.remove(d.obj);
    freeMaterial(d.obj.material);
    if (d.ownShape) d.obj.geometry.dispose();
  }

  update(dt: number): void {
    this.setOffBlasts(dt);
    this.swellPuffs(dt);
    this.tumbleDebris(dt);
    this.spreadWaves(dt);
    this.flySparks(dt);
    this.driftSmoke(dt);
  }

  /** Secondary blasts, each once its time has come. */
  private setOffBlasts(dt: number): void {
    this.pending = this.pending.filter((b) => {
      b.t -= dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      this.ground.keepOut(b, b);
      if (b.t > 0) return true;
      this.fireball(b, b.size, 5, { vx: b.vx * 0.5, vy: b.vy * 0.5 });
      this.sparkBurst(b, 25, b.size * 8, b);
      return false;
    });
  }

  /** Puffs grow, drift, turn, run through the flame colors and fade. */
  private swellPuffs(dt: number): void {
    const slow = Math.pow(0.35, dt);
    this.sprites = this.sprites.filter((p) => {
      p.t += dt;
      if (p.t < 0) return true;
      const k = p.t / p.life;
      if (k >= 1) {
        this.freePuff(p);
        return false;
      }
      const s = p.obj;
      s.visible = true;
      p.vx *= slow;
      p.vy *= slow;
      s.position.x += p.vx * dt;
      s.position.y += p.vy * dt;
      this.ground.keepOut(s.position, p);
      s.scale.setScalar(lerp(p.s0, p.s1, easeOut(k)));
      s.material.rotation += p.spin * dt;
      if (p.flame) this.colorFlame(p, k);
      else colorSmoke(p, k);
      return true;
    });
  }

  /** How a puff of fire looks `k` of the way through its life. */
  private colorFlame({ obj: { material }, t, tint }: Puff, k: number): void {
    flameColor(k, material.color);
    if (tint) material.color.lerp(this.tmp.set(tint).multiplyScalar(1.5), 0.35 * (1 - k));
    material.opacity = rampUp(t, 0.05) * (1 - k * k);
  }

  /** Debris drifts, tumbles, glows like embers, trails fire and smoke, then burns out. */
  private tumbleDebris(dt: number): void {
    this.debris = this.debris.filter((d) => {
      d.t += dt;
      const k = d.t / d.life;
      if (k >= 1) {
        this.freeDebris(d);
        return false;
      }
      const o = d.obj;
      o.position.x += d.vx * dt;
      o.position.y += d.vy * dt;
      o.position.z += d.vz * dt;
      o.rotateOnWorldAxis(d.axis, d.spin * dt);
      this.bounce(d);
      coolDown(d, k);
      this.trailFire(d, k, dt);
      return true;
    });
  }

  /** Keep a piece of wreckage out of the central body, by the middle of its shape, which can be far from where the piece is placed. */
  private bounce(d: Debris): void {
    const { position, quaternion, scale, geometry } = d.obj;
    if (!geometry.boundingSphere) geometry.computeBoundingSphere();
    const { center, radius } = geometry.boundingSphere!;
    const arm = this.arm.copy(center).multiply(scale).applyQuaternion(quaternion);
    position.add(arm);
    this.ground.keepOut(position, d, radius * Math.max(...scale.toArray().map(Math.abs)) * PIECE_REACH);
    position.sub(arm);
  }

  /** Fire and smoke behind a piece of debris, less as it cools. */
  private trailFire(d: Debris, k: number, dt: number): void {
    const at = d.obj.position;
    for (let n = d.trail.due(TRAIL_RATE * d.burn * (1 - k), dt); n > 0; n--) {
      this.spawnParticles(at, 1, '#ff8a30', 20, 0.45, { vx: d.vx * 0.3, vy: d.vy * 0.3 });
      if (this.cfg.smoke) this.smokeAt(at, { vx: d.vx * 0.2, vy: d.vy * 0.2 });
    }
  }

  private spreadWaves(dt: number): void {
    this.waves = this.waves.filter((w) => {
      w.t += dt;
      const k = w.t / w.duration;
      if (k >= 1) {
        this.freeWave(w);
        return false;
      }
      w.obj.scale.setScalar(w.radius * (0.1 + 0.9 * easeOut(k)));
      w.obj.material.opacity = 0.6 * (1 - k) ** 2;
      return true;
    });
  }

  smokeAt({ x, y }: Point, { vx, vy }: Velocity): void {
    const d = this.smoke.add();
    d.x = x;
    d.y = y;
    d.vx = vx + (this.rng() - 0.5) * 20;
    d.vy = vy + (this.rng() - 0.5) * 20;
    d.max = d.life = 0.9 + this.rng() * 0.8;
  }

  private flySparks(dt: number): void {
    const slow = Math.pow(0.5, dt);
    let longest = 0;
    this.sparks.step(dt, (d, i) => {
      d.vx *= slow;
      d.vy *= slow;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      this.ground.keepOut(d, d);
      const tailX = d.vx * SPARK_TAIL,
        tailY = d.vy * SPARK_TAIL;
      longest = Math.max(longest, Math.abs(tailX), Math.abs(tailY));
      this.drawSpark(i, d, tailX, tailY);
    });
    this.sparks.show(this.sparkLines, 2, longest * Math.SQRT2);
  }

  /** Spark `i` of the batch: a line from its head, white-yellow, to its tail, orange, both fading. */
  private drawSpark(i: number, d: Mote, tailX: number, tailY: number): void {
    const { sPos: pos, sCol: col } = this,
      k = d.life / d.max,
      o = i * 6;
    pos[o] = d.x;
    pos[o + 1] = d.y;
    pos[o + 2] = 9;
    pos[o + 3] = d.x - tailX;
    pos[o + 4] = d.y - tailY;
    pos[o + 5] = 9;
    col[o] = 2.2 * k;
    col[o + 1] = 1.8 * k;
    col[o + 2] = 1.0 * k;
    col[o + 3] = 1.2 * k;
    col[o + 4] = 0.4 * k;
    col[o + 5] = 0.1 * k;
  }

  private driftSmoke(dt: number): void {
    this.smoke.step(dt, (d, i) => {
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      this.ground.keepOut(d, d);
      this.drawSmoke(i, d);
    });
    this.smoke.show(this.smokePoints, 1, SMOKE_REACH);
  }

  /** Puff `i` of the trails' smoke, which thins out. */
  private drawSmoke(i: number, d: Mote): void {
    const { mPos: pos, mCol: col } = this,
      at = i * 3,
      o = i * 4;
    pos[at] = d.x;
    pos[at + 1] = d.y;
    pos[at + 2] = 4;
    col[o] = 0.12;
    col[o + 1] = 0.11;
    col[o + 2] = 0.1;
    col[o + 3] = 0.5 * (d.life / d.max);
  }

  clear(): void {
    for (const p of this.sprites) this.freePuff(p);
    for (const d of this.debris) this.freeDebris(d);
    for (const w of this.waves) this.freeWave(w);
    this.sprites = [];
    this.debris = [];
    this.waves = [];
    this.pending = [];
    this.sparks.clear();
    this.smoke.clear();
  }

  /** Clear, and free the batches kept from blast to blast. */
  dispose(): void {
    this.clear();
    for (const batch of [this.sparkLines, this.smokePoints]) {
      this.root.remove(batch);
      freeTree(batch);
    }
  }
}

/** A piece of a hull: its shape and where that is in the world, how big it is there, and whether the shape is this piece's own (see Debris.ownShape). */
interface HullPiece {
  geometry: THREE.BufferGeometry;
  material: THREE.MeshStandardMaterial;
  matrix: THREE.Matrix4;
  r: number;
  own: boolean;
}

/** What a hull comes apart into, the biggest first. Solid parts only: lights, flames and the shield just vanish in the blast. */
function solidParts(body: THREE.Object3D): HullPiece[] {
  const parts: HullPiece[] = [],
    sphere = new THREE.Sphere();
  body.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.visible || !obj.material?.isMeshStandardMaterial) return;
    const material = obj.material as THREE.MeshStandardMaterial;
    const add = (geometry: THREE.BufferGeometry, matrix: THREE.Matrix4, { isItsOwn }: { isItsOwn: boolean }) => {
      if (!geometry.boundingSphere) geometry.computeBoundingSphere();
      const r = sphere.copy(geometry.boundingSphere!).applyMatrix4(matrix).radius;
      parts.push({ geometry, material, matrix, r, own: isItsOwn });
    };
    // A merged hull comes apart into what it was built from.
    const pieces = partsOf(obj);
    if (pieces)
      for (const p of pieces)
        add(p.geometry, new THREE.Matrix4().multiplyMatrices(obj.matrixWorld, p.matrix), { isItsOwn: true });
    else add(obj.geometry, obj.matrixWorld, { isItsOwn: false });
  });
  return parts.sort((a, b) => b.r - a.r);
}

/** A material of its own for a piece of wreckage. A shape without corner colours would be drawn black by a material that asks for them. */
function wreckOf(material: THREE.MeshStandardMaterial, geometry: THREE.BufferGeometry): THREE.MeshStandardMaterial {
  const wreck = material.clone();
  wreck.vertexColors &&= !!geometry.attributes.color;
  return wreck;
}

/** A material of its own for a shard of this part of a hull. Shards have no corner colours, so one of a painted part is as its first corner. */
function shardPaint({ geometry, material }: HullPiece): THREE.MeshStandardMaterial {
  const wreck = wreckOf(material, SHARD),
    paint = geometry.attributes.color;
  if (material.vertexColors && paint) wreck.color.multiply(new THREE.Color().fromBufferAttribute(paint, 0));
  return wreck;
}

/** Puts a piece where `matrix` says. What no position, turn and scale can say (a shear) goes into a shape of its own: true if it needed one. */
function placeAt(piece: THREE.Mesh, matrix: THREE.Matrix4): boolean {
  matrix.decompose(piece.position, piece.quaternion, piece.scale);
  piece.updateMatrix();
  const isThere = piece.matrix.elements.every((n, i) => Math.abs(n - matrix.elements[i]) < 1e-3);
  if (!isThere) piece.geometry = piece.geometry.clone().applyMatrix4(piece.matrix.invert().multiply(matrix));
  return !isThere;
}

const range = (rng: Rng, [a, b]: Range) => a + rng() * (b - a);

const easeOut = (k: number) => 1 - (1 - k) ** 3;

/** How a puff of smoke looks `k` of the way through its life. */
function colorSmoke({ obj: { material }, t, tint }: Puff, k: number): void {
  if (tint) material.color.set(tint);
  else material.color.setRGB(0.09, 0.08, 0.08);
  material.opacity = 0.55 * rampUp(t, 0.3) * (1 - k);
}

// Flame color over a puff's life: white-hot, yellow, orange, deep red, ember.
const FLAME = [
  [0, 3.0, 2.7, 2.2],
  [0.12, 2.6, 1.6, 0.6],
  [0.35, 1.6, 0.6, 0.15],
  [0.65, 0.7, 0.18, 0.05],
  [1, 0.12, 0.04, 0.02],
];
function flameColor(k: number, out: THREE.Color): THREE.Color {
  for (let i = 1; i < FLAME.length; i++) {
    if (k <= FLAME[i][0]) {
      const [t0, r0, g0, b0] = FLAME[i - 1],
        [t1, r1, g1, b1] = FLAME[i];
      const f = (k - t0) / (t1 - t0);
      return out.setRGB(lerp(r0, r1, f), lerp(g0, g1, f), lerp(b0, b1, f));
    }
  }
  const [, r, g, b] = FLAME[FLAME.length - 1];
  return out.setRGB(r, g, b);
}

/** A piece of debris `k` of the way through its life: white-hot for a moment, then a flickering ember that darkens, and shrinks to nothing at the end. */
function coolDown(d: Debris, k: number): void {
  const mat = d.obj.material,
    flicker = 0.75 + 0.25 * wave(d.t, 23, d.spin * 7) * wave(d.t, 11),
    heat = rampDown(d.t, 0.6),
    shrink = k > 0.8 ? 1 - (k - 0.8) / 0.2 : 1;
  mat.emissiveIntensity = (heat * 0.9 + d.burn * 0.22 * (1 - k)) * flicker;
  mat.color.copy(mat.userData.baseColor).multiplyScalar(lerp(0.75, 0.25, k));
  d.obj.scale.copy(d.scale).multiplyScalar(shrink);
}
