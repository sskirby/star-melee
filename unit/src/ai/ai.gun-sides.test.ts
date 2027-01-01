// How the computer pilot flies a ship whose guns point backwards or to the sides.
import {
  both,
  decide,
  drifting,
  enemyAt,
  enemyDrifting,
  enemyRising,
  energy,
  facing,
  falling,
  powerUpAt,
  scene,
  shieldKind,
  think,
  type Setup,
} from './ai.set-up.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { byId, withAbility } from '../sim/arena.ts';
import { AIPilot } from '../../../src/ai/ai.ts';
import { ability } from '../../support/helpers.ts';
import { type Input, type ShipConfig } from '../../../src/config/types.ts';
import { degrees } from '../../../src/maths/angles.ts';

/** How far the enemy is and how far round from our nose, how fast we drift at it, and whether the Hulk then turns and burns. */
const HULK: [string, Setup[], boolean, boolean][] = [
  ['flies nose first at a distant enemy', [enemyAt(700)], false, true],
  ['does not burn away from a distant enemy behind it, but turns', [enemyAt(700, 180)], true, false],
  ['holds still with its tail to a near enemy', [enemyAt(200, 180)], false, false],
  ['turns its tail to a near enemy ahead', [enemyAt(200)], true, false],
  // Turning round takes it 2.25 seconds: at 150 a second it starts some 340 before its fighting distance of 220.
  ['turns round in time as it arrives at an enemy', [enemyAt(500), drifting(150)], true, false],
  ['flies on while it is still too soon to turn round', [enemyAt(620), drifting(150)], false, true],
];

/** A power-up that shields, this far above us. */
const shieldPowerUpAbove =
  (gap: number): Setup =>
  ({ w, s }) => {
    powerUpAt(w, shieldKind(w), { x: s.x, y: s.y + gap }, { r: 12 });
  };

/** An enemy at rest this far off and `side` degrees to the left, and which way the Dreadnought turns. */
type Keys = { left: boolean; right: boolean; thrust: boolean };
const BURNING_LEFT: Keys = { left: true, right: false, thrust: true },
  BURNING_RIGHT: Keys = { left: false, right: true, thrust: true },
  BURNING_AHEAD: Keys = { left: false, right: false, thrust: true };

const BROADSIDE: [string, number, number, Keys][] = [
  ['is side-on to an enemy beyond the reach of its broadside, on its left', 900, 90, BURNING_LEFT],
  ['leans in at an enemy beyond reach', 900, 60, BURNING_AHEAD],
  ['turns back when it leans in too far', 900, 45, BURNING_RIGHT],
  ['is side-on to an enemy beyond reach, with its other deck', 900, -90, BURNING_RIGHT],
  ['leans in at an enemy beyond reach on its right', 900, -60, BURNING_AHEAD],
  ['stays side-on to an enemy within reach', 600, 90, BURNING_AHEAD],
  ['turns side-on to an enemy within reach', 600, 60, BURNING_RIGHT],
  ['is side-on, ready to fire, to an enemy just past where it fires', 630, 90, BURNING_AHEAD],
];

for (const [what, setup, turns, thrust] of HULK) {
  test(`the computer Ravager Hulk, whose gun points backwards, ${what}`, () => {
    const { left, right, thrust: burns } = decide(both(...setup), byId('ravager_hulk'));
    assert.deepEqual({ turns: left || right, thrust: burns }, { turns, thrust });
  });
}

test('the computer Ravager Hulk keeps its tail to an enemy that charges at it', () => {
  const charged = both(enemyAt(500, 180), enemyDrifting(200));
  assert.deepEqual(
    [decide(charged, byId('ravager_hulk')).left, decide(charged, byId('ravager_hulk')).right],
    [false, false],
  );
  const waiting = decide(enemyAt(500, 180), byId('ravager_hulk'));
  assert.ok(waiting.left || waiting.right, 'one that waits, it turns to');
});

/** The pilot of a Ravager Hulk, and the way it turns with its nose this many degrees from the enemy, flying at it at this speed. */
function hulkPilot() {
  const at = scene(byId('ravager_hulk')),
    pilot = new AIPilot(at.w, at.s);
  const turns = (deg: number, vx: number) => {
    facing(deg)(at);
    at.s.vx = vx;
    const { left, right } = pilot.think();
    return { left, right };
  };
  return { ...at, pilot, turns };
}
const LEFT = { left: true, right: false },
  RIGHT = { left: false, right: true };

test('the computer Ravager Hulk flies nose first at an enemy that it is not nearing', () => {
  const { turns } = hulkPilot();
  assert.deepEqual(turns(40, 0), RIGHT);
});

test('the computer Ravager Hulk finishes turning its gun to an enemy, even if they stop nearing each other half-way', () => {
  const { turns } = hulkPilot();
  assert.deepEqual(turns(10, 150), LEFT, 'time to turn round');
  assert.deepEqual(turns(40, 0), LEFT, 'and on it goes');
});

test('the computer Ravager Hulk does not go on with a turn that it has no memory of', () => {
  const { w, s, pilot, turns } = hulkPilot();
  assert.deepEqual(turns(10, 150), LEFT, 'it begins to turn round');
  pilot.remember(new AIPilot(w, s).memory());
  assert.deepEqual(turns(40, 0), RIGHT);
});

test('the computer Ravager Hulk can begin a turn again that it has no memory of', () => {
  const { w, s, pilot, turns } = hulkPilot();
  assert.deepEqual(turns(10, 150), LEFT, 'it begins to turn round');
  pilot.remember(new AIPilot(w, s).memory());
  assert.deepEqual(turns(40, 0), RIGHT, 'forgotten');
  assert.deepEqual(turns(10, 150), LEFT);
});

test('the computer Ravager Hulk may fly nose first again once it has been round', () => {
  const { turns } = hulkPilot();
  assert.deepEqual(turns(10, 150), LEFT, 'it begins to turn round');
  turns(180, 0);
  assert.deepEqual(turns(140, 0), RIGHT);
});

test('the computer Ravager Hulk forgets a turn that something else interrupted', () => {
  const interrupted = (interrupt: Setup) => {
    const at = scene(byId('ravager_hulk')),
      pilot = new AIPilot(at.w, at.s);
    enemyAt(200)(at);
    pilot.think();
    assert.equal(pilot.gunFirst, true);
    interrupt(at);
    pilot.think();
    return pilot.gunFirst;
  };
  assert.equal(
    interrupted(() => {}),
    true,
  );
  assert.equal(interrupted(falling(0)), false, 'by a fall');
  assert.equal(interrupted(shieldPowerUpAbove(100)), false, 'by a power-up to fetch');
});

const burns = (cfg: ShipConfig, setup: Setup) => decide(setup, cfg).thrust;

test('with a gun that points backwards, the computer counts on its turn rate as it is now', () => {
  const hulk = byId('ravager_hulk'),
    arriving = both(enemyAt(500), drifting(150));
  const quick: Setup = ({ s }) => {
    s.buff = {
      ab: { ...ability(byId('basilica_dreadnought'), 'secondary', 'buff'), ramDamage: 0, turnMultiplier: 3 },
      t: 5,
    };
  };
  assert.deepEqual([burns(hulk, arriving), burns(hulk, both(arriving, quick))], [false, true]);
});

test('with a gun that points backwards, the computer closes in even if it cannot turn', () => {
  const rigid = { ...byId('ravager_hulk'), turnRate: degrees(0) };
  assert.equal(burns(rigid, enemyAt(700)), true);
  const stuck = scene(rigid),
    pilot = new AIPilot(stuck.w, stuck.s);
  enemyAt(200)(stuck);
  pilot.think();
  both(enemyAt(700), drifting(50))(stuck);
  assert.equal(pilot.think().thrust, true, 'and even after being near');
});

test('with a gun that points a little backwards, the computer stops burning when it is time to turn it to the enemy', () => {
  const slanting = scene(withAbility('ravager_hulk', 'primary', { sides: [degrees(100)] }));
  both(enemyAt(320, 35), drifting(100), enemyDrifting(-100))(slanting); // the nose is near enough to them to burn, and to where it is turning
  assert.deepEqual([think(slanting).thrust, think(slanting).right], [false, true]);
});

test('a ship with a gun that points backwards aims its storm, which does not, ahead of an enemy beyond the reach of the gun', () => {
  const at = scene({ ...byId('psion_arbiter'), primary: byId('ravager_hulk').primary });
  both(enemyAt(600), enemyRising(200), facing(12))(at);
  assert.equal(think(at).left, true);
});

for (const [what, distance, side, does] of BROADSIDE) {
  test(`the computer Basilica Dreadnought ${what}`, () => {
    const { left, right, thrust } = decide(both(enemyAt(distance, side), energy(5)), byId('basilica_dreadnought'));
    assert.deepEqual({ left, right, thrust }, does);
  });
}

/** The pilot of this ship flies for 10 seconds, with an enemy at rest 700 away on this side: how near it came, and how far off it ended. */
function closingIn(ship: string, side: number) {
  const { w, s, t } = scene(byId(ship));
  s.x = -600; // the enemy stays out of the slingshot zone, and in one piece
  enemyAt(700, side)({ w, s, t });
  const pilot = new AIPilot(w, s);
  let nearest = Infinity;
  for (let i = 0; i < 10 / w.dt; i++) {
    w.step([pilot.update(), NO_KEYS]);
    nearest = Math.min(nearest, w.arena.distance(s, t));
  }
  assert.ok(t.alive, 'there is an enemy to stay near');
  return { nearest, last: w.arena.distance(s, t) };
}

const NO_KEYS: Input = { thrust: false, left: false, right: false, primary: false, secondary: false };

test('the computer Ravager Hulk, whose gun points backwards, closes in on an enemy that waits for it', () => {
  const { nearest } = closingIn('ravager_hulk', 180);
  assert.ok(nearest < 220, `no nearer than ${nearest.toFixed(0)}`);
});

// The Basilica starts side-on, its guns lined up but out of reach, and is there to fire them: it can't stop, so it only has to stay near.
for (const [where, side] of [
  ['on its left', 90],
  ['on its right', -90],
] as const) {
  test(`the computer Basilica Dreadnought closes in on an enemy that waits for it ${where}, and stays near`, () => {
    const { nearest, last } = closingIn('basilica_dreadnought', side);
    assert.ok(nearest < 650, `no nearer than ${nearest.toFixed(0)}`);
    assert.ok(last < 800, `it ended ${last.toFixed(0)} away`);
  });
}
