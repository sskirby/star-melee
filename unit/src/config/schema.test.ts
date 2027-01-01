// The checker of config files itself (src/config/schema.ts, schemas/). What it says of particular files: the other
// schema.<subject>.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { checkFile, checkValue, describeProblems, kindOf, type Schema } from '../../../src/config/schema.ts';
import { configSchemas } from '../../../tools/config-schemas.ts';
import { cpuTime } from '../../support/helpers.ts';
import { assertRefused, fsRead, harmless, TALON } from './schema.set-up.ts';
import { assertSays } from '../../support/says.ts';

test('the shipped config passes its own checks', () => {
  assert.equal(harmless({}), '');
});

test('schemas/ is up to date with the config types (mise run docs)', () => {
  for (const [file, text] of Object.entries(configSchemas()))
    assert.equal(readFileSync(new URL(`../../../schemas/${file}`, import.meta.url), 'utf8'), text, file);
});

/** This schema and every one inside it, each with where it is. */
function* allSchemas(s: Schema, at: string): Generator<[Schema, string]> {
  yield [s, at];
  for (const [key, part] of [
    ...Object.entries({ ...s.definitions, ...s.properties }),
    ...(s.anyOf ?? []).entries(),
    ['items', s.items],
    ['other', s.additionalProperties],
  ] as [string, Schema | undefined][])
    if (part) yield* allSchemas(part, `${at}.${key}`);
}

test('the checker knows every keyword the schemas use', () => {
  // (Record: the type checker insists that this lists every keyword of Schema.)
  const known: Record<keyof Schema, true> = {
    $schema: true,
    $ref: true,
    definitions: true,
    description: true,
    type: true,
    const: true,
    enum: true,
    anyOf: true,
    properties: true,
    patternProperties: true,
    additionalProperties: true,
    required: true,
    minProperties: true,
    items: true,
    minItems: true,
    maxItems: true,
    uniqueItems: true,
    minimum: true,
    maximum: true,
    exclusiveMinimum: true,
    exclusiveMaximum: true,
    pattern: true,
  };
  for (const [file, text] of Object.entries(configSchemas()))
    for (const [s, at] of allSchemas(JSON.parse(text), file))
      for (const key of Object.keys(s)) assert.ok(Object.hasOwn(known, key), `${at}: ${key}`);
});

test('every config file is of a kind that the game knows', () => {
  for (const name of readdirSync('config').filter((file) => file.endsWith('.json')))
    assert.equal(kindOf(`config/${name}`), name.slice(0, -'.json'.length));
});

/** Where the schemas have a pair of numbers that is no type ending in Range or Ends. */
function unnamedPairs(): string[] {
  const pairs: string[] = [];
  const visit = (s: unknown, at: string, root: Schema) => {
    if (typeof s !== 'object' || s === null) return;
    const { type, minItems, maxItems, items } = s as Schema;
    const of = items?.$ref ? root.definitions![items.$ref.replace('#/definitions/', '')].type : items?.type;
    if (
      type === 'array' &&
      minItems === 2 &&
      maxItems === 2 &&
      of !== 'string' &&
      !/\.definitions\.\w*(Range|Ends)$/.test(at)
    )
      pairs.push(at);
    for (const [key, part] of Object.entries(s)) visit(part, `${at}.${key}`, root);
  };
  for (const [file, text] of Object.entries(configSchemas()))
    if (file !== 'sound.json') visit(JSON.parse(text), file, JSON.parse(text));
  return pairs;
}

// (But in sound.json, where any frequency may go from high to low.)
test('every pair of numbers in the config is a type whose name ends in Range, so that the checker knows it for one, or in Ends', () => {
  assert.deepEqual(unnamedPairs(), []);
});

test('limits set on one field count, on top of those of its type', () => {
  const root: Schema = {
    definitions: { Count: { type: 'integer', minimum: 0 } },
    type: 'object',
    properties: {
      shots: { $ref: '#/definitions/Count', minimum: 3, maximum: 9 },
      any: { $ref: '#/definitions/Count' },
    },
  };
  const wrong = (value: unknown) => checkValue(value, root, 'f.json').length;
  assert.deepEqual([{ shots: 2 }, { shots: 10 }, { shots: 3.5 }, { any: -1 }].map(wrong), [1, 1, 1, 1]);
  assert.deepEqual([{ shots: 3 }, { shots: 9 }, { any: 0 }, { any: 10 }].map(wrong), [0, 0, 0, 0]);
});

test('a long list of problems is cut short', () => {
  const problems = checkValue({}, { type: 'object', required: ['a', 'b', 'c', 'd', 'e'] }, 'f.json');
  assert.equal(
    describeProblems(problems),
    'f.json: a is missing, and the game needs it\nf.json: b is missing, and the game needs it\nf.json: c is missing, and the game needs it\n(and 2 more)',
  );
});

/** A list of `n`, each made from its place in it. */
const many = <T>(n: number, make: (i: number) => T) => Array.from({ length: n }, (_, i) => make(i));

test('a big file is checked quickly, and what is wrong with it is not lost', () => {
  // (one test: the files are big)
  const start = cpuTime();
  harmless({ [TALON]: { primary: Object.fromEntries(many(40_000, (i) => [`k${i}abcd`, 1])) } });
  assertRefused(
    { 'config/ships/index.json': { ships: many(75_000, (i) => `s${i}`) } },
    'ships needs at most 300 in its list, not 75000',
  );
  assertRefused(
    { 'config/sound.json': { sounds: { blaster: { layers: many(170_000, () => 0) } } } },
    'layers[0] must be an object, not 0',
  );
  const took = cpuTime() - start;
  assert.ok(took < 4000, `${took} ms`); // (6 seconds and more, if it looks for a likely name for every unknown setting)
  // A serious problem still counts after a hundred harmless ones; after a hundred serious ones, it stops looking.
  const { turnRate: _, ...talon } = fsRead(TALON);
  const found = checkFile(
    'ship',
    { ...talon, ...Object.fromEntries(many(200, (i) => [`k${i}`, 1])), turnRate: 'fast' },
    TALON,
  );
  assertSays(describeProblems(found.filter((p) => !p.harmless)), 'turnRate must be a number');
  assert.equal(checkFile('shipList', { ships: many(300, () => 0) }, 'x.json').length, 100);
});
