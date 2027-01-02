// Small pictures of the game's own models (ships, rocks, planets, the places of a campaign) on nothing, for the campaign's map and lists and the
// ships' stat cards. They are
// drawn while the game runs, so a tweaked or modded ship looks like itself: one a frame at most, by the game's own GPU
// context into a buffer of their own, and kept as canvases.

import * as THREE from 'three';
import { QUARTER_TURN } from '../../maths/angles.ts';
import { freeTree } from '../dispose.ts';
import { BODY_VIEWS, CORONA, DISC } from '../fx/bodies.ts';
import { PlanetLook } from '../fx/planet.ts';
import { buildShipModel } from './models.ts';
import { placeModel, standsOnRock } from './place-models.ts';
import { addLights, type Renderer } from '../render.ts';
import { ROCKS } from '../textures/rockgen.ts';
import { buildRock } from './rocks.ts';
import { jobsInFlight } from '../textures/texture-jobs.ts';
import { rollTheme } from '../../sim/world/theme.ts';
import type { GameConfig, ShipConfig } from '../../config/types.ts';
import type { PlaceLook } from '../../config/campaign-types.ts';

/** How many pixels a picture is across. */
const SIZE = 192;
/** The same for the places of the campaign's map, which are drawn larger there and have more to see. */
const PLACE_PIXELS = 320;
/** So many rocks of different shapes there are for places to stand on: each is another picture. */
const ROCK_CHOICE = 4;
/** How much of it the model fills. */
const FILLS = 0.94;
/** Flames are this long, for engines at rest. */
const FLAME = 0.35;

export interface Portrait {
  canvas: HTMLCanvasElement;
  /** For an <img>. */
  url: string;
}

/** Something to picture, of any size, around the middle. */
export interface Model {
  obj: THREE.Object3D;
  /** What it measures from side to side. Worked out, if left out. */
  across?: number;
  /** How many pixels its picture is across, if not SIZE. */
  pixels?: number;
  free: () => void;
}

/** What the pictures are drawn with: the game's renderer, or a page's own. */
export type Studio = Pick<Renderer, 'gl' | 'prepare'> & { scene: Pick<THREE.Scene, 'environment'> };

export class Portraits {
  private readonly made = new Map<string, Portrait>();
  private readonly waiting = new Map<string, () => Model>();
  /** The one that is built, and waits for its surfaces to be painted. */
  private next: { key: string; model: Model } | null = null;
  private readonly main: () => Studio;
  private readonly arrived: () => void;
  private scene: THREE.Scene | null = null;

  /** `main`: what draws now. `arrived` is called when there is a new picture. */
  constructor(main: () => Studio, arrived: () => void) {
    this.main = main;
    this.arrived = arrived;
  }

  /** A ship from above, its nose up. Null until it is drawn. */
  ship(cfg: ShipConfig): Portrait | null {
    return this.get(shipKey(cfg), () => shipModel(cfg));
  }

  /** A ship's picture if there is one, without asking for it to be drawn. */
  drawnShip(cfg: ShipConfig): Portrait | null {
    return this.made.get(shipKey(cfg)) ?? null;
  }

  /** An asteroid. */
  rock(i: number): Portrait | null {
    return this.get(`rock ${i % ROCKS.length}`, () => rockModel(i % ROCKS.length));
  }

  /** A planet of this type (game.json variety.centralBodyTypes), or of any: which, and its looks, go by the number. */
  planet(game: GameConfig, seed: number, type?: string): Portrait | null {
    return this.get(`planet ${seed} ${type}`, () => planetModel(game, seed, type));
  }

  /** The model of a place on the campaign's map, for those that have one (hasPlaceModel). Which rock it stands on goes by the number. */
  place(look: PlaceLook, seed: number): Portrait | null {
    const n = standsOnRock(look) ? seed % ROCK_CHOICE : 0;
    return this.get(`place ${look} ${n}`, () => placePicture(look, n));
  }

  /** A star or a black hole with its disc: which of them, if there are several, and its looks go by the number. */
  body(game: GameConfig, seed: number, kind: 'star' | 'blackHole'): Portrait | null {
    return this.get(`${kind} ${seed}`, () => bodyModel(game, seed, kind));
  }

  /** The rules or ships have changed: forget every picture. */
  clear(): void {
    this.next?.model.free();
    this.next = null;
    this.made.clear();
    this.waiting.clear();
  }

  /** The picture of something else, which is built only if there is none by this `key` yet. Null until it is drawn. */
  get(key: string, build: () => Model): Portrait | null {
    const made = this.made.get(key);
    if (!made && this.next?.key !== key) this.waiting.set(key, build);
    return made ?? null;
  }

  /** Of those that were asked for, draw only the ones with these keys. */
  waitOnlyFor(keys: readonly string[]): void {
    for (const key of this.waiting.keys()) if (!keys.includes(key)) this.waiting.delete(key);
  }

  /** Get on with the pictures that were asked for: call it once a frame, outside the drawing of the arena. */
  work(): void {
    if (this.main().gl.getContext().isContextLost()) return; // what is drawn now would be blank, and kept
    if (!this.next) {
      const [first] = this.waiting;
      if (!first) return;
      const [key, build] = first;
      this.waiting.delete(key);
      this.main().prepare();
      this.next = { key, model: build() };
      return;
    }
    if (jobsInFlight() > 0) return; // its surfaces may be among them
    const { key, model } = this.next;
    this.next = null;
    try {
      this.made.set(key, this.draw(model));
    } finally {
      model.free();
    }
    this.arrived();
  }

  private draw({ obj, across, pixels = SIZE }: Model): Portrait {
    const { scene, camera, holder } = this.frame(obj, across);
    try {
      return asPortrait(photograph(this.main().gl, scene, camera, pixels), pixels);
    } finally {
      scene.remove(holder);
    }
  }

  /** Puts `obj` in the pictures' own scene, lit as the arena is, with a camera over it that takes in all of it. */
  private frame(obj: THREE.Object3D, across?: number) {
    const {
      scene: { environment },
    } = this.main();
    if (!this.scene) addLights((this.scene = new THREE.Scene()));
    const { scene } = this,
      holder = new THREE.Group();
    scene.environment = environment;
    const box = new THREE.Box3().setFromObject(obj, true),
      size = box.getSize(new THREE.Vector3()),
      middle = box.getCenter(new THREE.Vector3());
    const reach = (across ?? Math.max(size.x, size.y)) / 2 / FILLS;
    if (across === undefined) obj.position.sub(middle);
    holder.add(obj);
    scene.add(holder);
    const camera = new THREE.OrthographicCamera(-reach, reach, reach, -reach, 1, reach * 20);
    camera.position.z = reach * 10;
    return { scene, camera, holder };
  }
}

/** (The flagship has the id of the ship it is made from.) */
const shipKey = (cfg: ShipConfig): string => `ship ${cfg.id} ${cfg.model.type}`;

/** What the camera sees of the scene on nothing, `pixels` square, as the GPU gives it. Leaves `gl` as it found it. */
function photograph(gl: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, pixels: number): Uint8Array {
  const target = new THREE.WebGLRenderTarget(pixels, pixels, { samples: 4, colorSpace: THREE.SRGBColorSpace });
  const drawn = new Uint8Array(pixels * pixels * 4),
    clear = gl.getClearColor(new THREE.Color()),
    alpha = gl.getClearAlpha(),
    before = gl.getRenderTarget();
  try {
    gl.setRenderTarget(target);
    gl.setClearColor('#000', 0);
    gl.clear();
    gl.render(scene, camera);
    gl.readRenderTargetPixels(target, 0, 0, pixels, pixels, drawn);
  } finally {
    gl.setRenderTarget(before);
    gl.setClearColor(clear, alpha);
    target.dispose();
  }
  return drawn;
}

/** What the GPU drew, as a picture on the page. */
function asPortrait(drawn: Uint8Array, pixels: number): Portrait {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = pixels;
  canvas.getContext('2d')!.putImageData(new ImageData(asPicture(drawn, pixels), pixels), 0, 0);
  return { canvas, url: canvas.toDataURL() };
}

/** What the GPU drew over nothing, bottom row first and its colours dimmed at the edges and in glows, as a picture has it. It is made for a dark background. */
export function asPicture(drawn: Uint8Array, size: number): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(drawn.length),
    row = size * 4;
  for (let y = 0; y < size; y++)
    for (let x = 0; x < row; x += 4) {
      const from = (size - 1 - y) * row + x,
        to = y * row + x;
      const alpha = Math.max(drawn[from], drawn[from + 1], drawn[from + 2], drawn[from + 3]);
      if (!alpha) continue;
      for (let k = 0; k < 3; k++) out[to + k] = (255 * drawn[from + k]) / alpha; // over black, just what was drawn
      out[to + 3] = alpha;
    }
  return out;
}

function shipModel(cfg: ShipConfig): Model {
  const { root, flames, shield } = buildShipModel(cfg),
    obj = new THREE.Group();
  shield.removeFromParent();
  for (const f of flames) f.scale.set(1, FLAME, 1);
  root.rotation.z = QUARTER_TURN; // (its nose points right)
  obj.add(root);
  return {
    obj,
    free: () => {
      freeTree(root);
      freeTree(shield);
    },
  };
}

function placePicture(look: PlaceLook, rock: number): Model {
  const obj = placeModel(look, rock);
  return { obj, pixels: PLACE_PIXELS, free: () => freeTree(obj) };
}

function rockModel(i: number): Model {
  const rock = buildRock(i, '#a89a8c', SIZE),
    obj = new THREE.Group();
  obj.add(rock);
  return { obj, free: () => freeTree(rock) };
}

function planetModel(game: GameConfig, seed: number, type?: string): Model {
  const { variety } = game,
    planets = variety.centralBodyTypes.filter((t) => (t.kind ?? 'planet') === 'planet'),
    named = planets.filter((t) => t.type === type);
  const kinds = named.length ? named : planets,
    one = kinds.length ? [{ ...kinds[seed % kinds.length], rings: 0 }] : [];
  const { centralBody } = rollTheme({ ...game, variety: { ...variety, centralBodyTypes: one } }, seed);
  const look = new PlanetLook({ ...centralBody, radius: 100 }, { lowPower: true });
  return { obj: look.obj, across: 220, free: () => look.dispose() };
}

function bodyModel(game: GameConfig, seed: number, kind: 'star' | 'blackHole'): Model {
  const { variety } = game,
    { centralBody } = rollTheme(
      { ...game, variety: { ...variety, centralBodyTypes: variety.centralBodyTypes.filter((t) => t.kind === kind) } },
      seed,
    );
  const { obj } = BODY_VIEWS[kind]({ ...centralBody, radius: 100 });
  return { obj, across: 200 * (kind === 'star' ? CORONA : DISC), free: () => freeTree(obj) };
}
