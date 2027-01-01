// The fight that goes along with an error: its recording (src/replay/replay.ts) as a text that Sentry keeps, and playing it again from
// there to see it fail (tools/replay-fight.ts). Only of fights by the game's own rules, as tweaks aren't sent. No names of players.
// Whoever changes how it is written has nothing to migrate: a report is read by the release that sent it.

import { hashWorld } from '../sim/netstate.ts';
import { CONTROL_BITS } from './packed-input.ts';
import { KeyLog, readKeys } from './run-keys.ts';
import { Recording, Replay, type FightSetup, type Taken } from './replay.ts';
import { Fight } from '../sim/fight.ts';
import type { GameConfig, ShipConfig } from '../config/types.ts';

/** The rules that a fight is played by: they aren't in the report. */
export interface Rules {
  game: GameConfig;
  ships: readonly ShipConfig[];
}

/** Where a guest's world no longer was the host's: after how many steps of the fight, and the fingerprints (hashWorld) of both. */
export interface Difference {
  step: number;
  ours: number;
  hosts: number;
}

/** Sentry cuts longer texts off (it takes 256 kB of such extras). The longest fights we measured took a tenth of this. */
const MOST_LETTERS = 200_000;
/** No fight has more steps for each ship: hours of play. (A report can come from anyone.) */
const MOST_STEPS = 1_000_000;

type Plain = null | boolean | number | string | Plain[] | { [key: string]: Plain };
type Fields = Record<string, unknown>;
const isObject = (v: unknown): v is Fields => typeof v === 'object' && v !== null && !Array.isArray(v);

/** What JSON has no word for. */
const ODD_NUMBERS = { inf: Infinity, '-inf': -Infinity, '-0': -0, nan: NaN };

/** What to change of `base` to get `value`. */
interface Patch {
  set: Fields;
  within: Record<string, Patch>;
  gone: string[];
}
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
function patchOf(base: Fields, value: Fields): Patch {
  const patch: Patch = { set: {}, within: {}, gone: Object.keys(base).filter((k) => value[k] === undefined) };
  for (const [k, v] of Object.entries(value)) {
    if (v === undefined || v === base[k] || same(v, base[k])) continue;
    if (isObject(v) && isObject(base[k])) patch.within[k] = patchOf(base[k], v);
    else patch.set[k] = v;
  }
  return patch;
}
function patched(base: Fields, { set, within, gone }: Patch): Fields {
  const value = { ...base, ...set };
  for (const k of gone) delete value[k];
  for (const [k, p] of Object.entries(within)) value[k] = patched(base[k] as Fields, p);
  return value;
}

/** Writes values down as JSON can hold them. Each ship is written once, as what differs from the game's own, so that
 * whoever was the same ship still is. Its name is left out: an ace's can be a player's words. */
class Writer {
  readonly ships: Plain[] = [];
  private readonly known = new Map<object, number>();
  private readonly own: readonly ShipConfig[];
  constructor(own: readonly ShipConfig[]) {
    this.own = own;
  }

  write(value: unknown): Plain {
    if (typeof value === 'number')
      return Number.isFinite(value) && !Object.is(value, -0)
        ? value
        : { $number: Object.entries(ODD_NUMBERS).find(([, n]) => Object.is(n, value))![0] };
    if (Array.isArray(value)) return value.map((v) => this.write(v));
    if (!isObject(value)) return value as Plain;
    const base = 'primary' in value && this.own.find((s) => s.id === value.id);
    return base ? { $ship: this.shipNumber(value, base) } : this.fields(value);
  }

  /** The place of this ship among those written, which it gets the first time: `base` is the game's own. */
  private shipNumber(ship: Fields, base: ShipConfig): number {
    let n = this.known.get(ship);
    if (n === undefined) {
      this.known.set(ship, (n = this.ships.push(null) - 1));
      this.ships[n] =
        ship === (base as unknown)
          ? { id: base.id }
          : {
              id: base.id,
              patch: this.fields(patchOf(base as unknown as Fields, { ...ship, name: base.name }) as unknown as Fields),
            };
    }
    return n;
  }

  private fields(value: Fields): Plain {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => [k, this.write(v)]),
    );
  }
}

/** The other way round. */
class Reader {
  private readonly made = new Map<number, Fields>();
  private readonly ships: Written['ships'];
  private readonly own: readonly ShipConfig[];
  constructor(ships: Written['ships'], own: readonly ShipConfig[]) {
    this.ships = ships;
    this.own = own;
  }

  private ship(n: number): Fields {
    let ship = this.made.get(n);
    if (!ship) {
      const { id, patch } = this.ships[n],
        base = this.own.find((s) => s.id === id) as Fields | undefined;
      if (!base) throw new Error('a ship that this game does not have');
      this.made.set(n, (ship = patch ? { ...patched(base, this.read(patch) as Patch), id } : base));
    }
    return ship;
  }

  read(value: Plain): unknown {
    if (Array.isArray(value)) return value.map((v) => this.read(v));
    if (!isObject(value)) return value;
    if (value.$ship !== undefined) return this.ship(value.$ship as number);
    if (value.$number !== undefined) return ODD_NUMBERS[value.$number as keyof typeof ODD_NUMBERS];
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, this.read(v)]));
  }
}

/** Two letters from a to p for every byte: Sentry takes out whatever looks like a card's number or a password, which no such text does. */
const A = 97;
function toLetters(text: string): string {
  let letters = '';
  for (const byte of new TextEncoder().encode(text)) letters += String.fromCharCode(A + (byte >> 4), A + (byte & 15));
  return letters;
}
function fromLetters(letters: string): string {
  if (letters.length % 2 || /[^a-p]/.test(letters)) throw new Error('no fight');
  return new TextDecoder().decode(
    Uint8Array.from(
      { length: letters.length / 2 },
      (_, i) => ((letters.charCodeAt(2 * i) - A) << 4) + letters.charCodeAt(2 * i + 1) - A,
    ),
  );
}

/** As it is written: `keys` are a KeyLog's texts, one for each ship. */
interface Written {
  seed: number;
  setup: Plain;
  ships: { id: string; patch?: Plain }[];
  keys: string[];
  calls: Taken['calls'];
  handed: Taken['handed'];
  differs?: Difference;
}

/** A ship's packed keys as a KeyLog's text, without what it asked of the match. */
function controlsText(steps: Iterable<number>): string {
  const log = new KeyLog();
  for (const k of steps) log.add(k & CONTROL_BITS);
  return log.text();
}

/** The fight as a text, or why there is none. */
export function writeFight(
  recording: Recording,
  ships: readonly ShipConfig[],
  differs?: Difference,
): { text: string } | { without: string } {
  if (!recording.unbroken) return { without: 'it went on from a world that the host sent' };
  const { seats, options, help } = recording.setup,
    writer = new Writer(ships);
  const setup = writer.write({ seats: seats.map((s) => ({ ...s, name: undefined })), options, help });
  const { keys, calls, handed } = recording.taken();
  const logs = keys.map(controlsText);
  const written: Written = {
    seed: recording.world.seed,
    setup,
    ships: writer.ships as Written['ships'],
    keys: logs,
    calls,
    handed,
    differs,
  };
  const text = toLetters(JSON.stringify(written));
  return text.length > MOST_LETTERS ? { without: 'it was too long' } : { text };
}

/** The recording from its text. Throws if it is none. */
export function readFight(text: string, { game, ships }: Rules): { recording: Recording; differs?: Difference } {
  const { seed, setup, ships: flown, keys, calls, handed, differs } = JSON.parse(fromLetters(text)) as Written;
  const whole = { ...(new Reader(flown, ships).read(setup) as Omit<FightSetup, 'game'>), game };
  // (A forged one could go on for ever, or have words where these numbers are printed.)
  if (
    keys.length !== whole.seats.length ||
    (differs && ![differs.step, differs.ours, differs.hosts].every(Number.isInteger))
  )
    throw new Error('no fight');
  const recording = new Recording(whole, new Fight(game, whole.seats, { ...whole.options, seed }));
  recording.take({ keys: keys.map((k) => readKeys(k, MOST_STEPS)), calls, handed });
  return { recording, differs };
}

/** How a fight went when it was played again. */
export interface PlayedAgain {
  world: Fight;
  /** The steps that it played, of so many. */
  steps: number;
  of: number;
  /** What it threw in the step after those. */
  failed?: unknown;
  /** The first step in which a computer pilot pressed something else than it had: from there on this is another fight. */
  strayed: number | null;
  /** The fingerprint where a guest's world was no longer the host's. */
  hash?: number;
}

/** Play it again as far as it was recorded, and one step more if it can: a computer pilot may have failed before anyone's keys were taken down. */
export function playAgain(recording: Recording, differs?: Difference): PlayedAgain {
  const replay = new Replay(recording),
    { world } = replay;
  let hash: number | undefined, failed: unknown;
  const look = () => {
    if (differs?.step === replay.at) hash = hashWorld(world);
  };
  try {
    look();
    while (!replay.over) {
      replay.advance();
      world.drainEvents();
      look();
    }
    if (!world.over) replay.think();
  } catch (err) {
    failed = err ?? new Error('nothing');
  }
  return { world, steps: replay.at, of: recording.steps, failed, strayed: replay.strayed, hash };
}
