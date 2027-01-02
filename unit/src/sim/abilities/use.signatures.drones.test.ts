// Signatures of ships with drones: Fighter screen and Kidnappers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { duel, run, hold, put, crewLost, useAgain, weightless } from '../arena.ts';
import { Fight } from '../../../../src/sim/fight.ts';
import { isPowered, useAbility } from '../../../../src/sim/abilities/use.ts';
import { advanceDrone } from '../../../../src/sim/drone/drone.ts';
import type { Point } from '../../../../src/sim/space/motion.ts';
import type { Projectile, Ship } from '../../../../src/sim/world/entities.ts';
import { toDegrees } from '../../../../src/maths/angles.ts';
import { courseOf } from '../../../../src/sim/space/motion.ts';
import { signed, both, shot, launched, homeward } from './signatures.set-up.ts';

/** The launch key of a Bastion with all its fighters out, on 5 energy: held, pressed, held and pressed again. */
function pressTheLaunchKey(cfg: ReturnType<typeof signed>) {
  const { w, s } = launched(cfg);
  s.energy = 5;
  const recalled = [false, true, false, true].map((pressed) => {
    useAbility(w, s, 'secondary', pressed);
    return !!s.recalled;
  });
  return { recalled, drones: w.drones.length, energy: s.energy, powered: isPowered(w, s, 'secondary') };
}

test('Fighter screen: with all its fighters out a press of the launch key calls them back, and the next sends them out again', () => {
  const [plain, screen] = both('bastion_carrier', (cfg) => pressTheLaunchKey(cfg).recalled);
  assert.deepEqual(
    [plain, screen],
    [
      [false, false, false, false],
      [false, true, true, false],
    ],
  );
});

test('Fighter screen: calling the fighters back costs no energy', () => {
  assert.deepEqual(
    both('bastion_carrier', (cfg) => {
      const { drones, energy } = pressTheLaunchKey(cfg);
      return [drones, energy];
    }),
    [
      [4, 5],
      [4, 5],
    ],
  );
});

test('Fighter screen: with all its fighters out the launch key needs no energy to be of use', () => {
  assert.deepEqual(
    both('bastion_carrier', (cfg) => pressTheLaunchKey(cfg).powered),
    [false, true],
  );
});

test('Fighter screen: with some of the called-back fighters lost, the key launches more', () => {
  const { w, s } = launched();
  s.recalled = true;
  w.drones.splice(0, 2);
  useAgain(w, s, 'secondary', 36);
  assert.deepEqual([w.drones.length, s.recalled], [4, true]);
});

test('Fighter screen: with too little crew left to launch more, the key sends the called-back fighters out', () => {
  const { w, s } = launched();
  s.recalled = true;
  w.drones.splice(0, 2);
  s.crew = 4;
  useAbility(w, s, 'secondary');
  assert.deepEqual([w.drones.length, s.recalled], [2, false]);
});

test('Fighter screen: fighters launched when all are lost go for the enemy, though the last were called back', () => {
  const { w, s } = launched();
  s.recalled = true;
  s.crew = 30;
  w.drones.length = 0;
  useAgain(w, s, 'secondary', 36);
  assert.deepEqual([w.drones.length, s.recalled], [2, false]);
});

/** A Bastion whose fighters have flown for 3 s, called back or not. */
function screened(recalled: boolean) {
  const at = launched();
  at.s.recalled = recalled;
  run(at.w, 3);
  return at;
}

/** How far the fighter that is furthest from the ship is. */
const furthestFighter = (w: Fight, s: Ship) => Math.max(...w.drones.map((d) => w.arena.distance(s, d)));

/** How many of six missiles, fired at the ship one after the other, take crew. */
function missileHits({ w, s, t }: ReturnType<typeof launched>): number {
  let hits = 0;
  for (let i = 0; i < 6; i++) {
    const p = shot(w, t, 'secondary', { x: s.x + 600, y: s.y, vx: -300, vy: 0 });
    const crew = s.crew;
    run(w, 2);
    if (s.crew < crew) hits++;
    p.alive = false;
  }
  return hits;
}

test('Fighter screen: fighters called back stay with their ship', () => {
  const guard = screened(true),
    away = screened(false);
  assert.ok(furthestFighter(guard.w, guard.s) < 300);
  assert.ok(furthestFighter(away.w, away.s) >= 300);
});

test('Fighter screen: fighters called back shoot down missiles that come for their ship', () => {
  const guard = missileHits(screened(true)),
    away = missileHits(screened(false));
  assert.ok(guard < away, `${guard} hits with them, ${away} without`);
});

/** A Bastion with 30 crew whose fighters are on their way home to dock. */
function dockingHome() {
  const at = launched();
  for (const d of at.w.drones) d.returning = true;
  at.s.crew = 30;
  return at;
}

test("Fighter screen: fighters on their way home to dock can't be called back", () => {
  const { w, s } = dockingHome();
  assert.deepEqual([useAbility(w, s, 'secondary'), !!s.recalled], [false, false]);
});

test('Fighter screen: fighters launched after those on their way home to dock go for the enemy', () => {
  const { w, s } = dockingHome();
  s.recalled = true;
  s.energy = 36;
  w.drones.splice(0, 2);
  useAbility(w, s, 'secondary');
  assert.equal(s.recalled, false);
});

test('Fighter screen: those called back from behind the central body go round it', () => {
  const { w, s } = launched(),
    { centralBody: body } = w;
  s.recalled = true;
  put(s, body.x, body.y + 500);
  w.drones.forEach((d, i) => put(d, body.x - 150 + i * 100, body.y - 450, { vy: 260, life: 15 }));
  run(w, 6);
  assert.equal(w.drones.length, 4);
  assert.ok(w.drones.every((d) => w.arena.distance(d, s) < 350));
});

/** A carrier this far from the central body, its guards round it. `wait` flies on with the carrier kept there. */
function guardingAt(away: number, angle: number) {
  const { w, s } = launched(),
    { centralBody: body } = w,
    x = body.x + Math.cos(angle) * away,
    y = body.y + Math.sin(angle) * away;
  s.recalled = true;
  w.drones.forEach((d, i) =>
    put(d, x + Math.cos(angle + i - 1.5) * 80, y + Math.sin(angle + i - 1.5) * 80, { life: 15 }),
  );
  put(s, x, y);
  const wait = (seconds: number) => hold(w, seconds, [], s);
  return { w, s, wait };
}

for (const [away, angle] of [
  [180, 0],
  [230, 2],
  [300, 4],
  ...[200, 220, 240, 260, 280].flatMap((r) => [0, 1, 3, 5].map((a) => [r, a])),
])
  test(`Fighter screen: guards circle a carrier ${away} from the central body (at ${angle} radians) clear of the body, and dock when their time is up`, () => {
    const { w, s, wait } = guardingAt(away, angle);
    wait(10);
    assert.equal(w.drones.length, 4);
    const { crew } = s;
    wait(12);
    assert.deepEqual([w.drones.length, s.crew], [0, crew + 8]);
  });

/** The first shot that a fighter called back fires at what is there, if any. */
const firstShot = (set: (at: ReturnType<typeof launched>) => void) => {
  const at = launched(),
    { w, s } = at;
  s.recalled = true;
  w.drones.length = 1;
  put(w.drones[0], s.x + 150, s.y, { fireCd: 0 });
  set(at);
  const before = new Set(w.projectiles);
  advanceDrone(w, w.drones[0]);
  return w.projectiles.find((p) => !before.has(p) && p.owner === s);
};

/** Set an enemy ship this far from 150 ahead of the carrier, where the guard is. */
const enemyAt =
  (x: number, y: number, more: Partial<Ship> = {}) =>
  ({ s, t }: ReturnType<typeof launched>) => {
    put(t, s.x + 150 + x, s.y + y, more);
  };
/** The direction that a shot flies, in degrees. */
const course = (p?: Projectile) => p && Math.round(toDegrees(courseOf(p)));

test('Fighter screen: a guard holds its fire with nothing in range', () => {
  assert.equal(
    firstShot(() => {}),
    undefined,
  );
});

test('Fighter screen: a guard never shoots at a cloaked ship', () => {
  assert.equal(firstShot(enemyAt(200, 0, { cloak: 3 })), undefined);
});

test('Fighter screen: a guard shoots at a ship in range', () => {
  assert.equal(course(firstShot(enemyAt(200, 0))), 0);
});

test('Fighter screen: a guard aims ahead of a ship that moves', () => {
  assert.ok(course(firstShot(enemyAt(200, 0, { vy: 200 })))! > 15);
});

test('Fighter screen: a guard shoots at a missile before a ship', () => {
  assert.equal(
    course(
      firstShot((at) => {
        enemyAt(200, 0)(at);
        shot(at.w, at.t, 'secondary', { x: at.s.x + 150, y: at.s.y + 250, vx: 0, vy: 0 });
      }),
    ),
    90,
  );
});

/** A fighter like the guard, but the enemy's, here. */
function enemyFighter({ w, t }: ReturnType<typeof launched>, { x, y }: Point) {
  w.drones.push({ ...w.drones[0], id: 999, owner: t, x, y, vx: 0, vy: 0 });
}

test('Fighter screen: a guard shoots at a drone before a ship', () => {
  assert.equal(
    course(
      firstShot((at) => {
        enemyAt(200, 0)(at);
        enemyFighter(at, { x: at.s.x + 150, y: at.s.y - 250 });
      }),
    ),
    -90,
  );
});

test('Fighter screen: guards keep up with a carrier that is faster than they are', () => {
  const { w, s } = launched();
  s.recalled = true;
  const start = s.x;
  run(w, 1);
  cruise(w, s, 330, 3);
  assert.ok(w.arena.dx({ x: start, y: 0 }, s) !== 0, 'it has moved');
  assert.ok(
    w.drones.every((d) => w.arena.distance(d, s) < 420),
    `${w.drones.map((d) => w.arena.distance(d, s))}`,
  );
});

/** Flies on with the ship kept at this speed along x. */
function cruise(w: Fight, s: Ship, speed: number, seconds: number) {
  for (let i = 0; i < seconds / w.dt; i++) {
    s.vx = speed;
    s.vy = 0;
    w.step();
  }
}

test('Kidnappers: the crew that boarders kill join their ship as the drones dock', () => {
  const [plain, kidnap] = both('ravager_hulk', (aCfg) => {
    const { w, s, t } = duel('ravager_hulk', 'dominion_wedge', { aCfg, rules: weightless });
    s.crew = 20;
    t.x = s.r + t.r + 40;
    run(w, 0.1, [{ secondary: true }]);
    assert.equal(s.crew, 14, 'six of its own are on the way');
    run(w, 11);
    assert.equal(w.drones.length, 0, 'they are home again');
    return [crewLost(t), s.crew];
  });
  assert.deepEqual(plain, [6, 20]);
  assert.deepEqual(kidnap, [6, 26]);
});

test('Kidnappers: captives fill only the room there is', () => {
  const { w, s } = homeward(3);
  s.crew = s.crewMax - 4;
  run(w, 1);
  assert.equal(s.crew, s.crewMax);
});

test('Kidnappers: captives are lost with their drone', () => {
  const { w, s, d } = homeward(3),
    crew = s.crew;
  w.damage(d, 9);
  run(w, 1);
  assert.equal(s.crew, crew);
});

test('Kidnappers: captives go to whoever turns their drone', () => {
  const { w, s, t, d } = homeward(3);
  Object.assign(d, { owner: t, launcher: s, x: t.x + 100 });
  t.crew = 10;
  run(w, 1);
  assert.equal(t.crew, 16);
});

/** The captives that two boarders take as they each kill their third, once the ship they are aboard is as `them` says. */
function captivesFrom(them: Partial<Ship>): number[] {
  const { w, t } = duel('ravager_hulk', 'dominion_wedge', { aCfg: signed('ravager_hulk'), rules: weightless });
  t.x = 600;
  run(w, 0.02, [{ secondary: true }]);
  for (const d of w.drones) put(d, t.x - t.r - 20, t.y, { vx: 330 });
  run(w, 0.5);
  assert.ok(
    w.drones.every((d) => d.attached === t),
    'both are aboard',
  );
  Object.assign(t, them);
  for (const d of w.drones) d.acc = 2.999;
  run(w, 0.05);
  return w.drones.map((d) => d.captives ?? 0);
}

test('Kidnappers: each boarder takes captive the crew it kills', () => {
  assert.deepEqual(captivesFrom({}), [3, 3]);
});

test('Kidnappers: nobody is taken from behind a shield', () => {
  assert.deepEqual(captivesFrom({ shield: 9 }), [0, 0]);
});

test("Kidnappers: nobody is taken who wasn't there", () => {
  assert.deepEqual(captivesFrom({ crew: 4 }), [3, 1]);
});
