// What a text says, for all tests (not a test file itself). On the screens of the real game: `assertSays` of BareGame (integration/support/bare-game.ts).
import assert from 'node:assert/strict';

/** The first of these parts that `text` doesn't say after the ones before it. */
function firstMissing(text: string, parts: readonly string[]): string | undefined {
  let from = 0;
  for (const part of parts) {
    const at = text.indexOf(part, from);
    if (at < 0) return part;
    from = at + part.length;
  }
}

/** Whether `text` says each of these, in this order. */
export const saysInOrder = (text: string, ...parts: string[]): boolean => firstMissing(text, parts) === undefined;

/** What is missing if `text` doesn't say each of these in this order, for the message of a test that fails. */
export function whatIsMissing(text: string, parts: readonly string[]): string | undefined {
  const missing = firstMissing(text, parts);
  if (missing === undefined) return undefined;
  return `"${missing}" is not${text.includes(missing) ? ' at that point' : ''} in: ${text}`;
}

/** Fail unless `text` says each of these, in this order. */
export function assertSays(text: string | null | undefined, ...parts: string[]): void {
  const missing = whatIsMissing(text ?? '', parts);
  assert.ok(missing === undefined, missing);
}

/** ...and starts with the first of them. */
export function assertStarts(text: string | null | undefined, start: string, ...then: string[]): void {
  assert.ok(text?.startsWith(start), `does not start "${start}": ${text}`);
  assertSays(text, start, ...then);
}
