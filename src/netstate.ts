// Save, restore and fingerprint a World, for online play.
//
// Both players run the same simulation from the same seed and the same inputs
// (lockstep). These helpers let the two sides check that they still agree
// (hashWorld) and, if they ever drift apart, copy the host's world over the
// guest's (saveWorld / loadWorld). Pure JavaScript, so tests run it in Node.
//
// The encoder is generic: entity references (a projectile's owner, a tractor
// target) become { $e: id }, the central body becomes { $centralBody: 1 }, config objects
// (ship stats, ability settings) become { $cfg: path } so both sides keep
// sharing their own copies, and Sets become { $set: [...] }. New fields added
// to the simulation are picked up without touching this file. That is also why
// the encoder works on loosely typed JSON rather than the entity types.

import { bodiesIn, WorldFullError, type World } from './sim.ts';
import type { Json } from './types.ts';

/** A saved world: JSON-safe, sent over the network as is. */
export type WorldState = Record<string, Json>;

/** The World as the encoder sees it: its state fields by name. */
type Fields = Record<string, Json>;

const STATE_KEYS = ['time', 'nextId', 'ships', 'projectiles', 'drones', 'asteroids', 'wells', 'zones', 'walls', 'hazards', 'powerUps', 'powerUpTimer', 'gates', 'platforms', 'mines', 'convoys', 'transports', 'hulks', 'wards', 'wardGone', 'bodyChange', 'bodiesSoFar', 'bendingSince', 'parts', 'asteroidRespawnTimers', 'sight', 'over', 'winner', 'endTimer', 'held', 'leaving', 'towedBy', 'towed'];
const ENTITY_LISTS = ['ships', 'projectiles', 'drones', 'asteroids'] as const;
const ENTITY_KINDS = new Set(['ship', 'projectile', 'drone', 'asteroid']);
const HAZARD_PHASES = ['calm', 'warning', 'firing'];
const isList = (k: string) => (ENTITY_LISTS as readonly string[]).includes(k);

/** Map every object inside the configs the world was built from to a path, so they can be sent by name. */
function configPaths(world: World): Map<object, string> {
  const paths = new Map<object, string>();
  const walk = (obj: Json, path: string) => {
    if (!obj || typeof obj !== 'object' || paths.has(obj)) return;
    paths.set(obj, path);
    for (const [k, v] of Object.entries(obj)) walk(v, `${path}.${k}`);
  };
  walk(world.game, 'game');
  walk(world.fleets, 'fleets');
  return paths;
}

function resolvePath(roots: Record<string, Json>, path: string): Json {
  const [root, ...rest] = path.split('.');
  // Own properties only: a snapshot can name config values, never prototypes.
  let obj = Object.hasOwn(roots, root) ? roots[root] : undefined;
  for (const k of rest) obj = obj !== null && typeof obj === 'object' && Object.hasOwn(obj, k) ? obj[k] : undefined;
  return obj;
}

/** A JSON-safe copy of everything that changes during a match. */
export function saveWorld(world: World): WorldState {
  const fields = world as unknown as Fields;
  const cfg = configPaths(world);
  const listed = new Set<object>(ENTITY_LISTS.flatMap((k): object[] => world[k]));
  const orphans = new Map<number, Json>(); // referenced entities no longer in any list (e.g. a dead tractor target)

  const enc = (v: Json, top = false): Json => {
    // (JSON would make -0 a plain 0, which hashWorld and atan2 tell apart.)
    if (typeof v === 'number') return Object.is(v, -0) ? { $n: '-0' } : Number.isFinite(v) ? v : { $n: String(v) };
    if (v === null || typeof v !== 'object') return v;
    if (cfg.has(v)) return { $cfg: cfg.get(v) };
    if (v === world.centralBody) return { $centralBody: 1 };
    if (!top && ENTITY_KINDS.has(v.kind) && typeof v.id === 'number') {
      if (!listed.has(v) && !orphans.has(v.id)) { orphans.set(v.id, null); orphans.set(v.id, encEntity(v)); }
      return { $e: v.id };
    }
    if (v instanceof Set) return { $set: [...v].map((x) => enc(x)) };
    if (Array.isArray(v)) return v.map((x) => enc(x));
    const out: Record<string, Json> = {};
    for (const [k, x] of Object.entries(v)) if (x !== undefined && typeof x !== 'function') out[k] = enc(x);
    return out;
  };
  const encEntity = (e: Json) => enc(e, true);

  const state: WorldState = {};
  for (const k of STATE_KEYS) state[k] = isList(k) ? fields[k].map(encEntity) : enc(fields[k]);
  state.rng = world.rng.state;
  // The match's central body size and gravity come from its seed; carry them so a
  // snapshot is complete on its own.
  state.theme = JSON.parse(JSON.stringify(world.theme));
  state.centralBody = { r: world.centralBody.r, mass: world.centralBody.mass, GM: enc(world.GM) };
  state.orphans = [...orphans.values()];
  return state;
}

/** Lists of other things that take time every step. */
const OTHER_LISTS = ['wells', 'zones', 'walls', 'hazards', 'powerUps', 'gates', 'platforms', 'mines', 'convoys', 'transports', 'hulks', 'wards', 'parts', 'asteroidRespawnTimers'];
/** The longest list inside anything in a saved world, and the longest trail of a ship that can rewind (20 places a second). */
const MAX_LIST = 5000, MAX_TRAIL = 50_000;

/** Whether a number from a saved world is a place in this list. */
const isIndex = (list: readonly unknown[], n: Json) => Number.isInteger(n) && n >= 0 && n < list.length;

/** Throws unless a saved world has the ships of this match and no more in it than this world may hold (World.maxBodies). */
function checkSaved(world: World, state: WorldState): void {
  const lists = [...ENTITY_LISTS, ...OTHER_LISTS, 'orphans'].map((k) => state[k]);
  if (!lists.every(Array.isArray)) throw new Error('a saved world without its lists');
  const bodies = bodiesIn(state as Parameters<typeof bodiesIn>[0]) + state.orphans.length;
  if (bodies > world.maxBodies) throw new WorldFullError(`a saved world with ${bodies} things in it`);
  const seats = (ships: Fields[]) => ships.map((s) => `${s.player}/${s.side}`).join();
  if (seats(state.ships) !== seats(world.ships as unknown as Fields[])) throw new Error('a saved world with other ships in it');
  if (!(state.ships as Fields[]).every((s, i) => isIndex(world.fleets[i], s.nth))) throw new Error('a saved world with a ship nobody brought');
  if (!(state.gates as Fields[]).every((g) => isIndex(world.fleets, g.player))) throw new Error('a saved world with a gate for nobody');
  if (!Array.isArray(state.towed) || !state.towed.every((side) => world.sides.includes(side))) throw new Error('a saved world with a wreck brought in by nobody in it');
  if (![null, ...world.sides].includes(state.leaving)) throw new Error('a saved world that a side leaves which is not in it');
  if (![null, -1, ...world.sides].includes(state.towedBy)) throw new Error('a saved world with a wreck towed by nobody in it');
  if (![null, -1, ...world.ships.map((s) => s.side)].includes(state.winner)) throw new Error('a saved world with a winner who was not in it');
}

/**
 * Replace the world's state with a saved one, in place. The renderer sees `loads` go up, and
 * rebuilds what it draws for any id that now means something else.
 * It may come from another browser: throws if it can't be used, perhaps with part of it loaded.
 */
export function loadWorld(world: World, state: WorldState): void {
  checkSaved(world, state);
  const fields = world as unknown as Fields;
  const roots: Record<string, Json> = { game: world.game, fleets: world.fleets };
  const byId = new Map<number, Fields>();
  const shells: [Fields, Fields][] = [];
  const known = new Map(ENTITY_LISTS.flatMap((k) => fields[k] as Fields[]).map((e) => [e.id, e]));
  for (const raw of [...ENTITY_LISTS.flatMap((k) => state[k]), ...state.orphans] as Fields[]) {
    // Reuse the existing object when there is one, so outside references (AI, renderer) stay valid.
    const obj: Fields = known.get(raw.id) ?? {};
    for (const k of Object.keys(obj)) delete obj[k];
    byId.set(raw.id, obj);
    shells.push([obj, raw]);
  }
  const UNSAFE = new Set(['__proto__', 'constructor', 'prototype']);
  const dec = (v: Json, max = MAX_LIST): Json => {
    if (v === null || typeof v !== 'object') return v;
    const list = '$set' in v ? v.$set : v;
    if (Array.isArray(list) && list.length > max) throw new Error(`a saved world with a list of ${list.length}`);
    if (Array.isArray(v)) return v.map((x) => dec(x));
    if ('$n' in v) return Number(v.$n);
    if ('$cfg' in v) return resolvePath(roots, v.$cfg);
    if ('$centralBody' in v) return world.centralBody;
    if ('$e' in v) return byId.get(v.$e);
    if ('$set' in v) return new Set(v.$set.map((x: Json) => dec(x)));
    const out: Record<string, Json> = {};
    for (const [k, x] of Object.entries(v)) if (!UNSAFE.has(k)) out[k] = dec(x);
    return out;
  };
  for (const [obj, raw] of shells) for (const [k, x] of Object.entries(raw)) if (!UNSAFE.has(k)) obj[k] = dec(x, k === 'trail' ? MAX_TRAIL : MAX_LIST);
  for (const k of STATE_KEYS) fields[k] = isList(k) ? state[k].map((raw: Fields) => byId.get(raw.id)) : dec(state[k]);
  world.ships.forEach((s, i) => { s.cfg = world.fleets[i][s.nth]; }); // the ships themselves are never the sender's to change
  world.rng.state = state.rng;
  world.loads++;
  if (state.theme) world.theme = state.theme;
  if (state.centralBody) { world.centralBody.r = state.centralBody.r; world.centralBody.mass = state.centralBody.mass; world.GM = dec(state.centralBody.GM); }
}

/** A 32-bit fingerprint of the world, sensitive to the last bit of every position and speed. */
export function hashWorld(world: World): number {
  const f64 = new Float64Array(1);
  const u32 = new Uint32Array(f64.buffer);
  let h = 0x811c9dc5;
  const mix = (n: number) => {
    f64[0] = n;
    h = Math.imul(h ^ u32[0], 0x01000193);
    h = Math.imul(h ^ u32[1], 0x01000193);
  };
  mix(world.nextId);
  mix(world.rng.state);
  mix(world.wells.length);
  for (const w of world.wells) { mix(w.x); mix(w.y); mix(w.t); }
  mix(world.zones.length);
  for (const z of world.zones) { mix(z.x); mix(z.y); mix(z.t); }
  mix(world.walls.length);
  for (const w of world.walls) { mix(w.x); mix(w.y); mix(w.t); }
  // A match has its hazard from start to end, or as long as its central body is the same, which is mixed in below: its count needs no mixing (and planet matches hash as they always did).
  for (const z of world.hazards) { mix(HAZARD_PHASES.indexOf(z.phase)); mix(z.t); mix(z.angle); mix(z.front); mix(z.caught.length); }
  if (world.bodyChanges) { mix(world.bodiesSoFar); mix(world.bendingSince ?? -1); mix(world.bodyChange?.since ?? Infinity); mix(world.centralBody.r); mix(world.GM); for (const e of [...world.mines, ...world.platforms]) mix(e.presence ?? 1); }
  mix(world.powerUpTimer);
  for (const p of world.powerUps) { mix(p.id); mix(p.x); mix(p.y); mix(p.presence ?? 1); mix(p.t); }
  for (const g of world.gates) { mix(g.id); mix(g.x); mix(g.y); mix(g.t); }
  for (const p of world.platforms) { mix(p.id); mix(p.x); mix(p.y); mix(p.angle); mix(p.hp); mix(p.aim); mix(p.rest); }
  for (const c of world.convoys) { mix(c.sent); mix(c.caught); mix(c.away); mix(c.t); }
  for (const m of world.mines) { mix(m.id); mix(m.x); mix(m.y); mix(m.hp); mix(m.fuse); }
  for (const t of world.transports) { mix(t.id); mix(t.x); mix(t.y); mix(t.hp); }
  for (const h of world.hulks) { mix(h.x); mix(h.y); mix(h.vx); mix(h.vy); mix(h.angle); mix(h.by ?? -1); mix(h.length); }
  for (const side of world.towed) mix(side);
  for (const w of world.wards) { mix(w.x); mix(w.y); mix(w.hp); mix(w.next); }
  for (const p of world.parts) { mix(p.id); mix(p.x); mix(p.y); mix(p.angle); mix(p.hp); mix(p.aim); mix(p.rest); }
  for (const s of world.ships) for (const l of s.limpets ?? []) { mix(l.id); mix(l.x); mix(l.y); }
  for (const s of world.ships) { if (s.sideShield) mix(s.sideShield); if (s.recalled) mix(1); if (s.spool?.back) { mix(s.spool.back.x); mix(s.spool.back.y); } }
  for (const d of world.drones) if (d.captives) mix(d.captives);
  for (const s of world.ships) if (s.flagship) { mix(s.flagship.phase); mix(s.flagship.launch); mix(s.flagship.ram); }
  for (const k of ENTITY_LISTS) {
    mix(world[k].length);
    for (const e of world[k] as Fields[]) {
      mix(e.id); mix(e.x); mix(e.y); mix(e.vx); mix(e.vy);
      if (e.angle !== undefined) mix(e.angle);
      if (e.crew !== undefined) mix(e.crew);
      if (e.energy !== undefined) mix(e.energy);
      if (e.hp !== undefined) mix(e.hp);
    }
  }
  return h >>> 0;
}
