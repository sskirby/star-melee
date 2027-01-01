// Made-up authors of pilots, for the tests of pilots/authors/: what they answer, and a folder for their run.

import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CONTESTANTS } from '../../pilots/authors/contestants.ts';
import type { Answer } from '../../pilots/authors/models.ts';
import type { Limits } from '../../pilots/pool.ts';

/** Makes a thing when it is first asked for, and then gives the same one: for tests that look at one slow run. */
export function once<T>(make: () => Promise<T>): () => Promise<T> {
  let made: Promise<T> | undefined;
  return () => (made ??= make());
}

/** Checks that `text` has these words, in this order. */
export function assertInOrder(text: string, ...parts: string[]): void {
  let at = 0;
  for (const part of parts) {
    const found = text.indexOf(part, at);
    assert.ok(found >= 0, `${JSON.stringify(part)} in its place in ${JSON.stringify(text)}`);
    at = found + part.length;
  }
}

export const opus = CONTESTANTS.find((c) => c.id === 'claude-opus-5.6')!,
  astra = CONTESTANTS.find((c) => c.via === 'openrouter')!,
  helium = CONTESTANTS.find((c) => c.id === 'gemini-helium')!;
export const says = (text: string, more: Partial<Answer> = {}): Answer => ({
  text,
  cut: null,
  message: { role: 'assistant', content: text },
  dollars: 0.01,
  written: 10,
  ...more,
});
export const program = (code: string) => `Here it is.\n\n\`\`\`js\n${code}\n\`\`\`\n`;

/** For tests that ask what an author hears or which version counts, not how a fight goes: a moment of each fight, in one arena, on one thread (starting one costs more than such a fight). */
export const BRIEFLY = { arenas: 1, seconds: 1, threads: 1 } satisfies Limits & { arenas: number };

export async function withFolder(what: (folder: string) => Promise<void>): Promise<void> {
  const folder = await mkdtemp(path.join(tmpdir(), 'authors-'));
  try {
    await what(folder);
  } finally {
    await rm(folder, { recursive: true });
  }
}
