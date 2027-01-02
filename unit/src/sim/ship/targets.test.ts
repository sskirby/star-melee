// What homing shots, chasing mines, knives and drones go for: decoys draw them off, and a cloak hides a ship.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ability } from '../../../support/helpers.ts';
import { weightless, byId, duel, run, hold, seated, put, crewLost, useAgain, stillAsteroid } from '../arena.ts';
import { Fight } from '../../../../src/sim/fight.ts';
import { courseOf } from '../../../../src/sim/space/motion.ts';
import { normAngle, radians } from '../../../../src/maths/angles.ts';
import { OURS, THEIRS } from '../../../../src/sim/world/sides.ts';

test('a decoy draws an enemy torpedo away from the ship', () => {
  const { w, s, t } = duel('red_marlin', 'talon_interceptor');
  t.x = 1300;
  t.angle = radians(Math.PI);
  s.angle = radians(Math.PI / 2); // the decoy flies off sideways
  w.step([{ secondary: true }, { secondary: true }]);
  assert.equal(w.drones.length, 1);
  const decoy = w.drones[0];
  assert.equal(decoy.type, 'decoy');
  const torp = w.projectiles[0];
  hold(w, 4, [{}], s, t);
  assert.equal(torp.alive, false);
  assert.equal(decoy.alive, false, 'the torpedo got the decoy');
  assert.equal(crewLost(s), 0);
});

/** The enemy's decoy far off on one side of a seeker at (0, 900), and the enemy itself near it on the other. */
function decoyFarOff(attacker: string) {
  const { w, s, t } = duel('red_marlin', attacker);
  assert.ok(w.useAbility(s, 'secondary'));
  const decoy = w.drones[0];
  put(s, 150, 900);
  put(decoy, -900, 900);
  put(t, 0, -900, { energy: 99 });
  return { w, s, t, decoy };
}

for (const [what, ship, slot] of [
  ['a homing shot', 'talon_interceptor', 'secondary'],
  ['a mine that chases', 'mine_layer', 'secondary'],
  ['a fighter', 'bastion_carrier', 'secondary'],
  ['a swarmer', 'hive_kraken', 'secondary'],
  ['a boarder', 'ravager_hulk', 'secondary'],
  ['a leech', 'shard_lattice', 'secondary'],
] as const) {
  test(`${what} goes for a decoy far off, not the ship right beside it, until the decoy is gone`, () => {
    const { w, s, t, decoy } = decoyFarOff(ship);
    assert.ok(w.useAbility(t, slot));
    const seeker = [...w.projectiles, ...w.drones].find((e) => e.owner === t)!;
    /** Which way along x the seeker turns from (0, 900). */
    const heads = () => {
      put(seeker, 0, 900, { vy: 150 });
      hold(w, 0.25, [{}], s, t);
      return Math.sign(seeker.vx);
    };
    assert.equal(heads(), -1, 'to the decoy');
    decoy.alive = false;
    assert.equal(heads(), 1, 'to the ship');
  });
}

/** The two decoys of a ship, and a seeker of its enemy's at (0, 900): the second decoy is the nearer. */
function twoDecoys() {
  const { w, s, t, decoy: first } = decoyFarOff('talon_interceptor');
  assert.ok(useAgain(w, s, 'secondary', 99));
  const second = w.drones[1];
  Object.assign(second, { x: -700, y: 900 });
  return { w, s, t, first, second, quarry: () => w.homingTargetOf(t, { x: 0, y: 900 }) };
}

test('of two decoys a seeker takes the nearer, whichever was launched first', () => {
  const { first, second, quarry } = twoDecoys();
  assert.equal(quarry(), second);
  second.x = -1100;
  assert.equal(quarry(), first);
});

test('a seeker takes no decoy that is destroyed', () => {
  const { s, first, second, quarry } = twoDecoys();
  second.x = -1100;
  first.alive = false;
  assert.equal(quarry(), second);
  first.alive = true;
  second.x = -700;
  second.alive = first.alive = false;
  assert.equal(quarry(), s);
});

test('a decoy far off draws seekers from its own ship only, not from another enemy', () => {
  const w = new Fight(weightless, [byId('red_marlin'), byId('talon_interceptor'), byId('iron_swarm')], { seed: 2 });
  const [s, t, other] = w.ships,
    at = { x: 0, y: 900 };
  assert.ok(w.useAbility(s, 'secondary'));
  put(s, 150, 900);
  Object.assign(w.drones[0], { x: -900, y: 900 });
  put(t, 0, -900);
  put(other, 0, 800);
  assert.equal(w.homingTargetOf(t, at), other, 'the nearest enemy, which has no decoy');
  other.y = 200; // nearer to the ship that fired than the Marlin, but not to the seeker
  assert.equal(w.homingTargetOf(t, at), w.drones[0]);
});

/** A Marlin with its decoy out, a Talon, and a Raptor under a cloak. */
function decoyAndCloaked() {
  const w = new Fight(weightless, [byId('red_marlin'), byId('talon_interceptor'), byId('kharr_raptor')], { seed: 2 });
  const [s, t, cloaked] = w.ships;
  assert.ok(w.useAbility(s, 'secondary'));
  const [decoy] = w.drones;
  Object.assign(decoy, { x: -900, y: 900 });
  put(t, 0, -900);
  put(cloaked, 0, 800, { cloak: 5 });
  return { w, s, t, decoy };
}

test("a ship's own seekers ignore its decoy", () => {
  const { w, s, t, decoy } = decoyAndCloaked();
  assert.equal(w.homingTargetOf(s, decoy), t);
});

test("an enemy that is cloaked beside a seeker draws it less than another's decoy", () => {
  const { w, t, decoy } = decoyAndCloaked();
  assert.equal(w.homingTargetOf(t, { x: 0, y: 850 }), decoy);
});

test("between two ships with decoys on each other's side, a seeker keeps to one decoy", () => {
  const w = new Fight(
    weightless,
    seated([byId('bastion_carrier'), byId('red_marlin'), byId('red_marlin')], { sides: [OURS, THEIRS, THEIRS] }),
    { seed: 2 },
  );
  const [s, a, b] = w.ships;
  for (const marlin of [a, b]) assert.ok(w.useAbility(marlin, 'secondary'));
  const [far, farther] = w.drones;
  put(a, -200, 900);
  Object.assign(far, { x: 700, y: 900 });
  put(b, 200, 900);
  Object.assign(farther, { x: -750, y: 900 });
  for (const x of [-20, 20, 100, 300, 600]) assert.equal(w.homingTargetOf(s, { x, y: 900 }), far, `${x}`);
});

test('a knife strikes an enemy in reach though a nearer one has a decoy out', () => {
  const w = new Fight(
    weightless,
    seated([byId('polite_disagreement'), byId('red_marlin'), byId('iron_swarm')], { sides: [OURS, THEIRS, THEIRS] }),
    { seed: 2 },
  );
  const [s, marlin, other] = w.ships;
  assert.ok(w.useAbility(marlin, 'secondary'));
  put(s, 0, 900);
  put(marlin, 120, 900);
  put(other, -300, 900);
  Object.assign(w.drones[0], { x: 0, y: -900 });
  assert.ok(w.useAbility(s, 'primary'));
  const knife = w.projectiles[0];
  hold(w, 0.5, [{}], s, marlin, other, w.drones[0]);
  assert.equal(knife.launched, true);
});

test('a knife holds its circle while the enemy in reach has a decoy out of it', () => {
  const { w, s, t, decoy } = decoyFarOff('polite_disagreement');
  put(t, 0, 900);
  assert.ok(w.useAbility(t, 'primary'));
  const knife = w.projectiles[0];
  hold(w, 0.1, [{}], s, t);
  assert.equal(knife.launched, false);
  decoy.alive = false;
  hold(w, 0.1, [{}], s, t);
  assert.equal(knife.launched, true);
});

/**
 * What a torpedo goes for, with the Talon that fired it 600 from the Marlin, and the decoy and the torpedo this far
 * from the Talon. Checks what the pilot aims at, and that the torpedo turns that way.
 */
function torpedoChases(decoyX: number, torpX: number, pilotAimsAt: 'decoy' | 'ship') {
  const { w, s, t } = duel('red_marlin', 'talon_interceptor');
  t.x = s.x + 600;
  t.y = s.y;
  t.angle = radians(Math.PI);
  w.step([{ secondary: true }, { secondary: true }]);
  const decoy = w.drones[0],
    torp = w.projectiles[0];
  Object.assign(decoy, { x: t.x + decoyX, y: t.y });
  Object.assign(torp, { x: t.x + torpX, y: t.y + 50 });
  const lure = w.homingTargetOf(t, torp);
  assert.equal(w.aimTargetOf(t), pilotAimsAt === 'decoy' ? decoy : s, 'the pilot still judges from its own ship');
  // And the torpedo really turns that way (the planet's pull on it sideways is about a hundredth of the turn).
  torp.vx = 0;
  torp.vy = 300;
  const side = Math.sign(w.arena.dx(torp, lure!));
  hold(w, 0.3, [{}], s, t, decoy);
  assert.equal(Math.sign(torp.vx), side, 'it turned toward its target');
  return lure === decoy ? 'decoy' : 'ship';
}

// Decoy 1300 beyond the Talon (too far to fool its pilot), torpedo right beside the decoy.
test('a torpedo goes for a decoy that is too far off to fool the pilot who fired it', () => {
  assert.equal(torpedoChases(1300, 1260, 'ship'), 'decoy');
});

// Decoy 250 from the Talon on the Marlin's side (its pilot is fooled), torpedo right beside the Marlin.
test('a torpedo right beside the ship still goes for a decoy that fools the pilot who fired it', () => {
  assert.equal(torpedoChases(-250, -560, 'decoy'), 'decoy');
});

/** Whether a drone of the ship's, sent at an enemy up and to the side, turns its way. */
const droneTurnsTo = (id: string) => (cloak: number) => {
  const { w, t } = duel(id, 'dominion_wedge');
  t.y = 1100;
  t.cloak = cloak;
  w.step([{ secondary: true }]);
  const d = w.drones[0],
    from = courseOf(d);
  run(w, 0.3);
  return Math.abs(normAngle(courseOf(d) - from)) > 0.1;
};

/** Each says whether the weapon went for the enemy, `t`, who is under a cloak for this long (not at all with 0). */
const SEEKERS: Record<string, (cloak: number) => boolean> = {
  leech: droneTurnsTo('shard_lattice'),
  boarder: droneTurnsTo('ravager_hulk'),
  swarmer: droneTurnsTo('hive_kraken'),
  'stasis web': (cloak) => {
    const { w, t } = duel('stasis_warden', 'dominion_wedge', { rules: weightless });
    t.vy = 100;
    t.cloak = cloak;
    run(w, 0.3, [{ secondary: true }]);
    return t.vy < 99;
  },
  'chain arc': (cloak) => {
    const { w, s, t } = duel('psion_arbiter', 'dominion_wedge');
    // off the beam's line
    t.y = 520;
    t.cloak = cloak;
    stillAsteroid(w, 250, 400, 15);
    w.fireBeam(s, ability(s.cfg, 'primary', 'beam'), s.angle);
    return crewLost(t) > 0;
  },
  'auto-aimed laser': (cloak) => {
    const { w, s, t } = duel('nova_ascendant', 'dominion_wedge');
    t.cloak = cloak;
    const { energy } = s;
    const fired = w.useAbility(s, 'primary');
    assert.equal(s.energy < energy, fired, 'free when there is nothing to shoot at');
    return fired && crewLost(t) > 0;
  },
  'tractor beam': (cloak) => {
    const { w, s, t } = duel('dominion_wedge', 'iron_swarm', { rules: weightless });
    t.cloak = cloak;
    w.step([{ secondary: true }]);
    assert.equal(t.vx < 0, s.tractorTarget === t);
    return s.tractorTarget === t;
  },
  'homing shot': (cloak) => {
    const { w, t } = duel('zealot_lantern', 'dominion_wedge');
    // up and to the side
    t.y = 900;
    t.cloak = cloak;
    w.step([{ primary: true }]);
    const from = courseOf(w.projectiles[0]);
    run(w, 0.3);
    return courseOf(w.projectiles[0]) - from > 0.1;
  },
  'drifting mine': (cloak) => {
    const { w, s, t } = duel('mine_layer', 'dominion_wedge', { rules: weightless });
    // up and to the side
    t.x = 600;
    t.y = 1000;
    t.cloak = cloak;
    w.useAbility(s, 'secondary');
    run(w, 0.3);
    return w.projectiles[0].vy > 0;
  },
  'knife missile': (cloak) => {
    const { w, s, t } = duel('polite_disagreement', 'dominion_wedge');
    t.cloak = cloak;
    w.useAbility(s, 'primary');
    run(w, 0.3);
    return w.projectiles[0].launched;
  },
  'transporter charge': (cloak) => {
    const { w, s, t } = duel('ragnarok_ark', 'dominion_wedge');
    t.cloak = cloak;
    return w.useAbility(s, 'secondary');
  },
  fighter: (cloak) => {
    const { w, s, t } = duel('bastion_carrier', 'dominion_wedge');
    t.cloak = cloak;
    w.useAbility(s, 'secondary');
    run(w, 0.8);
    return w.projectiles.length > 0;
  },
};
for (const [name, wentForIt] of Object.entries(SEEKERS)) {
  test(`the ${name} goes for an enemy in plain sight, not a cloaked one`, () => {
    assert.equal(wentForIt(0), true, 'enemy in plain sight');
    assert.equal(wentForIt(5), false, 'enemy cloaked');
  });
}
