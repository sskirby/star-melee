// Knife missiles: they circle their ship in evenly spaced places, and strike out at an enemy that comes close.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ability, near } from '../../../support/helpers.ts';
import { weightless, byId, duel, run, withAbility, crewLost, useAgain } from '../arena.ts';
import { newestShot } from './projectile.set-up.ts';
import type { Fight } from '../../../../src/sim/fight.ts';
import type { Asteroid, Projectile, Ship } from '../../../../src/sim/world/entities.ts';
import type { ProjectileAbility, Slot } from '../../../../src/config/types.ts';
import { subvertProjectile } from '../../../../src/sim/abilities/area.ts';
import { spawnProjectile } from '../../../../src/sim/projectile/projectile.ts';
import { degrees, normAngle, radians, toDegrees } from '../../../../src/maths/angles.ts';

/** Puts the enemy far beyond the reach of any knife. */
const takeOutOfReach = (t: Ship) => {
  t.x = 2300;
  t.y = -1200;
};

/** A Polite Disagreement that has thrown three knives, its enemy far away. */
function threeKnives() {
  const { w, s, t } = duel('polite_disagreement', 'dominion_wedge');
  const ab = ability(s.cfg, 'primary', 'projectile');
  t.x = 2000; // far away
  for (let i = 0; i < 3; i++) {
    w.step([{ primary: true }]);
    run(w, 0.2);
  }
  run(w, 0.5);
  assert.equal(w.projectiles.length, 3);
  return { w, s, t, ab };
}

test('knife missiles circle the ship while no enemy is near', () => {
  const { w, s, ab } = threeKnives();
  for (const k of w.projectiles) near(w.arena.distance(k, s), ab.orbit!.radius, 1, 'circling');
});

test('knife missiles strike when an enemy comes close', () => {
  const { w, t, ab } = threeKnives();
  t.x = 250;
  run(w, 0.1);
  assert.ok(w.projectiles.every((k) => k.launched));
  run(w, 1.5);
  assert.ok(crewLost(t) >= ab.damage * 2);
});

/** The gaps between neighbouring knives round the ship, in degrees. */
const knifeGaps = (w: Fight) => {
  const at = w.projectiles
    .filter((p) => p.alive && !p.launched)
    .map((p) => (toDegrees(p.theta) + 360) % 360)
    .sort((a, b) => a - b);
  return at.map((a, i) => (at[(i + 1) % at.length] - a + 360) % 360);
};
const evenlySpaced = (gaps: number[], places: number) => {
  assert.equal(gaps.length, places);
  for (const g of gaps) near(g, 360 / places, 0.01, `gaps ${gaps.map((x) => x.toFixed(1))}`);
};

/** Holds the key down long enough to fill every place round the ship, with energy to spare. */
const keepThrowing = (w: Fight, s: Ship) => {
  for (let i = 0; i < 1.5 / w.dt; i++) {
    s.energy = s.cfg.energy.max;
    w.step([{ primary: true }]);
  }
};

test('knife missiles fired by holding the key take up evenly spaced places round the ship', () => {
  const { w, s, t } = duel('polite_disagreement', 'dominion_wedge', { rules: weightless });
  const places = ability(s.cfg, 'primary', 'projectile').maxActive!;
  t.x = 2000; // far away
  keepThrowing(w, s);
  evenlySpaced(knifeGaps(w), places);
});

test('a new knife missile takes the place of one that is gone, not one that is taken', () => {
  const { w, s, t } = duel('polite_disagreement', 'dominion_wedge', { rules: weightless });
  const places = ability(s.cfg, 'primary', 'projectile').maxActive!;
  t.x = 2000;
  keepThrowing(w, s);
  for (const gone of [[0], [2], [1, 4], [0, 1, 5]]) {
    const knives = w.projectiles.filter((p) => p.alive);
    for (const k of gone) knives[k].alive = false;
    w.step([{}]);
    assert.equal(w.projectiles.length, places - gone.length);
    s.angle = radians(s.angle + 1); // where the ship points now makes no difference
    keepThrowing(w, s);
    evenlySpaced(knifeGaps(w), places);
  }
});

const knives = ability(byId('polite_disagreement'), 'primary', 'projectile'),
  max = knives.maxActive!;

/** Knives in both slots, the secondary's changed a little, and a way to throw all of one slot's. */
const bothSlots = (change: Partial<ProjectileAbility> = {}) => {
  const { w, s, t } = duel('polite_disagreement', 'dominion_wedge', {
    rules: weightless,
    aCfg: withAbility('polite_disagreement', 'secondary', { ...knives, ...change }),
  });
  t.x = 2000;
  const throwAll = (slot: Slot) => {
    while (w.projectiles.length < 40 && useAgain(w, s, slot));
  };
  /** Each knife's place round the ship, in degrees from the first one's. */
  const places = () => w.projectiles.map((p) => Math.round(toDegrees(normAngle(p.theta - w.projectiles[0].theta))));
  return { w, throwAll, places };
};

test('knives from both slots share the places on one circle', () => {
  const { w, throwAll } = bothSlots();
  throwAll('primary');
  evenlySpaced(knifeGaps(w), max); // on its own, a slot has the circle to itself
  throwAll('secondary');
  evenlySpaced(knifeGaps(w), max * 2);
});

test('knives from slots with different limits still take no place twice', () => {
  const { throwAll, places } = bothSlots({ maxActive: 2 });
  throwAll('secondary');
  throwAll('primary');
  assert.equal(new Set(places()).size, max + 2);
});

/**
 * Knives with these limits for the two slots, thrown one at a time in this order: 1 and 2 throw from a slot, x loses
 * the first knife, y the last.
 */
function thrownInTurn(limits: readonly [number, number], order: string) {
  const { w, s, t } = duel('polite_disagreement', 'dominion_wedge', {
    rules: weightless,
    aCfg: {
      ...byId('polite_disagreement'),
      primary: { ...knives, maxActive: limits[0] },
      secondary: { ...knives, maxActive: limits[1] },
    },
  });
  t.x = 2000;
  for (const act of order) {
    s.energy = s.cfg.energy.max;
    s.cd.primary = s.cd.secondary = 0;
    if (act === 'x') w.projectiles.shift();
    else if (act === 'y') w.projectiles.pop();
    else assert.ok(w.useAbility(s, act === '1' ? 'primary' : 'secondary'));
  }
  return w;
}

test('knives spaced for one slot go between the places of both', () => {
  for (const [limits, order] of [
    [[4, 5], '1111x222221'],
    [[3, 6], '22222y22111'],
  ] as const) {
    const w = thrownInTurn(limits, order);
    assert.ok(Math.min(...knifeGaps(w)) > 5, `limits ${limits}: gaps ${knifeGaps(w).map(Math.round)}`);
  }
});

const OWN_CIRCLES = {
  wider: { ...knives.orbit!, radius: knives.orbit!.radius + 30 },
  faster: { ...knives.orbit!, degPerSecond: degrees(knives.orbit!.degPerSecond + 40) },
};
for (const [what, orbit] of Object.entries(OWN_CIRCLES)) {
  test(`knives that circle ${what} keep their own places, from behind the ship`, () => {
    const { throwAll, places } = bothSlots({ orbit });
    throwAll('primary');
    throwAll('secondary');
    const at = places();
    assert.deepEqual(at.slice(0, max), at.slice(max), 'each circle starts behind the ship');
  });
}

/** The place round the ship that a knife takes, thrown after `setUp`. */
const nextPlace = (setUp: (w: Fight) => void = () => {}) => {
  const { w, s, t } = duel('polite_disagreement', 'polite_disagreement', { rules: weightless });
  t.x = 2000;
  setUp(w);
  s.angle = radians(1);
  const before = w.projectiles.length;
  w.useAbility(s, 'primary');
  assert.equal(w.projectiles.length, before + 1);
  return newestShot(w).theta;
};

test('the first knife missile goes behind the ship', () => {
  near(nextPlace(), 1 + Math.PI, 1e-9, 'its place');
});

test('a new knife missile ignores knives that struck out', () => {
  const place = nextPlace((w) => {
    w.useAbility(w.ships[0], 'primary');
    w.projectiles[0].launched = true;
    w.ships[0].cd.primary = 0;
  });
  assert.equal(place, nextPlace());
});

test("a new knife missile ignores the other ship's knives", () => {
  const place = nextPlace((w) => {
    w.useAbility(w.ships[1], 'primary');
  });
  assert.equal(place, nextPlace());
});

test('with no maxActive there are six places for knife missiles', () => {
  const { w, s, t } = duel('polite_disagreement', 'dominion_wedge', {
    rules: weightless,
    aCfg: withAbility('polite_disagreement', 'primary', { maxActive: undefined }),
  });
  t.x = 2000;
  for (let i = 0; i < 12; i++) {
    useAgain(w, s, 'primary');
    if (i === 5) evenlySpaced(knifeGaps(w), 6);
  }
  const at = w.projectiles.map((p) => Math.round(toDegrees(radians(p.theta - w.projectiles[0].theta))) % 360);
  assert.deepEqual(at, [0, 60, 120, 180, 240, 300, 0, 60, 120, 180, 240, 300], 'the seventh and on double up in turn');
});

/** Checks that the knife is still there with this long left of its time, and gone just after it. */
const lastsFor = (w: Fight, knife: Projectile, seconds: number) => {
  run(w, seconds - 0.1);
  assert.ok(knife.alive);
  run(w, 0.2);
  assert.equal(knife.alive, false);
};

test('a knife missile that breaks off has its strike time to find its mark', () => {
  const { w, s, t } = duel('polite_disagreement', 'dominion_wedge');
  const strikeTime = ability(s.cfg, 'primary', 'projectile').orbit!.strikeTime!;
  w.useAbility(s, 'primary');
  w.step([{}]);
  const knife = w.projectiles[0];
  assert.ok(knife.launched);
  takeOutOfReach(t);
  lastsFor(w, knife, strikeTime);
});

test('a knife missile lives no longer than its lifetime from when it was thrown, however late it breaks off', () => {
  const { w, s, t } = duel('polite_disagreement', 'dominion_wedge', { rules: weightless });
  const { lifetime, orbit } = ability(s.cfg, 'primary', 'projectile');
  const left = 1;
  assert.ok(left < orbit!.strikeTime!);
  takeOutOfReach(t);
  w.useAbility(s, 'primary');
  const knife = w.projectiles[0];
  run(w, lifetime - left);
  assert.ok(knife.alive && !knife.launched, 'still circling');
  t.x = s.x + orbit!.strikeRange - orbit!.radius;
  t.y = s.y;
  w.step([{}]);
  assert.ok(knife.launched);
  takeOutOfReach(t);
  lastsFor(w, knife, left);
});

test('a knife missile with no lifetime still has only its strike time once it breaks off', () => {
  const { w, s, t } = duel('polite_disagreement', 'dominion_wedge', {
    rules: weightless,
    aCfg: withAbility('polite_disagreement', 'primary', { lifetime: 0 }),
  });
  const { strikeTime } = ability(s.cfg, 'primary', 'projectile').orbit!;
  takeOutOfReach(t);
  w.useAbility(s, 'primary');
  const knife = w.projectiles[0];
  run(w, 20);
  assert.ok(knife.alive && !knife.launched, 'still circling');
  t.x = 300;
  t.y = s.y;
  w.step([{}]);
  assert.ok(knife.launched);
  takeOutOfReach(t);
  lastsFor(w, knife, strikeTime!);
});

test('a knife missile with no lifetime has none again once an effector turns it round in mid-strike', () => {
  const { w, s, t } = duel('polite_disagreement', 'polite_disagreement', {
    rules: weightless,
    aCfg: withAbility('polite_disagreement', 'primary', { lifetime: 0 }),
  });
  t.x = s.x + 300;
  t.y = s.y;
  w.useAbility(s, 'primary');
  const knife = w.projectiles[0];
  w.step([{}]);
  assert.ok(knife.launched && knife.lifetime);
  subvertProjectile(w, t, knife, ability(t.cfg, 'secondary', 'area'));
  assert.equal(knife.owner, t);
  assert.equal(knife.lifetime, 0);
});

/** Puts an asteroid, or a missile or a mine of the enemy's that can be shot down, where the knife is. */
function putInWay(
  w: Fight,
  enemy: Ship,
  knife: Projectile,
  what: 'asteroid' | 'missile' | 'mine',
): Asteroid | Projectile {
  const at = { x: knife.x, y: knife.y, vx: 0, vy: 0 };
  if (what === 'asteroid') return w.spawnAsteroid({ ...at, r: 34 });
  const ab = {
    damage: 1,
    radius: 6,
    lifetime: 5,
    mass: 0,
    gravity: false,
    color: '#ffffff',
    look: 'missile' as const,
    shootable: true,
    ...(what === 'mine' ? { triggerRadius: 20 } : {}),
  };
  return spawnProjectile(w, enemy, { ...at, angle: radians(0), speed: 0, ab });
}

for (const launched of [false, true])
  for (const what of ['asteroid', 'missile', 'mine'] as const) {
    test(`a ${launched ? 'striking' : 'circling'} knife missile is used up on one ${what}`, () => {
      const { w, s, t } = duel('polite_disagreement', 'dominion_wedge', { rules: weightless });
      takeOutOfReach(t);
      w.useAbility(s, 'primary');
      w.step([{}]);
      const knife = w.projectiles[0];
      knife.launched = launched;
      const other = putInWay(w, t, knife, what);
      const hp = other.kind === 'asteroid' ? other.hp : 0;
      w.step([{}]);
      assert.equal(knife.alive, false);
      if (other.kind === 'asteroid') assert.ok(other.hp < hp);
      else assert.equal(other.alive, false);
    });
  }
