// Checks a config file before the game uses it. Config can come from places a
// player doesn't control (an imported tweaks file, an online host's tweaks), so
// each file must match its JSON schema: every setting the game needs is there, and each
// has a type and a value the game can work with. Anything else is refused with an error
// naming the field. (HTML is escaped as well; this is the first wall.)
//
// The schemas in schemas/ are made from the types in src/config/types.ts (with campaign-types.ts and mission-types.ts), src/config/abilities/
// and src/config/sound-recipe.ts by `mise run docs` (tools/config-schemas.ts). This is a small checker for
// the part of JSON Schema they use, rather than a library, for errors a player can act on.

import campaign from '../../schemas/campaign.json' with { type: 'json' };
import controls from '../../schemas/controls.json' with { type: 'json' };
import game from '../../schemas/game.json' with { type: 'json' };
import gauntlet from '../../schemas/gauntlet.json' with { type: 'json' };
import missions from '../../schemas/missions.json' with { type: 'json' };
import net from '../../schemas/net.json' with { type: 'json' };
import ship from '../../schemas/ship.json' with { type: 'json' };
import shipList from '../../schemas/ship-list.json' with { type: 'json' };
import sound from '../../schemas/sound.json' with { type: 'json' };
import teams from '../../schemas/teams.json' with { type: 'json' };
import { isObject } from '../maths/util.ts';

/** The JSON Schema keywords the checker knows. unit/src/config/schema.test.ts fails if a schema uses another. */
export interface Schema {
  $schema?: string;
  $ref?: string;
  definitions?: Record<string, Schema>;
  description?: string;
  type?: string;
  const?: unknown;
  enum?: unknown[];
  anyOf?: Schema[];
  properties?: Record<string, Schema>;
  patternProperties?: Record<string, Schema>;
  additionalProperties?: Schema | false;
  required?: string[];
  minProperties?: number;
  items?: Schema;
  minItems?: number;
  maxItems?: number;
  uniqueItems?: boolean;
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number;
  exclusiveMaximum?: number;
  pattern?: string;
}

const SCHEMAS = {
  campaign,
  controls,
  game,
  gauntlet,
  missions,
  net,
  ship,
  shipList,
  sound,
  teams,
} as unknown as Record<ConfigFileKind, Schema>;
export type ConfigFileKind =
  'campaign' | 'controls' | 'game' | 'gauntlet' | 'missions' | 'net' | 'ship' | 'shipList' | 'sound' | 'teams';

/** Which kind of config file is at this path, if any. */
export function kindOf(path: string): ConfigFileKind | undefined {
  const [, folder, name] = /^config\/(ships\/)?([\w-]+)\.json$/.exec(path) ?? [];
  if (folder) return name === 'index' ? 'shipList' : 'ship';
  return (['campaign', 'controls', 'game', 'gauntlet', 'missions', 'net', 'sound', 'teams'] as const).find(
    (kind) => kind === name,
  );
}

/** What a string of each of these types should look like, for the error message. */
const LOOKS_LIKE: Record<string, string> = {
  Color: 'a color like #ff8800',
  KeyCode: 'a key code like "KeyW"',
  ShipId: 'a ship id made of letters, digits, _ or -',
};
const MAX_STRING = 2000;
/** Sums done with bigger numbers than this overflow, and then ships and shots have no position any more. */
const MAX_NUMBER = 1e30;

/** Something wrong with a config file. */
export interface Problem {
  /** 'config/game.json: arena.width' */
  where: string;
  message: string;
  /** The game can be played all the same: a setting it doesn't know, which it ignores, or a key that does two things. */
  harmless?: boolean;
  /** The part of `message` that quotes text someone typed: left out of error reports. */
  typed?: string;
  /** The names in `where` that someone made up, such as a sound's, from the outside in: left out of error reports too. */
  named?: string[];
}

/** A config value the game refuses (as opposed to a file that's simply missing). */
export class ConfigError extends Error {
  /** The message without the text people typed, for error reports. */
  readonly report: string;
  constructor(message: string, report = message) {
    super(message);
    this.report = report;
  }
}

/** A problem as error reports tell it: what was typed is left out. */
export function withoutTyped(p: Problem): Problem {
  let { where, message } = p;
  if (p.typed !== undefined) {
    const at = message.lastIndexOf(p.typed); // the value comes last, after words that it could match
    message = `${message.slice(0, at)}(typed text)${message.slice(at + p.typed.length)}`;
  }
  message = message.replace(/^(is |\()".*"(?=[,)])/s, '$1(typed text)'); // an id or a name (src/config/config.ts)
  for (const name of p.named ?? []) where = withoutName(where, name);
  return { ...p, where, message };
}

/** 'config/sound.json: sounds.(name).volume', for 'config/sound.json: sounds.boom.volume' and "boom". */
function withoutName(where: string, name: string): string {
  const start = where.indexOf(': ') + 2; // past the file's path, which has dots of its own
  const path = `.${where.slice(start)}`,
    i = Math.max(...['.', '['].map((after) => `${path}.`.indexOf(`.${name}${after}`)));
  if (i < 0) return where;
  return `${where.slice(0, start)}${`${path.slice(0, i + 1)}(name)${path.slice(i + 1 + name.length)}`.slice(1)}`;
}

/** 'config/game.json: arena.width must be a number, not "wide"' */
export const problemText = ({ where, message }: Problem): string => `${where} ${message}`;

const MOST_LISTED = 3;
/** The checker looks no further once a file has this many serious problems, and notes no more harmless ones than this. */
const MOST_FOUND = 100;

/** 'config/game.json: arena.width must be a number, not "wide"', for the first few problems. */
export function describeProblems(problems: Problem[], most = MOST_LISTED): string {
  const more = problems.length - most;
  return problems.slice(0, most).map(problemText).join('\n') + (more > 0 ? `\n(and ${more} more)` : '');
}

type Obj = Record<string, unknown>;

/** A value, as short as an error message needs it. */
export function show(v: unknown): string {
  if (Array.isArray(v)) return `a list of ${v.length}`;
  if (isObject(v)) return 'an object';
  const text = JSON.stringify(v) ?? String(v);
  return short(text);
}

const short = (text: string): string => (text.length > 40 ? `${text.slice(0, 40)}...` : text);

const TYPES: Record<string, { is: (v: unknown) => boolean; name: string }> = {
  number: { is: Number.isFinite, name: 'a number' },
  integer: { is: Number.isInteger, name: 'a whole number' },
  string: { is: (v) => typeof v === 'string', name: 'text' },
  boolean: { is: (v) => typeof v === 'boolean', name: 'true or false' },
  array: { is: Array.isArray, name: 'a list' },
  object: { is: isObject, name: 'an object' },
};

/** Everything wrong with a config file's contents, before defaults are filled in. */
export function checkFile(kind: ConfigFileKind, value: unknown, file: string): Problem[] {
  return checkValue(value, SCHEMAS[kind], file);
}

export function checkValue(value: unknown, root: Schema, file: string): Problem[] {
  const check = new FileCheck(root, file);
  check.visit(value, root, '');
  return check.problems;
}

/** One check of a file against its schema: each value, and then all that is in it. */
class FileCheck {
  readonly problems: Problem[] = [];
  /** How many of each kind there are: enough is enough. */
  private readonly found = { serious: 0, harmless: 0 };
  /** The made-up names we are inside (additionalProperties). */
  private readonly named: string[] = [];
  private readonly root: Schema;
  private readonly file: string;

  constructor(root: Schema, file: string) {
    this.root = root;
    this.file = file;
  }

  /** Check the value `at` this path, '' for the whole file. */
  visit(v: unknown, from: Schema, at: string): void {
    if (this.found.serious >= MOST_FOUND) return;
    const { schema: s, name } = resolve(from, this.root);
    if (s.anyOf) this.checkChoice(v, s.anyOf, at);
    else if (!isAllowed(v, s)) this.refuse(at, `must be ${expected(s, this.root)}, not ${show(v)}`, v);
    else if (typeof v === 'number') this.checkNumber(v, s, at);
    else if (typeof v === 'string') this.checkText(v, s, name, at);
    else if (Array.isArray(v)) this.checkList(v, s, name, at);
    else if (isObject(v) && s.type === 'object') this.checkObject(v, s, at);
  }

  /** Something the game can't be played with. `quoted`: a value `message` shows, which reports leave out if it is text. */
  private refuse(at: string, message: string, quoted?: unknown): void {
    if (this.found.serious++ < MOST_FOUND)
      this.problems.push({
        ...this.problem(at, message),
        ...(typeof quoted === 'string' && { typed: show(quoted) }),
        ...this.inside(),
      });
  }

  /** Something the game can be played with all the same. */
  private note(at: string, message: string): void {
    if (this.found.harmless++ < MOST_FOUND)
      this.problems.push({ ...this.problem(at, message), harmless: true, ...this.inside() });
  }

  private problem(at: string, message: string): Problem {
    return { where: `${this.file}:${at && ` ${at}`}`, message };
  }

  private inside(): Pick<Problem, 'named'> {
    return this.named.length ? { named: [...this.named] } : {};
  }

  private checkChoice(v: unknown, choices: Schema[], at: string): void {
    const choice = pick(v, choices, this.root),
      types = choices.map((c) => typeOf(c, this.root));
    if (choice) this.visit(v, choice, at);
    else if (!isObject(v) || types.includes(undefined))
      this.refuse(at, `must be ${oneOf(choices.map((c) => expected(c, this.root)))}, not ${show(v)}`, v);
    else if (v.type === undefined) this.refuse(`${at}.type`, 'is missing, and the game needs it');
    else this.refuse(`${at}.type`, `must be ${oneOf(types.map(show))}, not ${show(v.type)}`, v.type);
  }

  private checkNumber(v: number, s: Schema, at: string): void {
    if (Math.abs(v) > MAX_NUMBER) this.refuse(at, `is too big a number for the game: ${v}`);
    if (s.exclusiveMinimum !== undefined && v <= s.exclusiveMinimum)
      this.refuse(at, `must be more than ${s.exclusiveMinimum}, not ${v}`);
    if (s.minimum !== undefined && v < s.minimum) this.refuse(at, `must be at least ${s.minimum}, not ${v}`);
    if (s.maximum !== undefined && v > s.maximum) this.refuse(at, `must be at most ${s.maximum}, not ${v}`);
    if (s.exclusiveMaximum !== undefined && v >= s.exclusiveMaximum)
      this.refuse(at, `must be less than ${s.exclusiveMaximum}, not ${v}`);
  }

  private checkText(v: string, { pattern }: Schema, name: string | undefined, at: string): void {
    if (v.length > MAX_STRING) this.refuse(at, `is too long (${MAX_STRING} characters at most)`);
    if (pattern && !new RegExp(pattern).test(v))
      this.refuse(at, `must be ${(name && LOOKS_LIKE[name]) ?? `text that matches ${pattern}`}, not ${show(v)}`, v);
  }

  private checkList(v: unknown[], s: Schema, name: string | undefined, at: string): void {
    this.checkLength(v, s, at);
    if (s.uniqueItems) this.checkRepeats(v, at);
    if (s.items) v.forEach((x, i) => this.visit(x, s.items!, `${at}[${i}]`));
    const [low, high] = v;
    if (name?.endsWith('Range') && typeof low === 'number' && typeof high === 'number' && low > high)
      this.note(`${at}[0]`, `(${low}) must not be more than ${at}[1] (${high})`);
  }

  private checkLength(
    { length }: unknown[],
    { minItems: least = 0, maxItems: most = Infinity }: Schema,
    at: string,
  ): void {
    const needs = (words: string) => this.refuse(at, `needs ${words} in its list, not ${length}`);
    if (length < least) needs(least === most ? `${least}` : `at least ${least}`);
    else if (length > most) needs(least === most ? `${most}` : `at most ${most}`);
  }

  private checkRepeats(v: unknown[], at: string): void {
    const seen = new Set<unknown>();
    v.forEach((x, i) => {
      if (seen.has(x)) this.refuse(`${at}[${i}]`, `is in the list twice: ${show(x)}`, x);
      seen.add(x);
    });
  }

  private checkObject(v: Obj, s: Schema, at: string): void {
    const inside = (key: string) => (at ? `${at}.${short(key)}` : short(key)),
      known = s.properties ?? {};
    for (const key of s.required ?? [])
      if (!Object.hasOwn(v, key)) this.refuse(inside(key), 'is missing, and the game needs it');
    if (Object.keys(v).length < (s.minProperties ?? 0))
      this.refuse(at, `needs ${oneOf(Object.keys(known).map((k) => `"${k}"`))}`);
    const madeUp = madeUpNames(s);
    for (const [key, x] of Object.entries(v)) {
      if (Object.hasOwn(known, key)) {
        this.visit(x, known[key], inside(key));
        continue;
      }
      const schema = madeUp(key);
      this.named.push(short(key));
      if (schema) this.visit(x, schema, inside(key));
      else if (schema === false && this.found.harmless < MOST_FOUND)
        this.note(inside(key), `is not a setting the game knows${suggest(key, Object.keys(known))}`);
      this.named.pop();
    }
  }
}

/** Is this the right kind of value, whatever is in it? */
function isAllowed(v: unknown, s: Schema): boolean {
  if (s.const !== undefined) return v === s.const;
  if (s.enum) return s.enum.includes(v);
  return !s.type || TYPES[s.type].is(v);
}

/** What a field has to be that isn't one of the schema's own `properties`, by its name: a note (`_` and whatever its writer called it), or what somebody made up. False if there can't be any. */
function madeUpNames(s: Schema): (key: string) => Schema | false | undefined {
  const patterns = Object.entries(s.patternProperties ?? {}).map(([p, schema]) => ({ matches: new RegExp(p), schema }));
  return (key) => patterns.find((p) => p.matches.test(key))?.schema ?? s.additionalProperties;
}

/** What a schema says of the field `key`, if it is one of its own `properties`. */
const propertyOf = ({ properties }: Schema, key: string): Schema | undefined =>
  properties && Object.hasOwn(properties, key) ? properties[key] : undefined;

/**
 * `value` with every setting the game needs that it leaves out taken from `shipped`, a file of the same
 * kind. One the game can do without stays out: that it isn't there means something (no solar flares, no
 * pause key).
 */
export function fillIn(kind: ConfigFileKind, value: unknown, shipped: unknown): unknown {
  const root = SCHEMAS[kind];
  const fill = (v: unknown, from: unknown, schema: Schema): unknown => {
    if (!isObject(v) || !isObject(from)) return v;
    let s = resolve(schema, root).schema;
    if (s.anyOf) {
      const choice = pick(v, s.anyOf, root);
      if (!choice || choice !== pick(from, s.anyOf, root)) return v; // (an ability of another type)
      s = resolve(choice, root).schema;
    }
    const missing = (s.required ?? []).filter((key) => !Object.hasOwn(v, key) && Object.hasOwn(from, key));
    return Object.fromEntries(
      keysWith(missing, v, from).map((key) => {
        if (missing.includes(key)) return [key, structuredClone(from[key])];
        const known = propertyOf(s, key);
        return [key, known && Object.hasOwn(from, key) ? fill(v[key], from[key], known) : v[key]];
      }),
    );
  };
  return fill(value, shipped, root);
}

/** The keys of `v` and those it is `missing`, which go where they are in the shipped file. */
function keysWith(missing: readonly string[], v: Obj, shipped: Obj): string[] {
  const own = Object.keys(v);
  if (!missing.length) return own;
  const inPlace = Object.keys(shipped).filter((key) => Object.hasOwn(v, key) || missing.includes(key));
  return [...new Set([...inPlace, ...own])];
}

/** `value` with the transparency taken off its colours (#rgba, #rrggbbaa): what is drawn from them is solid, and three.js draws such a colour white. */
export function solidColors<T>(kind: ConfigFileKind, value: T): T {
  const root = SCHEMAS[kind];
  const solid = (v: unknown, from: Schema): unknown => {
    const { schema: s, name } = resolve(from, root);
    if (s.anyOf) {
      const choice = pick(v, s.anyOf, root);
      return choice ? solid(v, choice) : v;
    }
    if (name === 'Color' && typeof v === 'string') return withoutAlpha(v);
    if (Array.isArray(v)) return s.items ? v.map((x) => solid(x, s.items!)) : v;
    if (!isObject(v)) return v;
    return Object.fromEntries(
      Object.entries(v).map(([key, x]) => {
        const inside = propertyOf(s, key);
        return [key, inside ? solid(x, inside) : x];
      }),
    );
  };
  return solid(value, root) as T;
}

/** '#rgba' -> '#rgb', '#rrggbbaa' -> '#rrggbb' */
const withoutAlpha = (color: string): string => color.slice(0, color.length === 5 ? 4 : 7);

/** What `resolve` found, by the root and the schema: the same few are asked for again and again as the config is read. */
const resolved = new WeakMap<Schema, WeakMap<Schema, Resolved>>();
interface Resolved {
  readonly schema: Schema;
  readonly name?: string;
}

/** What a $ref stands for (`follow`). */
function resolve(schema: Schema, root: Schema): Resolved {
  let known = resolved.get(root);
  if (!known) resolved.set(root, (known = new WeakMap()));
  let found = known.get(schema);
  if (!found) known.set(schema, (found = follow(schema, root)));
  return found;
}

/** Follow a $ref to what it stands for, within any narrower limits set beside it, and the name of its type. */
function follow(from: Schema, root: Schema): Resolved {
  let schema = from,
    name: string | undefined;
  while (schema.$ref) {
    name ??= schema.$ref.replace('#/definitions/', '');
    const { $ref, minimum, maximum, exclusiveMinimum, exclusiveMaximum } = schema;
    schema = root.definitions![$ref.replace('#/definitions/', '')];
    const limits = Object.entries({ minimum, maximum, exclusiveMinimum, exclusiveMaximum }).filter(
      ([, limit]) => limit !== undefined,
    );
    if (limits.length) schema = { ...schema, ...Object.fromEntries(limits) };
  }
  return { schema, name };
}

/** The one of `choices` that `v` is meant to be, so that what is wrong inside it can be named: the ability with its `type`, or else the only list, or object, or whatever `v` is. */
function pick(v: unknown, choices: Schema[], root: Schema): Schema | undefined {
  const fits = choices.filter((c) => {
    const s = resolve(c, root).schema;
    if (s.const !== undefined) return s.const === v;
    if (s.enum) return s.enum.includes(v);
    if (s.type === 'array' && Array.isArray(v))
      return v.length >= (s.minItems ?? 0) && v.length <= (s.maxItems ?? Infinity);
    if (s.type && !TYPES[s.type].is(v)) return false;
    const type = typeOf(c, root);
    return type === undefined || (v as Obj).type === type;
  });
  return fits[0];
}

/** The "type" an object has to have to be this one of several (an ability's). */
const typeOf = (schema: Schema, root: Schema): unknown => resolve(schema, root).schema.properties?.type?.const;

/** 'a number', '"keep" or "stop"'... */
function expected(schema: Schema, root: Schema): string {
  const { schema: s } = resolve(schema, root);
  if (s.anyOf) return oneOf(s.anyOf.map((c) => expected(c, root)));
  if (s.const !== undefined) return show(s.const);
  if (s.enum) return oneOf(s.enum.map(show));
  if (s.type === 'array' && s.minItems !== undefined && s.minItems === s.maxItems) return `a list of ${s.minItems}`;
  return s.type ? TYPES[s.type].name : 'something else';
}

/** 'a, b or c' */
function oneOf(choices: string[]): string {
  const all = [...new Set(choices)];
  return all.length > 1 ? `${all.slice(0, -1).join(', ')} or ${all.at(-1)}` : all[0];
}

/** ' (did you mean "strength"?)', if one of `known` is a slip or two away. */
export function suggest(key: string, known: string[]): string {
  const near = known
    .map((k) => [editDistance(key.toLowerCase(), k.toLowerCase()), k] as const)
    .sort(([a], [b]) => a - b)[0];
  return near && near[0] <= Math.max(1, Math.floor(near[1].length / 4)) ? ` (did you mean "${near[1]}"?)` : '';
}

/** How many letters to add, drop, change or swap with a neighbour to turn `a` into `b`. */
function editDistance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 3) return Infinity;
  const d = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => i || j));
  for (let i = 0; i <= a.length; i++) d[i][0] = i;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  return d[a.length][b.length];
}
