// How computer pilots fight a convoy, and beside one (src/ai/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AIPilot } from '../../../src/ai/ai.ts';
import { willTrip } from '../../../src/ai/projectile.ts';
import { radians } from '../../../src/maths/angles.ts';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { Fight } from '../../../src/sim/fight.ts';
import { type Ship } from '../../../src/sim/world/world.ts';
import { damageTransport } from '../../../src/sim/missions/convoy.ts';
import { arcsOnTo } from '../../../src/sim/beam/targets.ts';
import { spawnProjectile } from '../../../src/sim/projectile/projectile.ts';
import type { Input, ShipConfig } from '../../../src/config/types.ts';
import type { Point } from '../../../src/sim/space/motion.ts';
import type { Transport } from '../../../src/sim/world/entities.ts';
import { byId, put, run, still, stillAsteroid, unhurt, weightless, withAbility, seated } from '../sim/arena.ts';
import { ability, readJson } from '../../support/helpers.ts';
import { firstIn } from '../sim/missions/convoy.set-up.ts';
import { tearAt } from './ai.set-up.ts';
import { otherSide, OURS, type Side, THEIRS } from '../../../src/sim/world/sides.ts';

const loaded = loadConfig(readJson),
  { ships } = loaded,
  campaign = campaignRules(loaded);
const B = byId('chrome_raider'),
  spec = campaign.convoys;

/**
 * This ship and its like, one from each side, with a transport of theirs: the one of `side` is just below it, nose on it, the
 * other far away.
 */
function belowTransport(cfg: ShipConfig, side: Side): Fight {
  const w = new Fight(weightless, seated([cfg, cfg], { sides: [OURS, THEIRS] }), {
    seed: 1,
    convoy: { side: THEIRS, count: 1, spec: { ...spec, hp: 1000, first: 0, speed: 1 } },
  });
  run(w, 0.1);
  const [t] = w.transports,
    me = w.ships[side];
  put(w.ships[otherSide(side)], t.x + 2000, -t.y);
  w.arena.place(me, t.x, t.y - 120);
  Object.assign(me, { vx: 0, vy: 0, angle: Math.PI / 2 });
  unhurt(w.ships);
  return w;
}

/** Is the transport hurt within 15 seconds in which the ships press these keys? */
function isTransportHurt(w: Fight, keys: () => Partial<Input>[]): boolean {
  const [t] = w.transports;
  for (let k = 0; k < 120 * 15 && t.hp === 1000; k++) w.step(keys());
  return t.hp < 1000;
}

for (const cfg of ships) {
  test(`a computer ${cfg.name} can hurt a transport of the other side`, () => {
    const w = belowTransport(cfg, OURS),
      pilot = new AIPilot(w, w.ships[0], 'hard');
    const hurt = isTransportHurt(w, () => [pilot.update(), {}]);
    assert.equal(hurt, true);
  });
}

for (const cfg of ships) {
  test(`the gun of the ${cfg.name} does nothing to the transport that it escorts`, () => {
    const w = belowTransport(cfg, THEIRS);
    const hurt = isTransportHurt(w, () => [{}, { primary: true }]);
    assert.equal(hurt, false);
  });
}

/** A computer Basilica Dreadnought at rest here, its prow on a transport that flies to the right this fast. */
function facingTransport(x: number, y: number, speed: number): { w: Fight; me: Ship; rams: () => boolean } {
  const w = new Fight(still, seated([byId('basilica_dreadnought'), B], { sides: [OURS, THEIRS] }), {
      seed: 2,
      convoy: { side: THEIRS, count: 1, spec: { ...spec, hp: 1e6, first: 0 } },
    }),
    [me, escort] = w.ships;
  run(w, 0.1);
  const [t] = w.transports;
  Object.assign(t, { x: -1228, y: 490, vx: speed, vy: 0 });
  Object.assign(escort, { x: 1500, y: -1000 });
  put(me, x, y, { angle: w.arena.bearing({ x, y }, t), energy: me.cfg.energy.max });
  return { w, me, rams: () => new AIPilot(w, me, 'hard').update().secondary };
}

test('the computer Basilica Dreadnought rams a transport that gravity would pull out of its way, but does not', () => {
  assert.equal(facingTransport(-1228, 340, 110).rams(), true);
});

test('the computer Basilica Dreadnought does not count on a tear to slow a transport', () => {
  const { w, me, rams } = facingTransport(-1600, 340, 110);
  tearAt(w, me, { x: -1228, y: 490 });
  assert.equal(rams(), false);
});

/**
 * One transport has just come in, and a computer pilot of this ship is close below it, its nose upwards. The escort is far
 * off.
 */
function besideTransport(ship: ShipConfig): { w: Fight; me: Ship; pilot: AIPilot } {
  const w = firstIn(1, {
    ours: [ship, B],
    spec: { ...spec, speed: 1, hp: 1e6 },
  });
  const [t] = w.transports,
    [me, mate, foe] = w.ships;
  w.arena.place(me, t.x, t.y - 130);
  w.arena.place(mate, t.x + 2000, -t.y);
  w.arena.place(foe, t.x + 1800, -t.y);
  for (const s of w.ships) Object.assign(s, { vx: 0, vy: 0, angle: Math.PI / 2 });
  return { w, me, pilot: new AIPilot(w, me, 'hard') };
}

/** Abilities that are for a ship, and do nothing to a transport. */
const USELESS: [string, ShipConfig][] = [
  ['its limpets', byId('mire_leech')],
  ['its deflector pulse', byId('concord_explorer')],
  ['its deflector pulse that also subverts', withAbility('concord_explorer', 'secondary', { subvert: true })],
  ['its leech drone', byId('shard_lattice')],
  ['its decoy', byId('red_marlin')],
  ['its boarding harpoons', byId('ravager_hulk')],
  ['its claw', byId('scrap_krusha')],
  ['its tractor beam', byId('dominion_wedge')],
  ['its shutdown field', byId('hex_bloom')],
  ['its stasis web', byId('stasis_warden')],
];

/** How often the pilot of this ship, its battery kept full, presses its secondary beside a transport in 6 seconds. */
function timesUsedOnTransport(ship: ShipConfig): number {
  const { w, me, pilot } = besideTransport(ship);
  let used = 0;
  for (let k = 0; k < 120 * 6; k++) {
    const input = pilot.update();
    me.energy = me.cfg.energy.max;
    if (input.secondary) used++;
    w.step([input, {}, {}]);
  }
  return used;
}

for (const [what, ship] of USELESS) {
  test(`a computer pilot keeps ${what} from a transport, to which it does nothing`, () => {
    assert.equal(timesUsedOnTransport(ship), 0);
  });
}

type Beside = (w: Fight, me: Ship) => void;

/** A shot of the escort's right beside this ship. */
const shotBeside: Beside = (w, me) => {
  const foe = w.ships[2],
    shot = spawnProjectile(w, foe, { x: 0, y: 0, angle: radians(0), ab: ability(foe.cfg, 'primary', 'projectile') });
  put(shot, me.x, me.y - 60, { homing: null });
};

const twoShotsBeside: Beside = (w, me) => {
  shotBeside(w, me);
  shotBeside(w, me);
};

/** Does the pilot of this ship press its secondary with this place so far in front of it (or, if negative, behind)? */
function usesOn({ x, y }: Point, away: number, { w, me }: { w: Fight; me: Ship }, more: Beside): boolean {
  w.time = 9;
  w.arena.place(me, x - away, y);
  Object.assign(me, { angle: 0, energy: me.cfg.energy.max, invuln: 0 });
  more(w, me);
  return !!new AIPilot(w, me, 'hard').update().secondary;
}

function usesOnTransport(ship: ShipConfig, away: number, more: Beside = () => {}): boolean {
  const at = besideTransport(ship);
  return usesOn(at.w.transports[0], away, at, more);
}

/** The same with the escort in the transport's place. */
function usesOnShip(ship: ShipConfig, away: number, more: Beside = () => {}): boolean {
  const at = besideTransport(ship),
    { w } = at,
    [t] = w.transports,
    foe = w.ships[2];
  w.transports.length = 0;
  put(foe, t.x, t.y, { invuln: 0, angle: radians(0) });
  return usesOn(t, away, at, more);
}

const STATUS_FIELD = withAbility('concord_explorer', 'secondary', {
  status: { kind: 'shutdown', duration: 2 },
  radius: 400,
});

/** What the pilot decides, and the ship, how far off and what else is about, and whether it presses for a transport and for a ship. */
const OF_USE: [string, ShipConfig, number, Beside | undefined, [boolean, boolean]][] = [
  [
    'puts no status on a transport, which has no crew, whatever else is near',
    STATUS_FIELD,
    200,
    twoShotsBeside,
    [false, true],
  ],
  ['sees no use in getting behind a transport', byId('fold_navigator'), 700, undefined, [false, true]],
  ['sees no use in a bomb beside a transport', byId('ragnarok_ark'), 250, undefined, [false, true]],
  ['lays a light wall against a transport, which that stops', byId('grid_lightjet'), -300, undefined, [true, true]],
  ['finds one shot of the escort worth turning round', byId('polite_disagreement'), 400, shotBeside, [true, true]],
];

for (const [what, ship, away, more, uses] of OF_USE) {
  test(`a computer pilot ${what}`, () => {
    assert.deepEqual([usesOnTransport(ship, away, more), usesOnShip(ship, away, more)], uses);
  });
}

test('a computer pilot foresees that its lightning arcs on to a transport', () => {
  const { w, me, pilot } = besideTransport(byId('psion_arbiter')),
    beam = ability(me.cfg, 'primary', 'beam'),
    [t] = w.transports;
  w.arena.place(me, t.x - 300, t.y - 80);
  me.angle = radians(0);
  stillAsteroid(w, me.x + 270, me.y, 15).hp = 99;
  assert.equal(arcsOnTo(w, me, pilot.transportToStop()!, beam, me.angle), true);
  w.fireBeam(me, beam, me.angle);
  assert.ok(t.hp < t.maxHp);
});

/** A Nova Ascendant with a bomb that doesn't fall, and a transport straight ahead of it, where gravity is enormous. */
function bombBeforeTransport() {
  const rules = { ...weightless, physics: { ...weightless.physics, gravitationalConstant: 1e9 } },
    w = new Fight(rules, seated([byId('nova_ascendant'), B], { sides: [OURS, THEIRS] }), {
      seed: 1,
      convoy: { side: THEIRS, count: 1, spec: { ...spec, first: 0, speed: 1 } },
    });
  run(w, 0.1);
  const [t] = w.transports,
    [me] = w.ships,
    bomb = { ...ability(me.cfg, 'secondary', 'projectile'), gravity: false },
    pilot = new AIPilot(w, me, 'hard');
  w.arena.place(me, t.x - 500, t.y);
  Object.assign(me, { vx: 0, vy: 0, angle: radians(0) });
  return { pilot, bomb, transport: pilot.transportToStop()! };
}

test("a computer pilot aims its bomb at a transport as one that doesn't fall", () => {
  const { pilot, bomb, transport } = bombBeforeTransport();
  assert.equal(willTrip(pilot, bomb, transport), true);
});

test('a computer pilot sees that a ship in the place of a transport would fall out of the way of its bomb', () => {
  const { pilot, bomb, transport } = bombBeforeTransport(),
    ship = { ...transport, id: -1 };
  assert.equal(willTrip(pilot, bomb, ship), false);
});

/** How near the pilot of `foe`, the third ship, comes to the transport in 3 seconds. */
function nearestPass(w: Fight, pilot: AIPilot, foe: Ship, t: Transport): number {
  let nearest = Infinity;
  for (let k = 0; k < 120 * 3; k++) {
    w.step([{}, {}, pilot.update()]);
    nearest = Math.min(nearest, w.arena.distance(foe, t));
  }
  return nearest;
}

test('a computer pilot flies round the transports of its own side, too', () => {
  const w = firstIn(1, { spec: { ...spec, speed: 1 } });
  const [t] = w.transports,
    foe = w.ships[2],
    pilot = new AIPilot(w, foe, 'hard');
  w.arena.place(foe, t.x, t.y - 200);
  Object.assign(foe, { vx: 0, vy: 150, angle: Math.PI / 2 });
  for (const s of w.ships.slice(0, 2)) w.arena.place(s, t.x, t.y + 900);
  const nearest = nearestPass(w, pilot, foe, t);
  assert.ok(nearest > foe.r + t.r, `${nearest}`);
});

/** A transport has just come in, we are 500 to its right and a little above, and its escort is 1500 off the same way. */
function transportWithEscortFar() {
  const w = firstIn(1),
    [me, , foe] = w.ships,
    [t] = w.transports,
    pilot = new AIPilot(w, me, 'hard');
  const beside = (what: Point, dx: number) => w.arena.place(what, t.x + dx, t.y + 100);
  beside(me, 500);
  beside(foe, 1500);
  return { w, t, foe, pilot, beside };
}

test('a computer pilot goes for the transports', () => {
  const { t, pilot } = transportWithEscortFar();
  assert.equal(pilot.transportToStop()?.id, t.id);
});

test('a computer pilot turns from the transports on an escort that is on top of it', () => {
  const { foe, pilot, beside } = transportWithEscortFar();
  beside(foe, 700);
  assert.equal(pilot.transportToStop(), null);
});

test('the computer pilot of an escort leaves the transports alone', () => {
  const { w, foe, beside } = transportWithEscortFar();
  beside(foe, 700);
  assert.equal(new AIPilot(w, foe, 'hard').transportToStop(), null);
});

test('a computer pilot has no transport to go for once all are stopped', () => {
  const { w, pilot } = transportWithEscortFar();
  damageTransport(w, w.transports[0], 1e6);
  run(w, 0.1);
  assert.equal(pilot.transportToStop(), null);
});
