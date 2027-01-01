// The claw on a chain (src/sim/claw.ts): out and back, and what it brings home.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { duel, run, still, weightless, withAbility, seated, byId } from './arena.ts';
import { ability } from '../../support/helpers.ts';
import { courseOf, speedOf } from '../../../src/sim/motion.ts';
import { degrees, FULL_TURN, normAngle, radians, toRadians } from '../../../src/maths/angles.ts';
import { burstFlak, spawnProjectile } from '../../../src/sim/projectiles.ts';
import { loadWorld, saveWorld, hashWorld } from '../../../src/sim/netstate.ts';
import { clawsCatch } from '../../../src/sim/claw.ts';
import { orbitVelocity, spawnPowerUp } from '../../../src/sim/power-ups.ts';
import { isPowered } from '../../../src/sim/abilities.ts';
import { World, type Ship } from '../../../src/sim/sim.ts';
import { thrown } from './claw.set-up.ts';
/** Steps until `done`, for at most `seconds`; returns whether it was. */
function until(w: World, done: () => boolean, seconds = 8): boolean {
  for (let i = 0; i < seconds / w.dt && !done(); i++) w.step([{}]);
  return done();
}
const rockAhead = (w: World, s: Ship, x: number, y = 0, r = 14) =>
  w.spawnAsteroid({ x: s.x + x, y: s.y + y, r, vx: 0, vy: 0 });

/** Puts a ship in the way of the claw as soon as that has caught something, until it has hold of the ship too. */
function hook({ w, s, t, claw }: ReturnType<typeof thrown>): void {
  assert.ok(until(w, () => claw.returning));
  Object.assign(t, { x: claw.x + 20, y: claw.y });
  assert.ok(until(w, () => s.tether?.target === t, 0.1));
}

/** A seeker torpedo of `owner`'s, hanging still. */
function missileAt(w: World, owner: Ship, x: number, y: number) {
  const ab = ability(byId('talon_interceptor'), 'secondary', 'projectile');
  return spawnProjectile(w, owner, {
    x,
    y,
    angle: radians(0),
    speed: 0,
    ab: { ...ab, homing: undefined, lifetime: 60 },
    ability: ab,
  });
}

/** The drones that a ship lets go when it has, for the moment, another's secondary. */
function launched(w: World, t: Ship, id: string) {
  const { cfg } = t;
  t.cfg = { ...cfg, secondary: byId(id).secondary };
  Object.assign(t, { energy: 99, crew: 30 });
  t.cd.secondary = 0;
  assert.ok(w.useAbility(t, 'secondary'));
  t.cfg = cfg;
  return w.drones;
}

test('a claw that meets nothing goes out, comes home and can be thrown again only then', () => {
  const { w, s, claw } = thrown();
  let far = 0;
  assert.ok(
    until(w, () => {
      far = Math.max(far, w.arena.distance(s, claw));
      return claw.returning;
    }),
  );
  s.energy = 99;
  assert.equal(w.useAbility(s, 'secondary'), false, 'one claw, and it is out');
  assert.ok(until(w, () => !claw.alive));
  const { speed, lifetime } = ability(s.cfg, 'secondary', 'projectile');
  assert.ok(Math.abs(far - s.r - speed * lifetime) < 20, `${far}`);
  assert.ok(w.useAbility(s, 'secondary'));
});

test('a claw finds its ship again however fast that flies away', () => {
  const { w, s, claw } = thrown();
  s.vx = -900;
  assert.ok(until(w, () => claw.returning));
  const away = w.arena.distance(s, claw),
    began = w.time;
  assert.ok(until(w, () => !claw.alive));
  const { returnSpeed } = ability(s.cfg, 'secondary', 'projectile').tether!;
  assert.ok(
    w.time - began < away / returnSpeed! + 0.1,
    `${away} in ${w.time - began} s: it closes in as fast as on a ship at rest`,
  );
  assert.ok(s.alive);
});

/** A claw that has just taken hold of a big rock ahead, with another rock beside its way. */
function caught() {
  const one = thrown(),
    { w, s } = one;
  const rocks = [rockAhead(w, s, 300, 12, 30)],
    beside = rockAhead(w, s, 220, 60);
  assert.ok(until(w, () => !!rocks[0].held));
  return { ...one, rocks, beside };
}
/** The claw home with that and a second rock it met on the way, as it starts to whirl them. */
function whirling() {
  const one = caught(),
    { w, s, claw, rocks } = one;
  rocks.push(rockAhead(w, s, 150));
  assert.ok(until(w, () => !!claw.whirl));
  return one;
}
/** Steps through the spins, doing `each` at every step: how far round the claw went. */
function spins({ w, s, claw }: ReturnType<typeof whirling>, each = () => {}): number {
  let round = 0,
    at = w.arena.bearing(s, claw);
  assert.ok(
    until(w, () => {
      const now = w.arena.bearing(s, claw);
      round += normAngle(now - at);
      at = now;
      each();
      return !claw.whirl;
    }),
  );
  return round;
}
const tetherOf = (s: Ship) => ability(s.cfg, 'secondary', 'projectile').tether!;
/** The same with the spins done, and then the claw all the way in, with little energy left to begin with. */
function crushed() {
  const one = whirling(),
    { w, s, claw } = one;
  spins(one);
  s.energy = 5;
  assert.ok(until(w, () => !claw.alive));
  return one;
}

test('a claw turns back as soon as it has a rock', () => {
  const { w, s, claw } = caught();
  assert.ok(claw.returning);
  const from = w.arena.distance(s, claw);
  rockAhead(w, s, 150);
  w.step([{}]);
  assert.ok(w.arena.distance(s, claw) < from);
});

test('a claw takes along what it meets on the way home, and not what is beside its way', () => {
  const { claw, rocks, beside } = whirling();
  assert.deepEqual(
    rocks.map((a) => a.held?.by),
    [claw.id, claw.id],
  );
  assert.equal(beside.held, undefined);
});

test('a claw whirls its rocks three times round the ship', () => {
  const one = whirling(),
    { turns } = tetherOf(one.s).spin!;
  assert.equal(turns, 3);
  const round = spins(one);
  assert.ok(Math.abs(round - turns * FULL_TURN) < 0.2, `${round}`);
});

test("whirling rocks stay clear of the hull and go round at the claw's own pace", () => {
  const one = whirling(),
    { w, s, claw, rocks } = one,
    pace = toRadians(tetherOf(s).spin!.degPerSecond),
    began = w.time;
  spins(one, () => {
    if (claw.whirl && w.time > began + 0.5)
      for (const a of rocks)
        assert.ok(!w.arena.touching(a, s) && Math.abs(speedOf(a) / w.arena.distance(a, s) - pace) < 1e-6);
  });
});

test('whirled rocks last until the spins are done', () => {
  const one = whirling();
  spins(one);
  assert.ok(one.rocks.every((a) => a.alive));
});

test('a claw crushes its rocks at the hull for energy', () => {
  const { s } = crushed(),
    { crushEnergy } = tetherOf(s);
  assert.ok(s.energy >= 5 + 2 * crushEnergy! && s.energy < 6.5 + 2 * crushEnergy!, `${s.energy}`);
});

test('the rocks that a claw crushes leave no pieces', () => {
  const { w, rocks, beside } = crushed();
  assert.deepEqual(
    [...rocks, beside].map((a) => a.alive),
    [false, false, true],
  );
  assert.deepEqual(w.asteroids, [beside]);
});

test('crushing rocks costs a ship no crew and does not move it', () => {
  const { s } = crushed();
  assert.equal(s.crew, s.cfg.crew);
  assert.deepEqual([s.vx, s.vy], [0, 0]);
});

test('a claw catches things on the way back too', () => {
  const { w, s, t, claw } = thrown();
  assert.ok(until(w, () => claw.returning));
  const rock = rockAhead(w, s, 250);
  assert.ok(until(w, () => !!rock.held));
  Object.assign(t, { x: s.x + 150, y: s.y });
  assert.ok(until(w, () => s.tether?.target === t));
  assert.ok(until(w, () => !claw.alive, 8));
  assert.deepEqual([rock.alive, s.tether], [false, null]);
});

const LEGS = {
  out: 'on its way out',
  home: 'on its way home',
  round: 'on its way round the ship',
  in: 'on its way in to the hull',
};
const legs = Object.keys(LEGS) as (keyof typeof LEGS)[];

/** A claw on this leg of its way, with enemy shots and drones, its own ship's mine and a drone latched onto that ship all where it is, and what then touches. */
function touches(leg: keyof typeof LEGS) {
  const { w, s, t, claw } = thrown('talon_interceptor');
  if (leg === 'round' || leg === 'in') {
    rockAhead(w, s, 150);
    assert.ok(until(w, () => !!claw.whirl));
  }
  if (leg === 'home') claw.returning = true;
  if (leg === 'in') {
    assert.ok(until(w, () => !claw.whirl));
    assert.ok(claw.alive && claw.spun);
  }
  const shot = (owner: Ship, id: string, slot: 'primary' | 'secondary') => {
    const ab = ability(byId(id), slot, 'projectile');
    return spawnProjectile(w, owner, { x: claw.x, y: claw.y, angle: radians(0), speed: 0, ab, ability: ab });
  };
  const missile = shot(t, 'talon_interceptor', 'secondary'),
    mine = shot(t, 'mine_layer', 'secondary'),
    bolt = shot(t, 'talon_interceptor', 'primary');
  const shell = shot(t, 'basilica_dreadnought', 'primary'),
    bomb = shot(t, 'nova_ascendant', 'secondary'),
    knife = shot(t, 'polite_disagreement', 'primary');
  const ours = shot(s, 'mine_layer', 'secondary');
  const [drone, latched] = launched(w, t, 'bastion_carrier');
  for (const d of [drone, latched]) Object.assign(d, { x: claw.x, y: claw.y });
  Object.assign(latched, { attached: s, offX: 0, offY: 0 });
  const before = [s.energy, s.crew, t.crew];
  let sparks = 0;
  w.onEvent = (e) => {
    if (e.type === 'impact' && e.by?.look === 'claw') sparks++;
  };
  w.collide();
  return {
    w,
    s,
    t,
    claw,
    shot,
    sparks,
    theirs: [missile, mine, bolt, shell, bomb, knife, drone],
    spared: [ours, latched],
    before,
  };
}

for (const leg of legs) {
  test(`a claw destroys every enemy shot and drone it touches ${LEGS[leg]}`, () => {
    const { sparks, theirs } = touches(leg);
    assert.equal(sparks, 6, 'each shot is seen and heard to go');
    assert.deepEqual(
      theirs.map((e) => e.alive),
      Array(7).fill(false),
    );
  });
}

test("a claw spares its own ship's mine, and a drone latched onto that ship", () => {
  for (const leg of legs)
    assert.deepEqual(
      touches(leg).spared.map((e) => e.alive),
      [true, true],
      leg,
    );
});

test('a claw flies on empty, its way not held up by what it destroys', () => {
  for (const leg of legs) {
    const { claw } = touches(leg);
    assert.deepEqual([claw.alive, claw.returning, !!claw.whirl], [true, leg !== 'out', leg === 'round'], leg);
  }
});

test('destroying what it touches gives a claw no energy, hurts nobody and sets no bomb off', () => {
  for (const leg of legs) {
    const { s, t, before } = touches(leg);
    assert.deepEqual([s.energy, s.crew, t.crew], before, leg);
  }
});

test('two claws pass each other', () => {
  for (const leg of legs) {
    const { w, t, claw, shot } = touches(leg);
    const theirClaw = shot(t, 'scrap_krusha', 'secondary');
    w.collide();
    assert.deepEqual([claw.alive, theirClaw.alive], [true, true], leg);
  }
});

test('a claw leaves alone what belongs to its own side', () => {
  const w = new World(
      weightless,
      seated(['scrap_krusha', 'bastion_carrier', 'talon_interceptor'].map(byId), { sides: [0, 1, 0] }),
      { seed: 2 },
    ),
    [s, t, partner] = w.ships;
  Object.assign(s, { x: 0, y: 900, vx: 0, vy: 0 });
  Object.assign(t, { x: -900, y: -900 });
  Object.assign(partner, { x: 900, y: -900 });
  assert.ok(w.useAbility(s, 'secondary'));
  const [claw] = w.projectiles;
  const owned = [s, partner, t].map((o) => {
    const from = w.drones.length,
      drone = launched(w, o, 'bastion_carrier')[from];
    return [Object.assign(drone, { x: claw.x, y: claw.y }), missileAt(w, o, claw.x, claw.y)];
  });
  // (Only the claw: the shots would meet each other.)
  clawsCatch(w, w.ships);
  assert.deepEqual(
    owned.map((pair) => pair.map((e) => e.alive)),
    [
      [true, true],
      [true, true],
      [false, false],
    ],
  );
});

test('a missile in the way does not save a rock or a ship behind it from the claw', () => {
  for (const behind of ['rock', 'ship'] as const) {
    const { w, s, t, claw } = thrown('zealot_lantern');
    const missile = missileAt(w, t, s.x + 200, s.y),
      rock = behind === 'rock' ? rockAhead(w, s, 350) : null;
    if (!rock) Object.assign(t, { x: s.x + 350, y: s.y });
    assert.ok(until(w, () => !missile.alive, 1));
    assert.equal(claw.returning, false);
    assert.ok(
      until(w, () => (rock ? rock.held?.by === claw.id : claw.grip === t), 1),
      behind,
    );
  }
});

test("a claw brings home a power-up, which is then the ship's", () => {
  const { w, s, claw } = thrown();
  const crew = weightless.powerUps.kinds.find((k) => k.crewShare)!;
  const p = spawnPowerUp(w, crew)!;
  Object.assign(p, { presence: 1, x: s.x + 300, y: s.y, vx: 0, vy: 0 });
  s.crew = 10;
  let hits = 0,
    whirled = false;
  w.onEvent = (e) => {
    if (e.type === 'impact') hits++;
  };
  assert.ok(until(w, () => !!p.held));
  assert.ok(
    until(w, () => {
      whirled ||= !!claw.whirl;
      return !claw.alive;
    }),
  );
  assert.deepEqual([hits, whirled], [0, false], 'nothing struck, and nothing to whirl');
  assert.equal(p.alive, false);
  assert.ok(s.crew > 10);
});

test("a power-up on the chain is nobody else's, does not run out, and is given once", () => {
  const d = thrown('zealot_lantern'),
    { w, s, claw } = d;
  const p = spawnPowerUp(w, weightless.powerUps.kinds.find((k) => k.crewShare)!)!;
  Object.assign(p, { presence: 1, x: s.x + 200, y: s.y, vx: 0, vy: 0, t: 0.6 });
  s.crew = 20;
  const taken: number[] = [];
  w.onEvent = (e) => {
    if (e.type === 'powerUp' && e.phase === 'taken') taken.push(e.id);
  };
  hook(d);
  assert.equal(p.held?.by, claw.id);
  assert.ok(until(w, () => !claw.alive, 10));
  run(w, 0.5);
  assert.deepEqual(taken, [s.id]);
});

test('a power-up on a claw that is lost circles on, and does not fly off as fast as the claw', () => {
  const { w, s, claw } = thrown('red_marlin', still);
  const p = spawnPowerUp(w, weightless.powerUps.kinds.find((k) => k.crewShare)!)!;
  Object.assign(p, { presence: 1, x: s.x + 200, y: s.y, vx: 0, vy: 0 });
  assert.ok(until(w, () => !!p.held));
  w.damageShip(s, 999);
  w.step([{}]);
  w.step([{}]);
  assert.deepEqual([claw.alive, p.alive, p.held], [false, true, undefined]);
  const orbit = orbitVelocity(w, p);
  assert.ok(speedOf(orbit) > 0 && Math.hypot(p.vx - orbit.vx, p.vy - orbit.vy) < 5, `${p.vx}, ${p.vy}`);
});

/** A claw about to give its ship, with this much crew, the power-up it has brought home, as a mine goes off beside the ship: after the step. */
function mineAsItArrives(crew: number, mineFirst: boolean, kind: 'crewShare' | 'shieldSeconds') {
  const { w, s, t, claw } = thrown('mine_layer');
  const what = weightless.powerUps.kinds.find((k) => k[kind])!,
    p = spawnPowerUp(w, what)!;
  Object.assign(p, { presence: 1, x: s.x + 300, y: s.y, vx: 0, vy: 0 });
  assert.ok(until(w, () => !!p.held));
  s.crew = crew;
  const { radius } = ability(s.cfg, 'secondary', 'projectile').tether!.spin!;
  assert.ok(until(w, () => w.arena.distance(s, claw) <= radius)); // the next step gives it
  assert.ok(p.alive);
  const ab = ability(byId('mine_layer'), 'secondary', 'projectile');
  const mine = spawnProjectile(w, t, {
    x: s.x,
    y: s.y - 60,
    angle: radians(0),
    speed: 0,
    ab: { ...ab, drift: undefined },
    ability: ab,
  });
  mine.age = 5;
  if (mineFirst) w.projectiles.reverse();
  w.step([{}]);
  return { s, p, mine, what };
}
for (const [crew, left] of [
  [4, 0],
  [20, 14],
]) {
  for (const mineFirst of [true, false]) {
    for (const kind of ['crewShare', 'shieldSeconds'] as const) {
      const gift = kind === 'crewShare' ? 'crew' : 'a shield';
      test(`a mine hits before a claw hands over ${gift}: ${crew} crew, mine launched ${mineFirst ? 'first' : 'second'}`, () => {
        const { s, p, mine, what } = mineAsItArrives(crew, mineFirst, kind);
        const has = left && kind === 'crewShare' ? left + Math.round(s.cfg.crew * what.crewShare!) : left;
        // A lost ship gets nothing: the power-up stays.
        assert.deepEqual([mine.alive, s.alive, p.alive, s.crew], [false, left > 0, left === 0, has]);
      });
    }
  }
}

test('a claw with a rock and a power-up gives its ship the power-up at once, and then whirls the rock', () => {
  const { w, s, claw } = thrown(),
    rock = rockAhead(w, s, 300);
  assert.ok(until(w, () => !!rock.held));
  const p = spawnPowerUp(w, weightless.powerUps.kinds.find((k) => k.crewShare)!)!;
  Object.assign(p, { presence: 1, x: s.x + 180, y: s.y, vx: 0, vy: 0 });
  assert.ok(until(w, () => !!p.held));
  assert.ok(until(w, () => !!claw.whirl));
  assert.deepEqual([p.alive, rock.held?.by], [false, claw.id]);
});

/** A claw that has had an enemy on its hook for a moment, and had a rock in it already. */
function hooked() {
  const d = thrown('zealot_lantern'),
    rock = rockAhead(d.w, d.s, 250);
  hook(d);
  run(d.w, 0.3);
  return { ...d, rock };
}
/** The claw then all the way home. */
function home() {
  const d = hooked();
  assert.ok(until(d.w, () => !d.claw.alive));
  return d;
}

test('a claw holds a ship by the hull, on the near side', () => {
  const { w, t, claw } = hooked();
  assert.equal(claw.grip, t);
  assert.ok(Math.abs(w.arena.distance(claw, t) - t.r) < 1 && claw.x < t.x);
});

test('a claw that catches a ship keeps what it already carries', () => {
  const { claw, rock } = hooked();
  assert.deepEqual([rock.alive, rock.held?.by], [true, claw.id]);
});

test('a claw lets go of a ship when its time is up, and then goes home', () => {
  const { w, s, claw } = hooked();
  assert.ok(until(w, () => !s.tether, 5));
  assert.ok(claw.alive);
  assert.ok(until(w, () => !claw.alive));
});

test('a claw does not catch the same ship again on its way home', () => assert.equal(home().s.tether, null));

test('what a claw carried while it held a ship is crushed when it gets home', () =>
  assert.equal(home().rock.alive, false));

test('a claw that is lost lets go of what it carries', () => {
  const { w, s, claw } = thrown();
  const rock = rockAhead(w, s, 150);
  assert.ok(until(w, () => !!rock.held));
  w.damageShip(s, 999);
  w.step([{}]);
  w.step([{}]);
  assert.deepEqual([claw.alive, rock.alive, rock.held], [false, true, undefined]);
  assert.ok(rock.vx > 100, 'it flies on');
});

test('a claw that a light wall destroys lets go of its rock', () => {
  const { w, s, t, claw } = thrown();
  const rock = rockAhead(w, s, 150);
  assert.ok(until(w, () => !!rock.held));
  w.walls.push({
    id: w.nextId++,
    kind: 'wall',
    owner: t,
    x: claw.x,
    y: claw.y,
    dx: 1,
    dy: 0,
    t: 9,
    duration: 9,
    damage: 5,
    color: '#fff',
    alive: true,
  });
  run(w, 0.05);
  assert.deepEqual([claw.alive, rock.held], [false, undefined]);
});

test('a claw turns back at the central body', () => {
  const { w, s } = duel('scrap_krusha', 'red_marlin', { rules: weightless });
  Object.assign(s, { x: -(w.centralBody.r + 200), y: 0 });
  w.step([{ secondary: true }]);
  const [claw] = w.projectiles;
  assert.ok(until(w, () => claw.returning, 0.5));
  assert.ok(until(w, () => !claw.alive));
});

test("an effector cannot turn a claw round: it is on its ship's chain", () => {
  const { w, s, t, claw } = thrown('polite_disagreement');
  Object.assign(t, { x: s.x + 200, y: s.y + 100, energy: 99 });
  assert.ok(w.useAbility(t, 'secondary'));
  run(w, 0.1);
  assert.equal(claw.owner, s);
});

test('nothing touches a claw that holds a ship, and it destroys nothing', () => {
  const d = thrown('zealot_lantern'),
    { w, s, t, claw } = d;
  hook(d);
  const missile = missileAt(w, t, claw.x, claw.y);
  w.collide();
  assert.ok(missile.alive);
  // Flak all over it, from both sides.
  for (const owner of [s, t])
    burstFlak(w, {
      ...missile,
      id: 0,
      owner,
      x: claw.x,
      y: claw.y,
      mult: 1,
      flak: { radius: 300, damage: 0, duration: 0.2 },
    });
  run(w, 0.1);
  assert.deepEqual([claw.alive, claw.grip], [true, t]);
});

/** A rock that was whirling round a ship, just let go with the key, with where it was heading and the ship's energy before that. */
function flung() {
  const one = thrown('zealot_lantern'),
    { w, s, claw } = one;
  const rock = rockAhead(w, s, 150);
  assert.ok(until(w, () => !!claw.whirl));
  run(w, 0.7);
  assert.ok(rock.held);
  const energy = s.energy,
    id = rock.id,
    was = courseOf(rock);
  w.step([{ secondary: true }]);
  return { ...one, rock, energy, id, was };
}

test('pressing the key again during the spins lets the rocks go', () => assert.equal(flung().rock.held, undefined));

test('rocks let go by a claw fly off along the circle, as fast as anything may go', () => {
  const { w, rock, was } = flung(),
    top = w.game.physics.absoluteMaxSpeed;
  assert.ok(
    Math.abs(normAngle(courseOf(rock) - was)) < toRadians(degrees(15)) && Math.abs(speedOf(rock) - top) < 20,
    `${speedOf(rock)}`,
  );
});

test("letting a claw's rocks go is free", () => {
  const { s, energy } = flung();
  assert.ok(s.energy >= energy, `${s.energy} of ${energy}`);
});

test('rocks let go by a claw fly far off, whole', () => {
  const { w, s, rock, id } = flung();
  run(w, 0.5);
  assert.ok(w.arena.distance(s, rock) > 250 && rock.id === id && rock.alive);
});

test('a claw that has let its rocks go comes home', () => {
  const { w, claw } = flung();
  assert.ok(until(w, () => !claw.alive));
});

test('the claw goes round the ship as fast as it was reeled in', () => {
  const { w, s, claw } = thrown();
  rockAhead(w, s, 250);
  assert.ok(until(w, () => claw.returning));
  w.step([{}]);
  const reeled = speedOf(claw);
  assert.ok(until(w, () => !!claw.whirl));
  run(w, 0.5);
  assert.ok(Math.abs(speedOf(claw) - reeled) < reeled * 0.02, `${speedOf(claw)} after ${reeled}`);
});

test('a key that is still down from the throw does not let the rocks fly', () => {
  const { w, s, claw } = thrown();
  const rock = rockAhead(w, s, 150);
  assert.ok(
    (() => {
      for (let i = 0; i < 8 / w.dt && !claw.whirl; i++) w.step([{ secondary: true }]);
      return claw.whirl;
    })(),
  );
  run(w, 0.5, [{ secondary: true }]);
  assert.equal(rock.held?.by, claw.id);
});

/** A claw whirling one rock, and a way for either ship to put a deadly shot on the rock. */
function oneWhirling() {
  const one = thrown(),
    { w, s, claw } = one;
  const rock = rockAhead(w, s, 150);
  assert.ok(until(w, () => !!claw.whirl));
  run(w, 0.5);
  const shoot = (owner: Ship) => {
    owner.energy = 99;
    owner.cd.primary = 0;
    const from = w.projectiles.length;
    assert.ok(w.useAbility(owner, 'primary'));
    const [p, ...rest] = w.projectiles.slice(from);
    for (const q of rest) q.alive = false;
    Object.assign(p, { x: rock.x, y: rock.y, vx: 0, vy: 0, damage: 99 });
    w.collide();
  };
  return { ...one, rock, shoot };
}

test("a claw's own ship cannot shoot the rock it whirls", () => {
  const { s, rock, shoot } = oneWhirling();
  shoot(s);
  assert.equal(rock.alive, true);
});

test('the enemy can shoot a whirling rock', () => {
  const { t, rock, shoot } = oneWhirling();
  shoot(t);
  assert.equal(rock.alive, false);
});

test('a claw with nothing left to whirl goes home', () => {
  const { w, t, claw, shoot } = oneWhirling();
  shoot(t);
  w.step([{}]);
  assert.equal(claw.whirl, null);
  assert.ok(until(w, () => !claw.alive, 1));
});

test('a claw that catches a ship from behind slides round its hull, without a jump', () => {
  const { w, s, t, claw } = thrown('basilica_dreadnought');
  assert.ok(until(w, () => claw.returning));
  Object.assign(t, { x: s.x + 250, y: s.y });
  let last = { x: claw.x, y: claw.y },
    most = 0;
  for (let i = 0; i < 2 / w.dt; i++) {
    w.step([{}]);
    most = Math.max(most, w.arena.distance(last, claw));
    last = { x: claw.x, y: claw.y };
  }
  assert.equal(claw.grip, t);
  assert.ok(most < 20, `${most}`);
});

test('of two claws that touch a rock at once, the nearer has it, whoever threw first', () => {
  for (const first of [0, 1]) {
    const { w, s, t } = duel('scrap_krusha', 'scrap_krusha', { rules: weightless });
    for (const o of first ? [t, s] : [s, t]) assert.ok(w.useAbility(o, 'secondary'));
    const of = (o: Ship) => w.projectiles.find((p) => p.owner === o)!;
    const rock = rockAhead(w, s, 120);
    Object.assign(of(s), { x: rock.x - 15, y: rock.y });
    Object.assign(of(t), { x: rock.x + 12, y: rock.y });
    w.collide();
    assert.equal(rock.held?.by, of(t).id);
  }
});

test('a claw passes a holo-field by its chance, and leaves alone what is still arriving', () => {
  const { w, s, t, claw } = thrown('basilica_dreadnought');
  const early = rockAhead(w, s, 60);
  early.presence = 0.5;
  Object.assign(early, { x: claw.x, y: claw.y });
  t.buff = { ab: { ...ability(byId('wraithsong_corsair'), 'secondary', 'buff'), evadeChance: 1 }, t: 9 };
  Object.assign(t, { x: claw.x, y: claw.y });
  w.collide();
  assert.deepEqual([early.held, s.tether, claw.returning], [undefined, null, false]);
});

test('without a returnSpeed a claw comes back as fast as it went out', () => {
  const tether = { duration: 1 };
  const d = duel('scrap_krusha', 'red_marlin', {
    rules: weightless,
    aCfg: withAbility('scrap_krusha', 'secondary', { tether }),
  });
  d.t.y = -900;
  d.w.step([{ secondary: true }]);
  const [claw] = d.w.projectiles;
  assert.ok(until(d.w, () => claw.returning));
  d.w.step([{}]);
  assert.ok(Math.abs(speedOf(claw) - claw.speed) < 1e-6);
});

test('a saved world keeps the claw, its ship and its cargo', () => {
  const d = thrown('zealot_lantern'),
    { w, s } = d;
  const rock = rockAhead(w, s, 250);
  const p = spawnPowerUp(w, weightless.powerUps.kinds.find((k) => k.crewShare)!)!;
  assert.ok(until(w, () => !!rock.held));
  Object.assign(p, { presence: 1, x: d.claw.x, y: d.claw.y });
  w.collide();
  hook(d);
  assert.ok(rock.held && p.held);
  const { w: copy } = thrown('zealot_lantern');
  loadWorld(copy, JSON.parse(JSON.stringify(saveWorld(w))));
  assert.equal(copy.projectiles[0].grip, copy.ships[1]);
  assert.deepEqual(copy.powerUps[0].held, p.held);
  run(w, 5);
  run(copy, 5);
  assert.equal(hashWorld(copy), hashWorld(w));
});

test('light walls leave alone the claw that holds a ship', () => {
  const d = thrown('zealot_lantern'),
    { w, s, t, claw } = d;
  hook(d);
  w.walls.push({
    id: w.nextId++,
    kind: 'wall',
    owner: { ...t, side: 8 } as Ship,
    x: claw.x,
    y: claw.y,
    dx: 1,
    dy: 0,
    t: 9,
    duration: 9,
    damage: 5,
    color: '#fff',
    alive: true,
  });
  s.alive = t.alive = false; // no ship to run into it instead
  w.collide();
  assert.deepEqual([claw.alive, w.walls[0].alive], [true, true]);
});

/** A claw that has whirled three rocks of one size for a second, and how close the closest two of them are. */
function threeWhirling() {
  const one = thrown(),
    { w, s, claw } = one;
  assert.ok(until(w, () => claw.returning));
  const rocks = [rockAhead(w, s, 250, 18), rockAhead(w, s, 250, -18), rockAhead(w, s, 200, 5)];
  assert.ok(until(w, () => !!claw.whirl));
  run(w, 1);
  const apart = () =>
    Math.min(
      ...[
        [0, 1],
        [0, 2],
        [1, 2],
      ].map(([i, j]) => w.arena.distance(rocks[i], rocks[j])),
    );
  return { ...one, rocks, apart };
}

test('rocks of one size hang side by side', () => {
  const { rocks, apart } = threeWhirling();
  assert.ok(rocks.every((a) => a.held) && Math.abs(apart() - 28) < 1, `${apart()}`);
});

test('rocks of one size fly apart when let go', () => {
  const { w, rocks, apart } = threeWhirling();
  w.step([{ secondary: true }]);
  run(w, 0.25); // before one meets the central body
  assert.ok(rocks.every((a) => a.alive && !a.held) && apart() > 30, `${apart()}`);
});

test('rocks of one size are crushed at the hull', () => {
  const { w, s, claw } = threeWhirling(),
    gaps: number[] = [];
  w.onEvent = (e) => {
    if (e.type === 'explosion') gaps.push(w.arena.distance(s, e) - s.r);
  };
  assert.ok(until(w, () => !claw.alive));
  assert.ok(gaps.length === 3 && Math.max(...gaps) < 40, `${gaps}`);
});

test("rocks of different sizes on one claw don't bump into each other when let go", () => {
  for (let after = 0; after < 0.6; after += 0.05) {
    const { w, s, claw } = thrown();
    const rocks = [rockAhead(w, s, 300, 0, 12)];
    assert.ok(until(w, () => claw.returning));
    rocks.push(rockAhead(w, s, 200, 10, 30));
    assert.ok(until(w, () => !!claw.whirl));
    run(w, 0.5 + after);
    assert.ok(rocks.every((a) => a.held));
    const bumps: string[] = [];
    w.onEvent = (e) => {
      if (e.type === 'bump') bumps.push(JSON.stringify(e));
    };
    w.step([{ secondary: true }]);
    run(w, 0.15);
    assert.deepEqual(bumps, [], `${after}`);
  }
});

test("a rock let go across the arena's edge from the ship flies as fast as any other", () => {
  const { w, s, claw } = thrown();
  const rock = rockAhead(w, s, 150);
  assert.ok(until(w, () => !!claw.whirl));
  let across = 0;
  for (let i = 0; i < 1.5 / w.dt; i++) {
    s.x = w.arena.wrapX(w.game.arena.width / 2 - 1); // hard by the edge
    w.step([{}]);
    if (Math.abs(rock.x - s.x) < 1000) continue;
    across++;
    assert.ok(
      Math.abs(
        speedOf(rock) / w.arena.distance(rock, s) -
          toRadians(ability(s.cfg, 'secondary', 'projectile').tether!.spin!.degPerSecond),
      ) < 0.5,
      `${speedOf(rock)}`,
    );
  }
  assert.ok(across > 10);
});

test('a claw that touches two ships at once takes the nearer', () => {
  for (const near of [1, 2]) {
    const w = new World(weightless, ['scrap_krusha', 'red_marlin', 'red_marlin'].map(byId), { seed: 2 }),
      [s] = w.ships;
    Object.assign(s, { x: 0, y: 900, vx: 0, vy: 0 });
    assert.ok(w.useAbility(s, 'secondary'));
    const [claw] = w.projectiles;
    Object.assign(claw, { x: 400, y: 900 });
    w.ships.slice(1).forEach((t, i) => Object.assign(t, { x: 400, y: i + 1 === near ? 910 : 885 }));
    w.collide();
    assert.equal(claw.grip, w.ships[near]);
  }
});

test('the key stays lit without energy while there is a rock to let fly', () => {
  const { w, s, claw } = thrown();
  rockAhead(w, s, 150);
  s.energy = 0;
  assert.equal(isPowered(w, s, 'secondary'), false);
  assert.ok(until(w, () => !!claw.whirl));
  s.energy = 0;
  assert.equal(isPowered(w, s, 'secondary'), true);
});

test('what the jaws shut on keeps its place in them', () => {
  const { w, s, claw } = thrown();
  const rock = rockAhead(w, s, 300, 9);
  assert.ok(until(w, () => !!rock.held));
  const inJaws = () => {
    const at = w.arena.bearing(claw, rock);
    return [normAngle(at - claw.angle), w.arena.distance(claw, rock)];
  };
  const before = inJaws();
  s.vy = 250; // the chain swings round
  let last = claw.angle,
    most = 0;
  assert.ok(
    until(w, () => {
      inJaws().forEach((x, i) => assert.ok(Math.abs(x - before[i]) < 1e-6, `${i}: ${x}, not ${before[i]}`));
      most = Math.max(most, Math.abs(normAngle(claw.angle - last)));
      last = claw.angle;
      return !!claw.whirl && claw.whirl.turned > 6;
    }),
  );
  assert.ok(most < 0.2, `no jump of the claw itself: ${most}`);
});

test('a claw comes into line with its chain by and by when that is suddenly elsewhere, but keeps up with it in the whirl', () => {
  const { w, s, claw } = thrown();
  rockAhead(w, s, 400);
  assert.ok(until(w, () => claw.returning));
  s.y += 300;
  const off = () => Math.abs(normAngle(w.arena.bearing(s, claw) - claw.angle)),
    was = claw.angle;
  w.step([{}]);
  assert.ok(off() > 0.3 && Math.abs(normAngle(claw.angle - was)) < 0.12, `${off()}`);
  assert.ok(until(w, () => !!claw.whirl));
  run(w, 0.3);
  while (claw.whirl) {
    w.step([{}]);
    assert.ok(off() < 1e-6, `${off()}`);
  }
});

test('the claw goes round evenly however fast its ship flies', () => {
  for (const vx of [0, 260, 600]) {
    const { w, s, claw } = thrown();
    rockAhead(w, s, 250);
    assert.ok(until(w, () => !!claw.whirl));
    w.step([{}]);
    let at = w.arena.bearing(s, claw),
      round = 0;
    while (claw.whirl) {
      s.vx = vx;
      w.step([{}]);
      const now = w.arena.bearing(s, claw),
        step = normAngle(now - at);
      if (claw.whirl)
        assert.ok(
          Math.abs(step - toRadians(ability(s.cfg, 'secondary', 'projectile').tether!.spin!.degPerSecond) * w.dt) <
            1e-6,
          `${step} at ${vx}`,
        );
      round += step;
      at = now;
    }
    assert.ok(Math.abs(round - 3 * FULL_TURN) < 0.2, `${round}`);
  }
});

test('a claw flies as fast and as far from a ship that flies after it as from one at rest', () => {
  const reach = (vx: number) => {
    const { w, s, claw } = thrown();
    s.vx = claw.vx = vx;
    claw.vx += claw.speed;
    let far = 0;
    assert.ok(
      until(w, () => {
        s.vx = vx;
        far = Math.max(far, w.arena.distance(s, claw));
        return claw.returning;
      }),
    );
    return far;
  };
  assert.ok(Math.abs(reach(260) - reach(0)) < 5, `${reach(260)}, not ${reach(0)}`);
});

test('what comes after the first rock hangs beside it', () => {
  const { w, s, claw } = thrown(),
    first = rockAhead(w, s, 300, 5, 20);
  assert.ok(until(w, () => claw.returning));
  const later = rockAhead(w, s, 150, 2, 20);
  assert.ok(until(w, () => !!claw.whirl));
  run(w, 1);
  assert.ok(later.held && w.arena.distance(first, later) > 39, `${w.arena.distance(first, later)}`);
});
