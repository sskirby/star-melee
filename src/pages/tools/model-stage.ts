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
import { forgetKept, keepShadersOf } from '../../render/dispose.ts';
import { prepareSurfaces } from '../../render/models/models.ts';
import { addLights } from '../../render/render.ts';
import { rowsFor, type Rows } from './model-rows.ts';
import type { Model } from './model-catalogue.ts';
import { opensTab, type Place } from './model-places.ts';
import { Turntable } from './model-turntable.ts';

/** How much of its place a model fills. */
const FILLS = 0.92;
/** How a model in a small picture is turned. */
const PICTURE_TURN = 0.6;
/** How far it reaches there. (Shrunk further, a planet's rings, which are drawn deeper than they are, would be out of the camera's sight.) */
const PICTURE_REACH = 100;
/** For so many milliseconds of a frame, models are built: all of a kind at once would hold the page up for a second or more. */
const BUILDING_MS = 12;
/** How strongly lights glow: most on models up to so many pixels across, and less on larger ones, which are all light otherwise. */
const BLOOM = { most: 0.6, least: 0.18, size: 90 };
/** How far a press may move and still be a click, in pixels. */
const STILL = 4;

/** A model's place. */
interface Spot {
  model: Model;
  holder: THREE.Group;
  label?: HTMLAnchorElement;
  table?: Turntable;
}

export class ModelStage {
  readonly canvas: HTMLCanvasElement;
  private readonly gl: THREE.WebGLRenderer;
  private readonly host: HTMLElement;
  private readonly picked: (model: Model) => void;
  private readonly address: (model: Model) => string;
  private readonly spin: number;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(16);
  private readonly composer: EffectComposer;
  private readonly bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), BLOOM.most, 0.4, 0.82);
  private readonly portraits: Portraits;
  private at?: Place;
  private spots: Spot[] = [];
  private rows: Rows = rowsFor(0, 1, 1, { named: false });
  /** How far everything has been turned and tilted by hand. */
  private yaw = 0;
  private tilt = 0;
  private drag: { pointer: number; x: number; y: number; x0: number; y0: number } | null = null;
  private last?: number;

  /**
   * `host`: the box that it fills. `spin`: how fast the turntable turns, in radians a second. `picked`: a model was clicked. `address`: where a model is shown alone. `pictured`: there is a new small picture.
   */
  constructor(
    gl: THREE.WebGLRenderer,
    host: HTMLElement,
    {
      spin,
      picked,
      address,
      pictured,
    }: { spin: number; picked: (model: Model) => void; address: (model: Model) => string; pictured: () => void },
  ) {
    this.gl = gl;
    this.host = host;
    this.spin = spin;
    this.picked = picked;
    this.address = address;
    gl.setPixelRatio(Math.min(devicePixelRatio, 2));
    gl.toneMapping = THREE.ACESFilmicToneMapping;
    gl.toneMappingExposure = 0.9;
    this.canvas = gl.domElement;
    this.canvas.style.touchAction = 'none';
    host.appendChild(this.canvas);

    const { scene, camera } = this;
    scene.background = new THREE.Color('#000000');
    addLights(scene);
    keepShadersOf(gl);
    this.addReflections();
    this.composer = new EffectComposer(gl);
    this.composer.addPass(new RenderPass(scene, camera));
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.portraits = new Portraits(() => ({ gl, scene, prepare: prepareSurfaces }), pictured);

    this.canvas.addEventListener('webglcontextrestored', () => {
      forgetKept();
      this.addReflections(); // (they were drawn by the GPU that was reset)
    });
    this.listen();
    new ResizeObserver(() => this.arrange()).observe(host);
    gl.setAnimationLoop((ms) => this.draw(ms / 1000));
  }

  /** Show this place from now on. What is there already stays as it is, and among models of a kind, each is seen as the last one was turned. */
  set(at: Place): void {
    const before = this.at;
    this.at = at;
    if (at.kind !== before?.kind || !at.model !== !before.model || at.fromAbove !== before.fromAbove)
      this.yaw = this.tilt = 0;
    if (at.kind !== before?.kind || at.model !== before.model) {
      for (const spot of this.spots) this.clear(spot);
      this.spots = (at.model ? [at.model] : at.kind.models).map((model) => this.spotFor(model));
      this.portraits.waitOnlyFor(at.model ? at.kind.models.map((m) => m.id) : []);
    }
    for (const { model, label } of this.spots) if (label) label.href = this.address(model);
    this.arrange();
  }

  /** Give the name under this model the keyboard's focus. */
  focus(model: Model): void {
    this.spots.find((s) => s.model === model)?.label?.focus({ preventScroll: true });
  }

  /** The room that hulls mirror. */
  private addReflections(): void {
    this.scene.environment = new THREE.PMREMGenerator(this.gl).fromScene(new RoomEnvironment(), 0.04).texture;
  }

  /** The address of a small picture of this model, or nothing until there is one. */
  picture(model: Model): string | undefined {
    return this.portraits.get(model.id, () => pictured(model))?.url;
  }

  private spotFor(model: Model): Spot {
    const holder = new THREE.Group();
    this.scene.add(holder);
    if (this.at?.model) return { model, holder };
    const label = document.createElement('a');
    label.className =
      'model-name absolute -translate-x-1/2 rounded-md text-center leading-[1.2] text-starlight no-underline outline-focus hover:text-white focus-visible:outline-2';
    const name = document.createElement('span'),
      sub = document.createElement('span');
    name.textContent = model.name;
    sub.textContent = model.sub ?? '';
    sub.className = 'block text-[0.85em] text-gallery-dim low:[display:none]';
    label.append(name, sub);
    label.addEventListener('click', (e) => {
      if (opensTab(e)) return;
      e.preventDefault();
      this.picked(model);
    });
    this.host.appendChild(label);
    return { model, holder, label };
  }

  private clear({ holder, label, table }: Spot): void {
    this.scene.remove(holder);
    label?.remove();
    table?.free();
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

    this.rows = rowsFor(spots.length, width, height, { named: !this.at?.model });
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
      if (!drag) canvas.style.cursor = !this.at?.model && this.modelAt(e.offsetX, e.offsetY) ? 'pointer' : 'grab';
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
      const model = letGo(e) && !this.at?.model && this.modelAt(e.offsetX, e.offsetY);
      if (model) this.picked(model);
    });
    canvas.addEventListener('pointercancel', letGo);
  }

  /** The model whose place is under a point of the canvas, if any. */
  private modelAt(px: number, py: number): Model | undefined {
    const i = this.rows.spots.findIndex(({ x, y }) => Math.hypot(px - x, py - y) < this.rows.size / 2);
    return this.spots[i]?.model;
  }

  // ---------------------------------------------------------------- drawing

  private draw(time: number): void {
    const dt = Math.min(0.1, time - (this.last ?? time));
    this.last = time;
    this.buildSome();
    const { fromAbove = false, worn = false } = this.at ?? {};
    this.spots.forEach(({ table }, i) => {
      table?.pose({ fromAbove, turn: time * this.spin + i * 0.5, yaw: this.yaw, tilt: this.tilt });
      table?.update(time, dt, { worn });
    });
    this.composer.render();
  }

  /** Build what is still missing, as far as it goes without holding up the page, and after that the small pictures. */
  private buildSome(): void {
    const from = performance.now();
    for (const spot of this.spots) {
      if (spot.table) continue;
      spot.table = new Turntable(spot.model, spot.model.build());
      spot.holder.add(spot.table.obj);
      if (performance.now() - from > BUILDING_MS) return;
    }
    this.portraits.work();
  }
}

/** A model as it is photographed: at the same angle as on the stage. */
function pictured(model: Model): Pictured {
  const built = model.build(true),
    table = new Turntable(model, built),
    obj = new THREE.Group().add(table.obj);
  table.update(0, 0, { worn: false });
  table.pose({ fromAbove: false, turn: PICTURE_TURN, yaw: 0, tilt: 0 });
  obj.scale.setScalar(PICTURE_REACH);
  return { obj, across: 2 * PICTURE_REACH, free: () => table.free() };
}
