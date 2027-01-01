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
const BROADSIDE: [string, number, number, string][] = [
  ['is side-on to an enemy beyond the reach of its broadside, on its left', 900, 90, 'left, burning'],
  ['leans in at an enemy beyond reach', 900, 60, 'neither, burning'],
  ['turns back when it leans in too far', 900, 45, 'right, burning'],
  ['is side-on to an enemy beyond reach, with its other deck', 900, -90, 'right, burning'],
  ['leans in at an enemy beyond reach on its right', 900, -60, 'neither, burning'],
  ['stays side-on to an enemy within reach', 600, 90, 'neither, burning'],
  ['turns side-on to an enemy within reach', 600, 60, 'right, burning'],
  ['is side-on, ready to fire, to an enemy just past where it fires', 630, 90, 'neither, burning'],
];

for (const [what, setup, turns, thrust] of HULK) {
  test(`the computer Ravager Hulk, whose gun points backwards, ${what}`, () => {
    const { left, right, thrust: burns } = decide(both(...setup), 'ravager_hulk');
    assert.deepEqual({ turns: left || right, thrust: burns }, { turns, thrust });
  });
}

test('the computer Ravager Hulk keeps its tail to an enemy that charges at it', () => {
  const charged = both(enemyAt(500, 180), enemyDrifting(200));
  assert.deepEqual([decide(charged, 'ravager_hulk').left, decide(charged, 'ravager_hulk').right], [false, false]);
  const waiting = decide(enemyAt(500, 180), 'ravager_hulk');
  assert.ok(waiting.left || waiting.right, 'one that waits, it turns to');
});

test('the computer Ravager Hulk finishes turning its gun to an enemy, even if they stop nearing each other half-way', () => {
  const { w, s, t } = scene(byId('ravager_hulk')),
    pilot = new AIPilot(w, s);
  const turns = (deg: number, vx: number) => {
    facing(deg)({ w, s, t });
    s.vx = vx;
    const { left, right } = pilot.think();
    return left ? 'left' : right ? 'right' : 'neither';
  };
  assert.equal(turns(10, 150), 'left', 'time to turn round');
  assert.equal(turns(40, 0), 'left', 'and on it goes');
  pilot.remember(new AIPilot(w, s).memory());
  assert.equal(turns(40, 0), 'right', 'a pilot that had not begun flies there nose first');
  assert.equal(turns(10, 150), 'left');
  turns(180, 0);
  assert.equal(turns(140, 0), 'right', 'once it has been round, it may fly there again');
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
    const { left, right, thrust } = decide(both(enemyAt(distance, side), energy(5)), 'basilica_dreadnought');
    assert.equal(`${left ? 'left' : right ? 'right' : 'neither'}${thrust ? ', burning' : ''}`, does);
  });
}

test('a computer ship whose guns point backwards or sideways closes in on an enemy that waits for it', () => {
  const none: Input = { thrust: false, left: false, right: false, primary: false, secondary: false };
  // The Basilica starts side-on, its guns lined up but out of reach, and is there to fire them: it can't stop, so it only has to stay near.
  for (const [ship, side, near, end] of [
    ['ravager_hulk', 180, 220, Infinity],
    ['basilica_dreadnought', 90, 650, 800],
    ['basilica_dreadnought', -90, 650, 800],
  ] as const) {
    const { w, s, t } = scene(byId(ship));
    s.x = -600; // the enemy stays out of the slingshot zone, and in one piece
    enemyAt(700, side)({ w, s, t });
    const pilot = new AIPilot(w, s);
    let nearest = Infinity;
    for (let i = 0; i < 10 / w.dt; i++) {
      w.step([pilot.update(), none]);
      nearest = Math.min(nearest, w.arena.distance(s, t));
    }
    const last = w.arena.distance(s, t);
    assert.ok(t.alive, 'there is an enemy to stay near');
    assert.ok(nearest < near, `${ship} at ${side} came no nearer than ${nearest.toFixed(0)}`);
    assert.ok(last < end, `${ship} at ${side} ended ${last.toFixed(0)} away`);
  }
});
