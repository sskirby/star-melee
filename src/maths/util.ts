// Small math helpers shared by the simulation, AI and renderer.
// Nothing in here touches the DOM or three.js, so it also runs under Node.

export function clamp(v: number, lo: number, hi: number): number {
  if (v < lo) return lo;
  return v > hi ? hi : v;
}

/** "A", "A and B", "A, B and C". */
export const listed = (names: readonly string[]): string =>
  names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;

/** A number to at most two decimal places, as the player reads it: 2.5, or 0.3 for 0.1 + 0.2. */
export const short = (v: number): string => String(+v.toFixed(2));

/** A time in seconds as a clock shows it, such as 1:05. */
export function clock(seconds: number): string {
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/** A seeded random number generator: call it for a number in [0, 1). */
export interface Rng {
  (): number;
  /** A number in [lo, hi). */
  range(lo: number, hi: number): number;
  /** The generator's position, to save and restore. */
  state: number;
}

/** Deterministic PRNG (mulberry32) so simulations can be replayed. */
export function makeRng(seed = Date.now()): Rng {
  let s = seed >>> 0;
  const next = (() => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }) as Rng;
  next.range = (lo, hi) => lo + (hi - lo) * next();
  // Read or restore the generator's position (online play saves and restores whole worlds).
  Object.defineProperty(next, 'state', {
    get: () => s,
    set: (v: number) => {
      s = v >>> 0;
    },
  });
  return next;
}

/** A list in an order that `rng` draws. */
export const shuffled = <T>(list: readonly T[], rng: Rng): T[] =>
  list
    .map((item) => ({ item, at: rng() }))
    .sort((a, b) => a.at - b.at)
    .map(({ item }) => item);

/** One of the items (undefined only if there are none), rolled with one call of `rng`, each as likely as its weight (none below 0). The last one, if the weights add up to nothing. */
export function rollByWeight<T>(rng: Rng, items: readonly T[], weightOf: (item: T) => number): T | undefined {
  let roll = rng() * items.reduce((sum, item) => sum + weightOf(item), 0);
  for (const item of items) {
    roll -= weightOf(item);
    if (roll < 0) return item;
  }
  return items[items.length - 1];
}

/** The table's own entry of this name. A plain `table[name]` also finds what every object has, such as `constructor`: use this for a name from a config file. */
export function lookUp<T>(table: Record<string, T>, name: string): T | undefined {
  return Object.hasOwn(table, name) ? table[name] : undefined;
}

/** Is it a plain object, and no list? */
export const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Deep merge plain objects: values in `over` win. Arrays are replaced. */
export function deepMerge<T>(base: T, over: unknown): T;
export function deepMerge(base: any, over: any): any {
  if (over === undefined) return structuredClone(base);
  if (!isObject(base)) return structuredClone(over);
  const out = structuredClone(base);
  for (const [k, v] of Object.entries(over)) {
    // Setting this one swaps the object's prototype, whose fields the config checks don't see but the game would use.
    if (k === '__proto__') continue;
    out[k] = k in base && isObject(v) ? deepMerge(base[k], v) : structuredClone(v);
  }
  return out;
}

/**
 * Whether this is why `import('./file.ts')` failed: the browser could not get the file, whether the connection dropped or
 * a new release has replaced it. Otherwise the file came and has a bug. Only the words tell them apart: Chrome's and Edge's
 * "Failed to fetch dynamically imported module", Firefox's "error loading..." and Safari's "Importing a module script failed",
 * or of a page that came in its place (a hotel's sign-in) "'text/html' is not a valid JavaScript MIME type".
 */
export const notDownloaded = (err: unknown): boolean =>
  err instanceof TypeError &&
  /(fetch|loading) dynamically imported module|importing a module script failed|not a valid JavaScript MIME type/i.test(
    err.message,
  );

/** FNV-1a of a string: used to check both players loaded the same game and ship config. */
export function hashText(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16);
}

/** So many of these, in words: "1 ship", "2 ships". Give the plural of a word that takes more than an s. */
export const counted = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** `n` out of `max`, as a whole percentage. */
export const percent = (n: number, max: number): number => Math.round((100 * n) / max);

/** A name for something that no other has, on any browser, or that nobody can guess (then of 16 bytes). (`crypto.randomUUID` is only there over https.) */
export const newId = (bytes = 8): string =>
  [...crypto.getRandomValues(new Uint8Array(bytes))].map((n) => n.toString(16).padStart(2, '0')).join('');

/** A whole number. */
export const isInt = (v: unknown): v is number => Number.isInteger(v);

/** A finite number. */
export const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
