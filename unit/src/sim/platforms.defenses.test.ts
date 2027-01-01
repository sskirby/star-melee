// The platforms round some planets that are nobody's, and fire at whoever comes close (src/sim/platforms.ts,
// game.json centralBody.defensePlatforms). What they share with the campaign's is in unit/src/sim/platforms.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hashWorld, loadWorld, saveWorld } from '../../../src/sim/netstate.ts';
import { damage } from '../../../src/sim/damage.ts';
import { World } from '../../../src/sim/sim.ts';
import { byId, config, hold, oneBody, run, weightless } from './arena.ts';
import type { GameConfig } from '../../../src/config/types.ts';
import { withPlatforms, guarded } from './defenses.set-up.ts';

const shipped = config.centralBody.defensePlatforms!;
const pair = [byId('iron_swarm'), byId('chrome_raider')];
/** How many platforms each of these many matches has. */
const counts = (game: GameConfig, matches: number, opts = {}) =>
  Array.from({ length: matches }, (_, seed) => new World(game, pair, { seed, ...opts }).platforms.length);
/** Long enough to aim once and fire. */
const ONE_SHOT = shipped.aimSeconds + 0.2;

test('about every second planet has a platform', () => {
  const all = counts(oneBody(config), 400),
    share = all.filter((n) => n === 1).length / all.length;
  assert.ok(share > 0.42 && share < 0.58, `${share}`);
  assert.equal(Math.max(...all), 1);
});

test('every planet has one at high hazards', () => {
  assert.deepEqual(new Set(counts(oneBody(config), 40, { hazardLevel: 'high' })), new Set([1]));
});

for (const type of ['star', 'blackHole']) {
  test(`a ${type} has none`, () => {
    assert.equal(Math.max(...counts(withPlatforms(oneBody(config, type), { perPlanet: 2 }), 10)), 0);
  });
}

test('one and a half on average is one or two', () => {
  assert.deepEqual(new Set(counts(withPlatforms(weightless, { perPlanet: 1.5 }), 40)), new Set([1, 2]));
});

test('there are none in an endless fight, such as practice', () => {
  assert.equal(Math.max(...counts(withPlatforms(weightless, { perPlanet: 1 }), 5, { endless: true })), 0);
});

test("whether there is one doesn't change the match's other draws", () => {
  const drawn = (perPlanet: number) =>
    new World(withPlatforms(oneBody(config), { perPlanet }), pair, { seed: 4 }).rng();
  assert.equal(drawn(1), drawn(0));
});

for (const [i, player] of ['the first', 'the second'].entries()) {
  test(`it hurts ${player} player's ship if that stays in its line`, () => {
    const { w, p } = guarded(300),
      near = w.ships[i],
      far = w.ships[1 - i];
    Object.assign(near, { x: p.x + 300, y: p.y });
    Object.assign(far, { x: -1500, y: 0 });
    hold(w, ONE_SHOT, [{}], ...w.ships);
    assert.deepEqual([near.cfg.crew - near.crew, far.cfg.crew - far.crew], [shipped.damage, 0]);
  });

  test(`${player} player can shoot it down`, () => {
    const { w, p } = guarded(300),
      s = w.ships[i];
    assert.ok(w.hostileTargets(s).includes(p));
    damage(w, p, shipped.hp, p.x, p.y, s);
    run(w, 0.1);
    assert.equal(w.platforms.length, 0);
  });

  test(`${player} player doesn't win the fight by shooting it down`, () => {
    const { w, p } = guarded(300);
    damage(w, p, shipped.hp, p.x, p.y, w.ships[i]);
    run(w, 0.1);
    assert.equal(w.over, false);
  });
}

test('it leaves a ship outside its ring alone', () => {
  const { w, t, p } = guarded(shipped.range + 10);
  hold(w, 3, [{}], ...w.ships);
  assert.deepEqual([p.aim, t.crew], [0, t.cfg.crew]);
});

test('it goes for the nearer of two ships', () => {
  const { w, s, t, p } = guarded(400);
  Object.assign(s, { x: p.x, y: p.y + 200 });
  hold(w, 2, [{}], ...w.ships);
  assert.deepEqual([s.crew < s.cfg.crew, t.crew], [true, t.cfg.crew]);
});

test('it holds its fire once the fight is decided', () => {
  const { w, s, t, p } = guarded(300);
  damage(w, s, 1000, s.x, s.y);
  hold(w, ONE_SHOT, [{}], ...w.ships);
  assert.deepEqual([p.aim, t.crew], [0, t.cfg.crew]);
});

test('it goes along in a snapshot', () => {
  const { w } = guarded(300),
    copy = new World(weightless, pair, { seed: 2 });
  run(w, 0.5);
  loadWorld(copy, JSON.parse(JSON.stringify(saveWorld(w))));
  for (const world of [w, copy]) run(world, 3);
  assert.equal(hashWorld(copy), hashWorld(w));
});
