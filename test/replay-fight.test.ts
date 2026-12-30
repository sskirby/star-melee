// The command that plays the fight of an error in Sentry again (tools/replay-fight.ts): which event it asks for, and what it says.
// That the fight goes as it did: test/fight-report.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { config as game, ships, byId, duel, seated } from './arena.ts';
import { writeFight, type PlayedAgain } from '../src/fight-report.ts';
import { AIPilot } from '../src/ai.ts';
import { Recording } from '../src/replay.ts';
import { World } from '../src/sim.ts';
import { eventOf, replay, wordsOf } from '../tools/replay-fight.ts';

const ID = 'ab3bca1d27124f1faef544e6afd7dd3a', LATEST = 'organizations/personal-ifo/issues/7925039307/events/latest/';
for (const [what, asked] of [
  [ID, [`projects/personal-ifo/star-melee/events/${ID}/`]],
  ['7925039307', [LATEST]],
  ['https://personal-ifo.sentry.io/issues/7925039307/', [LATEST]],
  ['https://personal-ifo.sentry.io/issues/7925039307/?project=1', [LATEST]],
  ['star-melee-m', ['organizations/personal-ifo/shortids/STAR-MELEE-M/', LATEST]],
] as const) {
  test(`${what} finds its event`, () => {
    const urls: string[] = [];
    eventOf(what, (url) => { urls.push(url.replace('https://us.sentry.io/api/0/', '')); return { groupId: '7925039307' }; });
    assert.deepEqual(urls, asked);
  });
}

test('what is neither an issue nor an event is not asked for', () => {
  assert.throws(() => eventOf('https://example.com/?x=1', () => assert.fail('it asked')), /Neither an issue nor an event/);
});

/** The text of a fight between two computers. */
function fought(steps: number): string {
  const setup = { game, seats: seated([byId('bastion_carrier'), byId('talon_interceptor')]), options: {} }, world = new World(game, setup.seats, { seed: 5 });
  const recording = new Recording(setup, world), pilots = world.ships.map((s) => new AIPilot(world, s));
  for (let i = 0; i < steps; i++) { const keys = pilots.map((p) => p.update()); recording.addInputs(keys); world.step(keys); }
  const written = writeFight(recording, ships);
  assert.ok('text' in written);
  return written.text;
}

test('a fight that is mended is said to play without an error, with its ships', () => {
  const said = replay(fought(200), { game, ships });
  assert.ok(said.startsWith('All 200 steps play without an error.\nThe ships at the end:\n  1. bastion_carrier, side 0: crew'), said);
});

/** What is said of a duel that went like this. */
const said = (went: Partial<PlayedAgain>, differs?: Parameters<typeof wordsOf>[1]) => wordsOf({ world: duel('bastion_carrier', 'talon_interceptor').w, steps: 120, of: 121, strayed: null, ...went }, differs);

test('a fight that fails is said to, with the step and the stack', () => {
  const words = said({ failed: new TypeError('no such ship') });
  assert.ok(words.startsWith('It fails after step 120 (1.00 s), of 121 that were recorded:\nTypeError: no such ship\n    at '), words);
});

test('a fight that goes another way is said to, with the step', () => assert.ok(said({ strayed: 60 }).includes('From step 60 (0.50 s) on it is another fight')));

for (const [hash, who] of [[1, 'as the guest had it: the host went wrong'], [2, 'as the host had it: the guest went wrong'], [3, 'as neither had it'], [undefined, 'over, or not that far']] as const) {
  test(`of worlds that differ it says that here it is ${who}`, () => assert.ok(said({ hash }, { step: 60, ours: 1, hosts: 2 }).includes(`differ after step 60 (0.50 s). Here it is then ${who}.`)));
}

test('a fight from a file is played with the code in this folder', () => {
  const { stdout, stderr } = spawnSync(process.execPath, ['tools/replay-fight.ts', '--here'], { input: fought(50), encoding: 'utf8' });
  assert.ok(stdout.startsWith('All 50 steps play without an error.'), stderr);
});
