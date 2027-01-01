// The tools that a model has in the workshop: what it is told about them, and checking what it asks. What they do: bench.ts.

import type Anthropic from '@anthropic-ai/sdk';
import { CHECK_SHIPS, PRACTICE_SHIPS } from './ships.ts';
import { CHECKS } from './terms.ts';
import { isObject } from '../../src/maths/util.ts';

/** The most fights in one go, and how many there are if it doesn't say. */
export const MOST_AT_ONCE = 480,
  USUALLY = 120;
/** How many arenas a check takes in the ships set aside, and as many in the practice ships. They are the same ones each time. */
export const CHECK_ARENAS = 45;
/** So many fights that makes: in each arena two against each of the usual foes. */
export const CHECK_FIGHTS = CHECK_ARENAS * 2 * 2 * 3;
/** So many of the versions it saved last are compared in the end. */
export const KEPT = 12;

export const SKILLS = ['easy', 'normal', 'hard'] as const;
/** Pilots that models built here before, to practise against (`rivals/`). None is among those that grade. */
export const RIVALS = ['rival_1', 'rival_2'] as const;
/** Whom to fight if it doesn't say. */
export const USUAL_FOES = ['hard', ...RIVALS] as const;

type Kind =
  | { type: 'string'; description: string; enum?: readonly string[] }
  | { type: 'number' | 'boolean'; description: string }
  | { type: 'array'; items: { type: 'string'; enum?: readonly string[] }; description: string };
interface Tool {
  description: string;
  fields: Record<string, Kind>;
  required?: readonly string[];
}

const version = (what: string): Kind => ({
  type: 'string',
  description: `${what}: \`current\` (the program as it is now) or a saved version, such as \`v2\``,
});
const ships = (what: string): Kind => ({
  type: 'array',
  items: { type: 'string', enum: PRACTICE_SHIPS },
  description: what,
});
const FIGHTS: Record<string, Kind> = {
  against: {
    type: 'array',
    items: { type: 'string' },
    description:
      'Whom to fight: the computer pilots `easy`, `normal` and `hard`, the pilots `rival_1` and `rival_2`, which AI models wrote before you, and your own versions (`current`, `v1`...). Usually `hard` and both rivals',
  },
  fights: {
    type: 'number',
    description: `How many fights, in all, up to ${MOST_AT_ONCE}. Usually ${USUALLY}. Each arena takes two, with the places swapped`,
  },
  ships: ships(
    'The ships that your pilot flies. If you leave out both lists, every two of the practice ships take turns, and in the second fight of an arena the pilots swap ships too',
  ),
  enemy_ships: ships('The ships that the enemy flies. Left out, but with `ships` given: all of them in turn'),
  same_ship: { type: 'boolean', description: 'Both fly the same kind of ship. Then leave out `enemy_ships`' },
  first_arena: {
    type: 'number',
    description:
      'The number of the first arena, to fly the same ones as before. Usually new ones. A fight that the very same programs had before costs nothing again',
  },
};

export const TOOLS = {
  write_program: {
    description: 'Replaces the whole program, and says whether it can be loaded.',
    fields: { code: { type: 'string', description: 'The whole program, in JavaScript' } },
    required: ['code'],
  },
  edit_program: {
    description:
      'Replaces a piece of the program, and says whether it can be loaded. Cheaper than writing it all again.',
    fields: {
      old: { type: 'string', description: 'The piece as it is now, to the letter. It has to be there exactly once' },
      new: { type: 'string', description: 'What to put there' },
    },
    required: ['old', 'new'],
  },
  read_program: {
    description: 'Shows a program with the numbers of its lines.',
    fields: {
      version: version('Which'),
      from: { type: 'number', description: 'The first line' },
      to: { type: 'number', description: 'The last line' },
    },
  },
  restore_version: {
    description: 'Makes a saved version the current program again.',
    fields: { version: version('Which') },
    required: ['version'],
  },
  save_version: {
    description: `Saves the current program as the next version (\`v1\`, \`v2\`...). In the end the program as it stands is saved too, the last ${KEPT} versions are compared, and the best is your pilot.`,
    fields: { note: { type: 'string', description: 'What is new in it, in a few words' } },
  },
  fly: {
    description:
      'Has a program fight, and says how it did: the points, by enemy and by ship, how ships were lost, and the numbers of the fights, for `inspect_fight`.',
    fields: { version: version('Who flies. Usually `current`'), ...FIGHTS },
  },
  compare: {
    description:
      'Has two programs fly the very same fights, and says which did better, how sure that is, and with which ships. Takes twice as many fights as you say.',
    fields: {
      a: version('One'),
      b: version('The other'),
      b_without: {
        type: 'string',
        enum: ['primary', 'secondary'],
        description:
          'The key of this ability does nothing for `b`. With the same program as `a` and `b`, this shows what an ability is worth to it',
      },
      ...FIGHTS,
    },
    required: ['a', 'b'],
  },
  check: {
    description: `Has a program fight in ${CHECK_SHIPS.length} ships that you can't practise in, and in as many arenas in the practice ships, against \`hard\` and both rivals. Says only the two scores, whether the code went wrong anywhere, and how both scores changed since your earlier checks, and nothing about the ships. The arenas are the same each time. Go by those changes, and not by the gap between the two scores of one check: the two groups of ships aren't equally hard. Changes under some 7 points in a hundred can be luck. A program that gains clearly in the practice ships and not in the others is being tuned to the practice ships. You have ${CHECKS} checks, of ${CHECK_FIGHTS} fights each. The same program again costs nothing. One that runs for far too long uses up its check.`,
    fields: { version: version('Which. Usually `current`') },
  },
  inspect_fight: {
    description:
      'Plays a fight again and shows it as a table: crew, energy, speed and distance, what each ship used and was hit by, and what your pilot logged. Costs no fights.',
    fields: {
      fight: { type: 'number', description: 'Its number' },
      from: { type: 'number', description: 'From this second' },
      to: { type: 'number', description: 'To this second' },
    },
    required: ['fight'],
  },
  inspect_moment: {
    description:
      'Shows all that your pilot was told at one moment of a fight, and what both ships pressed. Costs no fights.',
    fields: {
      fight: { type: 'number', description: 'Its number' },
      time: { type: 'number', description: 'The second' },
    },
    required: ['fight', 'time'],
  },
} as const satisfies Record<string, Tool>;

export type ToolName = keyof typeof TOOLS;

/** The tools as Claude is given them. */
export const forClaude = (): Anthropic.Tool[] =>
  Object.entries(TOOLS as Record<string, Tool>).map(([name, { description, fields, required = [] }]) => ({
    name,
    description,
    input_schema: { type: 'object', properties: fields, required: [...required], additionalProperties: false },
  }));

export type Input = Record<string, string | number | boolean | string[] | undefined>;

/** What is wrong with what was given for a field, or null. */
function wrongWithField(name: string, kind: Kind, value: unknown): string | null {
  const isA = (type: string, v: unknown) =>
    typeof v === type && (type !== 'number' || (Number.isFinite(v) && (v as number) >= 0));
  if (kind.type === 'array') {
    if (!Array.isArray(value) || !value.length || !value.every((v) => typeof v === 'string'))
      return `\`${name}\` has to be a list of names`;
    const bad = (value as string[]).find((v) => kind.items.enum && !kind.items.enum.includes(v));
    return bad === undefined ? null : `\`${name}\` can't have ${bad} in it. There are ${kind.items.enum!.join(', ')}`;
  }
  if (!isA(kind.type, value))
    return `\`${name}\` has to be a ${kind.type}${kind.type === 'number' ? ', 0 or more' : ''}`;
  if (kind.type === 'string' && kind.enum && !kind.enum.includes(value as string))
    return `\`${name}\` has to be one of ${kind.enum.join(', ')}`;
  return null;
}

/** What is wrong with what a model asks of a tool, or null. */
export function wrongWith(tool: string, input: unknown): string | null {
  if (!Object.hasOwn(TOOLS, tool)) return `There is no tool called ${tool}`;
  if (!isObject(input)) return 'The input has to be an object';
  const { fields, required = [] }: Tool = TOOLS[tool as ToolName];
  for (const name of required) if (!Object.hasOwn(input, name)) return `\`${name}\` is missing`;
  for (const [name, value] of Object.entries(input)) {
    if (!Object.hasOwn(fields, name)) return `There is no \`${name}\` here, only ${Object.keys(fields).join(', ')}`;
    const wrong = wrongWithField(name, fields[name], value);
    if (wrong) return wrong;
  }
  return null;
}
