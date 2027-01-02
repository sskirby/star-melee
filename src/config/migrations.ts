// Keeps players' saved config tweaks working when the config file format changes.
//
// Saved and exported tweaks are stamped with CONFIG_VERSION. When the game loads
// tweaks from an older version, it runs every migration newer than that, in
// order, then saves the result with the current version. A tweak a migration
// can't carry over is dropped and the player sees a warning saying which. Tweaks
// from before FIRST_VERSION are all dropped, with a warning too.
//
// When you rename, move or remove a config field (or a file), add one entry to
// the END of MIGRATIONS. That bumps CONFIG_VERSION by itself. Never edit or
// reorder an entry once it has shipped: someone's browser may still need it.
//
//   {
//     note: 'planet.colours is now planet.colors',
//     run: (m) => {
//       m.rename('config/game.json', 'planet.colours', 'planet.colors');
//       m.move('config/game.json', 'ai', 'config/ai.json', '');           // a whole section to its own file
//       m.transform('config/ships/*.json', 'turnRate', (deg) => deg / 2);  // units changed
//       m.drop('config/ships/*.json', 'energy.overcharge', 'overcharge was removed');
//       m.remove('config/ships/*.json', 'note');                          // the same, without telling the player
//       m.renameFile('config/ships/old_id.json', 'config/ships/new_id.json');
//     },
//   },
//
// Field paths are dotted ('energy.max'); '' is the whole file. File paths may use
// one '*' ('config/ships/*.json'). Steps that find nothing to change do nothing.
// A list of NAMED_LISTS (list-tweaks.ts) is in a tweak by the names of its entries
// ('quests.list.entries.<id>.turns'), or whole if somebody wrote the tweak by hand.
// To rename an entry, `transform` the list: its old name is also in `order`, and in
// the entry itself if that says it: one of the player's own, always.

import type { Json, TweakFiles } from './types.ts';
import { isObject, lookUp } from '../maths/util.ts';

/** One config format change, as in the example above. */
export interface Migration {
  note: string;
  run(m: Migrator): void;
}

/** The oldest format that can still be brought up to date. Tweaks from before it are removed. */
export const FIRST_VERSION = 59;

/** Where a ship's file has an ability, or a change to one. */
const ABILITIES_OF_A_SHIP = ['primary', 'secondary', 'signature.change.primary', 'signature.change.secondary'];

/** This name for a sound, with as many underscores behind it as it takes to be new. */
function unusedSoundName(m: Migrator, name: string): string {
  const { sounds } = m.files['config/sound.json'] ?? {};
  return isObj(sounds) && Object.hasOwn(sounds, name) ? unusedSoundName(m, `${name}_`) : name;
}

/** Give a sound another name, also wherever a tweak plays it: at an event, by an ability, and as the start of a loop. */
function renameSound(m: Migrator, from: string, to: string): void {
  const renamed = (sound: Json): Json => (sound === from ? to : sound);
  const ofEach = (change: (value: Json) => Json) => (all: Json) =>
    isObj(all) ? Object.fromEntries(Object.entries(all).map(([key, value]) => [key, change(value)])) : all;
  m.rename('config/sound.json', `sounds.${from}`, `sounds.${to}`);
  m.transform('config/sound.json', 'events', ofEach(renamed));
  m.transform(
    'config/sound.json',
    'sounds',
    ofEach((recipe) => (isObj(recipe) && recipe.start ? { ...recipe, start: renamed(recipe.start) } : recipe)),
  );
  for (const ability of ABILITIES_OF_A_SHIP) m.transform('config/ships/*.json', `${ability}.sound`, renamed);
}

export const MIGRATIONS: Migration[] = [
  // FIRST_VERSION is the format of 2 January 2027, the first with lists by name (list-tweaks.ts). Add migrations below this line.
  {
    note: 'hulls are named after their shape',
    run: (m) => {
      const names: Record<string, string> = {
        thargoid: 'petals',
        protoss: 'crest',
        heighliner: 'cylinder',
        covenant: 'lantern',
        asgard: 'hammerhead',
        reaver: 'hulk',
        culture: 'pebble',
        andromeda: 'rings',
        valkyrie: 'swingwing',
        improbable: 'egg',
        lightjet: 'neon',
      };
      m.transform('config/ships/*.json', 'model.type', (type) =>
        typeof type === 'string' ? (lookUp(names, type) ?? type) : type,
      );
    },
  },
  {
    note: 'the beam look "phaser" is "sheathed", and the sounds "klaw" and "klawHit" are "claw" and "clawHit"',
    run: (m) => {
      for (const ability of ABILITIES_OF_A_SHIP)
        m.transform('config/ships/*.json', `${ability}.look`, (look) => (look === 'phaser' ? 'sheathed' : look));
      for (const name of ['claw', 'clawHit']) renameSound(m, name, unusedSoundName(m, `my_${name}`)); // (the player's own: the game had none by these names)
      renameSound(m, 'klaw', 'claw');
      renameSound(m, 'klawHit', 'clawHit');
    },
  },
  {
    note: 'ships no longer say what inspired them',
    run: (m) => m.remove('config/ships/*.json', 'inspiration'), // (a copy of a ship of the game's has it too, so its player may never have seen it)
  },
];

export const CONFIG_VERSION = FIRST_VERSION + MIGRATIONS.length;

export interface MigrateResult {
  files: TweakFiles;
  version: number;
  warnings: string[];
  changed: boolean;
  /** Made by a newer build than this one. */
  newer?: boolean;
  /** Made before FIRST_VERSION, or without saying a version. */
  older?: boolean;
}

/** Bring tweaks saved at `version` up to the current format. */
export function migrateTweaks(
  files: TweakFiles | null | undefined,
  version: unknown,
  migrations = MIGRATIONS,
): MigrateResult {
  const current = FIRST_VERSION + migrations.length;
  const warnings: string[] = [];
  if (!isVersion(version) || version < FIRST_VERSION) return tooOld(current);
  if (version > current) {
    return {
      files: {},
      version: current,
      warnings: [
        'Your saved config tweaks come from a newer version of the game, so they are off. Reload once the game updates.',
      ],
      changed: false,
      newer: true,
    };
  }
  const out = structuredClone(files ?? {});
  for (let v = version; v < current; v++) {
    const step = migrations[v - FIRST_VERSION];
    try {
      const m = new Migrator(out, (w) => warnings.push(w));
      step.run(m);
    } catch (e) {
      // A migration that can't cope with what it found: drop everything rather than load a half-converted mess.
      return {
        files: {},
        version: current,
        warnings: [
          `Your config tweaks couldn't be updated to the new config format (${step.note}: ${(e as Error).message}), so they were removed.`,
        ],
        changed: true,
      };
    }
  }
  return { files: out, version: current, warnings, changed: version !== current };
}

/** A whole number? What is saved, imported or sent can say anything. */
const isVersion = (version: unknown): version is number => Number.isInteger(version);

/** Nothing is left of tweaks from before FIRST_VERSION, or that don't say their version. */
const tooOld = (current: number): MigrateResult => ({
  files: {},
  version: current,
  warnings: [
    "Your saved config tweaks were made for an older version of the game, which this one can't read, so they no longer count.",
  ],
  changed: true,
  older: true,
});

/** The helper a migration's run() gets. It edits `files` (path -> merge patch) in place. */
export class Migrator {
  files: TweakFiles;
  warn: (message: string) => void;

  constructor(files: TweakFiles, warn: (message: string) => void) {
    this.files = files;
    this.warn = warn;
  }

  paths(pattern: string): string[] {
    return Object.keys(this.files).filter(matcher(pattern));
  }

  /** Move a field from one place to another (in this file, or another with move()). */
  rename(pattern: string, from: string, to: string): void {
    for (const path of this.paths(pattern)) this.moveOne(path, from, path, to);
  }

  /** Move a field to another file. A '*' in toFile is filled with what it matched in fromPattern. */
  move(fromPattern: string, from: string, toFile: string, to: string): void {
    const [a, b] = fromPattern.split('*');
    for (const path of this.paths(fromPattern)) {
      const star = b === undefined ? '' : path.slice(a.length, path.length - b.length);
      this.moveOne(path, from, toFile.replace('*', star), to);
    }
  }

  moveOne(fromFile: string, from: string, toFile: string, to: string): void {
    const src = this.files[fromFile];
    const value = from ? takeAt(src, split(from)) : src;
    if (value === undefined) return;
    if (!from || (isObj(src) && !Object.keys(src).length)) delete this.files[fromFile];
    if (!to) {
      this.files[toFile] = value;
      return;
    }
    if (!isObj(this.files[toFile])) this.files[toFile] = {};
    putAt(this.files[toFile], split(to), value);
  }

  /** Change a tweaked value, e.g. for new units. fn gets the old value and returns the new one. */
  transform(pattern: string, field: string, fn: (value: Json) => Json): void {
    for (const path of this.paths(pattern)) {
      const keys = split(field);
      const v = keys.length ? getAt(this.files[path], keys) : this.files[path];
      if (v === undefined || v === null) continue;
      if (keys.length) putAt(this.files[path], keys, fn(v));
      else this.files[path] = fn(v);
    }
  }

  /** Throw away a tweak that has nowhere to go, and tell the player why. */
  drop(pattern: string, field: string, why: string): void {
    for (const path of this.remove(pattern, field))
      this.warn(`Dropped your tweak to ${field ? `${field} in ` : ''}${path}: ${why}.`);
  }

  /** Throw away what no player would miss, without a word. Says which files had it. */
  remove(pattern: string, field: string): string[] {
    return this.paths(pattern).filter((path) => {
      const keys = split(field);
      const v = keys.length ? takeAt(this.files[path], keys) : this.files[path];
      if (v === undefined) return false;
      if (!keys.length || !Object.keys(this.files[path]).length) delete this.files[path];
      return true;
    });
  }

  renameFile(from: string, to: string): void {
    if (!(from in this.files)) return;
    this.files[to] = this.files[from];
    delete this.files[from];
  }
}

/** Is it a plain object? What it holds can be anything of JSON. */
const isObj: (v: unknown) => v is Record<string, Json> = isObject;
const split = (field: string): string[] => (field ? field.split('.') : []);

function getAt(obj: Json, keys: string[]): Json {
  let o = obj;
  for (const k of keys) {
    if (!isObj(o) || !(k in o)) return undefined;
    o = o[k];
  }
  return o;
}

/** Remove a field and any objects it leaves empty. Returns the removed value. */
function takeAt(obj: Json, keys: string[]): Json {
  if (!keys.length) return undefined;
  const [k, ...rest] = keys;
  if (!isObj(obj) || !(k in obj)) return undefined;
  if (!rest.length) {
    const v = obj[k];
    delete obj[k];
    return v;
  }
  const v = takeAt(obj[k], rest);
  if (isObj(obj[k]) && !Object.keys(obj[k]).length) delete obj[k];
  return v;
}

function putAt(obj: Json, keys: string[], value: Json): void {
  let o = obj;
  keys.slice(0, -1).forEach((k) => {
    if (!isObj(o[k])) o[k] = {};
    o = o[k];
  });
  o[keys.at(-1)!] = value;
}

function matcher(pattern: string): (path: string) => boolean {
  const [a, b] = pattern.split('*');
  return b === undefined
    ? (p: string) => p === pattern
    : (p: string) => p.length >= a.length + b.length && p.startsWith(a) && p.endsWith(b);
}
