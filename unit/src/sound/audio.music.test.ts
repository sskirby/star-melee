// When the music may be heard, and how loud (src/sound/audio.ts). Which piece plays: unit/src/sound/music.test.ts.

import '../../support/chance.ts';
import { beforeEach, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { rereadSettings, setSetting } from '../../../src/settings/settings.ts';
import type { MusicPlace } from '../../../src/sound/music.ts';
import { fakeSound } from './fakes/synth.ts';
import { FakeAudio, musicFile, type FakeNode } from './fakes/audio.ts';

const page = { visibilityState: 'visible' };
Object.assign(globalThis, { document: page });
beforeEach(() => {
  page.visibilityState = 'visible';
  setSetting('music', true);
  rereadSettings();
});

/** Sound that is on, at full volume, with music at half of it (or at `volume`). `at`: the player is at this place for a while. */
function withMusic(t: TestContext, volume = 0.5) {
  const { sound } = fakeSound({
      masterVolume: 0.8,
      music: { volume, menu: 'anthem', map: false, fight: 'stations' },
    }),
    audio = Object.assign(new FakeAudio(1000), { suspend: async () => {}, resume: async () => {} });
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
  return { sound, audio, at, heard, level, downloads: () => fetched.callCount() };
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

test('no music is downloaded while the browser still holds the sound back', async (t) => {
  const { audio, at, downloads } = withMusic(t);
  audio.state = 'suspended';
  await at('menu');
  assert.equal(downloads(), 0);
});

test('no music is downloaded by a config with its volume at 0', async (t) => {
  const { at, downloads } = withMusic(t, 0);
  await at('menu');
  assert.equal(downloads(), 0);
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

/** The player has gone to another tab, with the music playing. */
async function hidden(t: TestContext) {
  const s = withMusic(t);
  await s.at('menu');
  assert.equal(s.heard(), 1);
  page.visibilityState = 'hidden';
  s.sound.pageHidden();
  return s;
}

test('music stops as the page goes out of sight', async (t) => {
  const { heard } = await hidden(t);
  assert.equal(heard(), 0);
});

test('no music begins out of sight, where an online match goes on', async (t) => {
  const { at, heard } = await hidden(t);
  await at('fight');
  assert.equal(heard(), 0);
});

test('music comes back with the page', async (t) => {
  const { at, heard } = await hidden(t);
  page.visibilityState = 'visible';
  await at('menu');
  assert.equal(heard(), 1);
});

/** A fight is paused, for so long that the sound has been put to sleep. */
async function asleep(t: TestContext) {
  const s = withMusic(t);
  await s.at('fight');
  s.sound.hold(true);
  s.audio.state = 'suspended';
  return s;
}

test('the music of a fight that is left in its pause is not heard again', async (t) => {
  const { audio, at } = await asleep(t),
    [volume] = audio.all('noise')[0].to as FakeNode[];
  await at('menu');
  assert.deepEqual(volume.to, []);
});

test('a pause keeps its music through a look at another tab', async (t) => {
  const { sound, heard } = await asleep(t);
  page.visibilityState = 'hidden';
  sound.pageHidden();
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
