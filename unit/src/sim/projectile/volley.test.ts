// Each ship's guns: where their shots leave from and which way, volleys and fans, recoil, reach, and what is paid.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ability, near } from '../../../support/helpers.ts';
import {
  ships,
  weightless,
  byId,
  duel,
  run,
  hold,
  withAbility,
  put,
  crewLost,
  eventsOf,
  useAgain,
  stillAsteroid,
} from '../arena.ts';
import { newestShot, shotsOf } from './projectile.set-up.ts';
import type { Fight } from '../../../../src/sim/fight.ts';
import type { Projectile, Ship } from '../../../../src/sim/world/entities.ts';
import { courseOf } from '../../../../src/sim/space/motion.ts';
import { goesAllRound } from '../../../../src/config/abilities/projectile.ts';
import { radians, toDegrees, toRadians } from '../../../../src/maths/angles.ts';

/** Presses the primary this many times, without waiting for its cooldown. */
const pressAgain = (w: Fight, s: Ship, times: number) => {
  for (let i = 0; i < times; i++) {
    s.cd.primary = 0;
    w.useAbility(s, 'primary');
  }
};

test('broadsides fire out of both flanks', () => {
  const { w, s } = duel('basilica_dreadnought', 'iron_swarm');
  w.step([{ primary: true }]);
  const shots = shotsOf(w, s);
  assert.equal(shots.length, 6);
  assert.equal(shots.filter((p) => p.vy - s.vy > 100).length, 3);
  assert.equal(shots.filter((p) => p.vy - s.vy < -100).length, 3);
});

test('the draining ray drains energy as well as crew', () => {
  const { w, s, t } = duel('tomb_scythe', 'zealot_lantern');
  w.step([{ primary: true }]);
  assert.ok(crewLost(t) > 0);
  assert.ok(t.energy <= t.cfg.energy.max - (ability(s.cfg, 'primary', 'beam').energyDrain ?? 0) + 0.1);
});

/** Which way a shot flies, in whole degrees from 0 to 359. */
const wayOf = (p: Projectile) => Math.round(toDegrees(courseOf(p)) + 360) % 360;

/** One press of the point-defense guns, followed until all its bullets are out: those from the nose and from the tail. */
const salvo = () => {
  const { w, s } = duel('torch_corvette', 'iron_swarm', { rules: weightless });
  const ab = ability(s.cfg, 'primary', 'projectile');
  const shots = new Map<number, { way: number; ahead: number; step: number }>(),
    before = s.energy;
  for (let i = 0; i < 0.55 / w.dt; i++) {
    w.step([{ primary: i === 0 }]);
    for (const p of shotsOf(w, s))
      if (!shots.has(p.id)) shots.set(p.id, { way: wayOf(p), ahead: p.x - s.x - p.vx * p.age, step: i });
  }
  const nose = [...shots.values()].filter((p) => p.ahead > 0),
    tail = [...shots.values()].filter((p) => p.ahead < 0);
  return { w, s, ab, nose, tail, before };
};

test('one press of the point-defense guns fires 8 bullets from the nose, each 20 degrees further round than the last', () => {
  assert.deepEqual(
    salvo().nose.map((p) => p.way),
    [0, 20, 40, 60, 80, 100, 120, 140],
  );
});

test('one press of the point-defense guns fires 8 bullets from the tail, each 20 degrees further round than the last', () => {
  assert.deepEqual(
    salvo().tail.map((p) => p.way),
    [180, 200, 220, 240, 260, 280, 300, 320],
  );
});

test('both point-defense guns fire together, one bullet after another', () => {
  const { ab, nose, tail } = salvo();
  assert.deepEqual(
    nose.map((p) => p.step),
    tail.map((p) => p.step),
  );
  assert.equal(new Set(nose.map((p) => p.step)).size, ab.salvo!.count);
});

test('a whole salvo of the point-defense guns is paid for once', () => {
  const { s, ab, before } = salvo();
  assert.ok(s.energy > before - ab.energyCost, `${s.energy} of ${before}`);
});

test('the next press of the point-defense guns starts from the nose and the tail again', () => {
  const { w, s } = salvo();
  run(w, 0.5);
  w.step([{ primary: true }]);
  assert.deepEqual(shotsOf(w, s).map(wayOf), [0, 180]);
});

test('guns that swivel across their own ship spare it, even flying so fast that a bullet hardly gets away', () => {
  const { w, s, t } = duel('torch_corvette', 'iron_swarm', { rules: weightless });
  s.y = 900;
  t.y = -900;
  s.vx = 880;
  s.angle = radians(Math.PI / 2);
  w.step([{ primary: true }]);
  run(w, 1);
  assert.equal(crewLost(s), 0);
});

const swivels = (count: number, turn: number) => ({ count, interval: 0.06, turn });
/** Changes to the point-defense guns, and whether the gun then goes all round. */
const ROUND: [string, object, boolean][] = [
  ['the point-defense guns as they are', {}, true],
  ['a fan all the way round', { salvo: null, sides: null, spread: 360 }, true],
  ['one gun that swivels all the way round', { sides: null, salvo: swivels(18, -20) }, true],
  ['guns ahead and astern that do not swivel', { salvo: null }, false],
  ['a salvo of no bullets, which never gets to swivel', { salvo: swivels(0, 90) }, false],
  ['a salvo of one bullet, which never gets to swivel', { salvo: swivels(1, 90) }, false],
  ['one arm that leaves a wide gap', { sides: null }, false],
  ['two arms on the same side', { sides: [0, 10] }, false],
  ['one gun that swivels round to where it was', { sides: null, salvo: swivels(8, 360) }, false],
];
for (const [what, patch, round] of ROUND) {
  test(`${what}: ${round ? 'goes' : 'does not go'} all round`, () => {
    assert.equal(goesAllRound({ ...ability(byId('torch_corvette'), 'primary', 'projectile'), ...patch }), round);
  });
}

test('swivelling guns turn along with the ship, and to the right with a negative turn', () => {
  const aCfg = withAbility('torch_corvette', 'primary', {
    sides: null,
    salvo: { count: 3, interval: 0.05, turn: -30 },
  });
  const { w, s } = duel('torch_corvette', 'iron_swarm', { aCfg, rules: weightless });
  s.angle = radians(Math.PI / 2);
  run(w, 0.2, [{ primary: true }]);
  assert.deepEqual(
    w.projectiles.map((p) => Math.round(toDegrees(courseOf(p)))),
    [90, 60, 30],
  );
});

test('the keel railgun kicks the ship backwards', () => {
  const { w, s } = duel('torch_corvette', 'iron_swarm');
  s.angle = radians(Math.PI / 2);
  w.step([{ secondary: true }]);
  const ab = ability(s.cfg, 'secondary', 'projectile');
  assert.ok(s.vy < (-0.9 * (ab.mass * ab.speed)) / s.mass, `vy ${s.vy}`);
});

test('the keel railgun reaches an enemy nearly half the arena away', () => {
  const { w, s, t } = duel('torch_corvette', 'iron_swarm', { rules: weightless });
  s.y = t.y = 900; // clear of the central body
  t.x = 2300;
  w.step([{ secondary: true }]);
  hold(w, 3, [{}], s, t);
  assert.equal(crewLost(t), ability(s.cfg, 'secondary', 'projectile').damage);
});

/** Flies on for 3 s, and says whether the shot came over the ship that fired it again. */
function comesRound(w: Fight, shot: Projectile, s: Ship): boolean {
  let past = false; // has it been where the ship is, from behind?
  for (let i = 0; i < 3 / w.dt; i++) {
    w.step([{}]);
    past ||= shot.age > 2 && w.arena.distance(shot, s) < s.r;
  }
  return past;
}

test('a railgun slug that flies all the way round the arena spares the ship that fired it', () => {
  const forEver = withAbility('torch_corvette', 'secondary', { lifetime: 0 });
  for (const [angle, aCfg] of [
    [Math.PI / 2, byId('torch_corvette')],
    [-Math.PI / 2, byId('torch_corvette')],
    [Math.PI / 2, forEver],
  ] as const) {
    const { w, s, t } = duel('torch_corvette', 'iron_swarm', { aCfg, rules: weightless });
    put(s, 1200, -300, { angle: radians(angle) });
    t.x = -1200;
    w.step([{ secondary: true }]);
    assert.ok(comesRound(w, w.projectiles[0], s), 'it came round');
    assert.equal(crewLost(s), 0);
  }
});

/** A wave cannon fired with this much energy at an enemy that stays level with it, 400 ahead. */
const waveCannon = (energy: number) => {
  const { w, s, t } = duel('dawnstar_battleship', 'dominion_wedge');
  t.x = 400;
  s.energy = energy;
  w.step([{ secondary: true }]);
  const left = s.energy;
  for (let i = 0; i < ability(s.cfg, 'secondary', 'beam').chargeTime / w.dt + 2; i++) {
    t.x = 400;
    t.y = s.y;
    w.step([{}]);
  }
  return { left, lost: crewLost(t), width: eventsOf(w, 'beam').at(-1)?.width ?? 0 };
};

test('the wave cannon pours in the whole battery', () => {
  for (const energy of [10, 40]) assert.equal(waveCannon(energy).left < 1, true);
});

test('the wave cannon hits harder the more energy it poured in', () => {
  assert.equal(waveCannon(10).lost, 4);
  assert.equal(waveCannon(40).lost, 16);
});

test('the wave cannon is twice as wide with four times the energy', () => {
  near(waveCannon(40).width / waveCannon(10).width, 2, 0.01, 'times as wide');
});

/** The plasma cannon's shot after its key was held this long and let go, with no energy coming in. */
const plasma = (seconds: number) => {
  const cfg = { ...byId('red_marlin'), energy: { ...byId('red_marlin').energy, regenPerSecond: 0 } };
  const { w, s, t } = duel('red_marlin', 'dominion_wedge', { aCfg: cfg });
  t.x = 400;
  run(w, seconds, [{ primary: true }]);
  const whileHeld = w.projectiles.length;
  w.step([{}]);
  const p = w.projectiles[0];
  return { whileHeld, fired: w.projectiles.length, damage: p.damage, r: p.r, spent: s.cfg.energy.max - s.energy };
};
const plasmaCannon = ability(byId('red_marlin'), 'primary', 'projectile');

test('a held plasma cannon fires one shot, and only when its key is let go', () => {
  for (const { whileHeld, fired } of [plasma(0.05), plasma(3)]) assert.deepEqual([whileHeld, fired], [0, 1]);
});

test('a plasma shot held to the full does its most damage', () => {
  near(plasma(3).damage, plasmaCannon.damage * plasmaCannon.holdCharge!.maxMultiplier, 1e-9, 'damage');
});

test('a tapped plasma shot does little more than its least damage', () => {
  assert.ok(plasma(0.05).damage < plasmaCannon.damage * 1.2);
});

test('a plasma shot is bigger the longer it charged', () => assert.ok(plasma(3).r > plasma(0.05).r));

test('charging a plasma shot drains the battery', () => {
  const hc = plasmaCannon.holdCharge!;
  assert.ok(plasma(3).spent > plasma(0.05).spent + hc.drainPerSecond! * hc.maxTime * 0.9);
});

/** The courses of the shots of this many presses of the ship's primary, each with a full battery. */
const courses = (id: string, volleys: number) => {
  const { w, s } = duel(id, 'dominion_wedge', { rules: weightless });
  for (let i = 0; i < volleys; i++) {
    s.salvo.primary = null;
    useAgain(w, s, 'primary', 99);
  }
  return w.projectiles.map((p) => courseOf(p));
};

test('a volley fans out evenly over its spread', () => {
  const fan = ability(byId('paradox_box'), 'primary', 'projectile'),
    spread = toRadians(fan.spread!);
  const shots = courses('paradox_box', 1);
  assert.equal(shots.length, fan.count);
  shots.forEach((a, i) => near(a, (i / (shots.length - 1) - 0.5) * spread, 1e-9, `shot ${i}`));
});

test('jitter scatters shots to both sides, and stays within its limit', () => {
  const jitter = toRadians(ability(byId('variable_kestrel'), 'primary', 'projectile').jitter!);
  const wobble = courses('variable_kestrel', 60);
  assert.ok(Math.max(...wobble) > jitter / 2 && Math.min(...wobble) < -jitter / 2, 'to both sides');
  assert.ok(wobble.every((a) => Math.abs(a) <= jitter));
});

test('alternating muzzles take turns', () => {
  const twin = withAbility('starwing_brawler', 'primary', {
    muzzles: [
      { x: 12, y: 5 },
      { x: 12, y: -5 },
    ],
    alternateMuzzles: true,
  });
  const { w, s } = duel('starwing_brawler', 'dominion_wedge', { aCfg: twin });
  pressAgain(w, s, 4);
  assert.deepEqual(
    w.projectiles.map((p) => Math.round(p.y - s.y)),
    [5, -5, 5, -5],
  );
});

test('a volley sends only as many shots as the ship may have out, still evenly spread', () => {
  const { w, s } = duel('iron_swarm', 'dominion_wedge', {
    rules: weightless,
    aCfg: withAbility('iron_swarm', 'primary', {
      type: 'projectile',
      count: 3,
      spread: 40,
      jitter: 0,
      maxActive: 5,
      lifetime: 9,
    }),
  });
  const fire = () => {
    const n = w.projectiles.length;
    useAgain(w, s, 'primary', 99);
    return w.projectiles.slice(n).map((p) => Math.round(toDegrees(p.angle)));
  };
  assert.deepEqual([fire(), fire(), fire()], [[-20, 0, 20], [-20, 20], []]);
});

const TWO_OF = {
  sides: { sides: [90, -90] },
  muzzles: {
    muzzles: [
      { x: 0, y: 10 },
      { x: 0, y: -10 },
    ],
    spacing: 1,
  },
};
for (const [what, patch] of Object.entries(TWO_OF)) {
  test(`a volley cut short is shared among the ${what}`, () => {
    const { w, s } = duel('iron_swarm', 'dominion_wedge', {
      rules: weightless,
      aCfg: withAbility('iron_swarm', 'primary', {
        type: 'projectile',
        count: 3,
        spread: 0,
        jitter: 0,
        maxActive: 4,
        ...patch,
      }),
    });
    useAgain(w, s, 'primary', 99);
    assert.deepEqual(
      [1, -1].map((side) => w.projectiles.filter((p) => (p.y - s.y) * side > 0).length),
      [2, 2],
    );
  });
}

/** A Talon that has fired twice, and how far to the side of its middle each of the two shots left from. */
const twoFromTalon = () => {
  const { w, s } = duel('talon_interceptor', 'dominion_wedge', { rules: weightless });
  pressAgain(w, s, 2);
  const [left, right] = w.projectiles.map((p) => p.y - s.y);
  return { s, shot: w.projectiles[0], left, right };
};

test('a Talon fires from its wingtips, each in turn', () => {
  const { s, left, right } = twoFromTalon();
  assert.ok(left > 0.8 * s.r && left < s.r, `${left} to the left`);
  assert.equal(right, -left);
});

test('a shot from a wingtip of the Talon still hits any ship it faces', () => {
  const { shot, left } = twoFromTalon();
  for (const cfg of ships) assert.ok(left < cfg.radius + shot.r, `passes a ${cfg.id} on both sides`);
});

test('the Talon fires from either side in turn', () => {
  const { w, s } = duel('talon_interceptor', 'dominion_wedge', { rules: weightless });
  s.energy = s.cfg.energy.max;
  run(w, 0.2, [{ primary: true }]);
  const [first, second] = w.projectiles.map((p) => p.y - s.y);
  assert.ok(first > 4 && second < -4, `${first}, ${second}`);
});

test('a blast shell that passes close still hurts, once it bursts at the end of its flight', () => {
  const { w, s, t } = duel('chrome_raider', 'dominion_wedge', { rules: weightless });
  const shell = ability(s.cfg, 'primary', 'projectile');
  const end = shell.speed * shell.lifetime + s.r;
  /** Crew lost to a shell that passes this far beside the enemy's hull as it bursts. */
  const lost = (gap: number) => {
    t.crew = t.cfg.crew;
    w.step([{ primary: true }]);
    put(s, -600, 600);
    put(t, end - 600, 600 + t.r + gap);
    hold(w, shell.lifetime + 0.1, [{}], s, t);
    return crewLost(t);
  };
  put(s, -600, 600);
  assert.equal(lost(shell.explode!.radius - 10), shell.explode!.damage);
  assert.equal(lost(shell.explode!.radius + 10), 0);
});

/** The crew an Iron Swarm's one press takes from an enemy this far from its hull. */
const swarmed = (gap: number) => {
  const { w, s, t } = duel('iron_swarm', 'dominion_wedge', { rules: weightless });
  t.x = s.r + t.r + gap;
  w.step([{ primary: true }]);
  hold(w, 1, [{}], s, t);
  return crewLost(t);
};

test('the Iron Swarm hits twice for one press up close', () => assert.equal(swarmed(150), 2));

test('the Iron Swarm does not reach an enemy further off', () => assert.equal(swarmed(350), 0));

/** What struck the ship, as told by the first hit of a second of the shooter's fire. */
const firstHit = (shooter: string) => {
  const { w } = duel(shooter, 'iron_swarm');
  run(w, 1, [{ primary: true }]);
  const first = w.events.find((e) => e.type === 'hit' || e.type === 'deflect');
  return first?.type === 'hit' ? first.by : undefined;
};

test('a hit says what struck the ship, so it can sound like it', () => {
  assert.deepEqual(firstHit('singularity_frigate'), { look: 'slug', kinetic: true });
  assert.deepEqual(firstHit('talon_interceptor'), { look: 'bolt', kinetic: false });
});

for (const [what, id, kinetic] of [
  ['a kinetic shot shoves what it hits by its momentum', 'singularity_frigate', true],
  ['an energy shot shoves nothing it hits', 'talon_interceptor', false],
] as const) {
  test(what, () => {
    const { w, s, t } = duel(id, 'dominion_wedge', { rules: weightless });
    const asteroid = stillAsteroid(w, 0, 800, 30);
    const { speed, mass = 0 } = ability(s.cfg, 'primary', 'projectile');
    assert.equal(mass > 0, kinetic);
    for (const target of [t, asteroid]) {
      w.useAbility(s, 'primary');
      const shot = newestShot(w);
      Object.assign(shot, { x: target.x - target.r, y: target.y });
      w.collide();
      assert.equal(shot.alive, false);
      near(target.vx, (speed * mass) / target.mass, 1e-9, `${id} on a ${target.kind}`);
      s.cd.primary = 0;
    }
  });
}
