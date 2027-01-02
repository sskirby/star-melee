// What computer pilots do with the signatures of ships (src/ai/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../../../src/config/config.ts';
import { AIPilot } from '../../../src/ai/ai.ts';
import { wantGuard } from '../../../src/ai/summon.ts';
import { beamOnMe } from '../../../src/ai/threats.ts';
import { spawnProjectile } from '../../../src/sim/projectile/projectile.ts';
import { ability, readJson } from '../../support/helpers.ts';
import { byId, decoyAt, duel, put, run, stillAsteroid, weightless, withAbility, seated } from '../sim/arena.ts';
import { mineAt, transportAt } from './ai.set-up.ts';
import { Fight } from '../../../src/sim/fight.ts';
import { type WorldOptions } from '../../../src/sim/world/world.ts';
import { radians } from '../../../src/maths/angles.ts';
import { useAbility } from '../../../src/sim/abilities/use.ts';
import type { Point } from '../../../src/sim/space/motion.ts';
import type { Ship } from '../../../src/sim/world/entities.ts';
import {
  signed,
  both,
  shot,
  guardian,
  torn,
  launched,
  besieged,
  boarded,
  teleported,
  knives,
} from '../sim/abilities/signatures.set-up.ts';
import { OURS, THEIRS } from '../../../src/sim/world/sides.ts';

const shipped = loadConfig(readJson);

/** An Iron Swarm, its nose at `angle` and the last two of its crew aboard, with an enemy to its right. */
function beforeKamikaze(angle: number) {
  const w = new Fight(weightless, [signed('iron_swarm'), byId('red_marlin')], { seed: 2 }),
    [s, t] = w.ships;
  w.time = 10;
  put(s, 0, 400, { angle: radians(angle), crew: 2 });
  put(t, 200, 400);
  return { w, s, t };
}

test('the computer turns to the enemy for a Kamikaze before it starts its boost', () => {
  const { w, s } = beforeKamikaze(0.5);
  const { right, thrust, secondary } = new AIPilot(w, s).update();
  assert.deepEqual({ right, thrust, secondary }, { right: true, thrust: true, secondary: false });
});

test('the computer starts the boost of a Kamikaze with its nose on the enemy', () => {
  const { w, s } = beforeKamikaze(0);
  const { right, thrust, secondary } = new AIPilot(w, s).update();
  assert.deepEqual({ right, thrust, secondary }, { right: false, thrust: true, secondary: true });
});

test('a decoy does not keep the computer from its Kamikaze', () => {
  const { w, s, t } = beforeKamikaze(0);
  w.useAbility(t, 'secondary');
  w.arena.place(w.drones[0], 0, 550);
  assert.equal(w.aimTargetOf(s), w.drones[0], 'its guns are for the decoy');
  const { right, thrust, secondary } = new AIPilot(w, s).update();
  assert.deepEqual({ right, thrust, secondary }, { right: false, thrust: true, secondary: true });
});

/** The third ship of a fight: one that is out of it, or a friend of ours. */
const GONE = { side: THEIRS, alive: false },
  FRIEND = { side: OURS, alive: true };

/** Whether the computer in the Iron Swarm charges an enemy with this many of its crew left, and `reserves` more of ours to come. */
function kamikazes(
  crew: number,
  them: Partial<Ship> = {},
  { third = GONE, reserves = 0, aCfg = signed('iron_swarm') } = {},
) {
  const w = new Fight(
      weightless,
      seated([aCfg, byId('dominion_wedge'), byId('talon_interceptor')], {
        sides: [OURS, THEIRS, third.side],
        reserves: [Array(reserves).fill(aCfg)],
      }),
      { seed: 2 },
    ),
    [s, t, o] = w.ships;
  put(s, 0, 400, { angle: radians(0), crew });
  put(t, 380, 400, them);
  put(o, 0, 1400, { alive: third.alive });
  return !!new AIPilot(w, s).update().secondary;
}

test('the computer flies only the last few of a crew into the enemy with Kamikaze', () => {
  assert.deepEqual([kamikazes(2), kamikazes(8), kamikazes(2, {}, { aCfg: byId('iron_swarm') })], [true, false, false]);
});

test('the computer saves its Kamikaze from an enemy that nothing hurts', () => {
  assert.deepEqual([kamikazes(2, { shield: 5 }), kamikazes(2, { arriving: 1 })], [false, false]);
});

test('with friends left, the computer uses its Kamikaze only if it takes the enemy along', () => {
  assert.deepEqual([kamikazes(2, {}, { third: FRIEND }), kamikazes(2, { crew: 8 }, { third: FRIEND })], [false, true]);
});

test('with another ship of its own to come, the computer holds its Kamikaze', () => {
  assert.equal(kamikazes(2, {}, { reserves: 1 }), false);
});

/** Whether the computer in the Iron Swarm, with little crew left, charges an enemy in a fight about this. */
function kamikazesIn(task: WorldOptions): boolean {
  const w = new Fight(weightless, seated([signed('iron_swarm'), byId('dominion_wedge')]), { seed: 2, ...task }),
    [s, t] = w.ships;
  put(s, 0, 400, { angle: radians(0), crew: 2 });
  put(t, 380, 400);
  return !!new AIPilot(w, s).update().secondary;
}

test('the last ship of a side with a task to do is not thrown away in a Kamikaze', () => {
  assert.equal(kamikazesIn({ holdOut: { side: OURS, seconds: 30, toTheEnd: true } }), false);
});

test('the computer uses its Kamikaze where the task is that of the enemy', () => {
  assert.equal(kamikazesIn({ holdOut: { side: THEIRS, seconds: 30, toTheEnd: true } }), true);
});

/** The beam of a Golden Longshot faces a Kharr Raptor of this kind. */
const beamAtRaptor = (bCfg: ReturnType<typeof signed>) =>
  duel('golden_longshot', 'kharr_raptor', { bCfg, rules: weightless });

test('the computer cloaks from a beam with Deep cloak', () => {
  const cloaks = (bCfg: ReturnType<typeof signed>) => {
    const { w, t } = beamAtRaptor(bCfg);
    return !!new AIPilot(w, t).update().secondary;
  };
  assert.deepEqual(both('kharr_raptor', cloaks), [false, true]);
});

test('the computer wastes no beam on a ship in Deep cloak, which it goes through', () => {
  const fires = (bCfg: ReturnType<typeof signed>) => {
    const { w, s, t } = beamAtRaptor(bCfg);
    t.x = 110;
    t.cloak = 5;
    return !!new AIPilot(w, s).update().primary;
  };
  assert.deepEqual(both('kharr_raptor', fires), [true, false]);
});

/** What the computer in this ship presses, with its battery full, at a cloaked Raptor right ahead: as it is, and with Deep cloak. */
const atCloaked = (
  id: string,
  slot: 'primary' | 'secondary',
  set: (at: ReturnType<typeof duel>) => void = () => {},
  aCfg = byId(id),
) =>
  both('kharr_raptor', (bCfg) => {
    const at = duel(id, 'kharr_raptor', { aCfg, bCfg, rules: weightless });
    at.t.x = 110;
    set(at);
    at.t.cloak = 5;
    return !!new AIPilot(at.w, at.s).update()[slot];
  });

/** Charges the beam for this long at an enemy far off, which then turns up close, a little to the side. */
const charged =
  (seconds: number) =>
  ({ w, t }: ReturnType<typeof duel>) => {
    t.cloak = 5;
    t.x = 600;
    run(w, seconds, [{ primary: true }]);
    t.x = 110;
    t.y = 400;
  };

test('the computer keeps a beam that it has begun to charge for when Deep cloak is over', () => {
  const [, pressed] = atCloaked('veiled_crescent', 'primary', charged(0.3));
  assert.equal(pressed, true);
});

test('the computer keeps its charged beam for when Deep cloak is over', () => {
  const [, pressed] = atCloaked('veiled_crescent', 'primary', charged(3));
  assert.equal(pressed, true);
});

test('the computer keeps its lightning for when Deep cloak is over', () => {
  assert.deepEqual(atCloaked('storm_herald', 'primary'), [true, false]);
});

test('the computer keeps its held beam for when Deep cloak is over', () => {
  assert.deepEqual(atCloaked('zealot_lantern', 'secondary'), [true, false]);
});

test('the computer still shoots down shots beside a ship in Deep cloak', () => {
  const bolt = ({ w, s, t }: ReturnType<typeof duel>) => {
    shot(w, t, 'primary', { x: s.x + s.r + 15, y: 400, vx: -400, vy: 0 });
  };
  assert.deepEqual(atCloaked('nova_ascendant', 'primary', bolt), [true, true]);
});

test('the computer still lays a light wall beside a ship in Deep cloak', () => {
  const wall = withAbility('grid_racer', 'secondary', { damagePerSecond: 1 });
  const behindUs = ({ t }: ReturnType<typeof duel>) => {
    t.x = -110;
  };
  assert.deepEqual(atCloaked('grid_racer', 'secondary', behindUs, wall), [true, true]);
});

test('the computer does not count on a friend in Deep cloak to stop a beam', () => {
  const covered = both('kharr_raptor', (cover) => {
    const w = new Fight(
      weightless,
      seated([byId('golden_longshot'), byId('iron_swarm'), cover], { sides: [OURS, THEIRS, THEIRS] }),
      { seed: 2 },
    );
    const inLine = [0, 200, 100];
    w.ships.forEach((s, i) => put(s, inLine[i], 400, { angle: radians(0) }));
    w.ships[2].cloak = 5;
    return !beamOnMe(new AIPilot(w, w.ships[1]));
  });
  assert.deepEqual(covered, [true, false]);
});

/** Flies the Kestrel for a second with some energy at each step: is it ever back in Guardian mode with a side shield? */
function comesBackToGuardian(w: Fight, s: Ship, pilot: AIPilot) {
  for (let i = 0; i < 1 / w.dt; i++) {
    s.energy = 20;
    w.step([{ secondary: pilot.update().secondary }]);
    if (s.mode === 1 && s.sideShield! > 0) return true;
  }
  return false;
}

test('Guardian shield: an easy pilot too comes back to Guardian after it renews it', () => {
  const { w, s, t } = guardian('dominion_wedge'),
    pilot = new AIPilot(w, s, 'easy');
  t.x = s.x + 200;
  t.crew = 999;
  s.sideShield = 0;
  assert.ok(comesBackToGuardian(w, s, pilot));
});

test('the computer changes there and back for a new side shield, if it has the energy', () => {
  const flips = (sideShield: number, energy: number) => {
    const { w, s, t } = duel('variable_kestrel', 'dominion_wedge', {
      aCfg: signed('variable_kestrel'),
      rules: weightless,
    });
    t.x = 200;
    useAbility(w, s, 'secondary');
    s.cd.secondary = 0;
    s.sideShield = sideShield;
    s.energy = energy;
    return new AIPilot(w, s).update().secondary;
  };
  assert.deepEqual([flips(0, 20), flips(1, 20), flips(0, 8)], [true, false, false]);
});

/** A Brawler with its Tears that has left none yet. */
const noTearYet = () =>
  duel('starwing_brawler', 'talon_interceptor', { aCfg: signed('starwing_brawler'), rules: weightless });

/** Does the Brawler of this fight, with the enemy 380 ahead and closing on it at this speed, leave a tear? */
function leavesTear({ w, s, t }: ReturnType<typeof duel>, closing: number) {
  put(t, s.x + 380, s.y);
  s.vx = closing;
  s.cd.secondary = 0;
  s.energy = 18;
  return new AIPilot(w, s).update().secondary;
}

test('Tears: the computer leaves one only as it flies at a near enemy', () => {
  assert.deepEqual([leavesTear(noTearYet(), 100), leavesTear(noTearYet(), 0)], [true, false]);
});

test('Tears: the computer does not leave another in the same place', () => {
  assert.equal(leavesTear(torn(), 100), false);
});

test('Tears: the computer aims where a slowed target will be', () => {
  const { w, s, t } = torn();
  put(t, s.x + 50, s.y).vy = 200;
  put(s, s.x, s.y);
  const pilot = new AIPilot(w, s),
    lead = () => pilot.leadFor(s.cfg.primary, t) - pilot.aimError,
    slowed = lead();
  w.zones.length = 0;
  assert.ok(slowed > 0.01 && slowed < lead() * 0.4, `${slowed}, ${lead()}`);
});

/** Does the Brawler, coming at this from this far to its left, leave a tear? */
function tearsComingAt(w: Fight, s: Ship, target: Point, distance: number) {
  Object.assign(target, { x: 0, y: 900 });
  put(s, -distance, 900, { angle: radians(0) }).vx = 100;
  return new AIPilot(w, s).update().secondary;
}

/** A Brawler with its Tears and a Talon of the other side, with the world's other options. */
function brawlerAndTalon(options: Partial<WorldOptions> = {}) {
  const w = new Fight(
    weightless,
    seated([signed('starwing_brawler'), byId('talon_interceptor')], { sides: [OURS, THEIRS] }),
    {
      seed: 1,
      ...options,
    },
  );
  const [s, t] = w.ships;
  return { w, s, t };
}

test('Tears: the computer leaves none for an enemy far away', () => {
  const tears = (distance: number) => {
    const { w, s, t } = brawlerAndTalon();
    return tearsComingAt(w, s, t, distance);
  };
  assert.deepEqual([tears(380), tears(480)], [true, false]);
});

test('Tears: the computer leaves none for the transports of a convoy', () => {
  const { missions } = shipped;
  const { w, s, t } = brawlerAndTalon({
    convoy: { side: THEIRS, count: 1, spec: { ...missions.convoys, first: 0, speed: 1, hp: 100 } },
  });
  run(w, 0.1);
  t.alive = false;
  assert.equal(tearsComingAt(w, s, w.transports[0], 380), false);
});

/** A Bastion with all its fighters out, and a boarder of the enemy's close to it. */
function boarderNear() {
  const { w, s, t } = launched();
  const boarder = { ...w.drones[0], id: w.nextId++, type: 'boarder' as const, owner: t, x: s.x + 60, y: s.y };
  w.drones.push(boarder);
  return { w, s, boarder };
}

test('Fighter screen: the computer calls them back for a boarder on its way', () => {
  const { w, s } = boarderNear();
  assert.equal(wantGuard(new AIPilot(w, s)), true);
});

test('Fighter screen: the computer does not call them back for a boarder on its hull', () => {
  const { w, s, boarder } = boarderNear();
  boarder.attached = s;
  assert.equal(wantGuard(new AIPilot(w, s)), false);
});

/** A Bastion with all its fighters out, and whether its computer presses the button that calls them back or sends them out. */
function carrier() {
  const at = launched(),
    pressed = () => new AIPilot(at.w, at.s).update().secondary;
  return { ...at, pressed };
}

/** A missile of the enemy's, this far from the Bastion and coming at it. */
const missileComing = ({ w, s, t }: ReturnType<typeof launched>, distance: number) =>
  shot(w, t, 'secondary', { x: s.x + distance, y: s.y, vx: -300, vy: 0 });

test('Fighter screen: the computer calls them back for a missile', () => {
  const at = carrier();
  assert.equal(at.pressed(), false);
  missileComing(at, 400);
  assert.equal(at.pressed(), true);
});

test('Fighter screen: the computer sends them out again only once the missile is gone', () => {
  const at = carrier(),
    missile = missileComing(at, 400);
  at.s.recalled = true;
  assert.equal(at.pressed(), false);
  missile.x = at.s.x + 600;
  assert.equal(at.pressed(), false);
  missile.x = at.s.x + 800;
  assert.equal(at.pressed(), true);
});

test('Fighter screen: with nothing coming the computer leaves them out, though it has the energy for more and the enemy is near', () => {
  const { w, s, t } = launched(undefined, 'dominion_wedge');
  Object.assign(t, { x: s.x + 600, y: s.y });
  s.energy = s.cfg.energy.max;
  assert.equal(new AIPilot(w, s).update().secondary, false);
});

/** Whether the computer calls its fighters back within half a second. */
function calls(set: (at: ReturnType<typeof launched>) => void) {
  const at = launched(),
    { w, s } = at,
    pilot = new AIPilot(w, s);
  set(at);
  for (let i = 0; i < 0.5 / w.dt && !s.recalled; i++) {
    s.vx = s.vy = 0;
    w.step([{ secondary: pilot.update().secondary }]);
  }
  return !!s.recalled;
}
const missile = ({ w, s, t }: ReturnType<typeof launched>) =>
  shot(w, t, 'secondary', { x: s.x + 430, y: s.y, vx: 0, vy: 0, damage: 0 });

test('Fighter screen: the computer leaves them out with nothing to guard against', () => {
  assert.equal(
    calls(() => {}),
    false,
  );
});

/** All but the last two fighters are out, and it is launching those, with the enemy near. */
function launchingTheLast({ w, s, t }: ReturnType<typeof launched>) {
  t.x = s.x + 600;
  t.y = s.y;
  w.drones.length = 2;
  s.energy = 36;
  s.cd.secondary = 0;
}

test('Fighter screen: the computer calls them back with a missile near as it launches the last', () => {
  assert.equal(
    calls((at) => {
      missile(at);
      launchingTheLast(at);
    }),
    true,
  );
});

test('Fighter screen: the computer calls them back for drones', () => {
  assert.equal(
    calls((at) => {
      enemyDrone(at, 300);
    }),
    true,
  );
});

/** A drone of the enemy's like the Bastion's own, this far from it. */
const enemyDrone = ({ w, s, t }: ReturnType<typeof launched>, distance: number) =>
  w.drones.push({ ...w.drones[0], id: 999, owner: t, x: s.x + distance, y: s.y });

test('Fighter screen: the computer leaves them out for drones that are far away', () => {
  const at = launched();
  enemyDrone(at, 500);
  assert.equal(wantGuard(new AIPilot(at.w, at.s)), false);
});

test('Fighter screen: the computer leaves them out for a decoy', () => {
  const { w, s, t } = launched();
  decoyAt(w, t, { x: s.x + 300, y: s.y });
  assert.equal(wantGuard(new AIPilot(w, s)), false);
});

test('Fighter screen: the computer calls them back through a shield', () => {
  assert.equal(
    calls((at) => {
      missile(at);
      Object.assign(at.t, { x: at.s.x + 500, y: at.s.y, shield: 9 });
    }),
    true,
  );
});

test("Fighter screen: the computer doesn't call them back for knives that still circle, only for ones let go", () => {
  const { w, s, t } = launched(undefined, 'polite_disagreement'),
    wanted = () => wantGuard(new AIPilot(w, s));
  Object.assign(t, { x: s.x + 430, y: s.y });
  useAbility(w, t, 'primary');
  assert.deepEqual([w.projectiles.some((p) => p.orbit), wanted()], [true, false]);
  w.projectiles[0].launched = true;
  assert.equal(wanted(), true);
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
  assert.deepEqual(
    both('ragnarok_ark', (cfg) => sets(cfg, 100)),
    [false, true],
  );
  assert.equal(sets(signed('ragnarok_ark'), 400), false);
});

/** Whether the computer in a Fold Navigator that has teleported in, with energy to shoot, presses to teleport back. */
function teleportsBack(set: (at: ReturnType<typeof teleported>) => void = () => {}) {
  const at = teleported();
  at.s.energy = 30;
  set(at);
  return !!new AIPilot(at.w, at.s).update().secondary;
}

const outOfEnergy = ({ s }: ReturnType<typeof teleported>) => {
  s.energy = 1;
};

test('the computer teleports back once it has no energy left to shoot', () => {
  assert.deepEqual([teleportsBack(), teleportsBack(outOfEnergy)], [false, true]);
});

test('the computer never teleports back by holding the key', () => {
  const holdingIt = (at: ReturnType<typeof teleported>) => {
    outOfEnergy(at);
    at.s.prev = { secondary: true };
  };
  assert.equal(teleportsBack(holdingIt), false);
});

test('the computer does not teleport back from a shot: the drive is too slow for that', () => {
  const shotComing = ({ w, s, t }: ReturnType<typeof teleported>) => {
    shot(w, t, 'primary', { x: s.x + 60, y: s.y, vx: s.vx - 400, vy: s.vy });
  };
  assert.equal(teleportsBack(shotComing), false);
});

test('the computer stays where it teleported to while it can shoot, with the energy and the room for another teleport', () => {
  const { w, s, t } = teleported();
  run(w, 1.5);
  Object.assign(t, { x: s.x + 800, y: s.y });
  Object.assign(s, { angle: t.angle, energy: s.cfg.energy.max });
  s.cd.secondary = 0;
  w.time = 9;
  assert.equal(new AIPilot(w, s).update().secondary, false);
});

/** Whether the computer in a Polite Disagreement with knives round it, facing an enemy far off, has the Last word. */
function hasLastWord(cfg: ReturnType<typeof signed>, { many = 6, apart = 700, energy = 32, them = {} } = {}) {
  const { w, s, t } = knives(cfg, many, apart);
  s.energy = energy;
  Object.assign(t, them);
  return !!new AIPilot(w, s).update().secondary;
}

test('the computer has the Last word with a full battery and enough knives, at an enemy they can get to', () => {
  assert.deepEqual(
    both('polite_disagreement', (cfg) => hasLastWord(cfg)),
    [false, true],
  );
});

const KEPT_BACK: [string, Parameters<typeof hasLastWord>[1]][] = [
  ['with too few knives', { many: 2 }],
  ['at an enemy too far off', { apart: 1300 }],
  ['without a full enough battery', { energy: 18 }],
  ['at a shielded enemy', { them: { shield: 9 } }],
];

for (const [when, setup] of KEPT_BACK) {
  test(`the computer keeps its Last word back ${when}`, () => {
    assert.equal(hasLastWord(signed('polite_disagreement'), setup), false);
  });
}

/** A bolt that an enemy far away (too far for the knives) has fired at the ship with its knives, now close to it. */
function withBoltComing(cfg: ReturnType<typeof signed>, many: number) {
  const { w, s, t } = knives(cfg, many, 1300);
  spawnProjectile(w, t, {
    x: s.x + 150,
    y: s.y,
    angle: t.angle,
    ab: ability(byId('starwing_brawler'), 'primary', 'projectile'),
  });
  return { w, s };
}

test('the computer keeps its circling knives, with the Last word, when a single shot comes at it', () => {
  const turns = (many: number) => {
    const { w, s } = withBoltComing(signed('polite_disagreement'), many);
    return !!new AIPilot(w, s).update().secondary;
  };
  assert.deepEqual([turns(4), turns(0)], [false, true], 'with none out, there is none to lose');
});

/** A Hive Kraken of this kind with this much crew, at rest facing right, with an enemy far off to the right. */
function krakenWith(aCfg: ReturnType<typeof signed>, crew: number) {
  const { w, s, t } = duel('hive_kraken', 'dominion_wedge', { aCfg, rules: weightless });
  put(s, 0, 900, { crew, angle: radians(0) });
  put(t, 1300, 900);
  return { w, s, t };
}

test('the computer in a Rock eater goes for a rock near it when it is short of crew', () => {
  const steers = (aCfg: ReturnType<typeof signed>, crew: number) => {
    const { w, s } = krakenWith(aCfg, crew);
    stillAsteroid(w, 0, 1150, 30);
    return !!new AIPilot(w, s).update().left;
  };
  assert.deepEqual(
    both('hive_kraken', (cfg) => steers(cfg, 12)),
    [false, true],
  );
  assert.equal(steers(signed('hive_kraken'), 28), false);
});

test('the computer in a Rock eater does not turn aside from a rock ahead', () => {
  const dodges = (aCfg: ReturnType<typeof signed>) => {
    const { w, s } = krakenWith(aCfg, aCfg.crew);
    s.vx = 200;
    stillAsteroid(w, 105, 900, 30);
    const { left, right } = new AIPilot(w, s).update();
    return !!(left || right);
  };
  assert.deepEqual(both('hive_kraken', dodges), [true, false]);
});

test('the computer fires Seeker pods without its nose on the enemy', () => {
  const fires = (aCfg: ReturnType<typeof signed>) => {
    const { w, s, t } = duel('hex_bloom', 'dominion_wedge', { aCfg, rules: weightless });
    Object.assign(t, { x: s.x, y: s.y + 400 });
    return !!new AIPilot(w, s).update().primary;
  };
  assert.deepEqual(both('hex_bloom', fires), [false, true]);
});

/** Whether the computer in a Hex Bloom with Seeker pods fires them at an enemy just to its side. */
function firesPods(set: (at: ReturnType<typeof duel>) => void = () => {}) {
  const at = duel('hex_bloom', 'dominion_wedge', { aCfg: signed('hex_bloom'), rules: weightless });
  put(at.t, at.s.x, at.s.y + 180);
  set(at);
  return !!new AIPilot(at.w, at.s).update().primary;
}

/** The enemy is cloaked and far off, and we drift to the right: what is ahead of us is all there is to see. */
function flyingBlind({ s, t }: ReturnType<typeof duel>) {
  t.y = s.y + 1500;
  t.cloak = 5;
  s.vx = 200;
}

test('the computer fires no Seeker pods at a cloaked ship', () => {
  const cloaked = ({ t }: ReturnType<typeof duel>) => {
    t.cloak = 5;
  };
  assert.deepEqual([firesPods(), firesPods(cloaked)], [true, false]);
});

test('the computer fires no Seeker pods for a rock ahead of it', () => {
  const rockAhead = (at: ReturnType<typeof duel>) => {
    flyingBlind(at);
    stillAsteroid(at.w, at.s.x + 105, at.s.y, 30);
  };
  assert.equal(firesPods(rockAhead), false);
});

test('the computer fires no Seeker pods for a mine ahead of it', () => {
  const mineAhead = (at: ReturnType<typeof duel>) => {
    flyingBlind(at);
    mineAt(at.w, at.t.side, { x: at.s.x + 450, y: at.s.y });
  };
  assert.equal(firesPods(mineAhead), false);
});

test('the computer on Easy takes the way back too while it saves its energy', () => {
  const at = teleported(),
    pilot = new AIPilot(at.w, at.s, 'easy');
  Object.assign(at.s, { energy: 1, angle: 0 });
  pilot.holdingFire = true;
  pilot.spent = 99;
  assert.equal(pilot.update().secondary, true);
});

/** Which way the pilot turns while the drive spools up, for a teleport, or for the way back to `back`. The enemy faces left. */
function turnsWhileSpooling(back?: Point) {
  const { w, s, t } = teleported();
  put(s, 0, 900, { energy: 1, angle: radians(Math.PI / 2) });
  put(t, 300, 1100, { angle: radians(Math.PI) });
  w.zones.length = 0;
  s.spool = { ab: ability(s.cfg, 'secondary', 'teleport'), t: 0.3, ...(back ? { back } : {}) };
  const { left, right } = new AIPilot(w, s).update();
  return [left, right];
}

test('on its way back the computer turns at the enemy, not the way the enemy faces as it does to teleport in', () => {
  assert.deepEqual(
    [turnsWhileSpooling(), turnsWhileSpooling({ x: 0, y: 0 })],
    [
      [true, false],
      [false, true],
    ],
  );
});

/** An Ark with Flak, one enemy shot 100 behind it, and nothing else near. */
function shotNearArk() {
  const at = besieged(signed('ragnarok_ark'));
  at.w.drones.length = 0;
  at.far.alive = false;
  at.near.x = at.s.x - 100;
  return at;
}

const setsOffFlak = ({ w, s }: ReturnType<typeof besieged>) => !!new AIPilot(w, s).update().secondary;

test('the computer sets off a Flak charge whatever the enemy far away has up', () => {
  const at = shotNearArk();
  at.t.shield = 9;
  assert.equal(setsOffFlak(at), true);
});

test('the computer sets off no Flak charge for a claw', () => {
  const at = shotNearArk();
  Object.assign(at.near, { tether: { range: 1 } });
  assert.equal(setsOffFlak(at), false);
});

test('the computer sets off a Flak charge with a convoy to stop too', () => {
  const at = shotNearArk();
  transportAt(at.w, at.t.side, { x: at.s.x + 400, y: at.s.y });
  assert.equal(setsOffFlak(at), true);
});

/** Whether the Kraken, short of crew, goes for this rock, with the enemy this far to the right. */
function goesToEat(rock: Point, foeAt: number) {
  const { w, s, t } = krakenWith(signed('hive_kraken'), 12);
  t.x = foeAt;
  stillAsteroid(w, rock.x, rock.y, 30);
  return new AIPilot(w, s).rockToEat() !== null;
}

test('the computer in a Rock eater goes for a rock a long way off only when it is not in a fight', () => {
  assert.deepEqual(
    [goesToEat({ x: 0, y: 1300 }, 1300), goesToEat({ x: 0, y: 1300 }, 350), goesToEat({ x: 0, y: 1150 }, 350)],
    [true, false, true],
  );
});

test('the computer in a Rock eater goes for no rock close to the planet', () => {
  const { w, s, t } = duel('hive_kraken', 'dominion_wedge', { aCfg: signed('hive_kraken'), rules: weightless }),
    near = w.centralBody.r + 80;
  Object.assign(s, { crew: 12, x: 0, y: near + 200 });
  t.x = 1300;
  stillAsteroid(w, 0, near, 30);
  assert.equal(new AIPilot(w, s).rockToEat(), null);
});

test('the computer lets go of the key before each teleport that leaves a way back', () => {
  const { w, s, t } = duel('fold_navigator', 'dominion_wedge', { aCfg: signed('fold_navigator'), rules: weightless }),
    ab = ability(s.cfg, 'secondary', 'teleport');
  const wants = (secondary: boolean) => {
    s.prev = { secondary };
    return !!new AIPilot(w, s).update().secondary;
  };
  t.x = s.x + 800; // worth a teleport, once the match has been on for a while
  w.time = 5;
  assert.ok(ab.wayBack);
  assert.deepEqual([wants(false), wants(true)], [true, false]);
});
