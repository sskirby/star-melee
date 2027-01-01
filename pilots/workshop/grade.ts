#!/usr/bin/env node
// Grades pilots: the part of their fights that they win against a field that stays the same, in the ships held back and, to
// see how well what they do carries over, in the 24 others (those to practise in and those for checks). See pilots/workshop/README.md.
//
//   node pilots/workshop/grade.ts <folder>/final/*.js             # one arena, flown twice, for each pair of ships and each of the field
//   node pilots/workshop/grade.ts one.js --pairs 12 --seed 5      # a quicker look, in 12 of the 66 pairs

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fail } from '../authors/ask.ts';
import { COMPUTERS, type Bout, type Entrant } from '../bouts.ts';
import { flyAll, type Limits } from '../pool.ts';
import { byArena, inWords, scoreOf, type Score } from './score.ts';
import { HELD_BACK_PAIRS, OTHER_PAIRS } from './ships.ts';

/** The pilots of the first contest (pilots/arena/). Take none out and put none in, or grades can't be compared with older ones. */
const FIRST_CONTEST = [
  'claude-fable-5.2',
  'claude-haiku-5.5',
  'claude-opus-5.6',
  'claude-sonnet-5.6',
  'gemini-4-carbon',
  'gemini-4-neon',
  'gemini-helium',
  'gpt-6.2-sol',
  'gpt-6.3-astra',
];
/** Everybody is graded in the same arenas, which no author hears of. */
const SEED = 3_000_000;

export async function theField(): Promise<Entrant[]> {
  return [
    ...COMPUTERS,
    ...(await Promise.all(
      FIRST_CONTEST.map(async (name) => ({
        name,
        code: await readFile(new URL(`../arena/${name}.js`, import.meta.url), 'utf8'),
      })),
    )),
  ];
}

export interface Grade {
  name: string;
  heldBack: Score | null;
  practised: Score | null;
  /** Against each of the field, in the ships held back. */
  against: Record<string, number>;
}

/** `flyBouts`: for tests, which can make the results up. */
export async function grade(
  pilots: readonly Entrant[],
  field: readonly Entrant[],
  { pairs = HELD_BACK_PAIRS.length, seed = SEED, ...limits }: { pairs?: number; seed?: number } & Limits = {},
  flyBouts = flyAll,
): Promise<Grade[]> {
  const bouts = (of: readonly (readonly [string, string])[], first: number) =>
    pilots.flatMap((_, me) =>
      field.flatMap((_f, n) =>
        of.slice(0, pairs).flatMap(([ship, otherShip], at): Bout[] => {
          const one = { ship, otherShip, seed: seed + first + at, arena: first + at },
            them = pilots.length + n;
          return [
            { ...one, seats: [me, them] },
            { ...one, seats: [them, me] },
          ];
        }),
      ),
    );
  // (The two lists have arenas of their own.)
  const PRACTISED = 1000,
    all = [...bouts(HELD_BACK_PAIRS, 0), ...bouts(OTHER_PAIRS, PRACTISED)];
  const { results, disqualified } = await flyBouts([...pilots, ...field], all, limits);
  const slow = disqualified.find((n) => n >= pilots.length);
  if (slow !== undefined)
    throw new Error(
      `${field[slow - pilots.length].name}, of the field, ran for far too long, so these grades can't be compared with others`,
    );
  return pilots.map(({ name }, me) => {
    if (disqualified.includes(me)) return { name, heldBack: null, practised: null, against: {} };
    const mine = results.filter((r) => r.seats.includes(me)),
      heldBack = mine.filter((r) => r.arena < PRACTISED),
      practised = mine.filter((r) => r.arena >= PRACTISED);
    const score = (some: typeof mine) => scoreOf([...byArena(some, me).values()]);
    return {
      name,
      heldBack: score(heldBack),
      practised: score(practised),
      against: Object.fromEntries(
        field.map((f, n) => [f.name, score(heldBack.filter((r) => r.seats.includes(pilots.length + n))).share]),
      ),
    };
  });
}

if (import.meta.main) {
  const options = { pairs: { type: 'string' }, seed: { type: 'string' } } as const;
  const read = () => {
    try {
      return parseArgs({ allowPositionals: true, options });
    } catch (e) {
      return fail((e as Error).message);
    }
  };
  const { values, positionals: files } = read(),
    number = (name: keyof typeof values) => {
      const n = values[name] === undefined ? undefined : Number(values[name]);
      return n === undefined || (Number.isInteger(n) && n > 0) ? n : fail(`--${name} must be a whole number above 0`);
    };
  if (!files.length) fail('Which pilots?');
  const pilots = await Promise.all(
    files.map(async (f) => ({ name: path.basename(f, '.js'), code: await readFile(f, 'utf8') })),
  );
  const pairs = number('pairs'),
    seed = number('seed'),
    grades = await grade(pilots, await theField(), { ...(pairs ? { pairs } : {}), ...(seed ? { seed } : {}) }).catch(
      (e: Error) => fail(e.message),
    );
  for (const { name, heldBack, practised, against } of grades.sort(
    (a, b) => (b.heldBack?.share ?? -1) - (a.heldBack?.share ?? -1),
  )) {
    if (!heldBack || !practised) {
      console.log(`${name}: disqualified`);
      continue;
    }
    console.log(`${name}: ${inWords(heldBack)} in ships held back, ${inWords(practised)} in the others`);
    console.log(
      `  ${Object.entries(against)
        .map(([foe, share]) => `${foe} ${Math.round(share * 100)}%`)
        .join(', ')}`,
    );
  }
}
