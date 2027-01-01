// How the computer pilot keeps out of the central body.
import { AIPilot } from '../../../src/ai/ai.ts';
import { SLOW_NOVA, asGuardian, exact, fly, scene, think, type Scene, type Setup } from './ai.set-up.ts';
import { type Point } from '../../../src/sim/space/motion.ts';
import { byId, crewLost, put, ships, still } from '../sim/arena.ts';
import { degrees, fromDegrees, radians } from '../../../src/maths/angles.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ability } from '../../support/helpers.ts';
import { Fight } from '../../../src/sim/fight.ts';
import { type Ship } from '../../../src/sim/world/world.ts';
import { type ProjectileAbility } from '../../../src/config/types.ts';
import { bombsUs, willTrip } from '../../../src/ai/projectile.ts';

/** The pilot flies on, with the enemy held at rest here. */
function flyPast(pilot: AIPilot, { w, t }: Scene, seconds: number, at: Point): void {
  for (let i = 0; i < seconds / w.dt; i++) {
    w.step([pilot.update()]);
    put(t, at.x, at.y);
  }
}

/** The pilot flies `id` for `seconds` from above the central body, its nose this many degrees up, an enemy held still beyond it; returns the crew lost. */
const crewLostFrom = (id: string, y: number, nose: number, seconds: number, setup: Setup = () => {}) => {
  const at = scene(byId(id), 'iron_swarm');
  const { w, s, t } = at;
  Object.assign(s, { x: 0, y, angle: fromDegrees(nose) });
  Object.assign(t, { x: 0, y: -250 });
  setup(at);
  t.status.shutdown = seconds;
  flyPast(new AIPilot(w, s), at, seconds, { x: 0, y: -250 });
  return crewLost(s);
};

/** The lowest height, looked for in steps of 5, from which its pilot sees no fall. */
function safeHeight({ w, s }: Scene): number {
  for (let y = 150; ; y += 5) {
    s.y = y;
    if (!new AIPilot(w, s).fallsIn()) return y;
  }
}

test('the computer pilot sees gravity bending its path into the central body', () => {
  // Crossing above it at a share of the speed of a circular orbit: a straight line passes far clear, but gravity bends a slow one in.
  const crossing = (share: number) => {
    const { w, s, t } = scene(byId('dominion_wedge'));
    Object.assign(s, { x: 0, y: 420 });
    Object.assign(t, { x: 1500, y: 420 });
    const orbit = Math.sqrt(w.GM / 420);
    s.vx = orbit * share;
    return new AIPilot(w, s).think();
  };
  assert.deepEqual([crossing(0.3).left, crossing(0.3).right], [true, false], 'turns to climb out');
  assert.deepEqual(
    [crossing(1).left, crossing(1).right],
    [false, false],
    'a circular orbit is safe: it carries on at the enemy',
  );
});

test('the computer pilot does not burn its own way into the central body', () => {
  // Coasting is safe; burning at the enemy on the far side is not.
  const burnsAt = ({ nose, enemyY }: { nose: number; enemyY: number }) => {
    const { w, s, t } = scene(byId('dominion_wedge'));
    Object.assign(s, { x: 0, y: 540, vx: 60, angle: fromDegrees(nose) });
    Object.assign(t, { x: 0, y: enemyY });
    const pilot = new AIPilot(w, s);
    assert.equal(pilot.fallsIn(), false, 'not falling yet');
    return pilot.think().thrust;
  };
  assert.equal(burnsAt({ nose: -90, enemyY: -600 }), false, 'an enemy beyond it');
  assert.equal(burnsAt({ nose: 90, enemyY: 1300 }), true, 'an enemy on our side of it');
});

test('the computer pilot lets go of a tractor that would drag it into the central body', () => {
  assert.equal(crewLostFrom('dominion_wedge', 420, 90, 4), 0);
});

test('the computer pilot breaks off a ram to get clear of the central body', () => {
  const startedRamming: Setup = ({ w }) => {
    w.step([{ secondary: true }]);
  };
  assert.equal(crewLostFrom('basilica_dreadnought', 500, -90, 4, startedRamming), 0);
  // Away from it, the ram goes on.
  const { w, s, t } = scene(byId('basilica_dreadnought'));
  w.step([{ secondary: true }]);
  s.vx = 0;
  w.arena.placeFrom(t, s, fromDegrees(45), 400);
  const { left, thrust } = new AIPilot(w, s).think();
  assert.deepEqual([left, thrust], [true, true]);
});

test('the forecast of a fall knows how fast the ship turns now', () => {
  // The same slow fall, seen in time by a ship that turns slowly and left for later by one that turns fast.
  const kestrel = scene(byId('variable_kestrel'));
  put(kestrel.s, 0, 340);
  const heights = (mode: 0 | 1) => {
    asGuardian(kestrel);
    kestrel.s.mode = mode;
    return safeHeight(kestrel);
  };
  assert.ok(heights(1) < heights(0), 'a Guardian turns faster, so it looks less far ahead');
});

/** A Veiled Crescent low over the central body, at rest, and its buff that ignores gravity. */
function lowCrescent() {
  const { w, s } = scene(byId('veiled_crescent'));
  put(s, 0, 260);
  return { w, s, ab: ability(s.cfg, 'secondary', 'buff') };
}

test('the computer pilot sees that a ship low over the central body falls', () => {
  const { w, s } = lowCrescent();
  assert.equal(new AIPilot(w, s).fallsIn(), true);
});

test('the computer pilot sees no fall while a buff lasts that ignores gravity', () => {
  const { w, s, ab } = lowCrescent();
  s.buff = { ab, t: 10 };
  assert.equal(new AIPilot(w, s).fallsIn(), false);
});

test('the computer pilot sees the fall that comes once a buff that ignores gravity has run out', () => {
  const { w, s, ab } = lowCrescent();
  s.buff = { ab, t: 0.05 };
  assert.equal(new AIPilot(w, s).fallsIn(), true);
});

test('a fall counts from a little above the surface', () => {
  // Passing just clear of the surface, but closer than the pilot likes.
  const { w, s } = scene(byId('iron_swarm'));
  const passing = (gap: number) => {
    Object.assign(s, { x: 0, y: w.centralBody.r + s.r + gap, vx: 800, vy: 0 });
    return new AIPilot(w, s).fallsIn();
  };
  assert.deepEqual([passing(20), passing(60)], [true, false]);
});

test('a fall does not stop a burn that is the way out of it', () => {
  // Nose on the way out at a slant, but still sinking: it must burn, though a second's burn doesn't clear it.
  const wedge = scene(byId('dominion_wedge'));
  Object.assign(wedge.s, { x: 0, y: 260, vx: 30, vy: -120, angle: fromDegrees(40) });
  assert.equal(new AIPilot(wedge.w, wedge.s).fallsIn(1), true);
  assert.equal(think(wedge).thrust, true);
});

test('a fall that only a burn would bring on does not stop a ram, which may coast', () => {
  // Already ramming an enemy beyond it: coasting is safe, so the ram goes on.
  const ram = scene(byId('basilica_dreadnought'));
  ram.w.step([{ secondary: true }]);
  Object.assign(ram.s, { x: 0, y: 540, vx: 60, vy: 0, angle: fromDegrees(-90) });
  Object.assign(ram.t, { x: 0, y: -600 });
  const pilot = new AIPilot(ram.w, ram.s);
  assert.deepEqual([pilot.fallsIn(), pilot.fallsIn(1), pilot.think().thrust], [false, true, true]);
});

test('every forecast of where a ship falls counts the harder pull on a fall in the slingshot zone', () => {
  /** What the pilot of a Nova Ascendant `s` says against a Dominion Wedge `t`, with a fall pulled as gravity does and 4 times as hard. */
  const asked = (s: object, t: object, ask: (pilot: AIPilot, enemy: Ship, bomb: ProjectileAbility) => boolean) =>
    [1, 4].map((fallMultiplier) => {
      const rules = {
        ...still,
        centralBody: { ...still.centralBody, slingshot: { ...still.centralBody.slingshot!, fallMultiplier } },
      };
      const w = new Fight(rules, [SLOW_NOVA, byId('dominion_wedge')], { seed: 2 }),
        [me, enemy] = w.ships;
      Object.assign(me, s);
      Object.assign(enemy, t);
      return ask(new AIPilot(w, me), enemy, ability(me.cfg, 'secondary', 'projectile'));
    });
  const at = (x: number, y: number, vx: number, vy: number, angle: number) => ({
    x,
    y,
    vx,
    vy,
    angle: fromDegrees(angle),
  });
  // Its own fall.
  assert.deepEqual(
    asked(at(-300, 350, 300, -120, 0), at(0, 1200, 0, 0, 0), (p) => p.fallsIn()),
    [false, true],
  );
  // Whether its bomb catches it: it falls away from the bomb, or the enemy falls out of the bomb's way.
  assert.deepEqual(
    asked(at(18, 253, -20, 0, 330), at(200, 709, 0, 0, 90), (p, e, bomb) => bombsUs(p, bomb, e)),
    [true, false],
  );
  assert.deepEqual(
    asked(at(100, 472, 0, 0, 265), at(-18, 240, 60, 0, -90), (p, e, bomb) => bombsUs(p, bomb, e)),
    [true, false],
  );
  // Whether the bomb trips near the enemy: the enemy falls away, or its own fall clears the bomb in time.
  assert.deepEqual(
    asked(at(300, 573, 0, 0, 245), at(-2, 264, 20, 0, -90), (p, e, bomb) => willTrip(p, bomb, e)),
    [true, false],
  );
  assert.deepEqual(
    asked(at(42, 296, 20, 0, 115), at(150, 446, 0, 0, 90), (p, e, bomb) => willTrip(p, bomb, e)),
    [false, true],
  );
});

test('a ship that cannot turn at all does not hang the computer pilot', () => {
  const { w, s } = scene({ ...byId('dominion_wedge'), turnRate: degrees(0) });
  assert.equal(new AIPilot(w, s).fallsIn(), false);
});

for (const cfg of ships) {
  test(`the computer ${cfg.name} does not fall into the central body from a slow start above it`, () => {
    const w = new Fight(exact, [cfg], { seed: 2 });
    const [s] = w.ships;
    Object.assign(s, { x: 0, y: 600, vx: Math.sqrt(w.GM / 600) * 0.4, vy: 0, angle: radians(0) });
    fly(w, 10, [new AIPilot(w, s)]);
    assert.equal(crewLost(s), 0);
  });
}
