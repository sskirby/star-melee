// How computer pilots tell friend from enemy (src/ai/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Fight } from '../../../src/sim/fight.ts';
import { AIPilot } from '../../../src/ai/ai.ts';
import { bombsUs } from '../../../src/ai/projectile.ts';
import { beingSought } from '../../../src/ai/threats.ts';
import { hashWorld } from '../../../src/sim/netstate.ts';
import { spawnProjectile } from '../../../src/sim/projectiles.ts';
import { radians } from '../../../src/maths/angles.ts';
import { ability } from '../../support/helpers.ts';
import { byId, game, ships, seated } from '../sim/arena.ts';
import { allies, launched } from '../sim/sides.set-up.ts';

/**
 * A fight between this ship and two others, the first two on one side, all flown by computer pilots. With `samePlayers`, each
 * ship's player number is the same as its side's, not its own.
 */
function threeShipFight(i: number, { samePlayers }: { samePlayers: boolean }) {
  const cfgs = [ships[i], ships[(i + 13) % ships.length], ships[(i * 7 + 5) % ships.length]],
    w = new Fight(game, seated(cfgs, { sides: [0, 0, 1] }), { seed: 100 + i });
  w.ships.forEach((s, n) => {
    w.arena.place(s, -200 + n * 200, 700 + n * 60);
    if (samePlayers) s.player = s.side;
  });
  return { w, pilots: w.ships.map((s) => new AIPilot(w, s)) };
}

/** One step of the fight, with every ship's battery and crew made full first, so that it goes on. */
function playOn({ w, pilots }: ReturnType<typeof threeShipFight>) {
  for (const s of w.ships)
    if (s.alive) {
      s.energy = s.cfg.energy.max;
      s.crew = s.crewMax;
    }
  w.step(pilots.map((p) => p.update()));
  w.events.length = 0;
}

test("in every ship's fights, who is a friend goes by the side and never by the player", () => {
  // The same fight twice: once with players 1, 2 and 3 on sides 1, 1 and 2, and once with each ship's player number the same as its side.
  // Any rule or pilot that asked for the player instead would have the two go different ways.
  ships.forEach((cfg, i) => {
    const a = threeShipFight(i, { samePlayers: false }),
      b = threeShipFight(i, { samePlayers: true });
    for (let t = 0; t < 15 / a.w.dt; t++) {
      playOn(a);
      playOn(b);
      if (t % 60 === 0) assert.equal(hashWorld(a.w), hashWorld(b.w), `${cfg.id}, after ${a.w.time.toFixed(1)} s`);
    }
  });
});

/** Beside a second ship, an ally or an enemy, that has launched fighters: one of them is near us, and no gun of the third points our way. */
function besideFighters({ allied }: { allied: boolean }) {
  const { w, s, other, drone } = launched('nova_ascendant', allied),
    pilot = new AIPilot(w, s);
  w.projectiles = [];
  w.ships[2].angle = radians(w.arena.bearing(s, w.ships[2])); // facing away, so that its guns are no reason to hold the bomb
  Object.assign(drone, { x: s.x + 100, y: s.y });
  return { w, s, other, pilot };
}

test("a pilot is wary of an enemy's drones, but not of an ally's", () => {
  for (const allied of [true, false]) assert.equal(beingSought(besideFighters({ allied }).pilot), !allied);
});

test("a pilot minds an enemy's homing shot crossing the path of its bomb, but not an ally's", () => {
  for (const allied of [true, false]) {
    const { w, s, other, pilot } = besideFighters({ allied });
    w.drones = [];
    const missile = ability(byId('talon_interceptor'), 'secondary', 'projectile');
    spawnProjectile(w, other, { x: s.x + 300, y: s.y + 300, angle: radians(0), ab: missile });
    assert.equal(bombsUs(pilot, ability(s.cfg, 'secondary', 'projectile'), w.ships[2]), !allied);
  }
});

test('the nearest enemy of a ship is never an ally', () => {
  const { w, s, ally, enemy } = allies('talon_interceptor');
  assert.equal(w.enemyOf(s), enemy);
  assert.equal(w.enemyOf(ally), enemy);
  assert.equal(w.enemyOf(enemy), s);
});

test('a computer pilot flies at the enemy, not at a nearer ally in front of it', () => {
  const { w, s } = allies('talon_interceptor');
  const pilot = new AIPilot(w, s);
  for (let i = 0; i < 2 / w.dt; i++) w.step([pilot.update()]);
  assert.ok(s.x < 0, `${s.x}`);
});
