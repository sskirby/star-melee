// Fights between any two ships at the press of any keys: the rules that no step may break. These
// find what nobody thought of; a rule about one ability needs a test of its own (weapons, fields...).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fc from 'fast-check';
import { check } from '../../support/property.ts';
import { byId, calm, config, ships } from './arena.ts';
import { World } from '../../../src/sim/sim.ts';
import { HAZARD_LEVELS } from '../../../src/sim/hazard-level.ts';
import { countActive } from '../../../src/sim/abilities.ts';
import { isOwn } from '../../../src/sim/common.ts';
import { takeTurns } from '../../../src/sim/ships.ts';
import { unpackInput } from '../../../src/replay/packed-input.ts';
import { radians } from '../../../src/maths/angles.ts';
import type { Ability, ImprobabilityAbility, ShipConfig, Slot } from '../../../src/config/types.ts';

const SLOTS: Slot[] = ['primary', 'secondary'];
const abilities = (cfg: ShipConfig) => SLOTS.map((slot) => cfg[slot]).filter((ab): ab is Ability => !!ab);

/** Ships with some ability like this. */
const having = (like: (ab: Ability) => unknown) => fc.constantFrom(...ships.filter((s) => abilities(s).some(like)));
/** Any ship, but more often one whose abilities outlive the key press or move the other ship. */
const ship = fc.oneof(
  { weight: 2, arbitrary: fc.constantFrom(...ships) },
  { weight: 1, arbitrary: having((ab) => ab.type === 'summon') },
  { weight: 1, arbitrary: having((ab) => ab.type === 'improbability' || (ab.type === 'channel' && ab.trail)) },
  { weight: 1, arbitrary: having((ab) => ab.type === 'projectile' && ab.tether) },
).map((s) => s.id);
/** Both players' keys, packed, held for some ticks. */
const hold = fc.record({ ticks: fc.integer({ min: 1, max: 60 }), p1: fc.nat(31), p2: fc.nat(31) });
const fight = fc.record({
  a: ship, b: ship, seed: fc.nat(1e6), level: fc.constantFrom(...HAZARD_LEVELS),
  x: fc.integer({ min: -1200, max: 1200 }), gap: fc.integer({ min: 60, max: 300 }),
  /** Crew each ship starts with, if it can hold that many: few in most fights, so that they end. */
  crew: fc.constantFrom(1, 3, 100),
  facing: fc.tuple(fc.integer({ min: -3, max: 3 }), fc.integer({ min: -3, max: 3 })),
  keys: fc.array(hold, { minLength: 1, maxLength: 40, size: 'max' }),
});

/** What must hold after every step. `was` is each ship just before it. */
function rules(w: World, was: { crew: number; alive: boolean; safe: boolean }[], wasOver: boolean): void {
  for (const list of [w.ships, w.projectiles, w.drones, w.asteroids]) {
    for (const e of list) {
      assert.ok([e.x, e.y, e.vx, e.vy].every(Number.isFinite), `${e.kind} at ${e.x},${e.y} going ${e.vx},${e.vy}`);
      assert.ok(Math.abs(e.x) <= w.arena.width / 2 && Math.abs(e.y) <= w.arena.height / 2, `${e.kind} outside the arena`);
    }
    assert.ok(list.length < 400, `${list.length} ${list[0]?.kind}s`);
  }
  w.ships.forEach((s, i) => {
    assert.ok(Number.isInteger(s.crew) && s.crew >= 0 && s.crew <= s.crewMax, `crew ${s.crew} of ${s.crewMax}`);
    assert.ok(s.energy >= 0 && s.energy <= s.cfg.energy.max, `energy ${s.energy} of ${s.cfg.energy.max}`);
    assert.equal(s.alive, s.crew > 0, `alive with ${s.crew} crew`);
    assert.ok(was[i].alive || !s.alive, 'back from the dead');
    if (was[i].safe) assert.ok(s.crew >= was[i].crew, 'hurt through a shield');
    if (s.tether) assert.ok(was[s.tether.target.player].alive, 'a line to a dead ship');
    for (const ab of abilities(s.cfg)) {
      if (ab.type === 'cloak') assert.ok(s.cloak <= ab.duration, `cloaked for ${s.cloak} more`);
      if ('maxActive' in ab && ab.maxActive) {
        // Those stolen and turned back can take it past the limit.
        const back = [...w.projectiles, ...w.drones].filter((e) => e.alive && e.launcher && isOwn(e, s, ab)).length;
        const out = countActive(w, s, ab) - back;
        assert.ok(out <= ab.maxActive, `${out} out, at most ${ab.maxActive}`);
      }
    }
  });
  for (const d of w.drones) assert.ok(was[d.owner.player].alive, 'a drone outlives its ship'); // (it goes on the next step)
  if (w.over && !wasOver) { // (the winner may still die later: the result stands)
    const left = w.ships.filter((s) => s.alive);
    assert.equal(w.winner, left.length === 1 ? left[0].player : -1, 'winner');
  }
}

test('fights: whatever the ships and keys, the rules hold on every step', () => check(fight, (f) => {
  const w = new World(config, [byId(f.a), byId(f.b)], { seed: f.seed, hazardLevel: f.level });
  w.ships.forEach((s, i) => { w.arena.place(s, f.x + i * f.gap, 500); s.vx = s.vy = 0; s.angle = radians(f.facing[i]); s.crew = Math.min(s.crew, f.crew); });
  for (const { ticks, p1, p2 } of f.keys) {
    // Full batteries, so that keys do something all the way through.
    for (const s of w.ships) if (s.alive) s.energy = s.cfg.energy.max;
    const keys = [unpackInput(p1), unpackInput(p2)];
    for (let i = 0; i < ticks; i++) {
      const was = w.ships.map((s) => ({ crew: s.crew, alive: s.alive, safe: s.shield > 2 * w.dt || s.invuln > 2 * w.dt }));
      const wasOver = w.over;
      w.step(keys);
      w.events.length = 0;
      rules(w, was, wasOver);
    }
  }
}, { runs: 120 }));

test('turns: the ships end up the same whichever of them is player 1', () => {
  const start = fc.record({ ship, effect: fc.constantFrom<ImprobabilityAbility['effects'][number]['kind']>('swap', 'petunias', 'whale', 'tea', 'spin', 'jump'), crew: fc.constantFrom(1, 3, 100), energy: fc.constantFrom(3, 8, 100), cloak: fc.constantFrom(0, 0, 2), vx: fc.integer({ min: -50, max: 50 }), facing: fc.integer({ min: -3, max: 3 }) });
  const turns = fc.record({ a: start, b: start, gap: fc.integer({ min: 60, max: 400 }), roll: fc.nat(99), rock: fc.boolean(), keys: fc.array(fc.tuple(fc.nat(31), fc.nat(31)), { minLength: 1, maxLength: 4 }) });
  return check(turns, ({ a, b, gap, roll, rock, keys }) => {
    /** With an improbability that always does the same, so that the two can differ. */
    const luck = ({ ship, effect }: typeof a) => {
      const cfg = byId(ship);
      return cfg.secondary?.type === 'improbability' ? { ...cfg, secondary: { ...cfg.secondary, effects: [{ kind: effect, weight: 1 }] } } : cfg;
    };
    /** Everything alive after those turns, first what is on the side of `a`. */
    const end = (swapped: boolean) => {
      const order = swapped ? [1, 0] : [0, 1], start = [a, b];
      const w = new World(calm, order.map((i) => luck(start[i])), { seed: 1 });
      // The same luck for both: they would draw their numbers in another order.
      w.rng = Object.assign(() => roll / 100, { range: (lo: number, hi: number) => lo + (hi - lo) * roll / 100, state: 0 });
      const mine = order.map((i) => w.ships[i]);
      mine.forEach((s, i) => {
        const { crew, energy, cloak, vx, facing } = start[i];
        w.arena.place(s, i * (mine[0].r + mine[1].r + gap), 600);
        Object.assign(s, { vx, vy: 0, angle: radians((i ? Math.PI : 0) + facing / 10), crew: Math.min(s.crew, crew), energy: Math.min(s.energy, energy), cloak });
      });
      if (rock) w.spawnAsteroid({ x: mine[0].r + 30, y: 600, vx: 0, vy: 0, r: 10 });
      // Each press lasts long enough for a charged beam to go off and a repeat to come round.
      for (const press of keys) {
        for (let i = 0; i < 20; i++) takeTurns(w, order.map((at) => unpackInput(press[at])));
        for (const p of w.projectiles) { p.x += p.vx * 0.3; p.y += p.vy * 0.3; } // so that they meet the other's next press
      }
      const facts = (e: object) => JSON.stringify(e, (key, v) => {
        if (['id', 'player', 'side', 'cfg', 'ab', 'hit', 'owner', 'launcher', 'target', 'tether', 'tractorTarget', 'attached', 'channelOn', 'on'].includes(key)) return undefined;
        return typeof v === 'number' ? Math.round(v * 1e4) / 1e4 + 0 : v;
      });
      return [...mine.map((s) => [facts(s), ...[...w.projectiles, ...w.drones, ...w.walls].filter((e) => e.alive && e.owner === s).map(facts).sort()]), w.solidAsteroids().map(facts).sort()];
    };
    assert.deepEqual(end(true), end(false));
  }, { runs: 3000 });
});

test('jumps: none lands in the central body, outside the arena, or near an enemy it was to escape', () => {
  const jumpers = ships.flatMap((s) => SLOTS.filter((slot) => s[slot]?.type === 'blink' || s[slot]?.type === 'teleport').map((slot) => ({ id: s.id, slot })));
  const place = (x: number, y: number) => fc.record({ x: fc.integer({ min: -x, max: x }), y: fc.integer({ min: -y, max: y }), angle: fc.integer({ min: -31, max: 31 }).map((n) => radians(n / 10)) });
  // Often near the central body, where a landing can go wrong.
  const spot = fc.oneof(place(config.arena.width / 2 - 1, config.arena.height / 2 - 1), place(600, 600));
  // (A random jump seldom lands near the body, so this can miss one that goes wrong there: unit/src/sim/abilities.movement.test.ts tests that.)
  return check(fc.record({ jumper: fc.constantFrom(...jumpers), seed: fc.nat(1e6), from: spot, enemy: spot }), ({ jumper, seed, from, enemy }) => {
    const w = new World({ ...calm, variety: config.variety }, [byId(jumper.id), ships[0]], { seed });
    const [s, t] = w.ships, body = w.centralBody;
    Object.assign(s, from, { vx: 0, vy: 0 });
    Object.assign(t, enemy, { vx: 0, vy: 0 });
    fc.pre([s, t].every((e) => w.arena.distance(e, body) > body.r + e.r));
    const ab = s.cfg[jumper.slot]!;
    let landed = false;
    w.onEvent = (e) => {
      if (e.type !== 'blink' || e.id !== s.id || landed) return;
      landed = true;
      assert.ok(Math.abs(s.x) <= w.arena.width / 2 && Math.abs(s.y) <= w.arena.height / 2, `outside the arena at ${s.x},${s.y}`);
      assert.ok(w.arena.distance(s, body) >= body.r + s.r, 'in the central body');
      // (Nothing is left to keep away from if the enemy has crashed into the body meanwhile.)
      if (ab.type === 'teleport' && ab.destination === 'random' && t.alive) assert.ok(w.arena.distance(s, t) >= (ab.minDistanceFromEnemy ?? 0), `${Math.round(w.arena.distance(s, t))} from the enemy`);
    };
    for (let i = 0; i < 400 && !landed && s.alive; i++) w.step([{ [jumper.slot]: i === 0 }]);
    assert.ok(landed || !s.alive, 'never jumped');
  }, { runs: 3000 });
});
