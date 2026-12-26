// Made-up authors of pilots, for the tests of pilots/authors/: what they answer, and a folder for their run.

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CONTESTANTS } from '../pilots/authors/contestants.ts';
import type { Answer } from '../pilots/authors/models.ts';

export const opus = CONTESTANTS.find((c) => c.id === 'claude-opus-5.6')!, astra = CONTESTANTS.find((c) => c.via === 'openrouter')!, helium = CONTESTANTS.find((c) => c.id === 'gemini-helium')!;
export const says = (text: string, more: Partial<Answer> = {}): Answer => ({ text, cut: null, message: { role: 'assistant', content: text }, dollars: 0.01, written: 10, ...more });
export const program = (code: string) => `Here it is.\n\n\`\`\`js\n${code}\n\`\`\`\n`;

export async function withFolder(what: (folder: string) => Promise<void>): Promise<void> {
  const folder = await mkdtemp(path.join(tmpdir(), 'authors-'));
  try { await what(folder); } finally { await rm(folder, { recursive: true }); }
}
