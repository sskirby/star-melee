// The music (src/sound/music.ts): which piece is downloaded, and when it plays. How loud it is: unit/src/sound/audio.music.test.ts.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { statSync } from 'node:fs';
import { clearReports, errors, logs } from '../telemetry/fakes/reports.ts'; // (first: see there)
import { startErrorReporting } from '../../../src/telemetry/telemetry.ts';
import * as sentry from '../telemetry/fakes/reports.ts';
import { Music, type MusicPlace } from '../../../src/sound/music.ts';
import type { MusicSettings } from '../../../src/config/sound-recipe.ts';
import { FakeAudio, musicFile } from './fakes/audio.ts';

const OWN = 'https://example.com/own.mp3';

/** Music whose files are served by `serve`. `at`: the player is at this place for a while, long enough for its piece to come. */
function music(
  t: TestContext,
  cfg: Partial<MusicSettings> = {},
  serve: () => Promise<Response> = async () => musicFile(60),
) {
  const audio = new FakeAudio(1000),
    ctx = audio as unknown as AudioContext,
    asked: string[] = [];
  t.mock.method(globalThis, 'fetch', (url: string) => {
    asked.push(url.split('/').pop()!);
    return serve();
  });
  for (const how of ['warn', 'error'] as const) t.mock.method(console, how, () => {});
  const m = new Music({ volume: 1, menu: 'anthem', map: 'uncharted', fight: 'stations', ...cfg });
  const at = async (place: MusicPlace | null, audible = true) => {
    m.play(ctx, place, audible);
    await new Promise(setImmediate);
    m.play(ctx, place, audible);
  };
  const played = () => audio.all('noise'),
    heard = () => played().filter((piece) => piece.stopped === null);
  return { audio, ctx, m, at, asked, played, heard };
}

test('the piece of a place is downloaded once the player is there', async (t) => {
  const { at, asked } = music(t);
  await at('menu');
  assert.deepEqual(asked, ['anthem.mp3']);
  await at('fight');
  assert.deepEqual(asked, ['anthem.mp3', 'stations.mp3']);
});

test('nothing is downloaded while the music cannot be heard', async (t) => {
  const { at, asked } = music(t);
  await at('menu', false);
  assert.deepEqual(asked, []);
});

test('a piece is downloaded only once', async (t) => {
  const { at, asked } = music(t);
  await at('menu');
  await at('map');
  await at('menu');
  assert.deepEqual(asked, ['anthem.mp3', 'uncharted.mp3']);
});

test('a piece goes round without the silence at the ends of its file', async (t) => {
  const { at, heard } = music(t);
  await at('fight');
  const [{ loop, loopStart, loopEnd }] = heard();
  assert.ok(loop && loopStart > 0 && loopEnd < 60);
  assert.ok(Math.abs(loopEnd - loopStart - 41.14285714) < 1e-6, `${loopEnd - loopStart}`);
});

for (const place of ['menu', 'map', 'fight'] as const)
  test(`the file of the piece for the ${place} is as long as it has to be to go round`, async (t) => {
    const { at, asked, heard } = music(t);
    await at(place);
    const seconds = statSync(new URL(`../../../src/sound/music/${asked[0]}`, import.meta.url)).size / (128_000 / 8);
    assert.ok(seconds >= heard()[0].loopEnd, `${seconds}`);
  });

test('on the way from one place to another, its piece takes over', async (t) => {
  const { at, heard, played } = music(t);
  await at('menu');
  await at('fight');
  assert.equal(played().length, 2);
  assert.deepEqual(heard(), [played()[1]]);
});

test('the piece of the map goes on after a fight where it was left', async (t) => {
  const { at, audio, heard } = music(t);
  await at('map');
  audio.currentTime = 20;
  await at('fight');
  audio.currentTime = 100;
  await at('map');
  assert.equal(heard()[0].offset, 20);
});

test('each fight begins its piece afresh', async (t) => {
  const { at, audio, heard } = music(t);
  await at('fight');
  audio.currentTime = 20;
  await at(null);
  await at('fight');
  assert.equal(heard()[0].offset, 0);
});

test('music that is turned off in a fight goes on from there when it is turned on again', async (t) => {
  const { at, audio, heard } = music(t);
  await at('fight');
  audio.currentTime = 20;
  await at('fight', false);
  assert.deepEqual(heard(), []);
  await at('fight');
  assert.equal(heard()[0].offset, 20);
});

test('a piece that comes after the player has gone on is not played', async (t) => {
  const { ctx, m, at, played } = music(t);
  m.play(ctx, 'menu', true);
  await at(null);
  assert.deepEqual(played(), []);
});

test('a place can have no music', async (t) => {
  const { at, asked } = music(t, { map: false });
  await at('map');
  assert.deepEqual(asked, []);
});

test("a player's own file plays from end to end", async (t) => {
  const { at, asked, heard } = music(t, { menu: OWN });
  await at('menu');
  assert.deepEqual(asked, ['own.mp3']);
  const [{ loopStart, loopEnd }] = heard();
  assert.deepEqual([loopStart, loopEnd], [0, 60]);
});

// ---------------------------------------------------------------- what goes wrong

const unreachable = () => Promise.reject(new TypeError('Failed to fetch')),
  broken = async () => musicFile(0);

test('a piece that did not come is asked for again only when the player is back', async (t) => {
  const { at, asked } = music(t, {}, unreachable);
  await at('menu');
  await at('menu');
  assert.equal(asked.length, 1);
  await at('fight');
  await at('menu');
  assert.deepEqual(asked, ['anthem.mp3', 'stations.mp3', 'anthem.mp3']);
});

startErrorReporting(sentry as unknown as Parameters<typeof startErrorReporting>[0], 1);

for (const [what, cfg, serve] of [
  ['a connection that fails', {}, unreachable],
  ['a file that an old page no longer finds', {}, async () => new Response('', { status: 404 })],
  [
    "a sign-in page in the file's place",
    {},
    async () => new Response('<html>', { headers: { 'content-type': 'text/html' } }),
  ],
  ["a player's own file that is broken", { menu: OWN }, broken],
] as const)
  test(`${what} is no error of ours`, async (t) => {
    clearReports();
    const { at } = music(t, cfg, serve);
    await at('menu');
    assert.deepEqual([errors.length, logs.map((l) => l.line)], [0, ['The music did not play']]);
  });

test("the address of a player's own file is not reported", async (t) => {
  clearReports();
  const { at } = music(t, { menu: OWN }, unreachable);
  await at('menu');
  assert.ok(!JSON.stringify(logs).includes('example.com'), JSON.stringify(logs));
});

test('a piece of ours that is broken is reported as an error', async (t) => {
  clearReports();
  const { at } = music(t, {}, broken);
  await at('menu');
  assert.deepEqual([errors.length, logs.length], [1, 0]);
});
