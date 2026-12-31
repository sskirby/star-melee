// A ship to protect from rocks (src/sim/ward.ts): the rocks that are sent at it and the forecast of them, what they do to it,
// how the battle ends, the computer pilots that guard it, the marks on the screen, and the campaign's quest for it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Mesh, RingGeometry } from 'three';
import { QUARTER_TURN, turned } from '../../../src/maths/angles.ts';
import { World, type WorldOptions } from '../../../src/sim/sim.ts';
import { AIPilot } from '../../../src/ai/ai.ts';
import { Campaign, parseCampaign } from '../../../src/campaign/campaign.ts';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { crewLeft, howItWent } from '../../../src/campaign/campaign-battle.ts';
import { battleResult, holdText } from '../../../src/campaign/campaign-words.ts';
import { framed, unseen } from '../../../src/sim/framing.ts';
import { MOST_ASTEROIDS } from '../../../src/sim/hazard-level.ts';
import { hashWorld, loadWorld, saveWorld } from '../../../src/sim/netstate.ts';
import { hasFoes, questsOf } from '../../../src/campaign/quests.ts';
import { markHue, markSpot, markSpots, type Sides } from '../../../src/render/rock-marks.ts';
import { fromNow, incoming, lookOf, LOOK_AHEAD, wardLost } from '../../../src/sim/ward.ts';
import { destroyAsteroid } from '../../../src/sim/damage.ts';
import type { WardView } from '../../../src/render/views/ward.ts';
import type { Asteroid } from '../../../src/sim/entities.ts';
import { setOut } from '../../../integration/support/campaign-game.ts';
import { openGame } from '../../../integration/support/bare-game.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { byId, calm, config } from './arena.ts';
import { readJson } from '../../support/helpers.ts';
import { wellEquipped } from '../campaign/equipped.ts';
import { rampUp } from '../../../src/maths/curves.ts';
import { battleTheme } from '../../../src/fight-setup/battle-setting.ts';

const loaded = loadConfig(readJson), { ships } = loaded, campaign = campaignRules(loaded), spec = campaign.wards, A = byId('starwing_brawler');

/** Ships of one side with a ship to protect, and no other rocks than those sent at it. */
function battle({ fleet = [A], change = {}, seed = 4, seconds = 60, ...more }: WorldOptions & { fleet?: typeof ships; change?: object; seconds?: number } = {}): World {
  return new World(calm, fleet.map((s) => ({ ship: s, side: 0 })), {
    seed, theme: battleTheme(calm, 'low', seed, { shower: true, body: 'planet' }), holdOut: { side: 0, seconds, toTheEnd: true }, ward: { side: 0, spec: { ...spec, ...change }, look: lookOf(A) }, ...more,
  });
}
const NO_ROCKS = { rocks: { ...spec.rocks, first: 999 } };
/** A rock that flies straight at the ship to protect from the side away from the central body. */
function rockAt(w: World, away = 500, speed = 200, r = 30): Asteroid {
  const [e] = w.wards, out = w.arena.bearing(w.centralBody, e), at = w.arena.pointFrom(e, out, away);
  return w.spawnAsteroid({ ...at, vx: -Math.cos(out) * speed, vy: -Math.sin(out) * speed, r });
}
const until = (w: World, done: () => boolean, seconds = 70) => { while (!done() && w.time < seconds) w.step(); assert.ok(done(), `not by ${w.time.toFixed(1)} s`); };

type Came = { t: number; away: number; hidden: boolean };
type Box = { left: number; top: number; width: number; height: number };
/** 59 seconds of rocks at a ship that can't be destroyed, with nobody stopping them. */
function shelled(seed: number) {
  const w = battle({ seed, change: { hp: 1e6 } }), [e] = w.wards, at = { x: e.x, y: e.y }, came: Came[] = [], known = new Set(w.asteroids.map((a) => a.id));
  let hits = 0, hp = e.hp;
  while (w.time < 59) {
    Object.assign(w.ships[0], { x: e.x, y: e.y, vx: 0, vy: 0, invuln: 9 }); // (over it, so that all look there)
    w.step();
    for (const a of w.asteroids) if (!known.has(a.id)) { known.add(a.id); came.push({ t: w.time, away: w.arena.distance(a, e), hidden: unseen(w, a) }); }
    if (e.hp < hp) { hits++; hp = e.hp; }
  }
  return { at, end: { x: e.x, y: e.y }, came, hits };
}
/** Three such minutes, flown once: they take a while. */
let flownShowers: ReturnType<typeof shelled>[] | undefined;
const showers = () => (flownShowers ??= [1, 2, 3].map(shelled));

test('the ship to protect stays where it is', () => {
  for (const { at, end } of showers()) assert.deepEqual(end, at);
});

test('rocks come faster and faster', () => {
  for (const { came } of showers()) {
    assert.ok(came.length >= 15 && came.length <= 26, `${came.length} came`);
    const early = came.filter(({ t }) => t < 20).length, late = came.filter(({ t }) => t > 39).length;
    assert.ok(late > early * 1.4, `${early} in the first 20 seconds, ${late} in the last`);
  }
});

test('rocks come from far off, where nobody sees them appear', () => {
  for (const { came } of showers()) {
    assert.ok(came.length);
    assert.ok(came.every(({ away }) => away > 700), 'none appears close by');
    assert.ok(came.every(({ hidden }) => hidden), 'and nobody sees one appear');
  }
});

test('with nobody there to stop them, the rocks hit', () => {
  for (const { came, hits } of showers()) {
    const due = came.filter(({ t }) => t < 50).length;
    assert.ok(due && hits >= due * 0.85, `${hits} hit, ${due} had the time to`); // (some knock into each other)
  }
});

/** A rock near by and one farther off fly at the ship, and one hangs where it hits nothing. */
function threeRocks() {
  const w = battle({ change: NO_ROCKS }), [e] = w.wards;
  const near = rockAt(w, 500), far = rockAt(w, 1100, 180, 24);
  const past = w.spawnAsteroid({ ...w.arena.pointFrom(e, w.arena.bearing(e, near), 800), vx: 0, vy: 0, r: 20 });
  const [first, second, ...rest] = incoming(w);
  return { w, e, near, far, past, first, second, rest };
}

test('the forecast lists the rocks that will hit, soonest first', () => {
  const { near, far, past, first, second, rest } = threeRocks();
  assert.deepEqual([first.rock.id, second.rock.id, rest.length], [near.id, far.id, 0], `not ${past.id}, which goes nowhere near`);
});

test('the forecast of a rock starts where it is, and looks only so far ahead', () => {
  const { first, second } = threeRocks();
  for (const one of [first, second]) {
    assert.deepEqual(one.path[0], { x: one.rock.x, y: one.rock.y });
    assert.ok(one.seconds < LOOK_AHEAD);
  }
});

test('a rock hits when and where the forecast said', () => {
  const { w, e, near, first } = threeRocks();
  until(w, () => !near.alive);
  assert.ok(Math.abs(w.time - first.seconds) < 0.15, `${w.time} s, forecast ${first.seconds}`);
  assert.ok(w.arena.distance(near, first.path.at(-1)!) < 25);
  assert.ok(e.hp < e.maxHp);
});

test('a rock that is knocked off its course, shot, on a claw, or stopped by the central body is not forecast to hit', () => {
  const w = battle({ change: NO_ROCKS }), [e] = w.wards, a = rockAt(w, 600), marked = () => incoming(w).length;
  assert.equal(marked(), 1);
  const { vx, vy } = a;
  Object.assign(a, { vx: vx - vy * 0.5, vy: vy + vx * 0.5 });
  assert.equal(marked(), 0);
  Object.assign(a, { vx, vy, held: { side: 0 } });
  assert.equal(marked(), 0);
  delete a.held;
  a.alive = false;
  assert.equal(marked(), 0);
  // From the far side, straight through the middle.
  const out = w.arena.bearing(e, w.centralBody), b = w.arena.pointFrom(w.centralBody, out, 700);
  w.spawnAsteroid({ ...b, vx: -Math.cos(out) * 250, vy: -Math.sin(out) * 250, r: 20 });
  assert.equal(marked(), 0);
});

/** A rock of size 40 has hit the ship. `before`: how many rocks there were as it flew. */
function rockHit() {
  const w = battle({ change: NO_ROCKS }), [e] = w.wards, a = rockAt(w, 200, 200, 40), before = w.asteroids.length;
  until(w, () => !a.alive);
  return { w, e, before };
}

test('a rock does damage by its size to the ship that it hits', () => {
  const { e } = rockHit();
  assert.equal(e.hp, e.maxHp - 40 * spec.damagePerRadius);
});

test('a rock breaks up on the ship, in no pieces that could hit it again', () => {
  const { w, before } = rockHit();
  assert.ok(w.asteroids.length < before);
});

test('shots and ships do the ship to protect no damage, and flying into it costs no crew', () => {
  const { w, e } = rockHit(), [s] = w.ships;
  Object.assign(s, { ...w.arena.pointFrom(e, w.arena.bearing(w.centralBody, e), 200), vx: 0, vy: 0, angle: w.arena.bearing(w.centralBody, e) + Math.PI, energy: 99 });
  for (let i = 0; i < 60; i++) w.step([{ primary: i % 20 === 0 }]);
  Object.assign(s, { x: e.x, y: e.y });
  const { crew } = s;
  w.step();
  assert.deepEqual([e.hp, s.crew], [e.maxHp - 40, crew]);
});

test('when its drive is ready it jumps away and the battle is won, also with nobody to fight', () => {
  const w = battle({ change: NO_ROCKS, seconds: 5 }), gone: string[] = [];
  w.onEvent = (ev) => gone.push(ev.type);
  assert.match(holdText(w), /^Jump drive ready in 5 s$/);
  until(w, () => w.held);
  w.step();
  assert.deepEqual([w.wards.length, wardLost(w), gone.includes('gate'), holdText(w)], [0, false, true, '']);
  until(w, () => w.over);
  assert.equal(w.winner, 0);
  assert.deepEqual(howItWent(w), [[[A.crew], []], 1, true, undefined, [], false]);
});

test('if it is destroyed the battle is lost, though our ships are there and the time runs out during the end', () => {
  const w = battle({ change: { ...NO_ROCKS, hp: 10 }, seconds: 2.6 });
  rockAt(w, 500, 200);
  until(w, () => !w.wards.length);
  assert.ok(wardLost(w));
  assert.deepEqual(incoming(w), []);
  until(w, () => w.over);
  assert.deepEqual([w.winner, w.held, howItWent(w)[2]], [-1, false, false]);
});

test('with all of our ships lost it is lost too', () => {
  const w = battle({ change: NO_ROCKS });
  w.damageShip(w.ships[0], 999);
  until(w, () => w.over);
  assert.deepEqual([w.winner, w.held], [-1, false]);
});

test('the camera keeps it in view, no rock starts beside it, and a saved world has it', () => {
  const w = battle({ theme: battleTheme(config, 'high', 4, { shower: true, asteroids: 3 }) }), [e] = w.wards;
  assert.ok(framed(w).some((f) => f.id === e.id));
  assert.ok(w.asteroids.length > 15 && w.asteroids.every((a) => w.arena.distance(a, e) > a.r + e.r + 100));
  for (let i = 0; i < 200; i++) w.step();
  const v = battle();
  loadWorld(v, JSON.parse(JSON.stringify(saveWorld(w))));
  assert.deepEqual(v.wards, w.wards);
});

test('computer pilots keep rocks off it: far fewer reach it than with nobody there', () => {
  let guarded = 0, alone = 0;
  for (const seed of [900, 901, 902, 903]) for (const fly of [true, false]) {
    const w = battle({ seed, fleet: ['iron_swarm', 'chrome_raider', 'starwing_brawler'].map(byId), change: { hp: 1e6 } }), [e] = w.wards, pilots = w.ships.map((s) => new AIPilot(w, s, 'normal'));
    if (!fly) for (const s of w.ships) Object.assign(s, { invuln: 999 });
    while (w.time < 45) w.step(fly ? pilots.map((p) => p.update()) : []);
    if (fly) guarded += e.maxHp - e.hp; else alone += e.maxHp - e.hp;
  }
  assert.ok(guarded < alone * 0.6, `${Math.round(guarded)} damage with them, ${Math.round(alone)} without`);
});

test('a pilot whose lasers aim themselves fires them at a rock on its way to the ship', () => {
  const w = battle({ fleet: [byId('nova_ascendant')], change: NO_ROCKS }), [s] = w.ships, [e] = w.wards, pilot = new AIPilot(w, s);
  const rock = rockAt(w, 500, 60), hp = rock.hp;
  // (Beside the rock's path and at rest, so that it is no danger to the pilot itself.)
  const out = w.arena.bearing(w.centralBody, e), side = turned(out, QUARTER_TURN);
  Object.assign(s, w.arena.pointFrom(w.arena.pointFrom(e, out, 400), side, 150), { vx: 0, vy: 0, angle: side });
  while (w.time < 1) w.step([pilot.update()]);
  assert.ok(rock.hp < hp, 'no laser hit it');
});

test('two pilots go for two rocks, and one with nothing to do comes back to the ship', () => {
  const w = battle({ fleet: [A, A], change: NO_ROCKS }), [e] = w.wards, [a, b] = w.ships, [p, q] = w.ships.map((s) => new AIPilot(w, s, 'normal')), out = w.arena.bearing(w.centralBody, e);
  Object.assign(a, w.arena.pointFrom(e, out, 300));
  Object.assign(b, w.arena.pointFrom(e, out, 1100));
  const near = rockAt(w, 600), far = rockAt(w, 1300);
  assert.deepEqual([p.rockToStop()!.id, q.rockToStop()!.id], [near.id, far.id]);
  near.alive = far.alive = false;
  assert.equal(p.rockToStop(), null);
  b.alive = false;
  Object.assign(a, { ...w.arena.pointFrom(e, out, 900), vx: 0, vy: 0 });
  for (let i = 0; i < 60 * 12; i++) w.step([p.update()]);
  assert.ok(w.arena.distance(a, e) < 450, `${w.arena.distance(a, e)} away`);
});

/** A rock flies at the ship from far off. `spot`: where its seconds go in a view this high (`h`), around the ship. */
function marked() {
  const w = battle({ change: NO_ROCKS }), { arena } = w, [e] = w.wards, a = rockAt(w, 1000), [one] = incoming(w), view = (h: number, x = e.x, y = e.y) => ({ x, y, h });
  const spot = (h: number, taken: Box[] = []) => markSpot(arena, view(h), one, 1600, 900, taken)!;
  return { arena, e, a, one, view, spot };
}

test('the seconds stand over a rock in view', () => {
  const { arena, e, a, spot } = marked(), wide = spot(2700), scale = 900 / 2700;
  assert.equal(wide.way, null);
  assert.ok(Math.abs(wide.x - (800 + arena.dx(e, a) * scale)) < 1 && wide.y < 450 - arena.dy(e, a) * scale - a.r * scale);
});

test('out of view, the seconds stand at the edge where the rock\'s path comes in, with an arrow along it', () => {
  const close = marked().spot(500), toEnd = Math.atan2(450 - close.y, 800 - close.x);
  assert.ok(close.x > 0 && close.x < 1600 && close.y > 0 && close.y < 900 && Math.min(close.x, 1600 - close.x, close.y, 900 - close.y) < 60, 'at the edge');
  assert.ok(Math.abs(close.way! - toEnd) < 0.35, 'it points at the ship');
});

test('the seconds move further in if something is there on the page', () => {
  const { spot } = marked(), close = spot(500);
  const box = { left: close.x - 60, top: close.y - 60, width: 120, height: 120 }, moved = spot(500, [box]);
  assert.ok(Math.hypot(moved.x - 800, moved.y - 450) < Math.hypot(close.x - 800, close.y - 450) - 30);
});

test('a rock of whose path nothing is in view has no seconds', () => {
  const { arena, e, a, one, view } = marked();
  assert.equal(markSpot(arena, view(400, e.x - arena.dx(e, a) * 1.2, e.y - arena.dy(e, a) * 1.2 + 600), one, 1600, 900), null);
});

test('the mark of a rock turns redder as its time runs out', () => {
  assert.deepEqual([12, 9, 4.5, 0].map(markHue), [42, 42, 21, 0]);
});

test('a rock that is on its way there is not taken out of the shower as it crosses the arena\'s edge', () => {
  const w = battle({ change: NO_ROCKS }), [e] = w.wards, [s] = w.ships, edge = w.arena.width / 2;
  // It comes over the edge out of sight, as everyone is at the ship. So does one that goes nowhere near.
  Object.assign(e, { x: edge - 1300, y: 0 });
  const a = w.spawnAsteroid({ x: 200 - edge, y: 0, vx: -250, vy: 0, r: 30 }), b = w.spawnAsteroid({ x: 200 - edge, y: 900, vx: -250, vy: 0, r: 30 });
  assert.deepEqual(incoming(w).map((one) => one.rock.id), [a.id]);
  let left = false;
  until(w, () => { Object.assign(s, { x: e.x, y: e.y, vx: 0, vy: 0, invuln: 9 }); left ||= !!b.leaving; return !a.alive; }, 12);
  assert.ok(e.hp < e.maxHp, 'it got there');
  assert.ok(left, 'and the other one leaves as ever');
});

test('a rock that would arrive only once the ship has jumped is not marked', () => {
  const w = battle({ change: NO_ROCKS }), a = rockAt(w, 800), [{ seconds }] = incoming(w);
  w.time = 60 - seconds + 0.5;
  assert.deepEqual(incoming(w), []);
  w.time -= 1;
  assert.equal(incoming(w).length, 1);
  a.leaving = true;
  assert.deepEqual(incoming(w), [], 'nor one that is on its way out');
});

test('destroyed in the very step that the time is up, it is lost', () => {
  const w = battle({ change: { ...NO_ROCKS, hp: 10 } });
  rockAt(w, spec.radius + 25);
  w.time = 60 - w.dt / 2;
  w.step();
  assert.deepEqual([w.wards.length, w.held, wardLost(w)], [0, false, true]);
});

test('the rocks sent come besides the arena\'s own, there are never too many, and none comes once it is over', () => {
  const w = battle({ change: { hp: 1e9, rocks: { ...spec.rocks, first: 0, every: [0.001, 0.001] } }, theme: battleTheme(config, 'low', 4, { shower: true, asteroids: 1 }) });
  for (let i = 0; i < 8; i++) w.step();
  assert.equal(w.asteroids.filter((a) => a.sent).length, 8);
  for (const a of w.asteroids.filter((one) => !one.sent).slice(0, 3)) a.alive = false;
  w.step();
  assert.equal(w.asteroidRespawnTimers.length, 3, 'those that are lost come back');
  while (w.asteroids.length < MOST_ASTEROIDS) w.spawnAsteroid({ x: 0, y: 1500, vx: 0, vy: 0, r: 1 }).sent = true;
  const { nextId } = w, big = w.asteroids.find((a) => a.sent)!;
  w.step();
  assert.ok(!w.asteroids.some((a) => a.id >= nextId && a.sent), 'no more than there may be');
  destroyAsteroid(w, Object.assign(big, { r: 50 }), true);
  const pieces = w.asteroids.filter((a) => a.id >= nextId);
  assert.ok(pieces.length > 1 && pieces.every((a) => a.sent), 'nor do their pieces count as the arena\'s own');
  const v = battle({ change: { rocks: { ...spec.rocks, first: 0.5 } } });
  v.damageShip(v.ships[0], 999);
  until(v, () => v.over);
  assert.ok(!v.asteroids.some((a) => a.sent));
});

test('every pilot and the screen share one forecast, and a singularity bends it', () => {
  const w = battle({ change: NO_ROCKS });
  rockAt(w, 800);
  const [one] = incoming(w);
  assert.equal(incoming(w)[0], one);
  w.step();
  const [next] = incoming(w), later = fromNow(w, one, w.dt);
  assert.notEqual(next, one);
  assert.ok(Math.abs(later.seconds - next.seconds) < 0.05);
  assert.deepEqual(later.path[0], next.path[0], 'it starts where the rock is by now');
});

test('the camera stays on the place where it was destroyed until the result', () => {
  const w = battle({ change: { ...NO_ROCKS, hp: 10 } }), [e] = w.wards, { id, x, y } = e;
  rockAt(w, 200);
  until(w, () => !w.wards.length);
  const there = () => framed(w).find((f) => f.id === id);
  assert.deepEqual([there()?.x, there()?.y, there()?.alive], [x, y, false]);
  const v = battle();
  loadWorld(v, JSON.parse(JSON.stringify(saveWorld(w))));
  assert.deepEqual(v.wardGone, w.wardGone);
  until(w, () => w.over);
  assert.equal(there(), undefined);
});

test('two copies of a battle differ if the ship to protect does', () => {
  const a = battle(), b = battle();
  assert.equal(hashWorld(a), hashWorld(b));
  b.wards[0].hp--;
  assert.notEqual(hashWorld(a), hashWorld(b));
});

test('pilots treat a rock as a thing to shoot, not as a crew to trick', () => {
  const w = battle({ change: NO_ROCKS }), pilot = new AIPilot(w, w.ships[0], 'normal');
  rockAt(w, 500);
  assert.ok(pilot.isTransport(pilot.rockToStop()!));
  assert.ok(!pilot.isTransport(w.ships[0]));
});

/** A window as wide as the arena units it shows: 1600 x 900 of them, with its top left at 0, 0. `mark`: where the seconds go for a path through these points. */
function screen() {
  const w = battle({ change: NO_ROCKS }), { arena } = w, rock = rockAt(w, 1000);
  const view = { x: 0, y: 0, h: 900 }, at = (x: number, y: number) => ({ x: x - 800, y: 450 - y });
  const mark = (points: [number, number][], taken: Box[] = [], sides?: Sides) => markSpot(arena, view, { rock, seconds: 5, path: points.map(([x, y]) => at(x, y)) }, 1600, 900, taken, sides);
  return { mark };
}
const PANEL: Box = { left: 700, top: 300, width: 200, height: 130 };

test('the seconds stand just over the rock', () => {
  assert.deepEqual(screen().mark([[800, 450], [900, 450]]), { x: 800, y: 450 - 30 - 14, way: null });
});

test('at the top of the window the seconds stand below the rock', () => {
  assert.deepEqual(screen().mark([[800, 20], [900, 450]]), { x: 800, y: 64, way: null });
});

test('the seconds stand under a panel rather than on it', () => {
  assert.deepEqual(screen().mark([[800, 450], [900, 450]], [PANEL]), { x: 800, y: 494, way: null });
});

test('the seconds don\'t hop back at once when a panel goes', () => {
  const { mark } = screen(), sides: Sides = new WeakMap(), kept = (taken: Box[]) => mark([[800, 450], [900, 450]], taken, sides)!.y;
  assert.deepEqual([kept([]), kept([PANEL]), kept([])], [406, 494, 494]);
});

/** The clock along the bottom of the window, over a rock that comes from below: there is no room right beside it. */
const CLOCK: Box = { left: 600, top: 820, width: 400, height: 50 };

/** The seconds beside a rock at this spot, under that clock or by these other things. */
const beside = (x: number, y: number, taken: Box[] = [CLOCK], sides?: Sides) => { const { x: at, y: down } = screen().mark([[x, y], [800, 100]], taken, sides)!; return [at, down]; };

test('the seconds stand still just over the clock as a rock comes up under it', () => {
  for (const y of [890, 881.5, 873, 864.5, 856, 847.5]) assert.deepEqual(beside(800, y), [800, CLOCK.top - 18], `rock at ${y}`);
});

test('the seconds stand on the side of the rock where they have the least way to go', () => {
  assert.deepEqual(beside(640, 870), [CLOCK.left - 18, 870], 'left');
  assert.deepEqual(beside(960, 870), [CLOCK.left + CLOCK.width + 18, 870], 'right');
});

test('the seconds of a rock seen for the first time stand below it if there is room only there right beside it', () => {
  assert.deepEqual(beside(800, 440, [{ left: 700, top: 400, width: 200, height: 30 }]), [800, 484]);
});

/** Something wide at this height above a rock at 800, 450 whose seconds were over it, and as much in the way left, right and below, but that there is this much less far to go below. */
function between(less: number) {
  const sides: Sides = new WeakMap(), { mark } = screen(), at = (taken: Box[]) => mark([[800, 450], [800, 100]], taken, sides)!.y;
  at([]);
  return at([{ left: 400, top: 326, width: 800, height: 100 }, { left: 400, top: 450, width: 800, height: 124 - less }]);
}
test('the seconds stay on their side of the rock while another is hardly nearer', () => assert.ok(between(10) < 450));
test('the seconds change sides when another is clearly nearer', () => assert.ok(between(40) > 450));

test('the seconds go only so far from the rock', () => {
  const tall = (height: number): Box => ({ left: 0, top: 450 - height, width: 1600, height: 450 + height });
  assert.equal(beside(800, 450, [tall(150)])[1], 450 - 150 - 18, 'as far as this they do');
  assert.equal(beside(800, 450, [tall(250)])[1], 450 - 44, 'but then they stand on it');
});

/** Where the seconds go for several rocks at once, each with a path through these points. */
function together(...paths: [number, number][][]) {
  const w = battle({ change: NO_ROCKS }), rocks = paths.map((path) => ({ rock: rockAt(w, 1000), seconds: 5, path: path.map(([x, y]) => ({ x: x - 800, y: 450 - y })) }));
  return markSpots(w.arena, { x: 0, y: 0, h: 900 }, rocks, 1600, 900, [CLOCK], new WeakMap());
}

test('an arrow stays at the edge where its path comes in, whatever other seconds are on that path', () => {
  const coming = Array.from({ length: 60 }, (_, i): [number, number] => [i * 20 - 300, 450]);
  const [, arrow] = together([[200, 494], [800, 100]], coming);
  assert.ok(arrow.way !== null && arrow.x < 60, `${arrow.x}`);
});

test('two rocks under the clock have their seconds clear of each other', () => {
  const [a, b] = together([[800, 890], [800, 100]], [[800, 830], [800, 100]]);
  assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= 18, `${a.x}, ${a.y} and ${b.x}, ${b.y}`);
});

test('the seconds stand on what fills the window rather than nowhere', () => {
  assert.deepEqual(screen().mark([[800, 450], [900, 450]], [{ left: 0, top: 0, width: 1600, height: 900 }]), { x: 800, y: 406, way: null });
});

test('the seconds stay inside the window at its corner', () => {
  const corner = screen().mark([[-10, -10], [900, 450]])!;
  assert.ok(corner.x >= 26 && corner.y >= 26, `${corner.x}, ${corner.y}`);
});

/** A path down into the window that ends at this height. */
const line = (to: number) => Array.from({ length: 30 }, (_, i): [number, number] => [800, -200 + i * (to + 200) / 29]);
for (const [where, to, taken] of [['off the edge', 895, []], ['under a panel', 860, [{ left: 700, top: 820, width: 200, height: 80 }]]] as const) {
  test(`when only the middle of a path is in view and it ends ${where}, the seconds stand on it with an arrow`, () => {
    const spot = screen().mark(line(to), [...taken]);
    assert.ok(spot && spot.y > 26 && spot.y < 70, `${spot?.y}`);
    assert.ok(Math.abs(spot.way! - Math.PI / 2) < 0.01);
  });
}

// ---------------------------------------------------------------- the campaign

function atIt(rules = campaign, seed = 3): Campaign {
  const c = Campaign.start(rules, ships, seed);
  c.state.terrain = [];
  c.state.places = c.state.places.filter((p) => p.row !== c.state.ark.row || p.col !== c.state.ark.col);
  c.state.quests = [{ id: 'cold-start', step: 1, at: { ...c.state.ark }, until: 9, guards: [] }];
  return c;
}

/** The ark is at the quest, and its battle has begun. */
function coldStart() {
  const c = atIt(), [q] = questsOf(c), { metal } = c.state;
  assert.ok(hasFoes(c, q), 'there is something to fly for');
  assert.ok(c.fightFor(q));
  return { c, metal };
}

test('the quest is a battle with nobody but us, round a planet', () => {
  const { ward, holdOut, setting, seats } = coldStart().c.battle!;
  assert.deepEqual([ward!.spec, ward!.look.id, holdOut, setting!.body, seats.every((s) => !s.side)], [spec, spec.ship, { side: 0, seconds: 60, toTheEnd: true }, 'planet', true]);
});

for (const [saved, how, title] of [[true, 'done', 'It got away safely'], [false, 'failed', 'The ship was destroyed']] as const) {
  test(`the quest is ${how} when the ship is ${saved ? 'saved' : 'destroyed'}`, () => {
    const { c, metal } = coldStart(), came = c.settle([[8, 8, 8], []], 3, saved);
    assert.deepEqual(came.quests!.map((one) => one.how), [how]);
    assert.equal(c.state.metal > metal, saved);
    assert.equal(battleResult(c, saved ? 'won' : 'lost', saved, false, !saved, false, null, saved).title, title);
  });
}

test('a campaign that is left in the middle of this battle is taken up again', () => {
  const c = atIt();
  c.fightFor(questsOf(c)[0]);
  const again = parseCampaign(JSON.stringify(c.state), campaign, ships);
  assert.ok(again?.battle?.ward);
});

test('at a place, or if it can be won before the time is up, `ward` does nothing at all', () => {
  const list = campaign.quests.list.map((q) => (q.id !== 'cold-start' ? q : { ...q, steps: q.steps.map((s) => (s.fight ? { ...s, fight: { ...s.fight, ship: true, guards: { ...s.fight.guards!, holdOut: { ...s.fight.guards!.holdOut!, toTheEnd: false } } } } : s)) }));
  const c = atIt({ ...campaign, quests: { ...campaign.quests, list } });
  c.state.quests![0].ship = ships[0].id;
  c.fightFor(questsOf(c)[0]);
  assert.deepEqual([c.battle!.ward, c.battle!.setting?.body], [undefined, undefined]);
});

/** The quest's battle in the real game, drawn, 4 seconds in. */
async function inGame() {
  const p = await openGame(), { game: g } = p;
  g.setMode('campaign');
  setOut(g, 3);
  const c = g.campaign.run!;
  Object.assign(c.state, atIt(campaignRules(g.config)).state);
  wellEquipped(c);
  g.campaign.onMap((one) => one.fightFor(questsOf(one)[0]), true);
  g.startsIn = 0;
  g.setRendering(true);
  const w = g.world!, [e] = w.wards;
  for (let i = 0; i < 60 * 4; i++) g.tick(1 / 60);
  const view = g.renderer.views.get(e.id) as WardView;
  return { p, g, w, e, view };
}
type InGame = Awaited<ReturnType<typeof inGame>>;
/** How far round each ring about the ship is drawn, from 0 to 1. */
function rings({ view }: InGame): number[] {
  const meshes = view.obj.children.filter((m): m is Mesh<RingGeometry> => m instanceof Mesh && m.geometry instanceof RingGeometry);
  return meshes.map((m) => rampUp(m.geometry.drawRange.count, m.geometry.index!.count));
}

test('in the game, a rock on its way is marked, and has a lane', async () => {
  const { g, w, view } = await inGame(), marks = g.renderer.rockMarks(w, () => []);
  assert.ok(view.rocks.length && marks.length, 'one is on its way');
  assert.ok(view.lanes.mesh.visible);
  assert.ok(marks.every((m) => m.seconds > 0 && m.seconds < LOOK_AHEAD));
});

test('the lane of a rock is as wide as the rock, and ends at the ship', async () => {
  const { e, view } = await inGame();
  assert.ok(view.rocks.length);
  const { rock } = view.rocks[0], at = view.lanes.mesh.geometry.getAttribute('position');
  assert.ok(Math.abs(Math.hypot(at.getX(0) - at.getX(1), at.getY(0) - at.getY(1)) - 2 * rock.r) < 0.01);
  assert.ok(Math.hypot(at.getX(0), at.getY(0)) < e.r + 2 * rock.r + 5);
});

test('a ring about the ship is as far round as the time that has passed', async () => {
  const game = await inGame(), drawn = rings(game);
  assert.ok(Math.abs(drawn[1] - game.w.time / 60) < 0.02 && drawn[0] === 1, `${drawn}`);
});

test('once the ship is out of view, an arrow shows the way to it', async () => {
  const { g, w, e } = await inGame(), wards = () => g.renderer.outOfView(w).filter((one) => one.ward).length;
  assert.equal(wards(), 0);
  const { view: camera } = g.renderer;
  g.renderer.view = { ...camera, x: e.x + 2000, h: 500 };
  assert.equal(wards(), 1);
});

/** Skip about in the replay, as it were: the picture is cut, and drawn again. */
function cut({ g, w }: InGame): void {
  g.renderer.cut(w, new Map());
  g.tick(0.001);
}

test('a jump in a replay keeps the ship, which is slow to build, and forecasts afresh', async () => {
  const game = await inGame(), { g, e, view } = game, before = view.rocks;
  cut(game);
  assert.equal(g.renderer.views.get(e.id), view);
  assert.notEqual(view.rocks, before);
});

test('with every ship lost and none left to build from, the result says so', () => {
  const state = { ...atIt().state, fleet: [] };
  assert.equal(battleResult(Object.assign(atIt(), { state }), 'lost', false, false, true, false, null, false).sub, 'The ark falls back, without a ship left. Build more.');
});

// (One test for each ending, as playing it out takes seconds.)
for (const [how, ending, says] of [
  ['saved', 'the ship got away', /^It got away safely ?3 ships left\./],
  ['destroyed', 'the ship was destroyed', /^The ship was destroyed ?3 ships left\. The ark falls back\./],
  ['alone', 'your ships are all lost', /^Battle lost ?The ark falls back, without a ship left/],
] as const) {
  test(`in the game, the result says that ${ending}`, async () => {
    const saved = how === 'saved', game = await inGame(), { p, g, w, e, view } = game;
    cut(game);
    let freed = false;
    view.lanes.mesh.geometry.addEventListener('dispose', () => { freed = true; });
    if (how === 'destroyed') e.hp = 0.01;
    if (how === 'alone') for (const s of w.ships) w.damageShip(s, 9999);
    if (saved) w.time = 59.9;
    for (let i = 0; i < 60 * 40 && g.state !== 'over'; i++) { for (const s of w.ships) s.invuln = how === 'alone' ? 0 : 9; g.tick(1 / 60); }
    assert.equal(g.state, 'over');
    assert.equal(!!g.campaign.news && 'won' in g.campaign.news, saved);
    assert.deepEqual(g.campaign.winners(), saved ? [0, 1, 2] : [-1]);
    assert.equal(crewLeft(w, 1).length, 0);
    assert.equal(freed, how !== 'alone', 'its shapes go with it');
    assert.match(p.text('over'), says);
  });
}
