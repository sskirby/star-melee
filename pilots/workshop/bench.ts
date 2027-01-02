#!/usr/bin/env node
// The bench that a pilot is built on: it holds the program and its saved versions, and does what the tools say. It runs
// code we don't trust, so it is a program of its own that has access to nobody's account, and gets its orders from talk.ts (see startBench).

import { counted } from '../../src/maths/util.ts';
import { createHash } from 'node:crypto';
import { fork } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Config, Slot } from '../../src/config/types.ts';
import { loadConfig } from '../../src/config/config.ts';
import { readShipped } from '../../src/config/shipped-config.ts';
import { COMPUTERS, type Bout, type Entrant, type Result } from '../bouts.ts';
import { flyAll, type Limits } from '../pool.ts';
import { deathsIn, KILLERS, table } from '../authors/brief.ts';
import { moment, timeline, type Flight } from './replay.ts';
import { beyondLuck, byArena, gapInWords, inWords, pointsOf, scoreOf, seatOf } from './score.ts';
import { CHECK_PAIRS, PRACTICE_PAIRS, PRACTICE_SHIPS } from './ships.ts';
import { CHECKS, FIGHTS } from './terms.ts';
import {
  CHECK_ARENAS,
  CHECK_FIGHTS,
  KEPT,
  MOST_AT_ONCE,
  RIVALS,
  SKILLS,
  USUAL_FOES,
  USUALLY,
  wrongWith,
  type Input,
  type ToolName,
} from './tools.ts';

/** Practice arenas have these seeds and up. */
const FIRST_SEED = 1_000_000;
/** The arenas of the checks have these. They come after all that can be practised in. */
const CHECK_SEED = 1_500_000;
/** The arenas in which the saved versions are compared in the end, against each computer pilot and rival. They come after all that can have been practised in. */
const FINAL_ARENAS = 24,
  FINAL_SEED = 2_000_000;
/** So many of the best then fly in this many times as many more, as the first round can't tell close ones apart. */
const FINALISTS = 4,
  MORE_ARENAS = 3;
/** What the rivals count there, and the computer pilots the rest: as much as pilots by models do among those that grade (nine of twelve, grade.ts). */
const RIVALS_COUNT = 0.75;
/** In fewer arenas than this two programs that do the same by luck can't be told from two that really do. */
const ENOUGH_ARENAS = 6;

/** What a pilot fought, and the number that each fight is kept under. */
interface Fought {
  results: Result[];
  numbers: Map<Result, number>;
}

/** Somebody in a fight, as it is kept: a computer pilot, or a program by its hash. */
interface Seat {
  name: string;
  skill?: Entrant['skill'];
  hash?: string;
  without?: Slot;
}
interface Flown {
  bout: Bout;
  /** Who sat where, and which seat was the author's. */
  seats: [Seat, Seat];
  mine: number;
  /** How it went, so that nobody has to fly or pay for it again. */
  came: Pick<Result, 'points' | 'seconds' | 'body' | 'ends' | 'faults'>;
}

export interface Bench {
  code: string | null;
  versions: { name: string; hash: string; note: string }[];
  /** Every program that has flown, by its hash. */
  programs: Record<string, string>;
  fights: Flown[];
  nextArena: number;
  /** Programs that were checked in ships set aside, with what they got in each arena there and in the practice ships (null if it ran for far too long), and whether their code went wrong. */
  checks: { hash: string; got: { aside: number[]; practised: number[] } | null; wrong: boolean }[];
  /** What the tools answered last, by the ids of the questions: whoever asks again after a crash gets the same. */
  answers: Record<string, string>;
  /** The version that counts, once that is settled. */
  chosen?: {
    name: string;
    score: string;
    /** In how many arenas it got that. */
    arenas: number;
  };
}

/** Something the author did wrong, which it is told. */
class Wrong extends Error {}

/** Which versions are compared in the end: the last few, each program once, by its latest name. */
export const contenders = (versions: Bench['versions']): Bench['versions'] =>
  versions.filter((v, n) => !versions.slice(n + 1).some((later) => later.hash === v.hash)).slice(-KEPT);

export class Workbench {
  readonly state: Bench;
  private readonly folder: string;
  private readonly name: string;
  private readonly limits: Limits;
  /** What flies the fights. */
  private readonly flyBouts: typeof flyAll;
  readonly rivals: Record<string, string>;
  private readonly roster: Config;
  /** The fight looked into last, as most are looked into more than once. */
  private last: { fight: number; flight: Flight } | null = null;

  /** Goes on with what is in the folder, if there is something. `flyBouts`: for tests, which can make the results up. */
  static async open(folder: string, name: string, limits: Limits = {}, flyBouts = flyAll): Promise<Workbench> {
    const text = await readFile(path.join(folder, `${name}.bench.json`), 'utf8').catch((e: NodeJS.ErrnoException) => {
      if (e.code === 'ENOENT') return null;
      throw e;
    });
    const state =
      text === null
        ? { code: null, versions: [], programs: {}, fights: [], nextArena: 0, checks: [], answers: {} }
        : (JSON.parse(text) as Bench);
    // (Its author could practise in all the ships that are now for checks.)
    if (!state.checks)
      throw new Error(
        `${name} was begun before ships were set aside for checks, so it can't be gone on with. Take a new folder`,
      );
    return new Workbench(folder, name, limits, flyBouts, state, {
      rivals: Object.fromEntries(await Promise.all(RIVALS.map(async (r) => [r, await codeOf(r)]))),
      roster: loadConfig(readShipped),
    });
  }

  private constructor(
    folder: string,
    name: string,
    limits: Limits,
    flyBouts: typeof flyAll,
    state: Bench,
    { rivals, roster }: { rivals: Workbench['rivals']; roster: Workbench['roster'] },
  ) {
    this.folder = folder;
    this.name = name;
    this.limits = limits;
    this.flyBouts = flyBouts;
    this.state = state;
    this.rivals = rivals;
    this.roster = roster;
  }

  get fightsLeft(): number {
    return FIGHTS - this.state.fights.length - this.state.checks.length * CHECK_FIGHTS;
  }

  /** Does what these ask, one after the other. */
  async answer(calls: readonly { id: string; tool: string; input: unknown }[]): Promise<string[]> {
    const { state } = this;
    // (Those of an earlier turn aren't asked for again.)
    state.answers = Object.fromEntries(
      calls.flatMap(({ id }) => (Object.hasOwn(state.answers, id) ? [[id, state.answers[id]]] : [])),
    );
    for (const { id, tool, input } of calls) {
      if (Object.hasOwn(state.answers, id)) continue;
      // (Work that goes on may lead to a better version.)
      delete state.chosen;
      state.answers[id] = await this.use(tool, input);
      await this.save();
    }
    return calls.map(({ id }) => state.answers[id]);
  }

  private async use(tool: string, input: unknown): Promise<string> {
    const wrong = wrongWith(tool, input);
    if (wrong) return `That didn't work. ${wrong}.`;
    try {
      return await this.do(tool as ToolName, input as Input);
    } catch (e) {
      if (e instanceof Wrong) return `That didn't work. ${e.message}.`;
      throw e;
    }
  }

  private async do(tool: ToolName, input: Input): Promise<string> {
    const { state } = this;
    switch (tool) {
      case 'write_program':
        state.code = input.code as string;
        return this.tryOut();
      case 'edit_program':
        return this.edit(input.old as string, input.new as string);
      case 'read_program':
        return this.read(
          (input.version as string | undefined) ?? 'current',
          input.from as number | undefined,
          input.to as number | undefined,
        );
      case 'restore_version':
        state.code = this.programOf(input.version as string);
        return `The current program is ${input.version as string} again.`;
      case 'save_version':
        return this.saveVersion((input.note as string | undefined) ?? '');
      case 'fly':
        return this.fly(input);
      case 'compare':
        return this.compare(input);
      case 'check':
        return this.check((input.version as string | undefined) ?? 'current');
      case 'inspect_fight': {
        const n = input.fight as number,
          { flight, mine } = await this.flight(n),
          log = flight.result.logs[mine];
        return [
          this.told(n, flight.result),
          timeline(this.roster, flight, mine, input.from as number | undefined, input.to as number | undefined),
          log.length ? `What your pilot logged:\n${log.join('\n')}` : 'Your pilot logged nothing.',
        ].join('\n\n');
      }
      case 'inspect_moment': {
        const { flight, mine } = await this.flight(input.fight as number);
        return moment(this.roster, flight, mine, input.time as number);
      }
    }
  }

  // ---------------------------------------------------------------- the program

  private programOf(version: string): string {
    const { code, versions, programs } = this.state;
    if (version === 'current') {
      if (code === null) throw new Wrong('There is no program yet. Write one with `write_program`');
      return code;
    }
    const found = versions.find((v) => v.name === version);
    if (!found)
      throw new Wrong(
        `There is no version ${version}. There ${versions.length ? `are ${versions.map((v) => v.name).join(', ')}` : 'are none yet'}`,
      );
    return programs[found.hash];
  }

  private edit(old: string, now: string): Promise<string> {
    const code = this.programOf('current'),
      at = old ? code.indexOf(old) : -1;
    if (at < 0) throw new Wrong("That piece isn't in the program. It has to be the same to the letter, spaces too");
    if (code.includes(old, at + 1))
      throw new Wrong('That piece is there more than once. Give more of what is around it');
    this.state.code = code.slice(0, at) + now + code.slice(at + old.length);
    return this.tryOut();
  }

  /** Whether the current program can be loaded, tried out in a moment of a fight. */
  private async problem(): Promise<string | null> {
    const bouts: Bout[] = [{ seats: [0, 1], ship: PRACTICE_SHIPS[0], seed: FIRST_SEED, arena: 0 }];
    const {
      results: [result],
    } = await this.flyBouts([{ name: 'you', code: this.programOf('current') }, COMPUTERS[0]], bouts, {
      patience: 60_000,
      ...this.limits,
      seconds: 1,
    });
    return result ? result.faults[0].first : 'it ran for far too long';
  }

  private async tryOut(): Promise<string> {
    const { code } = this.state,
      bad = await this.problem();
    return `The program has ${counted(code!.split('\n').length, 'line')}. ${bad ? `Something is wrong with it, in the first second of a fight: ${bad}` : 'It can be loaded, and flew for a second without a fault.'}`;
  }

  private read(version: string, from = 1, to = Infinity): string {
    const lines = this.programOf(version).split('\n');
    return (
      lines
        .map((line, n) => `${n + 1}\t${line}`)
        .slice(Math.max(0, Math.floor(from) - 1), to)
        .join('\n') || `There is nothing there: the program has ${counted(lines.length, 'line')}.`
    );
  }

  private async saveVersion(note: string): Promise<string> {
    const code = this.programOf('current'),
      bad = await this.problem();
    if (bad) throw new Wrong(`The program goes wrong in the first second of a fight, so it isn't saved: ${bad}`);
    const version = { name: `v${this.state.versions.length + 1}`, hash: this.keep(code), note: note.slice(0, 200) };
    this.state.versions.push(version);
    return `Saved as ${version.name}.`;
  }

  private keep(code: string): string {
    const hash = hashOf(code);
    this.state.programs[hash] = code;
    return hash;
  }

  // ---------------------------------------------------------------- fights

  private seat(name: string, without?: Slot): Seat {
    if (isRival(name)) return { name, hash: this.keep(this.rivals[name]) };
    return isSkill(name)
      ? { name, skill: name }
      : { name, hash: this.keep(this.programOf(name)), ...(without ? { without } : {}) };
  }
  private entrant = ({ name, skill, hash, without }: Seat): Entrant => ({
    name,
    ...(skill ? { skill } : { code: this.state.programs[hash!] }),
    ...(without ? { without } : {}),
  });

  /** The fights that these tools ask for: `me` against each of the foes, in the same arenas. */
  private plan(input: Input, foes: number, pilots: number): { bouts: Bout[]; first: number } {
    const wanted = (input.fights as number | undefined) ?? USUALLY,
      arenas = Math.max(1, Math.round(wanted / foes / 2)),
      all = arenas * foes * 2 * pilots;
    if (all > MOST_AT_ONCE) throw new Wrong(`That would be ${all} fights, and ${MOST_AT_ONCE} are the most at once`);
    const first = Math.floor((input.first_arena as number | undefined) ?? this.state.nextArena);
    if (first > this.state.nextArena)
      throw new Wrong(
        `\`first_arena\` is for arenas that were flown before, or the next new one, ${this.state.nextArena}`,
      );
    const own = input.ships as string[] | undefined,
      theirs = input.enemy_ships as string[] | undefined,
      same = input.same_ship as boolean | undefined;
    const pairs = shipPairs(own, theirs, same);
    const bouts: Bout[] = [];
    for (let foe = 1; foe <= foes; foe++)
      for (let arena = first; arena < first + arenas; arena++)
        bouts.push(...bothPlaces(foe, arena, pairs[arena % pairs.length], !!(own || theirs)));
    return { bouts, first };
  }

  /**
   * Flies the same fights with each of these pilots against the foes, and notes them down. `numbers` has the number of each.
   * One that was flown before would go the same way, so it isn't flown or counted again.
   */
  private async flights(pilots: readonly Seat[], foes: readonly Seat[], bouts: readonly Bout[]): Promise<Fought[]> {
    const { state } = this,
      before = new Map(state.fights.map((f, n) => [sameness(f.bout, f.seats, f.mine), n + 1]));
    const planned = pilots.map((pilot) => {
      const seats = [pilot, ...foes],
        olds = bouts.map((b) =>
          before.get(
            sameness(
              b,
              b.seats.map((n) => seats[n]),
              seatOf(b, 0),
            ),
          ),
        );
      return { seats, olds, fresh: bouts.filter((_, n) => !olds[n]) };
    });
    const all = planned.reduce((sum, p) => sum + p.fresh.length, 0);
    if (all > this.fightsLeft)
      throw new Wrong(`That would be ${counted(all, 'new fight')}, and you have ${this.fightsLeft} left`);
    state.nextArena = Math.max(state.nextArena, bouts.at(-1)!.arena + 1);
    const flown: ((typeof planned)[number] & { results: Result[] })[] = [];
    for (const plan of planned) {
      const { seats, fresh } = plan,
        { results, disqualified } = await this.flyBouts(seats.map(this.entrant), fresh, this.limits);
      if (disqualified.length)
        throw new Wrong(
          `${disqualified.map((n) => seats[n].name).join(' and ')} ran for far too long and was stopped, so none of these fights count. A pilot that does this in the end is disqualified`,
        );
      flown.push({ ...plan, results });
    }
    return flown.map(({ seats, olds, results }) => this.withEarlier(bouts, olds, seats, results));
  }

  /** Keeps what was flown, and puts it in its place among what had been flown before: `olds` has the number of that. */
  private withEarlier(
    bouts: readonly Bout[],
    olds: readonly (number | undefined)[],
    seats: readonly Seat[],
    flown: Result[],
  ): Fought {
    const numbers = this.note(seats, flown),
      fresh = flown.values();
    const results = bouts.map((bout, n) => {
      const old = olds[n];
      if (!old) return fresh.next().value!;
      const again: Result = { ...bout, ...this.state.fights[old - 1].came, logs: [[], []] };
      numbers.set(again, old);
      return again;
    });
    return { numbers, results };
  }

  private note(seats: readonly Seat[], results: readonly Result[]): Map<Result, number> {
    const numbers = new Map<Result, number>();
    for (const r of results) {
      const { seats: at, ship, otherShip, seed, arena, points, seconds, body, ends, faults } = r;
      numbers.set(
        r,
        this.state.fights.push({
          bout: { seats: [0, 1], ship, otherShip, seed, arena },
          seats: [seats[at[0]], seats[at[1]]],
          mine: seatOf(r, 0),
          came: { points, seconds, body, ends, faults },
        }),
      );
    }
    return numbers;
  }

  private foes(input: Input): Seat[] {
    return [...new Set((input.against as string[] | undefined) ?? USUAL_FOES)].map((name) => this.seat(name));
  }

  private async fly(input: Input): Promise<string> {
    const me = this.seat((input.version as string | undefined) ?? 'current'),
      foes = this.foes(input);
    if (me.skill || isRival(me.name)) throw new Wrong('Give one of your versions to fly');
    const { bouts, first } = this.plan(input, foes.length, 1),
      [{ results, numbers }] = await this.flights([me], foes, bouts);
    const mine = results.map((r) => ({
      r,
      seat: seatOf(r, 0),
      points: pointsOf(r, 0),
      foe: foes[r.seats[1 - seatOf(r, 0)] - 1].name,
    }));
    const faults = mine.reduce((t, m) => t + m.r.faults[m.seat].count, 0),
      broke = mine.find((m) => m.r.faults[m.seat].first);
    const lines = mine
        .filter((m) => m.points < 1)
        .slice(0, 40)
        .map((m) => `- ${this.told(numbers.get(m.r)!, m.r)}`),
      won = mine
        .filter((m) => m.points === 1)
        .slice(0, 5)
        .map((m) => numbers.get(m.r)!);
    return [
      `${me.name} got ${inWords(scoreOf([...byArena(results, 0).values()]))} of the points, in ${results.length} fights in arenas ${first} to ${bouts.at(-1)!.arena}.`,
      table(mine, 'against', (m) => m.foe),
      table(mine, 'round a', (m) => m.r.body),
      `By your ship, won-drawn-lost: ${tally(mine, (m) => shipOf(m.r, m.seat))}.`,
      `By the enemy's ship: ${tally(mine, (m) => shipOf(m.r, 1 - m.seat))}.`,
      `How your ship was lost: ${deathsIn(mine.map((m) => m.r.ends[m.seat]))}.`,
      broke
        ? `Your code went wrong ${counted(faults, 'time')}. The first, ${broke.r.faults[broke.seat].first}`
        : 'Your code never went wrong.',
      lines.length
        ? `Fights it didn't win${lines.length === 40 ? ' (the first 40)' : ''}:\n${lines.join('\n')}`
        : 'It won them all.',
      ...(won.length ? [`Some that it won: ${won.map((n) => `#${n}`).join(', ')}.`] : []),
    ].join('\n\n');
  }

  private async compare(input: Input): Promise<string> {
    const without = input.b_without as Slot | undefined,
      foes = this.foes(input),
      [a, b] = [this.seat(input.a as string), this.seat(input.b as string, without)];
    if ([a, b].some((s) => s.skill || isRival(s.name))) throw new Wrong('Give two of your versions to compare');
    if (a.hash === b.hash && !without) throw new Wrong('Those are the same program');
    const { bouts, first } = this.plan(input, foes.length, 2);
    const flown = await this.flights([a, b], foes, bouts);
    const [one, other] = flown.map((f) => byArena(f.results, 0)),
      names = [a.name, without ? `${b.name} without its ${without}` : b.name];
    const gap = scoreOf([...one].map(([arena, share]) => other.get(arena)! - share));
    const differ = differing(flown[0], flown[1]);
    return [
      `In arenas ${first} to ${bouts.at(-1)!.arena}, ${bouts.length} fights each: ${names[0]} got ${inWords(scoreOf([...one.values()]))} of the points, and ${names[1]} ${inWords(scoreOf([...other.values()]))}.`,
      `The difference is ${gapInWords(gap)} points in a hundred for ${names[1]}. ${verdictOn(gap, one.size)}`,
      `${names[1]} did better in ${countedWithNumbers(differ.filter((d) => d.gain > 0))} and worse in ${countedWithNumbers(differ.filter((d) => d.gain < 0))}.`,
      ...(differ.length
        ? [
            `Points that ${names[1]} gained or lost by your ship: ${gains(differ, (r) => shipOf(r, seatOf(r, 0)))}.`,
            `By the enemy's ship: ${gains(differ, (r) => shipOf(r, 1 - seatOf(r, 0)))}.`,
            'Look into the two fights of a pair with `inspect_fight` to see what the change did.',
          ]
        : []),
    ].join('\n\n');
  }

  /** What a pilot of an old fight is called by now: `current` may since have been saved, or changed. */
  private nameOf({ name, hash }: Seat): string {
    const { code, versions } = this.state;
    if (!hash || isRival(name)) return name;
    return (
      versions.find((v) => v.hash === hash)?.name ??
      (code !== null && hashOf(code) === hash ? 'current' : 'a program that you changed since')
    );
  }

  /** How a program does in ships that its author can't practise in. It isn't told which they are, and can't look into these fights. */
  private async check(version: string): Promise<string> {
    const { checks } = this.state,
      me = this.seat(version);
    if (me.skill || isRival(me.name)) throw new Wrong('Give one of your versions to check');
    if (!checks.some((c) => c.hash === me.hash)) await this.flyCheck(me);
    return this.checkReport(checks.find((c) => c.hash === me.hash)!);
  }

  /** Flies a version in the ships set aside, and in the practice ships in as many arenas, and notes what it got. */
  private async flyCheck(me: Seat): Promise<void> {
    const { checks } = this.state;
    if (checks.length >= CHECKS) throw new Wrong(`You have used all your ${CHECKS} checks`);
    if (this.fightsLeft < CHECK_FIGHTS)
      throw new Wrong(`A check takes ${CHECK_FIGHTS} fights, and you have ${this.fightsLeft} left`);
    const foes = USUAL_FOES.map((name) => this.seat(name)),
      seats = [me, ...foes],
      { results, disqualified } = await this.flyBouts(
        seats.map(this.entrant),
        [...checkBouts(CHECK_PAIRS, foes.length, 0), ...checkBouts(PRACTICE_PAIRS, foes.length, CHECK_ARENAS)],
        this.limits,
      );
    const slow = disqualified.find((n) => n > 0);
    if (slow !== undefined) throw new Error(`${seats[slow].name} ran for far too long, so nothing can be checked`);
    // (One that hangs is noted too: with checks for nothing an author could find out about the ships.)
    checks.push({
      hash: me.hash!,
      got: disqualified.length
        ? null
        : { aside: sharesIn(results, { aside: true }), practised: sharesIn(results, { aside: false }) },
      wrong: results.some((r) => r.faults[seatOf(r, 0)].count > 0),
    });
  }

  /** The checks so far, as a table, and how this one compares with the others. */
  private checkReport(now: Bench['checks'][number]): string {
    const { checks } = this.state,
      nameOf = (c: typeof now) => this.nameOf({ name: 'current', hash: c.hash });
    const lines = checks.map((c, n) => {
      const scores = c.got
        ? `${inWords(scoreOf(c.got.aside))} | ${inWords(scoreOf(c.got.practised))}`
        : 'ran for far too long |';
      const faulty = c.wrong ? 'yes' : 'no',
        wentWrong = c.got ? faulty : '?';
      return `| ${n + 1} | ${nameOf(c)}${c === now ? ' (this one)' : ''} | ${scores} | ${wentWrong} |`;
    });
    const change = (from: number[], to: number[]) => {
      const gap = scoreOf(to.map((share, n) => share - from[n]));
      return `${gapInWords(gap)}${beyondLuck(gap) ? '' : ', which can be luck'}`;
    };
    const changes = checks.flatMap((c, n) =>
      c === now || !c.got || !now.got
        ? []
        : [
            `- From check ${n + 1} (${nameOf(c)}) to this one: ${change(c.got.aside, now.got.aside)}, in the ships set aside. ${change(c.got.practised, now.got.practised)}, in the practice ships.`,
          ],
    );
    return [
      [
        '| check | program | ships set aside | practice ships | its code went wrong |',
        '|---|---|---|---|---|',
        ...lines,
      ].join('\n'),
      ...(changes.length ? [`In the same arenas, in points in a hundred:\n${changes.join('\n')}`] : []),
      `You have ${counted(CHECKS - checks.length, 'check')} left.`,
    ].join('\n\n');
  }

  /** One line on a fight. */
  private told(n: number, r?: Result): string {
    const { bout, seats, mine } = this.state.fights[n - 1],
      ships = [bout.ship, bout.otherShip ?? bout.ship],
      points = r && pointsOf(r, 0);
    const how = r
      ? `, ${{ 1: 'won', 0.5: 'drawn', 0: 'lost' }[points!]} after ${r.seconds.toFixed(0)} s${points === 0 ? ` (${KILLERS[r.ends[mine].killer ?? 'combat']})` : ''}, round a ${r.body}`
      : '';
    return `#${n}: ${ships[mine]} against ${this.nameOf(seats[1 - mine])} in ${ships[1 - mine]}${how}`;
  }

  /** A fight to look into. It is flown again first, with its keys kept. */
  private async flight(fight: number): Promise<{ flight: Flight; mine: number }> {
    const flown = this.state.fights[fight - 1];
    if (!flown) throw new Wrong(`There is no fight ${fight}`);
    if (this.last?.fight !== fight) {
      const seats = flown.seats.map(this.entrant),
        {
          results: [result],
        } = await this.flyBouts(seats, [{ ...flown.bout, record: true }], this.limits);
      if (!result) throw new Wrong('A program ran for far too long in it');
      this.last = { fight, flight: { result, seats } };
    }
    return { flight: this.last.flight, mine: flown.mine };
  }

  // ---------------------------------------------------------------- the end

  /** Settles which version counts: the best of the last few, in arenas that none has practised in, in two rounds. Null if there is none that can fly. */
  async choose(arenas = FINAL_ARENAS): Promise<Bench['chosen'] | null> {
    const { state } = this;
    if (state.chosen) return state.chosen;
    // (Its author may have run out of money before it could save it.)
    if (state.code !== null && hashOf(state.code) !== state.versions.at(-1)?.hash && !(await this.problem()))
      await this.saveVersion('as it stood in the end');
    const versions = contenders(state.versions);
    if (!versions.length) return null;
    const all = await this.finalRound(
        versions.map((v) => ({ v, got: [] })),
        0,
        arenas,
      ),
      few = all.slice(0, FINALISTS).sort((a, b) => versions.indexOf(a.v) - versions.indexOf(b.v));
    // (With one left there is nothing to choose, but its score gets surer.)
    const best = few.length ? (await this.finalRound(few, arenas, arenas * MORE_ARENAS))[0] : undefined;
    if (!best) return null;
    await mkdir(path.join(this.folder, 'final'), { recursive: true });
    await writeFile(path.join(this.folder, 'final', `${this.name}.js`), state.programs[best.v.hash]);
    state.chosen = { name: best.v.name, score: inWords(scoreOf(best.got)), arenas: best.got.length };
    await this.save();
    return state.chosen;
  }

  /**
   * Flies these versions against the computer pilots and rivals in so many arenas from this one on, and adds what each got there,
   * by arena, to what it had. The best come first. One that ran for far too long is left out.
   */
  private async finalRound(some: readonly Contender[], first: number, many: number): Promise<Contender[]> {
    const foes: Entrant[] = [...COMPUTERS, ...RIVALS.map((name) => ({ name, code: this.rivals[name] }))];
    const { results, disqualified } = await this.flyBouts(
      [...some.map(({ v }) => ({ name: v.name, code: this.state.programs[v.hash] })), ...foes],
      finalBouts(some.length, foes.length, first, many),
      this.limits,
    );
    const slow = disqualified.find((n) => n >= some.length);
    if (slow !== undefined)
      throw new Error(`${foes[slow - some.length].name} ran for far too long, so no version can be chosen`);
    return (
      some
        .flatMap(({ v, got }, me) =>
          disqualified.includes(me) ? [] : [{ v, got: [...got, ...countedByArena(results, me, some.length)] }],
        )
        // (Of two that did as well, the later first.)
        .reverse()
        .sort((a, b) => scoreOf(b.got).share - scoreOf(a.got).share)
    );
  }

  private async save(): Promise<void> {
    const file = path.join(this.folder, `${this.name}.bench.json`);
    await writeFile(`${file}.new`, JSON.stringify(this.state));
    await rename(`${file}.new`, file);
  }
}

const codeOf = (rival: string) => readFile(new URL(`./rivals/${rival}.js`, import.meta.url), 'utf8');

const hashOf = (code: string) => createHash('sha256').update(code).digest('hex').slice(0, 16);

const isRival = (name: string): name is (typeof RIVALS)[number] => (RIVALS as readonly string[]).includes(name);

const isSkill = (name: string): name is (typeof SKILLS)[number] => (SKILLS as readonly string[]).includes(name);

/** What two fights have in common that must go the same way. */
const sameness = ({ ship, otherShip, seed }: Bout, seats: readonly Seat[], mine: number) =>
  JSON.stringify([ship, otherShip ?? ship, seed, mine, ...seats.map((s) => [s.skill ?? s.hash, s.without])]);

/** Whether the gap between two programs, seen in so many arenas, means anything. */
function verdictOn(gap: ReturnType<typeof scoreOf>, arenas: number): string {
  if (arenas < ENOUGH_ARENAS) return 'These are too few arenas to tell.';
  return beyondLuck(gap) ? 'That is more than luck explains.' : 'That can be luck.';
}

/** The fights of two programs, in the same places, that came out otherwise: what the second gained, and their numbers. */
function differing(one: Fought, other: Fought): { gain: number; r: Result; text: string }[] {
  return one.results.flatMap((r, n) => {
    const s = other.results[n],
      [p, q] = [pointsOf(r, 0), pointsOf(s, 0)];
    return p === q ? [] : [{ gain: q - p, r, text: `#${one.numbers.get(r)!} and #${other.numbers.get(s)!}` }];
  });
}

/** How many these are, and the numbers of the first few. */
function countedWithNumbers(fights: readonly { text: string }[]): string {
  if (!fights.length) return 'no fight';
  const first = fights
    .slice(0, 8)
    .map((d) => d.text)
    .join(', ');
  return `${counted(fights.length, 'fight')} (${first}${fights.length > 8 ? '...' : ''})`;
}

/** How fights went by something about them, in one line. */
const tally = <T extends { points: number }>(fought: readonly T[], by: (m: T) => string): string =>
  [...Map.groupBy(fought, by)]
    .map(([name, some]) => `${name} ${[1, 0.5, 0].map((p) => some.filter((m) => m.points === p).length).join('-')}`)
    .join(', ');

const shipOf = (r: Result, seat: number): string => [r.ship, r.otherShip ?? r.ship][seat];

/** What was gained by something about the fights, in one line, from the most to the least. */
const gains = (differ: readonly { gain: number; r: Result }[], by: (r: Result) => string): string =>
  [...Map.groupBy(differ, (d) => by(d.r))]
    .map(([name, some]) => ({ name, sum: some.reduce((t, d) => t + d.gain, 0) }))
    .sort((a, b) => b.sum - a.sum)
    .map(({ name, sum }) => `${name} ${sum > 0 ? '+' : ''}${sum}`)
    .join(', ');

/** The ships of the fights that are asked for, the author's first: in turn, in arena after arena. */
function shipPairs(
  own: readonly string[] | undefined,
  theirs: readonly string[] | undefined,
  same: boolean | undefined,
): readonly (readonly [string, string])[] {
  if (same && theirs) throw new Wrong('Give `enemy_ships` or `same_ship`, not both');
  if (same) return (own ?? PRACTICE_SHIPS).map((s): [string, string] => [s, s]);
  return own || theirs ? crossed(own ?? PRACTICE_SHIPS, theirs ?? PRACTICE_SHIPS) : PRACTICE_PAIRS;
}

/** Each of these ships against each of those, so that few fights already have many of both. */
function crossed(own: readonly string[], theirs: readonly string[]): [string, string][] {
  return Array.from({ length: theirs.length }, (_, shift) =>
    own.map((s, n): [string, string] => [s, theirs[(n + shift) % theirs.length]]),
  ).flat();
}

/** The two fights in one arena against a foe, one from each place. With ships of its choice the author's pilot keeps its ship, and only the places are swapped. */
function bothPlaces(foe: number, arena: number, [mine, other]: readonly [string, string], keepsShip: boolean): Bout[] {
  const seed = FIRST_SEED + arena;
  return [
    { seats: [0, foe], ship: mine, otherShip: other, seed, arena },
    {
      seats: [foe, 0],
      ship: keepsShip ? other : mine,
      otherShip: keepsShip ? mine : other,
      seed,
      arena,
    },
  ];
}

/** A check's fights against so many foes, who come after the pilot in the list: these pairs of ships in arenas from `first` on, each flown from both places. */
function checkBouts(pairs: readonly (readonly [string, string])[], foes: number, first: number): Bout[] {
  return Array.from({ length: foes }, (_, foe) =>
    Array.from({ length: CHECK_ARENAS }, (_a, n): Bout[] => {
      const [ship, otherShip] = pairs[n % pairs.length],
        one = { ship, otherShip, seed: CHECK_SEED + first + n, arena: first + n };
      return [
        { ...one, seats: [0, foe + 1] },
        { ...one, seats: [foe + 1, 0] },
      ];
    }).flat(),
  ).flat();
}

/** What the checked pilot got in each arena of the ships set aside, or of the practice ships, in order. */
const sharesIn = (results: readonly Result[], { aside }: { aside: boolean }): number[] =>
  [
    ...byArena(
      results.filter((r) => r.arena < CHECK_ARENAS === aside),
      0,
    ),
  ]
    .sort(([a], [b]) => a - b)
    .map(([, share]) => share);

/** A version in the running, and what it has got, arena by arena. */
interface Contender {
  v: Bench['versions'][number];
  got: number[];
}

/** The fights of a final round: each of `versions` versions, who come first in the list, against each of the foes after them. */
function finalBouts(versions: number, foes: number, first: number, many: number): Bout[] {
  return Array.from({ length: versions }, (_, me) =>
    Array.from({ length: foes }, (_f, foe) =>
      Array.from({ length: many }, (_a, at): Bout[] => {
        // (In turn in practice ships and in those set aside, or a version that is tuned to the first would win. Spread over the pairs of the first, which are many.)
        const n = first + at,
          turn = Math.floor(n / 2),
          [ship, otherShip] =
            n % 2 ? CHECK_PAIRS[turn % CHECK_PAIRS.length] : PRACTICE_PAIRS[(turn * 25) % PRACTICE_PAIRS.length],
          them = versions + foe,
          one = { ship, otherShip, seed: FINAL_SEED + n, arena: n };
        return [
          { ...one, seats: [me, them] },
          { ...one, seats: [them, me] },
        ];
      }).flat(),
    ).flat(),
  ).flat();
}

/** What a version got in each arena of a final round, with the rivals and the computer pilots counted as they are to be. */
function countedByArena(results: readonly Result[], me: number, versions: number): number[] {
  const against = (rivals: boolean) =>
    byArena(
      results.filter((r) => r.seats.includes(me) && Math.max(...r.seats) - versions >= COMPUTERS.length === rivals),
      me,
    );
  const rivals = against(true);
  return [...against(false)].map(([arena, share]) => share * (1 - RIVALS_COUNT) + rivals.get(arena)! * RIVALS_COUNT);
}

// ---------------------------------------------------------------- a program of its own

/** What talk.ts has of a bench. */
export interface Remote {
  answer(
    calls: readonly { id: string; tool: string; input: unknown }[],
  ): Promise<{ texts: string[]; fightsLeft: number }>;
  choose(): Promise<Bench['chosen'] | null>;
  close(): void;
}

type Order = { calls: Parameters<Workbench['answer']>[0] } | { choose: true };

/**
 * How a bench is started: with none of our keys. Node lets it start no programs and see no files but the game's and those of the run.
 * That is a second wall behind the pilots' sandbox (pilots/guest-pilot.ts), and not a tight one: who breaks out of that can start a thread without it.
 */
export function apart(folder: string): { env: NodeJS.ProcessEnv; execArgv: string[] } {
  const own = realpathSync(folder),
    ours = [new URL('../../', import.meta.url), new URL('../../node_modules/', import.meta.url)].map((u) =>
      realpathSync(u),
    );
  return {
    env: { PATH: process.env.PATH },
    execArgv: [
      '--permission',
      '--allow-worker',
      '--disable-warning=PERM0006',
      ...[own, ...ours].map((f) => `--allow-fs-read=${f}/`),
      `--allow-fs-write=${own}/`,
    ],
  };
}

/** Starts a bench as a program of its own. */
export function startBench(folder: string, name: string): Remote {
  const child = fork(fileURLToPath(import.meta.url), [realpathSync(folder), name], apart(folder));
  const ask = <T>(order: Order) =>
    new Promise<T>((resolve, reject) => {
      const done = () => {
        child.off('message', hear);
        child.off('exit', gone);
      };
      const hear = (what: { answer: T } | { error: string }) => {
        done();
        if ('error' in what) reject(new Error(what.error));
        else resolve(what.answer);
      };
      const gone = () => {
        done();
        reject(new Error('the bench stopped'));
      };
      child.on('message', hear);
      child.on('exit', gone);
      child.send(order, (e) => {
        if (e) {
          done();
          reject(e);
        }
      });
    });
  return {
    answer: (calls) => ask({ calls }),
    choose: () => ask({ choose: true }),
    close: () => {
      child.kill();
    },
  };
}

if (import.meta.main && process.send) {
  const bench = await Workbench.open(process.argv[2], process.argv[3]);
  process.on('disconnect', () => process.exit());
  process.on('message', (order: Order) => {
    const what = async () =>
      'calls' in order ? { texts: await bench.answer(order.calls), fightsLeft: bench.fightsLeft } : bench.choose();
    what().then(
      (answer) => process.send!({ answer }),
      (e: Error) => process.send!({ error: e.stack ?? e.message }),
    );
  });
}
