// Player tweaks to the config files, saved in the browser.
//
// A tweak is stored as a JSON Merge Patch (RFC 7386) against the file the
// game ships with: only the fields that changed, with null meaning "removed".
// So a saved tweak keeps working, and keeps picking up everything else,
// when the game's own config files change later. Arrays are replaced whole,
// but for the ship list, whose tweak says which ships were added and removed.
// A tweak for a file the game doesn't have (a new ship) is the whole file.
//
// Tweaks carry the config format version they were made with; migrations.ts
// updates old ones when the format changes.
//
// Nothing in here touches the DOM, so it also runs under Node for the tests.

import { CONFIG_VERSION, migrateTweaks, type Migration, type MovedSettings } from './migrations.ts';
import { diffPatch, mergePatch, sameJson } from './merge-patch.ts';
import { fillIn, kindOf } from './schema.ts';
import { BlockedError, browserStorage, keepIn } from '../browser/storage.ts';
import type { Json, ReadJson, TweakFiles } from './types.ts';
import { isObject } from '../maths/util.ts';

export const TWEAKS_KEY = 'starMelee.tweaks';
export const TWEAKS_FORMAT = 'star-melee-tweaks';
/** What files exported before 2026-12-31 say instead, when the game had another name. Players still have them. */
const OLD_TWEAKS_FORMAT = 'kirby-melee-tweaks';
export const TWEAKS_VERSION = 1;

export const SHIP_LIST = 'config/ships/index.json';

/**
 * What a tweak to the ship list keeps in place of the list, so that ships the game gets later still show up.
 * `order`: every ship of the list as it was saved, if they were moved about. A ship that isn't in it comes last.
 */
export interface ShipListChange {
  added?: string[];
  removed?: string[];
  order?: string[];
}

function changeShips(shipped: string[], { added = [], removed = [], order = [] }: ShipListChange): string[] {
  const gone = new Set(removed),
    place = new Map(order.map((id, i) => [id, i]));
  const at = (id: string) => place.get(id) ?? place.size;
  return [...new Set([...shipped, ...added])].filter((id) => !gone.has(id)).sort((a, b) => at(a) - at(b));
}

/** The config file at `path`, `base` as the game ships it, with this tweak. A setting the game needs that the tweak removes is put back. */
export function applyTweak(path: string, base: Json, patch: Json): Json {
  const kind = kindOf(path),
    file = kind === 'shipList' ? patchShipList(base, patch) : mergePatch(base, patch);
  return kind ? fillIn(kind, file, base) : file;
}

/** The ship list with this tweak. (A list, as in tweaks written by hand, takes the place of the whole list. Any other object does too, and is refused.) */
function patchShipList(base: Json, patch: Json): Json {
  if (!isObject(patch) || !isShipListChange(patch.ships)) return mergePatch(base, patch);
  return {
    ...mergePatch(base, { ...patch, ships: undefined }),
    ships: changeShips(Array.isArray(base?.ships) ? base.ships : [], patch.ships),
  };
}

/** Whether it says what to do to the ship list, and nothing else: a slip in one written by hand must not go unnoticed. */
export const isShipListChange = (v: Json): v is ShipListChange =>
  isObject(v) &&
  Object.entries(v).every(([key, ids]) => ['added', 'removed', 'order'].includes(key) && Array.isArray(ids));

/** The tweak that turns the config file at `path`, `base` as the game ships it, into `edited` (undefined if it needs none). */
export function tweakFor(path: string, base: Json, edited: Json): Json {
  const kind = kindOf(path);
  const patch = diffPatch(base, kind ? fillIn(kind, edited, base) : edited);
  // (A ship that is in the list twice is a mistake to point out: the list is kept as it is.)
  const ships =
    kind === 'shipList' &&
    Array.isArray(base?.ships) &&
    Array.isArray(patch?.ships) &&
    new Set(patch.ships).size === patch.ships.length;
  return ships ? { ...patch, ships: shipChange(base.ships, patch.ships) } : patch;
}

/** What was done to the ship list `shipped` to make it `ships`. */
function shipChange(shipped: string[], ships: string[]): ShipListChange {
  const was = new Set(shipped),
    is = new Set(ships);
  const added = ships.filter((id) => !was.has(id)),
    removed = shipped.filter((id) => !is.has(id));
  const change = { ...(added.length && { added }), ...(removed.length && { removed }) };
  return sameJson(changeShips(shipped, change), ships) ? change : { ...change, order: [...ships] };
}

/** A null inside a value can't be told apart from "delete" in a merge patch, so the editor refuses them. */
export function findNull(value: Json, path = ''): string | null {
  if (value === null) return path || '(top level)';
  if (typeof value !== 'object') return null;
  for (const [k, v] of Object.entries(value)) {
    const key = path ? `.${k}` : k;
    const hit = findNull(v, path + (Array.isArray(value) ? `[${k}]` : key));
    if (hit) return hit;
  }
  return null;
}

/** Wrap a readJson(path) so saved tweaks (path -> patch) are applied on top of what it returns. */
export function tweakedReadJson(readJson: ReadJson, files: TweakFiles | null | undefined): ReadJson {
  return (path) => {
    const patch = files?.[path];
    if (patch === undefined) return readJson(path);
    let base;
    try {
      base = readJson(path);
    } catch {
      base = {}; // a file that only exists as a tweak, e.g. a new ship
    }
    return applyTweak(path, base, patch); // (loadConfig checks the result)
  };
}

/** How many of these files are about the fight itself (its rules, ships, teams or gauntlet), not only one player's controls, sound or connection, or the campaign, of which other fights only have the countdown, and the gauntlet the grafts, or the missions (tweaksMissions, tweaksCampaign). */
export const countFightFiles = (files: TweakFiles = {}): number =>
  Object.entries(files).filter(
    ([path, patch]) =>
      /^config\/(game\.json|teams\.json|gauntlet\.json|ships\/.*)$/.test(path) ||
      (path === 'config/campaign.json' &&
        isObject(patch) &&
        isObject(patch.blueprints) &&
        'grafts' in patch.blueprints),
  ).length;

/** Do these change what a mission of the melee, or a goal of two teams, goes by (missionRules, goalRules)? No other fight outside the campaign does. */
export function tweaksMissions(files: TweakFiles = {}): boolean {
  const campaign = files['config/campaign.json'];
  return 'config/missions.json' in files || (isObject(campaign) && 'flagship' in campaign);
}

/** Do these change what a campaign goes by (campaignRules)? The missions and goals of the melee are none of its business. */
export function tweaksCampaign(files: TweakFiles = {}): boolean {
  const missions = files['config/missions.json'];
  return (
    !!files['config/campaign.json'] ||
    (isObject(missions) && ['convoys', 'tugs', 'wards'].some((field) => field in missions))
  );
}

/** The tweaks that count for one player alone, whatever the online host's are. */
export const ownFiles = (files: TweakFiles = {}): TweakFiles =>
  Object.fromEntries(Object.entries(files).filter(([path]) => /^config\/(sound|net|controls)\.json$/.test(path)));

/**
 * The names of the fields that these change, for the reports, such as `game.physics.gravity`. A name that the game doesn't
 * have is the player's own, and is left out for "new": that of a ship or a sound they added.
 */
export function tweakedFields(files: TweakFiles = {}, readJson: ReadJson): string[] {
  const under = (patch: Json, base: Json, name: string): string[] =>
    !isObject(patch) || !isObject(base)
      ? [name]
      : Object.entries(patch).flatMap(([key, inside]) =>
          Object.hasOwn(base, key) ? under(inside, base[key], `${name}.${key}`) : [`${name}.new`],
        );
  const names = Object.entries(files).flatMap(([path, patch]) => {
    let base: Json;
    try {
      base = readJson(path);
    } catch {
      return ['ships/new'];
    }
    return under(patch, base, path.replace(/^config\//, '').replace(/\.json$/, ''));
  });
  return [...new Set(names)];
}

export const MAX_TWEAKS_BYTES = 512 * 1024;
/** Each file is checked on its own: more than this is no real mod, only a long wait. */
const MAX_TWEAKED_FILES = 400;

/** Tweaks from outside (an import, an online host): only config files, as objects, of a sane size. Throws if not. */
export function checkTweakFiles(files: unknown): TweakFiles {
  if (!isObject(files)) throw new Error('Tweaks must be an object of files.');
  if (Object.keys(files).length > MAX_TWEAKED_FILES)
    throw new Error(`Those tweaks change more than ${MAX_TWEAKED_FILES} files.`);
  for (const [path, patch] of Object.entries(files)) {
    if (!/^config\/(?:[\w-]+\/)?[\w-]+\.json$/.test(path))
      throw new Error(`Unexpected file in tweaks: ${String(path).slice(0, 80)}`);
    if (!isObject(patch)) throw new Error(`Tweaks for ${path} must be an object.`);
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
  const { files: all, configVersion } = readExport(text);
  // (Whoever made the file set these for themselves, so they don't change the player's own.)
  const { 'config/controls.json': keys, ...files } = checkTweakFiles(all);
  const m = migrateTweaks(files, configVersion ?? 1, migrations);
  if (m.newer) throw new Error('Those tweaks were made for a newer version of the game.');
  const warnings = [...m.warnings];
  if (Object.keys(m.settings).length)
    warnings.push(
      'The arcs around ships, the gravity rings, the way-out arrow and the jokes about crashes are switched on and off on the Settings page now, which these leave as it is.',
    );
  if (keys) warnings.push('The keys are picked on the Settings page now, which these leave as it is.');
  return { files: m.files, warnings };
}

/** What is in an exported tweak file. Throws if that is no such file, or one of a newer game. */
function readExport(text: string): Record<string, Json> {
  let data: Json;
  try {
    data = JSON.parse(text);
  } catch (e) {
    throw new Error(`That file is not valid JSON: ${(e as Error).message}`);
  }
  const ours = isObject(data) && (data.format === TWEAKS_FORMAT || data.format === OLD_TWEAKS_FORMAT);
  if (ours && data.version > TWEAKS_VERSION) throw new Error('Those tweaks were saved by a newer version of the game.');
  if (!ours || !isObject(data.files)) throw new Error('That file is not a Star Melee tweaks export.');
  return data;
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
  /** What the last load() found in old tweaks that is the player's own setting now (src/settings/settings.ts). */
  settings: MovedSettings = {};
  /** The saved tweaks were made by a newer build: leave them alone. */
  newer = false;

  constructor(
    storage: TweakStorage | null = browserStorage(),
    key = TWEAKS_KEY,
    migrations: Migration[] | undefined = undefined,
  ) {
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
    const data = this.read();
    const newerFormat = data?.version > TWEAKS_VERSION; // (then who knows how the rest is laid out)
    if (!isObject(data?.files) && !newerFormat) {
      this.warnings = [];
      this.settings = {};
      this.newer = false;
      return {};
    }
    const m = migrateTweaks(
      data.files,
      newerFormat ? Number.MAX_SAFE_INTEGER : (data.configVersion ?? 1),
      this.migrations,
    );
    this.warnings = m.warnings;
    this.settings = m.settings;
    this.newer = !!m.newer;
    if (m.changed) this.saveIfItFits(m.files);
    return m.files;
  }

  /** What is in the storage, as it is. Null if that is nothing, or can't be read. */
  private read(): Json {
    try {
      const raw = this.storage?.getItem(this.key);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  private saveIfItFits(files: TweakFiles): void {
    try {
      this.save(files);
    } catch {
      /* the old ones are still there */
    }
  }

  /** Throws a readable error if the browser won't keep them. */
  save(files: TweakFiles): void {
    if (!Object.keys(files).length) {
      this.clear();
      return;
    }
    try {
      keepIn(this.storage, this.key, JSON.stringify(exportTweaks(files, this.configVersion)));
    } catch (e) {
      if (e instanceof BlockedError)
        throw new Error(
          'This browser is set to block saved data, so your tweaks could not be saved. Allow it for this site, then try again.',
        );
      throw new Error(`The browser would not save your tweaks: ${(e as Error).message}`);
    }
  }

  clear() {
    this.storage?.removeItem(this.key);
  }
}
