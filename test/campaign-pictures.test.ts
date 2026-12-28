// The drawings of places on the campaign's map (src/campaign-pictures.ts), on a context that only notes what is painted.
// How the map looks as a whole: e2e/campaign.spec.ts.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './chance.ts';
import { beacon, brokenArk, convoy, eggs, gate, listeningPost, market, refugees, relay, shipyard, station, vault } from '../src/campaign-pictures.ts';

type Draw = (g: CanvasRenderingContext2D) => void;

const PAINTS = ['fill', 'stroke', 'fillRect', 'drawImage'];

/** How opaque each stroke, shape and picture of a drawing is, on a map that has set `alpha`. */
function painted(draw: Draw, alpha = 1): number[] {
  const seen: number[] = [], saved: number[] = [], state: Record<string, unknown> = { globalAlpha: alpha };
  const g = new Proxy(state, {
    get: (_, name: string) => {
      if (name in state) return state[name];
      if (name === 'save') return () => { saved.push(state.globalAlpha as number); };
      if (name === 'restore') return () => { state.globalAlpha = saved.pop(); };
      if (PAINTS.includes(name)) return () => { seen.push(state.globalAlpha as number); };
      return () => ({ addColorStop() {} }); // (a gradient, for what makes one)
    },
  });
  draw(g as unknown as CanvasRenderingContext2D);
  return seen;
}

const ark = { canvas: {} as HTMLCanvasElement };
const DRAWINGS: Record<string, Draw> = {
  'a broken ark': (g) => brokenArk(g, ark, 0, 0, 20),
  'a call for help': (g) => beacon(g, 0, 0, 20),
  'a gate': (g) => gate(g, 0, 0, 20),
  'a convoy': (g) => convoy(g, 0, 0, 20),
  'a listening post': (g) => listeningPost(g, 0, 0, 20),
  'a relay station': (g) => relay(g, 0, 0, 20),
  'refugees': (g) => refugees(g, 0, 0, 20),
  'a vault': (g) => vault(g, 0, 0, 20),
  'the market': (g) => market(g, 0, 0, 20),
  'a nest\'s eggs': (g) => eggs(g, 0, 0, 20),
  'a shipyard': (g) => shipyard(g, 0, 0, 20),
  'a research station': (g) => station(g, 0, 0, 20),
};

for (const [what, draw] of Object.entries(DRAWINGS)) {
  test(`the map has a drawing of ${what}`, () => {
    assert.ok(painted(draw).length > 2, 'next to nothing is painted');
  });

  test(`the drawing of ${what} is dimmed as a whole while the ark is over it`, () => {
    assert.ok(Math.max(...painted(draw, 0.5)) <= 0.5, 'a part of it is as bright as ever');
  });
}
