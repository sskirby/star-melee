// A ship's signature that doesn't go with it is left out, and the game starts without it (src/config/config.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describeProblems, withoutTyped } from '../../../src/config/schema.ts';
import { shipById } from '../../support/helpers.ts';
import type { TweakFiles } from '../../../src/config/types.ts';
import { assertPointsOut, fsRead, harmless, load, TALON } from './schema.set-up.ts';
import { loadTweaked, removed } from './tweaks.set-up.ts';

const TWINS = {
  name: 'Twins',
  description: 'Torpedoes in pairs',
  change: { secondary: { type: 'projectile', count: 2 } },
};
/** The Talon has this for a signature, in place of its own. */
const signed = (signature: { change: object }): TweakFiles => ({
  [TALON]: { signature: { ...signature, change: { ...signature.change } } },
});
const talonsOwn = (files: TweakFiles) => shipById(load(files).ships, 'talon_interceptor').signature;
/** The tweaks load, this is pointed out, and the Talon has no signature. */
function assertLeftOut(files: TweakFiles, ...says: string[]): void {
  assertPointsOut(files, ...says);
  assert.equal(talonsOwn(files), undefined);
}

test("reports of a signature that doesn't go with its ship leave out what was typed into it", () => {
  const raider = fsRead('config/ships/chrome_raider.json');
  raider.signature.change.primary.damage = 'typedDamage';
  const { problems } = loadTweaked({ 'config/ships/chrome_raider.json': raider });
  assert.equal(
    describeProblems(problems.map(withoutTyped)),
    "config/ships/chrome_raider.json: signature doesn't go with the ship's abilities, so it goes without: (typed text)",
  );
});

test('a signature that goes with its ship stays', () => {
  assert.equal(talonsOwn(signed(TWINS))!.name, 'Twins');
});

test('a signature for a type of ability that the ship no longer has is left out', () => {
  // The player gave the Talon a cloak in place of its torpedoes.
  const cloak = { type: 'cloak', name: 'Cloak', energyCost: 6, color: '#88ffcc' },
    talon = fsRead(TALON).secondary;
  const files = {
    [TALON]: {
      ...signed(TWINS)[TALON],
      secondary: { ...removed(Object.keys(talon)), ...cloak },
    },
  };
  assertLeftOut(
    files,
    'talon_interceptor.json: signature is for an ability of the type "projectile", and the ship has a secondary of the type "cloak", so it goes without',
  );
});

test("a signature that is not whole is left out, and doesn't keep the game from starting", () => {
  assertLeftOut(
    { [TALON]: { signature: { change: { primary: { damage: 2 } } } } },
    'talon_interceptor.json: signature.change.primary.type',
  );
});

test("mistakes in a signature hide none in the rest of the ship's file", () => {
  const many = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`k${i}`, 1e31]));
  assert.throws(
    () =>
      load({
        [TALON]: { signature: { change: { primary: { type: 'projectile', ...many } } }, ai: { preferredRange: 'far' } },
      }),
    /ai\.preferredRange must be a number/,
  );
});

test('a ship can do without a signature', () => {
  assert.equal(talonsOwn({ [TALON]: { signature: null } }), undefined);
  assert.equal(harmless({ [TALON]: { signature: null } }), '');
});

for (const [what, secondary, says] of [
  ['a count of less than none', { type: 'projectile', count: -1 }, 'count'],
  ['far too many shots', { type: 'projectile', count: 500, salvo: { count: 20, interval: 0.1 } }, 'shots'],
] as const) {
  test(`a signature that would give its ship ${what} is left out`, () =>
    assertLeftOut(
      signed({ ...TWINS, change: { secondary } }),
      "talon_interceptor.json: signature doesn't go with",
      says,
    ));
}
