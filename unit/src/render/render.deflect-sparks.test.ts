// The sparks of a shot that a shield turns aside.
import '../../support/chance.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Renderer } from '../../../src/render/render.ts';
import type { Fight } from '../../../src/sim/fight.ts';
import type { SimEvent } from '../../../src/sim/world/world.ts';

/** The colours of the sparks as a shot is turned aside from a ship like this. */
function sparkColors(ship: { cfg: object; shield?: number }): unknown[] {
  const colors: unknown[] = [];
  const renderer = Object.assign(Object.create(Renderer.prototype) as Renderer, {
    abilityFx: { handleEvents: () => {} },
    spawnParticles: (_x: number, _y: number, _n: number, color: unknown) => colors.push(color),
  });
  const world = { ships: [{ id: 1, ...ship }] } as unknown as Fight;
  renderer.handleEvents([{ type: 'deflect', id: 1, x: 0, y: 0 } as SimEvent], world);
  return colors;
}

const SHIELD = { type: 'shield', color: '#111111' },
  GUN = { type: 'projectile', color: '#222222' },
  BLINK = { type: 'blink', color: '#333333' };

for (const [slot, cfg] of [
  ['primary', { primary: SHIELD, secondary: GUN }],
  ['secondary', { primary: GUN, secondary: SHIELD }],
] as const)
  test(`they take the colour of a shield in the ${slot} slot`, () => {
    assert.deepEqual(sparkColors({ cfg, shield: 1 }), [SHIELD.color]);
  });

test("with its shield down, a shot turned aside by invulnerability sparks in the secondary's colour", () => {
  assert.deepEqual(sparkColors({ cfg: { primary: SHIELD, secondary: BLINK }, shield: 0 }), [BLINK.color]);
});

test("a ship with no shield, turned aside by invulnerability, sparks in its secondary's colour", () => {
  assert.deepEqual(sparkColors({ cfg: { primary: GUN, secondary: BLINK } }), [BLINK.color]);
});
