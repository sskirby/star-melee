// three.js view of a World. The simulation never knows this exists: each frame
// we give each entity a view (src/render/views) that follows it, and turn sim events
// into effects.
//
// Wraparound is drawn by rendering the world up to nine times, seen from one arena
// width/height away in each direction, so ships crossing an edge appear on both sides;
// copies too far from the view to show anything are skipped.

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { lowDetail, savingBattery, settings } from '../settings/settings.ts';
import { prepareSurfaces, type ShipModel } from './models/models.ts';
import { prepareRocks, type Rock } from './models/rocks.ts';
import { jobsInFlight } from './textures/texture-jobs.ts';
import { forgetKept, freeMaterial, freeTree, keepShadersOf, markShared } from './dispose.ts';
import { Explosions, preparePuffs } from './explosions.ts';
import { BetweenSteps, type Drift } from './between-steps.ts';
import { drawTogether, FinishPass, frameBuffer, GlowPass, ScenesPass } from './passes.ts';
import { ParticlePool, type Particle } from './particle-pool.ts';
import { AbilityFx } from './fx/auras.ts';
import { BendRing } from './fx/bend-ring.ts';
import { Pulses } from './fx/fields.ts';
import { RockChunks } from './fx/rock-chunks.ts';
import { Clouds } from './fx/clouds.ts';
import { Ground } from './fx/ground.ts';
import { instantBeam, type FxHost } from './fx/beams.ts';
import { hullAlong } from './fx/hull-line.ts';
import { ShipYard } from './models/ship-yard.ts';
import type { HullSeats } from './views/hull-seats.ts';
import type { RockLook } from './views/view.ts';
import { thingsIn, type Thing } from '../sim/world/things.ts';
import {
  builtFrom,
  makeView,
  rockLook,
  STATUS_COLORS,
  type EntityView,
  AsteroidView,
  type ShipView,
} from './views/index.ts';
import { CentralBodyView } from './views/central-body.ts';
import { EMPTY_SPACE } from './textures/skygen.ts';
import { skyDrift, SkyView } from './views/sky.ts';
import { glowSprite } from './textures/textures.ts';
import { rollTheme, type Theme } from '../sim/world/theme.ts';
import { makeRng, type Rng } from '../maths/util.ts';
import { Arena } from '../sim/space/arena.ts';
import { abilityOfType } from '../config/abilities/index.ts';
import { markSpots, type MarkSpot, type Sides } from './rock-marks.ts';
import { WardView } from './views/ward.ts';
import { MARK_REACH } from './fx/ship-mark.ts';
import {
  follow,
  followWorld,
  heldBy,
  isCrowd,
  maxViewHeight,
  OwnView,
  screenSpots,
  wayOut,
  type Spot,
  type View,
} from '../sim/world/framing.ts';
import { FULL_TURN, fromDegrees } from '../maths/angles.ts';
import { fightColors } from '../sim/world/sides.ts';
import { towerOf } from '../sim/missions/tug.ts';
import type { Ship, SimEvent, World } from '../sim/world/world.ts';
import type { BeamLine, HitBy } from '../sim/world/entities.ts';
import type { Point } from '../sim/space/motion.ts';
import type { BodyChange } from '../sim/world/plans.ts';
import type { CameraConfig, Color, GameConfig, PowerUpKind, QualityConfig } from '../config/types.ts';
import { clamp01, rampUp } from '../maths/curves.ts';
import { GpuWatch, openGpu } from '../telemetry/gpu-reports.ts';
import { ShaderGate } from './shader-gate.ts';
import { zoomed } from '../browser/screen.ts';
import type { Box } from '../browser/element.ts';
import { hot } from './fx/shaders.ts';
import { sameJson } from '../config/merge-patch.ts';

/** Light a scene as the arena is. (How much the environment map adds, too: the map itself is the renderer's.) */
export function addLights(scene: THREE.Scene): void {
  scene.add(new THREE.HemisphereLight('#9fb4ff', '#1a1020', 0.45));
  const sun = new THREE.DirectionalLight('#fff1dc', 1.7);
  sun.position.set(-1, 1.2, 2);
  scene.add(sun);
  const rim = new THREE.DirectionalLight('#6fa8ff', 0.7);
  rim.position.set(1.2, -1, 0.6);
  scene.add(rim);
  scene.environmentIntensity = 0.25;
}

/** A short-lived mesh (beam, flash, ring); `update` gets 0..1 through its life. */
interface Effect {
  obj: THREE.Object3D;
  t: number;
  duration: number;
  update: (k: number) => void;
  dispose?: () => void;
}

interface Spark extends Particle {
  max: number;
  vx: number;
  vy: number;
  r: number;
  g: number;
  b: number;
}

const MAX_PARTICLES = 4000;
/** How far from its position a particle's glow can reach (its sprite is 9 across). */
const PARTICLE_REACH = 9;

/**
 * How to draw on this device: game.json render.quality.low on phones and
 * tablets, whose GPUs can't fill a high-density screen through bloom and
 * multisampling at a steady frame rate, and .high elsewhere (or whichever one there is), unless the player's
 * settings say which (src/settings/settings.ts).
 */
function deviceQuality(game: GameConfig): QualityConfig & { lowPower: boolean } {
  const lowPower = lowDetail();
  const { low, high } = game.render.quality;
  return { lowPower, ...(lowPower ? (low ?? high) : (high ?? low))! };
}

/** The longest thing drawn out from a ship (a beam), so a copy of the arena just out of view still shows it. */
const WRAP_MARGIN = 1300;

type EventOf<T extends SimEvent['type']> = Extract<SimEvent, { type: T }>;

/** What an arrow at the edge of the screen points to: one of these. */
interface Pointed {
  player?: number;
  what?: PowerUpKind;
  transport?: Color;
  wayOut?: number;
  wreck?: Color;
  ward?: Color;
  goal?: number;
}
/** Something that there is an arrow to while it is out of view. */
type Pointable = Pointed & { thing: Point & { r: number } };

/** The colour of the sparks of a shot that ship `id` turned aside: its shield's while that is up. */
function deflectColor(world: World, id: number): Color {
  const s = world.ships.find((sh) => sh.id === id),
    by = s && ((s.shield > 0 && abilityOfType(s.cfg, 'shield')) || s.cfg.secondary);
  return by?.color ?? '#88bbff';
}

/** The colour of the sparks as something deeply unlikely happens. */
function improbableColor({ kind, color }: EventOf<'improbable'>): Color {
  if (kind === 'petunias') return '#ff7ad8';
  return kind === 'tea' ? '#c89060' : color;
}

/** The shapes that whatever is too simple to need its own is drawn with. */
const simpleShapes = () => ({
  bolt: markShared(new THREE.SphereGeometry(1, 8, 6)),
  beam: markShared(new THREE.BoxGeometry(1, 1, 1).translate(0.5, 0, 0)),
  flash: markShared(new THREE.SphereGeometry(1, 16, 10)),
  ring: markShared(new THREE.RingGeometry(0.92, 1, 64)),
});

/** The gates to which this side is to tow a wreck. */
function pointToGoals(pointed: Pointable[], world: World, side: number): void {
  for (const g of world.gates) if (g.goal && world.sides[g.player] === side) pointed.push({ goal: g.player, thing: g });
}

/** Every power-up, those sent before others first. */
function pointToPowerUps(pointed: Pointable[], world: World): void {
  for (const thing of world.powerUps.toSorted((a, b) => Number(!!b.sent) - Number(!!a.sent)))
    pointed.push({ what: thing.what, thing });
}

function pointToExits(pointed: Pointable[], world: World): void {
  for (const g of world.gates) if (g.exit) pointed.push({ wayOut: g.player, thing: g });
}

/** How far the central body is on its way to being another, from 0 to 1. */
function howFarChanged({ since, started }: BodyChange, seconds: number): number {
  if (seconds > 0) return clamp01(since / seconds);
  return started ? 1 : 0;
}

/** What one renderer hands the next: see Renderer.handOver. */
export interface Gpu {
  gl: THREE.WebGLRenderer;
  environment: THREE.Texture | null;
}

export class Renderer {
  game: GameConfig;
  /** Arena width and height. */
  arena: Arena;
  canvas: HTMLCanvasElement;
  gl: THREE.WebGLRenderer;
  sprite: THREE.CanvasTexture;
  time = 0;
  fov: number;
  camCfg: CameraConfig;
  camera: THREE.PerspectiveCamera;
  bgCamera: THREE.PerspectiveCamera;
  /** Camera center and visible height, eased each frame. */
  view: View;
  /** The view of everyone in the fight, and what a player in a crowd sees of it: `view` is one of the two. */
  private everyone: View;
  private own = new OwnView();
  shake = 0;
  revealCloaked: ReadonlySet<number> = new Set();
  /** The players flying from this screen: an ability refused for want of energy shows on their ships. */
  ownSeats: ReadonlySet<number> = new Set();
  /** The one whose ship stays in view, if a single player flies from this screen. */
  followed: number | null = null;
  /** The players that people fly (see ViewHost). */
  people: ReadonlySet<number> = new Set();
  /** Whether two or more people fly in the fight (see ViewHost). */
  severalFly = false;
  /** The one of them who is gone, if any (see ViewHost). */
  wingman: number | null = null;
  /** The players whose ships are pointed out among the others, if any (see ViewHost). */
  pointedOut: ReadonlySet<number> | null = null;
  /** What the countdown adds to the fight's clock (see ViewHost). */
  waited = 0;
  /** The fight being drawn, and each player's colour in it. */
  private fight?: World;
  colors: readonly Color[] = [];
  get teamed(): boolean {
    return !!this.fight?.teamed;
  }
  readonly marks: boolean = true;
  get pixel(): number {
    return this.view.h / this.windowHeight;
  }
  /** Those of them being steered (see ViewHost). */
  steered: ReadonlySet<number> = new Set();
  /** Where the camera is for the middle copy of the arena, while the copies are drawn. */
  cameraAt = new THREE.Vector3();
  aspect = 1;
  bgScene = new THREE.Scene();
  scene = new THREE.Scene();
  root = new THREE.Group();
  composer: EffectComposer;
  /** Builds new shaders ahead of the frame that draws them. */
  shaders: ShaderGate;
  glowPass: GlowPass;
  /** Drawing with game.json render.quality.low (a phone or tablet, or by the player's settings). */
  lowPower: boolean;
  /** What sparks and wreckage bounce off: the central body. */
  ground: Ground;
  explosions: Explosions;
  bendRing: BendRing;
  /** Ability looks on and around ships (src/render/fx/auras.ts). */
  abilityFx: AbilityFx;
  pulses: Pulses;
  rockChunks: RockChunks;
  /** Flak bursts and burning exhaust. */
  clouds: Clouds;
  /** Ship models built ahead of the match that needs them. */
  shipYard = new ShipYard();
  /** Where everything in the world drawn last was before its last step. */
  betweenSteps?: BetweenSteps;
  /** Entity id -> the view that draws it (src/render/views). */
  views = new Map<number, EntityView<Thing>>();
  private markSides: Sides = new WeakMap();
  /** Entity id -> what a thing its view fits is like (builtFrom, src/render/views/index.ts). */
  viewsBuiltFrom = new Map<number, string>();
  /** The world's `loads` when its views were last checked against it (refitViews). */
  loadsSeen = 0;
  rockPieces = new Map<number, RockLook>();
  rocks?: Rock[];
  /** Short-lived meshes (beams, flashes). */
  effects: Effect[] = [];
  onContextRestored: () => void;
  private readonly gpuWatch: GpuWatch;
  geo: { bolt: THREE.SphereGeometry; beam: THREE.BoxGeometry; flash: THREE.SphereGeometry; ring: THREE.RingGeometry };
  matCache = new Map<string, THREE.MeshBasicMaterial | THREE.MeshStandardMaterial>();
  onResize: () => void;
  /** Fires when the screen's pixel density stops being what it was at the last `resize` (null: none yet). */
  densityChange: MediaQueryList | null = null;
  /** The most pixels drawn per CSS pixel each way, however dense the screen (quality.maxPixelRatio). */
  maxPixelRatio: number;
  /** How many times `resize` ran: each wipes the canvas. */
  sized = 0;
  /** The size of the window that it was last made to fit. */
  private fitted = { w: 0, h: 0 };
  theme!: Theme;
  themeKey?: string;
  /** The theme buildTheme() last checked. */
  builtTheme?: Theme;
  /** The backdrop and the central body of the current theme (none before the first drawn frame: see buildTheme). */
  sky?: SkyView;
  centralBody?: CentralBodyView;
  /** That one, and while it changes also the one it turns into or was before. */
  bodies: CentralBodyView[] = [];
  /** Whether prepare() has run. */
  prepared = false;
  // Particles: positions and colors, MAX_PARTICLES of each, and the pool that keeps the live ones in front.
  pPos!: Float32Array;
  pCol!: Float32Array;
  particles!: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;
  pool!: ParticlePool<Spark>;
  rng: Rng = makeRng(99);

  /** `gpu`: a GPU context and environment map handed over by an earlier renderer (see handOver). */
  constructor(canvas: HTMLCanvasElement, game: GameConfig, gpu?: Gpu) {
    this.game = game;
    this.arena = new Arena(game.arena.width, game.arena.height);
    this.canvas = canvas;

    // No antialiasing on the canvas itself: everything reaches it through the
    // composer's last pass, one flat picture with no edges to smooth (the
    // arena's edges are smoothed in the composer's buffer: quality.multisample).
    this.gl = gpu?.gl ?? openGpu({ canvas, antialias: false, preserveDrawingBuffer: false });
    keepShadersOf(this.gl);
    const quality = deviceQuality(game);
    this.maxPixelRatio = quality.maxPixelRatio;
    this.gl.autoClear = false;
    this.bgScene.background = new THREE.Color(EMPTY_SPACE);
    this.gl.toneMapping = THREE.ACESFilmicToneMapping;
    this.gl.toneMappingExposure = 0.9;
    this.sprite = glowSprite();

    const fov = game.render.cameraFov;
    this.fov = fov;
    this.camCfg = game.render.camera;
    this.camera = new THREE.PerspectiveCamera(fov, this.arena.width / this.arena.height, 10, 20000);
    this.bgCamera = new THREE.PerspectiveCamera(fov, this.arena.width / this.arena.height, 10, 20000);
    this.bgCamera.position.set(0, 0, 1000);
    this.view = this.everyone = { x: 0, y: 0, h: this.arena.height };
    this.scene.add(this.root);
    // drawScenes draws the scene several times a frame with nothing in it
    // moving in between, so it places everything itself, once.
    this.scene.matrixWorldAutoUpdate = false;

    // Lighting: a warm key "sun", a cool rim from the opposite side, soft fill,
    // and a studio environment map so metal hulls catch highlights.
    addLights(this.scene);
    // The environment map itself is built at the first drawn frame (see prepare).
    this.scene.environment = gpu?.environment ?? null;

    const { bloom } = game.render;
    this.lowPower = quality.lowPower;
    this.glowPass = new GlowPass(bloom.strength, bloom.radius, bloom.threshold);
    this.composer = this.newComposer(quality);

    // No theme yet: the first match (or the menu's demo) rolls its own, and the
    // first drawn frame builds it (buildTheme), falling back to the look seed 0
    // rolls if nothing set one.
    this.ground = new Ground(this.arena, game.centralBody);
    this.buildParticles();
    this.bendRing = new BendRing();
    this.root.add(this.bendRing.obj);
    this.abilityFx = new AbilityFx(this.root, this.spawnParticles.bind(this), this.arena);
    this.explosions = new Explosions(this.root, game, (...args) => this.spawnParticles(...args), this.ground);
    this.pulses = new Pulses(this.root);
    this.rockChunks = new RockChunks(this.root, this.ground);
    this.clouds = new Clouds(this.root);
    this.shaders = new ShaderGate(this.gl);

    this.geo = simpleShapes();
    this.onResize = () => this.resize();
    this.resize();
    window.addEventListener('resize', this.onResize);
    // A GPU that was reset has lost what was drawn into textures, the environment
    // map, and three.js has forgotten its shaders: the next frame makes them again.
    this.onContextRestored = () => {
      this.scene.environment = null;
      this.prepared = false;
      forgetKept();
    };
    canvas.addEventListener('webglcontextrestored', this.onContextRestored);
    this.gpuWatch = new GpuWatch(canvas, this.gl.getContext().isContextLost());
  }

  /**
   * Free this renderer's scenes but keep its GPU context and environment map
   * for the next one (online play swaps in a renderer for the host's config).
   * Building the environment map compiles big shaders, which takes over a
   * second on machines without a GPU, such as CI.
   */
  handOver(): Gpu {
    window.removeEventListener('resize', this.onResize);
    this.densityChange?.removeEventListener('change', this.onResize);
    this.canvas.removeEventListener('webglcontextrestored', this.onContextRestored);
    this.gpuWatch.stop();
    this.shipYard.stop();
    this.reset();
    this.explosions.dispose();
    this.rockChunks.dispose();
    this.sky?.dispose();
    for (const v of this.bodies) v.dispose();
    // What is left is this renderer's own: the particle batch with its picture, and the simple shapes.
    freeTree(this.scene, { pictures: true });
    for (const shape of Object.values(this.geo)) shape.dispose();
    this.composer.dispose();
    this.glowPass.dispose();
    return { gl: this.gl, environment: this.scene.environment };
  }

  // ---------------------------------------------------------------- setup

  /** What draws a frame: the scenes, their glow if this device shows it, and both onto the screen. */
  private newComposer(quality: QualityConfig): EffectComposer {
    const composer = new EffectComposer(this.gl, frameBuffer(quality.multisample)),
      glows = quality.bloom && this.game.render.bloom.strength > 0;
    composer.addPass(new ScenesPass((buffer) => this.drawScenes(buffer)));
    if (glows) composer.addPass(this.glowPass);
    composer.addPass(new FinishPass(glows ? this.glowPass.glow : undefined));
    return composer;
  }

  resize(): void {
    this.sized++;
    const w = window.innerWidth,
      h = window.innerHeight;
    this.fitted = { w, h };
    this.followDensity();
    this.gl.setSize(w, h);
    this.sizeView(w, h);
  }

  /** Size it again if the window's size changed without a word: Safari on a phone with a notch says too small a width while the page loads. Whether it had. */
  followWindow(): boolean {
    const { innerWidth: w, innerHeight: h } = window;
    if ((w === this.fitted.w && h === this.fitted.h) || zoomed()) return false; // (Safari counts only what is in view of a page that is zoomed in)
    this.resize();
    return true;
  }

  /** Draw pictures of this many CSS pixels. */
  protected sizeView(w: number, h: number): void {
    // At 1.25 or 1.5 pixels to a CSS pixel, three.js rounds the canvas down but may round what it draws on it up, which blurs the picture.
    const { width, height } = this.gl.domElement,
      ratio = this.gl.getPixelRatio();
    this.gl.setViewport(0, 0, width / ratio, height / ratio);
    this.composer.setPixelRatio(ratio);
    this.composer.setSize(w, h);
    this.aspect = w / h;
    this.camera.aspect = this.bgCamera.aspect = this.aspect;
    this.camera.updateProjectionMatrix();
    this.bgCamera.updateProjectionMatrix();
  }

  /** The height of what it is shown in, in CSS pixels, which the size of the stars goes by. */
  get windowHeight(): number {
    return window.innerHeight;
  }

  /** Draw as finely as the screen shows (up to the quality's limit): it changes with the browser's zoom, or when the window moves to another screen. */
  followDensity(): void {
    const density = window.devicePixelRatio,
      ratio = Math.min(
        density,
        this.maxPixelRatio,
        savingBattery() ? this.game.render.batterySaver.maxPixelRatio : Infinity,
      );
    if (ratio !== this.gl.getPixelRatio()) this.gl.setPixelRatio(ratio);
    this.sky?.setWindow(ratio, this.windowHeight);
    // A new screen can come without a resize. The query matches only this density, so each change needs a new one.
    this.densityChange?.removeEventListener('change', this.onResize);
    this.densityChange = window.matchMedia(`(resolution: ${density}dppx)`);
    this.densityChange.addEventListener('change', this.onResize);
  }

  /** Texture jobs still being made in the workers: each changes the picture when it arrives. */
  get texturesPending(): number {
    return jobsInFlight();
  }

  /** The picture changes by itself, even while the arena stands still: something is still being made, or fades in. */
  get arriving(): boolean {
    return !this.prepared || this.texturesPending > 0 || this.shaders.waiting || !!this.sky?.fadeIns.length;
  }

  /**
   * Where each live ship, with its player ring and gauges, and then each one's mark, is on the screen as last drawn (the pause screen's dimming
   * leaves these clear). A cloaked ship has none unless it is among the `revealed` (by default those drawn in full, `revealCloaked`): a clear circle would
   * show where it hides.
   */
  shipSpots(world: World, revealed = this.revealCloaked): Spot[] {
    const ships = world.ships.flatMap((s) => {
      const view = this.shipView(s.id);
      const seen = s.cloak <= 0 || revealed.has(s.id);
      return s.alive && seen && view ? [view] : [];
    });
    // Their marks come after them all: the first spots are the ships themselves.
    const spots = [
      ...ships.map((view) => ({ x: view.obj.position.x, y: view.obj.position.y, r: view.reach })),
      ...ships
        .filter((view) => view.mark.mesh.visible)
        .map((view) => ({
          x: view.obj.position.x,
          y: view.obj.position.y - view.mark.down,
          r: MARK_REACH * this.pixel,
        })),
    ];
    return screenSpots(this.arena, this.view, window.innerWidth, window.innerHeight, spots);
  }

  /** Where the ship is on the screen as last drawn. Null before it has been, and when it is out of view. */
  spotOf(ship: Ship): Spot | null {
    const view = this.shipView(ship.id);
    return (
      (view &&
        screenSpots(this.arena, this.view, window.innerWidth, window.innerHeight, [
          { x: view.obj.position.x, y: view.obj.position.y, r: view.reach },
        ])[0]) ??
      null
    );
  }

  /** What is out of view and pointed to from the edge of the screen, and which way it is: a power-up, one that was sent before others, the transport that is furthest on its way (unless another is in view), and each ship (`player`), unless it is cloaked, or lost. */
  outOfView(world: World): (Pointed & { way: Point })[] {
    const pointed: Pointable[] = [];
    pointToPowerUps(pointed, world);
    this.pointToShips(pointed, world);
    this.pointToTransport(pointed, world);
    if (world.endTimer === null) this.pointToWrecks(pointed, world);
    for (const w of world.wards) pointed.push({ ward: w.spec.color, thing: w });
    if (world.endTimer === null) pointToExits(pointed, world);
    return pointed
      .flatMap(({ thing, ...of }) => {
        const way = this.wayTo(thing);
        return way ? [{ ...of, way }] : [];
      })
      .filter(({ what }, i, all) => !what || i === all.findIndex((p) => p.what)); // (there is one arrow for them)
  }

  /** Which way something is from the middle of the screen, or null if it is in view. */
  private wayTo(thing: Point & { r: number }): Point | null {
    return wayOut(this.arena, this.view, window.innerWidth, window.innerHeight, thing);
  }

  private pointToShips(pointed: Pointable[], world: World): void {
    for (const s of world.ships)
      if (s.alive && (s.cloak <= 0 || this.revealCloaked.has(s.id))) pointed.push({ player: s.player, thing: s });
  }

  /** The transport that is furthest on its way, unless any is in view. */
  private pointToTransport(pointed: Pointable[], world: World): void {
    const [lead] = world.transports.toSorted((a, b) => b.travelled - a.travelled);
    if (lead && world.transports.every((t) => this.wayTo(t))) pointed.push({ transport: lead.spec.color, thing: lead });
  }

  /** Every wreck. Whoever tows it from this screen is shown the way to go instead, unless their side leaves without it. */
  private pointToWrecks(pointed: Pointable[], world: World): void {
    for (const h of world.wrecks) {
      const tower = towerOf(world, h);
      if (!tower || !this.ownSeats.has(tower.player)) pointed.push({ wreck: h.spec.color, thing: h });
      else if (world.leaving !== tower.side) pointToGoals(pointed, world, tower.side);
    }
  }

  /** The rocks that will hit a ship to protect: how many seconds each still takes, and where to write that (src/render/rock-marks.ts), clear of what is `taken`. */
  rockMarks(world: World, taken: () => readonly Box[]): (MarkSpot & { seconds: number })[] {
    const [ward] = world.wards,
      view = ward && this.views.get(ward.id);
    if (!(view instanceof WardView) || !view.rocks.length) return [];
    return markSpots(
      this.arena,
      this.view,
      view.marked(world),
      window.innerWidth,
      window.innerHeight,
      taken(),
      this.markSides,
    );
  }

  /** Largest visible height that never shows more than one copy of the arena. */
  maxViewHeight(): number {
    return maxViewHeight(this.arena, this.aspect);
  }

  /** Frame the ships in play (framed, taking the short way across the wrap), easing toward the target. */
  updateCamera(world: World | null | undefined, dt: number, snap = false): void {
    if (!world) return follow((this.view = this.everyone), this.arena, [], this.camCfg, this.aspect, dt, snap);
    followWorld(this.everyone, world, this.camCfg, this.aspect, dt, snap);
    this.view = this.own;
    this.own.update(
      this.everyone,
      this.arena,
      this.followed !== null ? heldBy(world, this.followed) : undefined,
      this.camCfg,
      this.aspect,
      dt,
      snap,
      isCrowd(world),
    );
  }

  /**
   * Dress the arena for a match: sky, central body and asteroid color come from the
   * match's theme (src/sim/world/theme.ts), rolled from its seed. The sky and central body are
   * built at the next drawn frame (buildTheme), and only when the look changes,
   * since the textures take a moment to make: a world that is never drawn (a
   * demo replaced at once, online play with drawing off) costs nothing.
   */
  setTheme(theme: Theme): void {
    this.theme = theme;
  }

  /** Build the sky and central body for the current theme, at a drawn frame, if they don't match it yet. */
  buildTheme(): void {
    this.theme ??= rollTheme(this.game, 0);
    const theme = this.theme;
    if (theme === this.builtTheme) return; // the usual case: checked every frame
    this.builtTheme = theme;
    // The central body first: its picture is the one that matters, and a machine with few cores makes them in turn.
    this.centralBody = this.bodyView(theme.centralBody);
    this.ground.r = theme.centralBody.radius;
    this.hangSky(theme.background);
  }

  /** Show this sky in place of the one there was, unless it is the same. */
  private hangSky(background: Theme['background']): void {
    const key = JSON.stringify(background);
    if (key === this.themeKey) return;
    this.themeKey = key;
    if (this.sky) {
      this.bgScene.remove(this.sky.obj);
      this.sky.dispose();
    }
    this.sky = new SkyView(this.game, background, this.gl.getPixelRatio(), this.windowHeight);
    this.bgScene.add(this.sky.obj);
  }

  /** The view of this central body: the one there is, or a new one. */
  private bodyView(body: Theme['centralBody']): CentralBodyView {
    const known = this.bodies.find((v) => v.body === body) ?? this.bodies.find((v) => sameJson(v.body, body));
    if (known) {
      known.body = body;
      return known;
    } // (another world's may be the same: it isn't made again)
    const made = new CentralBodyView(this.game, body, this.lowPower);
    this.bodies.push(made);
    this.root.add(made.obj);
    return made;
  }

  /** Show the central body as it is right now, also halfway to another one. That one is made as soon as it is known, so that its pictures and shaders are there in time. */
  private showBody(world: World | null): void {
    const c = world?.bodyChange,
      at = this.theme.centralBody,
      r = world?.centralBody.r ?? at.radius;
    const old = c && this.bodyView(c.from),
      next = this.bodyView(c ? c.to : at),
      k = c ? howFarChanged(c, this.game.centralBody.change.seconds) : 1;
    this.centralBody = old && !c.started ? old : next;
    this.keepBodies(old, next);
    old?.show(r, 'from', k);
    next.show(r, c ? 'to' : 'only', k);
    this.ground.r = r;
    this.bendRing.update(world);
  }

  /** Free all the central bodies but these two. */
  private keepBodies(old: CentralBodyView | null | undefined, next: CentralBodyView): void {
    for (const v of this.bodies.filter((v) => v !== old && v !== next)) {
      this.root.remove(v.obj);
      v.dispose();
    }
    this.bodies = this.bodies.filter((v) => v === old || v === next);
  }

  buildParticles(): void {
    const g = new THREE.BufferGeometry();
    this.pPos = new Float32Array(MAX_PARTICLES * 3);
    this.pCol = new Float32Array(MAX_PARTICLES * 3);
    // (Dynamic: rewritten every frame.)
    g.setAttribute('position', new THREE.BufferAttribute(this.pPos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.pCol, 3).setUsage(THREE.DynamicDrawUsage));
    this.particles = new THREE.Points(
      g,
      new THREE.PointsMaterial({
        size: 9,
        map: this.sprite,
        vertexColors: true,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        sizeAttenuation: true,
      }),
    );
    this.particles.visible = false;
    this.root.add(this.particles);
    this.pool = new ParticlePool(MAX_PARTICLES, () => ({
      life: 0,
      max: 1,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      r: 0,
      g: 0,
      b: 0,
    }));
  }

  // ---------------------------------------------------------------- effects

  spawnParticles(
    x: number,
    y: number,
    count: number,
    color: Color,
    speed: number,
    life: number,
    baseVx = 0,
    baseVy = 0,
  ): void {
    const c = new THREE.Color(color);
    for (let i = 0; i < Math.min(count, MAX_PARTICLES); i++) {
      const d = this.pool.add();
      const a = this.rng() * FULL_TURN;
      const s = speed * (0.2 + this.rng() * 0.8);
      d.vx = baseVx + Math.cos(a) * s;
      d.vy = baseVy + Math.sin(a) * s;
      d.max = d.life = life * (0.5 + this.rng() * 0.5);
      const v = 0.7 + this.rng() * 0.3;
      d.r = c.r * v * 1.8;
      d.g = c.g * v * 1.8;
      d.b = c.b * v * 1.8;
      d.x = x;
      d.y = y;
    }
  }

  /** A burst of light at (x, y): a soft glow, drawn over whatever is there, that grows to 1.3 times `radius` as it fades. */
  flash(x: number, y: number, radius: number, color: Color, duration: number): void {
    const glow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.sprite,
        color: hot(color, 2),
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: false,
      }),
    );
    glow.position.set(x, y, 8);
    glow.scale.setScalar(2 * radius * 0.3);
    this.root.add(glow);
    this.effects.push({
      obj: glow,
      t: 0,
      duration,
      update: (k) => {
        glow.scale.setScalar(2 * radius * (0.3 + k));
        glow.material.opacity = 0.9 * (1 - k);
      },
    });
  }

  /** Shake the camera this hard, unless it is already shaking harder. It dies away by itself. Not at all for players who have that off. */
  shakeAtLeast(amount: number): void {
    if (settings().cameraShake) this.shake = Math.max(this.shake, amount);
  }

  /** Something blew up: a ship, a bomb, a mine or a rock. */
  explode(e: EventOf<'explosion'>, world: World): void {
    if (!e.debris) {
      // A ship breaks apart inside a fireball (see explosions.ts).
      const ship = world?.ships.find((x) => x.id === e.id);
      const view = e.id === undefined ? undefined : this.shipView(e.id);
      this.explosions.ship(e.x, e.y, e.size, e.color, view?.model?.body, ship?.vx ?? 0, ship?.vy ?? 0);
      this.spawnParticles(e.x, e.y, 160, '#ffb060', 260, 1.4);
      this.spawnParticles(e.x, e.y, 60, e.color, 200, 1.0);
      this.flash(e.x, e.y, e.size * 0.25, '#fff0d0', 0.18);
      this.shakeAtLeast(14);
    } else if (e.what === 'blast') {
      // Bombs: a fireball and a shockwave as wide as the blast.
      this.explosions.small(e.x, e.y, Math.min(e.size, 90));
      this.explosions.wave(e.x, e.y, e.size, e.color, 0.5);
      this.spawnParticles(e.x, e.y, 30 + e.size * 0.3, e.color, e.size * 1.5, 0.6);
      this.flash(e.x, e.y, e.size * 0.5, e.color, 0.25);
      this.shakeAtLeast(Math.min(12, e.size / 20));
    } else if (e.what === 'mine') {
      this.explosions.small(e.x, e.y, e.size);
      this.spawnParticles(e.x, e.y, 40, '#bba98f', 90, 0.9);
      this.shakeAtLeast(4);
    } else if (e.what === 'projectile') {
      // A missile or mine that a solar flare or an ion jet burnt up.
      this.explosions.small(e.x, e.y, e.size);
      this.spawnParticles(e.x, e.y, 24, e.color, 110, 0.5);
    } else if (e.what === 'asteroid') {
      this.breakRock(e);
    } else {
      // Something small, such as a drone.
      this.spawnParticles(e.x, e.y, 50, '#bba98f', 90, 0.9);
      this.flash(e.x, e.y, e.size, '#c8b8a0', 0.3);
      this.shakeAtLeast(3);
    }
  }

  /** A rock breaks up: chunks of it tumble away through its dust, and its pieces look like it. */
  private breakRock(e: EventOf<'explosion'>): void {
    const look = e.id === undefined ? undefined : this.lookOfRock(e.id),
      color = look?.color ?? new THREE.Color(e.color),
      { vx = 0, vy = 0 } = e;
    if (look) for (const id of e.pieces ?? []) this.rockPieces.set(id, { kind: look.kind, color });
    this.rockChunks.burst(e.x, e.y, e.size, color, vx, vy);
    this.explosions.dust(e.x, e.y, e.size, color, vx, vy);
    this.spawnParticles(e.x, e.y, 24, '#ffb070', 120, 0.5, vx, vy);
    this.explosions.fireball(e.x, e.y, e.size * 0.16, 4, vx, vy, 0);
    this.shakeAtLeast(3);
  }

  /** (One that broke before it was ever drawn has no view, but may be a piece itself.) */
  private lookOfRock(id: number): RockLook | undefined {
    return (this.views.get(id) as AsteroidView | undefined) ?? this.rockPieces.get(id);
  }

  /** The view of ship `id`, once it has one. */
  shipView(id: number): ShipView | undefined {
    return this.views.get(id) as ShipView | undefined;
  }

  /** Where to show the end of a drone or limpet: where it was last drawn on a ship's hull, if it was on one. */
  private seatedAt({ id, x, y }: { id?: number; x: number; y: number }, world: World): Point {
    for (const s of world.ships) {
      const at = id === undefined ? undefined : this.shipView(s.id)?.seats.placeOf(id);
      if (at) return this.root.worldToLocal(at);
    }
    return { x, y };
  }

  /** Turn what happened in the simulation this frame into sparks, flashes, shockwaves and camera shake. */
  handleEvents(events: SimEvent[], world: World): void {
    this.abilityFx.handleEvents(events, world);
    for (const e of events) {
      switch (e.type) {
        case 'explosion':
          this.explode(e.what === 'drone' ? { ...e, ...this.seatedAt(e, world) } : e, world);
          break;
        case 'hit': {
          const { x, y } = this.struckAt(e);
          this.spawnParticles(x, y, 10 + e.amount * 6, '#ffcf8a', 120, 0.45);
          this.shakeAtLeast(Math.min(6, e.amount * 1.5));
          this.shipView(e.id)?.hit(e.amount, e.by?.look === 'beam');
          break;
        }
        case 'refused':
          if (world.ships.some((s) => s.id === e.id && this.ownSeats.has(s.player))) this.shipView(e.id)?.refuse();
          break;
        case 'deflect': {
          const { x, y } = this.struckAt(e);
          this.spawnParticles(x, y, 14, deflectColor(world, e.id), 140, 0.4);
          break;
        }
        case 'impact': {
          const { x, y } = this.struckAt(e);
          this.spawnParticles(x, y, 8, e.color, 80, 0.35);
          break;
        }
        case 'fizzle': {
          const { x, y } = this.seatedAt(e, world);
          this.spawnParticles(x, y, 3, e.color, 30, 0.25);
          break;
        }
        case 'blink':
          if (this.abilityFx.blink(e, world)) break;
          this.spawnParticles(e.fromX, e.fromY, 40, e.color, 120, 0.6);
          this.spawnParticles(e.x, e.y, 40, e.color, 160, 0.6);
          this.flash(e.x, e.y, 40, e.color, 0.25);
          break;
        case 'pulse':
          this.pulses.spawn(e.x, e.y, e.radius, e.color, e.look);
          this.spawnParticles(e.x, e.y, 40, e.color, e.radius * 2, 0.4);
          break;
        case 'heal':
          this.spawnParticles(e.x, e.y, 12, '#7dff8a', 60, 0.6);
          break;
        case 'phase': // a shot passing through a holo-field
          this.spawnParticles(e.x, e.y, 10, e.color, 70, 0.35);
          break;
        case 'drain':
          this.spawnParticles(e.x, e.y, 6, e.color, 50, 0.5);
          break;
        case 'tether':
          this.spawnParticles(e.x, e.y, 16, '#ffd27a', 110, 0.4);
          break;
        case 'snap':
          this.spawnParticles(e.x, e.y, 6, '#bbbbbb', 60, 0.3);
          break;
        case 'ram':
          this.spawnParticles(e.x, e.y, 70, '#ffd090', 220, 0.7);
          this.flash(e.x, e.y, 60, '#ffd090', 0.3);
          this.shakeAtLeast(10);
          break;
        case 'well':
          this.explosions.wave(e.x, e.y, e.radius * 0.5, e.color, 0.5);
          break;
        case 'collapse':
          // The well snaps shut: a flash and a ring of light thrown back out.
          this.flash(e.x, e.y, 50, e.color, 0.35);
          this.explosions.wave(e.x, e.y, 120, e.color, 0.35);
          this.spawnParticles(e.x, e.y, 40, e.color, 160, 0.5);
          break;
        case 'status':
          this.spawnParticles(e.x, e.y, 24, STATUS_COLORS[e.kind] ?? e.color, 110, 0.5);
          break;
        case 'improbable':
          this.flash(e.x, e.y, 90, '#ff9ae0', 0.35);
          this.spawnParticles(e.x, e.y, 60, improbableColor(e), 200, 0.8);
          break;
        case 'zone':
          this.explosions.wave(e.x, e.y, e.radius, e.color, 0.4);
          break;
        case 'flak':
          // A shell bursts: a flash, then shrapnel flying out through its cloud.
          this.flash(e.x, e.y, e.radius * 0.3, '#ffb060', 0.1);
          this.explosions.sparkBurst(e.x, e.y, 14, e.radius * 3, 0, 0);
          this.shakeAtLeast(1.5);
          break;
        case 'subvert':
          this.spawnParticles(e.x, e.y, 14, e.color, 90, 0.4);
          this.flash(e.x, e.y, 18, e.color, 0.2);
          break;
        case 'transform': {
          const s = world.ships.find((sh) => sh.id === e.id);
          this.spawnParticles(e.x, e.y, 26, e.color, 120, 0.35, s?.vx ?? 0, s?.vy ?? 0);
          break;
        }
        case 'catch':
        case 'launch':
          this.spawnParticles(e.x, e.y, 8, e.color, 70, 0.3);
          break;
        case 'board':
          this.spawnParticles(e.x, e.y, 20, '#ffb060', 100, 0.5);
          break;
        case 'powerUp':
          if (e.phase === 'gone') this.spawnParticles(e.x, e.y, 10, e.color, 40, 0.5);
          if (e.phase !== 'taken') break;
          this.flash(e.x, e.y, 50, e.color, 0.3);
          this.explosions.wave(e.x, e.y, 110, e.color, 0.4);
          this.spawnParticles(e.x, e.y, 40, e.color, 130, 0.6);
          break;
        case 'dock':
          this.spawnParticles(e.x, e.y, 10, e.color, 50, 0.5);
          this.spawnParticles(e.x, e.y, 6 + e.crew * 3, '#7dff8a', 60, 0.6);
          break;
        case 'cloak':
        case 'decloak':
          this.spawnParticles(e.x, e.y, 30, e.type === 'cloak' ? e.color : '#88ffcc', 90, 0.5);
          break;
        case 'buff': {
          const s = world.ships.find((sh) => sh.id === e.id);
          if (s) this.spawnParticles(s.x, s.y, 20, e.color, 100, 0.4);
          break;
        }
        case 'beam':
          this.showBeam(e, world);
          break;
      }
    }
  }

  /** A beam was fired: it fades on the spot of the hull that it left, with sparks where it hit. */
  private showBeam(e: EventOf<'beam'>, world: World): void {
    const length = this.beamLength(e),
      fx = instantBeam(this.fxHost, { ...e, length }),
      follow = e.arc ? null : this.beamAnchor(e, world);
    this.effects.push({
      ...fx,
      t: 0,
      update: (k) => {
        fx.update(k);
        follow?.(fx.obj);
      },
    });
    this.spawnParticles(e.x + Math.cos(e.angle) * length, e.y + Math.sin(e.angle) * length, 6, e.color, 80, 0.3);
  }

  /** Views are about to be made for this world. */
  private meet(world: World): void {
    if (world === this.fight) return;
    this.fight = world;
    this.colors = fightColors(world);
  }

  /** The view that draws an entity, made now if this is the first time it is asked for. */
  viewOf(e: Thing): EntityView<Thing> {
    let view = this.views.get(e.id);
    if (!view) {
      view = makeView(this, e);
      this.views.set(e.id, view);
      this.viewsBuiltFrom.set(e.id, builtFrom(e));
    }
    return view;
  }
  modelOf(ship: Ship): ShipModel {
    return (this.viewOf(ship) as ShipView).model;
  }
  seatsOn(ship: Ship): HullSeats {
    return (this.viewOf(ship) as ShipView).seats;
  }

  /** What the beam effects (src/render/fx/beams.ts) draw with. */
  get fxHost(): FxHost {
    return (this._fxHost ??= {
      root: this.root,
      sprite: this.sprite,
      rng: () => this.rng(),
      particles: (...a) => this.spawnParticles(...a),
      arena: this.arena,
      toHull: (...a) => this.toHull(...a),
    });
  }
  _fxHost?: FxHost;

  /** Where the sparks of something struck fly from. A beam strikes at the edge of a thing's circle: they fly from the hull, where the beam is drawn to end. */
  private struckAt({ x, y, by }: Point & { by?: HitBy }): Point {
    const beam = by?.beam;
    if (!beam) return { x, y };
    const on = this.beamLength(beam) - beam.length;
    return { x: x + Math.cos(beam.angle) * on, y: y + Math.sin(beam.angle) * on };
  }

  /** How long to draw a beam that was fired. */
  beamLength({ on, x, y, angle, length }: BeamLine): number {
    return this.toHull(on?.id, x, y, angle, length, on);
  }

  /**
   * How long to draw a beam from (x, y) that ends after `length` at the edge of the circle that thing `on` counts as, so
   * that it reaches its hull instead. `at`: where that was then, if not where it is now (it may have jumped, or be gone).
   * Shots and small drones all but fill their circles, and a shield's bubble stops a beam at the edge, so those stay as they are.
   */
  toHull(on: number | null | undefined, x: number, y: number, angle: number, length: number, at?: Point): number {
    const view = on == null ? undefined : this.views.get(on),
      world = this.fight;
    if (!view?.hull || !world) return length;
    if (world.ships.some((s) => s.id === on && s.shield > 0)) return length;
    const is = (e: { id: number }) => e.id === on;
    const place = at ?? world.ships.find(is) ?? world.asteroids.find(is) ?? world.drones.find(is);
    if (!place) return length;
    return (
      hullAlong(view.obj, view.hull, this.arena.dx(place, { x, y }), this.arena.dy(place, { x, y }), angle) ?? length
    );
  }

  /**
   * A beam's fading afterglow outlives the step that fired it, and the ship
   * keeps moving (often sideways to the beam). This keeps the beam's root on
   * the same spot of the hull: it moves and turns with the ship, while the
   * beam keeps pointing where it was fired, so it still shows what it hit.
   */
  beamAnchor(e: { x: number; y: number; owner: number }, world: World): ((m: THREE.Object3D) => void) | null {
    const s = world.ships.find((sh) => sh.id === e.owner);
    if (!s) return null;
    const ox = this.arena.dx(s, e),
      oy = this.arena.dy(s, e);
    const a0 = s.angle;
    return (m) => {
      if (!s.alive) return;
      const da = s.angle - a0,
        c = Math.cos(da),
        sn = Math.sin(da);
      m.position.x = s.x + ox * c - oy * sn;
      m.position.y = s.y + ox * sn + oy * c;
    };
  }

  // ---------------------------------------------------------------- sync

  material(color: Color, kind: 'glow' | 'solid'): THREE.MeshBasicMaterial | THREE.MeshStandardMaterial {
    const key = `${kind}:${color}`;
    if (!this.matCache.has(key)) {
      this.matCache.set(
        key,
        markShared(
          kind === 'glow'
            ? new THREE.MeshBasicMaterial({
                color: hot(color),
                transparent: true,
                blending: THREE.AdditiveBlending,
                depthWrite: false,
              })
            : new THREE.MeshStandardMaterial({
                color,
                emissive: color,
                emissiveIntensity: 0.4,
                flatShading: true,
                roughness: 0.4,
                metalness: 0.6,
              }),
        ),
      );
    }
    return this.matCache.get(key)!;
  }

  /**
   * Bring the scene in line with the world: a view for everything in it (made
   * when the thing first appears), each moved to where its thing is and posed
   * for this frame, and the views of things that are gone taken away.
   */
  sync(world: World, frameDt: number): void {
    this.meet(world);
    if (world.loads !== this.loadsSeen) {
      this.loadsSeen = world.loads;
      this.refitViews(world);
    }
    const live = new Set<number>();
    this.clouds.begin();
    for (const e of thingsIn(world)) {
      live.add(e.id);
      const view = this.viewOf(e);
      view.obj.position.set(e.x, e.y, 0);
      view.update(e, world, frameDt);
    }
    this.clouds.end();
    this.rockPieces.clear();
    for (const [id, view] of this.views) {
      if (!live.has(id)) this.dropView(id, view);
    }
  }

  /**
   * The world was replaced by a saved one (online, the host's), in which an id can belong to something else: a shot
   * where there was a rock. Drop the views that no longer fit, to be made afresh; the others carry on undisturbed.
   */
  refitViews(world: World): void {
    for (const e of thingsIn(world)) {
      const view = this.views.get(e.id);
      if (view && this.viewsBuiltFrom.get(e.id) !== builtFrom(e)) this.dropView(e.id, view);
    }
  }

  dropView(id: number, view: EntityView<Thing>): void {
    this.root.remove(view.obj);
    view.dispose();
    this.views.delete(id);
    this.viewsBuiltFrom.delete(id);
  }

  updateParticles(dt: number): void {
    this.pool.step(dt, (d, i) => {
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      this.ground.keepOut(d, d);
      this.drawParticle(i, d);
    });
    this.pool.show(this.particles, 1, PARTICLE_REACH);
  }

  /** Particle `i` of the batch, which dims as its life runs out. */
  private drawParticle(i: number, d: Spark): void {
    const { pPos: pos, pCol: col } = this,
      k = d.life / d.max,
      o = i * 3;
    pos[o] = d.x;
    pos[o + 1] = d.y;
    pos[o + 2] = 5;
    col[o] = d.r * k;
    col[o + 1] = d.g * k;
    col[o + 2] = d.b * k;
  }

  dropEffect(fx: Effect): void {
    this.root.remove(fx.obj);
    if (fx.dispose) fx.dispose();
    else freeMaterial((fx.obj as THREE.Sprite).material);
  }

  updateEffects(dt: number): void {
    this.explosions.update(dt);
    this.abilityFx.update(dt);
    this.pulses.update(dt);
    this.rockChunks.update(dt);
    this.playEffects(dt);
  }

  /** Beams and flashes, each until its time is up. */
  private playEffects(dt: number): void {
    this.effects = this.effects.filter((fx) => {
      fx.t += dt;
      const k = rampUp(fx.t, fx.duration);
      fx.update(k);
      if (k >= 1) {
        this.dropEffect(fx);
        return false;
      }
      return true;
    });
  }

  /** Remove everything that belongs to a match (call before starting a new one). */
  reset(): void {
    for (const [id, view] of this.views) this.dropView(id, view);
    this.abilityFx.clear();
    this.clouds.clear();
    this.clearEffects();
  }

  private clearEffects(): void {
    for (const fx of this.effects) this.dropEffect(fx);
    this.effects = [];
    this.explosions.clear();
    this.pulses.clear();
    this.rockChunks.clear();
    this.rockPieces.clear();
    this.pool.clear();
    this.shake = 0;
  }

  /** The pieces of broken rocks and what each looks like, as `rockPieces` of a renderer that takes over in the middle of a fight. */
  brokenRocks(): Map<number, RockLook> {
    const looks = new Map(this.rockPieces);
    for (const [id, view] of this.views) {
      if (!(view instanceof AsteroidView)) continue;
      const own = rockLook(id, this.theme);
      if (view.kind !== own.kind || !view.color.equals(own.color))
        looks.set(id, { kind: view.kind, color: view.color });
    }
    return looks;
  }

  /**
   * The same fight goes on from another moment: forget all that was still playing out. The ships keep their models,
   * which are slow to build (80 ms for two), and start afresh. `runOn` then shows what led up to the new moment.
   * `rockOrigins`: the rock each piece of a broken one goes back to, which it looks like (Replay).
   */
  cut(world: World, rockOrigins: ReadonlyMap<number, number>): void {
    for (const [id, view] of this.views)
      if (view.cut) view.cut();
      else this.dropView(id, view);
    this.abilityFx.cut();
    this.clearEffects();
    for (const { id } of world.asteroids) {
      const origin = rockOrigins.get(id);
      if (origin !== undefined) this.rockPieces.set(id, rockLook(origin, this.theme));
    }
  }

  /** Bring the scene `dt` seconds on, up to where the world is now, without drawing it. */
  runOn(world: World, dt: number): void {
    this.meet(world);
    this.handleEvents(world.drainEvents(), world);
    this.sync(world, dt);
    this.updateParticles(dt);
    this.updateEffects(dt);
    this.shake = 0;
  }

  // ---------------------------------------------------------------- draw

  /**
   * Make what every drawn frame needs, the first time one is drawn: the
   * environment map (its shaders take over a second to compile on machines
   * without a GPU, such as CI) and the ship surface textures (started in the
   * workers). Waiting for a drawn frame lets the menu show first, and costs
   * nothing when nothing is drawn (the UI tests mostly check state).
   */
  prepare(): void {
    if (this.prepared) return;
    this.prepared = true;
    this.scene.environment ??= new THREE.PMREMGenerator(this.gl).fromScene(new RoomEnvironment(), 0.04).texture;
    prepareSurfaces();
  }

  /**
   * Draw a frame. `frameDt` is how far the picture moves on: 0 while the game stands still. `realDt` is the time since
   * the last frame, for what goes on regardless: the sky's pictures fading in as they arrive. `share` is how far to
   * draw the world from the step before its last (0) to its last (1): see src/render/between-steps.ts. `drift`: ships, by id, to be
   * drawn this far from their places.
   */
  render(
    world: World | null | undefined,
    frameDt: number,
    realDt = frameDt,
    share = 1,
    drift?: ReadonlyMap<number, Drift>,
  ): void {
    preparePuffs(this.gl); // first: they are quick, and an explosion has no fire without them
    this.prepare();
    if (world) this.setTheme(world.theme);
    this.buildTheme();
    this.rocks ??= prepareRocks(this.gl); // (after the sky and central body, which show first)
    if (world) {
      this.meet(world);
      this.handleEvents(world.drainEvents(), world);
      if (this.betweenSteps?.world !== world) this.betweenSteps = new BetweenSteps(world);
      this.betweenSteps.withWorldAt(share, () => this.moveOn(world, frameDt, realDt), drift);
    } else this.moveOn(null, frameDt, realDt);
    this.aimCameras(frameDt);
    this.composer.render(frameDt);
  }

  /** Point the cameras at what the view shows: the arena's, shaking, and the sky's, which drifts slowly after it for a hint of parallax. */
  private aimCameras(frameDt: number): void {
    const { camera, bgCamera, view, arena } = this;
    this.shake *= Math.pow(0.02, frameDt);
    const sx = (this.rng() - 0.5) * this.shake,
      sy = (this.rng() - 0.5) * this.shake;
    const height = view.h / 2 / Math.tan(fromDegrees(this.fov) / 2);
    camera.position.set(view.x + sx, view.y + sy, height);
    camera.lookAt(view.x + sx, view.y + sy, 0);
    const bx = skyDrift(view.x, arena.width),
      by = skyDrift(view.y, arena.height);
    bgCamera.position.set(bx, by, 1000);
    bgCamera.lookAt(bx, by, 0);
    this.sky?.fit(bgCamera);
  }

  /** Bring everything drawn to where it is in this frame, and the camera after it. */
  moveOn(world: World | null, frameDt: number, realDt: number): void {
    if (world) this.sync(world, frameDt);
    this.updateParticles(frameDt);
    this.updateEffects(frameDt);
    this.showBody(world);
    for (const v of this.bodies) v.update(this.time, frameDt);
    this.time += frameDt;
    this.sky?.update(this.time, realDt);
    this.updateCamera(world, frameDt);
  }

  /** The sky, then each copy of the arena (for wraparound) that reaches into view. Called by the composer's first pass. */
  drawScenes(buffer: THREE.WebGLRenderTarget): void {
    // New materials are built before they are drawn, and wait out of sight until they are ready
    // (src/render/shader-gate.ts). Built here, with the composer's buffer bound as it will be for the
    // draw: a shader made for another target (the screen) would be another shader.
    try {
      this.shaders.hold(this.bgScene, this.bgCamera);
      this.shaders.hold(this.scene, this.camera);
      // Work out where everything is once, not once per copy (see the constructor).
      this.scene.updateMatrixWorld();
      const at = this.cameraAt.copy(this.camera.position);
      const toDraw = [() => this.gl.render(this.bgScene, this.bgCamera)];
      this.addCopiesInView(toDraw, at);
      drawTogether(buffer, toDraw);
      this.camera.position.copy(at);
    } finally {
      this.shaders.release();
    }
  }

  /** What draws each copy of the arena that reaches into view, seen from a camera that is `at` there for the middle one. */
  private addCopiesInView(toDraw: (() => void)[], at: THREE.Vector3): void {
    const { width, height } = this.arena,
      hh = this.view.h / 2 + Math.abs(this.shake),
      hw = hh * this.aspect;
    for (const ox of [-width, 0, width]) {
      if (Math.abs(ox - this.view.x) > width / 2 + hw + WRAP_MARGIN) continue;
      for (const oy of [-height, 0, height]) {
        if (Math.abs(oy - this.view.y) > height / 2 + hh + WRAP_MARGIN) continue;
        // Moving the camera the other way shows the same picture as moving the
        // world, and leaves everything in the world where it was.
        toDraw.push(() => {
          this.camera.position.set(at.x - ox, at.y - oy, at.z);
          this.gl.render(this.scene, this.camera);
        });
      }
    }
  }
}
