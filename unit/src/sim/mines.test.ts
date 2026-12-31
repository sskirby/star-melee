// Minefields (src/sim/mines.ts): when mines blow up, on whom, and what flies through them. And where the campaign has them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AIPilot } from '../../../src/ai/ai.ts';
import { radians } from '../../../src/maths/angles.ts';
import { Campaign } from '../../../src/campaign/campaign.ts';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { hexInfo } from '../../../src/campaign/campaign-words.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { hashWorld, loadWorld, saveWorld } from '../../../src/sim/netstate.ts';
import { World } from '../../../src/sim/sim.ts';
import { damage } from '../../../src/sim/damage.ts';
import { updateMines } from '../../../src/sim/mines.ts';
import type { Count, MineConfig } from '../../../src/config/types.ts';
import { byId, run, weightless, seated } from './arena.ts';
import { worldOf } from '../campaign/campaign-player.ts';
import { openGame } from '../../../integration/support/bare-game.ts';
import { ability, readJson } from '../../support/helpers.ts';

const loaded = loadConfig(readJson), { ships, game } = loaded, campaign = campaignRules(loaded), spec = campaign.mines;

/** Two ships far from a field of mines round the central body. */
function field(count = 1, { a = byId('chrome_raider'), b = byId('dominion_wedge'), change = {} as Partial<MineConfig>, seed = 1 } = {}): World {
  const w = new World(weightless, [a, b], { seed, mines: { count, spec: { ...spec, orbitSpeed: 0 as MineConfig['orbitSpeed'], ...change } } });
  w.ships.forEach((s, i) => { Object.assign(s, { vx: 0, vy: 0, angle: radians(0) }); w.arena.place(s, i ? 2300 : -2300, 1250); });
  return w;
}

/** A field of sixteen mines that go round, and how high over the central body each is. */
function circling() {
  const w = field(16, { change: { orbitSpeed: spec.orbitSpeed } }), { centralBody: body, arena } = w;
  const heights = () => w.mines.map((m) => arena.distance(m, body) - body.r);
  return { w, arena, heights };
}

test('mines lie in a belt round the central body', () => {
  assert.ok(circling().heights().every((d) => d >= spec.height - 0.01 && d <= spec.height + spec.width + 0.01));
});

test('mines are spread all round the central body', () => {
  const { w } = circling();
  for (const x of [-1, 1]) for (const y of [-1, 1]) assert.ok(w.mines.some((one) => one.x * x > 0 && one.y * y > 0));
});

test('mines circle the central body, each at its height', () => {
  const { w, arena, heights } = circling(), before = heights(), [m] = w.mines, was = { x: m.x, y: m.y };
  run(w, 5);
  assert.ok(arena.distance(m, was) > 50);
  heights().forEach((d, i) => assert.ok(Math.abs(d - before[i]) < 0.01));
  assert.equal(w.mines.length, 16);
});

// Pilots go by its speed to see where it will be.
test('a mine\'s speed says where it will be', () => {
  const { w } = circling(), [m] = w.mines;
  run(w, 5);
  const at = { x: m.x, y: m.y };
  run(w, w.dt);
  assert.ok(Math.abs((m.x - at.x) / w.dt - m.vx) < 0.5 && Math.abs((m.y - at.y) / w.dt - m.vy) < 0.5);
});

test('none is laid where a ship starts, not even with the ships in the belt', () => {
  const kind = campaign.places.find((p) => p.id === 'colony')!, rules = { ...campaign, terrain: [], places: [{ ...kind, count: 1 }] };
  let inBelt = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const c = Campaign.start(rules, ships, seed), [p] = c.state.places;
    c.state.ark = { row: p.row, col: p.col };
    p.guards = [['iron_swarm', 'chrome_raider']];
    c.act(0);
    const w = worldOf(game, c.battle!);
    if (w.mines.length < 16) inBelt++;
    assert.ok(w.mines.length >= 6, `${seed}: ${w.mines.length}`);
    run(w, 1);
    assert.deepEqual(w.mines.filter((m) => m.fuse > 0), [], `${seed}`);
  }
  assert.ok(inBelt > 5, `${inBelt}`);
});

test('a ship of any side sets one off by coming close, and it hurts everybody near it a moment later', () => {
  for (const who of [0, 1]) {
    const w = field(), [m] = w.mines, s = w.ships[who], other = w.ships[1 - who];
    w.arena.place(s, m.x + spec.trigger + s.r + 2, m.y);
    run(w, 0.5);
    assert.equal(m.fuse, 0, 'not close enough');
    w.arena.place(s, m.x + spec.trigger + s.r - 2, m.y);
    w.arena.place(other, m.x, m.y + spec.blast + other.r - 2); // (in the blast, though it didn't set it off)
    run(w, spec.fuseSeconds - 0.05);
    assert.deepEqual([w.mines.length, s.crew], [1, s.cfg.crew]);
    run(w, 0.1);
    assert.equal(w.mines.length, 0);
    assert.deepEqual([s.crew, other.crew], [s.cfg.crew - spec.damage, other.cfg.crew - spec.damage]);
  }
});

test('one that blows up sets off the next, and shooting one does it at once, from afar', () => {
  const w = field(3), [a, b, c] = w.mines, [me] = w.ships, { x, y } = a;
  b.out = a.out; b.orbit = radians(a.orbit + (spec.blast * 0.9) / a.out);
  c.out = a.out; c.orbit = radians(a.orbit + 2);
  run(w, w.dt);
  w.arena.place(me, x - 400, y);
  w.fireBeam(me, { ...ability(byId('psion_arbiter'), 'primary', 'beam'), range: 500, chain: undefined }, radians(0));
  assert.equal(a.alive, false);
  assert.deepEqual([b.alive, b.fuse], [true, spec.fuseSeconds]);
  assert.equal(me.crew, me.cfg.crew);
  run(w, spec.fuseSeconds + 0.05);
  assert.deepEqual(w.mines.map((m) => m.id), [c.id]);
});

test('a fuse that burns already is not lit again by a neighbour', () => {
  const w = field(2, { change: { fuseSeconds: 1 as MineConfig['fuseSeconds'] } }), [a, b] = w.mines;
  b.out = a.out; b.orbit = radians(a.orbit + 50 / a.out);
  a.fuse = 0.2; b.fuse = 0.4;
  run(w, 0.5);
  assert.equal(w.mines.length, 0);
});

test('drones in the blast are hurt, but do not set one off by touching it', () => {
  const w = field(1, { a: byId('hive_kraken') }), [m] = w.mines, [me] = w.ships, slot = me.cfg.primary?.type === 'summon' ? 'primary' : 'secondary';
  run(w, 0.1, [{ [slot]: true }]);
  const [d] = w.drones;
  assert.ok(d);
  w.arena.place(d, m.x + m.r + 5, m.y);
  Object.assign(d, { vx: -60, vy: 0 });
  run(w, w.dt);
  assert.ok(d.vx < 0 && m.alive && m.fuse === 0, 'flies through it');
  m.fuse = w.dt / 2;
  w.arena.place(d, m.x + 20, m.y);
  run(w, w.dt);
  assert.equal(d.alive, false);
});

test('a drone that has latched on to a hull is not hurt in the blast', () => {
  const w = field(1, { a: byId('ravager_hulk') }), [m] = w.mines, [, foe] = w.ships;
  run(w, 0.1, [{ secondary: true }]);
  const [d] = w.drones;
  w.arena.place(foe, m.x, m.y + spec.blast);
  Object.assign(d, { attached: foe, offX: 0, offY: -20, drain: 9 });
  m.fuse = w.dt / 2;
  run(w, w.dt);
  assert.deepEqual([m.alive, d.alive], [false, true]);
});

/** A rock flying at a mine, not yet there, with one ship within reach of its blast. */
function rockComing() {
  const w = field(), [m] = w.mines, [me, foe] = w.ships;
  w.arena.place(me, m.x, m.y + spec.blast + me.r - 2);
  me.vx = me.vy = 0;
  const rock = w.spawnAsteroid({ r: 40, x: m.x - m.r - 40 - 20, y: m.y, vx: 200, vy: 0 }), hp = rock.hp = 50;
  m.fuse = 9; // (even with its fuse burning already)
  return { w, me, foe, rock, hp };
}

test('a rock that hits a mine sets it off at once, and not before it touches', () => {
  const { w } = rockComing();
  run(w, 0.05);
  assert.equal(w.mines.length, 1, 'only close');
  run(w, 0.1);
  assert.equal(w.mines.length, 0);
});

test('the blast of a mine hurts the rock that hit it and the ships near it', () => {
  const { w, me, foe, rock, hp } = rockComing();
  run(w, 0.05);
  assert.equal(rock.hp, hp, 'only close');
  run(w, 0.1);
  assert.equal(rock.hp, hp - spec.damage);
  assert.deepEqual([me.crew, foe.crew], [me.cfg.crew - spec.damage, foe.cfg.crew]);
});

test('a rock that is still growing in sets none off, and one that has just broken no second one', () => {
  const w = field(2), [a, b] = w.mines, r = spec.radius + 10;
  b.out = a.out; b.orbit = radians(a.orbit + (spec.radius * 2 + 4) / a.out);
  run(w, w.dt);
  const rock = w.spawnAsteroid({ r, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, vx: 0, vy: 0 });
  rock.hp = 1;
  rock.presence = 0.5;
  updateMines(w);
  assert.deepEqual([a.alive, b.alive], [true, true], 'growing in');
  rock.presence = 1;
  updateMines(w);
  assert.deepEqual([a.alive, b.alive, b.fuse], [false, true, spec.fuseSeconds - w.dt], 'the second only by the blast');
});

test('none is laid on a rock', () => {
  const rocky = { ...weightless, asteroids: { ...weightless.asteroids, count: [60, 60] as [Count, Count] } };
  let laid = 0;
  for (let seed = 1; seed <= 20; seed++) {
    const w = new World(rocky, [byId('chrome_raider'), byId('dominion_wedge')], { seed, mines: { count: 16, spec } });
    assert.ok(w.asteroids.length > 40);
    assert.ok(w.mines.every((m) => !w.asteroids.some((a) => w.arena.touching(m, a))), `${seed}`);
    laid += w.mines.length;
  }
  assert.ok(laid > 100, `${laid}`);
});

test('nothing is set off once the fight is decided', () => {
  const w = field(), [m] = w.mines;
  w.ships[1].alive = false;
  run(w, 0.1);
  assert.notEqual(w.endTimer, null);
  w.arena.place(w.ships[0], m.x, m.y);
  w.spawnAsteroid({ r: 20, x: m.x, y: m.y, vx: 0, vy: 0 });
  run(w, 1);
  assert.equal(w.mines.length, 1);
});

test('a mine that blows up once the fight is decided sets off no other', () => {
  const w = field(2), [m, next] = w.mines, [, loser] = w.ships;
  Object.assign(next, { orbit: m.orbit, out: m.out + spec.blast - 10 });
  m.fuse = 0.1;
  damage(w, loser, 1000, loser.x, loser.y);
  run(w, 1);
  assert.deepEqual([w.mines.length, w.mines[0].fuse], [1, 0]);
});

test('a bomb with a proximity trigger is not set off by a mine', () => {
  const w = field(1, { a: byId('nova_ascendant'), change: { trigger: 1 as MineConfig['trigger'] } }), [m] = w.mines, [me] = w.ships;
  w.useAbility(me, 'secondary');
  run(w, 0.05);
  const [bomb] = w.projectiles;
  Object.assign(bomb, { x: m.x + m.r + bomb.r + 15, y: m.y, vx: 0, vy: 0, age: 1 });
  run(w, 0.3);
  assert.equal(bomb.alive, true);
});

test('nor is the mine that a ship lays', () => {
  const w = field(1, { a: byId('mine_layer'), change: { trigger: 1 as MineConfig['trigger'] } }), [m] = w.mines, [me, foe] = w.ships;
  w.useAbility(me, 'secondary');
  const [laid] = w.projectiles;
  assert.ok(laid.triggerRadius);
  Object.assign(laid, { x: m.x + m.r + laid.r + 15, y: m.y, vx: 0, vy: 0 });
  run(w, 1.5);
  assert.deepEqual([laid.alive, m.alive], [true, true]);
  w.arena.place(foe, laid.x + laid.triggerRadius! + foe.r - 5, laid.y);
  run(w, w.dt);
  assert.equal(laid.alive, false);
});

test('a computer pilot with lasers that aim themselves waits until they reach a mine, whatever else is in range', () => {
  const w = field(1, { a: byId('nova_ascendant') }), [m] = w.mines, [me] = w.ships, { range } = ability(me.cfg, 'primary', 'beam');
  const fires = (away: number) => {
    w.arena.place(me, m.x - away, m.y);
    Object.assign(me, { vx: 200, vy: 0, angle: radians(0) });
    return new AIPilot(w, me, 'hard').avoidAsteroids({ danger: false } as Parameters<AIPilot['avoidAsteroids']>[0], { heading: null, thrust: false });
  };
  assert.deepEqual([fires(range + m.r + 5), fires(range + m.r - 5)], [false, true]);
});

/** A Nova Ascendant, whose lasers aim themselves, flies at a mine this far away, with a shielded enemy this far to one side of it, and maybe another mine to the other side. Returns what its pilot does about the mine ahead. */
function novaAtMine({ mineAt = 250, enemyAt = 1000, otherMineAt = 0 }) {
  const w = field(otherMineAt ? 2 : 1, { a: byId('nova_ascendant') }), [m, other] = w.mines, [me, foe] = w.ships;
  w.arena.place(me, m.x - mineAt, m.y);
  w.arena.place(foe, me.x, me.y - enemyAt);
  if (other) w.arena.place(other, me.x, me.y + otherMineAt);
  Object.assign(me, { vx: 150, vy: 0, angle: radians(0) });
  foe.shield = 5;
  const steer = { heading: null, thrust: false } as Parameters<AIPilot['avoidAsteroids']>[1];
  const fires = new AIPilot(w, me, 'hard').avoidAsteroids({ danger: false } as Parameters<AIPilot['avoidAsteroids']>[0], steer);
  return { fires, thrust: steer.thrust };
}

for (const [what, about, does] of [
  ['would go for a ship in range flies round a mine', { enemyAt: 200 }, { fires: false, thrust: true }],
  ['would go for a ship in range flies round a mine that they don\'t reach yet', { mineAt: 400, enemyAt: 200 }, { fires: false, thrust: true }],
  ['would go for another mine flies round the one ahead', { otherMineAt: 140 }, { fires: false, thrust: true }],
  ['reach only the mine shoots it', {}, { fires: true, thrust: false }],
] as const) {
  test(`a computer pilot whose lasers ${what}`, () => { assert.deepEqual(novaAtMine(about), does); });
}

for (const [what, away, fires] of [['leaves a mine alone that would catch it in its blast', -5, false], ['shoots a mine whose blast doesn\'t reach it', 5, true]] as const) {
  test(`a computer pilot whose lasers aim themselves ${what}`, () => {
    const w = field(1, { a: byId('nova_ascendant') }), [m] = w.mines, [me] = w.ships;
    w.arena.place(me, m.x - (spec.blast + me.r + away), m.y);
    assert.equal(new AIPilot(w, me, 'hard').think().primary, fires);
  });
}

test('a computer pilot flies round a mine, not only past it', () => {
  const w = field(1, { change: { trigger: 70 as MineConfig['trigger'] } }), [m] = w.mines, [me, foe] = w.ships, pilot = new AIPilot(w, me, 'hard');
  w.arena.place(foe, m.x + 1500, m.y + 800);
  Object.assign(me, { vx: 200, vy: 0 });
  for (const [aside, turns] of [[0, true], [70 + me.r - 5, true], [70 + me.r + 20, false]] as const) {
    w.arena.place(me, m.x - 200, m.y + aside);
    const sit = { danger: false } as Parameters<AIPilot['avoidAsteroids']>[0];
    pilot.avoidAsteroids(sit, { heading: null, thrust: false });
    assert.equal(sit.danger, turns, `${aside} beside it`);
  }
  // On the side it would pass it on already, and only shooting at it from outside the blast.
  const steers = (x: number, y: number, vx: number, armed: boolean) => {
    const steer = { heading: null, thrust: false } as Parameters<AIPilot['avoidAsteroids']>[1];
    me.cfg = { ...me.cfg, primary: armed ? byId('chrome_raider').primary : undefined };
    Object.assign(me, { vx, vy: 0, angle: radians(Math.atan2(-y, -x)) });
    w.arena.place(me, m.x + x, m.y + y);
    const fires = pilot.avoidAsteroids({ danger: false } as Parameters<AIPilot['avoidAsteroids']>[0], steer);
    return { up: Math.sin(steer.heading!) > 0, fires, thrust: steer.thrust };
  };
  assert.deepEqual(steers(-200, 30, 200, false), { up: true, fires: false, thrust: true });
  assert.deepEqual(steers(-200, -30, 200, false), { up: false, fires: false, thrust: true });
  assert.deepEqual(steers(-400, 0, 200, true), { ...steers(-400, 0, 200, true), fires: true, thrust: false });
  assert.equal(steers(-spec.blast, 0, 50, true).fires, false, 'too near');
});

/** A field that goes round, one of its mines set off and its fuse burning. */
function fusing() {
  const w = field(12, { change: { orbitSpeed: spec.orbitSpeed } }), [m] = w.mines;
  w.arena.place(w.ships[0], m.x, m.y);
  run(w, 0.1);
  assert.ok(m.fuse > 0);
  return w;
}

test('a saved world has its mines, and plays on the same', () => {
  const w = fusing(), other = field(12);
  loadWorld(other, JSON.parse(JSON.stringify(saveWorld(w))));
  assert.equal(hashWorld(other), hashWorld(w));
  run(w, 3); run(other, 3);
  assert.equal(hashWorld(other), hashWorld(w));
});

test('where a mine is, its hit points and its fuse are in a world\'s fingerprint', () => {
  const w = fusing(), now = hashWorld(w);
  for (const k of ['x', 'hp', 'fuse'] as const) { const one = w.mines[0], old = one[k]; one[k] = old + 1; assert.notEqual(hashWorld(w), now, k); one[k] = old; }
});

test('colonies have them in place of platforms, and the panel says so while they are guarded', () => {
  const c = Campaign.start({ ...structuredClone(campaign), terrain: [], places: campaign.places.filter((p) => p.id === 'colony').map((p) => ({ ...p, count: 1 })) }, ships, 1), [p] = c.state.places;
  c.state.ark = { row: p.row, col: p.col };
  p.guards = [['iron_swarm']];
  c.uncover(p);
  const facts = () => hexInfo(c, p, (id) => ships.find((s) => s.id === id)).facts.map(([name]) => name);
  assert.ok(facts().includes('Minefield') && !facts().includes('Defenses'));
  c.act(0);
  assert.deepEqual([c.battle!.mines?.count, c.battle!.platforms], [16, undefined]);
  p.guards = [[]];
  assert.ok(!facts().includes('Minefield'));
});

test('each mine is drawn, its ring flashes once it is set off, and it is freed after', async () => {
  const { game: g } = await openGame();
  g.newWorld(seated(ships.slice(0, 2), { humans: [true, true] }), 2, { mines: { count: 3, spec } });
  g.state = 'playing';
  g.setRendering(true);
  const w = g.world!, play = () => { for (let k = 0; k < 3; k++) g.tick(1 / 60); };
  w.ships.forEach((s, i) => { s.invuln = 999; w.arena.place(s, i ? 2300 : -2300, 1250); });
  play();
  const [m] = w.mines, view = g.renderer.views.get(m.id) as unknown as { ring: { opacity: number }; update(e: object, w: World, dt: number): void }, faint = view.ring.opacity;
  const looks = [0.1, 0.13, 0.16, 0.19].map((time) => { view.update({ ...m, fuse: 0.3 }, { ...w, time } as unknown as World, 0); return view.ring.opacity; });
  assert.ok(Math.max(...looks) > faint * 2);
  m.fuse = 0.001;
  play();
  assert.deepEqual([w.mines.length, g.renderer.views.has(m.id)], [2, false]);
});
