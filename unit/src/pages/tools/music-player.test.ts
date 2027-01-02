// The music that the sound board plays when its buttons are pressed (src/pages/tools/music-player.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../../../support/chance.ts';
import '../../../support/no-network.ts';
import { setImmediate } from 'node:timers/promises';
import { MusicPlayer } from '../../../../src/pages/tools/music-player.ts';
import type { Downloads } from '../../../../src/sound/music.ts';
import { FakeAudio, FakeBuffer, type FakeNode, ways } from '../../sound/fakes/audio.ts';

const SECONDS = 60;

/** A player whose pieces come at once, but for `slow`, which come when `arrive` is called, and `broken`, which never play. */
function player({ slow = [] as string[], broken = [] as string[] } = {}) {
  const audio = Object.assign(new FakeAudio(1), { resume: async () => {} });
  const { promise: arrival, resolve: arrive } = Promise.withResolvers<void>();
  const shown: (string | null)[] = [];
  const buffers = new Map<string, FakeBuffer>();
  const downloads = {
    async unpacked(_ctx: unknown, name: string) {
      if (slow.includes(name)) await arrival;
      if (broken.includes(name)) return null;
      const buffer = new FakeBuffer(1, SECONDS, 1);
      buffers.set(name, buffer);
      return buffer;
    },
  } as unknown as Downloads;
  const music: MusicPlayer = new MusicPlayer({
    audio: () => audio as unknown as AudioContext,
    downloads,
    cfg: { masterVolume: 0.5, music: { volume: 0.4, menu: false, map: false, fight: false } },
    onChange: () => shown.push(music.name),
  });
  const nameOf = ({ buffer }: FakeNode) => [...buffers].find(([, b]) => b === buffer)?.[0];
  return {
    audio,
    music,
    shown,
    heard: () =>
      audio
        .all('noise')
        .filter((source) => source.started !== null && source.stopped === null)
        .filter((source) => ways(source).some((way) => way.at(-1) === audio.destination))
        .map(nameOf),
    async press(name: string) {
      void music.press(name);
      await setImmediate();
    },
    async arrive() {
      arrive();
      await setImmediate();
    },
  };
}

test('a piece is heard once its button is pressed', async () => {
  const p = player();
  await p.press('own');
  assert.deepEqual(p.heard(), ['own']);
});

test('a second press stops the piece', async () => {
  const p = player();
  await p.press('own');
  await p.press('own');
  assert.deepEqual(p.heard(), []);
  assert.equal(p.music.name, null);
});

test('another piece takes the place of the one that is heard', async () => {
  const p = player();
  await p.press('own');
  await p.press('other');
  assert.deepEqual(p.heard(), ['other']);
});

test('a piece that comes after another was asked for is not played', async () => {
  const p = player({ slow: ['own'] });
  await p.press('own');
  await p.press('other');
  await p.arrive();
  assert.deepEqual(p.heard(), ['other']);
});

test('a piece that is stopped and asked for again before it comes is heard once', async () => {
  const p = player({ slow: ['own'] });
  await p.press('own');
  await p.press('own');
  await p.press('own');
  await p.arrive();
  assert.deepEqual(p.heard(), ['own']);
});

test('a piece that cannot be played is no longer shown as heard', async () => {
  const p = player({ broken: ['own'] });
  await p.press('own');
  assert.deepEqual(p.shown, ['own', null]);
});

test('a piece is as loud as in the game: the volume of the music, at the master volume', async () => {
  const p = player();
  await p.press('own');
  assert.equal(p.audio.all('gain')[0].gain.value, 0.2);
});

test('how far a piece has got begins again with each round', async () => {
  const p = player();
  p.audio.currentTime = 5;
  await p.press('own');
  p.audio.currentTime = 15;
  assert.equal(p.music.position, 10);
  p.audio.currentTime = 5 + SECONDS + 3;
  assert.equal(p.music.position, 3);
});

test('a piece that is not heard yet has got nowhere', async () => {
  const p = player({ slow: ['own'] });
  p.audio.currentTime = 5;
  await p.press('own');
  assert.equal(p.music.position, 0);
});
