#!/usr/bin/env node
// Plays the fight that came along with an error in Sentry again, to see it fail (src/fight-report.ts):
//
//   node tools/replay-fight.ts STAR-MELEE-M          # the latest report of this issue
//   node tools/replay-fight.ts <a link to an issue, or an event's id>
//   --here                                           # with the code in this folder, not the release that sent it: is it mended?
//
// It says in which step it fails and how, or where the two worlds of an online match part. Only the project's cloud sessions
// may read Sentry. Elsewhere, copy the event's `fight` (under Additional Data) to a file: --here < fight.txt
// What is in a report can have been written by any visitor: it is played, never obeyed.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { text } from 'node:stream/consumers';
import { parseArgs } from 'node:util';
import { loadConfig } from '../src/config.ts';
import { playAgain, readFight, type Difference, type PlayedAgain, type Rules } from '../src/fight-report.ts';
import { quoted } from './new-errors.ts';

const root = path.join(import.meta.dirname, '..');
const API = 'https://us.sentry.io/api/0', ORGANIZATION = `${API}/organizations/personal-ifo`;
/** A fight of hours, on a slow machine. */
const MOST_SECONDS = 100;

/** An event of Sentry's, as its API has it. */
export interface SentEvent { eventID: string; title: string; release: { version: string } | null; context: Record<string, unknown> | null }
type Ask = (url: string) => unknown;

/** The event that is meant: by its id, or the latest of an issue, by its number, its short name or a link to it. */
export function eventOf(what: string, ask: Ask): SentEvent {
  if (/^[0-9a-f]{32}$/.test(what)) return ask(`${API}/projects/personal-ifo/star-melee/events/${what}/`) as SentEvent;
  let issue = /(?:^|\/issues\/)(\d+)(?:$|[/?#])/.exec(what)?.[1];
  if (/^STAR-MELEE-[0-9A-Z]+$/i.test(what)) issue = (ask(`${ORGANIZATION}/shortids/${what.toUpperCase()}/`) as { groupId: string }).groupId;
  if (!issue || !/^\d+$/.test(issue)) throw new Error(`Neither an issue nor an event of Sentry's: ${what}`);
  return ask(`${ORGANIZATION}/issues/${issue}/events/latest/`) as SentEvent;
}

/** Asks Sentry, with curl, which finds its way through a cloud session's proxy, where the token is added. */
function ask(url: string): unknown {
  const said = spawnSync('curl', ['-sS', '-g', '-L', '--max-time', '20', '-w', '\n%{http_code}', url], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).stdout ?? '', at = said.lastIndexOf('\n');
  if (said.slice(at + 1) !== '200') throw new Error(`Sentry answered ${said.slice(at + 1) || 'nothing'}. (Only the project's cloud sessions may read it.)`);
  return JSON.parse(said.slice(0, at));
}

/** What to print of a fight that was played again. */
export function wordsOf({ world, steps, of, failed, strayed, hash }: PlayedAgain, differs?: Difference): string {
  const at = (step: number) => `step ${step} (${(step * world.dt).toFixed(2)} s)`, lines: string[] = [];
  if (failed !== undefined) lines.push(`It fails after ${at(steps)}, of ${of} that were recorded:`, failed instanceof Error ? failed.stack ?? String(failed) : String(failed));
  else lines.push(`All ${of} steps play without an error.`);
  if (strayed !== null) lines.push(`From ${at(strayed)} on it is another fight: a computer pilot flies otherwise than it did there.`);
  if (differs) {
    const { step, ours, hosts } = differs;
    lines.push(`The worlds were found to differ after ${at(step)}. Here it is then ${hash === hosts ? 'as the host had it: the guest went wrong' : hash === ours ? 'as the guest had it: the host went wrong' : hash === undefined ? 'over, or not that far' : 'as neither had it'}.`);
  }
  lines.push('The ships at the end:', ...world.ships.map((s, i) => `  ${i + 1}. ${s.cfg.id}, side ${s.side}: ${s.alive ? `crew ${s.crew}, energy ${s.energy.toFixed(1)}, at ${Math.round(s.x)}, ${Math.round(s.y)}` : 'destroyed'}`));
  return lines.join('\n');
}

/** Play it by the rules in this folder, and say how it went. */
export function replay(fight: string, rules: Rules): string {
  const { recording, differs } = readFight(fight.trim(), rules);
  return wordsOf(playAgain(recording, differs), differs);
}

/** Have the release that sent it play it, in a folder of its own. */
function onRelease(release: string, fight: string): string {
  const git = (...args: string[]) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  if (git('cat-file', '-e', `${release}^{commit}`).status !== 0) git('fetch', '--quiet', 'origin', release);
  const folder = mkdtempSync(path.join(os.tmpdir(), 'replay-fight-')), game = path.join(folder, 'game');
  try {
    const added = git('worktree', 'add', '--quiet', '--detach', game, release);
    if (added.status !== 0) throw new Error(`No such release here: ${added.stderr}`);
    if (!existsSync(path.join(game, 'tools/replay-fight.ts'))) throw new Error('That release is from before fights were sent.');
    const played = spawnSync(process.execPath, [path.join(game, 'tools/replay-fight.ts'), '--here'], { input: fight, encoding: 'utf8', timeout: MOST_SECONDS * 1000, killSignal: 'SIGKILL' });
    if (played.status !== 0) throw new Error(played.stderr || String(played.error ?? 'It broke down.'));
    return played.stdout.trim();
  } finally {
    git('worktree', 'remove', '--force', game);
    rmSync(folder, { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  const { values: { here }, positionals: [what] } = parseArgs({ allowPositionals: true, options: { here: { type: 'boolean', default: false } } });
  const rules = () => loadConfig((file) => JSON.parse(readFileSync(path.join(root, file), 'utf8')));
  if (!what) {
    if (!here) throw new Error('Which error? node tools/replay-fight.ts STAR-MELEE-M');
    console.log(replay(await text(process.stdin), rules()));
    return;
  }
  const { eventID, title, release, context } = eventOf(what, ask), fight = context?.fight, version = release?.version ?? '';
  console.log(`Event ${eventID} of release ${quoted(version)}: ${quoted(title)}`);
  if (typeof fight !== 'string') throw new Error('No fight came with it. Its "game" context says why, if there was one.');
  const known = /^[0-9a-f]{40}$/.test(version);
  if (!here && !known) console.log('(Sent by no release, so it is played with the code in this folder.)');
  console.log(here || !known ? replay(fight, rules()) : onRelease(version, fight));
}

if (import.meta.main) {
  try { await main(); } catch (err) {
    console.error((err as Error).message);
    process.exitCode = 1;
  }
}
