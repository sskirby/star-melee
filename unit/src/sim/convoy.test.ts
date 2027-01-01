// Convoys (src/sim/convoy.ts): transports that cross the arena with an escort, stopping them, and who has won.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { hashWorld } from '../../../src/sim/netstate.ts';
import { World } from '../../../src/sim/sim.ts';
import { damageTransport, underWay } from '../../../src/sim/convoy.ts';
import { together } from '../../../src/sim/damage.ts';
import { structures } from '../../../src/sim/platforms.ts';
import { goOff } from '../../../src/sim/projectiles.ts';
import { byId, run, weightless, seated } from './arena.ts';
import { readJson } from '../../support/helpers.ts';
import { battle, beat, until } from './convoy.set-up.ts';

const loaded = loadConfig(readJson),
  campaign = campaignRules(loaded);
const B = byId('chrome_raider'),
  spec = campaign.convoys;
const near = (a: number, b: number, off: number, what = '') =>
  assert.ok(Math.abs(a - b) <= off, `${what}: ${a}, not ${b}`);
const stop = (w: World) => damageTransport(w, w.transports[0], 1e6);
const end = (w: World) => run(w, w.game.match.endDelay + 0.1);

test('transports come in one after another, and fly straight from gate to gate, clear of the central body', () => {
  for (let seed = 1; seed < 6; seed++) {
    const w = battle(3, { seed, spec: { ...spec, aside: seed === 1 ? 9999 : spec.aside } }),
      [c] = w.convoys,
      came: number[] = [],
      { arena, centralBody: body } = w;
    let last: { x: number; y: number } | null = null;
    while (c.away < 1) {
      run(w, 0.1);
      if (w.transports.length + c.away > came.length) came.push(w.time);
      const [t] = w.transports;
      if (!t || c.away) continue;
      assert.ok(arena.distance(t, body) > body.r + 300);
      assert.ok(arena.height / 2 - Math.abs(t.y) >= 150, 'clear of the edge');
      if (last) near(arena.distance(last, t), spec.speed * 0.1, spec.speed * 0.02);
      last = { x: t.x, y: t.y };
    }
    came.forEach((t, k) => near(t, spec.first + k * spec.every, 0.15));
    near(arena.distance(last!, c), 0, spec.speed * 0.2, 'to the far gate');
    near(w.time, spec.first + c.length / spec.speed, 0.3);
  }
});

test('a transport whose engines are shot out is stopped, and leaves through a gate of those who did it', () => {
  const w = battle(),
    [c] = w.convoys;
  until(w, () => w.transports.length === 1);
  damageTransport(w, w.transports[0], spec.hp - 1);
  assert.deepEqual([w.transports[0].hp, c.caught], [1, 0]);
  w.drainEvents();
  damageTransport(w, w.transports[0], 1);
  assert.deepEqual(
    [c.caught, w.sides[w.gates.at(-1)!.player], w.drainEvents().filter((e) => e.type === 'gate').length],
    [1, 0, 1],
  );
  run(w, 0.1);
  assert.equal(w.transports.length, 0);
  assert.equal(underWay(c), 2);
});

test('one that is stopped in the step in which it would get away is only stopped', () => {
  const w = battle(2),
    [c] = w.convoys;
  until(w, () => w.transports.length === 2);
  w.transports[0].gone = c.length;
  stop(w);
  run(w, w.dt);
  assert.deepEqual([c.caught, c.away, underWay(c), w.held], [1, 0, 1, false]);
});

test('the last one stopped with nobody left to have it ends nothing by itself', () => {
  const w = battle(1);
  until(w, () => w.transports.length > 0);
  for (const s of w.ships.slice(0, 2)) s.alive = false;
  stop(w);
  run(w, w.dt);
  assert.equal(w.held, false);
  end(w);
  assert.deepEqual([w.over, w.winner], [true, 1]);
});

test('a gate is heard when a transport comes in, and when it gets away', () => {
  const w = battle(2, { spec: { ...spec, first: 0 } }),
    [c] = w.convoys,
    heard = () =>
      w
        .drainEvents()
        .filter((e) => e.type === 'gate')
        .map((e) => [w.sides[(e as { player: number }).player]]);
  heard();
  run(w, w.dt);
  assert.deepEqual(heard(), [[1]]);
  w.transports[0].gone = c.length;
  run(w, w.dt);
  assert.deepEqual(heard(), [[1]]);
});

test('claws, light walls, drones and gates know a transport as they do a platform', () => {
  const w = battle(1);
  until(w, () => w.transports.length > 0);
  assert.deepEqual(structures(w), w.transports);
  assert.equal(w.hostileTargets(w.ships[0]).filter((t) => t.kind === 'transport').length, 1);
  assert.equal(w.hostileTargets(w.ships[2]).filter((t) => t.kind === 'transport').length, 0);
});

test("a swarmer goes off on an enemy's transport, and not on one of its own side's", () => {
  const hive = byId('hive_kraken');
  for (const side of [0, 1]) {
    const w = new World(weightless, seated([hive, hive], { sides: [0, 1] }), {
      seed: 1,
      convoy: { side: 1, count: 1, spec: { ...spec, first: 0, speed: 1, hp: 100 } },
    });
    for (const s of w.ships) s.invuln = 9999;
    run(w, 0.1);
    const [t] = w.transports,
      me = w.ships[side],
      other = w.ships[1 - side],
      slot = hive.primary?.type === 'summon' ? 'primary' : 'secondary';
    w.arena.place(me, t.x, t.y - 250);
    w.arena.place(other, t.x + 2000, -t.y);
    for (const s of w.ships) Object.assign(s, { vx: 0, vy: 0, angle: Math.PI / 2 });
    run(w, 0.1, side ? [{}, { [slot]: true }] : [{ [slot]: true }, {}]);
    assert.ok(w.drones.length);
    run(w, 6);
    assert.equal(t.hp < 100, side === 0, `side ${side}`);
  }
});

test("where a transport is and its hit points are in a world's fingerprint", () => {
  const w = battle(1),
    was = hashWorld(w);
  until(w, () => w.transports.length > 0);
  const [t] = w.transports,
    now = hashWorld(w),
    change = (what: object, k: string) => {
      const o = what as Record<string, number>,
        old = o[k];
      o[k] = old + 1;
      const h = hashWorld(w);
      o[k] = old;
      return h;
    };
  assert.notEqual(was, now);
  for (const k of ['x', 'y', 'hp']) assert.notEqual(change(t, k), now, k);
});

test('a chain reaction goes on from a transport that it stops', () => {
  const lost = [1, 1000].map((hp) => {
    const w = new World(weightless, seated([byId('formic_breaker'), byId('basilica_dreadnought')], { sides: [0, 1] }), {
      seed: 1,
      convoy: { side: 1, count: 1, spec: { ...spec, first: 0, speed: 1, hp } },
    });
    run(w, 2);
    const [t] = w.transports,
      [me, foe] = w.ships,
      away = Math.sign(t.y);
    w.useAbility(me, 'secondary');
    const [bomb] = w.projectiles,
      { radius } = bomb.explode!;
    Object.assign(bomb, { x: t.x, y: t.y + away * (radius + t.r - 5), vx: 0, vy: 0 });
    Object.assign(foe, { x: t.x, y: t.y - away * radius });
    together(w, () => goOff(w, bomb));
    return foe.cfg.crew - foe.crew;
  });
  assert.ok(lost[0] > 0, 'it blew up too');
  assert.equal(lost[1], 0, 'too far for the bomb itself');
});

test("homing shots go for the nearest of the enemy's ships and transports", () => {
  const w = battle(1),
    [me, , foe] = w.ships;
  until(w, () => w.transports.length > 0);
  const [t] = w.transports;
  w.arena.place(me, t.x, t.y - 300);
  w.arena.place(foe, t.x, t.y + 300);
  assert.equal(w.lureOf(me), t);
  assert.equal(w.lureOf(foe)?.kind, 'ship', "but not its own side's");
  w.arena.place(foe, t.x, t.y - 400);
  assert.equal(w.lureOf(me), foe);
});

test('it goes on without an escort until no transport is under way, and then it is over', () => {
  const w = battle();
  run(w, 1);
  beat(w, 2);
  end(w);
  assert.deepEqual([w.over, w.endTimer], [false, null]);
  for (let k = 0; k < 3; k++) {
    until(w, () => w.transports.length > 0);
    stop(w);
    run(w, 0.1);
  }
  end(w);
  assert.deepEqual([w.over, w.held, w.winner, w.convoys[0].caught], [true, true, 0, 3]);
});

test('an escort that is left leaves with the last transport, and who has won goes by whether one was stopped', () => {
  for (const some of [true, false]) {
    const w = battle(2);
    until(w, () => w.transports.length > 0);
    if (some) stop(w);
    until(w, () => w.held);
    const [c] = w.convoys;
    assert.deepEqual(
      [c.caught, c.away, w.ships[2].alive, !!w.ships[2].left],
      [some ? 1 : 0, some ? 1 : 2, false, true],
    );
    beat(w, 0, 1); // (nothing is lost in the last moments)
    end(w);
    assert.deepEqual([w.over, w.winner, w.ships[0].alive], [true, some ? 0 : 1, true]);
  }
});

test('once nobody is left to stop them the escort has won, with transports still to come', () => {
  const w = battle(3, { spec: { ...spec, every: 1 } });
  until(w, () => w.transports.length > 0);
  stop(w);
  beat(w, 0, 1);
  end(w);
  assert.deepEqual([w.over, w.held, w.winner], [true, false, 1]);
  assert.equal(w.convoys[0].sent, 1, 'and no more come in');
});

/** A transport is under way, and its escort has let go of a decoy. `s`: a ship that attacks them, `at`: where its seeker is. */
function decoyed() {
  const w = battle(1, { theirs: [byId('red_marlin')] }),
    marlin = w.ships.find((s) => s.side === 1)!,
    [s] = w.ships;
  until(w, () => w.transports.length === 1);
  marlin.energy = 99;
  assert.ok(w.useAbility(marlin, 'secondary'));
  const [decoy] = w.drones,
    [t] = w.transports,
    at = { x: 0, y: 900 };
  Object.assign(marlin, { x: 50, y: 900 });
  Object.assign(decoy, { x: 1000, y: 900 });
  Object.assign(t, { x: -300, y: 900 });
  return { w, s, marlin, decoy, t, at };
}

test('a transport close by still counts for a seeker, though its escort has a decoy out', () => {
  const { w, s, t, at } = decoyed();
  assert.equal(w.quarryOf(s, at), t);
});

test('boarders and leeches go for the decoy, never for a transport close by', () => {
  const { w, s, decoy, at } = decoyed();
  assert.equal(w.quarryOf(s, at, true), decoy);
});

test("an escort's decoy draws a seeker from a transport that is farther off", () => {
  const { w, s, t, decoy, at } = decoyed();
  t.x = -600;
  assert.equal(w.quarryOf(s, at), decoy);
});

test('with the decoy gone, a seeker goes for the transport, and boarders for the ship', () => {
  const { w, s, marlin, decoy, t, at } = decoyed();
  decoy.alive = false;
  t.x = -20;
  assert.equal(w.quarryOf(s, at), t);
  assert.equal(w.quarryOf(s, at, true), marlin);
});

test('boarders, leeches and limpets fly past a transport, at the ship that escorts it', () => {
  for (const id of ['ravager_hulk', 'shard_lattice', 'mire_leech']) {
    const w = battle(1, { ours: [byId(id), B] }),
      [s] = w.ships,
      escort = w.ships.find((e) => e.side === 1)!;
    until(w, () => w.transports.length === 1);
    s.energy = 99;
    assert.ok(w.useAbility(s, 'secondary'));
    const [d] = w.drones,
      [t] = w.transports;
    w.arena.place(d, t.x + 300, t.y);
    w.arena.place(escort, t.x + 800, t.y);
    Object.assign(d, { vx: 0, vy: 100 });
    assert.equal(w.lureOf(s, d), t, 'the transport is nearer');
    run(w, 0.3);
    assert.ok(d.vx > 0, id);
  }
});
