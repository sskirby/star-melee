// How computer pilots tell friend from enemy (src/ai/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../../../src/sim/sim.ts';
import { AIPilot } from '../../../src/ai/ai.ts';
import { bombsUs } from '../../../src/ai/projectile.ts';
import { beingSought } from '../../../src/ai/threats.ts';
import { hashWorld } from '../../../src/sim/netstate.ts';
import { spawnProjectile } from '../../../src/sim/projectiles.ts';
import { radians } from '../../../src/maths/angles.ts';
import { ability } from '../../support/helpers.ts';
import { byId, game, ships, seated } from '../sim/arena.ts';
import { allies, launched } from '../sim/sides.set-up.ts';

test("in every ship's fights, who is a friend goes by the side and never by the player", () => {
  // The same fight twice: once with players 1, 2 and 3 on sides 1, 1 and 2, and once with each ship's player number the same as its side.
  // Any rule or pilot that asked for the player instead would have the two go different ways.
  ships.forEach((cfg, i) => {
    const fight = (samePlayers: boolean) => {
      const w = new World(
        game,
        seated([cfg, ships[(i + 13) % ships.length], ships[(i * 7 + 5) % ships.length]], { sides: [0, 0, 1] }),
        { seed: 100 + i },
      );
      w.ships.forEach((s, n) => {
        w.arena.place(s, -200 + n * 200, 700 + n * 60);
        if (samePlayers) s.player = s.side;
      });
      return { w, pilots: w.ships.map((s) => new AIPilot(w, s)) };
    };
    const a = fight(false),
      b = fight(true);
    for (let t = 0; t < 15 / a.w.dt; t++) {
      for (const { w, pilots } of [a, b]) {
        for (const s of w.ships)
          if (s.alive) {
            s.energy = s.cfg.energy.max;
            s.crew = s.crewMax;
          } // so that it goes on
        w.step(pilots.map((p) => p.update()));
        w.events.length = 0;
      }
      if (t % 60 === 0) assert.equal(hashWorld(a.w), hashWorld(b.w), `${cfg.id}, after ${a.w.time.toFixed(1)} s`);
    }
  });
});

test("a pilot is not wary of an ally's drones, or of its homing shots crossing the path of a bomb", () => {
  for (const allied of [true, false]) {
    const { w, s, other, drone } = launched('nova_ascendant', allied),
      pilot = new AIPilot(w, s);
    w.projectiles = [];
    w.ships[2].angle = radians(w.arena.bearing(s, w.ships[2])); // facing away, so that its guns are no reason to hold the bomb
    Object.assign(drone, { x: s.x + 100, y: s.y });
    assert.equal(beingSought(pilot), !allied, 'drones');
    w.drones = [];
    const missile = ability(byId('talon_interceptor'), 'secondary', 'projectile');
    spawnProjectile(w, other, { x: s.x + 300, y: s.y + 300, angle: radians(0), ab: missile });
    assert.equal(bombsUs(pilot, ability(s.cfg, 'secondary', 'projectile'), w.ships[2]), !allied, 'shots');
  }
});

test('the nearest enemy is never an ally, for a ship or its computer pilot', () => {
  const { w, s, ally, enemy } = allies('talon_interceptor');
  assert.equal(w.enemyOf(s), enemy);
  assert.equal(w.enemyOf(ally), enemy);
  assert.equal(w.enemyOf(enemy), s);
  const pilot = new AIPilot(w, s);
  for (let i = 0; i < 2 / w.dt; i++) w.step([pilot.update()]);
  assert.ok(s.x < 0, 'it flew at the enemy, away from the ally in front of it');
});
