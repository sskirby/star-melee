// The little fights of How to play, drawn by the real game.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame } from '../support/bare-game.ts';
import type { ShipView } from '../../src/render/views/ship.ts';

const { MINIATURE } = await import('../../src/render/miniature.ts'); // (once bare-game.ts has made a page: some of what it needs looks for one as it loads)
const DT = 1 / 60;

/** A game with a little fight of a flare added to a page. `second` plays for a second and returns how often it was drawn. */
async function withPicture() {
  const { game: k } = await openGame();
  const seen = { drawn: 0, top: 10 };
  const picture = {
    width: 0,
    height: 0,
    getContext: () => ({
      drawImage() {
        seen.drawn++;
      },
    }),
    getBoundingClientRect: () => ({ top: seen.top, bottom: seen.top + MINIATURE.height }),
  };
  const end = k.addMiniature(picture as unknown as HTMLCanvasElement, 'flare');
  const second = () => {
    seen.drawn = 0;
    for (let i = 0; i < 60; i++) k.tick(DT);
    return seen.drawn;
  };
  return { k, picture, seen, end, second };
}
/** The same, with the game drawing. */
async function drawing() {
  const shown = await withPicture();
  shown.k.setRendering(true);
  return shown;
}

test('no little fight is drawn while the game draws nothing', async () =>
  assert.equal((await withPicture()).second(), 0));

test('the game draws a little fight 30 times a second while it is in sight, at its size', async () => {
  const { picture, second } = await drawing(),
    drawn = second();
  assert.ok(Math.abs(drawn - 30) <= 1, `${drawn}`);
  assert.deepEqual([picture.width, picture.height], [MINIATURE.width, MINIATURE.height]);
});

// (three.js would round the width up at 1.1, and the height at 0.9.)
for (const ratio of [0.9, 1.1]) {
  test(`a little fight is drawn as large as its picture when a CSS pixel is ${ratio} of the screen's`, async () => {
    const { k, picture, second } = await drawing(),
      { gl } = k.renderer,
      sizes: number[][] = [];
    gl.getPixelRatio = () => ratio;
    gl.setViewport = (_x, _y, width, height) => {
      if (typeof width === 'number') sizes.push([Math.round(width * ratio), Math.round(height! * ratio)]);
    };
    second();
    assert.deepEqual(sizes[0], [picture.width, picture.height]);
  });
}

test('the ships of a little fight carry no marks, as nobody is there to call them out', async () => {
  const { k, second } = await drawing();
  second();
  const [little] = k.miniatures,
    marks = [...little.views.values()].flatMap((view) => ('mark' in view ? [(view as ShipView).mark] : []));
  assert.ok(marks.length > 0);
  assert.deepEqual(
    marks.map((m) => m.mesh.visible),
    marks.map(() => false),
  );
});

test('a little fight that is out of sight is not drawn', async () => {
  const { seen, second } = await drawing();
  second();
  seen.top = 5000;
  assert.equal(second(), 0);
});

test('a little fight that is gone from the page is not drawn, and is let go', async () => {
  const { k, end, second } = await drawing();
  second();
  end();
  assert.equal(second(), 0);
  assert.equal(k.miniatures.size, 0);
});

test('one that fails is reported once, and the game goes on without it', async () => {
  const { game: k } = await openGame(),
    reported: unknown[] = [],
    real = globalThis.reportError;
  globalThis.reportError = (err) => {
    reported.push(err);
  };
  try {
    const picture = {
      getBoundingClientRect() {
        throw new Error('no box');
      },
    } as unknown as HTMLCanvasElement;
    const end = k.addMiniature(picture, 'jets');
    k.setRendering(true);
    k.tick(DT);
    k.tick(DT);
    assert.deepEqual([k.miniatures.size, reported.length], [0, 1]);
    end();
    delete k.config.game.centralBody.ionJets; // so that it can't be made
    k.addMiniature(picture, 'jets')();
    assert.equal(reported.length, 2);
  } finally {
    globalThis.reportError = real;
  }
});
