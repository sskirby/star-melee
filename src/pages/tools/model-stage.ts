// Where the model gallery (src/pages/tools/model-gallery.tsx) shows its models: in rows that fill the room there is, each with its name, or one alone.
// They are lit like the game, and a drag turns them. It takes their small pictures, too.

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { fromDegrees } from '../../maths/angles.ts';
import { clamp } from '../../maths/util.ts';
import { Portraits, type Model as Pictured } from '../../render/models/portraits.ts';
import { prepareSurfaces } from '../../render/models/models.ts';
import { addLights } from '../../render/render.ts';
import { rowsFor, type Rows } from './model-rows.ts';
import type { Built, Model } from './model-catalogue.ts';

/** How much of its place a model fills. */
const FILLS = 0.92;
/** How far what lies is tipped towards the viewer, in radians: at 0 it would be seen from above. */
const TIPPED = 0.57;
/** How a model in a small picture is turned. */
const PICTURE_TURN = 0.6;
/** For so many milliseconds of a frame, models are built: all of a kind at once would hold the page up for a second or more. */
const BUILDING_MS = 12;
/** How strongly lights glow: most on models up to so many pixels across, and less on larger ones, which are all light otherwise. */
const BLOOM = { most: 0.6, least: 0.18, size: 90 };
/** How far a press may move and still be a click, in pixels. */
const STILL = 4;

/** What is on show, and how. */
export interface Show {
  models: readonly Model[];
  /** One model, without its name, which stands on the page. */
  alone: boolean;
  fromAbove: boolean;
  worn: boolean;
}

/** A model's place. */
interface Spot {
  model: Model;
  holder: THREE.Group;
  label?: HTMLButtonElement;
  built?: Built;
  table?: THREE.Group;
}

/** What stands on the turntable: a model with its middle on it, which reaches 1 from there. */
function onTurntable({ root, reach }: Built): THREE.Group {
  const table = new THREE.Group();
  if (reach) root.scale.multiplyScalar(1 / reach);
  else {
    const box = new THREE.Box3().setFromObject(root, true),
      size = box.getSize(new THREE.Vector3()),
      middle = box.getCenter(new THREE.Vector3()),
      shrink = 2 / (Math.max(size.x, size.y) || 2);
    root.scale.multiplyScalar(shrink);
    root.position.set(-middle.x * shrink, -middle.y * shrink, 0);
  }
  return table.add(root);
}

export class ModelStage {
  readonly canvas: HTMLCanvasElement;
  private readonly gl: THREE.WebGLRenderer;
  private readonly host: HTMLElement;
  private readonly picked: (model: Model) => void;
  private readonly spin: number;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(16);
  private readonly composer: EffectComposer;
  private readonly bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), BLOOM.most, 0.4, 0.82);
  private readonly portraits: Portraits;
  private show: Show = { models: [], alone: false, fromAbove: false, worn: false };
  private spots: Spot[] = [];
  private rows: Rows = rowsFor(0, 1, 1, false);
  /** How far everything has been turned and tilted by hand. */
  private yaw = 0;
  private tilt = 0;
  private drag: { pointer: number; x: number; y: number; x0: number; y0: number } | null = null;
  private last?: number;

  /**
   * `host`: the box that it fills. `spin`: how fast the turntable turns, in radians a second. `picked`: a model was clicked. `pictured`: there is a new small picture.
   */
  constructor(
    gl: THREE.WebGLRenderer,
    host: HTMLElement,
    { spin, picked, pictured }: { spin: number; picked: (model: Model) => void; pictured: () => void },
  ) {
    this.gl = gl;
    this.host = host;
    this.spin = spin;
    this.picked = picked;
    gl.setPixelRatio(Math.min(devicePixelRatio, 2));
    gl.toneMapping = THREE.ACESFilmicToneMapping;
    gl.toneMappingExposure = 0.9;
    this.canvas = gl.domElement;
    this.canvas.style.touchAction = 'none';
    host.appendChild(this.canvas);

    const { scene, camera } = this;
    scene.background = new THREE.Color('#000000');
    addLights(scene);
    scene.environment = new THREE.PMREMGenerator(gl).fromScene(new RoomEnvironment(), 0.04).texture;
    this.composer = new EffectComposer(gl);
    this.composer.addPass(new RenderPass(scene, camera));
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.portraits = new Portraits(() => ({ gl, scene, prepare: prepareSurfaces }), pictured);

    this.listen();
    new ResizeObserver(() => this.arrange()).observe(host);
    gl.setAnimationLoop((ms) => this.draw(ms / 1000));
  }

  /** Have these on show from now on. Those that are there already stay as they are. */
  set(show: Show): void {
    const before = this.show;
    this.show = show;
    if (
      before.alone !== show.alone ||
      before.models.length !== show.models.length ||
      before.models.some((m, i) => m !== show.models[i])
    ) {
      for (const spot of this.spots) this.clear(spot);
      this.spots = show.models.map((model) => this.spotFor(model));
    }
    this.arrange();
  }

  /** The address of a small picture of this model, or nothing until there is one. */
  picture(model: Model): string | undefined {
    return this.portraits.get(model.id, () => pictured(model))?.url;
  }

  private spotFor(model: Model): Spot {
    const holder = new THREE.Group();
    this.scene.add(holder);
    if (this.show.alone) return { model, holder };
    const label = document.createElement('button');
    label.className =
      'model-name absolute -translate-x-1/2 cursor-pointer rounded-md text-center leading-[1.2] outline-focus hover:text-white focus-visible:outline-2';
    const name = document.createElement('span'),
      sub = document.createElement('span');
    name.textContent = model.name;
    sub.textContent = model.sub ?? '';
    sub.className = 'block text-[0.85em] text-gallery-dim low:[display:none]';
    label.append(name, sub);
    label.addEventListener('click', () => this.picked(model));
    this.host.appendChild(label);
    return { model, holder, label };
  }

  private clear({ holder, label, built }: Spot): void {
    this.scene.remove(holder);
    label?.remove();
    built?.free();
  }

  // ---------------------------------------------------------------- places

  /** Give everything its place. In the scene, a unit is a pixel, and the middle of the canvas is at 0, 0. */
  private arrange(): void {
    const { host, camera, spots } = this,
      width = host.clientWidth,
      height = host.clientHeight;
    if (!width || !height) return;
    this.gl.setSize(width, height);
    this.composer.setSize(width, height);
    const dist = height / 2 / Math.tan(fromDegrees(camera.fov) / 2);
    camera.aspect = width / height;
    camera.near = dist / 4;
    camera.far = dist * 2;
    camera.position.z = dist;
    camera.updateProjectionMatrix();

    this.rows = rowsFor(spots.length, width, height, !this.show.alone);
    this.bloom.strength = clamp((BLOOM.most * BLOOM.size) / this.rows.size, BLOOM.least, BLOOM.most);
    spots.forEach(({ holder, label }, i) => {
      const { x, y } = this.rows.spots[i];
      holder.position.set(x - width / 2, height / 2 - y, 0);
      holder.scale.setScalar((this.rows.size / 2) * FILLS);
      if (!label) return;
      label.style.left = `${x}px`;
      label.style.top = `${y + this.rows.size / 2}px`;
      label.style.width = `${this.rows.width * 0.96}px`;
      label.style.fontSize = `${this.rows.font}px`;
    });
  }

  /** The model whose place is under a point of the canvas, if any. */
  private modelAt(px: number, py: number): Model | undefined {
    const i = this.rows.spots.findIndex(({ x, y }) => Math.hypot(px - x, py - y) < this.rows.size / 2);
    return this.spots[i]?.model;
  }

  // ---------------------------------------------------------------- the pointer

  /** A drag turns the models (left and right) and tilts them (up and down), and a click picks one. Only the left button does either, or a pen, or the first finger. */
  private listen(): void {
    const { canvas } = this;
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !e.isPrimary) return;
      this.drag = { pointer: e.pointerId, x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY };
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      const { drag } = this;
      if (!drag) canvas.style.cursor = !this.show.alone && this.modelAt(e.offsetX, e.offsetY) ? 'pointer' : 'grab';
      if (e.pointerId !== drag?.pointer) return;
      canvas.style.cursor = 'grabbing';
      this.yaw += (e.clientX - drag.x) * 0.01;
      this.tilt = clamp(this.tilt + (e.clientY - drag.y) * 0.01, -Math.PI / 2, Math.PI / 2);
      drag.x = e.clientX;
      drag.y = e.clientY;
    });
    const letGo = (e: PointerEvent): boolean => {
      const { drag } = this;
      if (e.pointerId !== drag?.pointer) return false;
      this.drag = null;
      canvas.style.cursor = 'grab';
      return e.type === 'pointerup' && e.button === 0 && Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) <= STILL;
    };
    canvas.addEventListener('pointerup', (e) => {
      const model = letGo(e) && !this.show.alone && this.modelAt(e.offsetX, e.offsetY);
      if (model) this.picked(model);
    });
    canvas.addEventListener('pointercancel', letGo);
  }

  // ---------------------------------------------------------------- drawing

  private draw(time: number): void {
    const dt = Math.min(0.1, time - (this.last ?? time));
    this.last = time;
    this.buildSome();
    this.spots.forEach((spot, i) => this.pose(spot, i, time, dt));
    this.composer.render();
  }

  /** Build what is still missing, as far as it goes without holding up the page, and after that the small pictures. */
  private buildSome(): void {
    const from = performance.now();
    for (const spot of this.spots) {
      if (spot.built) continue;
      spot.built = spot.model.build();
      spot.table = onTurntable(spot.built);
      spot.holder.add(spot.table);
      if (performance.now() - from > BUILDING_MS) return;
    }
    this.portraits.work();
  }

  private pose({ model: { stands }, holder, built, table }: Spot, i: number, time: number, dt: number): void {
    if (!built || !table) return;
    const { fromAbove, worn } = this.show;
    if (stands === 'lying') {
      holder.rotation.x = this.tilt - (fromAbove ? 0 : TIPPED);
      table.rotation.z = (fromAbove ? Math.PI / 2 : time * this.spin + i * 0.5) + this.yaw;
    } else if (stands === 'upright') holder.rotation.set(this.tilt, this.yaw, 0);
    built.update?.(time, dt, worn);
  }
}

/** A model as it is photographed: at the same angle as on the stage. */
function pictured(model: Model): Pictured {
  const built = model.build(),
    table = onTurntable(built),
    obj = new THREE.Group().add(table);
  built.update?.(0, 0, false);
  if (model.stands === 'lying') table.rotation.set(-TIPPED, 0, PICTURE_TURN);
  return { obj, across: 2, free: () => built.free() };
}
