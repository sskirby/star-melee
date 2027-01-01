// What an error report leaves out of a player's own tweaks (src/telemetry/telemetry.ts).
import '../../support/chance.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../../../src/config/config.ts';
import { ConfigError } from '../../../src/config/schema.ts';
import { asReported } from '../../../src/telemetry/telemetry.ts';
import { tweakedReadJson } from '../../../src/config/tweaks.ts';
import type { TweakFiles } from '../../../src/config/types.ts';
import { fsRead, assertInOrder } from '../config/schema.set-up.ts';
const load = (files: TweakFiles) => loadConfig(tweakedReadJson(fsRead, files));
const TALON = 'config/ships/talon_interceptor.json';

const SINGULARITY = 'config/ships/singularity_frigate.json';

/** What loading these tweaks throws. */
const refusal = (files: TweakFiles): Error => {
  try {
    load(files);
  } catch (e) {
    return e as Error;
  }
  return assert.fail('should be refused');
};
const TYPED = /some[ _]words/;

for (const [what, files, ...where] of [
  ['a number', { [TALON]: { crew: 'some words' } }, 'crew must be a number, not (typed text)'],
  ['a type', { [TALON]: { primary: { type: 'some words' } } }, 'primary.type must be ', ', not (typed text)'],
  [
    'an id',
    { [TALON]: { id: 'some_words' }, [SINGULARITY]: { id: 'some_words' } },
    "id must be this ship's own: ",
    ' has (typed text) too',
  ],
] as [string, TweakFiles, ...string[]][]) {
  test(`an error report leaves out what was typed for ${what}, which the player is still told`, () => {
    const err = refusal(files);
    assert.ok(err instanceof ConfigError);
    assert.match(err.message, /"some[ _]words"/);
    const reported = asReported(err) as Error;
    assertInOrder(reported.message, ...where);
    assert.doesNotMatch(`${reported.name} ${reported.message} ${reported.stack}`, TYPED);
  });
}

const reportOf = (files: TweakFiles) => (asReported(refusal(files)) as Error).message;

test('an error report leaves out names typed as keys', () => {
  for (const sounds of [{ sounds: { 'some words': 5 } }, { events: { 'some words': 5 } }, { sounds: { json: 5 } }]) {
    const message = reportOf({ 'config/sound.json': sounds });
    assert.match(message, /^config\/sound\.json: (sounds|events)\.\(name\) must be/);
    assert.ok(!message.includes('some words'), message);
  }
});

test('an error report leaves out the name of a note, which is made up too', () => {
  const message = reportOf({ 'config/sound.json': { sounds: { '_some words': 'x'.repeat(2001) } } });
  assert.ok(message.startsWith('config/sound.json: sounds.(name) is too long'), message);
});

test("an error report leaves out what was typed even when the message's own words have it too", () => {
  // The quote at its end is what was typed.
  const [first] = Object.keys((fsRead('config/sound.json') as { sounds: Record<string, unknown> }).sounds);
  assert.match(
    reportOf({ 'config/sound.json': { sounds: { [first]: { wave: ' or ' } } } }),
    / or "[a-z]+", not \(typed text\)$|, not \(typed text\)$/m,
  );
});
