// The computer pilot's skill levels (src/config/skill.ts, src/ai/ai.ts). That normal changes no fight: unit/src/gauntlet/gauntlet-fights.replays.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AIPilot } from '../../../src/ai/ai.ts';
import { Fight } from '../../../src/sim/fight.ts';
import { type Projectile, type Ship } from '../../../src/sim/world/world.ts';
import type { Asteroid } from '../../../src/sim/world/entities.ts';
import { separationAfter, timeOfClosestApproach, timeToMeet } from '../../../src/sim/space/motion.ts';
import { hashWorld } from '../../../src/sim/netstate.ts';
import { byId, config, put, still, stillAsteroid, weightless, withAbility, seated } from '../sim/arena.ts';
import { ability } from '../../support/helpers.ts';
import { radians } from '../../../src/maths/angles.ts';
import { fireProjectiles } from '../../../src/sim/projectile/volley.ts';
import type { GameConfig, ShipConfig, SkillLevel, Slot, Skill } from '../../../src/config/types.ts';
import { OURS, sideNumber } from '../../../src/sim/world/sides.ts';

/** `still` with one level changed. */
const rules = (easy: Partial<SkillLevel>): GameConfig => {
  const { skillLevels } = still.ai;
  return { ...still, ai: { ...still.ai, skillLevels: { ...skillLevels, easy: { ...skillLevels.easy, ...easy } } } };
};

/** A fight to the end (or `seconds`) between two computer players. */
function fight(game: GameConfig, ids: [string, string], skills: [Skill?, Skill?], seed: number, seconds = 120): Fight {
  const w = new Fight(game, ids.map(byId), { seed });
  const pilots = w.ships.map((s, i) => new AIPilot(w, s, skills[i]));
  for (let i = 0; i < seconds / w.dt && !w.over; i++) w.step(pilots.map((p) => p.update()));
  return w;
}

/** How the world stands 15 seconds into a fight by these rules and skills, as one number. */
const fought = (game: GameConfig, ...skills: [Skill?, Skill?]) =>
  hashWorld(fight(game, ['talon_interceptor', 'hive_kraken'], skills, 4, 15));

const CHANGES_NOTHING = { reactionTimeMultiplier: 1, aimErrorMultiplier: 1, energyShare: 1, leadsExactly: false };

test('normal is the config as written, whatever the levels say', () => {
  assert.equal(fought(rules({ energyShare: 0 }), 'normal', 'normal'), fought(still));
});

test('a level that changes nothing plays as normal', () => {
  assert.equal(fought(rules(CHANGES_NOTHING), 'easy', 'easy'), fought(still));
});

test('easy is not the config as written', () => {
  assert.notEqual(fought(still, 'easy', 'normal'), fought(still));
});

/** A pilot of this skill that has had its first thought. */
function afterOneThought(skill: Skill): AIPilot {
  const w = new Fight(still, [byId('red_marlin'), byId('red_marlin')], { seed: 1 });
  const p = new AIPilot(w, w.ships[0], skill);
  p.update();
  return p;
}

const LEVELS = ['easy', 'normal', 'hard'] as const;

test('a level scales how often the pilot thinks', () => {
  const [easy, normal, hard] = LEVELS.map(afterOneThought);
  assert.equal(easy.thinkTimer, normal.thinkTimer * 1.5);
  assert.equal(hard.thinkTimer, normal.thinkTimer * 0.25);
});

test('a level scales how far the aim of the pilot wanders', () => {
  const [easy, normal, hard] = LEVELS.map(afterOneThought);
  assert.ok(Math.abs(easy.aimError / normal.aimError - 1.5) < 1e-9, `${easy.aimError} ${normal.aimError}`);
  assert.equal(Math.abs(hard.aimError), 0);
});

/** The share of 40 fights (20 in each ship, with the same ship on both sides) that the pilot of this skill wins. */
function shareWon(skill: Skill, ...ids: [string, string]): number {
  let won = 0;
  for (const id of ids)
    for (let seed = 0; seed < 20; seed++) {
      const me = sideNumber(seed % 2),
        w = fight(config, [id, id], me === OURS ? [skill, 'normal'] : ['normal', skill], 100 + seed);
      if (w.over && w.winner === me) won++;
    }
  return won / 40;
}

// The bounds are far enough from the measured shares (about 0.2 and 0.95) that a change of balance doesn't trip them.
// The Kraken fights with drones and the Warden with homing missiles: worse aim and slower reactions hardly weaken them.
test('an easy pilot beats a normal one much less often, even in ships that need no aim', () => {
  const easy = shareWon('easy', 'hive_kraken', 'stasis_warden');
  assert.ok(easy < 0.35, `easy won ${easy}`);
});

test('a hard pilot beats a normal one more often', () => {
  const hard = shareWon('hard', 'variable_kestrel', 'iron_swarm');
  assert.ok(hard > 0.5, `hard won ${hard}`);
});

/**
 * An easy pilot that may spend this share of its energy fights for a minute an enemy that sits right in front of it and can't
 * be hurt, so it always wants to fire. The share of what came back to it that it used, and in how many bursts.
 */
function spending(energyShare: number) {
  const w = new Fight(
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
    put(s, 0, 1100, { angle: radians(0), crew: s.crewMax });
    put(t, 200, 1100, { angle: radians(0), crew: t.crewMax });
    const { primary } = pilot.update(),
      before = s.energy;
    if (primary && !firing) bursts++;
    firing = primary;
    w.step([{ primary }]);
    used += Math.max(0, before - s.energy);
  }
  return { share: used / (60 * s.cfg.energy.regenPerSecond), bursts };
}

test('a pilot that spares its energy spends about its share', () => {
  const half = spending(0.5),
    none = spending(0);
  assert.ok(half.share > 0.45 && half.share < 0.65, `${half.share}`);
  assert.ok(none.share < 0.1, `${none.share}`);
});

test('a pilot that spares its energy attacks in bursts', () => {
  const { bursts } = spending(0.5);
  assert.ok(bursts > 3, `${bursts} bursts`);
});

/** An easy pilot that has had its first look at a battery that is nearly empty. */
function withLowBattery() {
  const w = new Fight(still, seated([byId('talon_interceptor'), byId('dominion_wedge')]), { seed: 2 });
  const [s, t] = w.ships,
    pilot = new AIPilot(w, s, 'easy');
  s.energy = 2;
  pilot.update();
  return { w, s, t, pilot };
}

test('a low battery to begin with does not count as spent', () => {
  assert.equal(withLowBattery().pilot.spent, 0);
});

test('energy the enemy drains does not count as spent', () => {
  const { w, s, t, pilot } = withLowBattery();
  for (let i = 0; i < 10 / w.dt; i++) {
    put(s, 0, 1100, { crew: s.crewMax });
    put(t, 2000, 1100);
    pilot.update();
    w.step([]);
    if (i % 30 === 0) s.energy = Math.max(0, s.energy - 2);
  }
  assert.deepEqual([pilot.spent, pilot.holdingFire], [0, false]);
});

/** What a ship uses with these buttons down for this long, and what came back to it meanwhile. */
function used(id: string, input: object, seconds = 1) {
  const w = new Fight(still, [byId(id), byId('dominion_wedge')], { seed: 2 }),
    [s] = w.ships;
  put(s, 0, 1100, { angle: radians(0) });
  const full = s.energy;
  for (let i = 0; i < seconds / w.dt; i++) w.step([input]);
  const [energyUsed] = w.energyUsed;
  return { energyUsed, cameBack: s.energy - (full - energyUsed), mayComeBack: s.cfg.energy.regenPerSecond * seconds };
}
/** Each way of using energy, and more than how much it then counts. */
const USES: [string, string, object, number, number][] = [
  ['a plain shot', 'iron_swarm', { primary: true }, 0, 1],
  ['a shot charged by holding it', 'red_marlin', { primary: true }, byId('red_marlin').primary!.energyCost, 1],
  ['a held beam', 'stasis_warden', { secondary: true }, 4, 1],
  ['a beam that takes the whole battery', 'dawnstar_battleship', { primary: true, secondary: true }, 20, 4],
];
for (const [what, id, input, more, seconds] of USES) {
  test(`the energy of ${what} is counted as used`, () => {
    assert.ok(used(id, input, seconds).energyUsed > more);
  });

  test(`the energy of ${what} is counted in full, but for what comes back`, () => {
    const { cameBack, mayComeBack } = used(id, input, seconds);
    assert.ok(cameBack > -1e-9 && cameBack <= mayComeBack + 1e-6, `${cameBack} came back`);
  });
}

test('an easy pilot never owes more than half a battery', () => {
  const w = new Fight(still, [byId('iron_swarm'), byId('dominion_wedge')], { seed: 2 }),
    pilot = new AIPilot(w, w.ships[0], 'easy');
  w.energyUsed[0] = 1000;
  pilot.update();
  assert.equal(pilot.spent, w.ships[0].cfg.energy.max / 2);
});

test('an easy ship with no regen uses up its battery, as nothing would ever pay for a burst', () => {
  const cfg = byId('iron_swarm');
  const w = new Fight(still, [{ ...cfg, energy: { ...cfg.energy, regenPerSecond: 0 } }, byId('dominion_wedge')], {
    seed: 2,
  });
  const pilot = new AIPilot(w, w.ships[0], 'easy');
  w.energyUsed[0] = 1000;
  pilot.update();
  assert.equal(pilot.holdingFire, false);
});

/** What an easy pilot presses in a situation, when free to fire and then while it holds its fire. */
function holding(id: string, place: (w: Fight) => void) {
  const w = new Fight(still, [byId(id), byId('dominion_wedge')], { seed: 2 });
  put(w.ships[0], 0, 1100, { angle: radians(0) });
  put(w.ships[1], 250, 1100);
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

test('a pilot that holds its fire still teleports away from the central body', () => {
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
    put(w.ships[0], 0, 1100);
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

/** The claw is out, and has come round with a rock to whirl. */
function whirlARock(s: Ship, claw: Projectile, rock: Asteroid): void {
  Object.assign(claw, { whirl: { turned: 0, at: radians(0), radius: 90 }, returning: true, spun: true });
  rock.carried = { by: claw.id, side: s.side, x: 14, y: 0 };
}

test('a pilot that spares its energy still lets the rocks on its claw fly, as that is free', () => {
  const w = new Fight(still, [byId('scrap_crusher'), byId('dominion_wedge')], { seed: 2 }),
    [s, t] = w.ships;
  put(s, 0, 1100);
  Object.assign(t, { x: 400, y: 1100 });
  const pilot = new AIPilot(w, s, 'easy'),
    mayUseClaw = () => pilot.mayUse('secondary', {} as Parameters<AIPilot['mayUse']>[1]);
  assert.ok(w.useAbility(s, 'secondary'));
  const [claw] = w.projectiles,
    rock = stillAsteroid(w, 90, 1100, 14);
  pilot.holdingFire = true;
  assert.equal(mayUseClaw(), false, 'no throwing');
  whirlARock(s, claw, rock);
  assert.equal(mayUseClaw(), true);
});

/** Two ships in open space, the first about to be flown by a pilot of this level, the other `distance` to its right and flying at (vx, vy). */
function chase(ship: ShipConfig, distance: number, [vx, vy]: [number, number], skill: Skill) {
  const w = new Fight(weightless, [ship, byId('ravager_hulk')], { seed: 1 }),
    [s, t] = w.ships;
  put(s, 300, 300, { angle: radians(0) });
  w.arena.placeFrom(t, s, radians(0), distance);
  Object.assign(t, { vx, vy });
  const pilot = new AIPilot(w, s, skill);
  pilot.level = { ...pilot.level, aimErrorMultiplier: 0 };
  return { w, s, t, pilot };
}

interface Shot {
  ship: ShipConfig;
  slot?: Slot;
  distance: number;
  /** How fast the target flies. */
  target: [number, number];
  /** How fast we do. */
  ours?: [number, number];
}

/** How near the middle of the target the shot of this gun passes, as the world flies it, if it is fired where the pilot points. */
function passes(skill: Skill, { ship, slot = 'primary', distance, target, ours: [vx, vy] = [0, 0] }: Shot): number {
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
}

const single = (id: string, slot: Slot = 'primary', patch: object = {}) =>
  withAbility(id, slot, { count: 1, jitter: 0, ...patch });

const HARD_TO_HIT: [string, Shot][] = [
  ['flies away', { ship: single('red_marlin'), distance: 350, target: [200, 200] }],
  ['comes nearer', { ship: single('red_marlin'), distance: 350, target: [-200, 250] }],
  ['is shot at from a long hull', { ship: single('dominion_wedge'), distance: 300, target: [100, 280] }],
  [
    'is shot at faster than anything can fly',
    {
      ship: single('torch_corvette', 'secondary'),
      slot: 'secondary',
      distance: 1000,
      target: [0, 200],
      ours: [250, 200],
    },
  ],
  [
    'is shot at with a claw, which has no top speed',
    {
      ship: single('scrap_crusher', 'secondary'),
      slot: 'secondary',
      distance: 303,
      target: [-43, 281],
      ours: [425, -204],
    },
  ],
  [
    'is shot at with half our speed',
    {
      ship: single('red_marlin', 'primary', { inheritFraction: 0.5 }),
      distance: 350,
      target: [0, 0],
      ours: [0, 260],
    },
  ],
];

for (const [what, shot] of HARD_TO_HIT) {
  test(`a hard pilot's shot meets a target that ${what}, where a normal one's goes by`, () => {
    const hard = passes('hard', shot),
      normal = passes('normal', shot);
    assert.ok(hard < 8, `hard ${hard}`);
    assert.ok(normal > 12, `normal ${normal}`);
  });
}

/** Does a Scrap Crusher whose nose is where this gun of its would lead a target crossing 300 away throw its claw? */
function throwsClaw(skill: Skill, aimedFor: Slot, patch: object = {}) {
  const { s, t, pilot } = chase(withAbility('scrap_crusher', 'secondary', patch), 300, [0, 300], skill);
  s.angle = pilot.leadFor(s.cfg[aimedFor], t);
  return pilot.think().secondary;
}

// The claw flies at 900, the main gun's shots at 600.
test("a hard pilot fires its second gun by that gun's own lead", () => {
  assert.deepEqual([throwsClaw('hard', 'primary'), throwsClaw('hard', 'secondary')], [false, true]);
});

test('a normal pilot fires its second gun by the lead of its main gun', () => {
  assert.deepEqual([throwsClaw('normal', 'primary'), throwsClaw('normal', 'secondary')], [true, false]);
});

// Guns to the sides have no lead of their own to point the nose by.
test('a hard pilot fires a second gun that points sideways by the lead of its main gun', () => {
  const sideways = { sides: [0, 180] };
  assert.deepEqual([throwsClaw('hard', 'primary', sideways), throwsClaw('hard', 'secondary', sideways)], [true, false]);
});

/**
 * What a Chain Breaker does whose nose is on the lead of its disruptor, with the enemy crossing this far off. Its beam
 * reaches 400, the disruptor further.
 */
function aimedSecondGun(skill: Skill, distance: number, energy = 30) {
  const { s, t, pilot } = chase(byId('chain_breaker'), distance, [0, 200], skill);
  Object.assign(s, { energy, angle: pilot.leadFor(s.cfg.secondary, t) });
  const { left, right, secondary } = pilot.think();
  return { turns: !!(left || right), secondary };
}

test('a hard pilot turns its second gun to an enemy out of reach of its main gun', () => {
  assert.deepEqual(aimedSecondGun('hard', 600), { turns: false, secondary: true });
  assert.deepEqual(aimedSecondGun('normal', 600), { turns: true, secondary: false });
});

test('a hard pilot does not turn its second gun to an enemy without the energy to fire it', () => {
  assert.deepEqual(aimedSecondGun('hard', 600, 5), { turns: true, secondary: false });
});

test('a hard pilot turns its nose back for its beam once the enemy is in reach of it', () => {
  assert.equal(aimedSecondGun('hard', 300).turns, true);
});

test('a hard pilot does not hold its second gun on an enemy out of reach of both', () => {
  assert.equal(aimedSecondGun('hard', 1300).turns, true);
});

/** How a pilot of this skill leads a target that crosses 300 away with the main gun of this ship. */
function lead(skill: Skill, ship: ShipConfig) {
  const { s, t, pilot } = chase(ship, 300, [0, 250], skill);
  return pilot.leadFor(s.cfg.primary, t);
}

test('a hard pilot leads as a normal one with shots that home in', () => {
  assert.equal(lead('hard', byId('zealot_lantern')), lead('normal', byId('zealot_lantern')));
});

test('a hard pilot leads with a shot that lasts until it hits as with any other', () => {
  assert.equal(lead('hard', withAbility('red_marlin', 'primary', { lifetime: 0 })), lead('hard', byId('red_marlin')));
});

/** A target and a shot, as `timeToMeet` takes them, and when the two meet. */
const MEETINGS: [string, Parameters<typeof timeToMeet>, number][] = [
  ['head on', [100, 0, -50, 0, 50], 1],
  ['in pursuit', [100, 0, 50, 0, 100], 2],
  ['that crosses', [40, 0, 0, 30, 50], 1],
  ['from a muzzle', [100, 0, 50, 0, 100, 20], 1.6],
  ['faster than the shot, but on its way here', [100, 0, -150, 0, 50], 0.5],
  ['that flies off as fast as the shot, as if it stood still', [100, 0, 50, 0, 50], 2],
  ['that flies off faster than the shot, as if it stood still', [100, 0, 50, 0, 49], 100 / 49],
  ['in the middle of the muzzle: at once', [0, 0, 10, 0, 50, 10], 0],
  ['at the end of the muzzle: at once', [10, 0, 10, 0, 50, 10], 0],
];

for (const [what, meeting, seconds] of MEETINGS) {
  test(`the time to meet a target ${what}`, () => {
    assert.equal(timeToMeet(...meeting), seconds);
  });
}
