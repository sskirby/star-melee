// The rules that only the ships' signatures use (`signature` in config/ships), in the fight.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig, withChange } from '../../../src/config/config.ts';
import { AIPilot } from '../../../src/ai/ai.ts';
import { wantGuard } from '../../../src/ai/summon.ts';
import { beamOnMe } from '../../../src/ai/threats.ts';
import { runOut, spawnProjectile } from '../../../src/sim/projectiles.ts';
import { ability, readJson, shipById } from '../../support/helpers.ts';
import { byId, duel, run, weightless, withAbility, seated } from './arena.ts';
import { World } from '../../../src/sim/sim.ts';
import { isPowered, useAbility } from '../../../src/sim/abilities.ts';
import { fireBeam } from '../../../src/sim/beams.ts';
import { damageShip, settle } from '../../../src/sim/damage.ts';
import { updateDrone } from '../../../src/sim/drones.ts';
import { collideWalls, openWayBack, paceOf, TEAR_CLOSES } from '../../../src/sim/fields.ts';
import { afterTurns } from '../../../src/sim/common.ts';
import { flyOn } from '../../../src/sim/ships.ts';
import { hashWorld, loadWorld, saveWorld } from '../../../src/sim/netstate.ts';
import type { Drone, Projectile, Ship } from '../../../src/sim/entities.ts';
import { fromDegrees, toDegrees } from '../../../src/maths/angles.ts';
import { courseOf } from '../../../src/sim/motion.ts';

const shipped = loadConfig(readJson), { ships } = shipped;
/** This ship with its signature. */
const signed = (id: string) => withChange(shipById(ships, id), shipById(ships, id).signature!.change);
/** Both kinds of the ship: as it is, and with its signature. */
const both = <T>(id: string, played: (cfg: ReturnType<typeof signed>) => T): [T, T] => [played(byId(id)), played(signed(id))];

/** A shot of the ship's, from here with this speed, that nothing steers. */
const shot = (w: World, s: Ship, slot: 'primary' | 'secondary', at: Partial<Projectile>): Projectile =>
  Object.assign(spawnProjectile(w, s, { x: 0, y: 0, angle: s.angle, ab: ability(s.cfg, slot, 'projectile') }), { homing: null, ...at });

test('Rock drill: a torpedo flies through every asteroid in its way, hits each once, and stops at the enemy', () => {
  const [plain, drill] = both('talon_interceptor', (aCfg) => {
    const { w, s, t } = duel('talon_interceptor', 'dominion_wedge', { aCfg, rules: weightless });
    t.x = 700;
    const rocks = [150, 300].map((x) => w.spawnAsteroid({ x, y: 400, r: 40, vx: 0, vy: 0 })), hp = rocks.map((r) => (r.hp = 50));
    shot(w, s, 'secondary', { x: 40, y: 400, vx: 350, vy: 0 });
    run(w, 2.5);
    return { rocks: rocks.map((r, i) => hp[i] - r.hp), hurt: t.cfg.crew - t.crew, left: w.projectiles.length };
  });
  assert.deepEqual([plain, drill], [{ rocks: [5, 0], hurt: 0, left: 0 }, { rocks: [5, 5], hurt: 5, left: 0 }]);
});

test('Rock drill: with Bank shot as well a torpedo bounces off the central body, not off rocks, and what bounces, comes back or blows up flies through rocks too', () => {
  const drilled = (patch: object) => {
    const plain = signed('talon_interceptor'), aCfg = { ...plain, secondary: { ...plain.secondary, ...patch } as typeof plain.secondary, ...('gear' in patch ? { gear: patch.gear as object } : {}) };
    const { w, s, t } = duel('talon_interceptor', 'dominion_wedge', { aCfg, rules: weightless });
    t.x = 0; t.y = 1000;
    const rock = w.spawnAsteroid({ x: 150, y: 400, r: 40, vx: 0, vy: 0 });
    rock.hp = 50;
    const p = shot(w, s, 'secondary', { x: 40, y: 400, vx: 350, vy: 0 });
    if ('gear' in patch) p.banks = 1;
    run(w, 0.6);
    return [p.alive, p.x > 200, rock.hp];
  };
  for (const patch of [{ gear: { bankShot: { bounces: 1 } } }, { bounces: 2 }, { returns: { after: 5 } }, { explode: { radius: 60, damage: 3 } }]) assert.deepEqual(drilled(patch), [true, true, 45], Object.keys(patch)[0]);
});

test('Thick plasma: a torpedo takes two hits to shoot down, by shots or by beams, and a blast still takes it at once', () => {
  const [plain, thick] = both('zealot_lantern', (aCfg) => {
    const alive = (foe: string, hit: (w: World, t: Ship, p: Projectile) => void) => {
      const { w, s, t } = duel('zealot_lantern', foe, { aCfg, rules: weightless });
      t.x = 900; s.y = 900; t.angle = Math.PI as Ship['angle'];
      const p = shot(w, s, 'primary', { x: 500, y: 400, vx: 0, vy: 0 }), flies: boolean[] = [];
      for (let i = 0; i < 2; i++) {
        const there = p.alive;
        hit(w, t, p);
        run(w, 0.3);
        flies.push(p.alive);
        assert.ok(!there || w.projectiles.every((q) => q === p), 'whatever hit it is used up');
      }
      return flies;
    };
    const bolt = (w: World, t: Ship, p: Projectile) => shot(w, t, 'primary', { x: p.x + 60, y: 400, vx: -400, vy: 0 });
    const beam = (w: World, t: Ship, p: Projectile) => { t.x = p.x + 100; w.step([{}, { primary: true }]); };
    const bomb = (w: World, t: Ship, p: Projectile) => shot(w, t, 'secondary', { x: p.x + 60, y: 400, vx: 0, vy: 0, lifetime: 0.05 });
    return { bolt: alive('talon_interceptor', bolt), beam: alive('golden_improbability', beam), bomb: alive('nova_ascendant', bomb) };
  });
  assert.deepEqual(plain, { bolt: [false, false], beam: [false, false], bomb: [false, false] });
  assert.deepEqual(thick, { bolt: [true, false], beam: [true, false], bomb: [false, false] });
});

test('Thick plasma: a shot that is not used up hits a torpedo only once, however long they touch', () => {
  for (const foe of ['grid_lightjet', 'torch_corvette', 'bastion_carrier']) {
    const { w, s, t } = duel('zealot_lantern', foe, { aCfg: signed('zealot_lantern'), rules: weightless });
    s.y = 900; t.x = 900;
    const p = shot(w, s, 'primary', { x: 500, y: 400, vx: 0, vy: 0 });
    shot(w, t, 'primary', { x: 530, y: 400, vx: -300, vy: 0, lifetime: 0.4 });
    run(w, 0.3);
    assert.deepEqual([p.alive, p.hitPoints], [true, 1], foe);
    shot(w, t, 'primary', { x: 530, y: 400, vx: -300, vy: 0, lifetime: 0.4 });
    run(w, 0.3);
    assert.equal(p.alive, false, foe);
  }
});

test('Crossed wires: the gun swaps left and right and the two abilities, for as long as it lasts', () => {
  const [plain, crossed] = both('golden_improbability', (aCfg) => {
    const { w, s, t } = duel('golden_improbability', 'talon_interceptor', { aCfg, rules: weightless });
    t.angle = (Math.PI / 2) as Ship['angle'];
    w.step([{ primary: true }, {}]);
    const angle = t.angle;
    w.step([{}, { left: true, primary: true }]);
    const looks = w.projectiles.map((p) => p.look), turned = Math.sign(t.angle - angle);
    run(w, ability(s.cfg, 'primary', 'beam').status!.duration + 0.1);
    w.projectiles.length = 0;
    w.step([{}, { primary: true }]);
    return { looks, turned, after: w.projectiles.map((p) => p.look) };
  });
  assert.deepEqual([plain, crossed], [{ looks: ['bolt'], turned: -1, after: ['bolt'] }, { looks: ['missile'], turned: -1, after: ['bolt'] }]);
});

test('a shot held in flight is let go of when its key means something else, and the other key that is down fires one, not one after another', () => {
  const { w, s, t } = duel('psion_arbiter', 'golden_improbability', { rules: weightless });
  t.x = 900;
  run(w, 0.2, [{ secondary: true }]);
  assert.equal(w.projectiles.length, 1);
  s.status.scramble = 5;
  run(w, 0.1, [{ secondary: true }]);
  assert.equal(w.projectiles.length, 0, 'it has opened');
  s.energy = s.cfg.energy.max;
  run(w, 1.5, [{ primary: true }]);
  assert.equal(w.projectiles.length, 1);
});

test('a key held from before a shutdown is not a new press after it, for one whose keys are swapped', () => {
  const { w, s } = duel('scrap_krusha', 'dominion_wedge', { rules: weightless });
  s.status.scramble = 9;
  w.step([{ primary: true }]);
  s.status.shutdown = 0.1;
  w.step([{ primary: true }]);
  assert.deepEqual(s.heldOver, { primary: false, secondary: true });
});

test('Deep cloak: beams go through the cloaked ship, held ones too, and shots hit it', () => {
  const [plain, deep] = both('kharr_raptor', (bCfg) => ['golden_improbability', 'zealot_lantern'].map((id) => {
    const slot = id === 'zealot_lantern' ? 'secondary' : 'primary', { w, t } = duel(id, 'kharr_raptor', { bCfg, rules: weightless });
    t.cloak = 5;
    run(w, 0.5, [{ [slot]: true }]);
    return [t.crew < t.cfg.crew, t.cloak > 0];
  }));
  assert.deepEqual([plain, deep], [[[true, false], [true, false]], [[false, true], [false, true]]]);
  const { w, s, t } = duel('talon_interceptor', 'kharr_raptor', { bCfg: signed('kharr_raptor'), rules: weightless });
  t.cloak = 5;
  shot(w, s, 'primary', { x: 200, y: 400, vx: 400, vy: 0 });
  run(w, 0.3);
  assert.deepEqual([t.crew, t.cloak], [t.cfg.crew - 1, 0]);
  t.crew = t.cfg.crew;
  const lance = duel('golden_improbability', 'kharr_raptor', { bCfg: signed('kharr_raptor'), rules: weightless });
  run(lance.w, 0.1, [{ primary: true }]);
  assert.ok(lance.t.crew < lance.t.cfg.crew, 'once it is seen they hit it');
});

/** A ship with this much crew rams an enemy. Returns whether it lives, and the crew the enemy lost. */
function crash(aCfg: ReturnType<typeof signed>, crew: number, { shield = 0, side = 1 } = {}) {
  const { w, s, t } = duel('iron_swarm', 'dominion_wedge', { aCfg, rules: weightless });
  Object.assign(s, { crew, x: t.x - s.r - t.r - 5, vx: 400 });
  Object.assign(t, { shield, side });
  run(w, 0.1);
  return [s.alive, t.cfg.crew - t.crew];
}

test('Kamikaze: the enemy ship that it dies ramming takes 8 more', () => {
  const [plain, kamikaze] = both('iron_swarm', (cfg) => crash(cfg, 1));
  assert.deepEqual([plain, kamikaze], [[false, 2], [false, 10]]);
});

test('Kamikaze: nothing more if it lives through the ramming', () => {
  assert.deepEqual(crash(signed('iron_swarm'), 8), [true, 2]);
});

test('Kamikaze: nothing gets through a shield', () => {
  assert.deepEqual(crash(signed('iron_swarm'), 1, { shield: 5 }), [false, 0]);
});

test('Kamikaze: a friend that it rams takes nothing more', () => {
  assert.deepEqual(crash(signed('iron_swarm'), 1, { side: 0 }), [false, 2]);
});

test('Kamikaze: it counts whichever of two buffs has it', () => {
  const swarm = signed('iron_swarm');
  assert.deepEqual(crash({ ...swarm, primary: { ...ability(swarm, 'secondary', 'buff'), kamikaze: 0 } }, 1), [false, 10]);
});

test('Kamikaze: nothing more if it dies otherwise', () => {
  const { w, s, t } = duel('iron_swarm', 'dominion_wedge', { aCfg: signed('iron_swarm'), rules: weightless });
  w.damageShip(s, 99);
  run(w, 0.1);
  assert.deepEqual([s.alive, t.crew], [false, t.cfg.crew]);
});

test('Kamikaze: whoever is player 1, and only on the ship that the last knock was from', () => {
  const second = duel('dominion_wedge', 'iron_swarm', { bCfg: signed('iron_swarm'), rules: weightless });
  Object.assign(second.t, { crew: 1, x: second.s.r + second.t.r + 5, vx: -400 });
  run(second.w, 0.1);
  assert.deepEqual([second.t.alive, second.s.cfg.crew - second.s.crew], [false, 10]);
  const w = new World(weightless, seated([signed('iron_swarm'), byId('dominion_wedge'), byId('dominion_wedge')], { sides: [0, 1, 1] }), { seed: 2 }), [s, ...wedges] = w.ships;
  Object.assign(s, { x: 0, y: 400, vx: 0, vy: 0, crew: 1 });
  wedges.forEach((t, i) => Object.assign(t, { x: (i ? -1 : 1) * (s.r + t.r - 2), y: 400, vx: i ? 200 : -200, vy: 0 }));
  w.step([]);
  assert.equal(s.alive, false);
  assert.equal(wedges.reduce((sum, t) => sum + t.cfg.crew - t.crew, 0) < 16, true, 'one of them takes it, not both');
});

test('the computer flies its last few of a crew into the enemy with Kamikaze, and not with more left or behind a shield', () => {
  const charges = (crew: number, them: Partial<Ship> = {}, { friend = false, reserves = 0, aCfg = signed('iron_swarm') } = {}) => {
    const w = new World(weightless, seated([aCfg, byId('dominion_wedge'), byId('talon_interceptor')], { sides: [0, 1, friend ? 0 : 1], reserves: [Array(reserves).fill(aCfg)] }), { seed: 2 }), [s, t, o] = w.ships;
    Object.assign(s, { x: 0, y: 400, vx: 0, vy: 0, angle: 0, crew });
    Object.assign(t, { x: 380, y: 400, vx: 0, vy: 0, ...them });
    Object.assign(o, { x: 0, y: 1400, vx: 0, vy: 0 });
    if (!friend) o.alive = false;
    return !!new AIPilot(w, s).update().secondary;
  };
  assert.deepEqual([charges(2), charges(8), charges(2, {}, { aCfg: byId('iron_swarm') })], [true, false, false]);
  assert.deepEqual([charges(2, { shield: 5 }), charges(2, { arriving: 1 })], [false, false], 'not at one that nothing hurts');
  assert.deepEqual([charges(2, {}, { friend: true }), charges(2, { crew: 8 }, { friend: true })], [false, true], 'with friends left, only if it takes them along');
  assert.equal(charges(2, {}, { reserves: 1 }), false, 'or with another ship of ours to come');
});

test('the computer cloaks from a beam with Deep cloak, and nobody wastes a beam on what it goes through', () => {
  const cloaks = (bCfg: ReturnType<typeof signed>) => {
    const { w, t } = duel('golden_improbability', 'kharr_raptor', { bCfg, rules: weightless });
    return !!new AIPilot(w, t).update().secondary;
  };
  assert.deepEqual(both('kharr_raptor', cloaks), [false, true]);
  const fires = (bCfg: ReturnType<typeof signed>) => {
    const { w, s, t } = duel('golden_improbability', 'kharr_raptor', { bCfg, rules: weightless });
    t.x = 110; t.cloak = 5;
    return !!new AIPilot(w, s).update().primary;
  };
  assert.deepEqual(both('kharr_raptor', fires), [true, false]);
});

/** What the computer in this ship presses, with its battery full, at a cloaked Raptor right ahead: as it is, and with Deep cloak. */
const atCloaked = (id: string, slot: 'primary' | 'secondary', set: (at: ReturnType<typeof duel>) => void = () => {}, aCfg = byId(id)) => both('kharr_raptor', (bCfg) => {
  const at = duel(id, 'kharr_raptor', { aCfg, bCfg, rules: weightless });
  at.t.x = 110;
  set(at);
  at.t.cloak = 5;
  return !!new AIPilot(at.w, at.s).update()[slot];
});

test('the computer keeps its charged beam, its lightning and its held beam for when Deep cloak is over', () => {
  for (const seconds of [0.3, 3]) assert.equal(atCloaked('veiled_crescent', 'primary', ({ w, t }) => { t.cloak = 5; t.x = 600; run(w, seconds, [{ primary: true }]); t.x = 110; t.y = 400; })[1], true, `${seconds} s of charge`);
  assert.deepEqual(atCloaked('psion_arbiter', 'primary'), [true, false]);
  assert.deepEqual(atCloaked('zealot_lantern', 'secondary'), [true, false]);
});

test('the computer still shoots down shots, and lays a light wall, beside a ship in Deep cloak', () => {
  const bolt = ({ w, s, t }: ReturnType<typeof duel>) => { shot(w, t, 'primary', { x: s.x + s.r + 15, y: 400, vx: -400, vy: 0 }); };
  assert.deepEqual(atCloaked('nova_ascendant', 'primary', bolt), [true, true]);
  const wall = withAbility('grid_lightjet', 'secondary', { damagePerSecond: 1 });
  assert.deepEqual(atCloaked('grid_lightjet', 'secondary', ({ t }) => { t.x = -110; }, wall), [true, true]);
});

test('the computer does not count on a friend in Deep cloak to stop a beam', () => {
  const covered = both('kharr_raptor', (cover) => {
    const w = new World(weightless, seated([byId('golden_improbability'), byId('iron_swarm'), cover], { sides: [0, 1, 1] }), { seed: 2 });
    w.ships.forEach((s, i) => Object.assign(s, { x: [0, 200, 100][i], y: 400, vx: 0, vy: 0, angle: 0 }));
    w.ships[2].cloak = 5;
    return !beamOnMe(new AIPilot(w, w.ships[1]));
  });
  assert.deepEqual(covered, [true, false]);
});

/** What a bolt of the enemy's that comes in from this many degrees off the nose takes from a Kestrel changed to Guardian mode, bolt after bolt. */
const bolts = (aCfg: ReturnType<typeof signed>, from: number, damage: number[], between: (s: Ship) => void = () => {}) => {
  const { w, s, t } = duel('variable_kestrel', 'dominion_wedge', { aCfg, rules: weightless });
  t.x = 900; s.angle = 1 as Ship['angle'];
  useAbility(w, s, 'secondary');
  return damage.map((amount) => {
    const crew = s.crew, a = s.angle + fromDegrees(from);
    shot(w, t, 'primary', { x: s.x + Math.cos(a) * 45, y: s.y + Math.sin(a) * 45, vx: -Math.cos(a) * 400, vy: -Math.sin(a) * 400, damage: amount });
    run(w, 0.15);
    between(s);
    return crew - s.crew;
  });
};

/** The crew lost to three bolts from each of these directions, without the signature and with it. */
const threeBolts = (...from: number[]) => both('variable_kestrel', (cfg) => from.map((way) => bolts(cfg, way, [2, 2, 2])));

test('Guardian shield: it soaks up 3 damage from the left and the right, and lets the rest through', () => {
  const [plain, shielded] = threeBolts(60, 140, -40);
  assert.deepEqual(plain, Array(3).fill([2, 2, 2]));
  assert.deepEqual(shielded, Array(3).fill([0, 1, 2]));
});

test('Guardian shield: it leaves the nose and the tail open', () => {
  const [plain, shielded] = threeBolts(-20, 160);
  assert.deepEqual(plain, Array(2).fill([2, 2, 2]));
  assert.deepEqual(shielded, Array(2).fill([2, 2, 2]));
});

test('Guardian shield: it is whole again after a change to Fighter and back, and gone in Fighter mode', () => {
  const { w, s } = duel('variable_kestrel', 'dominion_wedge', { aCfg: signed('variable_kestrel'), rules: weightless });
  const hit = () => { const crew = s.crew; damageShip(w, s, 2, s.x, s.y + 10); return crew - s.crew; };
  const change = () => { s.cd.secondary = 0; s.energy = 20; useAbility(w, s, 'secondary'); };
  s.angle = 0 as Ship['angle'];
  const taken = [hit()];
  change(); taken.push(hit(), hit());
  change(); taken.push(hit());
  change(); taken.push(hit(), hit());
  assert.deepEqual(taken, [2, 0, 1, 2, 0, 1]);
});

test('Guardian shield: a blast gets past it, and a siphon takes nothing through it but does what is left when it breaks', () => {
  const { w, s, t } = duel('variable_kestrel', 'mire_leech', { aCfg: signed('variable_kestrel'), rules: weightless });
  s.angle = 0 as Ship['angle'];
  useAbility(w, s, 'secondary');
  damageShip(w, s, 2);
  assert.deepEqual([s.crew, s.sideShield], [s.cfg.crew - 2, 3]);
  Object.assign(t, { x: s.x, y: s.y + 60, angle: -Math.PI / 2, crew: 5 });
  const crew = s.crew;
  fireBeam(w, t, ability(t.cfg, 'primary', 'beam'), t.angle);
  assert.deepEqual([s.crew, t.crew, s.sideShield! < 3], [crew, 5, true]);
  s.sideShield = 1;
  fireBeam(w, t, { ...ability(t.cfg, 'primary', 'beam'), damage: 2 }, t.angle);
  assert.deepEqual([s.crew, t.crew, s.sideShield], [crew - 1, 6, 0]);
});

/** A Kestrel in Guardian mode that faces along x, and an enemy of this kind far off. */
const guardian = (foe: string, bCfg = byId(foe)) => {
  const at = duel('variable_kestrel', foe, { aCfg: signed('variable_kestrel'), bCfg, rules: weightless });
  useAbility(at.w, at.s, 'secondary');
  at.s.angle = 0 as Ship['angle'];
  at.t.x = 900;
  return at;
};

test('Guardian shield: boarders who come aboard on its side fight on inside', () => {
  const { w, s, t } = guardian('ravager_hulk');
  Object.assign(t, { x: s.x, y: s.y + 400, angle: -Math.PI / 2 });
  useAbility(w, t, 'secondary');
  run(w, 5);
  assert.ok(s.cfg.crew - s.crew >= 4, `${s.crew}`);
  assert.equal(s.sideShield, 3);
});

test('Guardian shield: a light wall is soaked up on the side where it touches the hull, whichever way it was laid', () => {
  const taken = (at: number, way: 1 | -1) => {
    const { w, s, t } = guardian('grid_lightjet'), a = fromDegrees(at), x = s.x + Math.cos(a) * (s.r - 1), y = s.y + Math.sin(a) * (s.r - 1);
    // A stretch along the hull there, that starts or ends at the nearest point.
    w.walls.push({ id: w.nextId++, kind: 'wall', owner: t, x: way > 0 ? x : x + Math.sin(a) * 14, y: way > 0 ? y : y - Math.cos(a) * 14, dx: -Math.sin(a) * 14, dy: Math.cos(a) * 14, damage: 3, t: 5, duration: 5, color: '#fff', alive: true });
    collideWalls(w);
    return s.cfg.crew - s.crew;
  };
  assert.deepEqual([[35, 1], [35, -1], [25, 1], [25, -1]].map(([at, way]) => taken(at, way as 1 | -1)), [0, 0, 3, 3]);
});

test('Guardian shield: a mine and a last ramming get past it, as blasts do', () => {
  const mined = guardian('mine_layer', byId('mine_layer'));
  Object.assign(spawnProjectile(mined.w, mined.t, { x: mined.s.x + 40, y: mined.s.y + 5, angle: mined.t.angle, ab: ability(mined.t.cfg, 'secondary', 'projectile') }), { vx: 0, vy: 0, age: 9, damage: 3 });
  run(mined.w, 0.1);
  assert.deepEqual([mined.s.cfg.crew - mined.s.crew, mined.s.sideShield], [3, 3]);
  const { w, s, t } = guardian('iron_swarm', signed('iron_swarm'));
  Object.assign(t, { x: s.x + s.r + t.r - 1, y: s.y + 3, vx: -300, vy: 0, crew: 1 });
  run(w, 0.05);
  assert.deepEqual([t.alive, s.sideShield], [false, 3]);
  assert.ok(s.cfg.crew - s.crew >= 8);
});

test('Guardian shield: a hit that it soaks up whole does nothing else either, and one that breaks through does', () => {
  const acid = (left: number) => {
    const { w, s, t } = guardian('hex_bloom');
    s.sideShield = left;
    shot(w, t, 'primary', { x: s.x + 3, y: s.y + 40, vx: 0, vy: -400, damage: 2, corrode: { damage: 1, ticks: 3, interval: 1 } });
    run(w, 0.15);
    return s.dots.length;
  };
  assert.deepEqual([acid(3), acid(1)], [0, 1]);
  const frozen = (left: number) => {
    const { w, s, t } = guardian('formic_breaker');
    s.sideShield = left;
    Object.assign(t, { x: s.x, y: s.y - 100, angle: Math.PI / 2 });
    fireBeam(w, t, { ...ability(t.cfg, 'primary', 'beam'), damage: 2, status: { kind: 'freeze', duration: 2 } }, t.angle);
    return s.status.freeze;
  };
  assert.deepEqual([frozen(3), frozen(1)], [0, 2]);
});

test('Guardian shield: an easy pilot too comes back to Guardian after it renews it', () => {
  const { w, s, t } = guardian('dominion_wedge'), pilot = new AIPilot(w, s, 'easy');
  t.x = s.x + 200; t.crew = 999;
  s.sideShield = 0;
  let back = false;
  for (let i = 0; i < 1 / w.dt && !back; i++) { s.energy = 20; w.step([{ secondary: pilot.update().secondary }]); back = s.mode === 1 && s.sideShield! > 0; }
  assert.ok(back);
});

test('the computer changes there and back for a new side shield, if it has the energy', () => {
  const flips = (sideShield: number, energy: number) => {
    const { w, s, t } = duel('variable_kestrel', 'dominion_wedge', { aCfg: signed('variable_kestrel'), rules: weightless });
    t.x = 200;
    useAbility(w, s, 'secondary');
    s.cd.secondary = 0; s.sideShield = sideShield; s.energy = energy;
    return new AIPilot(w, s).update().secondary;
  };
  assert.deepEqual([flips(0, 20), flips(1, 20), flips(0, 8)], [true, false, false]);
});

/** A tear of the ship's, here. */
const tornAt = (w: World, s: Ship, at: { x: number; y: number }) => {
  const { x, y } = s;
  Object.assign(s, { x: at.x, y: at.y });
  useAbility(w, s, 'secondary');
  Object.assign(s, { x, y });
  return w.zones.pop()!;
};

/** A Brawler with its signature that has just pivoted where it is, and an enemy far away. */
const torn = () => {
  const at = duel('starwing_brawler', 'talon_interceptor', { aCfg: signed('starwing_brawler'), rules: weightless });
  at.t.y = 1500;
  useAbility(at.w, at.s, 'secondary');
  return at;
};

test('Tears: a pivot leaves a tear in which enemy ships, shots and drones move at 0.35 of their speed, and its own side at full speed', () => {
  const { w, s, t } = torn(), at = { x: s.x, y: s.y };
  s.y = -500;
  assert.equal(w.zones.length, 1);
  const theirs = shot(w, t, 'primary', { ...at, vx: 200, vy: 0 }), ours = shot(w, s, 'primary', { ...at, x: at.x + 1, vx: 0, vy: 200 });
  Object.assign(t, { ...at, x: at.x - 30, vx: 0, vy: 100 });
  run(w, 0.2);
  const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 2, `${a} is not ${b}`);
  near(theirs.x - at.x, 200 * 0.2 * 0.35);
  near(ours.y - at.y, 200 * 0.2);
  near(t.y - at.y, 100 * 0.2 * 0.35);
  assert.deepEqual([theirs.vx, t.vy], [200, 100]); // (they are as fast as before once they are out)
  const drone = { kind: 'drone', owner: t, ...at, vx: 100, vy: 0 };
  assert.deepEqual([paceOf(w, drone as unknown as Drone), paceOf(w, { ...drone, owner: s } as unknown as Drone), paceOf(w, { ...drone, x: at.x + 111 } as unknown as Drone)], [0.35, 1, 1]);
});

test('Tears: with three open the oldest closes as another opens, and each lasts 8 seconds', () => {
  const { w, s } = torn();
  const ids = () => w.zones.map((z) => z.id), first = ids()[0];
  for (let i = 0; i < 3; i++) { run(w, 0.5); s.cd.secondary = 0; s.energy = 18; useAbility(w, s, 'secondary'); }
  assert.deepEqual([ids().length, ids().includes(first), w.zones[0].t], [4, true, TEAR_CLOSES], 'it takes a moment to close');
  run(w, 0.2);
  assert.equal(ids().includes(first), true);
  run(w, 0.3);
  assert.deepEqual([ids().length, ids().includes(first)], [3, false]);
  run(w, 8);
  assert.deepEqual(ids(), []);
});

test('Tears: the computer leaves one as it flies at a near enemy, and not another in the same place', () => {
  const pivots = (closing: number, tear: boolean) => {
    const { w, s, t } = tear ? torn() : duel('starwing_brawler', 'talon_interceptor', { aCfg: signed('starwing_brawler'), rules: weightless });
    Object.assign(t, { x: s.x + 380, y: s.y, vx: 0, vy: 0 });
    s.vx = closing;
    s.cd.secondary = 0; s.energy = 18;
    return new AIPilot(w, s).update().secondary;
  };
  assert.deepEqual([pivots(100, false), pivots(0, false), pivots(100, true)], [true, false, false]);
});

test('Tears: an enemy claw is slowed on its way out and home', () => {
  const flown = (tear: boolean) => {
    const { w, s, t } = duel('starwing_brawler', 'scrap_krusha', { aCfg: signed('starwing_brawler'), rules: weightless });
    s.y = -900; t.x = -400; t.angle = 0 as Ship['angle'];
    useAbility(w, t, 'secondary');
    const [claw] = w.projectiles, at: number[] = [];
    run(w, 0.1);
    if (tear) w.zones.push({ ...tornAt(w, s, claw), radius: 5000 });
    for (const returning of [false, true]) { claw.returning = returning; const x = claw.x; run(w, 0.05); at.push(Math.abs(claw.x - x)); }
    return at;
  };
  const free = flown(false), slowed = flown(true);
  slowed.forEach((d, i) => assert.ok(Math.abs(d / free[i] - 0.35) < 0.03, `${slowed}, ${free}`));
});

test('Tears: a fall past the planet through one gains no more speed than gravity gives in that time', () => {
  const fall = (tear: boolean) => {
    const { w, s, t } = duel('starwing_brawler', 'talon_interceptor', { aCfg: signed('starwing_brawler') }), { centralBody: body } = w;
    s.y = 1500;
    Object.assign(t, { x: body.x + body.r + 60, y: body.y, vx: -100, vy: 0 });
    if (tear) w.zones.push({ ...tornAt(w, s, t), radius: 5000 });
    flyOn(w, t, true, 0.01);
    return -t.vx - 100;
  };
  assert.ok(Math.abs(fall(true) / fall(false) - 0.35) < 1e-6);
});

test('Tears: a shot slowed in one meets only what lies on the way it came', () => {
  const { w, s, t } = torn();
  const theirs = shot(w, t, 'secondary', { x: s.x, y: s.y, vx: 900, vy: 0, r: 1, age: 1, damage: 0 }), behind = shot(w, s, 'primary', { x: s.x - 5.4, y: s.y, vx: 0, vy: 0, r: 1, age: 0.5 });
  s.y = -900;
  w.step();
  assert.deepEqual([theirs.alive, behind.alive], [true, true]);
});

test('Tears: the computer aims where a slowed target will be', () => {
  const { w, s, t } = torn();
  Object.assign(t, { x: s.x + 50, y: s.y, vx: 0, vy: 200 });
  Object.assign(s, { vx: 0, vy: 0 });
  const pilot = new AIPilot(w, s), lead = () => pilot.leadFor(s.cfg.primary, t) - pilot.aimError, slowed = lead();
  w.zones.length = 0;
  assert.ok(slowed > 0.01 && slowed < lead() * 0.4, `${slowed}, ${lead()}`);
});

test('Tears: the computer leaves none for an enemy far away, nor for the transports of a convoy', () => {
  const pivots = (distance: number, transport: boolean) => {
    const cfg = signed('starwing_brawler'), { missions } = shipped;
    const w = new World(weightless, seated([cfg, byId('talon_interceptor')], { sides: [0, 1] }), { seed: 1, ...(transport ? { convoy: { side: 1, count: 1, spec: { ...missions.convoys, first: 0, speed: 1, hp: 100 } } } : {}) }), [s, t] = w.ships;
    if (transport) run(w, 0.1);
    const at = transport ? w.transports[0] : t;
    if (transport) t.alive = false;
    Object.assign(at, { x: 0, y: 900 });
    Object.assign(s, { x: -distance, y: 900, vx: 100, vy: 0, angle: 0 });
    return new AIPilot(w, s).update().secondary;
  };
  assert.deepEqual([pivots(380, false), pivots(480, false), pivots(380, true)], [true, false, false]);
});

/** A Bastion that has all its fighters out. */
const launched = (aCfg = signed('bastion_carrier'), foe = 'talon_interceptor') => {
  const at = duel('bastion_carrier', foe, { aCfg, rules: weightless });
  at.t.y = 1600;
  for (let i = 0; i < 2; i++) { at.s.cd.secondary = 0; at.s.energy = 36; useAbility(at.w, at.s, 'secondary'); }
  at.s.cd.secondary = 0;
  return at;
};

test('Fighter screen: with all its fighters out the launch key calls them back and sends them out again, for no energy', () => {
  const told = both('bastion_carrier', (cfg) => {
    const { w, s } = launched(cfg), energy = s.energy = 5;
    const press = (pressed: boolean) => { useAbility(w, s, 'secondary', pressed); return !!s.recalled; };
    return [press(false), press(true), press(false), press(true), w.drones.length === 4 && s.energy === energy, isPowered(w, s, 'secondary')];
  });
  assert.deepEqual(told, [[false, false, false, false, true, false], [false, true, true, false, true, true]]);
});

test('Fighter screen: with some of them lost the key launches more, with too little crew left it calls them back, and new ones go for the enemy', () => {
  const { w, s } = launched();
  s.recalled = true;
  w.drones.splice(0, 2);
  s.energy = 36;
  useAbility(w, s, 'secondary');
  assert.deepEqual([w.drones.length, s.recalled], [4, true]);
  w.drones.splice(0, 2);
  s.crew = 4; s.cd.secondary = 0;
  useAbility(w, s, 'secondary');
  assert.deepEqual([w.drones.length, s.recalled], [2, false]);
  s.recalled = true; s.crew = 30; s.energy = 36; w.drones.length = 0;
  useAbility(w, s, 'secondary');
  assert.deepEqual([w.drones.length, s.recalled], [2, false]);
});

test('Fighter screen: fighters called back stay with their ship and shoot down missiles that come for it', () => {
  const guarded = [false, true].map((recalled) => {
    const { w, s, t } = launched();
    s.recalled = recalled;
    let hits = 0;
    run(w, 3);
    const away = Math.max(...w.drones.map((d) => w.arena.distance(s, d)));
    for (let i = 0; i < 6; i++) {
      const p = shot(w, t, 'secondary', { x: s.x + 600, y: s.y, vx: -300, vy: 0 });
      const crew = s.crew;
      run(w, 2);
      if (s.crew < crew) hits++;
      p.alive = false;
    }
    return { near: away < 300, hits };
  });
  assert.equal(guarded[1].near, true);
  assert.equal(guarded[0].near, false);
  assert.ok(guarded[1].hits < guarded[0].hits, JSON.stringify(guarded));
});

test('Fighter screen: the computer calls them back for a boarder on its way, not for one on its hull', () => {
  const wanted = (on: boolean) => {
    const { w, s, t } = launched();
    w.drones.push({ ...w.drones[0], id: w.nextId++, type: 'boarder', owner: t, x: s.x + 60, y: s.y, attached: on ? s : null });
    return wantGuard(new AIPilot(w, s));
  };
  assert.deepEqual([wanted(false), wanted(true)], [true, false]);
});

test('Fighter screen: the computer calls them back for a missile, and sends them out once it is gone', () => {
  const { w, s, t } = launched();
  const pressed = () => new AIPilot(w, s).update().secondary;
  assert.equal(pressed(), false);
  const p = shot(w, t, 'secondary', { x: s.x + 400, y: s.y, vx: -300, vy: 0 });
  assert.equal(pressed(), true);
  s.recalled = true;
  assert.equal(pressed(), false);
  p.x = s.x + 600;
  assert.equal(pressed(), false);
  p.x = s.x + 800;
  assert.equal(pressed(), true);
});

test('Fighter screen: with nothing coming the computer leaves them out, though it has the energy for more and the enemy is near', () => {
  const { w, s, t } = launched(undefined, 'dominion_wedge');
  Object.assign(t, { x: s.x + 600, y: s.y });
  s.energy = s.cfg.energy.max;
  assert.equal(new AIPilot(w, s).update().secondary, false);
});

test('Fighter screen: fighters on their way home to dock can\'t be called back, and the next ones go for the enemy', () => {
  const { w, s } = launched();
  for (const d of w.drones) d.returning = true;
  s.crew = 30;
  assert.deepEqual([useAbility(w, s, 'secondary'), !!s.recalled], [false, false]);
  s.recalled = true; s.energy = 36;
  w.drones.splice(0, 2);
  useAbility(w, s, 'secondary');
  assert.equal(s.recalled, false);
});

test('Fighter screen: those called back from behind the central body go round it', () => {
  const { w, s } = launched(), { centralBody: body } = w;
  s.recalled = true;
  Object.assign(s, { x: body.x, y: body.y + 500, vx: 0, vy: 0 });
  w.drones.forEach((d, i) => Object.assign(d, { x: body.x - 150 + i * 100, y: body.y - 450, vx: 0, vy: 260, life: 15 }));
  run(w, 6);
  assert.equal(w.drones.length, 4);
  assert.ok(w.drones.every((d) => w.arena.distance(d, s) < 350));
});

test('Fighter screen: guards of a carrier close to the central body circle it without flying into that, and dock when their time is up', () => {
  for (const [away, angle] of [[180, 0], [230, 2], [300, 4], ...[200, 220, 240, 260, 280].flatMap((r) => [0, 1, 3, 5].map((a) => [r, a]))]) {
    const { w, s } = launched(), { centralBody: body } = w, at = { x: body.x + Math.cos(angle) * away, y: body.y + Math.sin(angle) * away, vx: 0, vy: 0 };
    s.recalled = true;
    w.drones.forEach((d, i) => Object.assign(d, { x: at.x + Math.cos(angle + i - 1.5) * 80, y: at.y + Math.sin(angle + i - 1.5) * 80, vx: 0, vy: 0, life: 15 }));
    for (let i = 0; i < 10 / w.dt; i++) { Object.assign(s, at); w.step(); }
    assert.equal(w.drones.length, 4, `${away} away`);
    const { crew } = s;
    for (let i = 0; i < 12 / w.dt; i++) { Object.assign(s, at); w.step(); }
    assert.deepEqual([w.drones.length, s.crew], [0, crew + 8], `${away} away`);
  }
});

/** The first shot that a fighter called back fires at what is there, if any. */
const firstShot = (set: (at: ReturnType<typeof launched>) => void) => {
  const at = launched(), { w, s } = at;
  s.recalled = true;
  w.drones.length = 1;
  Object.assign(w.drones[0], { x: s.x + 150, y: s.y, vx: 0, vy: 0, fireCd: 0 });
  set(at);
  const before = new Set(w.projectiles);
  updateDrone(w, w.drones[0]);
  return w.projectiles.find((p) => !before.has(p) && p.owner === s);
};

/** Set an enemy ship this far from 150 ahead of the carrier, where the guard is. */
const enemyAt = (x: number, y: number, more: object = {}) => ({ s, t }: ReturnType<typeof launched>) => { Object.assign(t, { x: s.x + 150 + x, y: s.y + y, vx: 0, vy: 0, ...more }); };
/** The direction that a shot flies, in degrees. */
const course = (p?: Projectile) => p && Math.round(toDegrees(courseOf(p)));

test('Fighter screen: a guard holds its fire with nothing in range', () => {
  assert.equal(firstShot(() => {}), undefined);
});

test('Fighter screen: a guard never shoots at a cloaked ship', () => {
  assert.equal(firstShot(enemyAt(200, 0, { cloak: 3 })), undefined);
});

test('Fighter screen: a guard shoots at a ship in range', () => {
  assert.equal(course(firstShot(enemyAt(200, 0))), 0);
});

test('Fighter screen: a guard aims ahead of a ship that moves', () => {
  assert.ok(course(firstShot(enemyAt(200, 0, { vy: 200 })))! > 15);
});

test('Fighter screen: a guard shoots at a missile before a ship', () => {
  assert.equal(course(firstShot((at) => { enemyAt(200, 0)(at); shot(at.w, at.t, 'secondary', { x: at.s.x + 150, y: at.s.y + 250, vx: 0, vy: 0 }); })), 90);
});

test('Fighter screen: a guard shoots at a drone before a ship', () => {
  assert.equal(course(firstShot((at) => { enemyAt(200, 0)(at); at.w.drones.push({ ...at.w.drones[0], id: 999, owner: at.t, x: at.s.x + 150, y: at.s.y - 250, vx: 0, vy: 0 }); })), -90);
});

test('Fighter screen: guards keep up with a carrier that is faster than they are', () => {
  const { w, s } = launched();
  s.recalled = true;
  const start = s.x;
  run(w, 1);
  for (let i = 0; i < 3 / w.dt; i++) { s.vx = 330; s.vy = 0; w.step(); }
  assert.ok(w.arena.dx({ x: start, y: 0 }, s) !== 0 && w.drones.every((d) => w.arena.distance(d, s) < 420), `${w.drones.map((d) => w.arena.distance(d, s))}`);
});

/** Whether the computer calls its fighters back within half a second. */
function calls(set: (at: ReturnType<typeof launched>) => void) {
  const at = launched(), { w, s } = at, pilot = new AIPilot(w, s);
  set(at);
  for (let i = 0; i < 0.5 / w.dt && !s.recalled; i++) { s.vx = s.vy = 0; w.step([{ secondary: pilot.update().secondary }]); }
  return !!s.recalled;
}
const missile = ({ w, s, t }: ReturnType<typeof launched>) => shot(w, t, 'secondary', { x: s.x + 430, y: s.y, vx: 0, vy: 0, damage: 0 });

test('Fighter screen: the computer leaves them out with nothing to guard against', () => {
  assert.equal(calls(() => {}), false);
});

test('Fighter screen: the computer calls them back with a missile near as it launches the last', () => {
  assert.equal(calls((at) => { missile(at); at.t.x = at.s.x + 600; at.t.y = at.s.y; at.w.drones.length = 2; at.s.energy = 36; at.s.cd.secondary = 0; }), true);
});

test('Fighter screen: the computer calls them back for drones', () => {
  assert.equal(calls((at) => { at.w.drones.push({ ...at.w.drones[0], id: 999, owner: at.t, x: at.s.x + 300, y: at.s.y }); }), true);
});

test('Fighter screen: the computer calls them back through a shield', () => {
  assert.equal(calls((at) => { missile(at); Object.assign(at.t, { x: at.s.x + 500, y: at.s.y, shield: 9 }); }), true);
});

test('Fighter screen: the computer doesn\'t call them back for knives that still circle, only for ones let go', () => {
  const { w, s, t } = launched(undefined, 'polite_disagreement'), wanted = () => wantGuard(new AIPilot(w, s));
  Object.assign(t, { x: s.x + 430, y: s.y });
  useAbility(w, t, 'primary');
  assert.deepEqual([w.projectiles.some((p) => p.orbit), wanted()], [true, false]);
  w.projectiles[0].launched = true;
  assert.equal(wanted(), true);
});

test('what these leave on a ship or in the world comes along in a snapshot and counts in its fingerprint', () => {
  const { w, s } = torn();
  s.sideShield = 2; s.recalled = true;
  const other = duel('starwing_brawler', 'talon_interceptor', { aCfg: signed('starwing_brawler'), rules: weightless }).w;
  loadWorld(other, JSON.parse(JSON.stringify(saveWorld(w))));
  assert.deepEqual([other.ships[0].sideShield, other.ships[0].recalled, other.zones[0].pace], [2, true, 0.35]);
  const hash = hashWorld(w);
  s.sideShield = 1;
  assert.notEqual(hashWorld(w), hash);
  s.sideShield = 2; s.recalled = false;
  assert.notEqual(hashWorld(w), hash);
});

test('a setting of these that is left out changes nothing', () => {
  const { w, s } = duel('talon_interceptor', 'dominion_wedge', { aCfg: withAbility('talon_interceptor', 'secondary', {}) });
  const p = shot(w, s, 'secondary', {});
  assert.deepEqual([p.piercesRocks, p.hitPoints, p.hits], [false, 1, null]);
});

test('Kidnappers: boarders carry off the crew they kill, who join their ship as the drones dock, as far as it has room', () => {
  const [plain, kidnap] = both('ravager_hulk', (aCfg) => {
    const { w, s, t } = duel('ravager_hulk', 'dominion_wedge', { aCfg, rules: weightless });
    s.crew = 20; t.x = s.r + t.r + 40;
    run(w, 0.1, [{ secondary: true }]);
    assert.equal(s.crew, 14, 'six of its own are on the way');
    run(w, 11);
    assert.equal(w.drones.length, 0, 'they are home again');
    return [t.cfg.crew - t.crew, s.crew];
  });
  assert.deepEqual(plain, [6, 20]);
  assert.deepEqual(kidnap, [6, 26]);
});

/** A boarder with captives aboard, on its way home over this distance. */
const homeward = (captives: number, away = 100) => {
  const { w, s, t } = duel('ravager_hulk', 'dominion_wedge', { aCfg: signed('ravager_hulk'), rules: weightless });
  t.x = 1200;
  run(w, 0.02, [{ secondary: true }]);
  const [d, other] = w.drones;
  other.alive = false;
  Object.assign(d, { x: s.x + away, y: s.y, returning: true, captives, vx: -330, vy: 0 });
  return { w, s, t, d };
};

test('Kidnappers: captives fill only the room there is, are lost with their drone, and go to whoever turns it', () => {
  const full = homeward(3);
  full.s.crew = full.s.crewMax - 4;
  run(full.w, 1);
  assert.equal(full.s.crew, full.s.crewMax);
  const shotDown = homeward(3), crew = shotDown.s.crew;
  shotDown.w.damage(shotDown.d, 9);
  run(shotDown.w, 1);
  assert.equal(shotDown.s.crew, crew);
  const turned = homeward(3);
  Object.assign(turned.d, { owner: turned.t, launcher: turned.s, x: turned.t.x + 100 });
  turned.t.crew = 10;
  run(turned.w, 1);
  assert.equal(turned.t.crew, 16);
});

test('Kidnappers: nobody is taken who wasn\'t there, or from behind a shield', () => {
  const taken = (them: Partial<Ship>) => {
    const { w, t } = duel('ravager_hulk', 'dominion_wedge', { aCfg: signed('ravager_hulk'), rules: weightless });
    t.x = 600;
    run(w, 0.02, [{ secondary: true }]);
    for (const d of w.drones) Object.assign(d, { x: t.x - t.r - 20, y: t.y, vx: 330, vy: 0 });
    run(w, 0.5);
    assert.ok(w.drones.every((d) => d.attached === t), 'both are aboard');
    Object.assign(t, them);
    for (const d of w.drones) d.acc = 2.999;
    run(w, 0.05);
    return w.drones.map((d) => d.captives ?? 0);
  };
  assert.deepEqual([taken({}), taken({ shield: 9 }), taken({ crew: 4 })], [[3, 3], [0, 0], [3, 1]]);
});

/** An Ark far from its enemy, with an enemy shot and a drone near it and another shot further off. */
const besieged = (aCfg: ReturnType<typeof signed>, apart = 1000) => {
  const { w, s, t } = duel('ragnarok_ark', 'bastion_carrier', { aCfg, rules: weightless });
  t.x = apart;
  run(w, 0.02, [{}, { secondary: true }]);
  const [drone] = w.drones;
  Object.assign(drone, { x: s.x + 120, y: s.y });
  const near = shot(w, t, 'primary', { x: s.x - 150, y: s.y, vx: 0, vy: 0 }), far = shot(w, t, 'primary', { x: s.x, y: s.y + 400, vx: 0, vy: 0 });
  return { w, s, t, drone, near, far };
};

test('Flak charge: with no enemy in range it goes off beside the Ark, and clears what is near', () => {
  const [plain, flak] = both('ragnarok_ark', (aCfg) => {
    const { w, s, drone, near, far } = besieged(aCfg), before = s.energy;
    run(w, 0.02, [{ secondary: true }]);
    return [drone.alive, near.alive, far.alive, Math.round(before - s.energy), w.projectiles.some((p) => p.owner === s)];
  });
  assert.deepEqual([plain, flak], [[true, true, true, 0, false], [false, false, true, 12, false]]);
});

test('Flak charge: with an enemy in range it is beamed over as ever', () => {
  const close = besieged(signed('ragnarok_ark'), 500);
  run(close.w, 0.02, [{ secondary: true }]);
  assert.deepEqual([close.near.alive, close.w.projectiles.some((p) => p.owner === close.s)], [true, true]);
});

test('Flak charge: only a new press sets it off, and with the energy for it', () => {
  const { w, s, near } = besieged(signed('ragnarok_ark'));
  s.prev = { secondary: true };
  run(w, 0.3, [{ secondary: true }]);
  assert.ok(near.alive, 'a key held since the enemy was in range wastes nothing');
  s.energy = 5;
  run(w, 0.02); run(w, 0.02, [{ secondary: true }]);
  assert.ok(near.alive);
  s.energy = 32;
  run(w, 0.02); run(w, 0.02, [{ secondary: true }]);
  assert.equal(near.alive, false);
});

/** A boarder of the enemy's on the hull. */
const boarded = (aCfg: ReturnType<typeof signed>) => {
  const { w, s, t, near, far } = besieged(aCfg);
  const boarder = { ...w.drones[0], id: w.nextId++, type: 'boarder' as const, owner: t, attached: s, offX: 20, offY: 0, drain: 9, alive: true };
  w.drones = [boarder];
  return { w, s, near, far, boarder };
};

test('Flak charge: boarders on the hull stay', () => {
  const { w, near, boarder } = boarded(signed('ragnarok_ark'));
  run(w, 0.02, [{ secondary: true }]);
  assert.deepEqual([near.alive, boarder.alive], [false, true]);
});

test('the computer does not set off a Flak charge for a boarder on its hull', () => {
  const { w, s, near, far } = boarded(signed('ragnarok_ark'));
  near.alive = far.alive = false;
  assert.ok(!new AIPilot(w, s).update().secondary);
});

test('the computer sets off a Flak charge for a shot or drone near it, not for one further off', () => {
  const sets = (aCfg: ReturnType<typeof signed>, at: number) => {
    const { w, s, near, drone, far } = besieged(aCfg);
    w.drones = w.drones.filter((d) => d !== drone);
    far.alive = false;
    near.x = s.x - at;
    return !!new AIPilot(w, s).update().secondary;
  };
  assert.deepEqual(both('ragnarok_ark', (cfg) => sets(cfg, 100)), [false, true]);
  assert.equal(sets(signed('ragnarok_ark'), 400), false);
});

/** A Fold Navigator that has just folded in behind its enemy, and where from. */
const folded = (aCfg = signed('fold_navigator')) => {
  const { w, s, t } = duel('fold_navigator', 'dominion_wedge', { aCfg, rules: weightless });
  t.x = 900;
  const from = { x: s.x, y: s.y };
  run(w, 0.05, [{ secondary: true }]);
  run(w, 0.7);
  assert.ok(w.arena.distance(s, from) > 500, 'it is over there');
  return { w, s, t, from };
};

test('Round trip: pressing again within three seconds folds back to where it came from, for no energy', () => {
  const [plain, trip] = both('fold_navigator', (aCfg) => {
    const { w, s, from } = folded(aCfg);
    s.energy = 3;
    Object.assign(s, { vx: 30, vy: 0 });
    run(w, 0.05, [{ secondary: true }]);
    run(w, 0.7);
    return [w.arena.distance(s, from) < 10, Math.round(s.vx), w.zones.length, s.energy > 3];
  });
  assert.deepEqual([plain, trip], [[false, 30, 0, true], [true, 30, 0, true]]);
});

/** The way back is open, and the key that took the ship there is still down after a second. */
function keyHeld() {
  const held = folded();
  held.s.prev = { secondary: true };
  run(held.w, 1, [{ secondary: true }]);
  return held;
}

test('Round trip: a key that is still down does not take the way back', () => {
  const { w, s } = keyHeld();
  assert.equal(s.spool, null);
  assert.ok(isPowered(w, s, 'secondary'));
});

test('Round trip: the way back needs no energy', () => {
  const { w, s } = keyHeld();
  s.energy = 0;
  assert.ok(isPowered(w, s, 'secondary'));
});

test('Round trip: the way back closes after three seconds', () => {
  const late = folded();
  run(late.w, 3.1);
  assert.equal(late.w.zones.length, 0);
  late.s.energy = 30;
  run(late.w, 0.05, [{ secondary: true }]);
  assert.deepEqual([!!late.s.spool, late.s.spool?.back], [true, undefined], 'by then it is a fold of its own');
});

test('Round trip: a way back begun in time gets there, and there is no way back from it', () => {
  const last = folded();
  last.w.zones[0].t = 0.05;
  run(last.w, 0.03, [{ secondary: true }]);
  run(last.w, 0.7);
  assert.ok(last.w.arena.distance(last.s, last.from) < 10, 'one begun in time gets there');
  last.s.energy = 30;
  run(last.w, 0.05, [{ secondary: true }]);
  assert.equal(last.s.spool?.back, undefined);
});

test('Round trip: with a singularity on the way back by now, it comes out beside that, and a shutdown stops the drive', () => {
  const { w, s, from } = folded();
  run(w, 0.05, [{ secondary: true }]);
  w.solidBodies = () => [w.centralBody, { kind: 'well', x: from.x + 5, y: from.y, r: 40 } as unknown as ReturnType<typeof w.solidBodies>[number]];
  run(w, 0.58);
  const [, well] = w.solidBodies();
  assert.ok(w.arena.distance(s, well) >= 40 + s.r && w.arena.distance(s, well) < 40 + s.r + 40);
  const shut = folded();
  run(shut.w, 0.05, [{ secondary: true }]);
  shut.s.spool = null;
  run(shut.w, 1);
  assert.ok(shut.w.arena.distance(shut.s, shut.from) > 500);
});

test('the computer folds back once it has no energy left to shoot, and never by holding the key', () => {
  const back = (set: (at: ReturnType<typeof folded>) => void) => { const at = folded(); at.s.energy = 30; set(at); return !!new AIPilot(at.w, at.s).update().secondary; };
  assert.deepEqual([back(() => {}), back(({ s }) => { s.energy = 1; }), back(({ s }) => { s.energy = 1; s.prev = { secondary: true }; })], [false, true, false]);
  assert.equal(back(({ w, s, t }) => { shot(w, t, 'primary', { x: s.x + 60, y: s.y, vx: s.vx - 400, vy: s.vy }); }), false, 'the drive is too slow for that');
});

test('the computer stays where it folded to while it can shoot, with the energy and the room for another jump', () => {
  const { w, s, t } = folded();
  run(w, 1.5);
  Object.assign(t, { x: s.x + 800, y: s.y });
  Object.assign(s, { angle: t.angle, energy: s.cfg.energy.max });
  s.cd.secondary = 0;
  w.time = 9;
  assert.equal(new AIPilot(w, s).update().secondary, false);
});

/** A Polite Disagreement with this many knives round it. */
const knives = (aCfg: ReturnType<typeof signed>, many = 6, apart = 900) => {
  const { w, s, t } = duel('polite_disagreement', 'dominion_wedge', { aCfg, rules: weightless });
  t.x = apart;
  for (let i = 0; i < many; i++) { s.energy = 32; s.cd.primary = 0; useAbility(w, s, 'primary'); run(w, 0.02); }
  s.energy = 32;
  return { w, s, t, out: w.projectiles.filter((p) => p.owner === s) };
};

test('Last word: the Effector sends every circling knife at the enemy at once, from out of their reach', () => {
  const [plain, word] = both('polite_disagreement', (aCfg) => {
    const { w, s, t, out } = knives(aCfg);
    run(w, 0.02, [{ secondary: true }]);
    const off = out.filter((p) => p.launched).length;
    run(w, 3);
    return [out.length, off, t.crew < t.cfg.crew, s.alive];
  });
  assert.deepEqual([plain, word], [[6, 0, false, true], [6, 6, true, true]]);
});

test('Last word: they stay where they are if there is nobody to see, and go for a decoy', () => {
  const cloaked = knives(signed('polite_disagreement'));
  cloaked.t.cloak = 5;
  run(cloaked.w, 0.02, [{ secondary: true }]);
  assert.equal(cloaked.out.some((p) => p.launched), false);
  const { w, s, t, out } = knives(signed('polite_disagreement'));
  const decoy = { id: w.nextId++, kind: 'drone', type: 'decoy', owner: t, ab: { crewFromShip: false }, orbitWay: 1, x: s.x, y: s.y + 700, vx: 0, vy: 0, angle: 0, r: 20, mass: 1, crew: 9, life: 9, fireCd: 0, acc: 0, drain: 0, attached: null, alive: true, color: '#fff', returning: false } as unknown as Drone;
  w.drones.push(decoy);
  run(w, 0.02, [{ secondary: true }]);
  assert.ok(out.every((p) => p.launched && p.vy > 200), 'up to the decoy');
});

test('the computer has the Last word with a full battery and enough knives, at an enemy they can get to', () => {
  const throws = (cfg: ReturnType<typeof signed>, many = 6, apart = 700, energy = 32, them: Partial<Ship> = {}) => {
    const { w, s, t } = knives(cfg, many, apart);
    s.energy = energy;
    Object.assign(t, them);
    return !!new AIPilot(w, s).update().secondary;
  };
  assert.deepEqual(both('polite_disagreement', (cfg) => throws(cfg)), [false, true]);
  const cfg = signed('polite_disagreement');
  assert.deepEqual([throws(cfg, 2), throws(cfg, 6, 1300), throws(cfg, 6, 700, 18), throws(cfg, 6, 700, 32, { shield: 9 })], [false, false, false, false]);
});

test('the computer keeps its circling knives, with the Last word, when a single shot comes at it', () => {
  const turns = (cfg: ReturnType<typeof signed>, many: number) => {
    const { w, s, t } = knives(cfg, many, 1300); // (too far for the knives)
    spawnProjectile(w, t, { x: s.x + 150, y: s.y, angle: t.angle, ab: ability(byId('starwing_brawler'), 'primary', 'projectile') });
    return !!new AIPilot(w, s).update().secondary;
  };
  const word = signed('polite_disagreement');
  assert.deepEqual([turns(word, 4), turns(word, 0)], [false, true], 'with none out, there is none to lose');
});

test('Long web: the web reaches twice as far', () => {
  const [plain, long] = both('stasis_warden', (cfg) => ability(cfg, 'secondary', 'channel').range);
  assert.equal(long, 2 * plain);
});

/** A Kraken flying at a rock, which is this many radians off its nose. */
const feeding = (aCfg: ReturnType<typeof signed>, off = 0, set: { crew?: number; hp?: number } = {}) => {
  const { w, s, t } = duel('hive_kraken', 'dominion_wedge', { aCfg, rules: weightless });
  t.x = 1200;
  Object.assign(s, { crew: set.crew ?? 10, angle: -off, vx: 250, vy: 0 });
  const rock = w.spawnAsteroid({ x: s.x + s.r + 45, y: s.y, r: 34, vx: 0, vy: 0 });
  rock.hp = set.hp ?? rock.hp;
  run(w, 0.3);
  return { w, s, rock };
};

test('Rock eater: a rock that touches its nose is eaten whole, for a crew for each health it had, and doesn\'t slow it', () => {
  const [plain, eater] = both('hive_kraken', (cfg) => { const { w, s, rock } = feeding(cfg); return [rock.alive, s.crew > 10, s.vx === 250, w.asteroids.some((a) => a.alive && a.r < 34)]; });
  assert.deepEqual([plain, eater], [[true, false, false, false], [false, true, true, false]]);
  assert.equal(feeding(signed('hive_kraken')).s.crew, 13);
  assert.equal(feeding(signed('hive_kraken'), 0, { hp: 1 }).s.crew, 11);
  const full = feeding(signed('hive_kraken'), 0, { crew: 27 });
  assert.deepEqual([full.rock.alive, full.s.crew], [false, 28], 'no more than it has room for');
});

test('Rock eater: only in front, from one side of the nose to the other', () => {
  const side = feeding(signed('hive_kraken'), Math.PI / 2);
  assert.deepEqual([side.rock.alive, side.s.crew], [true, 8], 'the knock hurts as ever');
  assert.deepEqual([feeding(signed('hive_kraken'), 0.9).rock.alive, feeding(signed('hive_kraken'), 1.2).rock.alive], [false, true], '60 degrees either way');
});

test('the computer in a Rock eater goes for a rock near it when it is short of crew, and turns aside from none ahead', () => {
  const steers = (aCfg: ReturnType<typeof signed>, crew: number) => {
    const { w, s, t } = duel('hive_kraken', 'dominion_wedge', { aCfg, rules: weightless });
    Object.assign(s, { crew, x: 0, y: 900, angle: 0 });
    t.x = 1300; t.y = 900;
    w.spawnAsteroid({ x: 0, y: 1150, r: 30, vx: 0, vy: 0 });
    return !!new AIPilot(w, s).update().left;
  };
  assert.deepEqual(both('hive_kraken', (cfg) => steers(cfg, 12)), [false, true]);
  assert.equal(steers(signed('hive_kraken'), 28), false);
  const danger = (aCfg: ReturnType<typeof signed>) => {
    const { w, s, t } = duel('hive_kraken', 'dominion_wedge', { aCfg, rules: weightless });
    Object.assign(s, { x: 0, y: 900, angle: 0, vx: 200 });
    t.x = 1300; t.y = 900;
    w.spawnAsteroid({ x: 105, y: 900, r: 30, vx: 0, vy: 0 });
    const { left, right } = new AIPilot(w, s).update();
    return !!(left || right);
  };
  assert.deepEqual(both('hive_kraken', danger), [true, false]);
});

test('Seeker pods: the missiles leave toward the nearest enemy, whichever way the ship points, and ahead if there is none to see', () => {
  const leaves = (aCfg: ReturnType<typeof signed>, them: Partial<Ship> = {}) => {
    const { w, s, t } = duel('hex_bloom', 'dominion_wedge', { aCfg, rules: weightless });
    Object.assign(t, { x: s.x, y: s.y + 500, ...them });
    useAbility(w, s, 'primary');
    const [p] = w.projectiles;
    return [Math.round(p.vx), Math.round(p.vy), Math.round(p.x - s.x), Math.round(p.y - s.y)];
  };
  assert.deepEqual(both('hex_bloom', (cfg) => leaves(cfg)), [[320, 0, 36, 0], [0, 320, 0, 36]]);
  assert.deepEqual(leaves(signed('hex_bloom'), { cloak: 5 }), [320, 0, 36, 0]);
});

test('the computer fires Seeker pods without its nose on the enemy', () => {
  const fires = (aCfg: ReturnType<typeof signed>) => {
    const { w, s, t } = duel('hex_bloom', 'dominion_wedge', { aCfg, rules: weightless });
    Object.assign(t, { x: s.x, y: s.y + 400 });
    return !!new AIPilot(w, s).update().primary;
  };
  assert.deepEqual(both('hex_bloom', fires), [false, true]);
});

test('captives and the way back come along in a snapshot and count in its fingerprint', () => {
  const { w, s } = folded();
  run(w, 0.05, [{ secondary: true }]);
  const other = duel('fold_navigator', 'dominion_wedge', { aCfg: signed('fold_navigator'), rules: weightless }).w;
  loadWorld(other, JSON.parse(JSON.stringify(saveWorld(w))));
  assert.deepEqual([other.zones[0].look, other.ships[0].spool?.back], ['fold', s.spool!.back]);
  const hash = hashWorld(w);
  s.spool!.back = { x: 1, y: 2 };
  assert.notEqual(hashWorld(w), hash);
  const caught = homeward(2), before = hashWorld(caught.w);
  caught.d.captives = 3;
  assert.notEqual(hashWorld(caught.w), before);
});

test('every ship has a signature, one that fits it as the game ships it', () => {
  assert.deepEqual(ships.filter((s) => !s.signature).map((s) => s.id), []);
});

test('Round trip: a key held through the landing neither pays for another fold nor for a trip back to the enemy', () => {
  const { w, s, t: them } = duel('fold_navigator', 'dominion_wedge', { aCfg: signed('fold_navigator'), rules: weightless });
  them.x = 900;
  run(w, 2, [{ secondary: true }]);
  assert.deepEqual([w.zones.length, s.spool, s.energy > 18], [1, null, true]);
  run(w, 0.02);
  run(w, 2, [{ secondary: true }]);
  assert.deepEqual([w.zones.length, s.spool, Math.round(s.x), s.energy > 20], [0, null, 0, true], 'home, and still there');
});

test('Round trip: a press in the very step that it lands is no fold of its own, and there is one way back at most', () => {
  const { w, s, t: them } = duel('fold_navigator', 'dominion_wedge', { aCfg: signed('fold_navigator'), rules: weightless });
  them.x = 900;
  run(w, 0.02, [{ secondary: true }]);
  while (s.spool!.t > w.dt) w.step([{}]);
  w.step([{ secondary: true }]);
  assert.deepEqual([w.zones.length, s.spool], [1, null]);
  openWayBack(w, s, { x: 5, y: 5 }, ability(s.cfg, 'secondary', 'teleport'));
  assert.deepEqual(w.zones.filter((z) => z.alive).map((z) => z.x), [5]);
});

test('Round trip: the way back goes with the ship, ends its burst, is marked until it lands, and leaves a mine with the Mine layer', () => {
  const dead = folded();
  damageShip(dead.w, dead.s, 99);
  run(dead.w, 0.02);
  assert.equal(dead.w.zones.length, 0);
  const cfg = signed('fold_navigator'), gear = { mineLayer: { damage: 3, triggerRadius: 60, lifetime: 9, every: 0.1 } };
  const { w, s } = folded({ ...cfg, gear } as typeof cfg);
  const mines = () => w.projectiles.filter((p) => p.look === 'mine').length, laid = mines();
  s.salvo.primary = { ab: ability(byId('talon_interceptor'), 'primary', 'projectile'), left: 3, t: 9, mult: 1, size: 1, lifetime: 1 };
  w.zones[0].t = 0.05;
  run(w, 0.03, [{ secondary: true }]);
  assert.deepEqual([s.salvo.primary, mines() - laid], [null, 1]);
  run(w, 0.5);
  assert.equal(w.zones.length, 1);
});

test('Flak charge: it leaves a claw alone, takes what bursts in the same step, and leaves a mine with the Mine layer', () => {
  const cfg = signed('ragnarok_ark'), { w, s, t, near } = besieged({ ...cfg, gear: { mineLayer: { damage: 3, triggerRadius: 60, lifetime: 9, every: 0.1 } } } as typeof cfg);
  Object.assign(near, { tether: { range: 1 } });
  const crystal = Object.assign(shot(w, t, 'primary', { x: s.x + 100, y: s.y, vx: 0, vy: 0 }), { lifetime: 99, burst: { count: 4, speed: 1, damage: 1, radius: 3, lifetime: 5 } });
  w.turns = { after: [], strikes: null, dying: new Set(), firstNew: w.nextId, wrecks: new Set(), chains: [] };
  useAbility(w, s, 'secondary');
  afterTurns(w, () => runOut(w, crystal)); // (its key is let go in the same step)
  settle(w, w.turns);
  w.turns = null;
  assert.ok(near.alive);
  assert.equal(w.projectiles.filter((p) => p.alive && p.owner === t && w.arena.distance(p, s) < 150 && p !== near).length, 0, 'no shard is left');
  assert.equal(w.projectiles.filter((p) => p.alive && p.owner === s && p.look === 'mine').length, 1);
});

test('Last word: only the ship\'s own knives go', () => {
  const { w, s, t, out } = knives(signed('polite_disagreement'), 2), theirs = Object.assign(spawnProjectile(w, t, { x: t.x, y: t.y, angle: t.angle, ab: ability(s.cfg, 'primary', 'projectile') }), { lifetime: 99 });
  useAbility(w, s, 'secondary');
  assert.deepEqual([out.every((p) => p.launched), theirs.launched], [true, false]);
});

test('a decoy launched in the same step draws no missile or knife, whoever is player 1', () => {
  for (const [id, slot] of [['hex_bloom', 'primary'], ['polite_disagreement', 'secondary']] as const) {
    const ways = [0, 2].map((seat) => {
      const cfgs = [byId('red_marlin'), byId('dominion_wedge')], w = new World(weightless, seated(seat ? [...cfgs, signed(id)] : [signed(id), ...cfgs], { sides: [0, 1, 2] }), { seed: 2 });
      const s = w.ships[seat], marlin = w.ships.find((x) => x.cfg.id === 'red_marlin')!, wedge = w.ships.find((x) => x.cfg.id === 'dominion_wedge')!;
      Object.assign(s, { x: 0, y: 400, vx: 0, vy: 0, angle: 0 }); Object.assign(marlin, { x: 700, y: 400, vx: 0, vy: 0 }); Object.assign(wedge, { x: -550, y: 400, vx: 0, vy: 0 });
      if (slot === 'secondary') { useAbility(w, s, 'primary'); s.energy = 32; }
      w.step(w.ships.map((x) => (x === s ? { [slot]: true } : x === marlin ? { secondary: true } : {})));
      assert.ok(w.drones.length, 'there is a decoy');
      return w.projectiles.filter((p) => p.owner === s).map((p) => p.vx < -100);
    });
    assert.deepEqual(ways, [[true], [true]], id);
  }
});

test('Rock eater: two that bite one rock in the same step both do', () => {
  const w = new World(weightless, [signed('hive_kraken'), signed('hive_kraken')], { seed: 2 }), [a, b] = w.ships, rock = w.spawnAsteroid({ x: 0, y: 400, r: 34, vx: 0, vy: 0 });
  Object.assign(a, { x: -80, y: 400, vx: 100, vy: 0, angle: 0, crew: 10 }); Object.assign(b, { x: 80, y: 400, vx: -100, vy: 0, angle: Math.PI, crew: 10 });
  run(w, 0.2);
  assert.deepEqual([rock.alive, a.crew, b.crew], [false, 13, 13]);
});

test('the computer fires no Seeker pods at a cloaked ship, or for a rock ahead of it', () => {
  const fires = (set: (at: ReturnType<typeof duel>) => void) => {
    const at = duel('hex_bloom', 'dominion_wedge', { aCfg: signed('hex_bloom'), rules: weightless });
    Object.assign(at.t, { x: at.s.x, y: at.s.y + 180 });
    set(at);
    return !!new AIPilot(at.w, at.s).update().primary;
  };
  assert.deepEqual([fires(() => {}), fires(({ t }) => { t.cloak = 5; })], [true, false]);
  const rock = ({ w, s, t }: ReturnType<typeof duel>) => { t.y = s.y + 1500; t.cloak = 5; s.vx = 200; w.spawnAsteroid({ x: s.x + 105, y: s.y, r: 30, vx: 0, vy: 0 }); };
  assert.equal(fires(rock), false);
  const mine = ({ w, s, t }: ReturnType<typeof duel>) => {
    t.y = s.y + 1500; t.cloak = 5; s.vx = 200;
    w.mines.push({ id: w.nextId++, kind: 'mine', side: t.side, x: s.x + 450, y: s.y, vx: 0, vy: 0, r: 12, mass: 1, alive: true, hp: 1, orbit: s.angle, out: 0, fuse: 0, presence: 1, spec: shipped.campaign.mines });
  };
  assert.equal(fires(mine), false);
});

test('the computer on Easy takes the way back too while it saves its energy, and does not turn to fold in as it does', () => {
  const at = folded(), pilot = new AIPilot(at.w, at.s, 'easy');
  Object.assign(at.s, { energy: 1, angle: 0 });
  pilot.holdingFire = true; pilot.spent = 99;
  assert.equal(pilot.update().secondary, true);
  const turns = (back?: { x: number; y: number }) => {
    const { w, s, t } = folded();
    Object.assign(s, { energy: 1, x: 0, y: 900, angle: Math.PI / 2, vx: 0, vy: 0 });
    Object.assign(t, { x: 300, y: 1100, angle: Math.PI, vx: 0, vy: 0 });
    w.zones.length = 0;
    s.spool = { ab: ability(s.cfg, 'secondary', 'teleport'), t: 0.3, ...(back ? { back } : {}) };
    const { left, right } = new AIPilot(w, s).update();
    return [left, right];
  };
  assert.deepEqual([turns(), turns({ x: 0, y: 0 })], [[true, false], [false, true]], 'the way the enemy faces for a fold, and at the enemy on the way back');
});

test('the computer sets off a Flak charge whatever the enemy far away has up, also with a convoy to stop, and not for a claw', () => {
  const sets = (set: (at: ReturnType<typeof besieged>) => void) => {
    const at = besieged(signed('ragnarok_ark'));
    at.w.drones.length = 0; at.far.alive = false; at.near.x = at.s.x - 100;
    set(at);
    return !!new AIPilot(at.w, at.s).update().secondary;
  };
  assert.equal(sets(({ t }) => { t.shield = 9; }), true);
  assert.equal(sets(({ near }) => { Object.assign(near, { tether: { range: 1 } }); }), false);
  assert.equal(sets(({ w, t, s }) => { w.transports.push({ id: w.nextId++, kind: 'transport', side: t.side, x: s.x + 400, y: s.y, vx: 0, vy: 0, r: 40, mass: 90, angle: 0, hp: 20, maxHp: 20, alive: true, spec: { speed: 60 } } as unknown as (typeof w.transports)[number]); }), true);
});

test('the computer in a Rock eater goes for no rock close to the planet, or a long way off in a fight', () => {
  const goes = (rock: { x: number; y: number }, foeAt: number) => {
    const { w, s, t } = duel('hive_kraken', 'dominion_wedge', { aCfg: signed('hive_kraken'), rules: weightless });
    Object.assign(s, { crew: 12, x: 0, y: 900, angle: 0 });
    t.x = foeAt; t.y = 900;
    w.spawnAsteroid({ ...rock, r: 30, vx: 0, vy: 0 });
    return new AIPilot(w, s).rockToEat() !== null;
  };
  const near = duel('hive_kraken', 'dominion_wedge').w.centralBody.r + 80;
  assert.deepEqual([goes({ x: 0, y: 1300 }, 1300), goes({ x: 0, y: 1300 }, 350), goes({ x: 0, y: 1150 }, 350)], [true, false, true]);
  const { w, s, t } = duel('hive_kraken', 'dominion_wedge', { aCfg: signed('hive_kraken'), rules: weightless });
  Object.assign(s, { crew: 12, x: 0, y: near + 200 }); t.x = 1300;
  w.spawnAsteroid({ x: 0, y: near, r: 30, vx: 0, vy: 0 });
  assert.equal(new AIPilot(w, s).rockToEat(), null);
});

test('the computer lets go of the key before each fold that leaves a way back', () => {
  const { w, s, t } = duel('fold_navigator', 'dominion_wedge', { aCfg: signed('fold_navigator'), rules: weightless }), ab = ability(s.cfg, 'secondary', 'teleport');
  const wants = (secondary: boolean) => {
    s.prev = { secondary };
    return !!new AIPilot(w, s).update().secondary;
  };
  t.x = s.x + 800; // worth a fold, once the match has been on for a while
  w.time = 5;
  assert.ok(ab.wayBack);
  assert.deepEqual([wants(false), wants(true)], [true, false]);
});
