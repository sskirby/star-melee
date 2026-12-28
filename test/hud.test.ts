// What the HUD calls things (src/hud.ts). What it writes into the page: e2e/hud.spec.ts, e2e/overlays.spec.ts, e2e/power-ups.spec.ts, e2e/touch.spec.ts and e2e/effects.spec.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame } from './bare-game.ts';
import { byId, duel } from './arena.ts';
import { modeNames } from '../src/hud.ts';

test('a ship out of view is called by its player\'s name, or You, or its number', async () => {
  const { game: k } = await openGame(), { ships } = k.config;
  k.startMatch({ ships: [ships[0].id, ships[1].id], humans: [true, false], seed: 2 });
  k.fightNames = ['Ann', 'Bo'];
  assert.deepEqual([0, 1, 2].map((i) => k.hud.pointerName(i)), ['You', 'Bo', 'P3']);
});

/** A ship that transforms with its primary ability, which has no name (a tweak can do that). */
function transforming(hull?: string) {
  const { s } = duel('variable_kestrel', 'talon_interceptor');
  s.cfg = { ...s.cfg, primary: { ...s.cfg.secondary!, name: undefined }, ...(hull && { model: byId(hull).model }) } as typeof s.cfg;
  return s;
}

test('a nameless ability that shows its mode on the hull goes by its key, or Fire on its button', () => {
  assert.deepEqual(modeNames(transforming(), 'primary'), { label: 'Primary', button: 'Fire' });
});

test('a nameless ability whose hull does not show its mode has that after its key, and alone on its button', () => {
  assert.deepEqual(modeNames(transforming('talon_interceptor'), 'primary'), { label: 'Primary: Fighter', button: 'Fighter' });
});

test('an ability that shows its mode on the hull keeps its name', () => {
  assert.deepEqual(modeNames(transforming(), 'secondary'), { label: 'Variable Transform', button: 'Variable Transform' });
});

test('an ability without modes is left as it was drawn', () => {
  assert.equal(modeNames(duel('talon_interceptor', 'variable_kestrel').s, 'secondary'), undefined);
});
