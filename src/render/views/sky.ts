// The backdrop, far behind the arena: a painting of nebulas, with galaxies and stars both behind
// it, where its dust and thick gas hide them, and stars in front. Each match rolls its own (src/sim/world/theme.ts), and
// the renderer makes a new view when it changes. The nebulas are one still picture (src/render/textures/skygen.ts),
// so they cost one sheet to draw however rich they are; the rest is drawn live, at its own depth,
// so it slides against the nebulas as the camera drifts.

import * as THREE from 'three';
import { FULL_TURN, fromDegrees } from '../../maths/angles.ts';
import { rampUp, wave } from '../../maths/curves.ts';
import { freeTree } from '../dispose.ts';
import { GALAXY_TYPES, NEBULA_KINDS, SKY_H, SKY_W, skyLight, type SkySpec } from '../textures/skygen.ts';
import { galaxyTexture, skyTexture } from '../textures/textures.ts';
import type { Theme } from '../../sim/world/theme.ts';
import type { GameConfig } from '../../config/types.ts';
import { makeRng, type Rng } from '../../maths/util.ts';
import { reportSurvived } from '../../telemetry/telemetry.ts';

/** The most stars, and galaxies of each kind, drawn whatever the config asks for: an online host's could freeze the page. */
const MAX_STARS = 50_000,
  MAX_GALAXIES = 100;

/** Where the background camera stands. */
const CAMERA_Z = 1000;
/** How far in front of the background camera the nebulas hang. */
const NEBULA_DISTANCE = 1750;
/** What is drawn over what: distance alone can't say, as a sheet of stars has many. */
const BEHIND = 0,
  NEBULAS = 1,
  IN_FRONT = 2;
/** The share of the stars that are behind the nebulas. */
const STARS_BEHIND = 0.65;
/** How far from the background camera the stars and galaxies behind the nebulas are, nearest and farthest, and the stars in front. */
const FAR_LAYER = [1800, 2700] as const,
  NEAR_LAYER = [1000, 1600] as const;
/** The shape of the part of the sky a usual window shows, for keeping things apart. */
const USUAL_SHAPE = 16 / 9;
/** How long a picture takes to fade in, in seconds. */
const FADE = 0.6;
/** How far the background camera drifts for each unit the arena's camera moves near its middle, for a hint of parallax. */
const SKY_DRIFT = 0.08;

/**
 * Where the background camera stands for the arena's camera at `at`, along a side `size` long. It
 * swings back towards the edges, and so is in the same place at both: the arena wraps around there,
 * and the sky must not jump when the camera does.
 */
export const skyDrift = (at: number, size: number): number => furthestDrift(size) * wave(at, FULL_TURN / size);
const furthestDrift = (size: number): number => (size * SKY_DRIFT) / FULL_TURN;

/** One star: where it is (see SkyView.fit, which spreads x and y over the view), its colour and brightness, and its size in CSS pixels in a window of FULL_SIZE_HEIGHT or more. Above SPIKED it is drawn with a telescope's cross of light. */
interface Star {
  x: number;
  y: number;
  z: number;
  color: THREE.Color;
  size: number;
}
const SPIKED = 12;
/** In a window at least this high, in CSS pixels, the stars have their full size. */
const FULL_SIZE_HEIGHT = 720;
const STAR_COLORS = ['#9bb0ff', '#cad7ff', '#f8f7ff', '#fff4ea', '#ffd2a1', '#ffcc6f'];

export class SkyView {
  /** The top of the sky's meshes, to be drawn with a camera of its own, behind the arena. */
  obj = new THREE.Group();
  /** The painting of nebulas. */
  picture: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  galaxies: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>[] = [];
  /** Where each galaxy belongs and how big it is, before `fit` spreads them over the view. */
  galaxyPlaces: { x: number; y: number; size: number }[] = [];
  /** Pictures fading in after their textures arrive, `t` seconds ago. */
  fadeIns: { material: THREE.MeshBasicMaterial; opacity: number; t: number }[] = [];
  /** The stars behind the nebulas and those in front. */
  stars: THREE.Points[];
  starMaterial: THREE.ShaderMaterial;
  /** The stars that light the painting: they fade in with it. */
  clusterMaterial: THREE.ShaderMaterial;
  arena: GameConfig['arena'];
  disposed = false;

  /** `pixelRatio`, `windowHeight`: see setWindow. */
  constructor(game: GameConfig, bg: Theme['background'], pixelRatio: number, windowHeight: number) {
    this.arena = game.arena;
    const r = game.render;
    const rng = makeRng(bg.seed);
    this.starMaterial = starMaterial();
    this.clusterMaterial = starMaterial();
    this.setWindow(pixelRatio, windowHeight);
    this.clusterMaterial.uniforms.light.value = 0;

    const palettes = skyPalettes(r.nebulaPalettes, bg.palettes, rng);
    const spec: SkySpec = {
      kind: NEBULA_KINDS[Math.floor(rng() * NEBULA_KINDS.length)],
      palettes,
      seed: Math.floor(rng() * 1e6),
    };
    this.picture = new THREE.Mesh(
      new THREE.PlaneGeometry(SKY_W / SKY_H, 1),
      new THREE.MeshBasicMaterial({
        // Its light is added as it stands to what it lets through of the things behind it.
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
      }),
    );
    this.picture.position.z = CAMERA_Z - NEBULA_DISTANCE;
    this.picture.renderOrder = NEBULAS;
    this.obj.add(this.picture);
    if (palettes.length) {
      this.show(this.picture, skyTexture(spec), 1);
      // The hot young stars that light it: they belong to the picture, so they stay with it.
      const light = skyLight(spec);
      const cluster = this.starField(
        Array.from({ length: 26 }, (_, i) => ({
          x: light.x + spread(rng) * 0.09,
          y: light.y + spread(rng) * 0.09,
          z: 0,
          color: new THREE.Color(STAR_COLORS[Math.floor(rng() * 2)]),
          size: i < 3 ? rng.range(18, 30) : rng.range(1.5, 5),
        })),
        rng,
        this.clusterMaterial,
      );
      cluster.renderOrder = IN_FRONT;
      this.picture.add(cluster);
    } else this.picture.visible = false;

    // Distant galaxies: every type at least once, then random picks, each with its own tint, size,
    // tilt and spin. A sprinkle of tiny far-off smudges among them.
    const tints = ['#bcd4ff', '#ffd2b0', '#d8c4ff', '#b8fff0', '#ffe9c4', '#c4dcff'];
    const count = Math.min(MAX_GALAXIES, r.galaxyCount),
      placed: { x: number; y: number; share: number }[] = [];
    for (let i = 0; i < count + Math.min(MAX_GALAXIES, r.distantGalaxyCount); i++) {
      const far = i >= count,
        distance = rng.range(...FAR_LAYER);
      const share = far ? rng.range(0.008, 0.022) : rng.range(0.045, 0.14); // its size, for each unit of distance
      let x = 0,
        y = 0;
      for (let tries = 0; tries < 20; tries++) {
        x = rng() - 0.5;
        y = rng() - 0.5;
        if (far || !placed.some((g) => Math.hypot((g.x - x) * USUAL_SHAPE, g.y - y) < g.share + share)) break; // clear of the other big ones
      }
      if (!far) placed.push({ x, y, share });
      const type =
        !far && i < GALAXY_TYPES.length ? GALAXY_TYPES[i] : GALAXY_TYPES[Math.floor(rng() * GALAXY_TYPES.length)];
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(1, 1),
        new THREE.MeshBasicMaterial({
          transparent: true,
          opacity: 0,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      );
      m.rotation.z = rng() * FULL_TURN;
      m.position.z = CAMERA_Z - distance;
      this.galaxyPlaces.push({ x: x * distance, y: y * distance, size: distance * share });
      m.renderOrder = BEHIND;
      this.galaxies.push(m);
      this.obj.add(m);
      this.show(
        m,
        galaxyTexture({
          type,
          tint: tints[Math.floor(rng() * tints.length)],
          seed: Math.floor(rng() * 1e6),
          size: far ? 64 : 256,
        }),
        far ? 0.6 : 0.9,
      );
    }

    // Stars: a few bright and very many faint, thicker along a band across the sky, gently twinkling.
    const n = Math.min(MAX_STARS, r.starCount),
      tilt = rng() * FULL_TURN,
      across = { x: -Math.sin(tilt), y: Math.cos(tilt) };
    const scatter = (count: number, [near, far]: readonly [number, number]) =>
      this.starField(
        Array.from({ length: count }, () => {
          const distance = rng.range(near, far);
          let x = rng() - 0.5,
            y = rng() - 0.5;
          if (rng() < 0.4) {
            // squeezed towards the band
            const off = (x * across.x + y * across.y) * 0.75;
            x -= off * across.x;
            y -= off * across.y;
          }
          const roll = rng();
          return {
            x: x * distance,
            y: y * distance,
            z: CAMERA_Z - distance,
            color: new THREE.Color(STAR_COLORS[Math.floor(rng() * STAR_COLORS.length)]).multiplyScalar(
              rng.range(0.45, 1.1),
            ),
            size: roll < 0.008 ? rng.range(15, 26) : roll < 0.04 ? rng.range(4, 7) : 1.1 + rng() ** 3 * 2.8,
          };
        }),
        rng,
      );
    const behind = Math.round(n * STARS_BEHIND);
    const stars = [scatter(behind, FAR_LAYER), scatter(n - behind, NEAR_LAYER)];
    stars[0].renderOrder = BEHIND;
    stars[1].renderOrder = IN_FRONT;
    this.obj.add(...stars);
    this.stars = stars;
  }

  /** Put a texture on a mesh once it has been made in a worker, fading it in to `opacity`. Out of sight until then. */
  private show(
    mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>,
    texture: Promise<THREE.Texture>,
    opacity: number,
  ): void {
    const { material } = mesh;
    mesh.visible = false;
    texture.then(
      (map) => {
        if (this.disposed) {
          map.dispose();
          return;
        } // the sky changed meanwhile
        material.map = map;
        material.needsUpdate = true;
        mesh.visible = true;
        this.fadeIns.push({ material, opacity, t: 0 });
      },
      (err) => reportSurvived('Could not make a sky texture', err, 'picture-failed'),
    );
  }

  private starField(stars: Star[], rng: Rng, material = this.starMaterial): THREE.Points {
    const g = new THREE.BufferGeometry();
    g.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(
        stars.flatMap((s) => [s.x, s.y, s.z]),
        3,
      ),
    );
    g.setAttribute(
      'color',
      new THREE.Float32BufferAttribute(
        stars.flatMap((s) => s.color.toArray()),
        3,
      ),
    );
    g.setAttribute(
      'size',
      new THREE.Float32BufferAttribute(
        stars.map((s) => s.size),
        1,
      ),
    );
    g.setAttribute(
      'phase',
      new THREE.Float32BufferAttribute(
        stars.map(() => rng() * FULL_TURN),
        1,
      ),
    );
    return new THREE.Points(g, material);
  }

  /**
   * The stars are sized in pixels, so they need to know how many are drawn per CSS pixel each way, and the window's
   * height in CSS pixels: a phone shows the same sky in a smaller window, and full-size stars would crowd it.
   */
  setWindow(pixelRatio: number, height: number): void {
    for (const m of [this.starMaterial, this.clusterMaterial]) {
      m.uniforms.pixelRatio.value = pixelRatio;
      m.uniforms.shrink.value = rampUp(height, FULL_SIZE_HEIGHT);
    }
  }

  /** Twinkle, and fade in the pictures that have arrived. `time`: seconds since the renderer started. `realDt` passes even while the game stands still. */
  update(time: number, realDt: number): void {
    for (const m of [this.starMaterial, this.clusterMaterial]) m.uniforms.time.value = time;
    this.fadeIns = this.fadeIns.filter((f) => {
      f.t += realDt;
      const shown = rampUp(f.t, FADE);
      f.material.opacity = f.opacity * shown;
      if (f.material === this.picture.material) {
        // Opacity fades only what the painting hides: its light is dimmed by its colour.
        f.material.color.setScalar(shown);
        this.clusterMaterial.uniforms.light.value = shown;
      }
      return f.t < FADE;
    });
  }

  /** Spread the sky over the view of `camera`, whatever its shape, wherever it drifts to over the arena. */
  fit(camera: THREE.PerspectiveCamera): void {
    if (!Number.isFinite(camera.aspect) || camera.aspect <= 0) return; // a window with no size
    /** How wide and tall the sky is, at this distance. */
    const extent = (distance: number) => {
      const seen = 2 * distance * Math.tan(fromDegrees(camera.fov) / 2);
      return {
        w: seen * camera.aspect + 2 * furthestDrift(this.arena.width),
        h: seen + 2 * furthestDrift(this.arena.height),
      };
    };
    const { w, h } = extent(NEBULA_DISTANCE);
    this.picture.scale.setScalar(Math.max(h, (w * SKY_H) / SKY_W));
    // Things farther than a layer's nearest are spread a little wider than they need: the drift matters less to them.
    const spreadOf = (nearest: number) => {
      const { w, h } = extent(nearest);
      return { x: w / nearest, y: h / nearest };
    };
    const far = spreadOf(FAR_LAYER[0]),
      near = spreadOf(NEAR_LAYER[0]);
    this.stars[0].scale.set(far.x, far.y, 1);
    this.stars[1].scale.set(near.x, near.y, 1);
    // Closer together in a narrower window, so smaller, or they would run into each other.
    const shrink = rampUp(camera.aspect, USUAL_SHAPE);
    this.galaxies.forEach((m, i) => {
      const { x, y, size } = this.galaxyPlaces[i];
      m.position.set(x * far.x, y * far.y, m.position.z);
      m.scale.setScalar(size * shrink);
    });
  }

  dispose(): void {
    this.disposed = true;
    freeTree(this.obj, { pictures: true });
  }
}

/** The colour sets for one sky: those `picked` for the match (indexes), or with none picked, all of them from a random one on, so that each gets its turn. */
export function skyPalettes(all: string[][], picked: number[] | null, rng: Rng): string[][] {
  const first = Math.floor(rng() * all.length);
  return (picked ? picked.map((i) => all[i]) : [...all.slice(first), ...all.slice(0, first)]).filter((p) => p.length);
}

/** A number around 0, mostly near it and seldom past 1 either way. */
const spread = (rng: Rng): number => rng() + rng() + rng() - 1.5;

function starMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { time: { value: 0 }, light: { value: 1 }, pixelRatio: { value: 1 }, shrink: { value: 1 } },
    vertexShader: `
      attribute float size; attribute float phase; attribute vec3 color;
      uniform float time; uniform float light; uniform float pixelRatio; uniform float shrink;
      varying vec3 vColor; varying float vSpiked;
      void main() {
        float tw = 0.75 + 0.25 * sin(time * (1.5 + fract(phase * 7.0) * 2.5) + phase);
        vColor = color * tw * light;
        vSpiked = step(${SPIKED.toFixed(1)}, size);
        gl_PointSize = size * pixelRatio * shrink * (0.8 + 0.4 * tw);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    // A soft dot, or a small bright core with four thin rays, as a space telescope sees a bright star.
    fragmentShader: `
      varying vec3 vColor; varying float vSpiked;
      void main() {
        vec2 p = abs(gl_PointCoord * 2.0 - 1.0);
        float r = length(p), edge = max(0.0, 1.0 - r);
        float dot = edge * edge * (1.0 + r);
        float rays = exp(-p.x * 34.0) * (1.0 - p.y) * (1.0 - p.y) + exp(-p.y * 34.0) * (1.0 - p.x) * (1.0 - p.x);
        float spiked = exp(-r * r * 60.0) * 1.6 + edge * edge * edge * 0.22 + rays * 0.55 * edge;
        gl_FragColor = vec4(vColor * mix(dot, spiked, vSpiked), 1.0);
      }`,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
}
