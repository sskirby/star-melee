// The computer pilot's skill levels (src/config/skill.ts, src/ai/ai.ts). That normal changes no fight: unit/src/gauntlet/gauntlet-fights.replays.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AIPilot } from '../../../src/ai/ai.ts';
import { World } from '../../../src/sim/sim.ts';
import { separationAfter, timeOfClosestApproach, timeToMeet } from '../../../src/sim/motion.ts';
import { hashWorld } from '../../../src/sim/netstate.ts';
import { byId, config, still, weightless, withAbility, seated } from '../sim/arena.ts';
import { ability } from '../../support/helpers.ts';
import { radians } from '../../../src/maths/angles.ts';
import { fireProjectiles } from '../../../src/sim/projectiles.ts';
import type { GameConfig, ShipConfig, SkillLevel, Slot, Skill } from '../../../src/config/types.ts';

/** `still` with one level changed. */
const rules = (easy: Partial<SkillLevel>): GameConfig => {
  const { skillLevels } = still.ai;
  return { ...still, ai: { ...still.ai, skillLevels: { ...skillLevels, easy: { ...skillLevels.easy, ...easy } } } };
};

/** A fight to the end (or `seconds`) between two computer players. */
function fight(game: GameConfig, ids: [string, string], skills: [Skill?, Skill?], seed: number, seconds = 120): World {
  const w = new World(game, ids.map(byId), { seed });
  const pilots = w.ships.map((s, i) => new AIPilot(w, s, skills[i]));
  for (let i = 0; i < seconds / w.dt && !w.over; i++) w.step(pilots.map((p) => p.update()));
  return w;
}

test('normal is the config as written, whatever the levels say, and so is a level that changes nothing', () => {
  const plain = hashWorld(fight(still, ['talon_interceptor', 'hive_kraken'], [], 4, 15));
  const same = { reactionTimeMultiplier: 1, aimErrorMultiplier: 1, energyShare: 1, leadsExactly: false };
  assert.equal(
    hashWorld(fight(rules({ energyShare: 0 }), ['talon_interceptor', 'hive_kraken'], ['normal', 'normal'], 4, 15)),
    plain,
  );
  assert.equal(hashWorld(fight(rules(same), ['talon_interceptor', 'hive_kraken'], ['easy', 'easy'], 4, 15)), plain);
  assert.notEqual(hashWorld(fight(still, ['talon_interceptor', 'hive_kraken'], ['easy', 'normal'], 4, 15)), plain);
});

test('a level scales how often the pilot thinks and how far its aim wanders', () => {
  const pilot = (skill: Skill) => {
    const w = new World(still, [byId('red_marlin'), byId('red_marlin')], { seed: 1 });
    const p = new AIPilot(w, w.ships[0], skill);
    p.update();
    return p;
  };
  const [easy, normal, hard] = (['easy', 'normal', 'hard'] as const).map(pilot);
  assert.equal(easy.thinkTimer, normal.thinkTimer * 1.5);
  assert.equal(hard.thinkTimer, normal.thinkTimer * 0.25);
  assert.ok(Math.abs(easy.aimError / normal.aimError - 1.5) < 1e-9, `${easy.aimError} ${normal.aimError}`);
  assert.equal(Math.abs(hard.aimError), 0);
});

test('an easy pilot beats a normal one much less often, and a hard one more often, even in ships that need no aim', () => {
  // The Kraken fights with drones and the Warden with homing missiles: worse aim and slower reactions hardly weaken them.
  /** The share of 40 fights (20 in each ship, with the same ship on both sides) that the pilot of this skill wins. */
  const wins = (skill: Skill, ...ids: [string, string]) => {
    let won = 0;
    for (const id of ids)
      for (let seed = 0; seed < 20; seed++) {
        const me = seed % 2,
          w = fight(config, [id, id], me ? ['normal', skill] : [skill, 'normal'], 100 + seed);
        if (w.over && w.winner === me) won++;
      }
    return won / 40;
  };
  // Far enough from the measured shares (about 0.2 and 0.95) that a change of balance doesn't trip them.
  const easy = wins('easy', 'hive_kraken', 'stasis_warden'),
    hard = wins('hard', 'variable_kestrel', 'iron_swarm');
  assert.ok(easy < 0.35, `easy won ${easy}`);
  assert.ok(hard > 0.5, `hard won ${hard}`);
});

test('a pilot that spares its energy attacks in bursts, and spends about its share', () => {
  // The enemy sits right in front of it and can't be hurt, so it always wants to fire.
  const spent = (energyShare: number) => {
    const w = new World(
      rules({ reactionTimeMultiplier: 1, aimErrorMultiplier: 0, energyShare }),
      [byId('iron_swarm'), byId('dominion_wedge')],
      { seed: 2 },
    );
    const [s, t] = w.ships,
      pilot = new AIPilot(w, s, 'easy');
    let used = 0,
      bursts = 0,
      firing = false;
    for (let i = 0; i < 60 / w.dt; i++) {
      Object.assign(s, { x: 0, y: 1100, vx: 0, vy: 0, angle: radians(0), crew: s.crewMax });
      Object.assign(t, { x: 200, y: 1100, vx: 0, vy: 0, crew: t.crewMax });
      const { primary } = pilot.update(),
        before = s.energy;
      if (primary && !firing) bursts++;
      firing = primary;
      w.step([{ primary }]);
      used += Math.max(0, before - s.energy);
    }
    return { share: used / (60 * s.cfg.energy.regenPerSecond), bursts };
  };
  const half = spent(0.5),
    none = spent(0);
  assert.ok(half.share > 0.45 && half.share < 0.65, `${half.share}`);
  assert.ok(half.bursts > 3, `${half.bursts} bursts`);
  assert.ok(none.share < 0.1, `${none.share}`);
});

test('energy the enemy drains does not count as spent, nor does a low battery to begin with', () => {
  const w = new World(still, seated([byId('talon_interceptor'), byId('dominion_wedge')]), { seed: 2 });
  const [s, t] = w.ships,
    pilot = new AIPilot(w, s, 'easy');
  s.energy = 2;
  pilot.update();
  assert.equal(pilot.spent, 0);
  for (let i = 0; i < 10 / w.dt; i++) {
    Object.assign(s, { x: 0, y: 1100, vx: 0, vy: 0, crew: s.crewMax });
    Object.assign(t, { x: 2000, y: 1100, vx: 0, vy: 0 });
    pilot.update();
    w.step([]);
    if (i % 30 === 0) s.energy = Math.max(0, s.energy - 2);
  }
  assert.deepEqual([pilot.spent, pilot.holdingFire], [0, false]);
});

/** What a ship uses with these buttons down for this long, and what came back to it meanwhile. */
function used(id: string, input: object, seconds = 1) {
  const w = new World(still, [byId(id), byId('dominion_wedge')], { seed: 2 });
  Object.assign(w.ships[0], { x: 0, y: 1100, vx: 0, vy: 0, angle: radians(0) });
  const full = w.ships[0].energy;
  let regen = 0;
  for (let i = 0; i < seconds / w.dt; i++) {
    const before = w.ships[0].energy,
      u = w.energyUsed[0] ?? 0;
    w.step([input]);
    regen += w.ships[0].energy - before + (w.energyUsed[0] ?? 0) - u;
  }
  assert.ok(Math.abs(full + regen - w.energyUsed[0] - w.ships[0].energy) < 1e-6);
  assert.ok(
    regen > -1e-9 && regen <= w.ships[0].cfg.energy.regenPerSecond * seconds + 1e-6,
    `${id}: ${regen} came back`,
  );
  return w.energyUsed[0];
}
/** Each way of using energy, and more than how much it then counts. */
const USES: [string, string, object, number, number][] = [
  ['a plain shot', 'iron_swarm', { primary: true }, 0, 1],
  ['a shot charged by holding it', 'red_marlin', { primary: true }, byId('red_marlin').primary!.energyCost, 1],
  ['a held beam', 'stasis_warden', { secondary: true }, 4, 1],
  ['a beam that takes the whole battery', 'dawnstar_battleship', { primary: true, secondary: true }, 20, 4],
];
for (const [what, id, input, more, seconds] of USES) {
  test(`the energy of ${what} is counted as used`, () => assert.ok(used(id, input, seconds) > more));
}

test('an easy pilot never owes more than half a battery', () => {
  const w = new World(still, [byId('iron_swarm'), byId('dominion_wedge')], { seed: 2 }),
    pilot = new AIPilot(w, w.ships[0], 'easy');
  w.energyUsed[0] = 1000;
  pilot.update();
  assert.equal(pilot.spent, w.ships[0].cfg.energy.max / 2);
});

test('an easy ship with no regen uses up its battery, as nothing would ever pay for a burst', () => {
  const cfg = byId('iron_swarm');
  const w = new World(still, [{ ...cfg, energy: { ...cfg.energy, regenPerSecond: 0 } }, byId('dominion_wedge')], {
    seed: 2,
  });
  const pilot = new AIPilot(w, w.ships[0], 'easy');
  w.energyUsed[0] = 1000;
  pilot.update();
  assert.equal(pilot.holdingFire, false);
});

/** What an easy pilot presses in a situation, when free to fire and then while it holds its fire. */
function holding(id: string, place: (w: World) => void) {
  const w = new World(still, [byId(id), byId('dominion_wedge')], { seed: 2 });
  Object.assign(w.ships[0], { x: 0, y: 1100, vx: 0, vy: 0, angle: radians(0) });
  Object.assign(w.ships[1], { x: 250, y: 1100, vx: 0, vy: 0 });
  place(w);
  const think = (hold: boolean) => {
    const p = new AIPilot(w, w.ships[0], 'easy');
    p.holdingFire = hold;
    return p.think();
  };
  return [think(false), think(true)] as const;
}

test('a pilot that holds its fire does not shoot', () => {
  const [free, held] = holding('starwing_brawler', () => {});
  assert.deepEqual([free.primary, held.primary], [true, false]);
});

test('a pilot that holds its fire still jumps away from the central body', () => {
  const away = holding('chrome_raider', (w) =>
    Object.assign(w.ships[0], { y: w.centralBody.r + w.ships[0].r + 30, vy: -100, angle: radians(Math.PI / 2) }),
  );
  assert.deepEqual(
    away.map((d) => d.secondary),
    [true, true],
  );
});

// Letting go would fire it.
test('a pilot that holds its fire keeps charging a shot it has begun', () => {
  const charging = holding('red_marlin', (w) => {
    w.step([{ primary: true }]);
    Object.assign(w.ships[0], { x: 0, y: 1100, vx: 0, vy: 0 });
  });
  assert.deepEqual(
    charging.map((d) => d.primary),
    [true, true],
  );
});

// Letting go too soon would waste it. A beam that charges by itself needs no key.
test('a pilot that holds its fire keeps the key of a lance it is charging down', () => {
  const lance = (firesOnRelease: boolean) =>
    holding('veiled_crescent', (w) => {
      const [s] = w.ships;
      s.cfg = withAbility('veiled_crescent', 'primary', { firesOnRelease });
      s.charging = { ab: ability(s.cfg, 'primary', 'beam'), slot: 'primary', t: 0.3 };
    })[1].primary;
  assert.deepEqual([lance(true), lance(false)], [true, false]);
});

// Letting go bursts it.
test('a pilot that holds its fire keeps holding a crystal until it is near the enemy', () => {
  const crystal = holding('shard_lattice', (w) => {
    w.step([{ primary: true }]);
    Object.assign(w.ships[1], { x: 450 });
  });
  assert.deepEqual(
    crystal.map((d) => d.primary),
    [true, true],
  );
});

test('a pilot that holds its fire keeps its prow on the enemy through a ram, its engine on', () => {
  const ram = holding('basilica_dreadnought', (w) => {
    Object.assign(w.ships[1], { x: 300, y: 1200 });
    w.step([{ secondary: true }]);
  });
  assert.deepEqual(
    ram.map((d) => [d.thrust, d.left, d.right]),
    [
      [true, true, false],
      [true, true, false],
    ],
  );
});

test('a pilot that holds its fire buys no second boost while one is on', () => {
  const boost = holding('iron_swarm', (w) => {
    Object.assign(w.ships[1], { x: 900 });
    w.step([{ secondary: true }]);
    w.ships[0].cd.secondary = 0;
  });
  assert.deepEqual(
    boost.map((d) => d.secondary),
    [true, false],
  );
});

test('a pilot that holds its fire waits with any other special too', () => {
  const web = holding('stasis_warden', (w) => {
    w.ships[1].angle = radians(0);
  }); // facing away, as it webs no other
  assert.deepEqual(
    web.map((d) => d.secondary),
    [true, false],
  );
});

test('a pilot that spares its energy still lets the rocks on its claw fly, as that is free', () => {
  const w = new World(still, [byId('scrap_krusha'), byId('dominion_wedge')], { seed: 2 }),
    [s, t] = w.ships;
  Object.assign(s, { x: 0, y: 1100, vx: 0, vy: 0 });
  Object.assign(t, { x: 400, y: 1100 });
  const pilot = new AIPilot(w, s, 'easy'),
    sit = {} as Parameters<AIPilot['mayUse']>[1];
  assert.ok(w.useAbility(s, 'secondary'));
  const [claw] = w.projectiles,
    rock = w.spawnAsteroid({ x: 90, y: 1100, r: 14, vx: 0, vy: 0 });
  pilot.holdingFire = true;
  assert.equal(pilot.mayUse('secondary', sit), false, 'no throwing');
  Object.assign(claw, { whirl: { turned: 0, at: radians(0), radius: 90 }, returning: true, spun: true });
  rock.held = { by: claw.id, side: s.side, x: 14, y: 0 };
  assert.equal(pilot.mayUse('secondary', sit), true);
});

/** Two ships in open space, the first about to be flown by a pilot of this level, the other `distance` to its right and flying at (vx, vy). */
function chase(ship: ShipConfig, distance: number, [vx, vy]: [number, number], skill: Skill) {
  const w = new World(weightless, [ship, byId('ravager_hulk')], { seed: 1 }),
    [s, t] = w.ships;
  Object.assign(s, { x: 300, y: 300, vx: 0, vy: 0, angle: radians(0) });
  w.arena.placeFrom(t, s, radians(0), distance);
  Object.assign(t, { vx, vy });
  const pilot = new AIPilot(w, s, skill);
  pilot.level = { ...pilot.level, aimErrorMultiplier: 0 };
  return { w, s, t, pilot };
}

test("a hard pilot's shot meets a target that flies away or comes nearer, where a normal one's goes by", () => {
  /** How near the middle of the target the shot of this gun passes, as the world flies it, if it is fired where the pilot points. */
  const passes = (
    skill: Skill,
    ship: ShipConfig,
    slot: Slot,
    distance: number,
    target: [number, number],
    [vx, vy] = [0, 0],
  ) => {
    const { w, s, t, pilot } = chase(ship, distance, target, skill),
      gun = ability(s.cfg, slot, 'projectile');
    Object.assign(s, { vx, vy });
    s.angle = pilot.leadFor(gun, t);
    t.r = 0; // (so that it flies on)
    fireProjectiles(w, s, gun);
    const [shot] = w.projectiles;
    let near = Infinity;
    for (; w.projectiles.includes(shot); w.step([{}, {}])) {
      const dx = w.arena.dx(shot, t),
        dy = w.arena.dy(shot, t),
        rvx = t.vx - shot.vx,
        rvy = t.vy - shot.vy;
      near = Math.min(
        near,
        separationAfter(dx, dy, rvx, rvy, Math.min(w.dt, Math.max(0, timeOfClosestApproach(dx, dy, rvx, rvy)))),
      );
    }
    return near;
  };
  const single = (id: string, slot: Slot = 'primary', patch: object = {}) =>
    withAbility(id, slot, { count: 1, jitter: 0, ...patch });
  const cases: [string, ...(Parameters<typeof passes> extends [Skill, ...infer R] ? R : never)][] = [
    ['flies away', single('red_marlin'), 'primary', 350, [200, 200]],
    ['comes nearer', single('red_marlin'), 'primary', 350, [-200, 250]],
    ['from a long hull', single('dominion_wedge'), 'primary', 300, [100, 280]],
    ['faster than anything can fly', single('torch_corvette', 'secondary'), 'secondary', 1000, [0, 200], [250, 200]],
    ['a claw, which has no top speed', single('scrap_krusha', 'secondary'), 'secondary', 303, [-43, 281], [425, -204]],
    [
      'with half our speed',
      single('red_marlin', 'primary', { inheritFraction: 0.5 }),
      'primary',
      350,
      [0, 0],
      [0, 260],
    ],
  ];
  for (const [what, ...shot] of cases) {
    const hard = passes('hard', ...shot),
      normal = passes('normal', ...shot);
    assert.ok(hard < 8, `${what}: hard ${hard}`);
    assert.ok(normal > 12, `${what}: normal ${normal}`);
  }
});

test("a hard pilot fires its second gun by that gun's own lead, a normal one by the lead of its main gun", () => {
  // The claw flies at 900, the main gun's shots at 600.
  const throws = (skill: Skill, aimedFor: Slot, patch: object = {}) => {
    const { s, t, pilot } = chase(withAbility('scrap_krusha', 'secondary', patch), 300, [0, 300], skill);
    s.angle = pilot.leadFor(s.cfg[aimedFor], t);
    return pilot.think().secondary;
  };
  assert.deepEqual([throws('hard', 'primary'), throws('hard', 'secondary')], [false, true]);
  assert.deepEqual([throws('normal', 'primary'), throws('normal', 'secondary')], [true, false]);
  // Guns to the sides have no lead of their own to point the nose by.
  assert.deepEqual(
    [throws('hard', 'primary', { sides: [0, 180] }), throws('hard', 'secondary', { sides: [0, 180] })],
    [true, false],
  );
});

test('a hard pilot turns its second gun to an enemy out of reach of its main gun, with the energy to fire it', () => {
  // Its beam reaches 400, the disruptor further.
  const turns = (skill: Skill, distance: number, energy = 30) => {
    const { s, t, pilot } = chase(byId('formic_breaker'), distance, [0, 200], skill);
    Object.assign(s, { energy, angle: pilot.leadFor(s.cfg.secondary, t) });
    const { left, right, secondary } = pilot.think();
    return { turns: !!(left || right), secondary };
  };
  assert.deepEqual(turns('hard', 600), { turns: false, secondary: true });
  assert.deepEqual(turns('normal', 600), { turns: true, secondary: false });
  assert.deepEqual(turns('hard', 600, 5), { turns: true, secondary: false }, 'without the energy');
  assert.equal(turns('hard', 300).turns, true, 'in reach of its beam');
  assert.equal(turns('hard', 1300).turns, true, 'out of reach of both');
});

test('a hard pilot leads as a normal one with shots that home in, and with one that lasts until it hits as with any other', () => {
  const lead = (skill: Skill, ship: ShipConfig) => {
    const { s, t, pilot } = chase(ship, 300, [0, 250], skill);
    return pilot.leadFor(s.cfg.primary, t);
  };
  assert.equal(lead('hard', byId('zealot_lantern')), lead('normal', byId('zealot_lantern')));
  assert.equal(lead('hard', withAbility('red_marlin', 'primary', { lifetime: 0 })), lead('hard', byId('red_marlin')));
});

test('the time to meet a target: head on, in pursuit, across, from a muzzle, and one that is never caught', () => {
  assert.equal(timeToMeet(100, 0, -50, 0, 50), 1);
  assert.equal(timeToMeet(100, 0, 50, 0, 100), 2);
  assert.equal(timeToMeet(40, 0, 0, 30, 50), 1);
  assert.equal(timeToMeet(100, 0, 50, 0, 100, 20), 1.6);
  assert.equal(timeToMeet(100, 0, -150, 0, 50), 0.5, 'faster than the shot, but on its way here');
  for (const speed of [50, 49]) assert.equal(timeToMeet(100, 0, 50, 0, speed), 100 / speed, 'as if it stood still');
  for (const near of [0, 10]) assert.equal(timeToMeet(near, 0, 10, 0, 50, 10), 0, 'at the muzzle already');
});
