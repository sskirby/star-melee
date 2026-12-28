// Player tweaks to the config files, saved in the browser.
//
// A tweak is stored as a JSON Merge Patch (RFC 7386) against the file the
// server sends: only the fields that changed, with null meaning "removed".
// So a saved tweak keeps working, and keeps picking up everything else,
// when the game's own config files change later. Arrays are replaced whole,
// but for the ship list, whose tweak says which ships were added and removed.
// A tweak for a file the server doesn't have (a new ship) is the whole file.
//
// Tweaks carry the config format version they were made with; migrations.ts
// updates old ones when the format changes.
//
// Nothing in here touches the DOM, so it also runs under Node for the tests.

import { CONFIG_VERSION, migrateTweaks } from './migrations.ts';
import { DownloadError } from './config.ts';
import { fillIn, kindOf } from './schema.ts';
import { BlockedError, browserStorage, keepIn } from './storage.ts';
import type { Migration } from './migrations.ts';
import type { Settings } from './settings.ts';
import type { Json, ReadJson, TweakFiles } from './types.ts';

export const TWEAKS_KEY = 'kirby-melee.tweaks';
export const TWEAKS_FORMAT = 'kirby-melee-tweaks';
export const TWEAKS_VERSION = 1;

const isObj = (v: unknown): v is Record<string, Json> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Apply a JSON Merge Patch: objects merge, null deletes, anything else replaces. */
export function mergePatch(target: Json, patch: Json): Json {
  if (!isObj(patch)) return structuredClone(patch);
  const out: Record<string, Json> = isObj(target) ? structuredClone(target) : {};
  for (const [k, v] of Object.entries(patch)) {
    if (k === '__proto__') continue; // see deepMerge
    if (v === null) delete out[k];
    else out[k] = mergePatch(out[k], v);
  }
  return out;
}

/** The smallest merge patch that turns `base` into `edited` (undefined when they are equal). */
export function diffPatch(base: Json, edited: Json): Json {
  if (!isObj(base) || !isObj(edited)) return sameJson(base, edited) ? undefined : structuredClone(edited);
  const patch: Record<string, Json> = {};
  for (const k of Object.keys(base)) if (!(k in edited)) patch[k] = null;
  for (const [k, v] of Object.entries(edited)) {
    if (k === '__proto__') continue; // see deepMerge
    if (!(k in base)) { patch[k] = structuredClone(v); continue; }
    const d = diffPatch(base[k], v);
    if (d !== undefined) patch[k] = d;
  }
  return Object.keys(patch).length ? patch : undefined;
}

function sameJson(a: Json, b: Json): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * What a tweak to the ship list keeps in place of the list, so that ships the game gets later still show up.
 * `order`: every ship of the list as it was saved, if they were moved about. A ship that isn't in it comes last.
 */
interface ShipListChange { added?: string[]; removed?: string[]; order?: string[] }

function changeShips(shipped: string[], { added = [], removed = [], order = [] }: ShipListChange): string[] {
  const gone = new Set(removed), place = new Map(order.map((id, i) => [id, i]));
  const at = (id: string) => place.get(id) ?? place.size;
  return [...new Set([...shipped, ...added])].filter((id) => !gone.has(id)).sort((a, b) => at(a) - at(b));
}

/** Whether it says what to do to the ship list, and nothing else: a slip in one written by hand must not go unnoticed. */
const isShipListChange = (v: Json): v is ShipListChange =>
  isObj(v) && Object.entries(v).every(([key, ids]) => ['added', 'removed', 'order'].includes(key) && Array.isArray(ids));

/** What was done to the ship list `shipped` to make it `ships`. */
function shipChange(shipped: string[], ships: string[]): ShipListChange {
  const was = new Set(shipped), is = new Set(ships);
  const added = ships.filter((id) => !was.has(id)), removed = shipped.filter((id) => !is.has(id));
  const change = { ...(added.length && { added }), ...(removed.length && { removed }) };
  return sameJson(changeShips(shipped, change), ships) ? change : { ...change, order: [...ships] };
}

/** The config file at `path`, `base` as the server sends it, with this tweak. A setting the game needs that the tweak removes is put back. */
export function applyTweak(path: string, base: Json, patch: Json): Json {
  const kind = kindOf(path);
  // (A list, as in tweaks written by hand, takes the place of the whole list. Any other object does too, and is refused.)
  const file = kind === 'shipList' && isObj(patch) && isShipListChange(patch.ships)
    ? { ...mergePatch(base, { ...patch, ships: undefined }), ships: changeShips(Array.isArray(base?.ships) ? base.ships : [], patch.ships) }
    : mergePatch(base, patch);
  return kind ? fillIn(kind, file, base) : file;
}

/** The tweak that turns the config file at `path`, `base` as the server sends it, into `edited` (undefined if it needs none). */
export function tweakFor(path: string, base: Json, edited: Json): Json {
  const kind = kindOf(path);
  const patch = diffPatch(base, kind ? fillIn(kind, edited, base) : edited);
  // (A ship that is in the list twice is a mistake to point out: the list is kept as it is.)
  const ships = kind === 'shipList' && Array.isArray(base?.ships) && Array.isArray(patch?.ships) && new Set(patch.ships).size === patch.ships.length;
  return ships ? { ...patch, ships: shipChange(base.ships, patch.ships) } : patch;
}

/** A null inside a value can't be told apart from "delete" in a merge patch, so the editor refuses them. */
export function findNull(value: Json, path = ''): string | null {
  if (value === null) return path || '(top level)';
  if (typeof value !== 'object') return null;
  for (const [k, v] of Object.entries(value)) {
    const hit = findNull(v, Array.isArray(value) ? `${path}[${k}]` : path ? `${path}.${k}` : k);
    if (hit) return hit;
  }
  return null;
}

/** Wrap a readJson(path) so saved tweaks (path -> patch) are applied on top of what it returns. */
export function tweakedReadJson(readJson: ReadJson, files: TweakFiles | null | undefined): ReadJson {
  return async (path) => {
    const patch = files?.[path];
    if (patch === undefined) return readJson(path);
    let base;
    try {
      base = await readJson(path);
    } catch (e) {
      if (e instanceof DownloadError || /not valid JSON/.test((e as Error).message)) throw e;
      base = {}; // a file that only exists as a tweak, e.g. a new ship
    }
    return applyTweak(path, base, patch); // (loadConfig checks the result)
  };
}

/** How many of these files are about the fight itself (its rules, ships, teams or gauntlet), not only one player's controls, sound or connection, or the campaign, of which other fights only have the countdown, and the gauntlet the signatures and grafts. */
export const countFightFiles = (files: TweakFiles = {}): number =>
  Object.entries(files).filter(([path, patch]) => /^config\/(game\.json|teams\.json|gauntlet\.json|ships\/.*)$/.test(path)
    || (path === 'config/campaign.json' && isObj(patch) && ('signatures' in patch || (isObj(patch.blueprints) && 'grafts' in patch.blueprints)))).length;

/** Do these change what a mission of the melee, or a goal of two teams, goes by (missionRules, goalRules)? No other fight outside the campaign does. */
export function tweaksMissions(files: TweakFiles = {}): boolean {
  const patch = files['config/campaign.json'];
  return isObj(patch) && ['missions', 'flagship', 'wards', 'goals', 'tugs', 'convoys'].some((field) => field in patch);
}

export const MAX_TWEAKS_BYTES = 512 * 1024;
/** Each file is fetched and checked on its own: more than this is no real mod, only a long wait. */
const MAX_TWEAKED_FILES = 400;

/** Tweaks from outside (an import, an online host): only config files, as objects, of a sane size. Throws if not. */
export function checkTweakFiles(files: unknown): TweakFiles {
  if (!isObj(files)) throw new Error('Tweaks must be an object of files.');
  if (Object.keys(files).length > MAX_TWEAKED_FILES) throw new Error(`Those tweaks change more than ${MAX_TWEAKED_FILES} files.`);
  for (const [path, patch] of Object.entries(files)) {
    if (!/^config\/(?:[\w-]+\/)?[\w-]+\.json$/.test(path)) throw new Error(`Unexpected file in tweaks: ${String(path).slice(0, 80)}`);
    if (!isObj(patch)) throw new Error(`Tweaks for ${path} must be an object.`);
  }
  if (JSON.stringify(files).length > MAX_TWEAKS_BYTES) throw new Error('Those tweaks are too big.');
  return files;
}

/** Wrap a whole set of tweaks in the format Export writes and Import reads (and localStorage holds). */
export function exportTweaks(files: TweakFiles, configVersion = CONFIG_VERSION) {
  return { format: TWEAKS_FORMAT, version: TWEAKS_VERSION, configVersion, files: structuredClone(files) };
}

/**
 * Read an exported tweak file, updated to the current config format.
 * Throws a readable error if it isn't one.
 */
export function parseTweaks(text: string, migrations?: Migration[]): { files: TweakFiles; warnings: string[] } {
  let data: Json;
  try { data = JSON.parse(text); } catch (e) { throw new Error(`That file is not valid JSON: ${(e as Error).message}`); }
  const ours = isObj(data) && data.format === TWEAKS_FORMAT;
  if (ours && data.version > TWEAKS_VERSION) throw new Error('Those tweaks were saved by a newer version of the game.');
  if (!ours || !isObj(data.files)) throw new Error('That file is not a Star Melee tweaks export.');
  checkTweakFiles(data.files);
  // (Whoever made the file set these for themselves, so they don't change the player's own.)
  const { 'config/controls.json': keys, ...files } = data.files;
  const m = migrateTweaks(files, data.configVersion ?? 1, migrations);
  if (m.newer) throw new Error('Those tweaks were made for a newer version of the game.');
  const settings = [
    ...(Object.keys(m.settings).length ? ['The arcs around ships, the gravity rings, the way-out arrow and the jokes about crashes are switched on and off on the Settings page now, which these leave as it is.'] : []),
    ...(keys ? ['The keys are picked on the Settings page now, which these leave as it is.'] : []),
  ];
  return { files: m.files, warnings: [...m.warnings, ...settings] };
}

/** The parts of localStorage TweakStore uses. */
export type TweakStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** Saved tweaks in localStorage (or any object with getItem / setItem / removeItem). */
export class TweakStore {
  /** Null when the browser blocks saved data: there are no saved tweaks, and saving some throws. */
  storage: TweakStorage | null;
  key: string;
  migrations: Migration[] | undefined;
  configVersion: number;
  /** What the last load() had to drop while updating old tweaks. */
  warnings: string[] = [];
  /** What the last load() found in old tweaks that is the player's own setting now (src/settings.ts). */
  settings: Partial<Settings> = {};
  /** The saved tweaks were made by a newer build: leave them alone. */
  newer = false;

  constructor(storage: TweakStorage | null = browserStorage(), key = TWEAKS_KEY, migrations: Migration[] | undefined = undefined) {
    this.storage = storage;
    this.key = key;
    this.migrations = migrations;
    this.configVersion = migrations ? 1 + migrations.length : CONFIG_VERSION;
  }

  /**
   * path -> merge patch, in the current config format. Empty if nothing is saved or
   * storage is unavailable. Old tweaks are migrated and saved back (if there is room: otherwise they are migrated again next time).
   */
  load(): TweakFiles {
    let data: Json;
    try {
      const raw = this.storage?.getItem(this.key);
      data = raw ? JSON.parse(raw) : null;
    } catch {
      data = null;
    }
    const newerFormat = data?.version > TWEAKS_VERSION; // (then who knows how the rest is laid out)
    if (!isObj(data?.files) && !newerFormat) { this.warnings = []; this.settings = {}; this.newer = false; return {}; }
    const m = migrateTweaks(data.files, newerFormat ? Number.MAX_SAFE_INTEGER : data.configVersion ?? 1, this.migrations);
    this.warnings = m.warnings;
    this.settings = m.settings;
    this.newer = !!m.newer;
    if (m.changed) { try { this.save(m.files); } catch { /* the old ones are still there */ } }
    return m.files;
  }

  /** Throws a readable error if the browser won't keep them. */
  save(files: TweakFiles): void {
    if (!Object.keys(files).length) { this.clear(); return; }
    try {
      keepIn(this.storage, this.key, JSON.stringify(exportTweaks(files, this.configVersion)));
    } catch (e) {
      if (e instanceof BlockedError) throw new Error('This browser is set to block saved data, so your tweaks could not be saved. Allow it for this site, then try again.');
      throw new Error(`The browser would not save your tweaks: ${(e as Error).message}`);
    }
  }

  clear() { this.storage?.removeItem(this.key); }
}
