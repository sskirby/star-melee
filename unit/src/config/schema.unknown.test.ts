// Settings and names that the game doesn't know are pointed out, but can be played with.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertPointsOut, GAME, harmless, SINGULARITY, TALON } from './schema.set-up.ts';

for (const [what, files, says] of [
  [
    'with the name that was meant',
    { [SINGULARITY]: { secondary: { well: { strenght: 3 } } } },
    `${SINGULARITY}: secondary.well.strenght is not a setting the game knows (did you mean "strength"?)`,
  ],
  ['by itself when no name is near', { [GAME]: { zzz: 3 } }, `${GAME}: zzz is not a setting the game knows`],
  [
    'also when every object has a property of its name',
    { [GAME]: { toString: 3 } },
    `${GAME}: toString is not a setting the game knows`,
  ],
] as const) {
  test(`a setting the game does not know is pointed out ${what}`, () => assert.equal(harmless(files), says));
}

test('two letters swapped are one slip', () => {
  assertPointsOut({ [TALON]: { thurst: 3 } }, 'did you mean "thrust"');
});

test('the long name of a setting the game does not know is cut short', () => {
  assert.ok(harmless({ [GAME]: { ['k'.repeat(5000)]: 3 } }).length < 100);
});

test('notes, which start with _, are fine anywhere', () => {
  assert.equal(
    harmless({
      [GAME]: { _note: 'mine', physics: { _why: ['slower'] } },
      [TALON]: { primary: { _old: 5 } },
      'config/sound.json': { sounds: { _why: 'loud' }, events: { _why: ['quiet'] } },
    }),
    '',
  );
});

test('a hull the game does not have is pointed out, but can be played with', () => {
  assert.equal(
    harmless({ [TALON]: { model: { type: 'crusier' } } }),
    `${TALON}: model.type is "crusier", which is not a hull the game has, so the ship looks like a fighter (did you mean "cruiser"?)`,
  );
  assert.equal(
    harmless({ [TALON]: { model: { type: 'toString' } } }),
    `${TALON}: model.type is "toString", which is not a hull the game has, so the ship looks like a fighter`,
  );
});
