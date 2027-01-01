// The sparks of a shot that a shield turns aside.
import '../../support/chance.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Renderer } from '../../../src/render/render.ts';
import type { SimEvent, World } from '../../../src/sim/sim.ts';

test("they take the shield's colour, whichever slot it is in", () => {
  const shield = { type: 'shield', color: '#111111' },
    other = { type: 'projectile', color: '#222222' };
  for (const cfg of [
    { primary: shield, secondary: other },
    { primary: other, secondary: shield },
  ]) {
    const colors: unknown[] = [];
    const renderer = Object.assign(Object.create(Renderer.prototype) as Renderer, {
      abilityFx: { handleEvents: () => {} },
      spawnParticles: (_x: number, _y: number, _n: number, color: unknown) => colors.push(color),
    });
    const world = { ships: [{ id: 1, cfg, shield: 1 }] } as unknown as World;
    renderer.handleEvents([{ type: 'deflect', id: 1, x: 0, y: 0 } as SimEvent], world);
    assert.deepEqual(colors, ['#111111']);
  }
});

test("with its shield down, a shot turned aside by invulnerability sparks in the secondary's colour", () => {
  const colors: unknown[] = [];
  const renderer = Object.assign(Object.create(Renderer.prototype) as Renderer, {
    abilityFx: { handleEvents: () => {} },
    spawnParticles: (_x: number, _y: number, _n: number, color: unknown) => colors.push(color),
  });
  const world = {
    ships: [
      {
        id: 1,
        shield: 0,
        cfg: { primary: { type: 'shield', color: '#111111' }, secondary: { type: 'blink', color: '#333333' } },
      },
    ],
  } as unknown as World;
  renderer.handleEvents([{ type: 'deflect', id: 1, x: 0, y: 0 } as SimEvent], world);
  assert.deepEqual(colors, ['#333333']);
});

test("a ship with no shield, turned aside by invulnerability, sparks in its secondary's colour", () => {
  const colors: unknown[] = [];
  const renderer = Object.assign(Object.create(Renderer.prototype) as Renderer, {
    abilityFx: { handleEvents: () => {} },
    spawnParticles: (_x: number, _y: number, _n: number, color: unknown) => colors.push(color),
  });
  const world = {
    ships: [
      {
        id: 1,
        cfg: { primary: { type: 'projectile', color: '#222222' }, secondary: { type: 'blink', color: '#333333' } },
      },
    ],
  } as unknown as World;
  renderer.handleEvents([{ type: 'deflect', id: 1, x: 0, y: 0 } as SimEvent], world);
  assert.deepEqual(colors, ['#333333']);
});
