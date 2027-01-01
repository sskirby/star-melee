// How computer pilots go for power-ups (src/ai/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { weightless, byId, config, game } from '../sim/arena.ts';
import { spawnPowerUp } from '../../../src/sim/power-ups.ts';
import { AIPilot } from '../../../src/ai/ai.ts';
import { thrown } from '../sim/claw.set-up.ts';
import { World } from '../../../src/sim/sim.ts';
import { ability } from '../../support/helpers.ts';
import { radians } from '../../../src/maths/angles.ts';
import type { PowerUpKind } from '../../../src/config/types.ts';
import { withPowerUps } from '../sim/power-ups.set-up.ts';

test('no pilot goes after a power-up that hangs on a claw', () => {
  const { w, s, t, claw } = thrown();
  const p = spawnPowerUp(w, weightless.powerUps.kinds.find((k) => k.seconds)!)!;
  Object.assign(p, { presence: 1, x: claw.x + 60, y: claw.y, vx: 0, vy: 0 });
  Object.assign(t, { x: s.x + 200, y: s.y + 150 });
  const fetching = () => new AIPilot(w, t).powerUpToFetch();
  assert.ok(fetching(), 'loose, it is worth having');
  p.held = { by: claw.id, side: s.side, x: 0, y: 0 };
  assert.equal(fetching(), null);
});

const cfg = config.powerUps;
/** The shipped kind that has this effect. */
const kind = (effect: keyof PowerUpKind): PowerUpKind => cfg.kinds.find((k) => k[effect])!;

/** The pilot at rest beside the central body, facing up, with the enemy far off to its left and a power-up 250 to its right: what it presses. */
function pilotBy(what: PowerUpKind, setup: (w: World) => void = () => {}) {
  const w = new World(withPowerUps(weightless), [byId('red_marlin'), byId('bastion_carrier')], { seed: 2 }),
    [s, t] = w.ships;
  Object.assign(s, { x: 0, y: 700, vx: 0, vy: 0, angle: radians(Math.PI / 2) });
  Object.assign(t, { x: -1200, y: 700, vx: 0, vy: 0 });
  const p = spawnPowerUp(w, what)!;
  Object.assign(p, { x: 250, y: 700, vx: 0, vy: 0, presence: 1 });
  setup(w);
  return new AIPilot(w, s).think();
}
const damageBoost = kind('damageMultiplier'),
  energy: PowerUpKind = { ...kind('energyShare'), seconds: undefined },
  crew = kind('crewShare');
const charge = (w: World) => {
  const ab = ability(byId('dawnstar_battleship'), 'secondary', 'beam');
  w.ships[0].charging = { ab, slot: 'secondary', t: 0.5 };
};
const sweep = (w: World) => {
  charge(w);
  w.ships[0].sweep = { ab: w.ships[0].charging!.ab, t: 0, hit: new Set(), mult: 1 };
  w.ships[0].charging = null;
};
const lanceLeft = (t: number) => (w: World) => {
  const ab = ability(byId('veiled_crescent'), 'primary', 'beam');
  w.ships[0].charging = { ab, slot: 'primary', t };
};
const enemyAt = (x: number) => (w: World) => {
  w.ships[1].x = -500;
  w.powerUps[0].x = x;
};
const low = (vy: number) => (w: World) => {
  Object.assign(w.ships[0], { y: 300, vy });
  w.powerUps[0].y = 300;
};
// The nose is between the two: the power-up is to its right, the enemy to its left.
const race =
  (x: number, y: number) =>
  ({ ships: [s, t], powerUps: [p] }: World) => {
    s.angle = radians(0.15);
    p.x = 700;
    Object.assign(t, { x, y });
  };

/** What the pilot does, and whether it then turns right, to the power-up (or else left, to the enemy). */
const FETCHES: [string, PowerUpKind, ((w: World) => void) | undefined, boolean][] = [
  ['turns to a power-up it can use, not to the enemy', damageBoost, undefined, true],
  ['does not leave a fight at close range for a power-up', damageBoost, enemyAt(500), false],
  ['takes a power-up at hand even in a fight at close range', damageBoost, enemyAt(80), true],
  // A beam goes where the nose points.
  ['does not turn to a power-up while it charges a beam', damageBoost, charge, false],
  ['does not turn to a power-up while it charges a lance', damageBoost, lanceLeft(0.2), false],
  ['turns to a power-up while it holds a charged lance, which can wait', damageBoost, lanceLeft(0), true],
  ['does not turn to a power-up while it sweeps a beam', damageBoost, sweep, false],
  ['leaves energy alone with a full battery', energy, undefined, false],
  [
    'fetches energy with an empty battery',
    energy,
    (w) => {
      w.ships[0].energy = 0;
    },
    true,
  ],
  ['leaves crew alone with a full ship', crew, undefined, false],
  [
    'fetches crew for a ship short of them',
    crew,
    (w) => {
      w.ships[0].crew = 4;
    },
    true,
  ],
  [
    'leaves a power-up that will be gone',
    damageBoost,
    (w) => {
      w.powerUps[0].t = 0.2;
    },
    false,
  ],
  ['fetches a power-up low over the central body', damageBoost, low(0), true],
  ['races the enemy for a power-up that the enemy is far from', damageBoost, race(1400, 1120), true],
  ['leaves a power-up that the enemy is beside, and sure to have first', damageBoost, race(650, 900), false],
  [
    'does not wait beside a power-up that is still arriving',
    damageBoost,
    (w) => {
      w.powerUps[0].presence = 0;
    },
    false,
  ],
];
for (const [what, gift, setup, fetches] of FETCHES) {
  test(`the computer pilot ${what}`, () => assert.equal(pilotBy(gift, setup)[fetches ? 'right' : 'left'], true));
}

test('the computer pilot leaves a power-up when it is about to fall into the central body', () => {
  assert.equal(pilotBy(damageBoost, low(-200)).right, false);
});

test('computer pilots take most of their power-ups on purpose, and seldom fall in doing it', () => {
  let taken = 0,
    fell = 0;
  const rules = withPowerUps(game, { interval: cfg.firstInterval }); // more of them than the game has, to have enough to count
  for (let seed = 1; seed <= 24; seed++) {
    const w = new World(rules, [byId('red_marlin'), byId('tomb_scythe')], { seed });
    const pilots = w.ships.map((s) => new AIPilot(w, s));
    while (!w.over && w.time < 60) {
      w.step(pilots.map((p) => p.update()));
      for (const e of w.drainEvents()) if (e.type === 'powerUp' && e.phase === 'taken') taken++;
    }
    fell += w.ships.filter((s) => s.crashedInto?.what === 'centralBody').length;
  }
  assert.ok(taken >= 15, `${taken} taken`);
  assert.ok(fell <= 3, `${fell} fell`);
});
