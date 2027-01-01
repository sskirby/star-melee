// The ship gallery (tools/ship-gallery.html, which says what its address can ask for): every ship model side by side, lit like the game.

import * as THREE from 'three';
import * as sentry from '../../telemetry/sentry.ts';
import { reportPlayerProblem, startErrorReporting } from '../../telemetry/telemetry.ts';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { buildShipModel } from '../../render/models/models.ts';
import { ROCKS } from '../../render/textures/rockgen.ts';
import { buildRock } from '../../render/models/rocks.ts';
import { buildDrone, buildProjectile, animateParts, DRONE_TYPES } from '../../render/models/props.ts';
import { PlanetLook } from '../../render/fx/planet.ts';
import { rollTheme } from '../../sim/world/theme.ts';
import { fromDegrees, times, toRadians } from '../../maths/angles.ts';
import { clamp } from '../../maths/util.ts';
import { $ } from '../../browser/element.ts';
import type { ShipConfig } from '../../config/types.ts';
import { HULLS } from '../../render/models/hulls/index.ts';
import { inEachPalette } from './palettes.ts';
import { pageConfig } from '../shared/page-config.ts';
import { openGpu } from '../../telemetry/gpu-reports.ts';
import { freeTree } from '../../render/dispose.ts';
import { PROTOCOL_VERSION } from '../../online/protocol.ts';

declare global {
  /** For scripts that draw a single frame at a chosen time (`seconds`). */
  interface Window {
    gallery: { draw(seconds: number): void; manual: boolean };
  }
}

/** Something to show, at unit size, and how to animate it. Only a ship has an `id`. */
interface Item {
  id?: string;
  name: string;
  short?: string;
  root: THREE.Object3D;
  upright?: boolean;
  update(t: number, dt: number): void;
}

startErrorReporting(sentry, PROTOCOL_VERSION);
const params = new URLSearchParams(location.search);
const top = params.get('view') === 'top' || params.has('planets');
const spin = Number(params.get('spin') ?? 0.4);
const { config, tweaked, problem } = pageConfig(location.search);
const game = config.game,
  allIds = config.ships.map((s) => s.id);
const loadShip = (id: string) => config.ships.find((s) => s.id === id);
const named = (params.get('only') ?? '')
  .split(',')
  .map(loadShip)
  .filter((s) => s !== undefined);
const ships = named.length ? named : config.ships; // (an old address may name a ship that is gone)
$('#note').textContent = problem ?? (tweaked ? 'With your saved config tweaks.' : '');

/** Nothing, with the reason in the note, if this browser has no WebGL. */
function openedGpu(): THREE.WebGLRenderer | undefined {
  try {
    return openGpu({ antialias: true });
  } catch (err) {
    $('#note').textContent = (err as Error).message;
    reportPlayerProblem(err as Error, { where: 'webgl' });
  }
}
const gl = openedGpu() ?? (await new Promise<never>(() => {})); // (there is nothing to show)
gl.setPixelRatio(Math.min(devicePixelRatio, 2));
gl.toneMapping = THREE.ACESFilmicToneMapping;
gl.toneMappingExposure = 0.9;
document.body.appendChild(gl.domElement);

// Same lights as the game (src/render/render.ts).
const scene = new THREE.Scene();
scene.background = new THREE.Color('#020309');
scene.add(new THREE.HemisphereLight('#9fb4ff', '#1a1020', 0.45));
const sun = new THREE.DirectionalLight('#fff1dc', 1.7);
sun.position.set(-1, 1.2, 2);
scene.add(sun);
const rim = new THREE.DirectionalLight('#6fa8ff', 0.7);
rim.position.set(1.2, -1, 0.6);
scene.add(rim);
scene.environment = new THREE.PMREMGenerator(gl).fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.25;

const SIZE = 55;
const items: Item[] = params.has('props') ? propItems() : params.has('planets') ? planetItems() : shipItems();

/** The rocks, drones and shots. */
function propItems(): Item[] {
  const color = game.render.playerColors[0];
  const items: Item[] = [
    ...ROCKS.map(({ kind }, i) => rockItem(kind, i)),
    ...DRONE_TYPES.map((type) => droneItem(type, color)),
    shotItem('slug', 'bastion_carrier'),
    shotItem('missile', 'talon_interceptor', 'secondary', color),
    shotItem('crystal', 'shard_lattice'),
    shotItem('mine', 'mire_leech', 'secondary', color),
    shotItem('shard', 'shard_lattice'),
  ];
  for (const it of items) it.root.scale.setScalar(SIZE * 0.8);
  return items;
}

/** The rock at this place in ROCKS. */
function rockItem(kind: string, i: number): Item {
  const root = new THREE.Group(),
    rock = buildRock(i, game.variety?.centralBodyTypes?.[0]?.asteroidColors?.[0] ?? '#888', 30);
  root.add(rock);
  return {
    name: `${kind} asteroid`,
    root,
    update: () => {
      rock.material.emissiveIntensity = params.has('worn') ? 1 : 0;
    },
  };
}

/** A drone, as the first ship that has such drones sends them out. */
function droneItem(type: (typeof DRONE_TYPES)[number], color: string): Item {
  const cfg = ships.find((s) => (s.secondary as { drone?: string } | undefined)?.drone === type) ?? ships[0];
  const d = buildDrone(type, color, cfg.model);
  return {
    name: `${type} drone (${cfg.name})`,
    root: d.obj,
    update: (t, dt) => animateParts(d.anim, t, dt, 1),
  };
}

/** A shot of this ship's ability. `player`: the colour of whoever fired it, for a shot that shows it. */
function shotItem(look: string, shipId: string, slot: 'primary' | 'secondary' = 'primary', player?: string): Item {
  const cfg = ships.find((s) => s.id === shipId) ?? ships[0];
  const p = buildProjectile(look, (cfg[slot] as { color: string }).color, cfg.model, player)!;
  return {
    name: look === 'mine' ? 'mine (Mine layer upgrade)' : `${look} (${cfg.name})`,
    root: p.obj,
    update: (t, dt) => animateParts(p.anim, t, dt, 1),
  };
}

/** Every planet in every one of its palettes. */
function planetItems(): Item[] {
  const types = game.variety!.centralBodyTypes.filter((t) => (t.kind ?? 'planet') === 'planet');
  return types.flatMap((type) =>
    inEachPalette(type).map((only, i) => {
      const { centralBody } = rollTheme(
        { ...game, variety: { ...game.variety!, centralBodyTypes: [only] } },
        Number(params.get('seed') ?? 1) + i,
      );
      const look = new PlanetLook({ ...centralBody, radius: SIZE }, false),
        turn = toRadians(centralBody.rotationSpeed);
      return {
        name: `${type.type} (${centralBody.name})`,
        root: look.obj,
        upright: true,
        update: (t: number, dt: number) => look.update(t, times(turn, dt)),
      };
    }),
  );
}

/** Every ship, and unless some were named, the hulls that none wears. */
function shipItems(): Item[] {
  // Each ship under the name its file gives the hull (model.type), then the hulls that no ship wears.
  const items = ships.map(shipItem);
  if (!named.length) {
    const worn = new Set(ships.map((s) => s.model.type));
    const spare = Object.keys(HULLS).filter((type) => !worn.has(type));
    items.push(
      ...spare.map((type) => ({
        ...shipItem({ id: type, name: '', model: { ...ships[0].model, type } }),
        id: undefined,
        name: type,
        short: type,
      })),
    );
  }
  return items;
}

function shipItem(cfg: Pick<ShipConfig, 'id' | 'name' | 'model' | 'secondary'>): Item {
  // Same size for every ship so details are comparable; true sizes are in the game.
  const model = buildShipModel({ ...cfg, radius: SIZE });
  for (const f of model.flames) f.scale.set(1, 0.45, 1);
  return {
    id: cfg.id,
    name: `${cfg.name}\n${cfg.model.type}`,
    short: cfg.model.type,
    root: model.root,
    update: (t) => model.update(t),
  };
}

// A ship's place, with room under it for a name of three lines.
const CELL = 190,
  ROW = 245;
let cols: number, rows: number;
const models = items.map((item) => {
  const holder = new THREE.Group();
  holder.add(item.root);
  scene.add(holder);
  const label = document.createElement('div');
  label.className =
    'pointer-events-none absolute -translate-x-1/2 text-center leading-[1.2] whitespace-pre-line opacity-80';
  label.textContent = item.name;
  $('#labels').appendChild(label);
  return { item, holder, label };
});

const camera = new THREE.PerspectiveCamera(32, 1, 10, 5000);
const composer = new EffectComposer(gl);
composer.addPass(new RenderPass(scene, camera));
composer.addPass(new UnrealBloomPass(new THREE.Vector2(1, 1), 0.75, 0.5, 0.82));
composer.addPass(new OutputPass());

/** Place the camera so that the whole grid is in view. Returns the height that it takes in, where the ships are. */
function fitCamera(): number {
  let needH = Math.max(rows * ROW, (cols * CELL) / camera.aspect);
  const place = () => {
    const dist = needH / 2 / Math.tan(fromDegrees(camera.fov) / 2);
    if (top) camera.position.set(0, 0, dist);
    else camera.position.set(0, -dist * 0.55, dist * 0.85);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  };
  // The tilted camera draws the near rows wider than the far ones: step back until every place and its name are in view.
  for (let pass = 0; pass < 4; pass++) {
    place();
    needH *= reachOfGrid() / 0.98;
  }
  place();
  return needH;
}

/** How far out on the screen the grid's places reach: 1 is its edge. */
function reachOfGrid(): number {
  let reach = 0;
  for (const { holder } of models) {
    for (const [dx, dy] of [
      [-CELL / 2, ROW / 2],
      [CELL / 2, ROW / 2],
      [-CELL / 2, -ROW * 0.64],
      [CELL / 2, -ROW * 0.64],
    ]) {
      const p = new THREE.Vector3(holder.position.x + dx, holder.position.y + dy, 0).project(camera);
      reach = Math.max(reach, Math.abs(p.x), Math.abs(p.y));
    }
  }
  return reach;
}

function resize() {
  const w = innerWidth,
    h = innerHeight - ($('#note').textContent ? 24 : 0);
  gl.setSize(w, h);
  composer.setSize(w, h);
  camera.aspect = w / h;
  arrangeGrid();
  fitNames((CELL / fitCamera()) * h);
}

/** Give everything its place. */
function arrangeGrid(): void {
  // As many columns as suit the window's shape, so that everything is as large as it can be.
  cols = items.length <= 4 ? items.length : Math.max(4, Math.round(Math.sqrt(items.length * camera.aspect)));
  rows = Math.ceil(items.length / cols);
  for (const [i, m] of models.entries())
    m.holder.position.set(((i % cols) - (cols - 1) / 2) * CELL, ((rows - 1) / 2 - Math.floor(i / cols)) * ROW, 0);
}

/** Names no wider than a ship's place, which is `width` pixels, and smaller where that is narrow. */
function fitNames(width: number): void {
  for (const m of models) {
    m.label.textContent = width < 80 && m.item.short ? m.item.short : m.item.name; // (on a phone, the hull's name alone)
    m.label.style.width = `${width * 0.94}px`;
    m.label.style.fontSize = `${clamp(width / 11, 7, 13)}px`;
  }
}
addEventListener('resize', resize);
resize();

// Drag to turn the ships (left/right) and tilt them (up/down); a click
// without dragging shows the ship under the pointer on its own. Only the
// left button does either (or a pen, or the first finger).
const canvas = gl.domElement;
let yaw = 0,
  tilt = 0,
  drag: { pointer: number; x: number; y: number; x0: number; y0: number } | null = null;
canvas.style.cursor = 'grab';
canvas.style.touchAction = 'none';
canvas.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || !e.isPrimary) return;
  drag = { pointer: e.pointerId, x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY };
  canvas.setPointerCapture(e.pointerId);
  canvas.style.cursor = 'grabbing';
});
canvas.addEventListener('pointermove', (e) => {
  if (!drag) {
    canvas.style.cursor = shipAt(e.clientX, e.clientY) ? 'pointer' : 'grab';
    return;
  }
  if (e.pointerId !== drag.pointer) return;
  yaw += (e.clientX - drag.x) * 0.01;
  tilt = clamp(tilt + (e.clientY - drag.y) * 0.01, -Math.PI / 2, Math.PI / 2);
  drag.x = e.clientX;
  drag.y = e.clientY;
});
canvas.addEventListener('pointerup', (e) => {
  if (e.pointerId !== drag?.pointer) return;
  const moved = e.button !== 0 || Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) > 4;
  drag = null;
  canvas.style.cursor = 'grab';
  if (moved) return;
  const m = shipAt(e.clientX, e.clientY);
  if (m && models.length > 1) location.search = addressFor(m.item.id!);
});
canvas.addEventListener('pointercancel', (e) => {
  if (e.pointerId !== drag?.pointer) return;
  drag = null;
  canvas.style.cursor = 'grab';
});

/** This page's address (from its "?") with only this ship, or with all of them. */
function addressFor(shipId: string | null): string {
  const q = new URLSearchParams(location.search);
  if (shipId) q.set('only', shipId);
  else q.delete('only');
  return `?${q}`;
}

/** Where on the screen a point of the grid is, in pixels. (The next call changes what this one returned.) */
function onScreen(x: number, y: number): THREE.Vector3 {
  const p = v.set(x, y, 0).project(camera);
  p.x = (p.x * 0.5 + 0.5) * canvas.clientWidth;
  p.y = (-p.y * 0.5 + 0.5) * canvas.clientHeight;
  return p;
}

/** The ship whose grid cell is under a point on screen, if any. */
function shipAt(px: number, py: number): (typeof models)[number] | null {
  let best: (typeof models)[number] | null = null,
    bestD = Infinity;
  for (const m of models) {
    if (!m.item.id) continue;
    const { x, y } = m.holder.position;
    const { x: cx, y: cy } = onScreen(x, y);
    const half = Math.abs(onScreen(x + CELL / 2, y).x - cx);
    const d = Math.hypot(px - cx, py - cy);
    if (d < half && d < bestD) {
      best = m;
      bestD = d;
    }
  }
  return best;
}

/** How the link and the buttons at the top look. */
const TOP_BUTTON = 'touch-manipulation px-3.5 py-3 leading-5 opacity-80 hover:opacity-100';

if (params.get('only')) {
  const back = document.createElement('a');
  back.id = 'back';
  back.className = `${TOP_BUTTON} absolute top-0 left-0`;
  back.href = addressFor(null);
  back.textContent = '← All ships';
  document.body.appendChild(back);
}

// One ship alone: two buttons, and the left and right keys, swap in the previous or next one, still
// turned and tilted the same way. (Swapped in place, not by loading the
// page again, which would make every texture afresh.)
if (models.length === 1 && models[0].item.id) {
  const m = models[0];
  let wanted = m.item.id!;
  const stepShip = (step: number) => {
    const id = (wanted = allIds[(allIds.indexOf(wanted) + step + allIds.length) % allIds.length]);
    const cfg = loadShip(id)!;
    m.holder.remove(m.item.root);
    freeTree(m.item.root);
    m.item = shipItem(cfg);
    m.holder.add(m.item.root);
    m.label.textContent = m.item.name;
    history.replaceState(null, '', addressFor(id));
  };
  const buttons = document.createElement('div');
  buttons.id = 'step';
  buttons.className = 'absolute top-0 right-0';
  for (const [text, step] of [
    ['← Previous ship', -1],
    ['Next ship →', 1],
  ] as const) {
    const button = document.createElement('button');
    button.className = `${TOP_BUTTON} cursor-pointer`;
    button.textContent = text;
    button.addEventListener('click', () => stepShip(step));
    buttons.appendChild(button);
  }
  document.body.appendChild(buttons);
  addEventListener('keydown', (e) => {
    const step = ({ ArrowLeft: -1, ArrowRight: 1 } as Record<string, number>)[e.key];
    if (!step || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return; // (Alt or Cmd with an arrow is the browser's Back)
    e.preventDefault();
    stepShip(step);
  });
}

const v = new THREE.Vector3();
let last: number | undefined;
function draw(t: number): void {
  const dt = Math.min(0.1, t - (last ?? t));
  last = t;
  for (const [i, m] of models.entries()) {
    if (!m.item.upright) m.item.root.rotation.z = (top ? Math.PI / 2 : t * spin + i * 0.5) + yaw;
    m.holder.rotation.x = tilt;
    m.item.update(t, dt);
    const place = onScreen(m.holder.position.x, m.holder.position.y - CELL * 0.36);
    m.label.style.left = `${place.x}px`;
    m.label.style.top = `${place.y}px`;
  }
  composer.render();
}
window.gallery = { draw, manual: false };
gl.setAnimationLoop((ms) => {
  if (!window.gallery.manual) draw(ms / 1000);
});
