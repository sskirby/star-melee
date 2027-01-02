// Watching a fight again: what was pressed on every step of it (Recording), and playing that
// back (Replay). A fight comes out the same from the same seed and keys, so nothing else is kept.
// No DOM or three.js in here: Rewatch (src/app/rewatch.ts) shows a replay on the page.

import { AIPilot, type PilotMemory } from '../ai/ai.ts';
import { sendHelp, type ArkHelp, type HelpKind } from '../fight-setup/ark-help.ts';
import { CONTROL_BITS, packInput, unpackInput } from './packed-input.ts';
import { loadWorld, saveWorld, type WorldState } from '../sim/netstate.ts';
import { FightLog } from './highlights.ts';
import { Fight } from '../sim/fight.ts';
import { type WorldOptions } from '../sim/world/world.ts';
import { callWayOut } from '../sim/gates/way-out.ts';
import type { Seat } from '../sim/world/seats.ts';
import type { GameConfig, Input } from '../config/types.ts';
import { clamp01 } from '../maths/curves.ts';
import { OURS } from '../sim/world/sides.ts';

/** What a fight is built from, but for its seed. */
export interface FightSetup {
  game: GameConfig;
  seats: Seat[];
  options: Omit<WorldOptions, 'seed'>;
  /** What the ark's help does, in a fight of the campaign. */
  help?: ArkHelp;
}

/** The host plays at most a frame's steps past the end of a fight before it says how it ended (OnlineSession.step). */
const STEPS_PAST_END = 30;

/** What a recording took down of a fight: each ship's packed keys, step after step, what was called for, and which ships a person took over, before which step. */
export interface Taken {
  keys: Iterable<number>[];
  calls: Recording['calls'];
  handed: [ship: number, step: number][];
}

/** The keys of a fight, taken down as it is played. */
export class Recording {
  readonly setup: FightSetup;
  /** The world the fight is played in. */
  readonly world: Fight;
  /** Every ship's packed keys, step after step. */
  private readonly keys: number[] = [];
  /** What the ark was called for and for which ship, or that a way out was, and before which step. */
  readonly calls: { step: number; kind: HelpKind | 'wayOut'; seat?: number }[] = [];
  /** From which step on a person flies a ship that was the computer's, by its place in the fight. */
  private readonly handed = new Map<number, number>();
  /** The world after the fight ended, and after each of the steps that came then: the host's ending is one of these, if we agree. */
  private readonly endings: string[] = [];
  /** The host's ending replaced the world, and changed nothing. */
  private confirmed = false;
  /** The fight went another way here than for the host. */
  spoilt = false;
  /** Who hit whom and which ships were lost, for the highlights. */
  readonly log: FightLog;

  constructor(setup: FightSetup, world: Fight) {
    this.setup = setup;
    this.world = world;
    this.log = new FightLog(world);
  }

  /** How many steps it has. */
  get steps(): number {
    return this.keys.length / this.world.ships.length;
  }

  /** Call before each step of the world, with every ship's packed keys. Online, steps may come after the end: they aren't part of the fight. */
  add(keys: number[]): void {
    if (!this.world.over) {
      this.noteLosses();
      this.keys.push(...keys);
    } else if (this.endings.length < STEPS_PAST_END) this.endings.push(this.saved());
  }

  /** Call as the fight ends too, before the ships drift on. */
  noteLosses(): void {
    this.log.look(this.steps);
  }

  /** As `add`, with the keys not packed yet. */
  addInputs(inputs: Partial<Input>[]): void {
    this.add(inputs.map((i) => packInput(i as Input)));
  }

  /** Call the ark for help, for the ship in this seat, before the next step. Returns whether it could. */
  call(kind: HelpKind, seat?: number): boolean {
    if (!this.setup.help || !sendHelp(this.world, kind, this.setup.help, seat)) return false;
    this.calls.push({ step: this.steps, kind, seat });
    return true;
  }

  /** The first side calls for a way out of the fight, before the next step. Returns whether it could. */
  callWayOut(): boolean {
    if (!callWayOut(this.world, OURS)) return false;
    this.calls.push({ step: this.steps, kind: 'wayOut' });
    return true;
  }

  /** A person takes over ship i from the computer, before the next step. */
  handOver(i: number): void {
    this.handed.set(i, this.steps);
  }

  /** Has a person taken over ship i by this step? */
  isHanded(i: number, step: number): boolean {
    return step >= (this.handed.get(i) ?? Infinity);
  }

  /** All that was taken down, for a report (src/replay/fight-report.ts). */
  taken(): Taken {
    const { length } = this.world.ships;
    return {
      keys: Array.from({ length }, (_, i) => this.keys.filter((_, n) => n % length === i)),
      calls: this.calls,
      handed: [...this.handed],
    };
  }

  /** Have it hold what another took down of the same fight. */
  take({ keys, calls, handed }: Taken): void {
    const ships = keys.map((k) => [...k]);
    for (let step = 0; step < ships[0].length; step++) for (const ship of ships) this.keys.push(ship[step]);
    this.calls.push(...calls);
    for (const [i, step] of handed) this.handed.set(i, step);
  }

  private saved(): string {
    return JSON.stringify(saveWorld(this.world));
  }

  /** Online, call before the host's ending replaces the world: if ours ended the same way, the recording still holds. */
  hostEnding(state: WorldState): void {
    this.confirmed = !this.world.loads && [...this.endings, this.saved()].includes(JSON.stringify(state));
  }

  /** Its keys lead from the start to where the fight is: no other world was loaded on the way (a resync, or arriving mid-match), which no keys lead to. */
  get unbroken(): boolean {
    return this.world.loads === 0 || this.confirmed;
  }

  /** It leads to the fight's deciding blow. */
  get complete(): boolean {
    return !this.spoilt && this.steps > 0 && this.world.endTimer !== null && this.unbroken;
  }

  /** Ship i's keys on a step. */
  at(step: number, i: number): Input {
    return unpackInput(this.packedAt(step, i));
  }
  packedAt(step: number, i: number): number {
    return this.keys[step * this.world.ships.length + i];
  }
}

/** How many steps apart a replay keeps the fight as it was, to go back to. A jump plays at most this many again, unseen. */
const CHECKPOINT_STEPS = 60;
/** How many steps before the moment it goes to a replay is seen from, though not drawn: long enough for a shield to fade in and a blast to be well under way. */
const RUN_IN_STEPS = 120;
/** How many of those steps make a frame. */
const RUN_IN_FRAME = 4;

/** A fight as it was before one of its steps: the world, and what isn't saved with it. */
interface Checkpoint {
  world: WorldState;
  energyUsed: number[];
  pilots: (PilotMemory | null)[];
}

/** A recorded fight, played again in a world of its own. */
export class Replay {
  readonly recording: Recording;
  readonly world: Fight;
  paused = false;
  slow = false;
  /** Its place on the timeline is being dragged: it stands still, whether paused or not. */
  held = false;
  /** It has yet to `land` on the moment it was sent to, or starts at. */
  jumped = true;
  private step = 0;
  /** The first step in which a computer pilot pressed something else than was recorded: from there on it is another fight. */
  strayed: number | null = null;
  /** The step it is on its way to, unseen: where it starts, or the last jump. */
  private target: number;
  /** The whole rock that each piece of a broken one so far came from, by id: a view made in the middle of the fight can't know. */
  readonly rockOrigins = new Map<number, number>();
  /** The fight before every CHECKPOINT_STEPS'th step, as far as it has been played. */
  private readonly checkpoints: Checkpoint[] = [];
  /**
   * The computer's pilots fly again, though what they pressed is recorded: they draw from the
   * world's random numbers, and without them everything else would draw others.
   */
  private readonly pilots: (AIPilot | null)[];

  /** `seconds`: how much of the end to show at first, counted back from when the world stops waiting to show the result. */
  constructor(recording: Recording, seconds = Infinity) {
    this.recording = recording;
    const { game, seats, options } = recording.setup;
    this.world = new Fight(game, seats, { ...options, seed: recording.world.seed });
    this.pilots = this.world.ships.map((s, i) => (seats[i].human ? null : new AIPilot(this.world, s, seats[i].skill)));
    this.target = Math.max(0, recording.steps - Math.round(seconds / this.world.dt));
  }

  /** The step its run-in starts from. */
  private get runIn(): number {
    return Math.max(0, this.target - RUN_IN_STEPS);
  }
  /** It has got near enough to the part to show to `land`. */
  get ready(): boolean {
    return this.step >= this.runIn;
  }
  get over(): boolean {
    return this.step >= this.recording.steps;
  }
  /** The step that comes next. */
  get at(): number {
    return this.step;
  }
  get still(): boolean {
    return this.paused || this.held;
  }
  /** How long the whole fight took, in seconds. */
  get length(): number {
    return this.recording.steps * this.world.dt;
  }
  /** How far into the fight it is, or is on its way to: from 0, the start, to 1, the end. */
  get position(): number {
    return Math.max(this.step, this.target) / this.recording.steps;
  }

  /** The start of the next step: what was called for before it, and what each ship then does. */
  think(): Input[] {
    this.makeRecordedCalls();
    const { step } = this;
    return this.pilots.map((p, i) => this.inputOf(p, i, step));
  }

  /** Make the calls that were made at this step: for a way out, or for help. */
  private makeRecordedCalls(): void {
    const { recording, step } = this;
    for (const call of recording.calls) {
      if (call.step !== step) continue;
      if (call.kind === 'wayOut') callWayOut(this.world, OURS);
      else sendHelp(this.world, call.kind, recording.setup.help!, call.seat);
    }
  }

  /** Seat i's keys at a step: as recorded, or as its computer pilot flies again, which notes if that strays. */
  private inputOf(pilot: (typeof this.pilots)[number], i: number, step: number): Input {
    const { recording } = this;
    if (!pilot || recording.isHanded(i, step)) return recording.at(step, i);
    const input = pilot.update();
    if (step < recording.steps && packInput(input) !== (recording.packedAt(step, i) & CONTROL_BITS))
      this.strayed ??= step;
    return input;
  }

  /** Play the fight's next step. */
  advance(): void {
    if (this.over) return;
    if (this.step % CHECKPOINT_STEPS === 0) this.checkpoints[this.step / CHECKPOINT_STEPS] ??= this.checkpoint();
    const inputs = this.think();
    const seen = this.world.events.length;
    this.world.step(inputs);
    this.step++;
    this.noteRockOrigins(seen);
  }

  /** Take down which rock the pieces of each one that broke came from, from the world's events after the first `seen`. */
  private noteRockOrigins(seen: number): void {
    for (const ev of this.world.events.slice(seen)) {
      if (ev.type === 'explosion' && ev.id !== undefined)
        for (const id of ev.pieces ?? []) this.rockOrigins.set(id, this.rockOrigins.get(ev.id) ?? ev.id);
    }
  }

  /** Go to a position, forwards or back. `catchUp` until it is `ready`, then `land`. */
  seek(position: number): void {
    this.jumped = true;
    this.target = Math.round(clamp01(position) * this.recording.steps);
    this.restoreNearer();
  }

  /** Go to the last checkpoint before the run-in, if the run-in is behind or that checkpoint is ahead of where it is. */
  private restoreNearer(): void {
    const nearest = Math.min(Math.floor(this.runIn / CHECKPOINT_STEPS), this.checkpoints.length - 1);
    if (this.runIn < this.step || nearest * CHECKPOINT_STEPS > this.step) this.restore(nearest);
  }

  /** Play on towards the part to show, unseen and unheard, for about `ms` milliseconds at most: a long fight can take a phone a second. */
  catchUp(ms: number): void {
    this.unheard(() => {
      for (const end = performance.now() + ms; !this.ready && performance.now() < end; ) this.advance();
    });
    this.world.drainEvents(); // what happened on the way is not for showing
  }

  /** Once `ready`: play the last steps to the part to show, unheard. `show` is called for each frame of them, with its seconds. */
  land(show?: (dt: number) => void): void {
    this.unheard(() => {
      show?.(0); // what is there before the first step, or a rock that breaks on it was never seen
      while (this.step < this.target) {
        const from = this.step;
        while (this.step < this.target && this.step < from + RUN_IN_FRAME) this.advance();
        show?.((this.step - from) * this.world.dt);
      }
    });
    this.world.drainEvents();
    this.jumped = false;
  }

  private unheard(play: () => void): void {
    const { onEvent } = this.world;
    this.world.onEvent = undefined;
    try {
      play();
    } finally {
      this.world.onEvent = onEvent;
    }
  }

  private checkpoint(): Checkpoint {
    return {
      world: saveWorld(this.world),
      energyUsed: [...this.world.energyUsed],
      pilots: this.pilots.map((p) => p?.memory() ?? null),
    };
  }

  private restore(index: number): void {
    const { world, energyUsed, pilots } = this.checkpoints[index];
    loadWorld(this.world, world);
    this.world.energyUsed = [...energyUsed];
    this.pilots.forEach((p, i) => p?.remember(pilots[i]!));
    this.step = index * CHECKPOINT_STEPS;
  }
}
