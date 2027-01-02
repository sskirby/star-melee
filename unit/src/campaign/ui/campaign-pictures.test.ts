// How the wrecks on the campaign's map are drawn (src/campaign/ui/campaign-pictures.ts), on a context that only notes what is painted.
// How the map looks as a whole: e2e/campaign/campaign.map.spec.ts.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../../../support/chance.ts';
import { brokenShip } from '../../../../src/campaign/ui/campaign-pictures.ts';

type Draw = (g: CanvasRenderingContext2D) => void;

const PAINTS = ['fill', 'stroke', 'fillRect', 'drawImage'];

/** How opaque each stroke, shape and picture of a drawing is, on a map that has set `alpha`. */
function painted(draw: Draw, alpha = 1): number[] {
  const seen: number[] = [],
    saved: number[] = [],
    state: Record<string, unknown> = { globalAlpha: alpha };
  const g = new Proxy(state, {
    get: (_, name: string) => {
      if (name in state) return state[name];
      if (name === 'save')
        return () => {
          saved.push(state.globalAlpha as number);
        };
      if (name === 'restore')
        return () => {
          state.globalAlpha = saved.pop();
        };
      if (PAINTS.includes(name))
        return () => {
          seen.push(state.globalAlpha as number);
        };
      return () => ({ addColorStop() {} }); // (a gradient, for what makes one)
    },
  });
  draw(g as unknown as CanvasRenderingContext2D);
  return seen;
}

const ship = { canvas: {} as HTMLCanvasElement },
  wreck: Draw = (g) => brokenShip(g, ship, 0, 0, 20);

test('a wreck is drawn as two halves of its ship, over a glow', () => assert.equal(painted(wreck).length, 3));

test('a wreck is dimmed as a whole while the ark is over it', () => {
  assert.ok(Math.max(...painted(wreck, 0.5)) <= 0.5, 'a part of it is as bright as ever');
});
