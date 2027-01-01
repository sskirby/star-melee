#!/usr/bin/env node
// Plays one gauntlet run again with the game in another folder (runs.ts starts it, in a process of its
// own that it can stop): node services/leaderboard/github-actions/replay-run.ts <the game's folder> < run.json
// `playRun` and `loadConfig` are that game's own: while an older release still counts, they have to keep their names and shape.
// Prints { played } (PlayedRun, src/leaderboard/gauntlet-replay.ts) or { problem }.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { text } from 'node:stream/consumers';
import { pathToFileURL } from 'node:url';
import type { PlayedRun } from '../../../src/leaderboard/gauntlet-replay.ts';
import type { SentRun } from '../../../src/leaderboard/sent-run.ts';
import { fileOf } from './release-files.ts';

/** What a run's replay says. */
export type Verdict = { played: PlayedRun } | { problem: string };

const root = path.resolve(process.argv[2]);
const load = <T>(file: Parameters<typeof fileOf>[1]): Promise<T> =>
  import(pathToFileURL(fileOf(root, file)!).href) as Promise<T>;

const run = JSON.parse(await text(process.stdin)) as SentRun;
// (Outside the `try`: if the game itself can't be loaded, that says nothing about the run.)
const { loadConfig } = await load<typeof import('../../../src/config/config.ts')>('config');
const { playRun } = await load<typeof import('../../../src/leaderboard/gauntlet-replay.ts')>('replay');
// (A release from before 2027 gives a promise.)
const config = await loadConfig((file) => JSON.parse(readFileSync(path.join(root, file), 'utf8')));
let verdict: Verdict;
try {
  verdict = { played: playRun(config, run) };
} catch (e) {
  verdict = { problem: (e as Error).message };
}
console.log(JSON.stringify(verdict));
