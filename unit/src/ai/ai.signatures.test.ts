// What computer pilots do with the signatures of ships (src/ai/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../../../src/config/config.ts';
import { AIPilot } from '../../../src/ai/ai.ts';
import { wantGuard } from '../../../src/ai/summon.ts';
import { beamOnMe } from '../../../src/ai/threats.ts';
import { spawnProjectile } from '../../../src/sim/projectiles.ts';
import { ability, readJson } from '../../support/helpers.ts';
import { byId, duel, run, weightless, withAbility, seated } from '../sim/arena.ts';
import { World } from '../../../src/sim/sim.ts';
import { useAbility } from '../../../src/sim/abilities.ts';
import type { Ship } from '../../../src/sim/entities.ts';
import {
  signed,
  both,
  shot,
  guardian,
  torn,
  launched,
  besieged,
  boarded,
  folded,
  knives,
} from '../sim/signatures.set-up.ts';

const shipped = loadConfig(readJson);

test('the computer turns to the enemy for a Kamikaze before it starts its boost, whatever a decoy does', () => {
  const thought = (angle: number, decoy = false) => {
    const w = new World(weightless, [signed('iron_swarm'), byId('red_marlin')], { seed: 2 }),
      [s, t] = w.ships;
    w.time = 10;
    Object.assign(s, { x: 0, y: 400, vx: 0, vy: 0, angle, crew: 2 });
    Object.assign(t, { x: 200, y: 400, vx: 0, vy: 0 });
    if (decoy) {
      w.useAbility(t, 'secondary');
      w.arena.place(w.drones[0], 0, 550);
      assert.equal(w.lureOf(s), w.drones[0], 'its guns are for the decoy');
    }
    const { right, thrust, secondary } = new AIPilot(w, s).update();
    return { right, thrust, secondary };
  };
  assert.deepEqual(thought(0.5), { right: true, thrust: true, secondary: false });
  assert.deepEqual(thought(0), { right: false, thrust: true, secondary: true });
  assert.deepEqual(thought(0, true), { right: false, thrust: true, secondary: true });
});

test('the computer flies its last few of a crew into the enemy with Kamikaze, and not with more left or behind a shield', () => {
  const charges = (
    crew: number,
    them: Partial<Ship> = {},
    { friend = false, reserves = 0, aCfg = signed('iron_swarm') } = {},
  ) => {
    const w = new World(
        weightless,
        seated([aCfg, byId('dominion_wedge'), byId('talon_interceptor')], {
          sides: [0, 1, friend ? 0 : 1],
          reserves: [Array(reserves).fill(aCfg)],
        }),
        { seed: 2 },
      ),
      [s, t, o] = w.ships;
    Object.assign(s, { x: 0, y: 400, vx: 0, vy: 0, angle: 0, crew });
    Object.assign(t, { x: 380, y: 400, vx: 0, vy: 0, ...them });
    Object.assign(o, { x: 0, y: 1400, vx: 0, vy: 0 });
    if (!friend) o.alive = false;
    return !!new AIPilot(w, s).update().secondary;
  };
  assert.deepEqual([charges(2), charges(8), charges(2, {}, { aCfg: byId('iron_swarm') })], [true, false, false]);
  assert.deepEqual(
    [charges(2, { shield: 5 }), charges(2, { arriving: 1 })],
    [false, false],
    'not at one that nothing hurts',
  );
  assert.deepEqual(
    [charges(2, {}, { friend: true }), charges(2, { crew: 8 }, { friend: true })],
    [false, true],
    'with friends left, only if it takes them along',
  );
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

test('the computer keeps its charged beam, its lightning and its held beam for when Deep cloak is over', () => {
  for (const seconds of [0.3, 3])
    assert.equal(
      atCloaked('veiled_crescent', 'primary', ({ w, t }) => {
        t.cloak = 5;
        t.x = 600;
        run(w, seconds, [{ primary: true }]);
        t.x = 110;
        t.y = 400;
      })[1],
      true,
      `${seconds} s of charge`,
    );
  assert.deepEqual(atCloaked('psion_arbiter', 'primary'), [true, false]);
  assert.deepEqual(atCloaked('zealot_lantern', 'secondary'), [true, false]);
});

test('the computer still shoots down shots, and lays a light wall, beside a ship in Deep cloak', () => {
  const bolt = ({ w, s, t }: ReturnType<typeof duel>) => {
    shot(w, t, 'primary', { x: s.x + s.r + 15, y: 400, vx: -400, vy: 0 });
  };
  assert.deepEqual(atCloaked('nova_ascendant', 'primary', bolt), [true, true]);
  const wall = withAbility('grid_lightjet', 'secondary', { damagePerSecond: 1 });
  assert.deepEqual(
    atCloaked(
      'grid_lightjet',
      'secondary',
      ({ t }) => {
        t.x = -110;
      },
      wall,
    ),
    [true, true],
  );
});

test('the computer does not count on a friend in Deep cloak to stop a beam', () => {
  const covered = both('kharr_raptor', (cover) => {
    const w = new World(
      weightless,
      seated([byId('golden_improbability'), byId('iron_swarm'), cover], { sides: [0, 1, 1] }),
      { seed: 2 },
    );
    w.ships.forEach((s, i) => Object.assign(s, { x: [0, 200, 100][i], y: 400, vx: 0, vy: 0, angle: 0 }));
    w.ships[2].cloak = 5;
    return !beamOnMe(new AIPilot(w, w.ships[1]));
  });
  assert.deepEqual(covered, [true, false]);
});

test('Guardian shield: an easy pilot too comes back to Guardian after it renews it', () => {
  const { w, s, t } = guardian('dominion_wedge'),
    pilot = new AIPilot(w, s, 'easy');
  t.x = s.x + 200;
  t.crew = 999;
  s.sideShield = 0;
  let back = false;
  for (let i = 0; i < 1 / w.dt && !back; i++) {
    s.energy = 20;
    w.step([{ secondary: pilot.update().secondary }]);
    back = s.mode === 1 && s.sideShield! > 0;
  }
  assert.ok(back);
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

test('Tears: the computer leaves one as it flies at a near enemy, and not another in the same place', () => {
  const pivots = (closing: number, tear: boolean) => {
    const { w, s, t } = tear
      ? torn()
      : duel('starwing_brawler', 'talon_interceptor', { aCfg: signed('starwing_brawler'), rules: weightless });
    Object.assign(t, { x: s.x + 380, y: s.y, vx: 0, vy: 0 });
    s.vx = closing;
    s.cd.secondary = 0;
    s.energy = 18;
    return new AIPilot(w, s).update().secondary;
  };
  assert.deepEqual([pivots(100, false), pivots(0, false), pivots(100, true)], [true, false, false]);
});

test('Tears: the computer aims where a slowed target will be', () => {
  const { w, s, t } = torn();
  Object.assign(t, { x: s.x + 50, y: s.y, vx: 0, vy: 200 });
  Object.assign(s, { vx: 0, vy: 0 });
  const pilot = new AIPilot(w, s),
    lead = () => pilot.leadFor(s.cfg.primary, t) - pilot.aimError,
    slowed = lead();
  w.zones.length = 0;
  assert.ok(slowed > 0.01 && slowed < lead() * 0.4, `${slowed}, ${lead()}`);
});

test('Tears: the computer leaves none for an enemy far away, nor for the transports of a convoy', () => {
  const pivots = (distance: number, transport: boolean) => {
    const cfg = signed('starwing_brawler'),
      { missions } = shipped;
    const w = new World(weightless, seated([cfg, byId('talon_interceptor')], { sides: [0, 1] }), {
        seed: 1,
        ...(transport
          ? { convoy: { side: 1, count: 1, spec: { ...missions.convoys, first: 0, speed: 1, hp: 100 } } }
          : {}),
      }),
      [s, t] = w.ships;
    if (transport) run(w, 0.1);
    const at = transport ? w.transports[0] : t;
    if (transport) t.alive = false;
    Object.assign(at, { x: 0, y: 900 });
    Object.assign(s, { x: -distance, y: 900, vx: 100, vy: 0, angle: 0 });
    return new AIPilot(w, s).update().secondary;
  };
  assert.deepEqual([pivots(380, false), pivots(480, false), pivots(380, true)], [true, false, false]);
});

test('Fighter screen: the computer calls them back for a boarder on its way, not for one on its hull', () => {
  const wanted = (on: boolean) => {
    const { w, s, t } = launched();
    w.drones.push({
      ...w.drones[0],
      id: w.nextId++,
      type: 'boarder',
      owner: t,
      x: s.x + 60,
      y: s.y,
      attached: on ? s : null,
    });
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

test('Fighter screen: the computer calls them back with a missile near as it launches the last', () => {
  assert.equal(
    calls((at) => {
      missile(at);
      at.t.x = at.s.x + 600;
      at.t.y = at.s.y;
      at.w.drones.length = 2;
      at.s.energy = 36;
      at.s.cd.secondary = 0;
    }),
    true,
  );
});

test('Fighter screen: the computer calls them back for drones', () => {
  assert.equal(
    calls((at) => {
      at.w.drones.push({ ...at.w.drones[0], id: 999, owner: at.t, x: at.s.x + 300, y: at.s.y });
    }),
    true,
  );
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

test('the computer folds back once it has no energy left to shoot, and never by holding the key', () => {
  const back = (set: (at: ReturnType<typeof folded>) => void) => {
    const at = folded();
    at.s.energy = 30;
    set(at);
    return !!new AIPilot(at.w, at.s).update().secondary;
  };
  assert.deepEqual(
    [
      back(() => {}),
      back(({ s }) => {
        s.energy = 1;
      }),
      back(({ s }) => {
        s.energy = 1;
        s.prev = { secondary: true };
      }),
    ],
    [false, true, false],
  );
  assert.equal(
    back(({ w, s, t }) => {
      shot(w, t, 'primary', { x: s.x + 60, y: s.y, vx: s.vx - 400, vy: s.vy });
    }),
    false,
    'the drive is too slow for that',
  );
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

test('the computer has the Last word with a full battery and enough knives, at an enemy they can get to', () => {
  const throws = (cfg: ReturnType<typeof signed>, many = 6, apart = 700, energy = 32, them: Partial<Ship> = {}) => {
    const { w, s, t } = knives(cfg, many, apart);
    s.energy = energy;
    Object.assign(t, them);
    return !!new AIPilot(w, s).update().secondary;
  };
  assert.deepEqual(
    both('polite_disagreement', (cfg) => throws(cfg)),
    [false, true],
  );
  const cfg = signed('polite_disagreement');
  assert.deepEqual(
    [throws(cfg, 2), throws(cfg, 6, 1300), throws(cfg, 6, 700, 18), throws(cfg, 6, 700, 32, { shield: 9 })],
    [false, false, false, false],
  );
});

test('the computer keeps its circling knives, with the Last word, when a single shot comes at it', () => {
  const turns = (cfg: ReturnType<typeof signed>, many: number) => {
    const { w, s, t } = knives(cfg, many, 1300); // (too far for the knives)
    spawnProjectile(w, t, {
      x: s.x + 150,
      y: s.y,
      angle: t.angle,
      ab: ability(byId('starwing_brawler'), 'primary', 'projectile'),
    });
    return !!new AIPilot(w, s).update().secondary;
  };
  const word = signed('polite_disagreement');
  assert.deepEqual([turns(word, 4), turns(word, 0)], [false, true], 'with none out, there is none to lose');
});

test('the computer in a Rock eater goes for a rock near it when it is short of crew, and turns aside from none ahead', () => {
  const steers = (aCfg: ReturnType<typeof signed>, crew: number) => {
    const { w, s, t } = duel('hive_kraken', 'dominion_wedge', { aCfg, rules: weightless });
    Object.assign(s, { crew, x: 0, y: 900, angle: 0 });
    t.x = 1300;
    t.y = 900;
    w.spawnAsteroid({ x: 0, y: 1150, r: 30, vx: 0, vy: 0 });
    return !!new AIPilot(w, s).update().left;
  };
  assert.deepEqual(
    both('hive_kraken', (cfg) => steers(cfg, 12)),
    [false, true],
  );
  assert.equal(steers(signed('hive_kraken'), 28), false);
  const danger = (aCfg: ReturnType<typeof signed>) => {
    const { w, s, t } = duel('hive_kraken', 'dominion_wedge', { aCfg, rules: weightless });
    Object.assign(s, { x: 0, y: 900, angle: 0, vx: 200 });
    t.x = 1300;
    t.y = 900;
    w.spawnAsteroid({ x: 105, y: 900, r: 30, vx: 0, vy: 0 });
    const { left, right } = new AIPilot(w, s).update();
    return !!(left || right);
  };
  assert.deepEqual(both('hive_kraken', danger), [true, false]);
});

test('the computer fires Seeker pods without its nose on the enemy', () => {
  const fires = (aCfg: ReturnType<typeof signed>) => {
    const { w, s, t } = duel('hex_bloom', 'dominion_wedge', { aCfg, rules: weightless });
    Object.assign(t, { x: s.x, y: s.y + 400 });
    return !!new AIPilot(w, s).update().primary;
  };
  assert.deepEqual(both('hex_bloom', fires), [false, true]);
});

test('the computer fires no Seeker pods at a cloaked ship, or for a rock ahead of it', () => {
  const fires = (set: (at: ReturnType<typeof duel>) => void) => {
    const at = duel('hex_bloom', 'dominion_wedge', { aCfg: signed('hex_bloom'), rules: weightless });
    Object.assign(at.t, { x: at.s.x, y: at.s.y + 180 });
    set(at);
    return !!new AIPilot(at.w, at.s).update().primary;
  };
  assert.deepEqual(
    [
      fires(() => {}),
      fires(({ t }) => {
        t.cloak = 5;
      }),
    ],
    [true, false],
  );
  const rock = ({ w, s, t }: ReturnType<typeof duel>) => {
    t.y = s.y + 1500;
    t.cloak = 5;
    s.vx = 200;
    w.spawnAsteroid({ x: s.x + 105, y: s.y, r: 30, vx: 0, vy: 0 });
  };
  assert.equal(fires(rock), false);
  const mine = ({ w, s, t }: ReturnType<typeof duel>) => {
    t.y = s.y + 1500;
    t.cloak = 5;
    s.vx = 200;
    w.mines.push({
      id: w.nextId++,
      kind: 'mine',
      side: t.side,
      x: s.x + 450,
      y: s.y,
      vx: 0,
      vy: 0,
      r: 12,
      mass: 1,
      alive: true,
      hp: 1,
      orbit: s.angle,
      out: 0,
      fuse: 0,
      presence: 1,
      spec: shipped.campaign.mines,
    });
  };
  assert.equal(fires(mine), false);
});

test('the computer on Easy takes the way back too while it saves its energy, and does not turn to fold in as it does', () => {
  const at = folded(),
    pilot = new AIPilot(at.w, at.s, 'easy');
  Object.assign(at.s, { energy: 1, angle: 0 });
  pilot.holdingFire = true;
  pilot.spent = 99;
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
  assert.deepEqual(
    [turns(), turns({ x: 0, y: 0 })],
    [
      [true, false],
      [false, true],
    ],
    'the way the enemy faces for a fold, and at the enemy on the way back',
  );
});

test('the computer sets off a Flak charge whatever the enemy far away has up, also with a convoy to stop, and not for a claw', () => {
  const sets = (set: (at: ReturnType<typeof besieged>) => void) => {
    const at = besieged(signed('ragnarok_ark'));
    at.w.drones.length = 0;
    at.far.alive = false;
    at.near.x = at.s.x - 100;
    set(at);
    return !!new AIPilot(at.w, at.s).update().secondary;
  };
  assert.equal(
    sets(({ t }) => {
      t.shield = 9;
    }),
    true,
  );
  assert.equal(
    sets(({ near }) => {
      Object.assign(near, { tether: { range: 1 } });
    }),
    false,
  );
  assert.equal(
    sets(({ w, t, s }) => {
      w.transports.push({
        id: w.nextId++,
        kind: 'transport',
        side: t.side,
        x: s.x + 400,
        y: s.y,
        vx: 0,
        vy: 0,
        r: 40,
        mass: 90,
        angle: 0,
        hp: 20,
        maxHp: 20,
        alive: true,
        spec: { speed: 60 },
      } as unknown as (typeof w.transports)[number]);
    }),
    true,
  );
});

test('the computer in a Rock eater goes for no rock close to the planet, or a long way off in a fight', () => {
  const goes = (rock: { x: number; y: number }, foeAt: number) => {
    const { w, s, t } = duel('hive_kraken', 'dominion_wedge', { aCfg: signed('hive_kraken'), rules: weightless });
    Object.assign(s, { crew: 12, x: 0, y: 900, angle: 0 });
    t.x = foeAt;
    t.y = 900;
    w.spawnAsteroid({ ...rock, r: 30, vx: 0, vy: 0 });
    return new AIPilot(w, s).rockToEat() !== null;
  };
  const near = duel('hive_kraken', 'dominion_wedge').w.centralBody.r + 80;
  assert.deepEqual(
    [goes({ x: 0, y: 1300 }, 1300), goes({ x: 0, y: 1300 }, 350), goes({ x: 0, y: 1150 }, 350)],
    [true, false, true],
  );
  const { w, s, t } = duel('hive_kraken', 'dominion_wedge', { aCfg: signed('hive_kraken'), rules: weightless });
  Object.assign(s, { crew: 12, x: 0, y: near + 200 });
  t.x = 1300;
  w.spawnAsteroid({ x: 0, y: near, r: 30, vx: 0, vy: 0 });
  assert.equal(new AIPilot(w, s).rockToEat(), null);
});

test('the computer lets go of the key before each fold that leaves a way back', () => {
  const { w, s, t } = duel('fold_navigator', 'dominion_wedge', { aCfg: signed('fold_navigator'), rules: weightless }),
    ab = ability(s.cfg, 'secondary', 'teleport');
  const wants = (secondary: boolean) => {
    s.prev = { secondary };
    return !!new AIPilot(w, s).update().secondary;
  };
  t.x = s.x + 800; // worth a fold, once the match has been on for a while
  w.time = 5;
  assert.ok(ab.wayBack);
  assert.deepEqual([wants(false), wants(true)], [true, false]);
});
