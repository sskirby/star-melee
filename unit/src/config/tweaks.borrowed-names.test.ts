// Tweaks from when looks, sounds and ships still named the universes that they came from (src/config/migrations.ts). The hulls: tweaks.hull-names.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { migrateTweaks } from '../../../src/config/migrations.ts';
import type { TweakFiles } from '../../../src/config/types.ts';
import { loadTweaked } from './tweaks.set-up.ts';

/** The last format with those names. */
const BEFORE = 59;
const SHIP = 'config/ships/concord_explorer.json',
  SOUND = 'config/sound.json';

/** What these tweaks have become by now. */
const now = (files: TweakFiles) => migrateTweaks(files, BEFORE).files;

for (const ability of ['primary', 'secondary'])
  test(`a ${ability} ability that looked like a "phaser" now looks like a "sheathed"`, () => {
    const looking = (look: string) => ({
      [SHIP]: { [ability]: { look }, signature: { change: { [ability]: { look } } } },
    });
    assert.deepEqual(now(looking('phaser')), looking('sheathed'));
  });

test('an ability with another look keeps it', () => {
  const tweaks = { [SHIP]: { primary: { look: 'pulsar' } } };
  assert.deepEqual(now(tweaks), tweaks);
});

for (const [before, after] of [
  ['klaw', 'claw'],
  ['klawHit', 'clawHit'],
]) {
  test(`a changed sound "${before}" is now the sound "${after}", wherever it is played`, () => {
    const playing = (sound: string) => ({
      [SOUND]: { sounds: { [sound]: { reverb: 1 }, hum: { loop: true, start: sound } }, events: { cloak: sound } },
      [SHIP]: { primary: { sound }, secondary: { sound }, signature: { change: { primary: { sound } } } },
    });
    assert.deepEqual(now(playing(before)), playing(after));
  });

  test(`their own sound "${after}" gets another name, wherever it is played`, () => {
    const own = (sound: string) => ({
      [SOUND]: { sounds: { [sound]: { freq: 300 }, hum: { loop: true, start: sound } }, events: { cloak: sound } },
      [SHIP]: { secondary: { sound } },
    });
    assert.deepEqual(now(own(after)), own(`my_${after}`));
  });

  test(`their own sound "${after}" and a changed "${before}" are both kept`, () => {
    assert.deepEqual(now({ [SOUND]: { sounds: { [after]: { freq: 300 }, [before]: { reverb: 1 } } } }), {
      [SOUND]: { sounds: { [`my_${after}`]: { freq: 300 }, [after]: { reverb: 1 } } },
    });
  });
}

test('a new name for their own sound "claw" is not one of another sound of theirs', () => {
  assert.deepEqual(now({ [SOUND]: { sounds: { claw: { freq: 1 }, my_claw: { freq: 2 } } } }), {
    [SOUND]: { sounds: { my_claw: { freq: 2 }, my_claw_: { freq: 1 } } },
  });
});

test('what inspired a ship goes, and the rest of its tweaks stay', () => {
  assert.deepEqual(now({ [SHIP]: { inspiration: 'My own', crew: 30 } }), { [SHIP]: { crew: 30 } });
});

test('nobody is told that what inspired a ship is gone: a copy of a ship of the game had it too', () => {
  assert.deepEqual(migrateTweaks({ [SHIP]: { inspiration: 'My own' } }, BEFORE).warnings, []);
});

test('the game still plays with such tweaks once they are brought up to date', () => {
  const tweaks = {
    [SHIP]: { inspiration: 'My own', model: { type: 'thargoid' }, primary: { look: 'phaser', sound: 'klaw' } },
    [SOUND]: { events: { cloak: 'klawHit' } },
  };
  assert.deepEqual(loadTweaked(now(tweaks)).problems, []);
});
