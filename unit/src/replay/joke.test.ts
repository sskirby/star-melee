import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../../../src/config/config.ts';
import { Fight } from '../../../src/sim/fight.ts';
import { readJson } from '../../support/helpers.ts';
import { earnsJoke } from '../../../src/replay/joke.ts';
import { oneBody, put } from '../sim/arena.ts';
import { jokes } from './jokes.ts';
import { aboutToCrash } from './replay.set-up.ts';

const { game: config, ships } = loadConfig(readJson);
const game = oneBody({ ...config, asteroids: { ...config.asteroids, count: [0, 0] as [number, number] } });

/** A ship (ship 0 by default), down to one crew, flies at the planet at `share` of its top speed; returns the world after the crash. */
function crash(share: number, cfg = game, seed = 1, ship = ships[0], speed = share * ship.maxSpeed) {
  const w = new Fight(cfg, [ship, ships[1]], { seed });
  const s = w.ships[0];
  aboutToCrash(w, s, speed);
  for (let i = 0; i < 30 && s.alive; i++) w.step([]);
  return w;
}

test('a fast fatal crash into the planet gets a joke', () => {
  const w = crash(0.9);
  const s = w.ships[0];
  assert.equal(s.alive, false);
  assert.equal(s.crashedInto?.what, 'centralBody');
  const lines = jokes(w, game.jokes);
  assert.equal(lines.length, 1);
  assert.doesNotMatch(lines[0], /\{(ship|body|speed)\}/, 'placeholders are filled in');
});

test('the same world always gets the same line, so both online players read it', () => {
  assert.deepEqual(jokes(crash(0.9, game, 7), game.jokes), jokes(crash(0.9, game, 7), game.jokes));
});

test('a slow crash gets no joke', () => {
  const slow = crash(0.3);
  assert.equal(slow.ships[0].alive, false);
  assert.deepEqual(jokes(slow, game.jokes), []);
});

test('a ship that is still flying gets no joke', () => {
  const w = new Fight(game, [ships[0], ships[1]], { seed: 1 });
  assert.deepEqual(jokes(w, game.jokes), []);
});

test('a ship shot down gets no joke', () => {
  const w = new Fight(game, [ships[0], ships[1]], { seed: 1 });
  w.damageShip(w.ships[0], 999);
  assert.equal(w.ships[0].alive, false);
  assert.deepEqual(jokes(w, game.jokes), []);
});

test('a crash at exactly the share of the top speed that it takes gets a joke', () => {
  const at = (speed: number) =>
    earnsJoke(
      { ship: 'A', maxSpeed: 400, crash: { what: 'asteroid', speed }, body: 'the planet' },
      { ...game.jokes, topSpeedFraction: 0.5 },
    );
  assert.deepEqual([at(199), at(200)], [false, true]);
});

test('jokes can be rewritten in config', () => {
  const w = crash(0.9);
  assert.deepEqual(jokes(w, { ...game.jokes, centralBody: ['{ship} hit {body} at {speed}'], topSpeedFraction: 0.1 }), [
    `${w.ships[0].cfg.name} hit ${w.theme.centralBody.name} at ${Math.round(w.ships[0].crashedInto!.speed)}`,
  ]);
});

test('the body that a joke names has a name of the type that was rolled', () => {
  const w = crash(0.9);
  assert.ok(game.variety!.centralBodyTypes![0].names!.includes(w.theme.centralBody.name), w.theme.centralBody.name);
});

test('a joke calls a ship named "The ..." so once', () => {
  const w = crash(0.9, game, 1, { ...ships[0], name: 'The Kraken' });
  assert.deepEqual(jokes(w, { ...game.jokes, centralBody: ['The {ship} is flat'] }), ['The Kraken is flat']);
});

/** A ship down to one crew flies into a rock, far from the planet. */
function crashIntoARock() {
  const w = new Fight(game, [ships[0], ships[1]], { seed: 1 });
  const s = w.ships[0];
  put(s, 600, 0, { crew: 1, vx: 0.9 * s.cfg.maxSpeed });
  w.spawnAsteroid({ x: 600 + s.r + 20, y: 0, vx: 0, vy: 0, r: 25 });
  w.step([]);
  return w;
}

test('a fatal asteroid crash gets a joke too', () => {
  const w = crashIntoARock();
  assert.equal(w.ships[0].crashedInto?.what, 'asteroid');
  assert.deepEqual(jokes(w, { ...game.jokes, asteroid: ['a rock'], centralBody: ['the planet'] }), ['a rock']);
});

test("the bar is half of each ship's own top speed, not one speed for all", () => {
  const bySpeed = [...ships].sort((a, b) => a.maxSpeed - b.maxSpeed);
  const slow = bySpeed[0],
    fast = bySpeed[bySpeed.length - 1];
  assert.ok(fast.maxSpeed > 2 * slow.maxSpeed, 'the roster has ships of very different top speeds');
  // The same crash speed: most of the slow ship's top speed, but under half of the fast one's.
  const speed = Math.max(0.7 * slow.maxSpeed, 0.6 * slow.maxSpeed + 40);
  assert.ok(speed < 0.5 * fast.maxSpeed);
  assert.equal(jokes(crash(0, game, 1, slow, speed), game.jokes).length, 1, slow.id);
  const w = crash(0, game, 1, fast, speed);
  assert.equal(w.ships[0].alive, false);
  assert.deepEqual(jokes(w, game.jokes), [], fast.id);
});
