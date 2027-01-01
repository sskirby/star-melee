// The keys of a whole gauntlet run as a short text, to send to the shared leaderboard: what was held (packInput,
// src/replay/packed-input.ts), and for how many steps. No DOM: the game writes it, and the leaderboard's job reads it (src/leaderboard/gauntlet-replay.ts).

/** The bits that a ship's controls take up (packInput). */
const KEY_BITS = 5;
const KEYS = 2 ** KEY_BITS;

/** The keys of a run, taken down step after step, through all of its fights. */
export class KeyLog {
  steps = 0;
  /** What has been held since the last change, and for how many steps. */
  private held = 0;
  private since = 0;
  private bytes = '';

  /** The packed keys of the next step. */
  add(keys: number): void {
    if (this.since && keys !== this.held) {
      this.bytes += stretch(this.held, this.since);
      this.since = 0;
    }
    this.held = keys;
    this.since++;
    this.steps++;
  }

  text(): string {
    return btoa(this.bytes + (this.since ? stretch(this.held, this.since) : ''));
  }
}

/** One stretch of the same keys: a number, seven bits to a byte, lowest first, where every byte but the last has its top bit set. */
function stretch(keys: number, steps: number): string {
  let n = (steps - 1) * KEYS + keys,
    bytes = '';
  for (; n >= 128; n = Math.floor(n / 128)) bytes += String.fromCharCode(128 + (n % 128));
  return bytes + String.fromCharCode(n);
}

/** Is this text just what a KeyLog writes? `readKeys` reads other texts as the same keys, by which one run could pass for several. */
export function isKeyLog(text: string): boolean {
  let bytes: string;
  try {
    bytes = atob(text);
  } catch {
    return false;
  }
  if (btoa(bytes) !== text) return false;
  let before = -1,
    held = -1;
  for (let i = 0; i < bytes.length; i++) {
    const byte = bytes.charCodeAt(i),
      first = held < 0;
    if (first) held = byte % KEYS;
    if (byte >= 128) continue;
    if ((byte === 0 && !first) || held === before) return false; // (a number with a zero in front, or one stretch cut in two)
    before = held;
    held = -1;
  }
  return held < 0;
}

/** The packed keys of each step, from a KeyLog's text. Throws if it isn't one, or has more than `most` steps: it may come from anyone. */
export function readKeys(text: string, most: number): Uint8Array {
  const bytes = atob(text),
    stretches: [keys: number, steps: number][] = [];
  let steps = 0,
    n = 0,
    place = 1;
  for (let i = 0; i < bytes.length; i++) {
    const byte = bytes.charCodeAt(i);
    if (place > 2 ** 35) throw new Error('no keys'); // (more than any count of steps takes, and soon more than a number holds)
    n += (byte % 128) * place;
    place *= 128;
    if (byte < 128) {
      stretches.push([n % KEYS, Math.floor(n / KEYS) + 1]);
      steps += Math.floor(n / KEYS) + 1;
      n = 0;
      place = 1;
    }
    if (steps > most || n > most * KEYS) throw new Error(`more than ${most} steps`);
  }
  if (place > 1) throw new Error('the keys break off');
  const keys = new Uint8Array(steps);
  let at = 0;
  for (const [held, count] of stretches) keys.fill(held, at, (at += count));
  return keys;
}
