// Players who bring several ships: the next one comes through a gate once one is lost (src/sim/gates/gates.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Fight } from '../../../../src/sim/fight.ts';
import { framed } from '../../../../src/sim/world/framing.ts';
import { hashWorld, loadWorld, saveWorld, type WorldState } from '../../../../src/sim/netstate.ts';
import { CLOSING_SECONDS, isOut, swapShip } from '../../../../src/sim/gates/gates.ts';
import { afflict } from '../../../../src/sim/projectile/hits.ts';
import { spawnProjectile } from '../../../../src/sim/projectile/projectile.ts';
import { normAngle, radians } from '../../../../src/maths/angles.ts';
import { courseOf, speedOf } from '../../../../src/sim/space/motion.ts';
import type { Point } from '../../../../src/sim/space/motion.ts';
import type { Ship } from '../../../../src/sim/world/entities.ts';
import { ability, near, wire } from '../../../support/helpers.ts';
import { byId, calm, config, eventsOf, put, run, sendWorld, ships, until, weightless, seated, lose } from '../arena.ts';
import { four, MARLIN, RAIDER, TALON } from './gates.set-up.ts';
import { open as openSingularity } from '../field/singularity.set-up.ts';
import { OURS, ownSide, THEIRS } from '../../../../src/sim/world/sides.ts';
import { shipNumber } from '../../../../src/sim/world/seats.ts';

const { waitSeconds, openSeconds, topSpeedFraction, guardSeconds } = config.match.gate;

/** Plays on until the next ship in this seat has come through its gate, with no keys pressed. Returns that ship. */
function arrival(w: Fight, seat: number): Ship {
  const lost = w.ships[seat];
  until(w, () => w.ships[seat] !== lost, 8, []);
  return w.ships[seat];
}

/** How far a ship's nose is from pointing at this, in radians. */
const noseOff = (w: Fight, s: Ship, at: Point) => normAngle(s.angle - w.arena.bearing(s, at));

/** How far a ship's nose is turned from the way straight out from the central body, in radians. */
const turnedFromOutward = (w: Fight, s: Ship) => normAngle(s.angle - w.arena.bearing(w.centralBody, s));

/** Player 2 has lost a ship, and the gate for the next one has just opened. */
function gateOpen() {
  const w = four(),
    lost = w.ships[1];
  lose(w, 1);
  run(w, waitSeconds - openSeconds + 0.05);
  const [gate] = w.gates;
  return { w, lost, gate, x: gate.x, y: gate.y };
}
/** The same once the next ship has come through it. */
function shotOut() {
  const one = gateOpen();
  return { ...one, s: arrival(one.w, 1) };
}

test('a player who loses a ship sees a gate open for the next one a while later', () => {
  const w = four(),
    lost = w.ships[1];
  lose(w, 1);
  run(w, waitSeconds - openSeconds - 0.05);
  assert.deepEqual([w.gates.length, w.ships[1]], [0, lost]);
  run(w, 0.1);
  assert.deepEqual([w.gates.length, w.gates[0].player], [1, 1]);
});

test('the next ship comes through its gate only once everyone has seen that open', () => {
  const { w, lost } = gateOpen();
  run(w, openSeconds - 0.1);
  assert.equal(w.ships[1], lost);
  arrival(w, 1);
  near(w.time, waitSeconds, 0.03, 'when it came');
});

test("the player's next ship comes out of the gate, fresh", () => {
  const { s, x, y } = shotOut();
  assert.deepEqual(
    [s.x, s.y, s.cfg, s.nth, s.player, s.side, s.alive, s.crew],
    [x, y, MARLIN, 1, 1, ownSide(shipNumber(1)), true, MARLIN.crew],
  );
});

test('a ship shoots out of its gate facing the nearest enemy', () => {
  const { w, s } = shotOut();
  near(noseOff(w, s, w.enemyOf(s)!), 0, 1e-9);
});

test('a ship shoots out of its gate fast, the way it faces', () => {
  const { s } = shotOut();
  near(speedOf(s), MARLIN.maxSpeed * topSpeedFraction, 1e-9, 'speed');
  near(normAngle(courseOf(s) - s.angle), 0, 1e-9, 'course off the nose');
});

test('a gate stays where it was once the ship is through, and closes', () => {
  const { w, gate, x, y } = shotOut();
  run(w, CLOSING_SECONDS / 2);
  assert.deepEqual([w.gates.length, gate.x, gate.y], [1, x, y]);
  run(w, CLOSING_SECONDS);
  assert.equal(w.gates.length, 0);
});

/** Rules under which a ship comes out of its gate at this share of its top speed. */
const comingOutAt = (share: number) => ({
  ...weightless,
  match: { ...weightless.match, gate: { ...weightless.match.gate, topSpeedFraction: share } },
});

for (const share of [0.5, 1.2, 0])
  test(`each ship comes out of its gate at ${share} of its own top speed, if a mod sets that`, () => {
    const [slow, fast] = ['stasis_warden', 'grid_lightjet'].map(byId);
    assert.notEqual(slow.maxSpeed, fast.maxSpeed);
    const w = four([[slow], [fast], [MARLIN], [MARLIN]], comingOutAt(share));
    lose(w, 0);
    lose(w, 1);
    arrival(w, 0);
    for (const s of w.ships.slice(0, 2)) near(speedOf(s), s.cfg.maxSpeed * share, 1e-9, s.cfg.id);
  });

test('everyone is told when a ship shoots out of its gate', () => {
  const w = four();
  lose(w, 1);
  run(w, waitSeconds - 0.1);
  assert.equal(eventsOf(w, 'gate').length, 0);
  const [{ x, y }] = w.gates;
  run(w, 1);
  assert.deepEqual(eventsOf(w, 'gate'), [{ type: 'gate', player: 1, x, y }]);
});

/** Leaves a ship with no energy, corroding, and its systems shut down. */
function cripple(s: Ship): void {
  Object.assign(s, { energy: 0, dots: [{ damage: 1, left: 9, interval: 1, next: 1, color: '#fff' }] });
  s.status.shutdown = 99;
}

test('its keys fly the new ship, and nothing the lost one had is left on it', () => {
  const w = four();
  cripple(w.ships[0]);
  lose(w, 0);
  run(w, waitSeconds + 0.05);
  const [s] = w.ships,
    { angle } = s;
  assert.deepEqual([s.energy, s.dots, s.status.shutdown], [MARLIN.energy.max, [], 0]);
  run(w, 0.2, [{ left: true }]);
  assert.ok(normAngle(s.angle - angle) > 0.1);
});

test('a key that is held through the wait has not been pressed for the new ship', () => {
  const w = four([[byId('variable_kestrel')], [], [], []]),
    held = [{ secondary: true }];
  run(w, 0.1, held);
  lose(w, 0);
  run(w, waitSeconds + 0.3, held);
  assert.deepEqual([w.ships[0].alive, w.ships[0].mode], [true, 0]);
  run(w, 0.1);
  run(w, 0.1, held);
  assert.equal(w.ships[0].mode, 1, 'pressed again');
});

/** One against one, both with a ship to come, and the first ship lost. */
function duelWithSpares() {
  const w = new Fight(weightless, seated([TALON, RAIDER], { reserves: [[MARLIN], [MARLIN]] }), { seed: 3 });
  lose(w, 0);
  return w;
}

const NOBODY_TO_SEE = [
  {
    enemy: 'cloaked',
    // (To turn to it would give it away.)
    hide: (w: Fight) => {
      w.ships[1].cloak = 99;
    },
  },
  {
    enemy: 'lost too',
    hide: (w: Fight) => {
      run(w, 0.5);
      lose(w, 1);
    },
  },
];
for (const { enemy, hide } of NOBODY_TO_SEE)
  test(`with the only enemy ${enemy}, a new ship flies round the central body, not into it`, () => {
    const w = duelWithSpares();
    hide(w);
    near(turnedFromOutward(w, arrival(w, 0)), Math.PI / 2, 1e-9);
  });

test('of two ships that arrive together, each comes out at the other', () => {
  const w = duelWithSpares();
  lose(w, 1);
  arrival(w, 0);
  const [a, b] = w.ships;
  near(noseOff(w, a, b), 0, 1e-9, 'the first');
  near(noseOff(w, b, a), 0, 1e-9, 'the second');
});

/** Plays the number of steps that a gate takes to open, with no keys pressed. */
function whileAGateOpens(w: Fight): void {
  for (let i = 0; i < Math.round(openSeconds / w.dt); i++) w.step([]);
}

// (Seeds with which it came out right in their way: with the ship in a seat before or after the gate's, and with two that turn to each other.)
for (const [seed, first, second] of [
  [144, [0], 1],
  [637, [1], 0],
  [1824, [0, 2], 1],
] as const)
  test(`a gate that opens as other ships arrive keeps away from where those are going (seed ${seed})`, () => {
    const w = four(undefined, weightless, { seed });
    for (const seat of first) lose(w, seat);
    whileAGateOpens(w);
    lose(w, second);
    const s = arrival(w, first[0]),
      opened = w.gates.find((g) => g.player === second)!;
    assert.ok(w.arena.distance(opened, { x: s.x + s.vx, y: s.y + s.vy }) > 450);
  });

test('a ship lost again as its gate still closes waits as long for the next', () => {
  const w = four([[MARLIN, TALON], [], [], []]);
  lose(w, 0);
  run(w, waitSeconds + 0.1);
  assert.equal(w.gates.length, 1);
  lose(w, 0);
  run(w, waitSeconds - 0.1);
  assert.equal(w.ships[0].alive, false);
  run(w, 0.2);
  assert.deepEqual([w.ships[0].alive, w.ships[0].cfg], [true, TALON]);
});

/** How far it is from here to the nearest ship. */
const roomAt = (w: Fight, at: Point) => Math.min(...w.ships.filter((s) => s.alive).map((s) => w.arena.distance(at, s)));

/** The most room that any place has which is far enough from the central body for a gate. */
function mostRoom(w: Fight): number {
  let most = 0;
  for (let u = 0; u < 1; u += 0.02)
    for (let v = 0; v < 1; v += 0.02) {
      const at = w.arena.pointAt(u, v);
      if (w.arena.distance(at, w.centralBody) > w.centralBody.r + 330) most = Math.max(most, roomAt(w, at));
    }
  return most;
}

test('with nowhere clear left, the gate opens at the place furthest from the other ships', () => {
  const small = { ...weightless, arena: { ...weightless.arena, width: 1200, height: 900 } },
    w = four(undefined, small);
  lose(w, 1);
  put(w.ships[0], 0, 440);
  put(w.ships[1], 0, 0);
  put(w.ships[2], 590, 0);
  put(w.ships[3], 590, 440);
  run(w, waitSeconds - openSeconds + 0.05);
  const [gate] = w.gates;
  assert.ok(gate && w.arena.distance(gate, w.centralBody) > w.centralBody.r + 300);
  const most = mostRoom(w);
  assert.ok(most < 500, 'nowhere is clear');
  assert.ok(roomAt(w, gate) > most * 0.9, `${roomAt(w, gate)} from the nearest ship, of ${most}`);
});

test('in an arena too small to keep away from the central body the gate still opens outside it', () => {
  const w = four(undefined, { ...weightless, arena: { ...weightless.arena, width: 500, height: 500 } });
  lose(w, 0);
  run(w, waitSeconds - openSeconds + 0.05);
  assert.ok(w.arena.distance(w.gates[0], w.centralBody) > w.centralBody.r + w.gates[0].r);
});

test("where it opens hangs only on the match and the ship: a guest's guess at the fight has it in the same place", () => {
  const [a, b] = [four(), four()];
  b.rng(); // (its random numbers have gone another way)
  for (const w of [a, b]) {
    lose(w, 2);
    run(w, waitSeconds - openSeconds + 0.1);
  }
  assert.deepEqual([a.gates[0].x, a.gates[0].y], [b.gates[0].x, b.gates[0].y]);
});

/** A new ship of player 1 that has just come through its gate. */
function arrived(w = four()) {
  lose(w, 0);
  run(w, waitSeconds + 0.05);
  return { w, s: w.ships[0] };
}

test("a new ship can't be hurt for a moment", () => {
  const { w, s } = arrived();
  run(w, guardSeconds - 0.15);
  w.damageShip(s, 3);
  assert.equal(s.crew, s.crewMax);
  run(w, 0.15);
  w.damageShip(s, 3);
  assert.equal(s.crew, s.crewMax - 3);
});

test("an ability that a new ship hasn't the energy for leaves it unhurt still", () => {
  const { w, s } = arrived();
  s.energy = 0;
  w.useAbility(s, 'secondary');
  w.damageShip(s, 3);
  assert.equal(s.crew, s.crewMax);
});

test('a new ship can be hurt once it uses an ability', () => {
  const { w, s } = arrived();
  w.useAbility(s, 'secondary');
  w.damageShip(s, 3);
  assert.equal(s.crew, s.crewMax - 3);
});

/** A new Zealot Lantern that has just come through its gate, and a shot of another ship's that corrodes. */
function arrivedLantern() {
  const { w, s } = arrived(four([[byId('zealot_lantern')], [], [], []]));
  const shot = spawnProjectile(w, w.ships[1], {
    x: 0,
    y: 900,
    angle: radians(0),
    ab: ability(TALON, 'secondary', 'projectile'),
  });
  shot.corrode = { damage: 1, ticks: 3, interval: 1 };
  return { w, s, shot };
}

test('holding a beam ends the moment in which a new ship cannot be hurt', () => {
  const { w, s } = arrivedLantern();
  run(w, 0.05, [{ secondary: true }]);
  assert.deepEqual([!!s.channel, s.arriving], [true, 0]);
});

test("corrosion doesn't stick to a new ship until that moment is over", () => {
  const { w, s, shot } = arrivedLantern();
  afflict(w, shot, s);
  assert.equal(s.dots.length, 0);
  assert.ok(s.arriving > 0);
  run(w, 0.05, [{ secondary: true }]);
  afflict(w, shot, s);
  assert.equal(s.dots.length, 1);
});

test("a player's next ship fights for the same side", () => {
  const w = four(undefined, weightless, { sides: [OURS, OURS, THEIRS, THEIRS] });
  lose(w, 1);
  lose(w, 2);
  run(w, waitSeconds + 0.1);
  assert.deepEqual(
    w.ships.map((s) => [s.nth, s.side]),
    [
      [0, OURS],
      [1, OURS],
      [1, THEIRS],
      [0, THEIRS],
    ],
  );
});

/** One against three, with only the one having a second ship, and the first just lost. */
function lostWithASpare() {
  const w = four([[MARLIN], [], [], []], weightless, { sides: [OURS, THEIRS, THEIRS, THEIRS] });
  lose(w, 0);
  return w;
}
/** The same once the second has come through its gate. */
function oneAgainstThree() {
  const w = lostWithASpare();
  run(w, waitSeconds + 0.1);
  return w;
}

test('a side with a ship still to come is not out', () => {
  const w = lostWithASpare();
  assert.deepEqual(w.sidesLeft(), [OURS, THEIRS]);
  run(w, waitSeconds + 0.1);
  assert.equal(w.endTimer, null);
});

test('a player with no more ships gets no gate, and their side fights on with its others', () => {
  const w = oneAgainstThree();
  lose(w, 1);
  lose(w, 2);
  run(w, 5);
  assert.deepEqual([w.gates.length, w.endTimer], [0, null]);
});

test('a side is out once its last ship is lost', () => {
  const w = oneAgainstThree();
  lose(w, 0);
  run(w, w.game.match.endDelay + 0.1);
  assert.deepEqual([w.over, w.winner], [true, THEIRS]);
});

/** A fight just won while the gate for another of the winners' ships was open, with how far that had got. */
function wonWithAGateOpen() {
  const w = four([[MARLIN], [MARLIN], [], []], weightless, { sides: [OURS, THEIRS, THEIRS, THEIRS] });
  lose(w, 0);
  run(w, waitSeconds + 0.1);
  lose(w, 1);
  run(w, waitSeconds - 0.5);
  const opening = w.gates.find((g) => g.t > 0)!,
    { t } = opening;
  lose(w, 0);
  run(w, 0.1);
  return { w, opening, t };
}

/** The ids of what the camera holds in view. */
const inView = (w: Fight) => framed(w).map((f) => f.id);

test('an open gate goes back to closed when the fight is over', () => {
  const { opening, t } = wonWithAGateOpen();
  assert.ok(opening.t > t);
});

test('the camera lets go of a gate that was open when the fight was won', () => {
  const { w, opening } = wonWithAGateOpen();
  assert.ok(!inView(w).includes(opening.id));
});

test('nobody comes through a gate after the fight is over', () => {
  const { w } = wonWithAGateOpen();
  run(w, 5);
  assert.deepEqual([w.over, w.winner, w.ships[1].alive, w.gates.length], [true, THEIRS, false, 0]);
});

test('without more ships, a fight is what it was', () => {
  const w = new Fight(calm, [TALON, RAIDER], { seed: 1 });
  lose(w, 1);
  run(w, 0.02);
  assert.equal(w.endTimer !== null, true);
  run(w, 5);
  assert.deepEqual([w.gates, w.ships[1].alive, w.winner], [[], false, ownSide(shipNumber(0))]);
});

/** A shot of `owner`'s that hangs where it is for half a minute, homing on nobody. */
const lingeringShot = (w: Fight, owner: Ship) =>
  spawnProjectile(w, owner, {
    x: 0,
    y: 900,
    angle: radians(0),
    ab: { ...ability(TALON, 'secondary', 'projectile'), homing: undefined, speed: 0, lifetime: 30 },
  });

test('a shot outlives the ship that fired it, in a copy of the world too', () => {
  const w = four(),
    [owner] = w.ships,
    shot = lingeringShot(w, owner);
  lose(w, 0);
  run(w, waitSeconds + 0.1);
  assert.ok(shot.alive && !w.ships.includes(owner));
  const other = four();
  sendWorld(w, other);
  assert.deepEqual(
    [other.projectiles[0].owner.id, other.projectiles[0].owner.cfg, other.ships[0].cfg],
    [owner.id, TALON, MARLIN],
  );
});

/** A fight that is saved with a gate opening in it, and a way to load that after changing something in it. */
function savedWithAGate() {
  const w = four();
  lose(w, 0);
  run(w, waitSeconds - 0.5);
  const saved = saveWorld(w);
  return (change: (s: WorldState) => void) => {
    const s = wire(saved);
    change(s);
    loadWorld(four(), s);
  };
}

test('a saved world with a gate opening in it loads', () => {
  const load = savedWithAGate();
  assert.doesNotThrow(() => load(() => {}));
});

for (const nth of [2, -1, 'length', 0.5, undefined])
  test(`a saved world with a ship that nobody brought is refused (ship ${nth} of its fleet)`, () => {
    const load = savedWithAGate();
    assert.throws(
      () =>
        load((s) => {
          s.ships[1].nth = nth;
        }),
      /a ship nobody brought/,
    );
  });

for (const player of [4, -1, 'length'])
  test(`a saved world with a gate for nobody is refused (player ${player})`, () => {
    const load = savedWithAGate();
    assert.throws(
      () =>
        load((s) => {
          s.gates[0].player = player;
        }),
      /a gate for nobody/,
    );
  });

test('a saved world without its list of gates is refused', () => {
  const load = savedWithAGate();
  assert.throws(
    () =>
      load((s) => {
        delete s.gates;
      }),
    /without its lists/,
  );
});

test('gates count among the things in a world', () => {
  const w = four(),
    things = w.thingCount();
  lose(w, 0);
  run(w, waitSeconds - openSeconds + 0.1);
  assert.equal(w.thingCount(), things + 1);
});

test("where a gate is counts in the world's fingerprint", () => {
  const w = four();
  lose(w, 0);
  run(w, waitSeconds - openSeconds + 0.1);
  const hash = hashWorld(w);
  w.gates[0].x += 1;
  assert.notEqual(hashWorld(w), hash);
});

/** Player 2 lost a ship a second ago. Returns that one too. */
function aSecondAfterALoss() {
  const w = four(),
    lost = w.ships[1];
  lose(w, 1);
  run(w, 1);
  return { w, lost };
}
/** The same once the gate for their next ship has opened. */
function cameraOnTheGate() {
  const one = aSecondAfterALoss();
  run(one.w, waitSeconds - openSeconds - 1 + 0.1);
  return one;
}

test('the camera still sees the explosion of a ship lost a second ago', () => {
  const { w, lost } = aSecondAfterALoss();
  assert.ok(inView(w).includes(lost.id));
});

test('once the fight goes on, the camera leaves the wreck behind and holds the gate that is opening', () => {
  const { w, lost } = cameraOnTheGate();
  assert.deepEqual([inView(w).includes(lost.id), inView(w).includes(w.gates[0].id)], [false, true]);
});

test('the camera leaves a gate for the ship that has come through it', () => {
  const { w } = cameraOnTheGate();
  run(w, openSeconds);
  assert.deepEqual([inView(w).includes(w.gates[0].id), inView(w).includes(w.ships[1].id)], [false, true]);
});

test('at the end the camera holds the wreck that ended the fight, not one from long before', () => {
  const w = four([[], [], [], []]);
  for (const seat of [1, 2]) lose(w, seat);
  run(w, 3);
  lose(w, 3);
  run(w, 2);
  assert.deepEqual(inView(w), [w.ships[0].id, w.ships[3].id]);
});

/** Four ships in a row, each 300 further from the first. */
function inARow() {
  const w = four();
  w.ships.forEach((s, i) => put(s, i * 300 - 600, 900));
  return w;
}

test('a cloaked enemy, however near, does not hide the others from who looks for the nearest', () => {
  const w = inARow(),
    [me, closest, farther, farthest] = w.ships;
  assert.equal(w.enemyOf(me), closest);
  closest.cloak = 5;
  assert.equal(w.enemyOf(me), farther);
  farther.cloak = farthest.cloak = 5;
  assert.equal(w.enemyOf(me), closest, 'all cloaked');
});

test('in an endless fight whoever is lost comes back in the same ship, however often, and it is never over', () => {
  const w = new Fight(weightless, [TALON, RAIDER], { seed: 3, endless: true });
  for (let n = 1; n <= 3; n++) {
    lose(w, 0);
    lose(w, 1);
    run(w, waitSeconds + 0.1);
    assert.deepEqual(
      w.ships.map((s) => [s.cfg, s.alive, s.nth]),
      [
        [TALON, true, n],
        [RAIDER, true, n],
      ],
    );
  }
  assert.deepEqual([w.over, w.endTimer], [false, null]);
});

/** A carrier with its drones out that has just been swapped for another ship, in an endless fight, and where and what it was. */
function swapped() {
  const carrier = ships.find((c) => c.primary?.type === 'summon' || c.secondary?.type === 'summon')!,
    slot = carrier.primary?.type === 'summon' ? 'primary' : 'secondary';
  const w = new Fight(weightless, [carrier, RAIDER], { seed: 3, endless: true });
  w.useAbility(w.ships[0], slot);
  run(w, 0.5);
  assert.ok(w.drones.length > 0);
  Object.assign(w.ships[0], { crew: 1, vx: 50, vy: -20 });
  const { id, x, y, vx, vy, angle } = w.ships[0];
  swapShip(w, shipNumber(0), MARLIN);
  return { w, s: w.ships[0], id, was: [x, y, vx, vy, angle] };
}

test('a ship swapped in flight goes on where the old one was', () => {
  const { s, was } = swapped();
  assert.deepEqual([s.x, s.y, s.vx, s.vy, s.angle], was);
});

test('a ship swapped in flight is a new and fresh one', () => {
  const { s, id } = swapped();
  assert.deepEqual([s.cfg, s.crew, s.energy, s.alive, s.player], [MARLIN, MARLIN.crew, MARLIN.energy.max, true, 0]);
  assert.notEqual(s.id, id);
});

test('what belonged to a ship swapped out goes with it', () => {
  const { w } = swapped();
  run(w, 0.1, [{ primary: true }]);
  assert.equal(w.drones.length, 0);
});

test('in an endless fight it is the ship swapped in that comes back', () => {
  const { w } = swapped();
  run(w, 0.1, [{ primary: true }]);
  lose(w, 0);
  run(w, waitSeconds + 0.1);
  assert.equal(w.ships[0].cfg, MARLIN);
});

for (const [when, wait] of [
  ['before their gate opens', 0.1],
  ['as their gate is open', waitSeconds - 0.2],
] as const)
  test(`a ship swapped while its player waits, ${when}, is the one that comes through it`, () => {
    const w = new Fight(weightless, [TALON, RAIDER], { seed: 3, endless: true });
    lose(w, 0);
    run(w, wait);
    swapShip(w, shipNumber(0), MARLIN);
    assert.equal(w.ships[0].alive, false);
    run(w, waitSeconds + 0.1 - wait);
    assert.deepEqual([w.ships[0].cfg, w.ships[0].alive], [MARLIN, true]);
  });

/** An endless fight in which player 2 has lost a ship, and the next has just set off. `start`: how fast the first one was. */
function backInOrbit() {
  const w = new Fight(calm, [TALON, RAIDER], { seed: 3, endless: true }),
    start = speedOf(w.ships[1]);
  lose(w, 1);
  const s = arrival(w, 1);
  return { w, s, start, out: w.arena.distance(s, w.centralBody) };
}

test('in an endless fight a new ship sets off on an orbit, as at the start: nobody may be there to brake it', () => {
  const { w, s, start, out } = backInOrbit();
  assert.ok(start > 0);
  // (It has been pulled at for a part of a step at most.)
  near(speedOf(s), Math.sqrt(w.GM / out), 1, `speed ${out} out`);
});

test('in an endless fight a new ship stays on the orbit it sets off on', () => {
  const { w, s, out } = backInOrbit();
  run(w, 20);
  assert.equal(w.ships[1], s);
  near(w.arena.distance(s, w.centralBody), out, out * 0.05, 'how far out');
});

test('a gate that is open already fits the ship swapped in for the one it opened for', () => {
  const w = new Fight(weightless, [byId('iron_swarm'), RAIDER], { seed: 3, endless: true });
  lose(w, 0);
  run(w, waitSeconds - 0.5);
  const [{ id, r, x, y, t }] = w.gates,
    wedge = byId('dominion_wedge');
  swapShip(w, shipNumber(0), wedge);
  assert.equal(w.gates.length, 1);
  const [gate] = w.gates;
  assert.deepEqual([gate.r / r, gate.x, gate.y, gate.t], [wedge.radius / byId('iron_swarm').radius, x, y, t]);
  assert.notEqual(gate.id, id, 'drawn anew');
});

/** An endless fight with a Mine Layer in it, and how it lays a mine: `lay` returns how many are out then. */
function mineLayingFight() {
  const leech = byId('mine_layer'),
    slot = leech.primary?.type === 'projectile' && !leech.primary.lifetime ? 'primary' : 'secondary';
  const w = new Fight(weightless, [leech, RAIDER], { seed: 3, endless: true });
  const lay = () => {
    w.useAbility(w.ships[0], slot);
    run(w, 0.1);
    return w.projectiles.filter((p) => p.alive).length;
  };
  return { w, leech, lay };
}

test('in an endless fight the mines of a ship that is swapped out go with it', () => {
  const { w, leech, lay } = mineLayingFight();
  assert.equal(lay(), 1);
  swapShip(w, shipNumber(0), leech);
  run(w, 0.1);
  assert.equal(w.projectiles.length, 0);
});

test('in an endless fight the mines of a ship that is lost go with it, also of one that was swapped in', () => {
  const { w, leech, lay } = mineLayingFight();
  swapShip(w, shipNumber(0), leech);
  run(w, 0.1);
  assert.equal(lay(), 1);
  lose(w, 0);
  run(w, waitSeconds + 0.1);
  assert.equal(w.projectiles.length, 0);
});

/** The gate for player 2's next ship, with a singularity at `hole` while it is placed, if one is given. */
function gateBy(hole?: Point) {
  const w = four();
  lose(w, 1);
  run(w, waitSeconds - openSeconds - 0.05);
  if (hole) openSingularity(w, w.ships[0], hole.x, hole.y);
  run(w, 0.1);
  return { w, x: w.gates[0].x, y: w.gates[0].y };
}

test('no gate opens on a singularity', () => {
  const { x, y } = gateBy(),
    other = gateBy({ x, y });
  assert.ok(other.w.clearOfSolidBodies(other, MARLIN.radius), `${other.x}, ${other.y}`);
});

test('a player with a ship to come is not out, though theirs is lost', () => {
  const w = four();
  lose(w, 1);
  assert.equal(isOut(w, w.ships[1]), false);
});

test('a player who has lost their last ship is out', () => {
  const w = four([[], [], [], []]);
  lose(w, 1);
  assert.equal(isOut(w, w.ships[1]), true);
});
