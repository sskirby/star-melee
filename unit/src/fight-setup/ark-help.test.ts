// What the ark does for its ships in a battle of the campaign, once (src/fight-setup/ark-help.ts): a repair crate, a volley, or a ship
// of the reserve early (and a turned enemy: unit/src/fight-setup/ark-help.turncoat.test.ts), called with a key while the fight goes on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AIPilot } from '../../../src/ai/ai.ts';
import { degrees, toRadians } from '../../../src/maths/angles.ts';
import { canHelp, crewCallsFor, nextInReserve, sendHelp, type HelpKind } from '../../../src/fight-setup/ark-help.ts';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { World } from '../../../src/sim/sim.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { framed } from '../../../src/sim/framing.ts';
import { controlsFor } from '../../../src/settings/key-layouts.ts';
import { byId, calm, hold, run, weightless } from '../sim/arena.ts';
import { openWell, spawnProjectile } from '../../../src/sim/projectiles.ts';
import { ability, readJson } from '../../support/helpers.ts';
import { battle, reserveWaiting, reserveIn } from './ark-help.set-up.ts';

const loaded = loadConfig(readJson),
  campaign = campaignRules(loaded),
  { help } = campaign;
const A = byId('iron_swarm'),
  B = byId('chrome_raider'),
  C = byId('talon_interceptor');

test('a repair crate appears by the ship, clear of the planet, and gives half a crew to whoever touches it', () => {
  const { r } = battle().centralBody;
  for (const [x, y, angle] of [
    [0, 700, 0],
    [r + 80, 0, 180],
    [0, -r - 80, 90],
  ]) {
    const w = battle(),
      [s] = w.ships;
    Object.assign(s, { x, y, angle: toRadians(degrees(angle)), crew: 1, vx: 0, vy: 0 });
    assert.ok(sendHelp(w, 'crate', help));
    const [crate] = w.powerUps;
    assert.ok(w.arena.distance(crate, w.centralBody) > w.centralBody.r + crate.r, 'not in the planet');
    assert.ok(w.arena.distance(crate, s) < 300);
    run(w, w.game.powerUps.arrivalSeconds + 0.1);
    Object.assign(s, { x: crate.x, y: crate.y });
    run(w, 0.1);
    assert.equal(s.crew, 1 + Math.round(s.crewMax * help.crate.crewShare));
    assert.equal(w.powerUps.length, 0);
  }
});

/** Ship 0 has called a volley at the enemy ahead of it, with its own ships and another enemy about, and the volley has flown. */
function volleyFlown() {
  const w = battle(),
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
  assert.deepEqual(w.sidesLeft(), [0, 1]);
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
  w.ships[0].alive = false;
  w.ships[0].lostFor = 0;
  run(w, 8);
  assert.ok(!w.ships[0].alive);
});

test('the empty seat keeps no battle going: without the others and a reserve, it is lost', () => {
  const w = battle();
  // (Everyone at once, the first to come after them too.)
  w.fleets[0] = w.fleets[1] = w.fleets[2] = w.fleets[5] = [A, B, C];
  for (const s of w.ships.slice(0, 3)) s.alive = false;
  assert.deepEqual(w.sidesLeft(), [1]);
  assert.ok(!framed(w).includes(w.ships[5]), 'nor does the camera look at it');
  assert.ok(!canHelp(w, 'crate') && !canHelp(w, 'volley') && !canHelp(w, 'reserve'), 'and there is nobody to help');
});

test('with no more than three ships there is none to send, and nothing can be called once it is decided', () => {
  const w = battle([A, B, C]);
  assert.equal(w.ships.length, 5);
  assert.ok(!canHelp(w, 'reserve') && canHelp(w, 'crate') && canHelp(w, 'volley'));
  w.endTimer = 1;
  assert.ok(!sendHelp(w, 'crate', help));
  assert.equal(w.powerUps.length, 0);
});

test('a crew that flies by itself calls for a crate at half its people', () => {
  const w = battle(),
    [s] = w.ships;
  assert.equal(crewCallsFor(w, help), null);
  s.crew = Math.floor(s.crewMax / 2);
  assert.equal(crewCallsFor(w, help), 'crate');
});

test('a crew that may call twice waits with the second crate until the first is gone', () => {
  const w = battle([A, B, C, C]);
  w.ships[0].crew = 1;
  assert.ok(sendHelp(w, 'crate', help));
  assert.equal(crewCallsFor(w, help), null);
  w.powerUps = [];
  assert.equal(crewCallsFor(w, help), 'crate');
});

/** The ark's help, with only these kinds of it. */
const only = (...kinds: HelpKind[]) => ({ ...help, calls: Object.fromEntries(kinds.map((kind) => [kind, 1])) });
/** A battle in which the first ship is nearly lost. */
function nearlyLost(fleet?: (typeof A)[]): World {
  const w = battle(fleet);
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
function enemyToCome(): World {
  const w = nearlyLost();
  w.ships.find((s) => s.side)!.onCall = 'called';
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
  const w = battle([A, B, C, C, A].slice(0, 3 + reserve));
  run(w, 8); // (longer than anyone who is lost waits)
  w.ships[0].alive = false;
  w.ships[0].lostFor = dead;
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

test('a volley is not for a cloaked ship, reaches across the arena, and gets past a planet behind the ship', () => {
  const lost = (from: number, to: number, cloak = 0, behind = 0) => {
    const w = battle(),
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
  };
  assert.equal(lost(-1000, 0, 99), null);
  for (const away of [600, 1650, 2300]) assert.ok(lost(-1200, -1200 + away)! > 0, `${away} away`);
  const { r } = battle().centralBody;
  for (const gap of [40, 200, 400]) assert.ok(lost(r + gap, r + gap + 600, 0, 1)! > 0, `the planet ${gap} behind`);
});

test('a crate called on the way into the planet circles it instead', () => {
  for (const [away, speed] of [
    [500, 200],
    [700, 300],
    [900, 300],
    [1200, 400],
  ]) {
    const w = battle([A, B, C, A], calm),
      [s] = w.ships;
    for (const x of w.ships) x.invuln = 99;
    Object.assign(s, { x: away, y: 0, vx: -speed, vy: 0, angle: Math.PI });
    sendHelp(w, 'crate', help);
    const [crate] = w.powerUps;
    for (const x of w.ships) Object.assign(x, { x: -2000, y: -1300 });
    hold(w, 6, [{}], ...w.ships);
    assert.ok(crate.alive, `${away} away at ${speed}`);
  }
});

test("a crate doesn't keep the arena's own power-ups away, and pilots find it beside one", () => {
  const rules = { ...weightless, powerUps: { ...weightless.powerUps, enabled: true } },
    first = (call: boolean) => {
      const w = battle([A, B, C, A], rules),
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
    };
  const { w, s, at } = first(false);
  assert.ok(Math.abs(first(true).at - at) < 0.1);
  w.powerUps[0].what = { name: 'Nothing', weight: 1, color: '#ffffff' };
  assert.equal(new AIPilot(w, s).powerUpToFetch(), null);
  s.crew = 1;
  sendHelp(w, 'crate', help);
  w.powerUps[1].presence = 1;
  assert.ok(new AIPilot(w, s).powerUpToFetch());
});

test('keys saved before the ark had one: E stays what it was, and the ark goes without', () => {
  const { controls } = loadConfig(readJson),
    [one, ...others] = controls.players,
    players = [{ ...one, secondary: 'KeyE' }, ...others];
  assert.equal(controlsFor({ keyLayout: 'custom', customKeys: { players } }, controls).ark, undefined);
  assert.equal(controlsFor({ keyLayout: 'custom', customKeys: { mode: 'KeyE' } }, controls).ark, undefined);
  assert.equal(controlsFor({ keyLayout: 'custom', customKeys: {} }, controls).ark, 'KeyE');
  // A tweak that does the same is no problem to report.
  const problems: unknown[] = [];
  loadConfig(
    (file) => {
      const json = readJson(file);
      return file.endsWith('controls.json') ? { ...(json as object), players } : json;
    },
    (found) => {
      problems.push(...found);
    },
  );
  assert.deepEqual(problems, []);
});

test("a repair crate doesn't appear on a singularity", () => {
  const sent = (hole?: { x: number; y: number }) => {
    const w = battle(),
      [s] = w.ships;
    Object.assign(s, { x: 0, y: 700, crew: 1, vx: 0, vy: 0 });
    if (hole)
      openWell(
        w,
        spawnProjectile(w, s, {
          ...hole,
          angle: s.angle,
          speed: 0,
          ab: ability(byId('singularity_frigate'), 'secondary', 'projectile'),
        }),
      );
    assert.ok(sendHelp(w, 'crate', help));
    const { x, y, r } = w.powerUps[0];
    return { w, x, y, r };
  };
  const { x, y } = sent(),
    other = sent({ x, y });
  assert.ok(other.w.clearOfBodies(other, other.r));
});

test("with the best repair crates a call fills the energy of all the ark's ships", () => {
  const w = battle([A, B, C, C]),
    own = w.ships.filter((s) => s.side === 0 && s.alive);
  for (const s of w.ships) s.energy = 0;
  assert.ok(sendHelp(w, 'crate', { ...help, energy: true }));
  assert.ok(own.length > 0 && own.every((s) => s.energy === s.cfg.energy.max));
  assert.ok(w.ships.filter((s) => s.side).every((s) => s.energy === 0));
});

test("an ordinary crate fills nobody's energy", () => {
  const w = battle();
  w.ships[0].energy = 0;
  assert.ok(sendHelp(w, 'crate', help));
  assert.equal(w.ships[0].energy, 0);
});
