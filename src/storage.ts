// Saving in this browser, for everything that the game keeps between visits (localStorage) or over a reload
// (sessionStorage). A browser may refuse: it can be set to block saved data, or the storage may be full. The game then
// goes on with what it has, and we hear of it (reportNotKept, src/telemetry.ts). So save with `keep`, never with
// `setItem`: a refusal that is only caught goes unnoticed.
//
// It imports nothing: what reports is told to it (whenNotKept), as src/telemetry.ts itself needs the saved settings.

export type Where = 'localStorage' | 'sessionStorage';

/** Something that the browser didn't keep. */
export interface NotKept {
  /** What it was to be saved under. */
  key: string;
  where: Where;
  /** What the browser said, or null if it is set to block saved data. */
  refusal: unknown;
  /** How many characters the storage holds, and how many of them are this game's. (Others at the same address share it.) */
  held: number;
  ours: number;
}

let tell: (what: NotKept) => void = () => {};
/** What was told of already: each thing once, as a campaign is saved again at every step. */
const told = new Set<string>();

/** What the browser refused to keep in localStorage, and has not taken since: it is only in this page. */
const refused = new Set<string>();
/** Is all that this page saved really kept, so that it can close without losing any? */
export const allKept = (): boolean => !refused.size;

/** What to do the first time from now on that the browser refuses to keep a thing. */
export function whenNotKept(report: (what: NotKept) => void): void { tell = report; told.clear(); }

function notKept(key: string, where: Where, refusal: unknown, storage: object = {}): void {
  const what = refusal === null ? 'blocked' : `${where} ${key}`; // (a browser that blocks saved data takes nothing at all: one word is enough)
  if (told.has(what)) return;
  told.add(what);
  tell({ key, where, refusal, ...sizeOf(storage) });
}

/** The browser's storage, or null if it is set to block saved data (then even reading `localStorage` throws). */
export function browserStorage(where: Where = 'localStorage'): Storage | null {
  try { return globalThis[where] ?? null; } catch { return null; }
}

/** Save this. False if the browser didn't: it blocks saved data, or its storage is full. */
export function keep(key: string, value: string, where?: Where): boolean {
  try { keepIn(browserStorage(where), key, value, where); return true; } catch { return false; }
}

/** Save this in `storage`. Throws what the browser said if it didn't, or a BlockedError if there is no storage. */
export function keepIn(storage: Pick<Storage, 'setItem'> | null, key: string, value: string, where: Where = 'localStorage'): void {
  if (where === 'localStorage') refused.add(key);
  if (!storage) {
    notKept(key, where, null);
    throw new BlockedError('This browser is set to block saved data');
  }
  try {
    storage.setItem(key, value);
  } catch (refusal) {
    notKept(key, where, refusal, storage);
    throw refusal;
  }
  if (where === 'localStorage') refused.delete(key);
}

/** Keep nothing under this key any more. (Even a full storage does that.) */
export function forget(key: string): void {
  refused.delete(key);
  try { browserStorage()?.removeItem(key); } catch { /* nothing is lost by it */ }
}

export class BlockedError extends Error {}

/** Is this one of the game's keys? (Other games may share the address.) */
export const isOurs = (key: string): boolean => /^kirby-?melee\./i.test(key);

function sizeOf(storage: object): { held: number; ours: number } {
  const size = { held: 0, ours: 0 };
  try {
    for (const [key, value] of Object.entries(storage)) {
      if (typeof value !== 'string') continue;
      size.held += key.length + value.length;
      if (isOurs(key)) size.ours += key.length + value.length;
    }
  } catch { /* it won't be read either */ }
  return size;
}
