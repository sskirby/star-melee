// A ship to protect from rocks (src/sim/ward.ts): the rocks that are sent at it and the forecast of them, what they do to it,
// how the battle ends, the computer pilots that guard it, the marks on the screen, and the campaign's quest for it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World, type WorldOptions } from '../src/sim.ts';
import { AIPilot } from '../src/ai.ts';
import { Campaign, crewLeft, howItWent } from '../src/campaign.ts';
import { battleResult, holdText } from '../src/campaign-words.ts';
import { framed } from '../src/framing.ts';
import { loadWorld, saveWorld } from '../src/netstate.ts';
import { hasFoes, questsOf } from '../src/quests.ts';
import { markHue, markSpot } from '../src/rock-marks.ts';
import { incoming, lookOf, LOOK_AHEAD, wardLost } from '../src/sim/ward.ts';
import { battleTheme } from '../src/terrain.ts';
import type { WardView } from '../src/views/ward.ts';
import type { Asteroid } from '../src/entities.ts';
import { openGame } from './bare-game.ts';
import { loadConfig } from '../src/config.ts';
import { byId, calm, config } from './arena.ts';
import { readJson } from './helpers.ts';

const { campaign, ships } = await loadConfig(readJson), spec = campaign.wards, A = byId('starwing_brawler');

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

test('rocks come from far off, faster and faster, and with nobody there to stop them each hits', () => {
  for (const seed of [1, 2, 3]) {
    const w = battle({ seed, change: { hp: 1e6 } }), [e] = w.wards, at = { x: e.x, y: e.y }, came: { t: number; away: number }[] = [], known = new Set(w.asteroids.map((a) => a.id));
    let hits = 0, hp = e.hp;
    Object.assign(w.ships[0], { x: w.centralBody.x, y: w.centralBody.y + 1200 });
    while (w.time < 59) {
      w.step();
      for (const a of w.asteroids) if (!known.has(a.id)) { known.add(a.id); came.push({ t: w.time, away: w.arena.distance(a, e) }); }
      if (e.hp < hp) { hits++; hp = e.hp; }
    }
    assert.deepEqual({ x: e.x, y: e.y }, at, 'it stays where it is');
    assert.ok(came.length >= 15 && came.length <= 26, `${came.length} came`);
    const early = came.filter(({ t }) => t < 20).length, late = came.filter(({ t }) => t > 39).length;
    assert.ok(late > early * 1.4, `${early} in the first 20 seconds, ${late} in the last`);
    assert.ok(came.every(({ away }) => away > 700), 'none appears close by');
    assert.ok(hits >= came.length * 0.6, `${hits} of ${came.length} hit`); // (they knock into each other, and the last are still on their way)
  }
});

test('the forecast says which rocks hit, when and where, soonest first', () => {
  const w = battle({ change: NO_ROCKS }), [e] = w.wards;
  const near = rockAt(w, 500), far = rockAt(w, 1100, 180, 24);
  const past = w.spawnAsteroid({ ...w.arena.pointFrom(e, w.arena.bearing(e, near), 800), vx: 0, vy: 0, r: 20 });
  const [first, second, ...rest] = incoming(w);
  assert.deepEqual([first.rock.id, second.rock.id, rest.length], [near.id, far.id, 0], `not ${past.id}, which goes nowhere near`);
  for (const one of [first, second]) {
    assert.deepEqual(one.path[0], { x: one.rock.x, y: one.rock.y });
    assert.ok(one.seconds < LOOK_AHEAD);
  }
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

test('a rock breaks up on it and does damage by its size, and shots and ships do none', () => {
  const w = battle({ change: NO_ROCKS }), [e] = w.wards, [s] = w.ships, a = rockAt(w, 200, 200, 40), before = w.asteroids.length;
  until(w, () => !a.alive);
  assert.equal(e.hp, e.maxHp - 40 * spec.damagePerRadius);
  assert.ok(w.asteroids.length < before, 'in no pieces that could hit it again');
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

test('the seconds stand over a rock in view, or where its path comes in, with an arrow along it', () => {
  const w = battle({ change: NO_ROCKS }), { arena } = w, [e] = w.wards, a = rockAt(w, 1000), [one] = incoming(w), view = (h: number, x = e.x, y = e.y) => ({ x, y, h });
  const spot = (h: number, taken: { left: number; top: number; width: number; height: number }[] = []) => markSpot(arena, view(h), one, 1600, 900, taken)!;
  const wide = spot(2700), scale = 900 / 2700;
  assert.equal(wide.way, null);
  assert.ok(Math.abs(wide.x - (800 + arena.dx(e, a) * scale)) < 1 && wide.y < 450 - arena.dy(e, a) * scale - a.r * scale);
  const close = spot(500), toEnd = Math.atan2(450 - close.y, 800 - close.x);
  assert.ok(close.x > 0 && close.x < 1600 && close.y > 0 && close.y < 900 && Math.min(close.x, 1600 - close.x, close.y, 900 - close.y) < 60, 'at the edge');
  assert.ok(Math.abs(close.way! - toEnd) < 0.35, 'it points at the ship');
  // Further in, if something is there on the page.
  const box = { left: close.x - 60, top: close.y - 60, width: 120, height: 120 }, moved = spot(500, [box]);
  assert.ok(Math.hypot(moved.x - 800, moved.y - 450) < Math.hypot(close.x - 800, close.y - 450) - 30);
  // Nothing of it is in view.
  assert.equal(markSpot(arena, view(400, e.x - arena.dx(e, a) * 1.2, e.y - arena.dy(e, a) * 1.2 + 600), one, 1600, 900), null);
  assert.deepEqual([12, 9, 4.5, 0].map(markHue), [42, 42, 21, 0]);
});

// ---------------------------------------------------------------- the campaign

function atIt(rules = campaign, seed = 3): Campaign {
  const c = Campaign.start(rules, ships, seed);
  c.state.terrain = [];
  c.state.places = c.state.places.filter((p) => p.row !== c.state.ark.row || p.col !== c.state.ark.col);
  c.state.quests = [{ id: 'cold-start', step: 1, at: { ...c.state.ark }, until: 9, guards: [] }];
  return c;
}

test('the quest: a battle with nobody but us, round a planet, that is won or lost with the ship', () => {
  for (const saved of [true, false]) {
    const c = atIt(), [q] = questsOf(c), { metal } = c.state;
    assert.ok(hasFoes(c, q), 'there is something to fly for');
    assert.ok(c.fightFor(q));
    const { ward, holdOut, setting, seats } = c.battle!;
    assert.deepEqual([ward!.spec, ward!.look.id, holdOut, setting!.body, seats.every((s) => !s.side)], [spec, spec.ship, { side: 0, seconds: 60, toTheEnd: true }, 'planet', true]);
    const came = c.settle([[8, 8, 8], []], 3, saved);
    assert.deepEqual(came.quests!.map((one) => one.how), [saved ? 'done' : 'failed']);
    assert.equal(c.state.metal > metal, saved);
    assert.equal(battleResult(c, saved ? 'won' : 'lost', saved, false, !saved, false, null, saved).title, saved ? 'It got away safely' : 'The ship was destroyed');
  }
});

test('in the game: it is drawn with its marks and lanes, and the result says how it went', async () => {
  for (const saved of [true, false]) {
    const p = await openGame(), { game: g } = p;
    g.setMode('campaign');
    g.campaign.startNew(3);
    const c = g.campaign.run!;
    Object.assign(c.state, atIt(g.config.campaign).state);
    g.campaign.onMap((one) => one.fightFor(questsOf(one)[0]), true);
    g.startsIn = 0;
    g.setRendering(true);
    const w = g.world!, [e] = w.wards;
    for (let i = 0; i < 60 * 4; i++) g.tick(1 / 60);
    const view = g.renderer.views.get(e.id) as WardView, marks = g.renderer.rockMarks(w, () => []);
    assert.ok(view.rocks.length && marks.length, 'one is on its way');
    assert.ok(view.lanes.mesh.visible);
    assert.ok(marks.every((m) => m.seconds > 0 && m.seconds < LOOK_AHEAD));
    // The lane is as wide as the rock, and ends at the ship.
    const { rock } = view.rocks[0], at = view.lanes.mesh.geometry.getAttribute('position');
    assert.ok(Math.abs(Math.hypot(at.getX(0) - at.getX(1), at.getY(0) - at.getY(1)) - 2 * rock.r) < 0.01);
    assert.ok(Math.hypot(at.getX(0), at.getY(0)) < e.r + 2 * rock.r + 5);
    if (!saved) e.hp = 0.01; else w.time = 59.9;
    for (let i = 0; i < 60 * 40 && g.state !== 'over'; i++) { for (const s of w.ships) s.invuln = 9; g.tick(1 / 60); }
    assert.equal(g.state, 'over');
    assert.equal(!!g.campaign.news && 'won' in g.campaign.news, saved);
    assert.deepEqual(g.campaign.winners(), saved ? [0, 1, 2] : [-1]);
    assert.equal(crewLeft(w, 1).length, 0);
  }
});
