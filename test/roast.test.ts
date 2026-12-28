import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.ts';
import { World } from '../src/sim.ts';
import { roasts } from '../src/roast.ts';
import { readJson } from './helpers.ts';
import { oneBody } from './arena.ts';

const { game: config, ships } = await loadConfig(readJson);
const game = oneBody({ ...config, asteroids: { ...config.asteroids, count: [0, 0] as [number, number] } });

/** A ship (ship 0 by default), down to one crew, flies at the planet at `share` of its top speed; returns the world after the crash. */
function crash(share: number, cfg = game, seed = 1, ship = ships[0], speed = share * ship.maxSpeed) {
  const w = new World(cfg, [ship, ships[1]], { seed });
  const s = w.ships[0];
  s.crew = 1;
  s.x = w.centralBody.x - w.centralBody.r - s.r - 2; s.y = w.centralBody.y;
  s.vx = speed; s.vy = 0;
  for (let i = 0; i < 30 && s.alive; i++) w.step([]);
  return w;
}

test('a fast fatal crash into the planet is roasted', () => {
  const w = crash(0.9);
  const s = w.ships[0];
  assert.equal(s.alive, false);
  assert.equal(s.crashedInto?.what, 'centralBody');
  const lines = roasts(w, game.roasts);
  assert.equal(lines.length, 1);
  assert.doesNotMatch(lines[0], /\{(ship|body|speed)\}/, 'placeholders are filled in');
});

test('the same world always gets the same line, so both online players read it', () => {
  assert.deepEqual(roasts(crash(0.9, game, 7), game.roasts), roasts(crash(0.9, game, 7), game.roasts));
});

test('a slow crash, a survivor or a ship shot down is not roasted', () => {
  const slow = crash(0.3);
  assert.equal(slow.ships[0].alive, false);
  assert.deepEqual(roasts(slow, game.roasts), []);
  const w = new World(game, [ships[0], ships[1]], { seed: 1 });
  assert.deepEqual(roasts(w, game.roasts), []);
  w.damageShip(w.ships[0], 999);
  assert.equal(w.ships[0].alive, false);
  assert.deepEqual(roasts(w, game.roasts), []);
});

test('a roast names the body that the ship hit, whatever that has turned into since', () => {
  const w = crash(0.9), rules = { ...game.roasts, centralBody: ['{body}!'] }, before = roasts(w, rules);
  w.theme = { ...w.theme, centralBody: { ...w.theme.centralBody, name: 'Another' } };
  assert.deepEqual(roasts(w, rules), before);
});

test('roasts can be rewritten in config', () => {
  const w = crash(0.9);
  assert.deepEqual(roasts(w, { ...game.roasts, centralBody: ['{ship} hit {body} at {speed}'], topSpeedFraction: 0.1 }), [`${w.ships[0].cfg.name} hit ${w.theme.centralBody.name} at ${Math.round(w.ships[0].crashedInto!.speed)}`]);
  assert.ok(game.variety!.centralBodyTypes![0].names!.includes(w.theme.centralBody.name), 'the name comes from the rolled type');
});

test('a fatal asteroid crash is roasted too', () => {
  const w = new World(game, [ships[0], ships[1]], { seed: 1 });
  const s = w.ships[0];
  s.crew = 1; s.x = 600; s.y = 0; s.vx = 0.9 * s.cfg.maxSpeed; s.vy = 0;
  w.spawnAsteroid({ x: 600 + s.r + 20, y: 0, vx: 0, vy: 0, r: 25 });
  w.step([]);
  assert.equal(s.crashedInto?.what, 'asteroid');
  assert.equal(roasts(w, game.roasts).length, 1);
});

test('the bar is half of each ship\'s own top speed, not one speed for all', () => {
  const bySpeed = [...ships].sort((a, b) => a.maxSpeed - b.maxSpeed);
  const slow = bySpeed[0], fast = bySpeed[bySpeed.length - 1];
  assert.ok(fast.maxSpeed > 2 * slow.maxSpeed, 'the roster has ships of very different top speeds');
  // The same crash speed: most of the slow ship's top speed, but under half of the fast one's.
  const speed = Math.max(0.7 * slow.maxSpeed, 0.6 * slow.maxSpeed + 40);
  assert.ok(speed < 0.5 * fast.maxSpeed);
  assert.equal(roasts(crash(0, game, 1, slow, speed), game.roasts).length, 1, slow.id);
  const w = crash(0, game, 1, fast, speed);
  assert.equal(w.ships[0].alive, false);
  assert.deepEqual(roasts(w, game.roasts), [], fast.id);
});
