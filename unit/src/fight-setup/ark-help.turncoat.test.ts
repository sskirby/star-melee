// The ark's turncoat codes (src/fight-setup/ark-help.ts, src/sim/gates/turncoat.ts): an enemy ship that fights for the ark's side from the middle of a fight on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AIPilot } from '../../../src/ai/ai.ts';
import { canHelp, crewCallsFor, nextInReserve, sendHelp, type ArkHelp } from '../../../src/fight-setup/ark-help.ts';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { hashWorld, loadWorld, saveWorld } from '../../../src/sim/netstate.ts';
import { teamSeats } from '../../../src/sim/world/seats.ts';
import { gotOut } from '../../../src/sim/missions/hold-out.ts';
import { Fight } from '../../../src/sim/fight.ts';
import { byId, hold, run, weightless } from '../sim/arena.ts';
import { readJson } from '../../support/helpers.ts';
import type { Ship } from '../../../src/sim/world/entities.ts';
import { speedOf } from '../../../src/sim/space/motion.ts';
import { fight } from '../sim/gates/turncoat.set-up.ts';
import { turned } from './turncoat.set-up.ts';
import { OURS, THEIRS } from '../../../src/sim/world/sides.ts';

const loaded = loadConfig(readJson),
  help: ArkHelp = { ...campaignRules(loaded).help, calls: { turncoat: 1 } };
const B = byId('chrome_raider'),
  C = byId('talon_interceptor');
/** The seat that is kept for the one that comes over, after two of the ark's and two of the enemy's. */
const TURNED = 4;

/** These ships are lost, without a blow. */
function lost(...ships: Ship[]) {
  for (const s of ships) Object.assign(s, { alive: false, crew: 0 });
}
/** A claw of `owner`'s that has `grip` in it. It has only what the turning of a ship reads of a shot. */
function clawOf(w: Fight, owner: Ship, grip: Ship | null = null) {
  const claw = { alive: true, id: w.nextId++, owner, grip };
  w.projectiles.push(claw as unknown as Fight['projectiles'][number]);
  return claw;
}
/** A drone of `owner`'s that holds on to `attached`. One with `crewFromShip` is a boarder, one without a leech. */
function droneOn(w: Fight, owner: Ship, attached: Ship, { crewFromShip }: { crewFromShip: boolean }) {
  const drone = { alive: true, attached, owner, ab: { crewFromShip }, returning: false };
  w.drones.push(drone as unknown as Fight['drones'][number]);
  return drone;
}
/** A tow line to this ship. */
const lineTo = (target: Ship) => ({ target, t: 5, reel: 0, minLength: 50, length: 600 });

test("the nearest enemy ship fights for the ark's side from then on", () => {
  const w = fight(),
    [ours, , , near] = w.ships;
  Object.assign(near, { x: ours.x + 300, y: ours.y });
  assert.ok(sendHelp(w, 'turncoat', help));
  assert.equal(w.ships[TURNED], near);
  assert.deepEqual([near.side, near.player, near.alive], [OURS, TURNED, true]);
});

test('it goes on where it is, with the crew it has left', () => {
  const w = fight(),
    [, , near] = w.ships;
  Object.assign(near, { crew: 3, vx: 40 });
  turned(w);
  assert.deepEqual([near.x, near.y, near.vx, near.crew], [-900, 900, 40, 3]);
});

test("its new friends don't shoot at it, nor it at them", () => {
  const { w, turned: s } = turned();
  assert.deepEqual([w.enemyOf(s)?.side, w.enemyOf(w.ships[0])?.side], [THEIRS, THEIRS]);
});

test("a cloaked ship doesn't hear the codes: the next one does", () => {
  const w = fight(),
    [, , near, far] = w.ships;
  near.cloak = 5;
  assert.equal(turned(w).w.ships[TURNED], far);
});

test('only one ship comes over in a fight', () => {
  const { w } = turned();
  assert.ok(!canHelp(w, 'turncoat'));
});

test("the enemy's next ship comes in, as if it had lost the one that came over", () => {
  const { w } = turned(),
    { waitSeconds } = w.game.match.gate;
  run(w, waitSeconds + 1);
  assert.deepEqual([w.ships[2].alive, w.ships[2].side, w.ships[2].nth], [true, THEIRS, 2]);
});

test('nobody comes in for it once it is lost', () => {
  const { w, turned: s } = turned();
  lost(s);
  run(w, w.game.match.gate.waitSeconds + 1);
  assert.ok(!w.ships[TURNED].alive);
});

test('a fight is won once the last enemy comes over', () => {
  const w = fight([B, C]);
  lost(w.ships[3]);
  turned(w);
  assert.deepEqual(w.sidesLeft(), [OURS]);
});

test('its seat is no place for a ship of the reserve', () => {
  assert.equal(nextInReserve(fight()), undefined);
});

test('a side with nobody but one that came over has lost', () => {
  const { w } = turned();
  lost(...w.ships.slice(0, 2));
  assert.deepEqual(w.sidesLeft(), [THEIRS]);
});

test("it doesn't get out for a fleet that has to reach its gate", () => {
  const { w, turned: s } = turned();
  Object.assign(w, { holdOut: { side: OURS, seconds: 10, exit: true } });
  Object.assign(s, { alive: false, flewOff: true });
  assert.ok(!gotOut(w));
});

test('it is another ship to whoever looks, so that its colours and its pilot are new', () => {
  const w = fight(),
    { id } = w.ships[2];
  assert.notEqual(turned(w).turned.id, id);
});

test('a flash shows where it came over', () => {
  const { w } = turned();
  assert.ok(w.events.some((e) => e.type === 'subvert' && e.x === -900 && e.y === 900));
});

/** What the ship that comes over may be in the middle of, and what is left of that afterwards. */
const MIDDLE: Record<string, { before: Partial<Ship>; after: Partial<Ship> }> = {
  'damage that goes on': {
    before: { dots: [{ damage: 1, left: 5, interval: 1, next: 1, color: '#fff' }] },
    after: { dots: [] },
  },
  'a shutdown': {
    before: { status: { invert: 0, scramble: 0, freeze: 0, shutdown: 5 } },
    after: { status: { invert: 0, scramble: 0, freeze: 0, shutdown: 0 } },
  },
  'a shot that it charges': {
    before: { charging: {} as Ship['charging'], holdCharge: {} as Ship['holdCharge'] },
    after: { charging: null, holdCharge: null },
  },
  'its own line to a ship': { before: { tether: {} as Ship['tether'] }, after: { tether: null } },
};
for (const [what, { before, after }] of Object.entries(MIDDLE)) {
  test(`${what} ends as it comes over`, () => {
    const w = fight(),
      [, , near] = w.ships;
    Object.assign(near, before);
    turned(w);
    for (const [k, is] of Object.entries(after)) assert.deepEqual(near[k as keyof Ship], is, k);
  });
}

test("a new friend's tractor beam lets go of it", () => {
  const w = fight(),
    [ours, , near] = w.ships;
  ours.tractorTarget = near;
  turned(w);
  assert.equal(ours.tractorTarget, null);
});

for (const [who, by] of [
  ["a new friend's claw lets go of it", 0],
  ['its own claw lets go of a new friend', 2],
] as const) {
  test(who, () => {
    const w = fight(),
      claw = clawOf(w, w.ships[by], w.ships[2 - by]);
    turned(w);
    assert.equal(claw.grip, null);
  });
}

test('rocks on its chain are for its new side', () => {
  const w = fight(),
    claw = clawOf(w, w.ships[2]),
    rock = { alive: true, carried: { by: claw.id, side: THEIRS, x: 0, y: 0 } };
  w.asteroids.push(rock as unknown as Fight['asteroids'][number]);
  turned(w);
  assert.equal(rock.carried.side, OURS);
});

test('one that tows a wreck lets go of it, and turns as fast as ever', () => {
  const w = fight([B, C, B], { tug: { side: OURS, spec: campaignRules(loaded).tugs } }),
    [, , near] = w.ships,
    [wreck] = w.wrecks;
  Object.assign(wreck, { x: near.x + 40, y: near.y, vx: 0, vy: 0 });
  w.step([]);
  assert.ok(near.towing);
  turned(w);
  assert.deepEqual([wreck.by, near.towing], [null, undefined]);
});

test('a line between it and a new friend is cut', () => {
  const w = fight(),
    [ours, , near] = w.ships;
  ours.tether = lineTo(near);
  turned(w);
  assert.equal(ours.tether, null);
});

test('a line and a tractor beam between two others hold on', () => {
  const w = fight(),
    [ours, , , far] = w.ships,
    line = lineTo(far);
  Object.assign(ours, { tether: line, tractorTarget: far });
  turned(w);
  assert.equal(ours.tether, line);
  assert.equal(ours.tractorTarget, far);
});

/** A drone of the ark's that holds on to the enemy ship as that comes over. */
function heldByDrone(crewFromShip: boolean) {
  const raider = byId('mire_leech'),
    teamFleets = [[raider], [B]];
  const w = new Fight(
      weightless,
      [...teamSeats(teamFleets, [OURS, THEIRS]), { ship: B, side: OURS, empty: true, turncoat: true }],
      { seed: 2, teamFleets },
    ),
    [ours, near] = w.ships;
  const drone = droneOn(w, ours, near, { crewFromShip });
  turned(w, near);
  return { w, drone };
}

test('boarders of its new friends let go of it, and fly home', () => {
  const { drone } = heldByDrone(true);
  assert.deepEqual([drone.attached, drone.returning], [null, true]);
});

test('a leech of its new friends is gone', () => {
  assert.equal(heldByDrone(false).drone.alive, false);
});

test('a leech of its new friends goes out without exploding', () => {
  const { w } = heldByDrone(false);
  const ends = w.events.flatMap((e) => ('what' in e && e.what === 'drone' ? [e.type] : []));
  assert.deepEqual(ends, ['fizzle']);
});

test('a leech on another ship holds on', () => {
  const w = fight(),
    [ours, , , far] = w.ships,
    leech = droneOn(w, ours, far, { crewFromShip: false });
  turned(w);
  assert.ok(leech.alive);
});

/** Five seconds after a ship came over, with a pilot in every seat, and whether that of its old seat has pressed any key since the next ship came. */
function flownOn(): { turned: Ship; flies: boolean } {
  const w = fight(),
    pilots = w.ships.map((s) => new AIPilot(w, s)),
    { turned: s } = turned(w);
  let flies = false;
  for (let i = 0; i < (w.game.match.gate.waitSeconds + 3) / w.dt; i++) {
    const keys = pilots.map((p) => p.update());
    flies ||= w.ships[2].alive && Object.values(keys[2]).some(Boolean);
    w.step(keys);
  }
  return { turned: s, flies };
}

test('a computer flies it on', () => {
  assert.ok(speedOf(flownOn().turned) > 0);
});

test("the pilot of its old seat flies the enemy's next ship", () => {
  assert.ok(flownOn().flies);
});

test('a saved fight goes on the same, after a ship came over', () => {
  const { w } = turned(),
    other = fight(),
    play = (one: Fight) => {
      hold(one, 6, [{ thrust: true }, {}, { thrust: true }, {}, { left: true }], ...one.ships);
      return hashWorld(one);
    };
  loadWorld(other, saveWorld(w));
  assert.equal(play(other), play(w));
});

test('a crew that flies by itself uses the codes before anything else', () => {
  const w = fight(),
    [s] = w.ships;
  s.crew = 1;
  assert.equal(crewCallsFor(w, { ...help, calls: { crate: 1, turncoat: 1 } }), 'turncoat');
});
