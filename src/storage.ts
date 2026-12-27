// Saving in this browser, for everything that the game keeps between visits (localStorage) or over a reload
// (sessionStorage). A browser may refuse: it can be set to block saved data, or the storage may be full. The game then
// goes on with what it has, and we hear of it (reportNotKept, src/telemetry.ts). So save with `keep`, never with
// `setItem`: a refusal that is only caught goes unnoticed.
//
// It imports nothing: what reports is told to it (whenNotKept), as src/telemetry.ts itself needs the saved settings.

/** Something that the browser didn't keep. */
export interface NotKept {
  /** What it was to be saved under. */
  key: string;
  /** What the browser said, or null if it is set to block saved data. */
  refusal: unknown;
  /** How many characters the storage holds, and how many of them are this game's. (Others at the same address share it.) */
  held: number;
  ours: number;
}

let tell: (what: NotKept) => void = () => {};
/** One refusal is told of for each page: once the storage is full, everything after it is refused too. */
let told = false;

/** What to do the first time from now on that the browser refuses to keep something. */
export function whenNotKept(report: (what: NotKept) => void): void { tell = report; told = false; }

function notKept(what: NotKept): void {
  if (told) return;
  told = true;
  tell(what);
}

/** The browser's storage, or null if it is set to block saved data (then even reading `localStorage` throws). */
export function browserStorage(which: 'localStorage' | 'sessionStorage' = 'localStorage'): Storage | null {
  try { return globalThis[which] ?? null; } catch { return null; }
}

/** Save this. False if the browser didn't: it blocks saved data, or its storage is full. */
export function keep(key: string, value: string, which?: 'localStorage' | 'sessionStorage'): boolean {
  try { keepIn(browserStorage(which), key, value); return true; } catch { return false; }
}

/** Save this in `storage`. Throws what the browser said if it didn't, or a BlockedError if there is no storage. */
export function keepIn(storage: Pick<Storage, 'setItem'> | null, key: string, value: string): void {
  if (!storage) {
    notKept({ key, refusal: null, held: 0, ours: 0 });
    throw new BlockedError('This browser is set to block saved data');
  }
  try {
    storage.setItem(key, value);
  } catch (refusal) {
    notKept({ key, refusal, ...sizeOf(storage) });
    throw refusal;
  }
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
