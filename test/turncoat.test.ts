// The ark's turncoat codes (src/ark-help.ts, src/sim/turncoat.ts): an enemy ship that fights for the ark's side from the middle of a battle on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AIPilot } from '../src/ai.ts';
import { canHelp, crewCallsFor, nextInReserve, sendHelp, type ArkHelp } from '../src/ark-help.ts';
import { Campaign, campaignRules } from '../src/campaign.ts';
import { crewLeft, flewIn } from '../src/campaign-battle.ts';
import { loadConfig } from '../src/config.ts';
import { FightLog } from '../src/highlights.ts';
import { hashWorld, loadWorld, saveWorld } from '../src/netstate.ts';
import { teamSeats, type Seat } from '../src/seats.ts';
import { fightColors } from '../src/sides.ts';
import { World } from '../src/sim.ts';
import { byId, hold, run, weightless } from './arena.ts';
import { readJson } from './helpers.ts';
import type { Ship } from '../src/entities.ts';
import type { FittedShip } from '../src/types.ts';
import { speedOf } from '../src/motion.ts';

const loaded = loadConfig(readJson), help: ArkHelp = { ...campaignRules(loaded).help, calls: { turncoat: 1 } };
const A = byId('iron_swarm'), B = byId('chrome_raider'), C = byId('talon_interceptor');
/** The seat that is kept for the one that comes over, after two of the ark's and two of the enemy's. */
const TURNED = 4;

/** Two ships of the ark's against two of the enemy's three, the first of which is nearer. */
function battle(theirs: FittedShip[] = [B, C, B]): World {
  const teamFleets = [[A, A], theirs], seats: Seat[] = [...teamSeats(teamFleets, [0, 0, 1, 1]), { ship: theirs[0], side: 0, empty: true, turncoat: true }];
  const w = new World(weightless, seats, { seed: 2, teamFleets });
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
  const { w, turned: s } = turned();
  assert.equal(w.ships[TURNED], s);
  assert.deepEqual([s.side, s.player, s.alive], [0, TURNED, true]);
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

test('a line between it and a new friend is cut', () => {
  const w = battle(), [ours, , near] = w.ships;
  ours.tether = { target: near, t: 5, reel: 0, minLength: 50, length: 600 };
  turned(w);
  assert.equal(ours.tether, null);
});

test('boarders of its new friends let go of it, and fly home', () => {
  const raider = byId('mire_leech'), teamFleets = [[raider], [B]];
  const w = new World(weightless, [...teamSeats(teamFleets, [0, 1]), { ship: B, side: 0, empty: true, turncoat: true }], { seed: 2, teamFleets }), [ours, near] = w.ships;
  const drone = { alive: true, attached: near, owner: ours, ab: { crewFromShip: true }, returning: false };
  w.drones.push(drone as unknown as World['drones'][number]);
  turned(w, near);
  assert.deepEqual([drone.attached, drone.returning], [null, true]);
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

test('its pilot goes on with it, and that of its old seat waits for the next ship', () => {
  const w = battle(), pilots = w.ships.map((s) => new AIPilot(w, s));
  const { turned: s } = turned(w);
  for (let i = 0; i < 300; i++) w.step(pilots.map((p) => p.update()));
  assert.ok(speedOf(s) > 0 && s.alive);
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
