// The migrations of saved tweaks to config/sound.json.
import '../../support/no-network.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mergePatch } from '../../../src/config/merge-patch.ts';
import { MIGRATIONS, migrateTweaks } from '../../../src/config/migrations.ts';
import type { Json, TweakFiles } from '../../../src/config/types.ts';

type SoundTweak = {
  events?: Record<string, string | false>;
  sounds: Record<string, { reverb?: number; layers?: unknown[] }>;
};
const soundOf = (r: { files: TweakFiles }) => r.files['config/sound.json'] as unknown as SoundTweak;

test('migration 8: a tweak to the removed "flame" sound, which nothing plays, is dropped with a warning', () => {
  const r = migrateTweaks(
    { 'config/sound.json': { sounds: { flame: { reverb: 1 } }, events: { over: 'transporter' } } },
    7,
  );
  assert.deepEqual(r.files['config/sound.json'], { events: { over: 'transporter' } });
  assert.equal(r.warnings.length, 1);
  assert.deepEqual(migrateTweaks({ 'config/sound.json': { sounds: { flame: { reverb: 1 } } } }, 7).files, {});
});

for (const [who, files] of [
  ['an event', { 'config/sound.json': { events: { bump: 'flame' } } }],
  ["a loop's start", { 'config/sound.json': { sounds: { flameRoar: { start: 'flame' } } } }],
  ["a ship's ability", { 'config/ships/ravager_hulk.json': { primary: { sound: 'flame' } } }],
] as [string, TweakFiles][]) {
  test(`migration 8: the removed "flame" sound is kept for ${who} that plays it`, () => {
    const shipped = JSON.parse(readFileSync(new URL('../../../config/sound.json', import.meta.url), 'utf8'));
    const r = migrateTweaks(structuredClone(files), 7);
    const sound = mergePatch(shipped, r.files['config/sound.json']) as SoundTweak;
    assert.equal(sound.sounds.flame.layers?.length, 2, JSON.stringify(files));
    assert.deepEqual(r.warnings, []);
  });
}

test('migration 8: tweaks that play the removed "flame" sound keep it with their own changes', () => {
  const reworked = migrateTweaks(
    { 'config/sound.json': { sounds: { flame: { reverb: 1 } }, events: { bump: 'flame' } } },
    7,
  );
  assert.equal(soundOf(reworked).sounds.flame.reverb, 1);
});

test('migration 8: a tweak that deleted the "flame" sound, or every sound, does not get it back', () => {
  for (const sounds of [{ flame: null }, null]) {
    const files = { 'config/sound.json': { sounds, events: { bump: 'flame' } } };
    // (No sounds at all: migration 10 turns sound off, as the game would put them back.)
    const kept = sounds ? files : { 'config/sound.json': { ...files['config/sound.json'], enabled: false } };
    assert.deepEqual(migrateTweaks(structuredClone(files), 7).files, kept);
  }
});

/** The version tweaks were saved at when the four status effects still shared one sound. */
const ONE_STATUS_SOUND = MIGRATIONS.findIndex((m) => m.note.startsWith('each status effect has a sound')) + 1;
const STATUS_EVENTS = ['status.invert', 'status.scramble', 'status.freeze', 'status.shutdown'];
const onEvery = (sound: string | false) => Object.fromEntries(STATUS_EVENTS.map((event) => [event, sound]));
/** What the sharing of the sounds out makes of a tweak to sound.json from before it. */
const fromOneSound = (sound: Json) => migrateTweaks({ 'config/sound.json': sound }, ONE_STATUS_SOUND);

for (const chosen of ['transporter', false] as const)
  test(`a tweak that had ${chosen || 'no sound'} for a status effect has it for all four`, () => {
    const r = fromOneSound({ events: { status: chosen } });
    assert.deepEqual(r.files['config/sound.json'], { events: onEvery(chosen) });
  });

test('a tweaked "status" sound is kept, whole, and played for all four status effects', () => {
  const sound = soundOf(fromOneSound({ sounds: { status: { reverb: 1 } } }));
  assert.deepEqual(sound.events, onEvery('status'));
  assert.deepEqual([sound.sounds.status.reverb, sound.sounds.status.layers!.length], [1, 1]);
});

test('tweaks that leave the status sound alone are left as they are', () => {
  const files = { 'config/sound.json': { events: { over: 'transporter' } } };
  assert.deepEqual(migrateTweaks(structuredClone(files), ONE_STATUS_SOUND).files, files);
});

test('a removed "status" event stays silent for all four status effects', () => {
  const r = fromOneSound({ events: { status: null } });
  assert.deepEqual(r.files['config/sound.json'], { events: onEvery(false) });
});

test('a deleted "status" sound keeps all four status effects silent', () => {
  const r = fromOneSound({ sounds: { status: null } });
  assert.deepEqual(r.files['config/sound.json'], { events: onEvery(false) });
});

const OTHER_USES: [what: string, files: TweakFiles][] = [
  ['another event', { 'config/sound.json': { events: { over: 'status' } } }],
  ["a loop's start", { 'config/sound.json': { sounds: { engine: { start: 'status' } } } }],
  ["a ship's ability", { 'config/ships/hex_bloom.json': { secondary: { sound: 'status' } } }],
];
for (const [what, files] of OTHER_USES)
  test(`the "status" sound is kept for ${what} that plays it`, () => {
    const r = migrateTweaks(structuredClone(files), ONE_STATUS_SOUND);
    assert.equal(soundOf(r).sounds.status.layers!.length, 1);
  });

test('a tweaked "status" sound that nothing plays is dropped with a warning', () => {
  const r = fromOneSound({ events: { status: 'transporter' }, sounds: { status: { reverb: 1 } } });
  assert.deepEqual(r.files['config/sound.json'], { events: onEvery('transporter') });
  assert.equal(r.warnings.length, 1);
});
