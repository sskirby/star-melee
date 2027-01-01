// Config files with faults and odd numbers, for the tests of what checks them.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

export const fsRead = (path: string) => {
  let text: string;
  try {
    text = readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');
  } catch {
    throw new Error(`Could not load ${path} (404)`);
  }
  return JSON.parse(text);
};

/** `text` says each of these parts, in this order. */
export function assertInOrder(text: string, ...parts: string[]): void {
  let from = 0;
  for (const part of parts) {
    const at = text.indexOf(part, from);
    assert.ok(at >= 0, `"${part}" is not${text.includes(part) ? ' at that point' : ''} in: ${text}`);
    from = at + part.length;
  }
}
