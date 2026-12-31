// Players who bring several ships: the next one comes through a gate once one is lost (src/sim/gates.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_BODIES, World, type WorldOptions } from '../../../src/sim/sim.ts';
import { AIPilot } from '../../../src/ai/ai.ts';
import { framed } from '../../../src/sim/framing.ts';
import { hashWorld, loadWorld, saveWorld, type WorldState } from '../../../src/sim/netstate.ts';
import { CLOSING_SECONDS, swapShip } from '../../../src/sim/gates.ts';
import { afflict, openWell, spawnProjectile } from '../../../src/sim/projectiles.ts';
import { normAngle, radians } from '../../../src/maths/angles.ts';
import { speedOf } from '../../../src/sim/motion.ts';
import type { SimEvent } from '../../../src/sim/entities.ts';
import type { GameConfig, ShipConfig } from '../../../src/config/types.ts';
import { ability } from '../../support/helpers.ts';
import { byId, calm, config, run, ships, weightless, seated } from './arena.ts';

const { waitSeconds, openSeconds, topSpeedFraction, guardSeconds } = config.match.gate;
const RAIDER = byId('chrome_raider'), MARLIN = byId('red_marlin'), TALON = byId('talon_interceptor');

/** A fight of four, each with these ships after the first, out of each other's way. */
function four(reserves: ShipConfig[][] = [[MARLIN], [MARLIN], [MARLIN], [MARLIN]], rules: GameConfig = weightless, { sides, ...options }: WorldOptions & { sides?: number[] } = {}) {
  return new World(rules, seated([TALON, RAIDER, TALON, RAIDER], { reserves, sides }), { seed: 3, ...options });
}
const lose = (w: World, seat: number) => { w.ships[seat].shield = w.ships[seat].invuln = w.ships[seat].arriving = 0; w.damageShip(w.ships[seat], 1000); };
const copy = (state: WorldState): WorldState => JSON.parse(JSON.stringify(state));

/** Player 2 has lost a ship, and the gate for the next one has just opened. */
function gateOpen() {
  const w = four(), lost = w.ships[1];
  lose(w, 1);
  run(w, waitSeconds - openSeconds + 0.05);
  const [gate] = w.gates;
  return { w, lost, gate, x: gate.x, y: gate.y };
}
/** The same once the next ship has come through it. */
function shotOut() {
  const one = gateOpen(), { w, lost } = one;
  while (w.ships[1] === lost) w.step([]);
  return { ...one, s: w.ships[1] };
}

test('a player who loses a ship sees a gate open for the next one a while later', () => {
  const w = four(), lost = w.ships[1];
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
  while (w.ships[1] === lost) w.step([]);
  assert.ok(Math.abs(w.time - waitSeconds) < 0.03, `it came after ${w.time} s`);
});

test('the player\'s next ship comes out of the gate, fresh', () => {
  const { s, x, y } = shotOut();
  assert.deepEqual([s.x, s.y, s.cfg, s.nth, s.player, s.side, s.alive, s.crew], [x, y, MARLIN, 1, 1, 1, true, MARLIN.crew]);
});

test('a ship shoots out of its gate facing the nearest enemy', () => {
  const { w, s } = shotOut();
  assert.ok(Math.abs(normAngle(s.angle - w.arena.bearing(s, w.enemyOf(s)!))) < 1e-9);
});

test('a ship shoots out of its gate fast, the way it faces', () => {
  const { w, s } = shotOut();
  assert.ok(Math.abs(speedOf(s) - MARLIN.maxSpeed * topSpeedFraction) < 1e-9, `${speedOf(s)}`);
  assert.ok(Math.abs(normAngle(w.arena.bearing({ x: 0, y: 0 }, { x: s.vx, y: s.vy }) - s.angle)) < 1e-9);
});

test('a gate stays where it was once the ship is through, and closes', () => {
  const { w, gate, x, y } = shotOut();
  run(w, CLOSING_SECONDS / 2);
  assert.deepEqual([w.gates.length, gate.x, gate.y], [1, x, y]);
  run(w, CLOSING_SECONDS);
  assert.equal(w.gates.length, 0);
});

test('each ship comes out of its gate at the same share of its own top speed, which a mod can set', () => {
  const [slow, fast] = ['stasis_warden', 'grid_lightjet'].map(byId);
  assert.notEqual(slow.maxSpeed, fast.maxSpeed);
  for (const share of [0.5, 1.2, 0]) {
    const rules = { ...weightless, match: { ...weightless.match, gate: { ...weightless.match.gate, topSpeedFraction: share } } };
    const w = four([[slow], [fast], [MARLIN], [MARLIN]], rules);
    lose(w, 0); lose(w, 1);
    while (!w.ships[0].alive) w.step([]);
    for (const s of w.ships.slice(0, 2)) assert.ok(Math.abs(speedOf(s) - s.cfg.maxSpeed * share) < 1e-9, `${s.cfg.id} at ${speedOf(s)}`);
  }
});

test('everyone is told when a ship shoots out of its gate', () => {
  const w = four(), told: SimEvent[] = [];
  w.onEvent = (ev) => { if (ev.type === 'gate') told.push(ev); };
  lose(w, 1);
  run(w, waitSeconds - 0.1);
  assert.equal(told.length, 0);
  const [{ x, y }] = w.gates;
  run(w, 1);
  assert.deepEqual(told, [{ type: 'gate', player: 1, x, y }]);
});

test('its keys fly the new ship, and nothing the lost one had is left on it', () => {
  const w = four();
  Object.assign(w.ships[0], { energy: 0, dots: [{ damage: 1, left: 9, interval: 1, next: 1, color: '#fff' }] });
  w.ships[0].status.shutdown = 99;
  lose(w, 0);
  run(w, waitSeconds + 0.05);
  const [s] = w.ships, { angle } = s;
  assert.deepEqual([s.energy, s.dots, s.status.shutdown], [MARLIN.energy.max, [], 0]);
  run(w, 0.2, [{ left: true }]);
  assert.ok(normAngle(s.angle - angle) > 0.1);
});

test('a key that is held through the wait has not been pressed for the new ship', () => {
  const w = four([[byId('variable_kestrel')], [], [], []]), held = [{ secondary: true }];
  run(w, 0.1, held);
  lose(w, 0);
  run(w, waitSeconds + 0.3, held);
  assert.deepEqual([w.ships[0].alive, w.ships[0].mode], [true, 0]);
  run(w, 0.1);
  run(w, 0.1, held);
  assert.equal(w.ships[0].mode, 1, 'pressed again');
});

test('with no enemy in sight the new ship flies round the central body: not into it, and not at a cloaked enemy, which would give it away', () => {
  for (const [what, hide] of [['cloaked', (w: World) => { w.ships[1].cloak = 99; }], ['lost too', (w: World) => { run(w, 0.5); lose(w, 1); }]] as const) {
    const w = new World(weightless, seated([TALON, RAIDER], { reserves: [[MARLIN], [MARLIN]] }), { seed: 3 });
    lose(w, 0);
    hide(w);
    while (!w.ships[0].alive) w.step([]);
    const [s] = w.ships, round = normAngle(s.angle - w.arena.bearing(w.centralBody, s));
    assert.ok(Math.abs(round - Math.PI / 2) < 1e-9, `${what}: ${round}`);
  }
});

test('of two ships that arrive together, each comes out at the other', () => {
  const w = new World(weightless, seated([TALON, RAIDER], { reserves: [[MARLIN], [MARLIN]] }), { seed: 3 });
  lose(w, 0); lose(w, 1);
  while (!w.ships[0].alive) w.step([]);
  const [a, b] = w.ships;
  for (const [s, other] of [[a, b], [b, a]]) assert.ok(Math.abs(normAngle(s.angle - w.arena.bearing(s, other))) < 1e-9);
});

test('a gate that opens as other ships arrive keeps away from where those are going', () => {
  // (Seeds with which it came out right in their way: with the ship in a seat before or after the gate's, and with two that turn to each other.)
  for (const [seed, first, second] of [[144, [0], 1], [637, [1], 0], [1824, [0, 2], 1]] as const) {
    const w = four(undefined, weightless, { seed });
    for (const seat of first) lose(w, seat);
    for (let i = 0; i < Math.round(openSeconds / w.dt); i++) w.step([]);
    lose(w, second);
    while (!w.ships[first[0]].alive) w.step([]);
    const opened = w.gates.find((g) => g.player === second)!, s = w.ships[first[0]];
    assert.ok(w.arena.distance(opened, { x: s.x + s.vx, y: s.y + s.vy }) > 450, `seed ${seed}`);
  }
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

test('a gate opens clear of the central body, the rocks, the ships and other gates', () => {
  for (let seed = 1; seed <= 60; seed++) {
    const w = four(undefined, config, { seed }), pilots = w.ships.map((s) => new AIPilot(w, s));
    run(w, 2);
    lose(w, 0); lose(w, 1);
    while (w.gates.length < 2 && !w.over) w.step(pilots.map((p) => p.update()));
    const [a, b] = w.gates, { arena } = w;
    for (const g of w.gates) {
      assert.ok(arena.distance(g, w.centralBody) > w.centralBody.r + 300, `seed ${seed}: the central body`);
      for (const r of w.asteroids) assert.ok(arena.distance(g, r) > r.r + 80, `seed ${seed}: a rock`);
      for (const s of w.ships) if (s.alive) assert.ok(arena.distance(g, { x: s.x + s.vx, y: s.y + s.vy }) > 480, `seed ${seed}: a ship`);
    }
    assert.ok(arena.distance(a, b) > 480, `seed ${seed}: each other`);
  }
});

test('with nowhere clear left, the gate opens at the place furthest from the other ships', () => {
  const small = { ...weightless, arena: { ...weightless.arena, width: 1200, height: 900 } }, w = four(undefined, small);
  lose(w, 1);
  const at = [[0, 440], [0, 0], [590, 0], [590, 440]];
  w.ships.forEach((s, i) => Object.assign(s, { x: at[i][0], y: at[i][1], vx: 0, vy: 0 }));
  run(w, waitSeconds - openSeconds + 0.05);
  const [gate] = w.gates;
  assert.ok(gate && w.arena.distance(gate, w.centralBody) > w.centralBody.r + 300);
  const room = (at: { x: number; y: number }) => Math.min(...w.ships.filter((s) => s.alive).map((s) => w.arena.distance(at, s)));
  let most = 0;
  for (let u = 0; u < 1; u += 0.02) for (let v = 0; v < 1; v += 0.02) {
    const at = w.arena.pointAt(u, v);
    if (w.arena.distance(at, w.centralBody) > w.centralBody.r + 330) most = Math.max(most, room(at));
  }
  assert.ok(most < 500, 'nowhere is clear');
  assert.ok(room(gate) > most * 0.9, `${room(gate)} from the nearest ship, of ${most}`);
});

test('in an arena too small to keep away from the central body the gate still opens outside it', () => {
  const w = four(undefined, { ...weightless, arena: { ...weightless.arena, width: 500, height: 500 } });
  lose(w, 0);
  run(w, waitSeconds - openSeconds + 0.05);
  assert.ok(w.arena.distance(w.gates[0], w.centralBody) > w.centralBody.r + w.gates[0].r);
});

test('where it opens hangs only on the match and the ship: a guest\'s guess at the fight has it in the same place', () => {
  const [a, b] = [four(), four()];
  b.rng(); // (its random numbers have gone another way)
  for (const w of [a, b]) { lose(w, 2); run(w, waitSeconds - openSeconds + 0.1); }
  assert.deepEqual([a.gates[0].x, a.gates[0].y], [b.gates[0].x, b.gates[0].y]);
});

test('a new ship can\'t be hurt for a moment, or until it uses an ability', () => {
  const arrived = () => { const w = four(); lose(w, 0); run(w, waitSeconds + 0.05); return { w, s: w.ships[0] }; };
  const { w, s } = arrived();
  run(w, guardSeconds - 0.15);
  w.damageShip(s, 3);
  assert.equal(s.crew, s.crewMax);
  run(w, 0.15);
  w.damageShip(s, 3);
  assert.equal(s.crew, s.crewMax - 3);

  const b = arrived();
  b.s.energy = 0;
  b.w.useAbility(b.s, 'secondary');
  b.w.damageShip(b.s, 3);
  assert.equal(b.s.crew, b.s.crewMax, 'one it hasn\'t the energy for doesn\'t count');
  b.s.energy = b.s.cfg.energy.max;
  b.w.useAbility(b.s, 'secondary');
  b.w.damageShip(b.s, 3);
  assert.equal(b.s.crew, b.s.crewMax - 3);
});

test('holding a beam ends that moment too, and corrosion doesn\'t stick before', () => {
  const w = four([[byId('zealot_lantern')], [], [], []]);
  lose(w, 0);
  run(w, waitSeconds + 0.05);
  const [s, other] = w.ships, shot = spawnProjectile(w, other, { x: 0, y: 900, angle: radians(0), ab: ability(TALON, 'secondary', 'projectile') });
  shot.corrode = { damage: 1, ticks: 3, interval: 1 };
  afflict(w, s, shot);
  assert.equal(s.dots.length, 0);
  assert.ok(s.arriving > 0);
  run(w, 0.05, [{ secondary: true }]);
  assert.deepEqual([!!s.channel, s.arriving], [true, 0]);
  afflict(w, s, shot);
  assert.equal(s.dots.length, 1);
});

test('a player\'s next ship fights for the same side', () => {
  const w = four(undefined, weightless, { sides: [0, 0, 1, 1] });
  lose(w, 1); lose(w, 2);
  run(w, waitSeconds + 0.1);
  assert.deepEqual(w.ships.map((s) => [s.nth, s.side]), [[0, 0], [1, 0], [1, 1], [0, 1]]);
});

/** One against three, with only the one having a second ship, which has come through its gate. */
function oneAgainstThree() {
  const w = four([[MARLIN], [], [], []], weightless, { sides: [0, 1, 1, 1] });
  lose(w, 0);
  run(w, waitSeconds + 0.1);
  return w;
}

test('a side with a ship still to come is not out', () => {
  const w = four([[MARLIN], [], [], []], weightless, { sides: [0, 1, 1, 1] });
  lose(w, 0);
  assert.deepEqual(w.sidesLeft(), [0, 1]);
  run(w, waitSeconds + 0.1);
  assert.equal(w.endTimer, null);
});

test('a player with no more ships gets no gate, and their side fights on with its others', () => {
  const w = oneAgainstThree();
  lose(w, 1); lose(w, 2);
  run(w, 5);
  assert.deepEqual([w.gates.length, w.endTimer], [0, null]);
});

test('a side is out once its last ship is lost', () => {
  const w = oneAgainstThree();
  lose(w, 0);
  run(w, w.game.match.endDelay + 0.1);
  assert.deepEqual([w.over, w.winner], [true, 1]);
});

/** A fight just won while the gate for another of the winners' ships was open, with how far that had got. */
function wonWithAGateOpen() {
  const w = four([[MARLIN], [MARLIN], [], []], weightless, { sides: [0, 1, 1, 1] });
  lose(w, 0);
  run(w, waitSeconds + 0.1);
  lose(w, 1);
  run(w, waitSeconds - 0.5);
  const opening = w.gates.find((g) => g.t > 0)!, { t } = opening;
  lose(w, 0);
  run(w, 0.1);
  return { w, opening, t };
}

test('an open gate goes back to closed when the fight is over, and the camera lets go of it', () => {
  const { w, opening, t } = wonWithAGateOpen();
  assert.ok(opening.t > t && !framed(w).some((f) => f.id === opening.id));
});

test('nobody comes through a gate after the fight is over', () => {
  const { w } = wonWithAGateOpen();
  run(w, 5);
  assert.deepEqual([w.over, w.winner, w.ships[1].alive, w.gates.length], [true, 1, false, 0]);
});

test('without more ships, a fight is what it was', () => {
  const w = new World(calm, [TALON, RAIDER], { seed: 1 });
  lose(w, 1);
  run(w, 0.02);
  assert.equal(w.endTimer !== null, true);
  run(w, 5);
  assert.deepEqual([w.gates, w.ships[1].alive, w.winner], [[], false, 0]);
});

test('a fight of four with three ships each goes the same way from a copy of it, at any moment', () => {
  const make = () => {
    const w = new World(config, seated([ships[0], ships[5], ships[9], ships[14]], { reserves: [[ships[1], ships[2]], [ships[6], ships[7]], [ships[10], ships[11]], [ships[15], ships[16]]] }), { seed: 11, maxBodies: MAX_BODIES });
    return { w, pilots: w.ships.map((s) => new AIPilot(w, s)) };
  };
  const a = make(), b = make(), seen = new Set<string>();
  let last = '';
  for (let i = 0; !a.w.over && i < 240 / a.w.dt; i++) {
    const inputs = a.pilots.map((p) => ({ ...p.update() }));
    b.w.rng.state = a.w.rng.state; // (the pilots draw from it too)
    a.w.step(inputs);
    b.w.step(inputs);
    assert.equal(hashWorld(b.w), hashWorld(a.w), `step ${i}`);
    // Copied over at each change, and now and then.
    const now = [a.w.ships.map((s) => `${s.nth}${s.alive}`), a.w.gates.length].join();
    if (now === last && i % 400) continue;
    last = now;
    a.w.ships.forEach((s) => seen.add(`ship ${s.nth}`));
    if (a.w.gates.length) seen.add('gate');
    if (a.w.projectiles.some((p) => !a.w.ships.includes(p.owner))) seen.add('a shot of a ship that is gone');
    loadWorld(b.w, copy(saveWorld(a.w)));
    b.w.ships.forEach((s) => assert.equal(s.cfg, b.w.fleets[s.player][s.nth]));
    assert.equal(hashWorld(b.w), hashWorld(a.w), 'just copied');
  }
  assert.ok(a.w.over, 'somebody won');
  for (const what of ['ship 0', 'ship 1', 'ship 2', 'gate']) assert.ok(seen.has(what), what);
});

test('a shot outlives the ship that fired it, in a copy of the world too', () => {
  const w = four(), [owner] = w.ships;
  const shot = spawnProjectile(w, owner, { x: 0, y: 900, angle: radians(0), ab: { ...ability(TALON, 'secondary', 'projectile'), homing: undefined, speed: 0, lifetime: 30 } });
  lose(w, 0);
  run(w, waitSeconds + 0.1);
  assert.ok(shot.alive && !w.ships.includes(owner));
  const other = four();
  loadWorld(other, copy(saveWorld(w)));
  assert.deepEqual([other.projectiles[0].owner.id, other.projectiles[0].owner.cfg, other.ships[0].cfg], [owner.id, TALON, MARLIN]);
});

test('a saved world with a ship or a gate that nobody has is refused', () => {
  const w = four();
  lose(w, 0);
  run(w, waitSeconds - 0.5);
  const saved = saveWorld(w), broken = (change: (s: WorldState) => void) => { const s = copy(saved); change(s); return () => loadWorld(four(), s); };
  assert.doesNotThrow(broken(() => {}));
  for (const nth of [2, -1, 'length', 0.5, undefined]) assert.throws(broken((s) => { s.ships[1].nth = nth; }), /a ship nobody brought/, `${nth}`);
  for (const player of [4, -1, 'length']) assert.throws(broken((s) => { s.gates[0].player = player; }), /a gate for nobody/, `${player}`);
  assert.throws(broken((s) => { delete s.gates; }), /without its lists/);
});

test('gates count among the things in a world, and in its fingerprint', () => {
  const w = four(), bodies = w.bodies();
  lose(w, 0);
  run(w, waitSeconds - openSeconds + 0.1);
  assert.equal(w.bodies(), bodies + 1);
  const hash = hashWorld(w);
  w.gates[0].x += 1;
  assert.notEqual(hashWorld(w), hash);
});

test('the camera leaves a wreck behind once the fight goes on, and holds a gate that is opening', () => {
  const w = four(), ids = () => framed(w).map((f) => f.id), [first, lost] = w.ships;
  lose(w, 1);
  run(w, 1);
  assert.ok(ids().includes(lost.id), 'its explosion is still seen');
  run(w, waitSeconds - openSeconds - 1 + 0.1);
  assert.deepEqual([ids().includes(lost.id), ids().includes(w.gates[0].id)], [false, true]);
  run(w, openSeconds);
  assert.deepEqual([ids().includes(w.gates[0].id), ids().includes(w.ships[1].id)], [false, true]);
  // At the end, the wreck that ended it, and not one from long before.
  const end = four([[], [], [], []]);
  for (const seat of [1, 2]) lose(end, seat);
  run(end, 3);
  lose(end, 3);
  run(end, 2);
  assert.deepEqual(framed(end).map((f) => f.id), [first.id, end.ships[3].id]);
});

test('a cloaked enemy, however near, does not hide the others from who looks for the nearest', () => {
  const w = four(), [me, near, far, further] = w.ships;
  [me, near, far, further].forEach((s, i) => Object.assign(s, { x: i * 300 - 600, y: 900 }));
  assert.equal(w.enemyOf(me), near);
  near.cloak = 5;
  assert.equal(w.enemyOf(me), far);
  far.cloak = further.cloak = 5;
  assert.equal(w.enemyOf(me), near, 'all cloaked');
});

test('a computer pilot flies its player\'s next ship, and holds none of the last one\'s spending against it', () => {
  const w = four(undefined, calm), pilot = new AIPilot(w, w.ships[0], 'easy');
  pilot.holdingFire = pilot.gunFirst = true;
  pilot.spent = 1000;
  lose(w, 0);
  while (!w.ships[0].alive) w.step([pilot.update()]);
  const { x, y } = w.ships[0];
  pilot.update();
  assert.deepEqual([pilot.ship, pilot.holdingFire, pilot.gunFirst], [w.ships[0], false, false]);
  assert.ok(pilot.spent < 1);
  let pressed = false;
  for (let i = 0; i < 3 / w.dt; i++) { const keys = pilot.update(); pressed ||= keys.thrust || keys.left || keys.right; w.step([keys]); }
  assert.ok(pressed && w.arena.distance(w.ships[0], { x, y }) > 100);
});

test('in an endless fight whoever is lost comes back in the same ship, however often, and it is never over', () => {
  const w = new World(weightless, [TALON, RAIDER], { seed: 3, endless: true });
  for (let n = 1; n <= 3; n++) {
    lose(w, 0);
    lose(w, 1);
    run(w, waitSeconds + 0.1);
    assert.deepEqual(w.ships.map((s) => [s.cfg, s.alive, s.nth]), [[TALON, true, n], [RAIDER, true, n]]);
  }
  assert.deepEqual([w.over, w.endTimer], [false, null]);
});

/** A carrier with its drones out that has just been swapped for another ship, in an endless fight, and where and what it was. */
function swapped() {
  const carrier = ships.find((c) => c.primary?.type === 'summon' || c.secondary?.type === 'summon')!, slot = carrier.primary?.type === 'summon' ? 'primary' : 'secondary';
  const w = new World(weightless, [carrier, RAIDER], { seed: 3, endless: true });
  w.useAbility(w.ships[0], slot);
  run(w, 0.5);
  assert.ok(w.drones.length > 0);
  Object.assign(w.ships[0], { crew: 1, vx: 50, vy: -20 });
  const { id, x, y, vx, vy, angle } = w.ships[0];
  swapShip(w, 0, MARLIN);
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

test('a ship swapped while its player waits for the gate is the one that comes through it', () => {
  for (const wait of [0.1, waitSeconds - 0.2 /* the gate is open */]) {
    const w = new World(weightless, [TALON, RAIDER], { seed: 3, endless: true });
    lose(w, 0);
    run(w, wait);
    swapShip(w, 0, MARLIN);
    assert.equal(w.ships[0].alive, false);
    run(w, waitSeconds + 0.1 - wait);
    assert.deepEqual([w.ships[0].cfg, w.ships[0].alive], [MARLIN, true]);
  }
});

test('in an endless fight a new ship sets off on an orbit, as at the start: nobody may be there to brake it', () => {
  const w = new World(calm, [TALON, RAIDER], { seed: 3, endless: true }), start = speedOf(w.ships[1]);
  lose(w, 1);
  while (!w.ships[1].alive) w.step([]);
  const s = w.ships[1], out = w.arena.distance(s, w.centralBody);
  assert.ok(start > 0);
  // (It has been pulled at for a part of a step at most.)
  assert.ok(Math.abs(speedOf(s) - Math.sqrt(w.GM / out)) < 1, `${speedOf(s)} at ${out}`);
  run(w, 20);
  assert.ok(w.ships[1] === s && Math.abs(w.arena.distance(s, w.centralBody) - out) < out * 0.05, 'still on it');
});

test('a gate that is open already fits the ship swapped in for the one it opened for', () => {
  const w = new World(weightless, [byId('iron_swarm'), RAIDER], { seed: 3, endless: true });
  lose(w, 0);
  run(w, waitSeconds - 0.5);
  const [{ id, r, x, y, t }] = w.gates, wedge = byId('dominion_wedge');
  swapShip(w, 0, wedge);
  assert.equal(w.gates.length, 1);
  const [gate] = w.gates;
  assert.deepEqual([gate.r / r, gate.x, gate.y, gate.t], [wedge.radius / byId('iron_swarm').radius, x, y, t]);
  assert.notEqual(gate.id, id, 'drawn anew');
});

test('in an endless fight mines go with the ship that laid them, swapped or lost', () => {
  const leech = byId('mine_layer'), slot = leech.primary?.type === 'projectile' && !leech.primary.lifetime ? 'primary' : 'secondary';
  const w = new World(weightless, [leech, RAIDER], { seed: 3, endless: true });
  const lay = () => { w.useAbility(w.ships[0], slot); run(w, 0.1); return w.projectiles.filter((p) => p.alive).length; };
  assert.equal(lay(), 1);
  swapShip(w, 0, leech);
  run(w, 0.1);
  assert.equal(w.projectiles.length, 0);
  assert.equal(lay(), 1);
  lose(w, 0);
  run(w, waitSeconds + 0.1);
  assert.equal(w.projectiles.length, 0);
});

test('no gate opens on a singularity', () => {
  const opensAt = (hole?: { x: number; y: number }) => {
    const w = four();
    lose(w, 1);
    run(w, waitSeconds - openSeconds - 0.05);
    if (hole) { openWell(w, spawnProjectile(w, w.ships[0], { ...hole, angle: radians(0), speed: 0, ab: ability(byId('singularity_frigate'), 'secondary', 'projectile') })); w.wells[0].GM = 0; }
    run(w, 0.1);
    return { w, x: w.gates[0].x, y: w.gates[0].y };
  };
  const { x, y } = opensAt(), other = opensAt({ x, y });
  assert.ok(other.w.clearOfBodies(other, MARLIN.radius), `${other.x}, ${other.y}`);
});
