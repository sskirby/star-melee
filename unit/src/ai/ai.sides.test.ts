// How computer pilots tell friend from enemy (src/ai/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Fight } from '../../../src/sim/fight.ts';
import { AIPilot } from '../../../src/ai/ai.ts';
import { bombsUs } from '../../../src/ai/projectile.ts';
import { beingSought } from '../../../src/ai/threats.ts';
import { hashWorld } from '../../../src/sim/netstate.ts';
import { spawnProjectile } from '../../../src/sim/projectile/projectile.ts';
import { radians } from '../../../src/maths/angles.ts';
import { ability } from '../../support/helpers.ts';
import { byId, game, ships, seated } from '../sim/arena.ts';
import { allies, launched } from '../sim/world/sides.set-up.ts';
import { OURS, THEIRS } from '../../../src/sim/world/sides.ts';
import { shipNumber } from '../../../src/sim/world/seats.ts';

/** A fight between this ship and two others, the first two on one side. */
function threeShips(i: number): Fight {
  const cfgs = [ships[i], ships[(i + 13) % ships.length], ships[(i * 7 + 5) % ships.length]],
    w = new Fight(game, seated(cfgs, { sides: [OURS, OURS, THEIRS] }), { seed: 100 + i });
  w.ships.forEach((s, n) => w.arena.place(s, -200 + n * 200, 700 + n * 60));
  return w;
}

/** The same, each ship's player number the same as its side's, not its own. */
function playersLikeSides(i: number): Fight {
  const w = threeShips(i);
  for (const s of w.ships) s.player = shipNumber(s.side);
  return w;
}

/** All of its ships flown by computer pilots. */
const flown = (w: Fight) => ({ w, pilots: w.ships.map((s) => new AIPilot(w, s)) });

/** One step of the fight, with every ship's battery and crew made full first, so that it goes on. */
function playOn({ w, pilots }: ReturnType<typeof flown>) {
  for (const s of w.ships)
    if (s.alive) {
      s.energy = s.cfg.energy.max;
      s.crew = s.crewMax;
    }
  w.step(pilots.map((p) => p.update()));
  w.events.length = 0;
}

// The same fight twice: once with three players on two sides, and once with each ship's player number the same as its side.
// Any rule or pilot that asked for the player instead would have the two go different ways.
ships.forEach((cfg, i) => {
  test(`in a fight of the ${cfg.name}, who is a friend goes by the side and never by the player`, () => {
    const a = flown(threeShips(i)),
      b = flown(playersLikeSides(i));
    for (let t = 0; t < 15 / a.w.dt; t++) {
      playOn(a);
      playOn(b);
      if (t % 60 === 0) assert.equal(hashWorld(a.w), hashWorld(b.w), `after ${a.w.time.toFixed(1)} s`);
    }
  });
});

/** One of the fighters that the second ship has launched is near us, and no gun of the third points our way. */
function besideFighters({ w, s, other, drone }: ReturnType<typeof launched>) {
  w.projectiles = [];
  w.ships[2].angle = radians(w.arena.bearing(s, w.ships[2])); // facing away, so that its guns are no reason to hold the bomb
  Object.assign(drone, { x: s.x + 100, y: s.y });
  return { w, s, other, pilot: new AIPilot(w, s) };
}
const besideAnAllysFighters = () => besideFighters(launched('nova_ascendant', true)),
  besideAnEnemysFighters = () => besideFighters(launched('nova_ascendant', false));

test("a pilot is wary of an enemy's drones", () => {
  assert.equal(beingSought(besideAnEnemysFighters().pilot), true);
});

test("a pilot is not wary of an ally's drones", () => {
  assert.equal(beingSought(besideAnAllysFighters().pilot), false);
});

/** With a homing shot of the second ship's crossing the path of our bomb, and no drones, does the pilot hold it back? */
function holdsItsBomb({ w, s, other, pilot }: ReturnType<typeof besideFighters>): boolean {
  w.drones = [];
  const missile = ability(byId('talon_interceptor'), 'secondary', 'projectile');
  spawnProjectile(w, other, { x: s.x + 300, y: s.y + 300, angle: radians(0), ab: missile });
  return bombsUs(pilot, ability(s.cfg, 'secondary', 'projectile'), w.ships[2]);
}

test("a pilot holds its bomb for an enemy's homing shot that crosses its path", () => {
  assert.equal(holdsItsBomb(besideAnEnemysFighters()), true);
});

test("a pilot does not hold its bomb for an ally's homing shot that crosses its path", () => {
  assert.equal(holdsItsBomb(besideAnAllysFighters()), false);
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
