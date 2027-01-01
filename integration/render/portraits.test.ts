// When the pictures of ships (src/render/models/portraits.ts) are drawn. (What they look like: e2e/.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame } from '../support/bare-game.ts';
import { Portraits } from '../../src/render/models/portraits.ts';
import type { Renderer } from '../../src/render/render.ts';

Object.assign(globalThis, { ImageData: class {} }); // (for the hull of the ship that is built to be pictured)

test('no picture is drawn while the graphics context is lost, as it would be blank and kept', async () => {
  const { game } = await openGame();
  let lost = true,
    prepared = 0;
  const renderer = {
    gl: { getContext: () => ({ isContextLost: () => lost }) },
    prepare: () => {
      prepared++;
    },
  } as unknown as Renderer;
  const portraits = new Portraits(
    () => renderer,
    () => {},
  );
  portraits.ship(game.config.ships[0]);
  portraits.work();
  assert.equal(prepared, 0);
  lost = false;
  portraits.work();
  assert.equal(prepared, 1, 'it is drawn once the context is back');
});

/** Does a frame of this screen get on with the pictures? */
async function draws(
  overlay: 'menu' | 'pause' | 'gauntlet' | 'campaign' | 'over' | null,
  { onlinePaused = false } = {},
): Promise<boolean> {
  const { game } = await openGame();
  Object.defineProperty(game, 'onlinePaused', { get: () => onlinePaused });
  let worked = false;
  game.portraits.work = () => {
    worked = true;
  };
  game.renderer.render = () => {}; // (only what else a drawn frame does)
  game.setRendering(true);
  game.overlay = overlay;
  game.tick(1 / 60);
  return worked;
}

for (const overlay of ['menu', 'pause', 'gauntlet', 'campaign', 'over'] as const) {
  test(`ships' pictures are drawn behind the ${overlay} screen, which has ship cards`, async () =>
    assert.equal(await draws(overlay), true));
}

test("no ship's picture is drawn during a fight", async () => assert.equal(await draws(null), false));

test("ships' pictures are drawn while an online match is paused, which has no overlay of its own", async () =>
  assert.equal(await draws(null, { onlinePaused: true }), true));
