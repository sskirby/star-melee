// How computer pilots go for power-ups (src/ai/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { weightless, byId, config, game, put } from '../sim/arena.ts';
import { enemyAt, limpetsOn, powerUpAt, scene, shieldKind, type Setup } from './ai.set-up.ts';
import { AIPilot } from '../../../src/ai/ai.ts';
import { thrown } from '../sim/claw/claw.set-up.ts';
import { Fight } from '../../../src/sim/fight.ts';
import { ability } from '../../support/helpers.ts';
import { radians } from '../../../src/maths/angles.ts';
import type { PowerUpKind } from '../../../src/config/types.ts';
import { withPowerUps } from '../sim/hazards/power-up.set-up.ts';

test('no pilot goes after a power-up that hangs on a claw', () => {
  const { w, s, t, claw } = thrown();
  const p = powerUpAt(w, weightless.powerUps.kinds.find((k) => k.seconds)!, { x: claw.x + 60, y: claw.y });
  Object.assign(t, { x: s.x + 200, y: s.y + 150 });
  const fetching = () => new AIPilot(w, t).powerUpToFetch();
  assert.ok(fetching(), 'loose, it is worth having');
  p.held = { by: claw.id, side: s.side, x: 0, y: 0 };
  assert.equal(fetching(), null);
});

const cfg = config.powerUps;
/** The shipped kind that has this effect. */
const kind = (effect: keyof PowerUpKind): PowerUpKind => cfg.kinds.find((k) => k[effect])!;

type Change = (w: Fight) => void;

/** The pilot at rest beside the central body, facing up, with the enemy far off to its left and a power-up 250 to its right: what it presses. */
function pilotBy(what: PowerUpKind, change: Change = () => {}) {
  const w = new Fight(withPowerUps(weightless), [byId('red_marlin'), byId('bastion_carrier')], { seed: 2 }),
    [s, t] = w.ships;
  put(s, 0, 700, { angle: radians(Math.PI / 2) });
  put(t, -1200, 700);
  powerUpAt(w, what, { x: 250, y: 700 });
  change(w);
  return new AIPilot(w, s).think();
}

const damageBoost = kind('damageMultiplier'),
  energy: PowerUpKind = { ...kind('energyShare'), seconds: undefined },
  crew = kind('crewShare');

const chargingBeam: Change = (w) => {
  const ab = ability(byId('dawnstar_battleship'), 'secondary', 'beam');
  w.ships[0].charging = { ab, slot: 'secondary', t: 0.5 };
};

const sweepingBeam: Change = (w) => {
  chargingBeam(w);
  w.ships[0].sweep = { ab: w.ships[0].charging!.ab, t: 0, hit: new Set(), mult: 1 };
  w.ships[0].charging = null;
};

/** Its lance has this long left to charge. */
const lanceLeft =
  (t: number): Change =>
  (w) => {
    const ab = ability(byId('veiled_crescent'), 'primary', 'beam');
    w.ships[0].charging = { ab, slot: 'primary', t };
  };

/** The enemy comes near, and the power-up is this far along. */
const atCloseRange =
  (x: number): Change =>
  (w) => {
    w.ships[1].x = -500;
    w.powerUps[0].x = x;
  };

/** We and the power-up are low over the central body, sinking this fast (or, if positive, rising). */
const low =
  (vy: number): Change =>
  (w) => {
    Object.assign(w.ships[0], { y: 300, vy });
    w.powerUps[0].y = 300;
  };

/** The power-up is further off, and the enemy here. Our nose is between the two: the power-up to its right, the enemy to its left. */
const racingEnemyAt =
  (x: number, y: number): Change =>
  ({ ships: [s, t], powerUps: [p] }) => {
    s.angle = radians(0.15);
    p.x = 700;
    Object.assign(t, { x, y });
  };

const emptyBattery: Change = (w) => {
  w.ships[0].energy = 0;
};

const shortOfCrew: Change = (w) => {
  w.ships[0].crew = 4;
};

const soonGone: Change = (w) => {
  w.powerUps[0].t = 0.2;
};

const stillArriving: Change = (w) => {
  w.powerUps[0].presence = 0;
};

/** What the pilot does, and the way it then turns: right is to the power-up, left to the enemy. */
const FETCHES: [string, PowerUpKind, Change | undefined, 'left' | 'right'][] = [
  ['turns to a power-up it can use, not to the enemy', damageBoost, undefined, 'right'],
  ['does not leave a fight at close range for a power-up', damageBoost, atCloseRange(500), 'left'],
  ['takes a power-up at hand even in a fight at close range', damageBoost, atCloseRange(80), 'right'],
  // A beam goes where the nose points.
  ['does not turn to a power-up while it charges a beam', damageBoost, chargingBeam, 'left'],
  ['does not turn to a power-up while it charges a lance', damageBoost, lanceLeft(0.2), 'left'],
  ['turns to a power-up while it holds a charged lance, which can wait', damageBoost, lanceLeft(0), 'right'],
  ['does not turn to a power-up while it sweeps a beam', damageBoost, sweepingBeam, 'left'],
  ['leaves energy alone with a full battery', energy, undefined, 'left'],
  ['fetches energy with an empty battery', energy, emptyBattery, 'right'],
  ['leaves crew alone with a full ship', crew, undefined, 'left'],
  ['fetches crew for a ship short of them', crew, shortOfCrew, 'right'],
  ['leaves a power-up that will be gone', damageBoost, soonGone, 'left'],
  ['fetches a power-up low over the central body', damageBoost, low(0), 'right'],
  ['races the enemy for a power-up that the enemy is far from', damageBoost, racingEnemyAt(1400, 1120), 'right'],
  ['leaves a power-up that the enemy is beside, and sure to have first', damageBoost, racingEnemyAt(650, 900), 'left'],
  ['does not wait beside a power-up that is still arriving', damageBoost, stillArriving, 'left'],
];

for (const [what, gift, change, turns] of FETCHES) {
  test(`the computer pilot ${what}`, () => assert.equal(pilotBy(gift, change)[turns], true));
}

test('the computer pilot leaves a power-up when it is about to fall into the central body', () => {
  assert.equal(pilotBy(damageBoost, low(-200)).right, false);
});

/** 24 fights of up to a minute between computer pilots, with more power-ups than the game has, to have enough to count. */
function fightsWithPowerUps() {
  let taken = 0,
    fell = 0;
  const rules = withPowerUps(game, { interval: cfg.firstInterval });
  for (let seed = 1; seed <= 24; seed++) {
    const w = new Fight(rules, [byId('red_marlin'), byId('tomb_scythe')], { seed });
    const pilots = w.ships.map((s) => new AIPilot(w, s));
    while (!w.over && w.time < 60) {
      w.step(pilots.map((p) => p.update()));
      for (const e of w.drainEvents()) if (e.type === 'powerUp' && e.phase === 'taken') taken++;
    }
    fell += w.ships.filter((s) => s.crashedInto?.what === 'centralBody').length;
  }
  return { taken, fell };
}

// (One test for what those fights show, as flying them takes seconds.)
test('computer pilots take most of their power-ups on purpose, and seldom fall in doing it', () => {
  const { taken, fell } = fightsWithPowerUps();
  assert.ok(taken >= 15, `${taken} taken`);
  assert.ok(fell <= 3, `${fell} fell`);
});

test('the computer races an enemy to a power-up by the speed that one has left', () => {
  const goes = (setup: Setup) => {
    const at = scene(byId('starwing_brawler')),
      { w, s, t } = at;
    enemyAt(700)(at);
    setup(at);
    powerUpAt(w, shieldKind(w), w.arena.pointFrom(s, w.arena.bearing(s, t), 580), { r: 12 });
    return new AIPilot(w, s).powerUpToFetch() !== null;
  };
  assert.deepEqual([goes(() => {}), goes(limpetsOn(5))], [false, true]);
});
