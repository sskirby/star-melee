// Save, restore and fingerprint a World, for online play.
//
// Both players run the same simulation from the same seed and the same inputs
// (src/online/host-ticks.ts). These helpers let the two sides check that they still agree
// (hashWorld) and, if they ever drift apart, copy the host's world over the
// guest's (saveWorld / loadWorld). Pure JavaScript, so tests run it in Node.
//
// The encoder is generic: entity references (a projectile's owner, a tractor
// target) become { $e: id }, the central body becomes { $centralBody: 1 }, config objects
// (ship stats, ability settings) become { $cfg: path } so both sides keep
// sharing their own copies, and Sets become { $set: [...] }. New fields of the
// things in it are picked up by themselves, and what there is in a World is in
// src/sim/world/things.ts, so neither touches this file. That is also why the encoder works on loosely typed JSON rather than the entity types.

import type { Json } from '../config/types.ts';
import { ENTITY_KINDS, ENTITY_LISTS, LISTS, SAVED, countThings, numbersOf } from './world/things.ts';
import { WorldFullError } from './world/world.ts';
import type { World } from './world/world.ts';
import { NO_SIDE } from './world/sides.ts';

/** A saved world: JSON-safe, sent over the network as is. */
export type WorldState = Record<string, Json>;

/** The World as the encoder sees it: its state fields by name. */
type Fields = Record<string, Json>;

const isList = (k: string) => (ENTITY_LISTS as readonly string[]).includes(k);

/** A JSON-safe copy of everything that changes during a fight. */
export function saveWorld(world: World): WorldState {
  const fields = world as unknown as Fields;
  const { encode, encodeThing, orphans } = encoder(world);
  const state: WorldState = {};
  for (const k of SAVED) state[k] = isList(k) ? fields[k].map(encodeThing) : encode(fields[k]);
  state.rng = world.rng.state;
  // The fight's central body size and gravity come from its seed; carry them so a
  // snapshot is complete on its own.
  state.theme = JSON.parse(JSON.stringify(world.theme));
  state.centralBody = { r: world.centralBody.r, mass: world.centralBody.mass, GM: encode(world.GM) };
  state.orphans = [...orphans.values()];
  return state;
}

/** What makes JSON of this world's values, and of a whole thing in it. `orphans` fills up with the things they name that are no longer in any list (e.g. a dead tractor target). */
function encoder(world: World) {
  const cfg = configPaths(world);
  const listed = new Set<object>(ENTITY_LISTS.flatMap((k): object[] => world[k]));
  const orphans = new Map<number, Json>();

  const encode = (v: Json): Json => {
    // (JSON would make -0 a plain 0, which hashWorld and atan2 tell apart.)
    if (Object.is(v, -0)) return { $n: '-0' };
    if (typeof v === 'number') return Number.isFinite(v) ? v : { $n: String(v) };
    if (v === null || typeof v !== 'object') return v;
    if (cfg.has(v)) return { $cfg: cfg.get(v) };
    if (v === world.centralBody) return { $centralBody: 1 };
    if (ENTITY_KINDS.has(v.kind) && typeof v.id === 'number') {
      if (!listed.has(v) && !orphans.has(v.id)) {
        orphans.set(v.id, null);
        orphans.set(v.id, encodeThing(v));
      }
      return { $e: v.id };
    }
    if (v instanceof Set) return { $set: [...v].map((x) => encode(x)) };
    if (Array.isArray(v)) return v.map((x) => encode(x));
    return encodeThing(v);
  };
  const encodeThing = (e: Json): Json => {
    const out: Record<string, Json> = {};
    for (const [k, x] of Object.entries(e)) if (x !== undefined && typeof x !== 'function') out[k] = encode(x);
    return out;
  };
  return { encode, encodeThing, orphans };
}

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

/** The longest list inside anything in a saved world (how many things it has is for World.maxThings), and the longest trail of a ship that can rewind (20 places a second). */
const MAX_LIST = 5000,
  MAX_TRAIL = 50_000;

/**
 * Replace the world's state with a saved one, in place. The renderer sees `loads` go up, and
 * rebuilds what it draws for any id that now means something else.
 * It may come from another browser: throws if it can't be used, perhaps with part of it loaded.
 */
export function loadWorld(world: World, state: WorldState): void {
  checkSaved(world, state);
  const fields = world as unknown as Fields;
  const things = emptiedThings(world, state);
  const byId = new Map(things.map(([obj, raw]) => [raw.id as number, obj]));
  const decode = decoder(world, byId);
  for (const [obj, raw] of things)
    for (const [k, x] of Object.entries(raw))
      if (!UNSAFE.has(k)) obj[k] = decode(x, k === 'trail' ? MAX_TRAIL : MAX_LIST);
  for (const k of SAVED)
    fields[k] = isList(k)
      ? state[k].map((raw: Fields) => byId.get(raw.id))
      : decode(state[k], (LISTS as readonly string[]).includes(k) ? Infinity : MAX_LIST);
  world.ships.forEach((s, i) => {
    s.cfg = world.fleets[i][s.nth];
  }); // the ships themselves are never the sender's to change
  world.rng.state = state.rng;
  world.loads++;
  if (state.theme) world.theme = state.theme;
  if (state.centralBody) {
    world.centralBody.r = state.centralBody.r;
    world.centralBody.mass = state.centralBody.mass;
    world.GM = decode(state.centralBody.GM);
  }
}

/** Throws unless a saved world has the ships of this fight and no more in it than this world may hold (World.maxThings). */
function checkSaved(world: World, state: WorldState): void {
  const lists = [...LISTS, 'asteroidRespawnTimers', 'orphans'].map((k) => state[k]);
  if (!lists.every(Array.isArray)) throw new Error('a saved world without its lists');
  const things = countThings(state as Parameters<typeof countThings>[0]) + state.orphans.length;
  if (things > world.maxThings) throw new WorldFullError(`a saved world with ${things} things in it`);
  const seats = (ships: Fields[]) => ships.map((s) => `${s.player}/${s.side}`).join();
  if (seats(state.ships) !== seats(world.ships as unknown as Fields[]))
    throw new Error('a saved world with other ships in it');
  if (!(state.ships as Fields[]).every((s, i) => isIndex(world.fleets[i], s.nth)))
    throw new Error('a saved world with a ship nobody brought');
  if (!(state.gates as Fields[]).every((g) => isIndex(world.fleets, g.player)))
    throw new Error('a saved world with a gate for nobody');
  if (!Array.isArray(state.towed) || !state.towed.every((side) => world.sides.includes(side)))
    throw new Error('a saved world with a wreck brought in by nobody in it');
  if (![null, ...world.sides].includes(state.leaving))
    throw new Error('a saved world that a side leaves which is not in it');
  if (![null, ...world.sides].includes(state.safeSide)) throw new Error('a saved world decided for nobody in it');
  if (![null, NO_SIDE, ...world.sides].includes(state.towedBy))
    throw new Error('a saved world with a wreck towed by nobody in it');
  if (![null, NO_SIDE, ...world.ships.map((s) => s.side)].includes(state.winner))
    throw new Error('a saved world with a winner who was not in it');
}

/** Whether a number from a saved world is a place in this list. */
const isIndex = (list: readonly unknown[], n: Json) => Number.isInteger(n) && n >= 0 && n < list.length;

/** Each thing of a saved world as it was saved, with the object that it goes in, which has nothing in it yet. */
function emptiedThings(world: World, state: WorldState): [obj: Fields, raw: Fields][] {
  const fields = world as unknown as Fields;
  const known = new Map(ENTITY_LISTS.flatMap((k) => fields[k] as Fields[]).map((e) => [e.id, e]));
  return ([...ENTITY_LISTS.flatMap((k) => state[k]), ...state.orphans] as Fields[]).map((raw) => {
    // Reuse the existing object when there is one, so outside references (AI, renderer) stay valid.
    const obj: Fields = known.get(raw.id) ?? {};
    // Its old fields stay, with nothing in them (EveryField, src/sim/world/entities.ts says why), but not those of another kind of thing that had this id.
    const same = obj.kind === raw.kind;
    for (const k of Object.keys(obj)) {
      if (same) obj[k] = undefined;
      else delete obj[k];
    }
    return [obj, raw];
  });
}

/** Names that a saved world could reach into the prototypes of objects with. */
const UNSAFE = new Set(['__proto__', 'constructor', 'prototype']);

/** What makes values of this world again from their JSON (`encoder`), where `byId` has its things. Throws at a list longer than `max`. */
function decoder(world: World, byId: ReadonlyMap<number, Fields>): (v: Json, max?: number) => Json {
  const roots: Record<string, Json> = { game: world.game, fleets: world.fleets };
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
  return dec;
}

function resolvePath(roots: Record<string, Json>, path: string): Json {
  const [root, ...rest] = path.split('.');
  // Own properties only: a snapshot can name config values, never prototypes.
  let obj = Object.hasOwn(roots, root) ? roots[root] : undefined;
  for (const k of rest) obj = obj !== null && typeof obj === 'object' && Object.hasOwn(obj, k) ? obj[k] : undefined;
  return obj;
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
  for (const n of numbersOf(world)) mix(n);
  for (const s of world.ships)
    for (const l of s.limpets ?? []) {
      mix(l.id);
      mix(l.x);
      mix(l.y);
    }
  for (const s of world.ships) {
    if (s.sideShield) mix(s.sideShield);
    if (s.recalled) mix(1);
    if (s.spool?.back) {
      mix(s.spool.back.x);
      mix(s.spool.back.y);
    }
  }
  for (const d of world.drones) if (d.captives) mix(d.captives);
  for (const s of world.ships)
    if (s.flagship) {
      mix(s.flagship.phase);
      mix(s.flagship.launch);
      mix(s.flagship.ram);
    }
  for (const k of ENTITY_LISTS) {
    mix(world[k].length);
    for (const e of world[k] as Fields[]) {
      mix(e.id);
      mix(e.x);
      mix(e.y);
      mix(e.vx);
      mix(e.vy);
      if (e.angle !== undefined) mix(e.angle);
      if (e.crew !== undefined) mix(e.crew);
      if (e.energy !== undefined) mix(e.energy);
      if (e.hp !== undefined) mix(e.hp);
    }
  }
  return h >>> 0;
}
