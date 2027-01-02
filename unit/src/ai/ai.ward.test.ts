// How computer pilots guard a ship from rocks (src/ai/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { QUARTER_TURN, turned } from '../../../src/maths/angles.ts';
import { AIPilot } from '../../../src/ai/ai.ts';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../src/config/config.ts';
import type { Input } from '../../../src/config/types.ts';
import type { Fight } from '../../../src/sim/fight.ts';
import { byId } from '../sim/arena.ts';
import { readJson } from '../../support/helpers.ts';
import { fight, asteroidAt } from '../sim/missions/ward.set-up.ts';

const loaded = loadConfig(readJson),
  campaign = campaignRules(loaded),
  spec = campaign.wards,
  A = byId('starwing_brawler');
const NO_ASTEROIDS = { rocks: { ...spec.rocks, first: 999 } };

/** Three ships of ours beside the one that rocks fly at. */
const shower = (seed: number) =>
  fight({ seed, fleet: ['iron_swarm', 'chrome_raider', 'starwing_brawler'].map(byId), change: { hp: 1e6 } });

/** The damage that 45 seconds of rocks do to the ship, while the others press these keys. */
function damageAfter(w: Fight, keys: () => Partial<Input>[]): number {
  const [e] = w.wards;
  while (w.time < 45) w.step(keys());
  return e.maxHp - e.hp;
}

function damageWithPilots(seed: number): number {
  const w = shower(seed),
    pilots = w.ships.map((s) => new AIPilot(w, s, 'normal'));
  return damageAfter(w, () => pilots.map((p) => p.update()));
}

/** With ships that sit there, and that nothing hurts. */
function damageWithNobody(seed: number): number {
  const w = shower(seed);
  for (const s of w.ships) s.invuln = 999;
  return damageAfter(w, () => []);
}

test('computer pilots keep rocks off it: far fewer reach it than with nobody there', () => {
  let guarded = 0,
    alone = 0;
  for (const seed of [900, 901, 902, 903]) {
    guarded += damageWithPilots(seed);
    alone += damageWithNobody(seed);
  }
  assert.ok(guarded < alone * 0.6, `${Math.round(guarded)} damage with them, ${Math.round(alone)} without`);
});

test('a pilot whose lasers aim themselves fires them at a rock on its way to the ship', () => {
  const w = fight({ fleet: [byId('nova_ascendant')], change: NO_ASTEROIDS }),
    [s] = w.ships,
    [e] = w.wards,
    pilot = new AIPilot(w, s);
  const rock = asteroidAt(w, 500, 60),
    hp = rock.hp;
  // (Beside the rock's path and at rest, so that it is no danger to the pilot itself.)
  const out = w.arena.bearing(w.centralBody, e),
    side = turned(out, QUARTER_TURN);
  Object.assign(s, w.arena.pointFrom(w.arena.pointFrom(e, out, 400), side, 150), { vx: 0, vy: 0, angle: side });
  while (w.time < 1) w.step([pilot.update()]);
  assert.ok(rock.hp < hp, 'no laser hit it');
});

/** Two computer pilots and the ship they protect, with no rocks but those a test sends, and the way out from the central body. */
function pairOfGuards() {
  const w = fight({ fleet: [A, A], change: NO_ASTEROIDS }),
    [e] = w.wards,
    [a, b] = w.ships,
    [p, q] = w.ships.map((s) => new AIPilot(w, s, 'normal')),
    out = w.arena.bearing(w.centralBody, e);
  return { w, e, a, b, p, q, out };
}

test('two pilots go for two rocks', () => {
  const { w, e, a, b, p, q, out } = pairOfGuards();
  Object.assign(a, w.arena.pointFrom(e, out, 300));
  Object.assign(b, w.arena.pointFrom(e, out, 1100));
  const near = asteroidAt(w, 600),
    far = asteroidAt(w, 1300);
  assert.deepEqual([p.rockToStop()!.id, q.rockToStop()!.id], [near.id, far.id]);
  near.alive = far.alive = false;
  assert.equal(p.rockToStop(), null);
});

test('a pilot with no rock to go for comes back to the ship', () => {
  const { w, e, a, b, p, out } = pairOfGuards();
  b.alive = false;
  Object.assign(a, { ...w.arena.pointFrom(e, out, 900), vx: 0, vy: 0 });
  for (let i = 0; i < 60 * 12; i++) w.step([p.update()]);
  assert.ok(w.arena.distance(a, e) < 450, `${w.arena.distance(a, e)} away`);
});

test('a pilot waits for a rock on the side of the ship that it comes from', () => {
  const { w, e, a, b, p, out } = pairOfGuards();
  b.alive = false;
  Object.assign(a, { ...w.arena.pointFrom(e, out, -200), vx: 0, vy: 0 });
  const rock = asteroidAt(w, 900, 60);
  while (w.time < 4) w.step([p.update()]);
  const inFront = w.arena.distance(e, rock) - w.arena.distance(a, rock);
  assert.ok(inFront > e.r, `${inFront} nearer to the rock than the ship is`);
  assert.ok(w.arena.distance(a, e) < 200, `${w.arena.distance(a, e)} from the ship`);
});

test('pilots treat a rock as a thing to shoot, not as a crew to trick', () => {
  const w = fight({ change: NO_ASTEROIDS }),
    pilot = new AIPilot(w, w.ships[0], 'normal');
  asteroidAt(w, 500);
  assert.ok(pilot.isTransport(pilot.rockToStop()!));
  assert.ok(!pilot.isTransport(w.ships[0]));
});
