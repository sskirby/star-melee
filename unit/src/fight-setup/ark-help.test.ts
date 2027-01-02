// What the ark does for its ships in a fight of the campaign, once (src/fight-setup/ark-help.ts): a repair crate, a volley, or a ship
// of the reserve early (and a turned enemy: unit/src/fight-setup/ark-help.turncoat.test.ts), called with a key while the fight goes on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AIPilot } from '../../../src/ai/ai.ts';
import { degrees, toRadians } from '../../../src/maths/angles.ts';
import { canHelp, crewCallsFor, nextInReserve, sendHelp, type HelpKind } from '../../../src/fight-setup/ark-help.ts';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { Fight } from '../../../src/sim/fight.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { framed } from '../../../src/sim/world/framing.ts';
import { controlsFor } from '../../../src/settings/key-layouts.ts';
import { byId, calm, hold, put, run, unhurt, weightless } from '../sim/arena.ts';
import type { Ship } from '../../../src/sim/world/entities.ts';
import { openWell } from '../../../src/sim/projectile/payloads.ts';
import { spawnProjectile } from '../../../src/sim/projectile/projectile.ts';
import { ability, readJson, near } from '../../support/helpers.ts';
import { fight, reserveWaiting, reserveIn } from './ark-help.set-up.ts';
import { OURS, THEIRS } from '../../../src/sim/world/sides.ts';

const loaded = loadConfig(readJson),
  campaign = campaignRules(loaded),
  { help } = campaign;
const A = byId('iron_swarm'),
  B = byId('chrome_raider'),
  C = byId('talon_interceptor');

const { r: PLANET } = fight().centralBody;

/** A nearly lost ship at this place, facing so many degrees, has called for a repair crate. */
function crateCalled(x: number, y: number, angle: number) {
  const w = fight(),
    [s] = w.ships;
  Object.assign(s, { x, y, angle: toRadians(degrees(angle)), crew: 1, vx: 0, vy: 0 });
  assert.ok(sendHelp(w, 'crate', help));
  const [crate] = w.powerUps;
  return { w, s, crate };
}

for (const [where, x, y, angle] of [
  ['above the planet', 0, 700, 0],
  ['right of the planet, facing it', PLANET + 80, 0, 180],
  ['below the planet, facing it', 0, -PLANET - 80, 90],
] as const) {
  test(`a repair crate appears by a ship ${where}, clear of the planet`, () => {
    const { w, s, crate } = crateCalled(x, y, angle);
    assert.ok(w.arena.distance(crate, w.centralBody) > w.centralBody.r + crate.r, 'not in the planet');
    assert.ok(w.arena.distance(crate, s) < 300);
  });

  test(`a repair crate called ${where} gives half a crew to whoever touches it`, () => {
    const { w, s, crate } = crateCalled(x, y, angle);
    run(w, w.game.powerUps.arrivalSeconds + 0.1);
    Object.assign(s, { x: crate.x, y: crate.y });
    run(w, 0.1);
    assert.equal(s.crew, 1 + Math.round(s.crewMax * help.crate.crewShare));
    assert.equal(w.powerUps.length, 0);
  });
}

/** This ship was lost `ago` seconds ago. */
function markLost(s: Ship, ago = 0) {
  s.alive = false;
  s.lostFor = ago;
}

/** Ship 0 has called a volley at the enemy ahead of it, with its own ships and another enemy about, and the volley has flown. */
function volleyFlown() {
  const w = fight(),
    [s, partner, third, foe, other] = w.ships;
  Object.assign(s, { x: -1500, y: 900 });
  Object.assign(partner, { x: -1400, y: 900 });
  Object.assign(third, { x: -1450, y: 950 });
  Object.assign(foe, { x: -900, y: 900 });
  Object.assign(other, { x: 1500, y: -900 });
  const before = w.ships.map((x) => x.crew);
  assert.ok(sendHelp(w, 'volley', help));
  const fired = w.projectiles.length;
  hold(w, help.volley.seconds, [{}], ...w.ships);
  return { w, s, partner, third, foe, other, before, fired };
}

test('a volley fires every shell of every row', () => {
  assert.equal(volleyFlown().fired, help.volley.rows * help.volley.shells);
});

test('a volley hits the nearest enemy', () => {
  const { foe, before } = volleyFlown();
  assert.ok(foe.crew < before[3]);
});

test("a volley flies through the ark's own ships and leaves the farther enemy alone", () => {
  const { s, partner, third, other, before } = volleyFlown();
  assert.deepEqual(
    [s, partner, third, other].map((x) => x.crew),
    [0, 1, 2, 4].map((i) => before[i]),
  );
});

test('a volley for another ship comes from behind that one', () => {
  const { w, s, third } = volleyFlown();
  Object.assign(third, { x: 1300, y: -900 });
  w.projectiles.length = 0;
  assert.ok(sendHelp(w, 'volley', help, 2));
  assert.ok(w.projectiles.length);
  assert.ok(w.projectiles.every((shell) => w.arena.distance(shell, third) < w.arena.distance(shell, s)));
});

test('a ship in reserve does not come by itself', () => {
  const { w, spare } = reserveWaiting();
  assert.ok(!spare.alive);
  assert.deepEqual(w.sidesLeft(), [OURS, THEIRS]);
});

test('there is only one seat to call a ship into', () => {
  const { w } = reserveWaiting();
  assert.ok(sendHelp(w, 'reserve', help));
  assert.ok(!canHelp(w, 'reserve'));
});

test('a ship called early comes in as a fourth beside the three', () => {
  const w = reserveIn();
  assert.ok(w.ships.at(-1)!.alive);
  assert.equal(w.ships.at(-1)!.nth, 3);
});

test('once the reserve is in, nobody is left to take the place of a lost ship', () => {
  const w = reserveIn();
  markLost(w.ships[0]);
  run(w, 8);
  assert.ok(!w.ships[0].alive);
});

/** Every ship of the ark that is flying is lost, and none is to come. The one in reserve has not been called. */
function allLostButTheReserve() {
  const w = fight();
  // (Everyone at once, the first to come after them too.)
  w.fleets[0] = w.fleets[1] = w.fleets[2] = w.fleets[5] = [A, B, C];
  for (const s of w.ships.slice(0, 3)) s.alive = false;
  return w;
}

test('the empty seat keeps no fight going: without the others and a reserve, it is lost', () => {
  assert.deepEqual(allLostButTheReserve().sidesLeft(), [THEIRS]);
});

test('the camera does not look at the empty seat', () => {
  const w = allLostButTheReserve();
  assert.ok(!framed(w).includes(w.ships[5]));
});

test('there is nobody to help once only the empty seat is left', () => {
  const w = allLostButTheReserve();
  assert.ok(!canHelp(w, 'crate') && !canHelp(w, 'volley') && !canHelp(w, 'reserve'));
});

test('with no more than three ships there is none to send', () => {
  const w = fight([A, B, C]);
  assert.equal(w.ships.length, 5);
  assert.ok(!canHelp(w, 'reserve') && canHelp(w, 'crate') && canHelp(w, 'volley'));
});

test('nothing can be called once the fight is decided', () => {
  const w = fight([A, B, C]);
  w.endTimer = 1;
  assert.ok(!sendHelp(w, 'crate', help));
  assert.equal(w.powerUps.length, 0);
});

test('a crew that flies by itself calls for a crate at half its people', () => {
  const w = fight(),
    [s] = w.ships;
  assert.equal(crewCallsFor(w, help), null);
  s.crew = Math.floor(s.crewMax / 2);
  assert.equal(crewCallsFor(w, help), 'crate');
});

test('a crew that may call twice waits with the second crate until the first is gone', () => {
  const w = fight([A, B, C, C]);
  w.ships[0].crew = 1;
  assert.ok(sendHelp(w, 'crate', help));
  assert.equal(crewCallsFor(w, help), null);
  w.powerUps = [];
  assert.equal(crewCallsFor(w, help), 'crate');
});

/** The ark's help, with only these kinds of it. */
const only = (...kinds: HelpKind[]) => ({ ...help, calls: Object.fromEntries(kinds.map((kind) => [kind, 1])) });
/** A fight in which the first ship is nearly lost. */
function nearlyLost(fleet?: (typeof A)[]): Fight {
  const w = fight(fleet);
  w.ships[0].crew = 1;
  return w;
}

test('nobody gets help that the ark does not have', () => {
  assert.equal(sendHelp(nearlyLost([A, B, C, C]), 'crate', only('volley')), false);
});

test('the crew calls for one kind of help that the ark has', () => {
  const w = nearlyLost([A, B, C, C]);
  assert.deepEqual(
    [only('volley'), only('volley', 'reserve'), only('reserve', 'crate')].map((has) => crewCallsFor(w, has)),
    ['volley', 'reserve', 'crate'],
  );
});

test('the crew calls for nothing while a ship that was sent is on its way', () => {
  const w = nearlyLost([A, B, C, C]);
  assert.ok(sendHelp(w, 'reserve', help));
  assert.equal(crewCallsFor(w, help), null);
});

/** The same, with one of the enemies still to come. */
function enemyToCome(): Fight {
  const w = nearlyLost();
  w.ships.find((s) => s.side === THEIRS)!.onCall = 'called';
  return w;
}

test('the crew calls for a volley also while an enemy is still to come', () => {
  assert.equal(crewCallsFor(enemyToCome(), only('volley')), 'volley');
});

test('the crew calls for no second volley while one is flying', () => {
  const w = enemyToCome();
  assert.ok(sendHelp(w, 'volley', help));
  w.step([]);
  assert.equal(crewCallsFor(w, only('volley')), null);
});

/** With this many ships in reserve, the first ship was lost `dead` seconds ago, and the ark is asked for a ship. */
function askedWhileLost(reserve: number, dead: number) {
  const w = fight([A, B, C, C, A].slice(0, 3 + reserve));
  run(w, 8); // (longer than anyone who is lost waits)
  markLost(w.ships[0], dead);
  run(w, w.dt / 2);
  const named = nextInReserve(w),
    sent = sendHelp(w, 'reserve', help),
    seat = w.ships[5];
  seat.lostFor = 0;
  const framedThen = framed(w).includes(seat);
  return { w, named, sent, seat, framedThen };
}
for (const [reserve, dead] of [
  [1, 0.5],
  [1, 2],
  [1, 2.9],
  [2, 0],
  [2, 0.5],
  [2, 2],
  [2, 2.9],
]) {
  const what = `with ${reserve} in reserve and a ship lost for ${dead} s`;
  test(`${what}, ${reserve === 2 ? 'the second of them can be called' : 'none can be called'}`, () => {
    const { named, sent, framedThen } = askedWhileLost(reserve, dead);
    assert.equal(named?.id, reserve === 2 ? A.id : undefined);
    assert.equal(sent, reserve === 2);
    assert.ok(!framedThen, 'the camera waits for it');
  });

  test(`${what}, the lost ship's place is taken first${reserve === 2 ? ', and then the named one comes' : ''}`, () => {
    const { w, named, seat } = askedWhileLost(reserve, dead);
    seat.lostFor = Math.min(1.5, w.ships[0].lostFor);
    run(w, 6);
    assert.equal(w.ships[0].cfg.id, C.id);
    assert.ok(w.ships[0].alive);
    if (reserve === 2) assert.deepEqual([w.ships[5].alive, w.ships[5].cfg.id], [true, named?.id]);
  });
}

/**
 * The crew that a volley of ship 0 takes from an enemy level with it, or null if it can't be called. Their places are given
 * along x. With `behind`, they are level with the planet's middle, not high above it. The other enemy is cloaked.
 */
function volleyTakes(from: number, to: number, { cloak = 0, behind = false } = {}) {
  const w = fight(),
    [s, partner, third, foe, other] = w.ships,
    y = behind ? 0 : 1000;
  Object.assign(s, { x: from, y });
  Object.assign(foe, { x: to, y, cloak });
  Object.assign(other, { cloak: 99, x: 0, y: -1300 });
  Object.assign(partner, { x: -200, y: -1200 });
  Object.assign(third, { x: 200, y: -1200 });
  const crew = foe.crew;
  if (!canHelp(w, 'volley')) return null;
  sendHelp(w, 'volley', help);
  hold(w, help.volley.seconds, [{}], ...w.ships);
  return crew - foe.crew;
}

test('a volley is not for a cloaked ship', () => {
  assert.equal(volleyTakes(-1000, 0, { cloak: 99 }), null);
});

test('a volley reaches across the arena', () => {
  for (const away of [600, 1650, 2300]) assert.ok(volleyTakes(-1200, -1200 + away)! > 0, `${away} away`);
});

test('a volley gets past a planet behind the ship', () => {
  for (const gap of [40, 200, 400])
    assert.ok(volleyTakes(PLANET + gap, PLANET + gap + 600, { behind: true })! > 0, `the planet ${gap} behind`);
});

/** Ship 0, that far right of the planet and flying into it at this speed, has called a crate. The ships are then far off. */
function crateCalledDiving(away: number, speed: number) {
  const w = fight([A, B, C, A], calm),
    [s] = w.ships;
  unhurt(w.ships);
  Object.assign(s, { x: away, y: 0, vx: -speed, vy: 0, angle: Math.PI });
  sendHelp(w, 'crate', help);
  const [crate] = w.powerUps;
  for (const x of w.ships) Object.assign(x, { x: -2000, y: -1300 });
  return { w, crate };
}

for (const [away, speed] of [
  [500, 200],
  [700, 300],
  [900, 300],
  [1200, 400],
])
  test(`a crate called ${away} from the planet, flying into it at ${speed}, circles it instead`, () => {
    const { w, crate } = crateCalledDiving(away, speed);
    hold(w, 6, [{}], ...w.ships);
    assert.ok(crate.alive);
  });

/** A fight with the arena's own power-ups, up to when the first of them comes. With `call`, the ark has just sent a crate. */
function untilItsOwnPowerUp({ call = false } = {}) {
  const rules = { ...weightless, powerUps: { ...weightless.powerUps, enabled: true } };
  const w = fight([A, B, C, A], rules),
    [s] = w.ships;
  if (call) {
    sendHelp(w, 'crate', help);
    w.powerUps[0].t = 0.1;
  }
  for (let i = 0; i < 60 / w.dt; i++) {
    hold(w, w.dt, [{}], ...w.ships);
    if (w.powerUps.some((p) => !p.sent)) return { w, s, at: w.time };
  }
  throw new Error('none came');
}

test("a crate doesn't keep the arena's own power-ups away", () => {
  const { at } = untilItsOwnPowerUp();
  near(untilItsOwnPowerUp({ call: true }).at, at, 0.1);
});

test('pilots find a crate beside another power-up that they do not fetch', () => {
  const { w, s } = untilItsOwnPowerUp();
  w.powerUps[0].what = { name: 'Nothing', weight: 1, color: '#ffffff' };
  assert.equal(new AIPilot(w, s).powerUpToFetch(), null);
  s.crew = 1;
  sendHelp(w, 'crate', help);
  w.powerUps[1].presence = 1;
  assert.ok(new AIPilot(w, s).powerUpToFetch());
});

const { controls } = loadConfig(readJson);
/** Player 1's keys as they were tweaked before the ark had one, with E taken for the special. */
const withE = () => {
  const [one, ...others] = controls.players;
  return [{ ...one, secondary: 'KeyE' }, ...others];
};

for (const [what, customKeys, ark] of [
  ['with E for a special keep it, and the ark goes without', { players: withE() }, undefined],
  ['with E for the mode key keep it, and the ark goes without', { mode: 'KeyE' }, undefined],
  ['that leave E free give it to the ark', {}, 'KeyE'],
] as const)
  test(`keys saved before the ark had one, ${what}`, () => {
    assert.equal(controlsFor({ keyLayout: 'custom', customKeys }, controls).ark, ark);
  });

test('a tweak that takes E for a special is no problem to report', () => {
  const problems: unknown[] = [];
  loadConfig(
    (file) => {
      const json = readJson(file);
      return file.endsWith('controls.json') ? { ...(json as object), players: withE() } : json;
    },
    (found) => {
      problems.push(...found);
    },
  );
  assert.deepEqual(problems, []);
});

/** A singularity that ship `s` has opened at this place. */
function singularityAt(w: Fight, s: Ship, at: { x: number; y: number }) {
  const ab = ability(byId('singularity_frigate'), 'secondary', 'projectile');
  openWell(w, spawnProjectile(w, s, { ...at, angle: s.angle, speed: 0, ab }));
}

/** Where a crate is sent that ship 0 calls from high above the planet, also with a singularity at `hole`. */
function crateSent(hole?: { x: number; y: number }) {
  const w = fight(),
    [s] = w.ships;
  put(s, 0, 700, { crew: 1 });
  if (hole) singularityAt(w, s, hole);
  assert.ok(sendHelp(w, 'crate', help));
  const { x, y, r } = w.powerUps[0];
  return { w, x, y, r };
}

test("a repair crate doesn't appear on a singularity", () => {
  const { x, y } = crateSent(),
    other = crateSent({ x, y });
  assert.ok(other.w.clearOfSolidBodies(other, other.r));
});

test("with the best repair crates a call fills the energy of all the ark's ships", () => {
  const w = fight([A, B, C, C]),
    own = w.ships.filter((s) => s.side === OURS && s.alive);
  for (const s of w.ships) s.energy = 0;
  assert.ok(sendHelp(w, 'crate', { ...help, energy: true }));
  assert.ok(own.length > 0 && own.every((s) => s.energy === s.cfg.energy.max));
  assert.ok(w.ships.filter((s) => s.side === THEIRS).every((s) => s.energy === 0));
});

test("an ordinary crate fills nobody's energy", () => {
  const w = fight();
  w.ships[0].energy = 0;
  assert.ok(sendHelp(w, 'crate', help));
  assert.equal(w.ships[0].energy, 0);
});
