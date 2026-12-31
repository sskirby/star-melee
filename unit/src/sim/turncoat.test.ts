// The ark's turncoat codes (src/fight-setup/ark-help.ts, src/sim/turncoat.ts): an enemy ship that fights for the ark's side from the middle of a battle on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AIPilot } from '../../../src/ai/ai.ts';
import { canHelp, crewCallsFor, nextInReserve, sendHelp, type ArkHelp } from '../../../src/fight-setup/ark-help.ts';
import { Campaign } from '../../../src/campaign/campaign.ts';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { crewLeft, flewIn } from '../../../src/campaign/campaign-battle.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { FightLog } from '../../../src/replay/highlights.ts';
import { hashWorld, loadWorld, saveWorld } from '../../../src/sim/netstate.ts';
import { teamSeats, type Seat } from '../../../src/sim/seats.ts';
import { fightColors } from '../../../src/sim/sides.ts';
import { gotOut } from '../../../src/sim/hold-out.ts';
import { World } from '../../../src/sim/sim.ts';
import { byId, hold, run, weightless } from './arena.ts';
import { readJson } from '../../support/helpers.ts';
import type { Ship } from '../../../src/sim/entities.ts';
import type { FittedShip } from '../../../src/config/types.ts';
import { speedOf } from '../../../src/sim/motion.ts';

const loaded = loadConfig(readJson), help: ArkHelp = { ...campaignRules(loaded).help, calls: { turncoat: 1 } };
const A = byId('iron_swarm'), B = byId('chrome_raider'), C = byId('talon_interceptor');
/** The seat that is kept for the one that comes over, after two of the ark's and two of the enemy's. */
const TURNED = 4;

/** Two ships of the ark's against two of the enemy's three, the first of which is nearer. */
function battle(theirs: FittedShip[] = [B, C, B], more: Partial<ConstructorParameters<typeof World>[2]> = {}): World {
  const teamFleets = [[A, A], theirs], seats: Seat[] = [...teamSeats(teamFleets, [0, 0, 1, 1]), { ship: theirs[0], side: 0, empty: true, turncoat: true }];
  const w = new World(weightless, seats, { seed: 2, teamFleets, ...more });
  w.asteroids.length = 0;
  for (const [i, [x, y]] of ([[-1500, 900], [-1500, 700], [-900, 900], [1500, -900]] as const).entries()) Object.assign(w.ships[i], { x, y, vx: 0, vy: 0, invuln: 0 });
  return w;
}
/** The same once the nearest enemy has come over: `turned`, which was in seat 2. */
function turned(w = battle(), near = w.ships[2]): { w: World; turned: Ship } {
  assert.ok(sendHelp(w, 'turncoat', help));
  return { w, turned: near };
}

test('the nearest enemy ship fights for the ark\'s side from then on', () => {
  const w = battle(), [ours, , , near] = w.ships;
  Object.assign(near, { x: ours.x + 300, y: ours.y });
  assert.ok(sendHelp(w, 'turncoat', help));
  assert.equal(w.ships[TURNED], near);
  assert.deepEqual([near.side, near.player, near.alive], [0, TURNED, true]);
});

test('it goes on where it is, with the crew it has left', () => {
  const w = battle(), [, , near] = w.ships;
  Object.assign(near, { crew: 3, vx: 40 });
  turned(w);
  assert.deepEqual([near.x, near.y, near.vx, near.crew], [-900, 900, 40, 3]);
});

test('its new friends don\'t shoot at it, nor it at them', () => {
  const { w, turned: s } = turned();
  assert.deepEqual([w.enemyOf(s)?.side, w.enemyOf(w.ships[0])?.side], [1, 1]);
});

test('a cloaked ship doesn\'t hear the codes: the next one does', () => {
  const w = battle(), [, , near, far] = w.ships;
  near.cloak = 5;
  assert.equal(turned(w).w.ships[TURNED], far);
});

test('the flagship doesn\'t listen', () => {
  const w = battle([Campaign.start(campaignRules(loaded), loaded.ships, 1, loaded.gauntlet.upgrades).flagship, C]);
  assert.ok(w.ships[2].flagship);
  Object.assign(w.ships[3], { alive: false, crew: 0 });
  assert.ok(!canHelp(w, 'turncoat'));
});

test('only one ship comes over in a battle', () => {
  const { w } = turned();
  assert.ok(!canHelp(w, 'turncoat'));
});

test('the enemy\'s next ship comes in, as if it had lost the one that came over', () => {
  const { w } = turned(), { waitSeconds } = w.game.match.gate;
  run(w, waitSeconds + 1);
  assert.deepEqual([w.ships[2].alive, w.ships[2].side, w.ships[2].nth], [true, 1, 2]);
});

test('for the enemy\'s fleet it is lost', () => {
  const { w } = turned();
  assert.deepEqual(crewLeft(w, 1), [0, w.ships[3].crew, B.crew]);
});

test('it is none of the ark\'s fleet', () => {
  const { w } = turned();
  assert.deepEqual([flewIn(w, 0), crewLeft(w, 0).length], [2, 2]);
});

test('nobody comes in for it once it is lost', () => {
  const { w, turned: s } = turned();
  Object.assign(s, { alive: false, crew: 0 });
  run(w, w.game.match.gate.waitSeconds + 1);
  assert.ok(!w.ships[TURNED].alive);
});

test('a battle is won once the last enemy comes over', () => {
  const w = battle([B, C]);
  Object.assign(w.ships[3], { alive: false, crew: 0 });
  turned(w);
  assert.deepEqual(w.sidesLeft(), [0]);
});

test('its seat is no place for a ship of the reserve', () => {
  assert.equal(nextInReserve(battle()), undefined);
});

test('a side with nobody but one that came over has lost', () => {
  const { w } = turned();
  for (const s of w.ships.slice(0, 2)) Object.assign(s, { alive: false, crew: 0 });
  assert.deepEqual(w.sidesLeft(), [1]);
});

test('it doesn\'t get out for a fleet that has to reach its gate', () => {
  const { w, turned: s } = turned();
  Object.assign(w, { holdOut: { side: 0, seconds: 10, exit: true } });
  Object.assign(s, { alive: false, left: true });
  assert.ok(!gotOut(w));
});

test('it is another ship to whoever looks, so that its colours and its pilot are new', () => {
  const w = battle(), { id } = w.ships[2];
  assert.notEqual(turned(w).turned.id, id);
});

test('a flash shows where it came over', () => {
  const { w } = turned();
  assert.ok(w.events.some((e) => e.type === 'subvert' && e.x === -900 && e.y === 900));
});

/** What the ship that comes over may be in the middle of, and what is left of that afterwards. */
const MIDDLE: Record<string, { before: Partial<Ship>; after: Partial<Ship> }> = {
  'damage that goes on': { before: { dots: [{ damage: 1, left: 5, interval: 1, next: 1, color: '#fff' }] }, after: { dots: [] } },
  'a shutdown': { before: { status: { invert: 0, scramble: 0, freeze: 0, shutdown: 5 } }, after: { status: { invert: 0, scramble: 0, freeze: 0, shutdown: 0 } } },
  'a shot that it charges': { before: { charging: {} as Ship['charging'], holdCharge: {} as Ship['holdCharge'] }, after: { charging: null, holdCharge: null } },
  'its own line to a ship': { before: { tether: {} as Ship['tether'] }, after: { tether: null } },
};
for (const [what, { before, after }] of Object.entries(MIDDLE)) {
  test(`${what} ends as it comes over`, () => {
    const w = battle(), [, , near] = w.ships;
    Object.assign(near, before);
    turned(w);
    for (const [k, is] of Object.entries(after)) assert.deepEqual(near[k as keyof Ship], is, k);
  });
}

test('a new friend\'s tractor beam lets go of it', () => {
  const w = battle(), [ours, , near] = w.ships;
  ours.tractorTarget = near;
  turned(w);
  assert.equal(ours.tractorTarget, null);
});

for (const [who, by] of [['a new friend\'s claw lets go of it', 0], ['its own claw lets go of a new friend', 2]] as const) {
  test(who, () => {
    const w = battle(), claw = { alive: true, id: w.nextId++, owner: w.ships[by], grip: w.ships[2 - by] };
    w.projectiles.push(claw as unknown as World['projectiles'][number]);
    turned(w);
    assert.equal(claw.grip, null);
  });
}

test('rocks on its chain are for its new side', () => {
  const w = battle(), claw = { alive: true, id: w.nextId++, owner: w.ships[2], grip: null }, rock = { alive: true, held: { by: claw.id, side: 1, x: 0, y: 0 } };
  w.projectiles.push(claw as unknown as World['projectiles'][number]);
  w.asteroids.push(rock as unknown as World['asteroids'][number]);
  turned(w);
  assert.equal(rock.held.side, 0);
});

test('one that tows a wreck lets go of it, and turns as fast as ever', () => {
  const w = battle([B, C, B], { tug: { side: 0, spec: campaignRules(loaded).tugs } }), [, , near] = w.ships, [wreck] = w.hulks;
  Object.assign(wreck, { x: near.x + 40, y: near.y, vx: 0, vy: 0 });
  w.step([]);
  assert.ok(near.towing);
  turned(w);
  assert.deepEqual([wreck.by, near.towing], [null, undefined]);
});

test('a line between it and a new friend is cut', () => {
  const w = battle(), [ours, , near] = w.ships;
  ours.tether = { target: near, t: 5, reel: 0, minLength: 50, length: 600 };
  turned(w);
  assert.equal(ours.tether, null);
});

test('a line and a tractor beam between two others hold on', () => {
  const w = battle(), [ours, , , far] = w.ships, line = { target: far, t: 5, reel: 0, minLength: 50, length: 600 };
  Object.assign(ours, { tether: line, tractorTarget: far });
  turned(w);
  assert.equal(ours.tether, line);
  assert.equal(ours.tractorTarget, far);
});

/** A drone of the ark's that holds on to the enemy ship as that comes over. */
function heldByDrone(crewFromShip: boolean) {
  const raider = byId('mire_leech'), teamFleets = [[raider], [B]];
  const w = new World(weightless, [...teamSeats(teamFleets, [0, 1]), { ship: B, side: 0, empty: true, turncoat: true }], { seed: 2, teamFleets }), [ours, near] = w.ships;
  const drone = { alive: true, attached: near, owner: ours, ab: { crewFromShip }, returning: false };
  w.drones.push(drone as unknown as World['drones'][number]);
  turned(w, near);
  return drone;
}

test('boarders of its new friends let go of it, and fly home', () => {
  const drone = heldByDrone(true);
  assert.deepEqual([drone.attached, drone.returning], [null, true]);
});

test('a leech of its new friends is gone', () => {
  assert.equal(heldByDrone(false).alive, false);
});

test('a leech on another ship holds on', () => {
  const w = battle(), [ours, , , far] = w.ships, leech = { alive: true, attached: far, owner: ours, ab: { crewFromShip: false } };
  w.drones.push(leech as unknown as World['drones'][number]);
  turned(w);
  assert.ok(leech.alive);
});

test('it has the colour of those who are not of the ark\'s fleet', () => {
  const w = battle();
  assert.equal(fightColors(w)[TURNED], w.game.render.rebelColor);
});

test('it is not told as a lost ship when the fight is shown again', () => {
  const w = battle(), log = new FightLog(w);
  turned(w);
  log.look(1);
  assert.deepEqual(log.losses, []);
});

/** Five seconds after a ship came over, with a pilot in every seat, and whether that of its old seat has pressed any key since the next ship came. */
function flownOn(): { turned: Ship; flies: boolean } {
  const w = battle(), pilots = w.ships.map((s) => new AIPilot(w, s)), { turned: s } = turned(w);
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

test('the pilot of its old seat flies the enemy\'s next ship', () => {
  assert.ok(flownOn().flies);
});

test('a saved battle goes on the same, after a ship came over', () => {
  const { w } = turned(), other = battle(), play = (one: World) => { hold(one, 6, [{ thrust: true }, {}, { thrust: true }, {}, { left: true }], ...one.ships); return hashWorld(one); };
  loadWorld(other, saveWorld(w));
  assert.equal(play(other), play(w));
});

test('a crew that flies by itself uses the codes before anything else', () => {
  const w = battle(), [s] = w.ships;
  s.crew = 1;
  assert.equal(crewCallsFor(w, { ...help, calls: { crate: 1, turncoat: 1 } }), 'turncoat');
});
