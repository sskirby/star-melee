// When the music may be heard, and how loud (src/sound/audio.ts). Which piece plays: unit/src/sound/music.test.ts.

import { beforeEach, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { rereadSettings, setSetting } from '../../../src/settings/settings.ts';
import type { MusicPlace } from '../../../src/sound/music.ts';
import { fakeSound } from './fakes/synth.ts';
import { FakeAudio, musicFile } from './fakes/audio.ts';

const page = { visibilityState: 'visible' };
Object.assign(globalThis, { document: page });
beforeEach(() => {
  page.visibilityState = 'visible';
  setSetting('music', true);
  rereadSettings();
});

/** Sound that is on, at full volume, with music at half of it. `at`: the player is at this place for a while. */
function withMusic(t: TestContext) {
  const { sound } = fakeSound({
      masterVolume: 0.8,
      music: { volume: 0.5, menu: 'anthem', map: false, fight: 'stations' },
    }),
    audio = Object.assign(new FakeAudio(1000), { state: 'running', suspend: async () => {}, resume: async () => {} });
  sound.ctx = audio as unknown as AudioContext;
  sound.master = audio.createGain() as unknown as GainNode;
  sound.volume = 1;
  sound.applyVolume();
  const fetched = t.mock.method(globalThis, 'fetch', async () => musicFile(60)).mock;
  const at = async (place: MusicPlace | null) => {
    sound.setMusic(place);
    await new Promise(setImmediate);
  };
  const heard = () => audio.all('noise').filter((piece) => piece.stopped === null).length,
    /** How loud all music is, or is on its way to be. */
    level = () => {
      const { gain } = audio.destination.from[0];
      return gain.told.at(-1)?.[1] ?? gain.value;
    };
  return { sound, at, heard, level, downloads: () => fetched.callCount() };
}

test('no music is downloaded before the first key or click, as nothing can sound until then', async (t) => {
  const { sound, at, downloads } = withMusic(t),
    { ctx } = sound;
  sound.ctx = null;
  await at('menu');
  assert.equal(downloads(), 0);
  sound.ctx = ctx;
  await at('menu');
  assert.equal(downloads(), 1);
});

test('no music is downloaded for a player who has turned it off', async (t) => {
  const { at, downloads } = withMusic(t);
  setSetting('music', false);
  await at('menu');
  assert.equal(downloads(), 0);
});

test('no music is downloaded while sound is muted', async (t) => {
  const { sound, at, downloads } = withMusic(t);
  sound.muted = true;
  await at('menu');
  assert.equal(downloads(), 0);
});

test('music that is turned off in Settings stops', async (t) => {
  const { at, heard } = withMusic(t);
  await at('menu');
  assert.equal(heard(), 1);
  setSetting('music', false);
  await at('menu');
  assert.equal(heard(), 0);
});

test('music stops while the page is out of sight', async (t) => {
  const { sound, at, heard } = withMusic(t);
  await at('menu');
  page.visibilityState = 'hidden';
  sound.pageHidden();
  assert.equal(heard(), 0);
  await at('menu'); // (an online match goes on in a hidden page)
  assert.equal(heard(), 0);
  page.visibilityState = 'visible';
  await at('menu');
  assert.equal(heard(), 1);
});

test('music follows the volume, next to the other sounds', async (t) => {
  const { sound, at, level } = withMusic(t);
  await at('fight');
  assert.equal(level(), 0.4);
  sound.setVolume(0.5);
  assert.equal(level(), 0.1);
});

test('the menu has its music at full volume, though its demo is quiet', async (t) => {
  const { sound, at, level } = withMusic(t);
  sound.setAmbient(true);
  await at('menu');
  assert.equal(level(), 0.4);
});

test('music falls silent with the other sounds in a pause, and comes back', async (t) => {
  const { sound, at, level } = withMusic(t);
  await at('fight');
  sound.hold(true);
  assert.equal(level(), 0);
  sound.hold(false);
  assert.equal(level(), 0.4);
});
