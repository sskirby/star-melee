// Flies a ship with a pilot that somebody else wrote, such as an AI model: JavaScript that we don't trust.
//
// The code runs in QuickJS, a JavaScript engine of its own compiled to WebAssembly, with no way out of it: it gets
// text (pilots/pilot-view.ts) and gives back which keys to press. It has no network, files, timers, clock or page.
//
// The same code flies the same fight on every machine, so a fight can be repeated and watched in a browser. That is why
// its work is counted in loops and calls and not in seconds, its random numbers are the same in every fight, and each pilot
// gets a new engine for each fight. A few of the engine's own functions can still run for ages without being
// counted (`indexOf` on something that claims to be endless), so fly untrusted pilots where they can be stopped from
// outside: `onThinking` says who is at it (pilots/pool.ts).

import {
  newQuickJSWASMModuleFromVariant,
  newVariant,
  type QuickJSContext,
  type QuickJSHandle,
  type QuickJSRuntime,
  type QuickJSSyncVariant,
} from 'quickjs-emscripten-core';
import variant from '@jitl/quickjs-wasmfile-release-sync';
import { radians, times, toRadians } from '../src/maths/angles.ts';
import { clamp } from '../src/maths/util.ts';
import { statMultiplier } from '../src/sim/ship/engine.ts';
import { matchInfo, pilotView, type PilotOrders } from './pilot-view.ts';
import type { World } from '../src/sim/world/world.ts';
import type { Input } from '../src/config/types.ts';

/** A pilot decides every so many steps of the world: ten times a second, about as often as the computer pilot. */
export const STEPS_PER_DECISION = 12;
/** Work is counted in units of 10,000 loops or calls, the engine's own measure: as many as this for one decision, and for loading and starting. */
const WORK_PER_DECISION = 25,
  WORK_TO_START = 250;
/**
 * All the memory an engine and its pilot get, in WebAssembly's pages of 64 kB: 32 MB. The engine needs its first 256 of them. (Its own
 * `setMemoryLimit` does next to nothing: this build can't tell how large its blocks are, so a pilot could fill 2 GB.)
 */
const FIRST_PAGES = 256,
  MOST_PAGES = 512;
/** Calls go about 150 deep. With 64 kB, engine functions that call themselves, such as eval, can use up the stack of the thread it all runs on, which breaks the engine. */
const STACK = 32 * 1024;
/** The longest code we take (the work it may do is the limit that a pilot meets, not this), the longest answer to a decision, and how much a pilot may log in a fight. */
export const MAX_CODE = 1_000_000;
const MAX_ANSWER = 200,
  LOG_LINES = 60,
  LOG_LINE = 200;

/** Runs before the pilot's code, and keeps its own copies of what that code might replace. The answers are always short text. */
const PRELUDE = `(seed) => {
  const { parse, stringify } = JSON, S = String, N = Number, finite = Number.isFinite, lines = [];
  let s = seed >>> 0;
  Math.random = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const say = (v) => { try { return typeof v === 'string' ? v : stringify(v) ?? S(v); } catch { return S(v); } };
  const log = (...what) => { if (lines.length < ${LOG_LINES}) lines[lines.length] = what.map(say).join(' ').slice(0, ${LOG_LINE}); };
  globalThis.log = log;
  globalThis.console = { log, info: log, warn: log, error: log };
  const guarded = (what) => { try { return what(); } catch (e) { return '!' + (S(e && e.message || e).slice(0, 200) + ' ' + S(e && e.stack || '').slice(0, 200)).trim(); } };
  return {
    start: (f, json) => guarded(() => { f(parse(json)); return ''; }),
    think: (f, json) => guarded(() => {
      const o = f(parse(json)) || {}, turn = N(o.turn);
      return (finite(turn) ? turn : 0) + '|' + (o.thrust ? 1 : 0) + (o.primary ? 1 : 0) + (o.secondary ? 1 : 0);
    }),
    line: (n) => (n < lines.length ? '+' + lines[n] : ''),
  };
}`;

/** The same for every pilot and fight. Numbers that came from the match's seed would give it away, and with that all that chance still has in store. */
const RANDOM_SEED = 1;

const NO_ORDERS: PilotOrders = { turn: radians(0), thrust: false, primary: false, secondary: false };

/** What went wrong with a pilot in a fight: how often, and the first time in words. */
export interface Faults {
  count: number;
  first: string | null;
  /** Its code couldn't be loaded or started, so it never flew. */
  grounded: boolean;
}

/** Text from a pilot, fit to print: cut to size, and with nothing in it that moves the cursor or hides what is there. (Out here, as code in the sandbox can replace what cuts it there.) */
const shown = (text: string, most: number): string => text.slice(0, most).replace(/\p{C}/gu, ' ').trim();

/** A pilot's code in an engine of its own. That is never closed but goes with its memory: closing one that a pilot has upset stops the program. */
class Sandbox {
  private readonly runtime: QuickJSRuntime;
  private readonly vm: QuickJSContext;
  private readonly held: QuickJSHandle[] = [];
  private readonly calls: Record<'start' | 'think' | 'line', QuickJSHandle>;
  private readonly fn: Record<'start' | 'think', QuickJSHandle | null> = { start: null, think: null };
  private work = 0;
  private limit = WORK_TO_START;
  /** The engine itself broke, so nothing more can be asked of it. */
  private broken: string | null = null;

  static async open(seed: number): Promise<Sandbox> {
    const wasmMemory = new WebAssembly.Memory({ initial: FIRST_PAGES, maximum: MOST_PAGES });
    // (The variant's types are those of its CommonJS build.)
    return new Sandbox(
      await newQuickJSWASMModuleFromVariant(newVariant(variant as unknown as QuickJSSyncVariant, { wasmMemory })),
      seed,
    );
  }

  private constructor(quickjs: Awaited<ReturnType<typeof newQuickJSWASMModuleFromVariant>>, seed: number) {
    this.runtime = quickjs.newRuntime();
    this.runtime.setMaxStackSize(STACK);
    this.runtime.setInterruptHandler(() => ++this.work > this.limit);
    // No Date, Promise, Proxy or RegExp: a clock would make fights differ, and a regular expression's work isn't counted.
    this.vm = this.runtime.newContext({
      intrinsics: { BaseObjects: true, Eval: true, JSON: true, MapSet: true, TypedArrays: true },
    });
    const make = this.keep(this.vm.unwrapResult(this.vm.evalCode(PRELUDE)));
    const calls = this.keep(
      this.vm.unwrapResult(this.vm.callFunction(make, this.vm.undefined, this.keep(this.vm.newNumber(seed)))),
    );
    const call = (name: string) => this.keep(this.vm.getProp(calls, name));
    this.calls = { start: call('start'), think: call('think'), line: call('line') };
  }

  private keep(h: QuickJSHandle): QuickJSHandle {
    this.held.push(h);
    return h;
  }

  /** Load the pilot's code. Answers with what is wrong with it, if anything. */
  load(code: string): string | null {
    if (code.length > MAX_CODE) return `the code is longer than ${MAX_CODE} characters`;
    const bad = this.guard(WORK_TO_START, () => this.run(code));
    if (bad) return /^\s*export\b/m.test(code) ? `${bad} (\`export\` doesn't work here)` : bad;
    for (const name of ['start', 'think'] as const) this.findFunction(name);
    return this.fn.think ? null : "the code has no function called think (one that is async doesn't count)";
  }

  /** Run the code as it stands. Answers with why it failed, if it did. */
  private run(code: string): string | null {
    const r = this.vm.evalCode(code, 'pilot.js');
    if (!r.error) {
      r.value.dispose();
      return null;
    }
    const why = this.whatWasThrown(r.error);
    r.error.dispose();
    return why;
  }

  /** What the code threw, in words. (It may be anything, so ask it for no more than texts, with the work still counted.) */
  private whatWasThrown(thrown: QuickJSHandle): string {
    const text = (h: QuickJSHandle) =>
      this.vm.typeof(h) === 'object' || this.vm.typeof(h) === 'function' ? '' : this.vm.getString(h);
    const part = (name: string) => this.vm.getProp(thrown, name).consume(text);
    return this.overworked() ?? (text(thrown) || `${part('name')}: ${part('message')} ${part('stack')}`);
  }

  /** Keep hold of the function that the code calls this, if there is one. (Looked up by name, as `const think = ...` isn't on the global object.) */
  private findFunction(name: 'start' | 'think'): void {
    const r = this.vm.evalCode(`typeof ${name} === 'function' ? ${name} : undefined`);
    if (r.error) {
      r.error.dispose();
      return;
    }
    if (this.vm.typeof(r.value) === 'function') this.fn[name] = this.keep(r.value);
    else r.value.dispose();
  }

  /** Call the pilot's `start` or `think` with this. Throws if it fails, or answers with no more than MAX_ANSWER characters. */
  ask(name: 'start' | 'think', about: unknown): string {
    const fn = this.fn[name];
    if (!fn) return '';
    const answer = this.guard(name === 'start' ? WORK_TO_START : WORK_PER_DECISION, () =>
      this.vm.newString(JSON.stringify(about)).consume((json) => this.text(this.calls[name], fn, json)),
    );
    if (answer.startsWith('!')) throw new Error(answer.slice(1));
    return answer.slice(0, MAX_ANSWER);
  }

  /** What the pilot has logged. */
  lines(): string[] {
    const lines: string[] = [];
    for (let n = 0; n < LOG_LINES; n++) {
      const line = this.guard(WORK_PER_DECISION, () => this.text(this.calls.line, this.keep(this.vm.newNumber(n))));
      if (!line.startsWith('+')) break;
      lines.push(shown(line.slice(1), LOG_LINE));
    }
    return lines;
  }

  private text(call: QuickJSHandle, ...args: QuickJSHandle[]): string {
    const r = this.vm.callFunction(call, this.vm.undefined, ...args);
    if (r.error) {
      r.error.dispose();
      return `!${this.overworked() ?? "failed with an error that can't be shown"}`;
    }
    return r.value.consume((h) => this.vm.getString(h));
  }

  private overworked(): string | null {
    return this.work > this.limit ? 'took too long: over the limit of loops and calls' : null;
  }

  /** Do something with only so much work. The engine is a program that code can crash, by a deep recursion in one of its own functions, say. */
  private guard<T>(limit: number, what: () => T): T {
    if (this.broken) throw new Error(this.broken);
    this.work = 0;
    this.limit = limit;
    try {
      return what();
    } catch (e) {
      this.broken = `the engine broke: ${(e as Error).message}`.slice(0, 200);
      throw new Error(this.broken);
    }
  }
}

export class GuestPilot {
  readonly faults: Faults = { count: 0, first: null, grounded: false };
  /** Called as its code starts (true) and stops (false) running. */
  onThinking?: (at: boolean) => void;
  private readonly world: World;
  private readonly seat: number;
  private readonly sandbox: Sandbox;
  private ready = false;
  private orders = NO_ORDERS;
  private stepsLeft = 0;
  private turnLeft = 0;

  private constructor(world: World, seat: number, sandbox: Sandbox) {
    this.world = world;
    this.seat = seat;
    this.sandbox = sandbox;
  }

  /**
   * Load a pilot's code to fly ships[seat] of a duel that is about to start. One whose code doesn't work flies too, but presses
   * no keys: `faults` says why.
   */
  static async board(
    world: World,
    seat: number,
    code: string,
    opts: { seconds: number; onThinking?: (at: boolean) => void },
  ): Promise<GuestPilot> {
    const pilot = new GuestPilot(world, seat, await Sandbox.open(RANDOM_SEED));
    pilot.onThinking = opts.onThinking;
    pilot.running(() => {
      const bad = pilot.sandbox.load(code);
      if (bad) throw new Error(bad);
      pilot.sandbox.ask(
        'start',
        matchInfo(world, seat, { stepsPerDecision: STEPS_PER_DECISION, seconds: opts.seconds }),
      );
      pilot.ready = true;
    });
    pilot.faults.grounded = !pilot.ready;
    return pilot;
  }

  /** Called once per simulation step, like the computer pilot's. */
  update(): Input {
    const s = this.world.ships[this.seat];
    if (this.stepsLeft <= 0) this.decide(s.alive);
    this.stepsLeft--;
    const way = this.holdTurnKey(s);
    const { thrust, primary, secondary } = this.orders;
    return { left: way > 0, right: way < 0, thrust, primary, secondary };
  }

  /** Ask for the orders to fly by until the next decision. Without an answer, no key is pressed. */
  private decide(alive: boolean): void {
    this.stepsLeft = STEPS_PER_DECISION;
    this.orders = NO_ORDERS;
    if (this.ready && alive)
      this.running(() => {
        this.orders = readOrders(this.sandbox.ask('think', pilotView(this.world, this.seat)));
      });
    this.turnLeft = this.orders.turn;
  }

  /** Which way to turn in this step: -1, 0 or 1. The key is held for as many steps as come nearest to the turn it wants. */
  private holdTurnKey(s: World['ships'][number]): number {
    const perStep = times(toRadians(s.cfg.turnRate), statMultiplier(s, 'turnMultiplier') * this.world.dt);
    const way = perStep > 0 && Math.abs(this.turnLeft) >= perStep / 2 ? Math.sign(this.turnLeft) : 0;
    this.turnLeft -= way * perStep;
    return way;
  }

  /** What it has logged, for whoever wrote it. */
  log(): string[] {
    this.onThinking?.(true); // (it can have changed what reading them does)
    try {
      return this.sandbox.lines();
    } catch {
      return [];
    } finally {
      this.onThinking?.(false);
    }
  }

  private running(what: () => void): void {
    this.onThinking?.(true);
    try {
      what();
    } catch (e) {
      this.faults.count++;
      this.faults.first ??= `at ${this.world.time.toFixed(1)} s: ${shown((e as Error).message, 400)}`;
    } finally {
      this.onThinking?.(false);
    }
  }
}

/** Orders as the sandbox writes them: the turn, a bar, and 1 or 0 for thrust, primary and secondary. */
function readOrders(answer: string): PilotOrders {
  const [turn, keys = ''] = answer.split('|');
  return {
    turn: radians(clamp(Number(turn) || 0, -Math.PI, Math.PI)),
    thrust: keys[0] === '1',
    primary: keys[1] === '1',
    secondary: keys[2] === '1',
  };
}
