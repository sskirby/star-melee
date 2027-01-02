// What the list of loose flags names (tools/patrols/loose-flags.ts).
import '../../support/no-network.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { flagged } from '../../../tools/patrols/loose-flags.ts';
import { projectWith } from './project.ts';

/** What is listed of this code: each name, with its flags. */
const listed = (source: string) =>
  flagged(projectWith({ 'src/x.ts': source }), 'src/').map(
    (f) => `${f.name}: ${f.flags.map((flag) => flag.name).join(' ')}`,
  );

const LISTED: Record<string, [source: string, said: string]> = {
  'a function with two flags': ['export function a(b: boolean, c: number, d?: boolean) {}', 'a: b d'],
  'a function of which three parameters may be missing': [
    'export const a = (b?: number, c?: string, d?: number) => 1;',
    'a: b c d',
  ],
  'a type with three flags': ['export interface A { b: boolean; c: boolean; d?: boolean; e: number }', 'A: b c d'],
  'a type of which five fields may be missing': [
    'export type A = { b?: 1; c?: 1; d: 1 | null; e?: 1; f?: 1; g: 1 };',
    'A: b c d e f',
  ],
  'a class with flags whose types are left out': ['export class A { b = false; c = true; d = false; }', 'A: b c d'],
  'a function that takes an object apart': ['export function a({ b }: { b: 1 }, c: boolean, d: boolean) {}', 'a: c d'],
};
for (const [what, [source, said]] of Object.entries(LISTED))
  test(`${what} is listed`, () => assert.deepEqual(listed(source), [said]));

const LEFT_OUT: Record<string, string> = {
  'a function with one flag': 'export function a(b: boolean, c?: number) {}',
  'a type with two flags': 'export class A { b = 1; c!: number; d?: boolean; e?: boolean; }',
};
for (const [what, source] of Object.entries(LEFT_OUT))
  test(`${what} is not listed`, () => assert.deepEqual(listed(source), []));
