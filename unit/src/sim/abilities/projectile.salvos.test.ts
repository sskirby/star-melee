// Salvos and charged shots: volleys that follow one press, what ends them, and shots that are let go of.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ability } from '../../../support/helpers.ts';
import { weightless, byId, duel, run, withAbility, eventsOf, destroy, sendWorld } from '../arena.ts';
import type { Ship } from '../../../../src/sim/world/world.ts';
import type { Ability, Slot } from '../../../../src/config/types.ts';
import { damageShip } from '../../../../src/sim/ship/hull.ts';
import { applyStatus } from '../../../../src/sim/ship/status.ts';
import { hashWorld } from '../../../../src/sim/netstate.ts';
import { degrees, normAngle, radians } from '../../../../src/maths/angles.ts';

/** A Marlin that may have one shot out, and has: the enemy is far away, and there is energy for another. */
function oneShotOut() {
  const { w, s, t } = duel('red_marlin', 'dominion_wedge', {
    rules: weightless,
    aCfg: withAbility('red_marlin', 'primary', { maxActive: 1, lifetime: 9 }),
  });
  t.x = 2000;
  run(w, 0.2, [{ primary: true }]);
  run(w, 0.5, [{}]);
  assert.equal(w.projectiles.length, 1);
  s.energy = 10;
  return { w, s, t, out: w.projectiles[0] };
}

test('a charged shot is not started with all shots out', () => {
  const { w, s } = oneShotOut();
  w.step([{ primary: true }]);
  assert.equal(s.holdCharge, null);
  assert.ok(s.energy >= 10);
});

test('a charged shot already paid for is fired, though all shots are out again by then', () => {
  const { w, s, t, out } = oneShotOut();
  w.step([{ primary: true }]);
  w.step([{}]);
  out.owner = t; // subverted while the next one charges, and subverted back
  out.launcher = s;
  run(w, 0.2, [{ primary: true }]);
  assert.ok(s.holdCharge);
  out.owner = s;
  w.step([{}]);
  assert.equal(w.projectiles.length, 2);
});

/** A Kestrel pointed away from its enemy that has just tapped its gunpod, and the energy it had before. */
function tapped() {
  const { w, s } = duel('variable_kestrel', 'dominion_wedge', {
    aCfg: withAbility('variable_kestrel', 'primary', { jitter: degrees(0) }),
    rules: weightless,
  });
  const gun = ability(s.cfg, 'primary', 'projectile');
  s.angle = radians(Math.PI / 2); // away from the enemy
  const full = s.energy;
  w.step([{ primary: true }]);
  return { w, s, gun, full };
}
/** Turns left, the key up, until the salvo is over and a bit more. */
const turnThrough = ({ w, gun }: ReturnType<typeof tapped>) => {
  const { count, interval } = gun.salvo!;
  run(w, interval * (count + 2), [{ left: true }]);
};

test('a gunpod salvo is paid for with its first volley', () => {
  const { w, s, gun, full } = tapped();
  assert.equal(w.projectiles.length, 1);
  assert.equal(s.energy, full - gun.energyCost);
});

test('a gunpod salvo goes on after a tap until all its volleys are out', () => {
  const salvo = tapped();
  turnThrough(salvo);
  assert.equal(salvo.w.projectiles.length, salvo.gun.salvo!.count);
  assert.equal(salvo.s.salvo.primary, null);
});

test('each volley of a gunpod salvo goes where the nose points by then', () => {
  const salvo = tapped();
  turnThrough(salvo);
  const headings = salvo.w.projectiles.map((p) => normAngle(radians(p.angle - Math.PI / 2)));
  headings.slice(1).forEach((a, i) => assert.ok(a > headings[i], 'each volley is further round to the left'));
});

test("held fire leaves a full repeat between one salvo's last volley and the next salvo", () => {
  const { w, s } = duel('variable_kestrel', 'dominion_wedge', { rules: weightless });
  const { count, interval } = ability(s.cfg, 'primary', 'projectile').salvo!;
  const volleys: number[] = [];
  w.onEvent = (e) => {
    if (e.type === 'ability') volleys.push(w.time);
  };
  run(w, 0.7, [{ primary: true }]);
  assert.ok(volleys.length >= 2 * count, `${volleys.length} volleys`);
  volleys.slice(1).forEach((at, i) => {
    const gap = at - volleys[i],
      least = (i + 1) % count ? interval : w.repeatInterval.primary;
    assert.ok(
      gap > least - 1.01 * w.dt && gap < least + 1.01 * w.dt,
      `volley ${i + 1} came ${gap} s after the one before`,
    );
  });
});

/** A Kestrel pointed away from its enemy, with these changes to its gun and its second ability, and a count of the volleys each slot fires. */
function shooter(gun: object, secondary?: Ability) {
  const cfg = withAbility('variable_kestrel', 'primary', { energyCost: 1, ...gun });
  const { w, s, t } = duel('variable_kestrel', 'dominion_wedge', {
    aCfg: secondary ? { ...cfg, secondary } : cfg,
    rules: weightless,
  });
  s.angle = radians(Math.PI / 2);
  const volleys = (slot: Slot) => eventsOf(w, 'ability').filter((e) => e.id === s.id && e.slot === slot).length;
  return { w, s, t, volleys };
}
const five = { salvo: { count: 5, interval: 0.1 } };

type Shooter = ReturnType<typeof shooter>;
const thenPress = ({ w }: Shooter) => {
  w.step([{ secondary: true }]);
};
// Volleys so far apart that the cloak or the teleport is over before the next is due.
const slow = { salvo: { count: 3, interval: 0.55 } };
/** What happens after the first volley of a salvo, and how many volleys it then comes to. */
const SALVOS: [string, number, (b: Shooter) => void, object?, Ability?][] = [
  ['a salvo left alone fires all its five volleys', 5, () => {}],
  [
    'a shutdown ends a salvo for good',
    1,
    ({ w, s }) => {
      applyStatus(w, s, { kind: 'shutdown', duration: 1 }, '#ffffff');
    },
  ],
  [
    'a ship that blows up fires no more of its salvo',
    1,
    ({ w, s }) => {
      destroy(w, s);
      assert.equal(s.salvo.primary, null);
    },
  ],
  ['a cloak ends a salvo for good', 1, thenPress, five, byId('kharr_raptor').secondary],
  ['a teleport ends a salvo for good', 1, thenPress, five, byId('chrome_raider').secondary],
  [
    'a cloak that is off again has still ended the salvo',
    1,
    ({ w, s }) => {
      w.step([{ secondary: true }]);
      damageShip(w, s, 1);
      assert.equal(s.cloak, 0);
    },
    slow,
    byId('kharr_raptor').secondary,
  ],
  [
    'a teleport made at once has still ended the salvo',
    1,
    thenPress,
    slow,
    { ...byId('chrome_raider').secondary, spoolTime: 0 } as Ability,
  ],
  ['a beam that starts to charge ends a salvo for good', 1, thenPress, five, byId('dawnstar_battleship').secondary],
  // The shots are gone well before the salvo would be over.
  [
    'a salvo with all its shots out does not start up again when they are gone',
    2,
    () => {},
    { salvo: { count: 5, interval: 0.1 }, maxActive: 2, lifetime: 0.25 },
  ],
];
for (const [name, volleys, spoil, gun = five, secondary] of SALVOS) {
  test(name, () => {
    const b = shooter(gun, secondary);
    b.w.step([{ primary: true }]);
    spoil(b);
    run(b.w, 0.6);
    assert.equal(b.s.salvo.primary, null);
    assert.equal(b.volleys('primary'), volleys);
  });
}

test('a salvo that starts from a cloak goes on, as the shot takes the cloak off', () => {
  const { w, s } = duel('kharr_raptor', 'dominion_wedge', {
    aCfg: withAbility('kharr_raptor', 'primary', { ...five, count: 1 }),
  });
  s.cloak = 3;
  w.step([{ primary: true }]);
  assert.deepEqual([s.cloak, s.salvo.primary?.left], [0, 4]);
});

const chargedGun = {
  ...ability(byId('variable_kestrel'), 'primary', 'projectile'),
  ...five,
  energyCost: 1,
  holdCharge: { maxTime: 1, maxMultiplier: 2 },
};
for (const [what, id] of [
  ['a teleport', 'chrome_raider'],
  ['a charging beam', 'dawnstar_battleship'],
] as const) {
  test(`a charged salvo let go of during ${what} is one volley`, () => {
    const { w, volleys } = shooter(chargedGun, byId(id).secondary);
    w.step([{ primary: true }]);
    w.step([{ primary: true, secondary: true }]);
    run(w, 0.45);
    assert.equal(volleys('primary'), 1);
  });
}

const fromCloak = ability(byId('kharr_raptor'), 'secondary', 'cloak').firstShotMultiplier;

/** A Raptor whose charged shot, a salvo of `count`, has just been let go of with (or without) a cloak on. */
function letGo(cloaks: boolean, count = 1) {
  const aCfg = withAbility('kharr_raptor', 'primary', {
    ...five,
    count: 1,
    salvo: { count, interval: 0.1 },
    holdCharge: { maxTime: 1, maxMultiplier: 1 },
  });
  const { w, s } = duel('kharr_raptor', 'dominion_wedge', { aCfg });
  w.step([{ primary: true }]);
  w.step([{ primary: true, secondary: cloaks }]);
  assert.equal(s.cloak > 0, cloaks);
  w.step([{}]);
  return { w, s };
}

test('a charged shot let go of under a cloak ends it', () => {
  const { s } = letGo(true);
  assert.deepEqual([s.cloak, s.salvo.primary?.left ?? 0], [0, 0]);
});

test('a charged shot let go of under a cloak hits as hard as any first shot from a cloak', () => {
  const damage = (cloaks: boolean) => {
    const { w, s } = letGo(cloaks);
    assert.deepEqual([s.cloak, s.salvo.primary?.left ?? 0], [0, 0]);
    return w.projectiles[0].damage;
  };
  assert.equal(damage(true), damage(false) * fromCloak);
});

test('a charged shot let go of under a cloak goes on as a salvo', () => {
  const { s } = letGo(true, 5);
  assert.deepEqual([s.cloak, s.salvo.primary?.left ?? 0], [0, 4]);
});

/** A Raptor charging a shot, begun under a cloak (or not). */
function charging(cloaked: boolean) {
  const aCfg = withAbility('kharr_raptor', 'primary', { holdCharge: { maxTime: 1, maxMultiplier: 1 } });
  const { w, s } = duel('kharr_raptor', 'dominion_wedge', { aCfg });
  w.step([{ secondary: cloaked }]);
  w.step([{ primary: true }]);
  assert.equal(s.cloak > 0, cloaked);
  return { w, s };
}

test('a charged shot begun under a cloak keeps it on until it is let go of', () => {
  const { w, s } = charging(true);
  w.step([{}]);
  assert.equal(s.cloak, 0);
});

test('a charged shot begun under a cloak hits as hard as any first shot from a cloak', () => {
  const damage = (cloaked: boolean) => {
    const { w, s } = charging(cloaked);
    w.step([{}]);
    assert.equal(s.cloak, 0);
    return w.projectiles[0].damage;
  };
  assert.equal(damage(true), damage(false) * fromCloak);
});

test('a held beam ends a cloak as any attack does', () => {
  const { w, s } = duel('kharr_raptor', 'dominion_wedge', {
    aCfg: withAbility('kharr_raptor', 'primary', ability(byId('zealot_lantern'), 'secondary', 'channel')),
  });
  w.step([{ secondary: true }]);
  assert.ok(s.cloak > 0);
  w.step([{ primary: true }]);
  assert.ok(s.channel);
  assert.equal(s.cloak, 0);
});

const beamedGun = { ...five, spawnAt: 'enemy', range: 400, holdCharge: { maxTime: 1, maxMultiplier: 2 } };

test('a charged shot that is beamed in is fired at an enemy in range that it can see', () => {
  const { w } = shooter(beamedGun);
  w.step([{ primary: true }]);
  w.step([{}]);
  assert.equal(w.projectiles.length, 1);
});

const HIDES: [string, (t: Ship) => void][] = [
  [
    'cloaked',
    (t) => {
      t.cloak = 5;
    },
  ],
  [
    'too far',
    (t) => {
      t.x += 1000;
    },
  ],
];
for (const [what, hide] of HIDES) {
  test(`a charged shot that is beamed in is not started at an enemy that is ${what}, and costs nothing`, () => {
    const { w, s, t } = shooter(beamedGun);
    hide(t);
    const { energy } = s;
    w.step([{ primary: true }]);
    assert.deepEqual([s.holdCharge, s.energy], [null, energy]);
  });

  test(`a charged shot that is beamed in is lost when the enemy is ${what} as it is let go`, () => {
    const { w, s, t } = shooter(beamedGun);
    w.step([{ primary: true }]);
    assert.ok(s.holdCharge);
    hide(t);
    w.step([{}]);
    assert.deepEqual([s.holdCharge, w.projectiles.length], [null, 0]);
  });
}

const ARRIVALS: [string, number, (t: Ship) => void][] = [
  ['all arrive while the enemy stays in sight', 5, () => {}],
  [
    'stop once the enemy has left their range',
    1,
    (t) => {
      t.x += 1000;
    },
  ],
  [
    'stop once the enemy has cloaked',
    1,
    (t) => {
      t.cloak = 5;
    },
  ],
];
for (const [what, arrive, spoil] of ARRIVALS) {
  test(`shots beamed in one after another ${what}`, () => {
    const { w, t, volleys } = shooter({ ...five, spawnAt: 'enemy', range: 400 });
    w.step([{ primary: true }]);
    spoil(t);
    run(w, 0.6);
    assert.equal(volleys('primary'), arrive);
  });
}

const tenVolleys = {
  ...ability(byId('variable_kestrel'), 'primary', 'projectile'),
  energyCost: 1,
  salvo: { count: 10, interval: 0.1 },
};

test('each slot has a salvo of its own', () => {
  const { w, volleys } = shooter(five, tenVolleys);
  run(w, 0.95, [{ primary: true, secondary: true }]);
  assert.deepEqual([volleys('primary'), volleys('secondary')], [10, 10]);
});

test("letting go of a charged shot leaves the other slot's salvo alone", () => {
  const { w, volleys } = shooter({ ...five, holdCharge: { maxTime: 1, maxMultiplier: 2 } }, tenVolleys);
  w.step([{ primary: true }]);
  w.step([{ primary: true, secondary: true }]);
  run(w, 1.2);
  assert.deepEqual([volleys('primary'), volleys('secondary')], [5, 10]);
});

test('a world saved in the middle of a salvo goes on the same once loaded', () => {
  const { w, s } = shooter(five),
    copy = shooter(five).w;
  run(w, 0.25, [{ primary: true }]);
  assert.ok(s.salvo.primary);
  sendWorld(w, copy);
  for (const world of [w, copy]) run(world, 0.4);
  assert.equal(hashWorld(copy), hashWorld(w));
  assert.equal(copy.projectiles.length, w.projectiles.length);
});
