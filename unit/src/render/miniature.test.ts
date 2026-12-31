// The little fights on the How to play screen (src/render/miniature.ts): what happens in them, and when they are drawn. That
// they show on the page: e2e/ui/how-to-play.spec.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../../../src/config/config.ts';
import type { HazardScene as Scene } from '../../../src/render/miniature.ts';
import type { Config } from '../../../src/config/types.ts';
import { openGame } from '../../../integration/support/bare-game.ts';
import { readJson } from '../../support/helpers.ts';
import { degrees } from '../../../src/maths/angles.ts';
import type { ShipView } from '../../../src/render/views/ship.ts';

const { HazardScene, hasHazard, MINIATURE } = await import('../../../src/render/miniature.ts'); // (once bare-game.ts has made a page: some of what it needs looks for one as it loads)

const config = loadConfig(readJson);
const DT = 1 / 60;
/** Plays until the hazard has let go this many seconds ago. */
function playTo(s: Scene, since: number): void { while (s.since < since) assert.equal(s.play(DT), false); }

for (const hazard of ['flare', 'jets'] as const) {
  /** The picture of this hazard, played until it has let go this many seconds ago (below 0: that long before it does). */
  const scene = (since?: number) => {
    const s = new HazardScene(config, hazard), first = s.world, [ship] = first.ships, { hazards: [h], centralBody: body } = first;
    if (since !== undefined) playTo(s, since);
    return { s, first, ship, h, body };
  };

  test(`the picture of the ${hazard} starts with the hazard's warning, and a ship below it`, () => {
    const { ship, h, body } = scene();
    assert.deepEqual([h.type, h.phase], [hazard, 'warning']);
    assert.ok(ship.y < body.y - 100, 'it starts below');
  });

  test(`a ship flies into the middle of the marked path of the ${hazard} while it is still warned of`, () => {
    const { ship, h, body } = scene(-0.1);
    assert.equal(h.phase, 'warning');
    assert.ok(ship.thrusting);
    assert.ok(Math.abs(ship.y - body.y) < 20, 'and is in the middle of it in time');
  });

  test(`a ship that the ${hazard} catches ${hazard === 'flare' ? 'loses its engine' : 'is flung away'}, and lives`, () => {
    const { s, ship } = scene(-0.1), { x } = ship;
    playTo(s, 0.6);
    if (hazard === 'flare') {
      assert.ok(ship.status.shutdown > 0);
      assert.equal(ship.thrusting, false, 'its engine is out');
    } else assert.ok(ship.x > x + 100, 'flung away');
    assert.ok(ship.alive);
  });

  test(`after the ship is caught by the ${hazard}, it all starts again`, () => {
    const { s, first } = scene(0.6);
    let again = false;
    for (let t = 0; t < 3 && !again; t += DT) again = s.play(DT);
    assert.ok(again);
    assert.notEqual(s.world, first);
    assert.equal(s.world.hazards[0].phase, 'warning');
  });
}

test('standing still, it shows the ship as it is caught', () => {
  const s = new HazardScene(config, 'flare');
  s.toStill();
  assert.equal(s.world.hazards[0].phase, 'firing');
  assert.ok(s.world.ships[0].status.shutdown > 0);
  assert.deepEqual(s.world.drainEvents(), [], 'with no sparks left to hang over it');
});

test('the jets meet the ship however fast they turn', () => {
  for (const speed of [-20, 0, 40]) {
    const c = structuredClone(config);
    c.game.centralBody.ionJets!.precessionDegreesPerSecond = degrees(speed);
    const s = new HazardScene(c, 'jets'), [ship] = s.world.ships, { x } = ship;
    playTo(s, 0.6);
    assert.ok(ship.x > x + 100, `${speed} degrees a second`);
  }
});

test('a game without a hazard has no picture of it', () => {
  const has = (change: (c: Config) => void) => (['flare', 'jets'] as const).map((hazard) => {
    const c = structuredClone(config);
    change(c);
    return hasHazard(c, hazard);
  });
  assert.deepEqual(has(() => {}), [true, true]);
  assert.deepEqual(has((c) => { delete c.game.centralBody.solarFlares; }), [false, true]);
  assert.deepEqual(has((c) => { c.game.variety.centralBodyTypes = c.game.variety.centralBodyTypes.filter((t) => t.kind !== 'blackHole'); }), [true, false]);
  assert.deepEqual(has((c) => { for (const t of c.game.variety.centralBodyTypes) if (t.kind === 'star') t.weight = 0; }), [false, true]);
  assert.deepEqual(has((c) => { c.game.variety.centralBodyTypes = []; }), [false, false]);
});

/** A game with a little fight of a flare added to a page. `second` plays for a second and returns how often it was drawn. */
async function withPicture() {
  const { game: k } = await openGame();
  const seen = { drawn: 0, top: 10 };
  const picture = { width: 0, height: 0, getContext: () => ({ drawImage() { seen.drawn++; } }), getBoundingClientRect: () => ({ top: seen.top, bottom: seen.top + MINIATURE.height }) };
  const end = k.addMiniature(picture as unknown as HTMLCanvasElement, 'flare');
  const second = () => { seen.drawn = 0; for (let i = 0; i < 60; i++) k.tick(DT); return seen.drawn; };
  return { k, picture, seen, end, second };
}
/** The same, with the game drawing. */
async function drawing() {
  const shown = await withPicture();
  shown.k.setRendering(true);
  return shown;
}

test('no little fight is drawn while the game draws nothing', async () => assert.equal((await withPicture()).second(), 0));

test('the game draws a little fight 30 times a second while it is in sight, at its size', async () => {
  const { picture, second } = await drawing(), drawn = second();
  assert.ok(Math.abs(drawn - 30) <= 1, `${drawn}`);
  assert.deepEqual([picture.width, picture.height], [MINIATURE.width, MINIATURE.height]);
});

// (three.js would round the width up at 1.1, and the height at 0.9.)
for (const ratio of [0.9, 1.1]) {
  test(`a little fight is drawn as large as its picture when a CSS pixel is ${ratio} of the screen's`, async () => {
    const { k, picture, second } = await drawing(), { gl } = k.renderer, sizes: number[][] = [];
    gl.getPixelRatio = () => ratio;
    gl.setViewport = (_x, _y, width, height) => { if (typeof width === 'number') sizes.push([Math.round(width * ratio), Math.round(height! * ratio)]); };
    second();
    assert.deepEqual(sizes[0], [picture.width, picture.height]);
  });
}

test('the ships of a little fight carry no marks, as nobody is there to call them out', async () => {
  const { k, second } = await drawing();
  second();
  const [little] = k.miniatures, marks = [...little.views.values()].flatMap((view) => ('mark' in view ? [(view as ShipView).mark] : []));
  assert.ok(marks.length > 0);
  assert.deepEqual(marks.map((m) => m.mesh.visible), marks.map(() => false));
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
  const { game: k } = await openGame(), reported: unknown[] = [], real = globalThis.reportError;
  globalThis.reportError = (err) => { reported.push(err); };
  try {
    const picture = { getBoundingClientRect() { throw new Error('no box'); } } as unknown as HTMLCanvasElement;
    const end = k.addMiniature(picture, 'jets');
    k.setRendering(true);
    k.tick(DT);
    k.tick(DT);
    assert.deepEqual([k.miniatures.size, reported.length], [0, 1]);
    end();
    delete k.config.game.centralBody.ionJets; // so that it can't be made
    k.addMiniature(picture, 'jets')();
    assert.equal(reported.length, 2);
  } finally { globalThis.reportError = real; }
});
