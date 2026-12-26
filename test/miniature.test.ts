// The little fights on the How to play screen (src/miniature.ts): what happens in them, and when they are drawn. That
// they show on the page: e2e/how-to-play.spec.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.ts';
import type { HazardScene as Scene } from '../src/miniature.ts';
import type { Degrees } from '../src/angles.ts';
import type { Config } from '../src/types.ts';
import { openGame } from './bare-game.ts';
import { readJson } from './helpers.ts';

const { HazardScene, hasHazard, MINIATURE } = await import('../src/miniature.ts'); // (once bare-game.ts has made a page: some of what it needs looks for one as it loads)

const config = await loadConfig(readJson);
const DT = 1 / 60;
/** Plays until the hazard has let go this many seconds ago. */
function playTo(s: Scene, since: number): void { while (s.since < since) assert.equal(s.play(DT), false); }

for (const hazard of ['flare', 'jets'] as const) test(`a ship flies into the marked path of the ${hazard}, is caught, and it all starts again`, () => {
  const s = new HazardScene(config, hazard), first = s.world, [ship] = first.ships, { hazards: [h], centralBody: body } = first;
  assert.equal(h.type, hazard);
  assert.equal(h.phase, 'warning');
  assert.ok(ship.y < body.y - 100, 'it starts below');
  playTo(s, -0.1);
  assert.equal(h.phase, 'warning');
  assert.ok(ship.thrusting);
  assert.ok(Math.abs(ship.y - body.y) < 20, 'and is in the middle of it in time');
  const { x } = ship;
  playTo(s, 0.6);
  if (hazard === 'flare') {
    assert.ok(ship.status.shutdown > 0);
    assert.equal(ship.thrusting, false, 'its engine is out');
  } else assert.ok(ship.x > x + 100, 'flung away');
  assert.ok(ship.alive);
  let again = false;
  for (let t = 0; t < 3 && !again; t += DT) again = s.play(DT);
  assert.ok(again);
  assert.notEqual(s.world, first);
  assert.equal(s.world.hazards[0].phase, 'warning');
});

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
    c.game.centralBody.ionJets!.precessionDegreesPerSecond = speed as Degrees;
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

test('the game draws it 30 times a second while it is in sight, and not once it is gone', async () => {
  const { game: k } = await openGame();
  let drawn = 0, top = 10;
  const picture = { width: 0, height: 0, getContext: () => ({ drawImage() { drawn++; } }), getBoundingClientRect: () => ({ top, bottom: top + MINIATURE.height }) };
  const end = k.addMiniature(picture as unknown as HTMLCanvasElement, 'flare');
  const second = () => { drawn = 0; for (let i = 0; i < 60; i++) k.tick(DT); return drawn; };
  assert.equal(second(), 0, 'nothing is drawn at all');
  k.setRendering(true);
  assert.ok(Math.abs(second() - 30) <= 1, `${drawn}`);
  assert.deepEqual([picture.width, picture.height], [MINIATURE.width, MINIATURE.height]);
  top = 5000;
  assert.equal(second(), 0, 'out of sight');
  top = 10;
  end();
  assert.equal(second(), 0, 'gone');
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
