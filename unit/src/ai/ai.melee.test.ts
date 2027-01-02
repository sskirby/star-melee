// What the computer pilot does with more than one enemy about.
import { Fight } from '../../../src/sim/fight.ts';
import { type Ship } from '../../../src/sim/world/world.ts';
import { type Input } from '../../../src/config/types.ts';
import { exact } from './ai.set-up.ts';
import { byId, put, seated, withAbility } from '../sim/arena.ts';
import { fromDegrees, radians } from '../../../src/maths/angles.ts';
import { AIPilot } from '../../../src/ai/ai.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OURS, type Side, THEIRS } from '../../../src/sim/world/sides.ts';

/** What it does with an enemy that can do it no harm (yet) `distance` to its right, and another ship just further off, behind it, with its nose on it. */
function withASecondEnemy(
  id: string,
  near: string,
  distance: number,
  second: string,
  setup: (other: Ship, near: Ship, s: Ship, w: Fight) => void = () => {},
): Input {
  const w = new Fight(exact, [byId(id), byId(near), byId(second)], { seed: 2 }),
    [s, t, other] = w.ships;
  w.time = 10;
  put(s, 0, 1100, { angle: radians(0) });
  put(t, distance, 1100, { angle: radians(0) });
  put(other, -distance - 1, 1100, { angle: radians(0) });
  setup(other, t, s, w);
  return new AIPilot(w, s).think();
}

type SecondEnemy = Parameters<typeof withASecondEnemy>[4];

const LEFT = radians(Math.PI);

const behindTheOther: SecondEnemy = (other) => {
  Object.assign(other, { x: 600, angle: LEFT });
};

const pointsAway: SecondEnemy = (other) => {
  other.angle = LEFT;
};

/** The enemy thrown at and how far off it is, the second enemy and where, and whether the pilot throws its nova. */
const NOVAS: [string, string, number, string, SecondEnemy | undefined, boolean][] = [
  [
    'does not throw a nova that another enemy would shoot down beside it',
    'dominion_wedge',
    420,
    'dominion_wedge',
    undefined,
    false,
  ],
  ['throws a nova past an enemy whose guns point away', 'dominion_wedge', 420, 'dominion_wedge', pointsAway, true],
  [
    'throws a nova with a second enemy too far off to matter',
    'dominion_wedge',
    420,
    'dominion_wedge',
    (other) => {
      other.x = -1800;
    },
    true,
  ],
  [
    'does not throw a nova within reach of a gun beyond the target',
    'dominion_wedge',
    420,
    'teardrop_probe',
    behindTheOther,
    false,
  ],
  [
    'throws a nova that the gun beyond the target does not reach',
    'dominion_wedge',
    420,
    'umbral_weaver',
    behindTheOther,
    true,
  ],
  // The one it throws at may fly on toward the nova.
  [
    'counts the gun of the one it throws at from a little out of reach',
    'ravager_hulk',
    450,
    'dominion_wedge',
    pointsAway,
    false,
  ],
  [
    'throws a nova at an enemy a little out of reach whose gun points away',
    'ravager_hulk',
    450,
    'dominion_wedge',
    (other, near) => {
      other.angle = LEFT;
      near.angle = radians(Math.PI / 2);
    },
    true,
  ],
];

/** A ship `id` at (0, 1100) facing right, and the others: which ship, on which side, how far off and how many degrees round from its nose. */
function crowd(id: string, ...others: { id: string; side: Side; at: number; degreesOff: number }[]) {
  const w = new Fight(
    exact,
    seated([byId(id), ...others.map((o) => byId(o.id))], { sides: [OURS, ...others.map((o) => o.side)] }),
    { seed: 2 },
  );
  w.time = 10;
  const [s, ...rest] = w.ships;
  put(s, 0, 1100, { angle: radians(0) });
  rest.forEach((o, i) => {
    w.arena.placeFrom(o, s, fromDegrees(others[i].degreesOff), others[i].at);
    o.vx = o.vy = 0;
  });
  return { w, s, rest };
}

test('in a melee the computer pilot shields against a beam of any enemy it can see, not only of the nearest', () => {
  const shields = (setup?: SecondEnemy) =>
    withASecondEnemy('tomb_scythe', 'dominion_wedge', 400, 'ragnarok_ark', setup).secondary;
  assert.equal(shields(), true);
  assert.equal(
    shields((other) => {
      other.angle = LEFT;
    }),
    false,
    'turned away',
  );
  assert.equal(
    shields((other) => {
      other.cloak = 5;
    }),
    false,
    'cloaked, and too far off to notice',
  );
  assert.equal(
    shields((other) => {
      other.alive = false;
    }),
    false,
    'a wreck',
  );
  assert.equal(
    shields((other, _, s) => {
      other.side = s.side;
    }),
    false,
    'an ally',
  );
});

test('in a melee the computer pilot does not shield against a beam that another ship blocks', () => {
  const shields = (setup: SecondEnemy) =>
    withASecondEnemy('tomb_scythe', 'dominion_wedge', 210, 'ragnarok_ark', (other, near, s, w) => {
      Object.assign(other, { x: 420, angle: LEFT });
      setup!(other, near, s, w);
    }).secondary;
  assert.equal(
    shields(() => {}),
    false,
  );
  assert.equal(
    shields((_, near) => {
      near.y += 200;
    }),
    true,
    'out of its way',
  );
  assert.equal(
    shields((other, near) => {
      near.side = other.side;
    }),
    true,
    'its own ally, which it passes',
  );
  assert.equal(
    shields((other) => {
      other.cfg = withAbility('ragnarok_ark', 'primary', { pierces: true });
    }),
    true,
    'one that goes through',
  );
  assert.equal(
    shields((_, near) => {
      near.cfg = byId('iron_swarm');
      near.r = near.cfg.radius;
    }),
    true,
    'a ship so small that the beam can hit ours past it',
  );
});

test('in a melee the computer pilot uses its evasive field against the beam of any enemy, too', () => {
  const evades = (setup?: SecondEnemy) =>
    withASecondEnemy('wraithsong_corsair', 'dominion_wedge', 400, 'ragnarok_ark', setup).secondary;
  assert.equal(evades(), true);
  assert.equal(
    evades((other) => {
      other.angle = LEFT;
    }),
    false,
    'turned away',
  );
});

for (const [what, target, distance, second, setup, throws] of NOVAS) {
  test(`in a melee the computer pilot ${what}`, () => {
    assert.equal(withASecondEnemy('nova_ascendant', target, distance, second, setup).secondary, throws);
  });
}

test('the computer judges a beam that tracks by the shield of the ship it would track, not of the nearest', () => {
  const burns = (shielded: number) => {
    const { w, s, rest } = crowd(
      'concord_explorer',
      { id: 'dominion_wedge', side: THEIRS, at: 200, degreesOff: 80 },
      { id: 'dominion_wedge', side: THEIRS, at: 300, degreesOff: 5 },
    );
    rest[shielded].shield = 3;
    return new AIPilot(w, s).think().primary;
  };
  assert.deepEqual([burns(0), burns(1)], [true, false]);
});

test('the computer does not shield against a beam that tracks somebody else', () => {
  const shields = (friendAt: number) => {
    const {
      w,
      rest: [scythe],
    } = crowd(
      'concord_explorer',
      { id: 'tomb_scythe', side: THEIRS, at: 300, degreesOff: 14 },
      { id: 'dominion_wedge', side: THEIRS, at: friendAt, degreesOff: -14 },
    );
    return new AIPilot(w, scythe).think().secondary;
  };
  assert.deepEqual([shields(200), shields(500)], [false, true]);
});
