// What the computer pilot decides: for each ability, a position where it must press
// the button and one where it must not, and how it steers. The worlds hold still: each
// test asks the pilot once what it would do. Whole fights: unit/src/ai/ai.fights.test.ts.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../../../src/sim/sim.ts';
import { AIPilot } from '../../../src/ai/ai.ts';
import { bombsUs, flightTime, willTrip } from '../../../src/ai/projectile.ts';
import { incoming, shieldStops } from '../../../src/ai/threats.ts';
import { ABILITY_TYPES } from '../../../src/config/abilities/index.ts';
import { ability } from '../../support/helpers.ts';
import { config, still, byId, duel, ships, withAbility, hold, weightless, seated } from '../sim/arena.ts';
import { angleOf, degrees, fromDegrees, radians, toDegrees, toRadians, turned } from '../../../src/maths/angles.ts';
import { makeRng } from '../../../src/maths/util.ts';
import { cos, sin } from '../../../src/maths/trig.ts';
import { burstFlak, spawnProjectile } from '../../../src/sim/projectiles.ts';
import type { AbilityType, DroneType, Input, ProjectileAbility, ShipConfig, Slot } from '../../../src/config/types.ts';
import type { Projectile, Ship } from '../../../src/sim/sim.ts';

/** A pilot that aims exactly, so a test's angles mean what they say. */
const exact = { ...still, ai: { ...still.ai, aimErrorDegrees: degrees(0) } };

interface Scene {
  w: World;
  s: Ship;
  t: Ship;
}
type Setup = (scene: Scene) => void;

/** The pilot's ship far above the central body, at rest and facing right, with an enemy at rest 500 to its right facing away. */
function scene(cfg: ShipConfig, foe = 'dominion_wedge'): Scene {
  const w = new World(exact, [cfg, byId(foe)], { seed: 2 });
  w.time = 10; // past the start, when a pilot may hold back
  const [s, t] = w.ships;
  Object.assign(s, { x: 0, y: 1100, vx: 0, vy: 0, angle: radians(0) });
  Object.assign(t, { x: 500, y: 1100, vx: 0, vy: 0, angle: radians(0) });
  return { w, s, t };
}

const think = ({ w, s }: Scene): Input => new AIPilot(w, s).think();

// ---------------------------------------------------------------- positions

/** The enemy is `distance` away, `degreesOff` to the left of where our nose points. */
const enemyAt =
  (distance: number, degreesOff = 0): Setup =>
  ({ w, s, t }) => {
    w.arena.placeFrom(t, s, fromDegrees(degreesOff), distance);
  };
const drifting =
  (vx: number): Setup =>
  ({ s }) => {
    s.vx = vx;
  };
/** Our own nose turned this way. */
const facing =
  (deg: number): Setup =>
  ({ s }) => {
    s.angle = fromDegrees(deg);
  };
const enemyFacing =
  (deg: number): Setup =>
  ({ t }) => {
    t.angle = fromDegrees(deg);
  };
const enemyTurning =
  (way: 'left' | 'right'): Setup =>
  ({ t }) => {
    t.prev = { [way]: true };
  };
/** The enemy is this far to the right of the central body's centre, its nose turned this way. */
const enemyBeside =
  (distance: number, facing: number): Setup =>
  ({ w, t }) => {
    w.arena.placeFrom(t, w.centralBody, fromDegrees(0), distance);
    t.angle = fromDegrees(facing);
  };
const enemyDrifting =
  (vx: number): Setup =>
  ({ t }) => {
    t.vx = vx;
  };
/** The enemy's shield (as from its own ability or a power-up) has this long to go. */
const enemyShield =
  (seconds: number): Setup =>
  ({ t }) => {
    t.shield = seconds;
  };
const limpetsOn =
  (n: number): Setup =>
  ({ t }) => {
    t.limpets = Array.from({ length: n }, (_, id) => ({
      id,
      does: ability(byId('mire_leech'), 'secondary', 'summon').limpet!,
      x: 0,
      y: 0,
      r: 8,
      player: 0,
      hull: '#ffffff',
    }));
  };
/** One of our own limpets, on its way. */
const limpetFlying: Setup = ({ w, s }) => {
  s.energy = 99;
  assert.ok(w.useAbility(s, 'secondary'));
  s.cd.secondary = 0;
};
const shield =
  (seconds: number): Setup =>
  ({ s }) => {
    s.shield = seconds;
  };
const enemyRising =
  (vy: number): Setup =>
  ({ t }) => {
    t.vy = vy;
  };
const energy =
  (amount: number): Setup =>
  ({ s }) => {
    s.energy = amount;
  };
const both =
  (...setups: Setup[]): Setup =>
  (scene) => {
    for (const setup of setups) setup(scene);
  };

/** An enemy shot (a Talon's plain bolt unless `extra` says otherwise) this far above us, coming at us at 400 a second. */
const shotAt =
  (gap: number, extra: Partial<Projectile> = {}): Setup =>
  ({ w, s, t }) => {
    const talon = new World(exact, [byId('talon_interceptor')], { seed: 1 });
    talon.useAbility(talon.ships[0], 'primary');
    w.projectiles.push({
      ...talon.projectiles[0],
      id: w.nextId++,
      owner: t,
      x: s.x,
      y: s.y + s.r + gap,
      vx: 0,
      vy: -400,
      ...extra,
    });
  };
/** A Nova Ascendant whose bomb is slow enough for gravity, and for how everybody drifts, to matter. */
const SLOW_NOVA = withAbility('nova_ascendant', 'secondary', { speed: 220 });
/** What makes a shot a bomb with a wide blast. */
const NOVA: Partial<Projectile> = { explode: { radius: 240, damage: 9, push: 0 } };
/** A bomb that a Ragnarok Ark beamed in, drifting level with us this far above our hull, with this long left on its fuse. (Its gun is out of energy.) */
const arkBomb =
  (gap: number, left: number, vy = 0): Setup =>
  ({ w, s, t }) => {
    const bomb = ability(byId('ragnarok_ark'), 'secondary', 'projectile');
    spawnProjectile(w, t, {
      x: s.x,
      y: s.y + s.r + gap,
      angle: radians(0),
      speed: 0,
      vx: s.vx,
      vy: s.vy + vy,
      ab: bomb,
      ability: bomb,
    }).age = bomb.lifetime - left;
    t.energy = 0;
  };
/** We are just above the central body, and such a bomb beside us, with most of its fuse left, is about to fly into it from this far above it. */
const bombLanding =
  (above: number): Setup =>
  (scene) => {
    const { w, s } = scene,
      bodyR = w.centralBody.r;
    Object.assign(s, { x: 0, y: bodyR + s.r + 40, vx: 0, vy: 0 });
    arkBomb(20, 2)(scene);
    const bomb = w.projectiles.at(-1)!;
    Object.assign(bomb, { x: 0, y: bodyR + bomb.r + above, vy: -100 });
  };
/** Falling at the central body from just above it, our nose `degreesOff` from straight away from it. */
const falling =
  (degreesOff: number): Setup =>
  ({ w, s }) => {
    Object.assign(s, { x: 0, y: w.centralBody.r + s.r + 30, vy: -100, angle: fromDegrees(90 + degreesOff) });
  };

// ---------------------------------------------------------------- one row per decision

interface Row {
  ship: string | ShipConfig;
  slot: Slot;
  type: AbilityType;
  decision: string;
  /** Where the pilot must press (or hold) the button... */
  press: Setup;
  /** ...and where it must not. */
  leave: Setup;
}

/** We are 200 from a Nova Ascendant that has two of our shots to fire at: one close to it on its other side, and one further off, this many degrees round from behind us. */
const betweenNovaAndShot =
  (degreesOff: number): Setup =>
  ({ w, s, t }) => {
    t.cfg = byId('nova_ascendant');
    w.arena.placeFrom(t, s, radians(0), 200);
    for (const [angle, distance] of [
      [0, 100],
      [180 + degreesOff, 290],
    ]) {
      shotAt(0)({ w, s, t: s });
      const shot = w.projectiles.at(-1)!;
      w.arena.placeFrom(shot, t, fromDegrees(angle), distance);
      Object.assign(shot, { vx: 0, vy: 0 });
    }
  };

const rows: Row[] = [
  // Shots
  {
    ship: 'starwing_brawler',
    slot: 'primary',
    type: 'projectile',
    decision: 'fires a gun at an enemy in its sights',
    press: enemyAt(300),
    leave: enemyAt(300, 40),
  },
  {
    ship: 'starwing_brawler',
    slot: 'primary',
    type: 'projectile',
    decision: 'fires a gun within its range',
    press: enemyAt(400),
    leave: enemyAt(700),
  },
  {
    ship: 'basilica_dreadnought',
    slot: 'primary',
    type: 'projectile',
    decision: 'fires a broadside when a gun deck, not the nose, faces the enemy',
    press: enemyAt(400, 90),
    leave: enemyAt(400),
  },
  {
    ship: 'hex_bloom',
    slot: 'primary',
    type: 'projectile',
    decision: 'fires a homing shot while the enemy is roughly ahead',
    press: enemyAt(500, 40),
    leave: enemyAt(500, 60),
  },
  {
    ship: 'bastion_carrier',
    slot: 'primary',
    type: 'projectile',
    decision: 'fires an all-round burst when the enemy is inside it, wherever the nose points',
    press: enemyAt(200, 180),
    leave: enemyAt(500),
  },
  {
    ship: 'bastion_carrier',
    slot: 'primary',
    type: 'projectile',
    decision: 'fires an all-round burst at a shot inside it',
    press: both(enemyAt(900), shotAt(100)),
    leave: both(enemyAt(900), shotAt(500)),
  },
  {
    ship: 'red_marlin',
    slot: 'primary',
    type: 'projectile',
    decision: 'starts charging a shot with the enemy in front',
    press: enemyAt(500, 40),
    leave: enemyAt(500, 80),
  },
  {
    ship: 'red_marlin',
    slot: 'primary',
    type: 'projectile',
    decision: 'keeps charging, and lets go once charged and lined up',
    press: both(enemyAt(400), charging(0.3)),
    leave: both(enemyAt(400), charging(0.9)),
  },
  {
    ship: 'red_marlin',
    slot: 'primary',
    type: 'projectile',
    decision: 'holds a charged shot until it is lined up',
    press: both(enemyAt(400, 30), charging(0.9)),
    leave: both(enemyAt(400), charging(0.9)),
  },
  {
    ship: 'ragnarok_ark',
    slot: 'secondary',
    type: 'projectile',
    decision: 'beams a bomb onto an enemy in range, wherever the nose points',
    press: enemyAt(600, 180),
    leave: enemyAt(850),
  },
  {
    ship: 'polite_disagreement',
    slot: 'primary',
    type: 'projectile',
    decision: 'sends out orbiting knives before the enemy is close',
    press: enemyAt(1000, 180),
    leave: enemyAt(1200),
  },
  {
    ship: 'nova_ascendant',
    slot: 'secondary',
    type: 'projectile',
    decision: 'does not throw a nova that would catch itself',
    press: enemyAt(420),
    leave: enemyAt(300),
  },
  {
    ship: 'nova_ascendant',
    slot: 'secondary',
    type: 'projectile',
    decision: 'does not throw a nova at an enemy rushing in, which it would meet close by',
    press: enemyAt(420),
    leave: both(enemyAt(420), comingAtUs(150)),
  },
  {
    ship: 'nova_ascendant',
    slot: 'secondary',
    type: 'projectile',
    decision: 'throws a nova that will pass near enough to trip on the enemy, not one that will pass wide',
    press: enemyAt(420, 18),
    leave: enemyAt(420, 35),
  },
  {
    ship: SLOW_NOVA,
    slot: 'secondary',
    type: 'projectile',
    decision: 'does not throw a nova that will pass the enemy while its trigger still waits for us to get clear',
    press: enemyAt(350, 24),
    leave: both(enemyAt(350, 24), drifting(210)),
  },
  {
    ship: withAbility('nova_ascendant', 'secondary', {
      explode: { radius: 240, damage: 9, push: 300, hurtsOwner: true },
    }),
    slot: 'secondary',
    type: 'projectile',
    decision: 'aims a nova with no trigger to touch',
    press: enemyAt(420, 3),
    leave: enemyAt(420, 18),
  },
  {
    ship: 'nova_ascendant',
    slot: 'secondary',
    type: 'projectile',
    decision: 'does not throw a nova with a rock in the way close by',
    press: both(enemyAt(420), rockAt(200, 90)),
    leave: both(enemyAt(420), rockAt(200)),
  },
  {
    ship: 'nova_ascendant',
    slot: 'secondary',
    type: 'projectile',
    decision: 'does not throw a nova into an enemy shot',
    press: both(enemyAt(420), shotAt(100)),
    leave: both(enemyAt(420), shotAhead(300)),
  },
  {
    ship: 'nova_ascendant',
    slot: 'secondary',
    type: 'projectile',
    decision: 'does not throw a nova at an enemy that faces it and would shoot it down',
    press: both(enemyAt(420), turnedFromUs(60)),
    leave: both(enemyAt(420), turnedFromUs(30)),
  },
  {
    ship: 'nova_ascendant',
    slot: 'secondary',
    type: 'projectile',
    decision: 'does not throw a nova at an enemy whose broadside, not its nose, points at it',
    press: both(enemyAt(420), foe('basilica_dreadnought')),
    leave: both(enemyAt(420), foe('basilica_dreadnought'), turnedFromUs(90)),
  },
  {
    ship: 'nova_ascendant',
    slot: 'secondary',
    type: 'projectile',
    decision: 'does not throw a nova at an enemy whose guns fire every way',
    press: enemyAt(420),
    leave: both(enemyAt(420), foe('bastion_carrier')),
  },
  {
    ship: 'nova_ascendant',
    slot: 'secondary',
    type: 'projectile',
    decision: 'does not throw a nova at an enemy with a beam that aims itself',
    press: enemyAt(420),
    leave: both(enemyAt(420), foe('nova_ascendant')),
  },
  {
    ship: 'nova_ascendant',
    slot: 'secondary',
    type: 'projectile',
    decision: 'does not throw a nova at an enemy that could turn it round',
    press: enemyAt(420),
    leave: both(enemyAt(420), foe('polite_disagreement')),
  },
  {
    ship: 'nova_ascendant',
    slot: 'secondary',
    type: 'projectile',
    decision: 'does not throw a nova with a missile on its way to it',
    press: both(enemyAt(420), shotAt(300)),
    leave: both(enemyAt(420), shotAt(300, { homing: { turnRate: degrees(90), acceleration: 0, maxSpeed: 400 } })),
  },
  {
    ship: 'nova_ascendant',
    slot: 'secondary',
    type: 'projectile',
    decision: 'does not throw a nova into a shot so fast that it is past it between two steps',
    press: enemyAt(420),
    leave: both(enemyAt(420), shotAhead(265, 900)),
  },
  {
    ship: 'nova_ascendant',
    slot: 'secondary',
    type: 'projectile',
    decision: 'throws a nova at a shot that will be gone before they meet',
    press: both(enemyAt(420), shotAhead(150, 0, 0.05)),
    leave: both(enemyAt(420), shotAhead(150, 0)),
  },
  {
    ship: 'nova_ascendant',
    slot: 'secondary',
    type: 'projectile',
    decision: 'does not throw a nova into a flak cloud',
    press: both(enemyAt(420), flakAt(200, 0.05)),
    leave: both(enemyAt(420), flakAt(200, 2)),
  },
  {
    ship: 'nova_ascendant',
    slot: 'secondary',
    type: 'projectile',
    decision: 'does not throw a nova into a light wall',
    press: both(enemyAt(420), wallAt(150, 0.05)),
    leave: both(enemyAt(420), wallAt(150, 2)),
  },
  {
    ship: 'nova_ascendant',
    slot: 'secondary',
    type: 'projectile',
    decision: 'does not throw a nova into a drone, but may throw one past its own shot',
    press: both(enemyAt(420), ourShotAt(150)),
    leave: both(enemyAt(420), droneAt(150, 'fighter')),
  },
  {
    ship: 'nova_ascendant',
    slot: 'secondary',
    type: 'projectile',
    decision: 'does not throw a nova with the central body in the way',
    press: both(enemyAt(420, 180), facingLeft),
    leave: both(besideBody, enemyAt(420, 180), facingLeft),
  },
  {
    ship: withAbility('nova_ascendant', 'secondary', { inheritVelocity: false }),
    slot: 'secondary',
    type: 'projectile',
    decision: 'counts how it moves itself: following its nova, it is nearer when that goes off',
    press: both(enemyAt(420), rockAt(400), movingAt(-60)),
    leave: both(enemyAt(420), rockAt(400), movingAt(100)),
  },
  {
    ship: withAbility('nova_ascendant', 'secondary', { fuse: true }),
    slot: 'secondary',
    type: 'projectile',
    decision: 'lets a nova on a timer fly on through a rock, not into a shot',
    press: both(enemyAt(420), rockAt(200)),
    leave: both(enemyAt(420), shotAhead(300)),
  },
  {
    ship: withAbility('nova_ascendant', 'secondary', { shootable: false }),
    slot: 'secondary',
    type: 'projectile',
    decision: 'holds a nova that cannot be shot down only for a shot that destroys others',
    press: both(enemyAt(420), shotAhead(300)),
    leave: both(enemyAt(420), shotAhead(300), shredding),
  },
  {
    ship: withAbility('nova_ascendant', 'secondary', { shootable: false }),
    slot: 'secondary',
    type: 'projectile',
    decision: 'holds a nova that cannot be shot down for a needle, which sets it off',
    press: both(enemyAt(420), shotAhead(300)),
    leave: both(enemyAt(420), shotAhead(300), shotDown),
  },
  {
    ship: withAbility('nova_ascendant', 'secondary', { shootable: false }),
    slot: 'secondary',
    type: 'projectile',
    decision: 'holds a nova that cannot be shot down for a beam, which destroys any shot',
    press: both(enemyAt(420), foe('ragnarok_ark'), turnedFromUs(90)),
    leave: both(enemyAt(420), foe('ragnarok_ark'), turnedFromUs(0)),
  },
  {
    ship: withAbility('nova_ascendant', 'secondary', { shootable: false, stoppedByShots: true }),
    slot: 'secondary',
    type: 'projectile',
    decision: 'holds a nova that only shots can destroy for a shot',
    press: enemyAt(420),
    leave: both(enemyAt(420), shotAhead(300)),
  },
  {
    ship: withAbility('nova_ascendant', 'secondary', { shootable: false }),
    slot: 'secondary',
    type: 'projectile',
    decision: 'throws a nova that cannot be shot down at an enemy that faces it, but not at one too close',
    press: both(enemyAt(420), turnedFromUs(0)),
    leave: both(enemyAt(300), turnedFromUs(0)),
  },
  {
    ship: 'shard_lattice',
    slot: 'primary',
    type: 'projectile',
    decision: 'holds its crystal in flight, and bursts it beside the enemy',
    press: both(enemyAt(600), crystalShortOfEnemyBy(300)),
    leave: both(enemyAt(600), crystalShortOfEnemyBy(80)),
  },
  {
    ship: 'psion_arbiter',
    slot: 'secondary',
    type: 'projectile',
    decision: 'holds its storm in flight, and opens it over the enemy',
    press: both(enemyAt(600), stormShortOfEnemyBy(200)),
    leave: both(enemyAt(600), stormShortOfEnemyBy(110)),
  },
  {
    ship: 'psion_arbiter',
    slot: 'secondary',
    type: 'projectile',
    decision: 'flies its storm at the decoy it fired at, though the enemy is behind it',
    press: both(enemyAt(-500), stormBefore(400, 300)),
    leave: both(enemyAt(-500), stormBefore(400, 60)),
  },
  {
    ship: 'psion_arbiter',
    slot: 'secondary',
    type: 'projectile',
    decision: 'lets its storm fly on when the enemy cloaks',
    press: both(enemyAt(600), stormShortOfEnemyBy(300), cloaked),
    leave: both(enemyAt(600), stormShortOfEnemyBy(110)),
  },
  {
    ship: 'psion_arbiter',
    slot: 'secondary',
    type: 'projectile',
    decision: 'opens a storm that has missed once it is past the enemy',
    press: both(enemyAt(400), stormBeside(-50)),
    leave: both(enemyAt(400), stormBeside(50)),
  },
  {
    ship: 'psion_arbiter',
    slot: 'secondary',
    type: 'projectile',
    decision: 'throws its storm ahead of an enemy flying across',
    press: both(enemyAt(500), enemyRising(200), facing(25)),
    leave: both(enemyAt(500), enemyRising(200), facing(-5)),
  },
  {
    ship: 'psion_arbiter',
    slot: 'secondary',
    type: 'projectile',
    decision: 'judges its storm by its own aim while its nose is on the enemy for its beam',
    press: both(enemyAt(340), enemyRising(100)),
    leave: both(enemyAt(340), enemyRising(300)),
  },
  {
    ship: {
      ...byId('psion_arbiter'),
      primary: withAbility('psion_arbiter', 'secondary', { sides: [90, -90] }).secondary,
    },
    slot: 'primary',
    type: 'projectile',
    decision: 'fires a storm from its gun decks',
    press: enemyAt(400, 90),
    leave: enemyAt(400),
  },
  {
    ship: withAbility('psion_arbiter', 'secondary', { homing: { turnRate: 200, acceleration: 100, maxSpeed: 400 } }),
    slot: 'secondary',
    type: 'projectile',
    decision: 'throws a homing storm while the enemy is roughly ahead',
    press: enemyAt(500, 40),
    leave: enemyAt(500, 60),
  },
  {
    ship: 'psion_arbiter',
    slot: 'secondary',
    type: 'projectile',
    decision: 'counts how far its storm reaches when it judges its aim',
    press: enemyAt(500, 10),
    leave: enemyAt(500, 25),
  },
  {
    ship: 'scrap_krusha',
    slot: 'secondary',
    type: 'projectile',
    decision: 'throws its claw, but not while it has the enemy hooked',
    press: enemyAt(300),
    leave: both(enemyAt(300), hooked),
  },
  {
    ship: 'scrap_krusha',
    slot: 'secondary',
    type: 'projectile',
    decision: 'lets a rock on its claw fly when it would hit the enemy',
    press: both(enemyAt(400), whirlingRock(287)),
    leave: both(enemyAt(400), whirlingRock(90)),
  },
  {
    ship: 'scrap_krusha',
    slot: 'secondary',
    type: 'projectile',
    decision: 'does not let a rock fly at a cloaked enemy',
    press: both(enemyAt(400), whirlingRock(287)),
    leave: both(enemyAt(400), whirlingRock(287), cloaked),
  },
  {
    ship: 'mine_layer',
    slot: 'secondary',
    type: 'projectile',
    decision: 'lays mines when the enemy is near, wherever the nose points',
    press: enemyAt(400, 180),
    leave: enemyAt(500),
  },
  {
    ship: 'talon_interceptor',
    slot: 'secondary',
    type: 'projectile',
    decision: 'keeps enough energy for its gun when using its second weapon',
    press: both(enemyAt(500), energy(10)),
    leave: both(enemyAt(500), energy(9)),
  },

  {
    ship: { ...byId('chrome_raider'), secondary: byId('nova_ascendant').secondary },
    slot: 'secondary',
    type: 'projectile',
    decision: 'uses a second weapon that takes its whole battery',
    press: both(enemyAt(420), energy(20)),
    leave: both(enemyAt(420), energy(19)),
  },

  // Beams
  {
    ship: 'ragnarok_ark',
    slot: 'primary',
    type: 'beam',
    decision: 'fires a beam at an enemy in its sights',
    press: enemyAt(300),
    leave: enemyAt(300, 30),
  },
  {
    ship: 'ragnarok_ark',
    slot: 'primary',
    type: 'beam',
    decision: 'fires a beam within its range',
    press: enemyAt(400),
    leave: enemyAt(600),
  },
  {
    ship: 'concord_explorer',
    slot: 'primary',
    type: 'channel',
    decision: 'holds a beam that tracks on an enemy anywhere in its arc',
    press: enemyAt(400, 13),
    leave: enemyAt(400, 25),
  },
  {
    ship: 'concord_explorer',
    slot: 'primary',
    type: 'channel',
    decision: 'holds a beam that tracks only within its range',
    press: enemyAt(400),
    leave: enemyAt(600),
  },
  {
    ship: 'concord_explorer',
    slot: 'primary',
    type: 'channel',
    decision: 'burns no shield with a beam that tracks',
    press: enemyAt(300),
    leave: both(enemyAt(300), enemyShield(1)),
  },
  {
    ship: 'concord_explorer',
    slot: 'primary',
    type: 'channel',
    decision: 'burns a cloaked enemy that it can see close by, straight ahead',
    press: both(enemyAt(150), cloaked),
    leave: both(enemyAt(150, 60), cloaked),
  },
  {
    ship: 'concord_explorer',
    slot: 'primary',
    type: 'channel',
    decision: 'spends no energy on a fighter that its beam would track',
    press: both(enemyAt(600), droneAt(250, 'decoy')),
    leave: both(enemyAt(600), droneAt(250, 'fighter')),
  },
  {
    ship: 'concord_explorer',
    slot: 'secondary',
    type: 'area',
    decision: 'keeps enough energy for a burn with its beam when it pushes',
    press: both(enemyAt(120), energy(17)),
    leave: both(enemyAt(120), energy(16)),
  },
  {
    ship: 'tomb_scythe',
    slot: 'secondary',
    type: 'shield',
    decision: 'shields against a beam that tracks anywhere in its arc, or clips its hull',
    press: beamBears(180 - 14, 'concord_explorer'),
    leave: beamBears(180 - 21, 'concord_explorer'),
  },
  {
    ship: 'umbral_weaver',
    slot: 'primary',
    type: 'beam',
    decision: 'sweeps a beam across an enemy inside its arc',
    press: enemyAt(250, 25),
    leave: enemyAt(250, 40),
  },
  {
    ship: 'nova_ascendant',
    slot: 'primary',
    type: 'beam',
    decision: 'fires a beam that aims itself when anything is in range',
    press: enemyAt(300, 180),
    leave: enemyAt(500),
  },
  {
    ship: 'nova_ascendant',
    slot: 'primary',
    type: 'beam',
    decision: 'does not spend its lasers on asteroids alone',
    press: both(enemyAt(300, 180), rockAt(200, 90)),
    leave: both(enemyAt(500), rockAt(200, 90)),
  },
  {
    ship: 'nova_ascendant',
    slot: 'primary',
    type: 'beam',
    decision: 'does not fire at a shielded enemy for the sake of an asteroid',
    press: both(enemyAt(250), rockAt(200, 90)),
    leave: both(enemyAt(250), rockAt(200, 90), enemyShield(5)),
  },
  {
    ship: 'nova_ascendant',
    slot: 'primary',
    type: 'beam',
    decision: 'keeps its lasers for every shot until one is about to hit',
    press: shotAt(80),
    leave: shotAt(200),
  },
  {
    ship: 'nova_ascendant',
    slot: 'primary',
    type: 'beam',
    decision: 'does not wait for a mine, which may never come nearer',
    press: shotAt(200, { triggerRadius: 30, vy: 0 }),
    leave: shotAt(200, { vy: 0 }),
  },
  {
    ship: 'nova_ascendant',
    slot: 'primary',
    type: 'beam',
    decision: 'shoots a bomb down before its blast would reach',
    press: shotAt(250, NOVA),
    leave: shotAt(250),
  },
  {
    ship: 'nova_ascendant',
    slot: 'primary',
    type: 'beam',
    decision: 'clears harmless shots away to get at a drone',
    press: both(shotAt(200), droneAt(100, 'fighter')),
    leave: both(shotAt(200), droneAt(500, 'fighter')),
  },
  {
    ship: 'nova_ascendant',
    slot: 'primary',
    type: 'beam',
    decision: 'does not fire at harmless shots for a bomb that its lasers do not reach yet',
    press: both(shotAt(200), shotAt(260, NOVA)),
    leave: both(shotAt(200), shotAt(330, NOVA)),
  },
  {
    ship: withAbility('nova_ascendant', 'primary', { everyShot: false }),
    slot: 'primary',
    type: 'beam',
    decision: 'fires a beam for one shot at any in range',
    press: shotAt(200),
    leave: shotAt(400),
  },
  {
    ship: 'dawnstar_battleship',
    slot: 'secondary',
    type: 'beam',
    decision: 'saves its superweapon for a nearly full battery',
    press: both(enemyAt(600), energy(35)),
    leave: both(enemyAt(600), energy(28)),
  },
  ...(
    [
      ['ragnarok_ark', 'primary', 'beam', 440],
      ['nova_ascendant', 'primary', 'beam', 320],
      ['fold_navigator', 'primary', 'beam', 400],
      ['concord_explorer', 'primary', 'channel', 440],
      ['zealot_lantern', 'secondary', 'channel', 420],
    ] as const
  ).map(
    ([ship, slot, type, distance]): Row => ({
      ship,
      slot,
      type,
      decision: 'does not fire its beam into the central body at an enemy behind it',
      press: pastTheBody(distance, 20),
      leave: pastTheBody(distance, -20),
    }),
  ),
  ...(
    [
      ['ragnarok_ark', 'primary', 'beam'],
      ['umbral_weaver', 'primary', 'beam'],
      ['mire_leech', 'primary', 'beam'],
      ['concord_explorer', 'primary', 'channel'],
      ['zealot_lantern', 'secondary', 'channel'],
    ] as const
  ).map(
    ([ship, slot, type]): Row => ({
      ship,
      slot,
      type,
      decision: 'fires its beam at an asteroid in the way, which clears it',
      press: both(enemyAt(200), rockAt(110)),
      leave: both(enemyAt(900), rockAt(110)),
    }),
  ),
  {
    ship: 'umbral_weaver',
    slot: 'primary',
    type: 'beam',
    decision: 'sweeps at an enemy whose hull sticks out past the central body, though its middle does not',
    press: pastTheBody(350, -25),
    leave: pastTheBody(350, -40),
  },
  {
    ship: 'umbral_weaver',
    slot: 'primary',
    type: 'beam',
    decision: 'sweeps past the central body, though its nose points at that',
    press: both(pastTheBody(350, -25), facing(-20)),
    leave: both(pastTheBody(350, -40), facing(20)),
  },
  {
    ship: 'ragnarok_ark',
    slot: 'primary',
    type: 'beam',
    decision: 'judges by where its nose points whether the central body stops its beam',
    press: both(pastTheBody(400, -5), facing(5)),
    leave: both(pastTheBody(400, 5), facing(-5)),
  },
  {
    ship: 'ragnarok_ark',
    slot: 'primary',
    type: 'beam',
    decision: 'fires a beam that only just grazes an enemy in front of the central body',
    press: both(atTheBody, enemyAt(200, 18)),
    leave: atTheBody,
  },
  {
    ship: 'concord_explorer',
    slot: 'primary',
    type: 'channel',
    decision: 'judges by where its tracking beam goes, not its nose, whether the central body stops it',
    press: both(pastTheBody(400, 5), facing(-10)),
    leave: both(pastTheBody(400, -5), facing(10)),
  },
  {
    ship: 'nova_ascendant',
    slot: 'primary',
    type: 'beam',
    decision: 'does not fire at a mine behind the central body',
    press: mineAcrossTheBody(20),
    leave: mineAcrossTheBody(-20),
  },

  // Held abilities
  {
    ship: 'grid_lightjet',
    slot: 'secondary',
    type: 'channel',
    decision: 'lays a light wall in front of a pursuer',
    press: enemyAt(400, 180),
    leave: enemyAt(400),
  },
  {
    ship: 'zealot_lantern',
    slot: 'secondary',
    type: 'channel',
    decision: 'burns an enemy in its sights',
    press: enemyAt(300),
    leave: enemyAt(300, 40),
  },
  {
    ship: { ...byId('concord_explorer'), secondary: byId('zealot_lantern').secondary },
    slot: 'primary',
    type: 'channel',
    decision: 'lets go of a held beam for one that burns more',
    press: enemyAt(480),
    leave: enemyAt(300),
  },
  {
    ship: 'stasis_warden',
    slot: 'secondary',
    type: 'channel',
    decision: 'webs an enemy in range',
    press: enemyAt(550),
    leave: enemyAt(650),
  },
  {
    ship: withAbility('stasis_warden', 'secondary', { range: 200 }),
    slot: 'secondary',
    type: 'channel',
    decision: 'webs an enemy in the range of a shorter web',
    press: enemyAt(180),
    leave: enemyAt(220),
  },
  {
    ship: 'stasis_warden',
    slot: 'secondary',
    type: 'channel',
    decision: 'webs only an enemy that faces away, whose aim the web would not steady',
    press: both(enemyAt(400), enemyFacing(125)),
    leave: both(enemyAt(400), enemyFacing(145)),
  },
  {
    ship: 'zealot_lantern',
    slot: 'secondary',
    type: 'channel',
    decision: 'does not start its beam on the last of its battery',
    press: both(enemyAt(300), energy(5)),
    leave: both(enemyAt(300), energy(4)),
  },
  {
    ship: 'zealot_lantern',
    slot: 'secondary',
    type: 'channel',
    decision: 'holds its beam until the battery is dry',
    press: both(enemyAt(300), burning, energy(1)),
    leave: both(enemyAt(300), energy(1)),
  },
  {
    ship: { ...byId('dominion_wedge'), ai: { preferredRange: 50 } },
    slot: 'secondary',
    type: 'channel',
    decision: 'does not try to pull in a cloaked ship it can see, which the beam cannot grip',
    press: enemyAt(200),
    leave: both(enemyAt(200), cloaked),
  },
  {
    ship: 'dominion_wedge',
    slot: 'secondary',
    type: 'channel',
    decision: 'reels in only an enemy that it does not get nearer to anyway',
    press: both(enemyAt(600, 90), enemyRising(50)),
    leave: both(enemyAt(600, 90), enemyRising(-50)),
  },
  {
    ship: 'dominion_wedge',
    slot: 'secondary',
    type: 'channel',
    decision: 'counts its own speed too when it judges whether it gets nearer',
    press: both(enemyAt(600), enemyDrifting(50), drifting(40)),
    leave: both(enemyAt(600), enemyDrifting(50), drifting(60)),
  },
  {
    ship: 'dominion_wedge',
    slot: 'secondary',
    type: 'channel',
    decision: 'goes on reeling in an enemy once the pull brings it nearer',
    press: both(enemyAt(600), enemyDrifting(-50), burning),
    leave: both(enemyAt(600), enemyDrifting(-50)),
  },
  {
    ship: 'dominion_wedge',
    slot: 'secondary',
    type: 'channel',
    decision: 'starts to reel in only with energy that its guns can spare',
    press: both(enemyAt(600), energy(31)),
    leave: both(enemyAt(600), energy(29)),
  },
  {
    ship: 'dominion_wedge',
    slot: 'secondary',
    type: 'channel',
    decision: 'lets go while its guns still have energy',
    press: both(enemyAt(600), energy(17), burning),
    leave: both(enemyAt(600), energy(15), burning),
  },
  {
    ship: withAbility('dominion_wedge', 'secondary', { drag: 1 }),
    slot: 'secondary',
    type: 'channel',
    decision: 'reels in with a tractor that slows too',
    press: enemyAt(600),
    leave: enemyAt(300),
  },
  {
    ship: withAbility('stasis_warden', 'secondary', { range: 900 }),
    slot: 'secondary',
    type: 'channel',
    decision: 'webs an enemy far off only with the energy for its missiles to spare',
    press: both(enemyAt(700), energy(30)),
    leave: both(enemyAt(700), energy(15)),
  },
  {
    ship: withAbility('stasis_warden', 'secondary', { range: 900 }),
    slot: 'secondary',
    type: 'channel',
    decision: 'holds that web until fewer are left',
    press: both(enemyAt(700), energy(15), burning),
    leave: both(enemyAt(700), energy(12), burning),
  },
  {
    ship: withAbility('stasis_warden', 'secondary', { range: 900 }),
    slot: 'secondary',
    type: 'channel',
    decision: 'webs one close by without',
    press: both(enemyAt(400), energy(15)),
    leave: both(enemyAt(700), energy(15)),
  },
  {
    ship: 'dominion_wedge',
    slot: 'secondary',
    type: 'channel',
    decision: 'reels in an enemy only from beyond the range it likes',
    press: enemyAt(600),
    leave: enemyAt(300),
  },

  // Getting out of the way
  {
    ship: 'tomb_scythe',
    slot: 'secondary',
    type: 'shield',
    decision: 'shields against a shot about to hit',
    press: shotAt(80),
    leave: shotAt(400),
  },
  {
    ship: 'tomb_scythe',
    slot: 'secondary',
    type: 'shield',
    decision: 'shields against a bomb drifting level with it just before its fuse runs out',
    press: arkBomb(20, 0.2),
    leave: arkBomb(20, 1),
  },
  {
    ship: 'tomb_scythe',
    slot: 'secondary',
    type: 'shield',
    decision: 'does not shield early against a bomb on a timer that it is closing on',
    press: arkBomb(20, 0.2, -100),
    leave: arkBomb(20, 2.4, -100),
  },
  {
    ship: 'tomb_scythe',
    slot: 'secondary',
    type: 'shield',
    decision: 'does not shield against a bomb whose blast will not reach it',
    press: arkBomb(80, 0.2),
    leave: arkBomb(110, 0.2),
  },
  {
    ship: 'tomb_scythe',
    slot: 'secondary',
    type: 'shield',
    decision: 'shields against a bomb about to go off on the central body, before its fuse runs out',
    press: bombLanding(20),
    leave: bombLanding(60),
  },
  {
    ship: 'tomb_scythe',
    slot: 'secondary',
    type: 'shield',
    decision: 'shields when an enemy beam bears on it',
    press: beamBears(180),
    leave: beamBears(0),
  },
  {
    ship: 'tomb_scythe',
    slot: 'secondary',
    type: 'shield',
    decision: 'does not shield against a beam the enemy has no energy for',
    press: beamBears(180),
    leave: both(beamBears(180), ({ t }) => {
      t.energy = 1;
    }),
  },
  {
    ship: 'tomb_scythe',
    slot: 'secondary',
    type: 'shield',
    decision: "does not shield against a beam that has just fired, though the enemy's other ability is ready",
    press: beamBears(180),
    leave: both(beamBears(180), ({ t }) => {
      t.cd.primary = 0.3;
    }),
  },
  {
    ship: 'tomb_scythe',
    slot: 'secondary',
    type: 'shield',
    decision: 'shields against a beam that is charging, with no energy left for another',
    press: both(beamBears(180), ({ t }) => {
      t.energy = 0;
      t.charging = { ab: ability(t.cfg, 'primary', 'beam'), slot: 'primary', t: 0.2 };
    }),
    leave: both(beamBears(180), ({ t }) => {
      t.energy = 0;
    }),
  },
  {
    ship: 'tomb_scythe',
    slot: 'secondary',
    type: 'shield',
    decision: 'does not shield against a beam of a ship that is shut down',
    press: beamBears(180),
    leave: both(beamBears(180), ({ t }) => {
      t.status.shutdown = 1;
    }),
  },
  {
    ship: 'tomb_scythe',
    slot: 'secondary',
    type: 'shield',
    decision: 'does not shield against a beam of a ship about to jump, which cannot fire it',
    press: beamBears(180),
    leave: both(beamBears(180), ({ t }) => {
      t.spool = { ab: ability(byId('fold_navigator'), 'secondary', 'teleport'), t: 0.5 };
    }),
  },
  {
    ship: 'tomb_scythe',
    slot: 'secondary',
    type: 'shield',
    decision: 'shields against a beam in the middle of its sweep, not against one while another charges',
    press: both(beamBears(180), ({ t }) => {
      t.energy = 0;
      t.sweep = { ab: ability(t.cfg, 'primary', 'beam'), t: 0, hit: new Set(), mult: 1 };
    }),
    leave: both(beamBears(180), ({ t }) => {
      t.charging = { ab: ability(byId('veiled_crescent'), 'primary', 'beam'), slot: 'secondary', t: 0.5 };
    }),
  },
  {
    ship: 'tomb_scythe',
    slot: 'secondary',
    type: 'shield',
    decision: "shields against a beam that aims itself, wherever the enemy's nose points, once it is in range",
    press: beamBears(0, 'nova_ascendant'),
    leave: both(beamBears(0, 'nova_ascendant'), ({ w, s, t }) => {
      w.arena.placeFrom(t, s, radians(0), 400);
    }),
  },
  {
    ship: 'tomb_scythe',
    slot: 'secondary',
    type: 'shield',
    decision: 'does not shield against a beam that aims itself while it has one of our shots to fire at',
    press: beamBears(0, 'nova_ascendant'),
    leave: both(beamBears(0, 'nova_ascendant'), ({ w, s }) => {
      shotAt(20)({ w, s, t: s });
    }),
  },
  {
    ship: 'tomb_scythe',
    slot: 'secondary',
    type: 'shield',
    decision: 'shields against a beam that sweeps anywhere in its arc, or clips its hull',
    press: beamBears(180 - 37, 'umbral_weaver'),
    leave: beamBears(180 - 40, 'umbral_weaver'),
  },
  {
    ship: 'tomb_scythe',
    slot: 'secondary',
    type: 'shield',
    decision: 'does not shield against a sweep that has hit it already',
    press: sweeping(false, 0),
    leave: sweeping(true, 0),
  },
  {
    ship: 'tomb_scythe',
    slot: 'secondary',
    type: 'shield',
    decision: 'shields after a sweep has hit it if the enemy has the energy for the next',
    press: sweeping(true, 7),
    leave: sweeping(true, 6),
  },
  {
    ship: 'tomb_scythe',
    slot: 'secondary',
    type: 'shield',
    decision: "shields against a beam it is only just in reach of, which starts at the enemy's nose",
    press: beamBears(180, 'ragnarok_ark', 545),
    leave: beamBears(180, 'ragnarok_ark', 565),
  },
  {
    ship: 'tomb_scythe',
    slot: 'secondary',
    type: 'shield',
    decision: 'shields against a beam that would clip its hull from right beside it',
    press: beamBears(180 - 35, 'ragnarok_ark', 60),
    leave: beamBears(180 - 45, 'ragnarok_ark', 60),
  },
  {
    ship: 'tomb_scythe',
    slot: 'secondary',
    type: 'shield',
    decision: 'shields against a beam that is wider for charging with a whole battery',
    press: waveCannon(4),
    leave: waveCannon(1),
  },
  {
    ship: 'tomb_scythe',
    slot: 'secondary',
    type: 'shield',
    decision: 'counts a beam with a tiny sweep like a straight one',
    press: tinySweep(171),
    leave: tinySweep(169),
  },
  {
    ship: 'tomb_scythe',
    slot: 'secondary',
    type: 'shield',
    decision: 'shields against a beam that aims itself at one of our shots, when we are in the way',
    press: aimedAtOurShot(0),
    leave: aimedAtOurShot(90),
  },
  {
    ship: 'tomb_scythe',
    slot: 'secondary',
    type: 'shield',
    decision: 'counts a beam that charges first as going straight ahead, though it would sweep or aim itself',
    press: chargesFirst(180),
    leave: chargesFirst(160),
  },
  {
    ship: 'tomb_scythe',
    slot: 'secondary',
    type: 'shield',
    decision: 'shields against a mine before it goes off',
    press: mineAt(150),
    leave: mineAt(300),
  },
  {
    ship: 'tomb_scythe',
    slot: 'secondary',
    type: 'shield',
    decision: 'shields against beams for every shot when it is in front of a shot that is not the nearest',
    press: betweenNovaAndShot(0),
    leave: betweenNovaAndShot(90),
  },
  {
    ship: 'umbral_weaver',
    slot: 'secondary',
    type: 'blink',
    decision: 'blinks away from a mine before it goes off',
    press: both(enemyAt(400), mineAt(130)),
    leave: both(enemyAt(400), mineAt(300)),
  },
  {
    ship: 'umbral_weaver',
    slot: 'secondary',
    type: 'blink',
    decision: 'blinks away from a shot about to hit',
    press: both(enemyAt(400), shotAt(50)),
    leave: enemyAt(400),
  },
  {
    ship: 'umbral_weaver',
    slot: 'secondary',
    type: 'blink',
    decision: 'blinks to close in on a distant enemy ahead',
    press: enemyAt(600),
    leave: enemyAt(600, 40),
  },
  {
    ship: 'umbral_weaver',
    slot: 'secondary',
    type: 'blink',
    decision: 'blinks out of a fall only when pointing away from it',
    press: falling(0),
    leave: falling(90),
  },
  {
    ship: 'teardrop_probe',
    slot: 'secondary',
    type: 'blink',
    decision: 'dives through an enemy dead ahead',
    press: enemyAt(250),
    leave: enemyAt(250, 60),
  },
  {
    ship: 'fold_navigator',
    slot: 'secondary',
    type: 'teleport',
    decision: 'folds in behind a distant enemy',
    press: enemyAt(800),
    leave: enemyAt(400),
  },
  {
    ship: 'fold_navigator',
    slot: 'secondary',
    type: 'teleport',
    decision: 'does not fold in as the fight starts',
    press: enemyAt(800),
    leave: both(enemyAt(800), startingOut),
  },
  {
    ship: 'fold_navigator',
    slot: 'secondary',
    type: 'teleport',
    decision: "folds in only if its own drift, which the jump keeps, won't carry it off",
    press: both(enemyAt(800), drifting(60)),
    leave: both(enemyAt(800), drifting(-200)),
  },
  {
    ship: 'fold_navigator',
    slot: 'secondary',
    type: 'teleport',
    decision: 'counts how the enemy moves in that drift',
    press: both(enemyAt(800), drifting(-200), enemyDrifting(-200)),
    leave: both(enemyAt(800), enemyDrifting(200)),
  },
  {
    ship: 'fold_navigator',
    slot: 'secondary',
    type: 'teleport',
    decision: 'folds in to drift past an enemy, but not into its back',
    press: both(enemyAt(800), enemyFacing(90), facing(90), drifting(290)),
    leave: both(enemyAt(800), drifting(290)),
  },
  {
    ship: 'fold_navigator',
    slot: 'secondary',
    type: 'teleport',
    decision: 'does not fold in to fly right through an enemy',
    press: both(enemyAt(800), drifting(60)),
    leave: both(enemyAt(800), drifting(350)),
  },
  {
    ship: 'fold_navigator',
    slot: 'secondary',
    type: 'teleport',
    decision: 'counts how the enemy turns while the drive spools up',
    press: both(enemyAt(800), enemyFacing(40), facing(40), enemyTurning('left'), drifting(290)),
    leave: both(enemyAt(800), enemyFacing(40), facing(40), enemyTurning('right'), drifting(290)),
  },
  {
    ship: 'fold_navigator',
    slot: 'secondary',
    type: 'teleport',
    decision: 'does not fold in on a course into the central body',
    press: both(enemyBeside(700, 90), facing(90), drifting(200)),
    leave: both(enemyBeside(700, 90), facing(90), drifting(-200)),
  },
  {
    ship: 'fold_navigator',
    slot: 'secondary',
    type: 'teleport',
    decision: 'does not fold to a spot too near the central body, which would end somewhere random',
    press: both(enemyBeside(300, 180), facing(180)),
    leave: enemyBeside(300, 0),
  },
  {
    ship: 'fold_navigator',
    slot: 'secondary',
    type: 'teleport',
    decision: "folds in only if it can turn the way the enemy faces before it lands, as the jump doesn't turn it",
    press: both(enemyAt(800), enemyFacing(80)),
    leave: both(enemyAt(800), enemyFacing(100)),
  },
  {
    ship: 'fold_navigator',
    slot: 'secondary',
    type: 'teleport',
    decision: 'counts how far the enemy gets while the drive spools up',
    press: both(enemyBeside(400, 0), drifting(100), enemyDrifting(200)),
    leave: both(enemyBeside(400, 0), drifting(100), enemyDrifting(-20)),
  },
  {
    ship: 'chrome_raider',
    slot: 'secondary',
    type: 'teleport',
    decision: 'jumps away from a close enemy when badly hurt',
    press: both(enemyAt(250), crewLeft(0.3)),
    leave: both(enemyAt(250), crewLeft(0.6)),
  },
  {
    ship: 'chrome_raider',
    slot: 'secondary',
    type: 'teleport',
    decision: 'jumps on just enough energy for it',
    press: both(enemyAt(250), crewLeft(0.3), energy(12)),
    leave: both(enemyAt(250), crewLeft(0.3), energy(11)),
  },
  {
    ship: 'chrome_raider',
    slot: 'secondary',
    type: 'teleport',
    decision: 'jumps out of a fall',
    press: falling(90),
    leave: enemyAt(400),
  },
  {
    ship: 'paradox_box',
    slot: 'secondary',
    type: 'rewind',
    decision: 'rewinds away from a shot about to hit',
    press: shotAt(50),
    leave: shotAt(400),
  },
  {
    ship: 'paradox_box',
    slot: 'secondary',
    type: 'rewind',
    decision: 'rewinds out of a fall',
    press: falling(90),
    leave: enemyAt(400),
  },
  {
    ship: 'starwing_brawler',
    slot: 'secondary',
    type: 'maneuver',
    decision: 'reverses out of a fall, but not back into one',
    press: falling(90),
    leave: both(falling(90), climbing),
  },
  {
    ship: 'starwing_brawler',
    slot: 'secondary',
    type: 'maneuver',
    decision: 'reverses when rushing into a close enemy',
    press: both(enemyAt(150), rushingIn),
    leave: enemyAt(150),
  },
  {
    ship: withAbility('starwing_brawler', 'secondary', { rotate: 180, velocity: 'keep' }),
    slot: 'secondary',
    type: 'maneuver',
    decision: 'flips to face a pursuer',
    press: enemyAt(300, 180),
    leave: enemyAt(300, 90),
  },

  // Launching things
  {
    ship: { ...byId('talon_interceptor'), secondary: byId('ravager_hulk').secondary },
    slot: 'secondary',
    type: 'summon',
    decision: 'launches no boarders that would take more than a quarter of its crew',
    press: both(enemyAt(500), crewOf(24)),
    leave: both(enemyAt(500), crewOf(23)),
  },
  {
    ship: 'mire_leech',
    slot: 'secondary',
    type: 'summon',
    decision: 'launches limpets while there is room for more on the enemy',
    press: both(enemyAt(500), limpetsOn(4)),
    leave: both(enemyAt(500), limpetsOn(5)),
  },
  {
    ship: 'mire_leech',
    slot: 'secondary',
    type: 'summon',
    decision: 'counts the limpets on their way as on the enemy',
    press: both(enemyAt(500), limpetsOn(3), limpetFlying),
    leave: both(enemyAt(500), limpetsOn(4), limpetFlying),
  },
  {
    ship: 'mire_leech',
    slot: 'secondary',
    type: 'summon',
    decision: 'launches no limpet at a decoy of a shielded enemy',
    press: both(enemyAt(500), droneAt(200, 'decoy')),
    leave: both(enemyAt(500), droneAt(200, 'decoy'), enemyShield(5)),
  },
  {
    ship: 'mire_leech',
    slot: 'secondary',
    type: 'summon',
    decision: 'launches no limpet that would get to a shield',
    press: both(enemyAt(500), enemyShield(1)),
    leave: both(enemyAt(500), enemyShield(3)),
  },
  {
    ship: 'red_marlin',
    slot: 'secondary',
    type: 'summon',
    decision: 'launches a decoy when the enemy is close',
    press: enemyAt(200),
    leave: enemyAt(500),
  },
  {
    ship: 'red_marlin',
    slot: 'secondary',
    type: 'summon',
    decision: 'launches a decoy when a homing shot hunts it',
    press: both(enemyAt(700), shotAt(300, { homing: { turnRate: degrees(90), acceleration: 0, maxSpeed: 400 } })),
    leave: both(enemyAt(700), shotAt(300)),
  },
  {
    ship: 'red_marlin',
    slot: 'secondary',
    type: 'summon',
    decision: 'launches a decoy when a mine drifts after it',
    press: both(enemyAt(700), mineAt(400)),
    leave: enemyAt(700),
  },
  ...(['fighter', 'swarmer', 'boarder', 'limpet'] as const).map(
    (type): Row => ({
      ship: 'red_marlin',
      slot: 'secondary',
      type: 'summon',
      decision: `launches a decoy against a ${type}, not a leech, which isn't worth one`,
      press: both(enemyAt(700), droneAt(300, type)),
      leave: both(enemyAt(700), droneAt(300, 'leech')),
    }),
  ),
  {
    ship: 'red_marlin',
    slot: 'secondary',
    type: 'summon',
    decision: "launches no decoy because of the enemy's",
    press: both(enemyAt(700), droneAt(400, 'fighter')),
    leave: both(enemyAt(700), droneAt(400, 'decoy')),
  },
  {
    ship: 'red_marlin',
    slot: 'secondary',
    type: 'summon',
    decision: 'launches no decoy against a boarder that is on it already',
    press: both(enemyAt(700), droneAt(300, 'boarder')),
    leave: both(enemyAt(700), droneAt(300, 'boarder'), ({ w, s }) => {
      Object.assign(w.drones[0], { attached: s, offX: 0, offY: 0 });
    }),
  },
  {
    ship: 'red_marlin',
    slot: 'secondary',
    type: 'summon',
    decision: 'launches no decoy against a fighter on its way home',
    press: both(enemyAt(700), droneAt(300, 'fighter')),
    leave: both(enemyAt(700), droneAt(300, 'fighter', true)),
  },
  ...['bastion_carrier', 'hive_kraken', 'ravager_hulk', 'shard_lattice'].map(
    (ship): Row => ({
      ship,
      slot: 'secondary',
      type: 'summon',
      decision: 'launches its drones at an enemy they can reach',
      press: enemyAt(800),
      leave: enemyAt(1100),
    }),
  ),

  // Boosts and changes
  {
    ship: 'iron_swarm',
    slot: 'secondary',
    type: 'buff',
    decision: 'boosts toward a distant enemy ahead',
    press: enemyAt(800),
    leave: enemyAt(500),
  },
  {
    ship: 'iron_swarm',
    slot: 'secondary',
    type: 'buff',
    decision: 'boosts out of a fall',
    press: falling(0),
    leave: enemyAt(500),
  },
  {
    ship: 'basilica_dreadnought',
    slot: 'secondary',
    type: 'buff',
    decision: 'rams an enemy that its charge gets to',
    press: enemyAt(400, 30),
    leave: both(enemyAt(400, 30), enemyRising(250)),
  },
  {
    ship: 'wraithsong_corsair',
    slot: 'secondary',
    type: 'buff',
    decision: 'raises its holo-field against a shot about to hit',
    press: shotAt(100),
    leave: shotAt(500),
  },
  {
    ship: 'tomb_scythe',
    slot: 'secondary',
    type: 'shield',
    decision: 'shields against lightning that would arc to it from an asteroid',
    press: lightningAt(180),
    leave: lightningAt(500),
  },
  {
    ship: 'tomb_scythe',
    slot: 'secondary',
    type: 'shield',
    decision: 'does not shield against lightning for every asteroid that would arc to it from one behind another',
    press: lightningForRocks(400),
    leave: lightningForRocks(300, 400),
  },
  {
    ship: 'tomb_scythe',
    slot: 'secondary',
    type: 'shield',
    decision: 'does not shield against lightning that is spent on another asteroid first',
    press: lightningAt(180),
    leave: lightningAt(180, 1),
  },
  {
    ship: 'tomb_scythe',
    slot: 'secondary',
    type: 'shield',
    decision: 'does not shield against a plain beam that hits an asteroid beside it',
    press: lightningAt(180),
    leave: both(lightningAt(180), ({ t }) => {
      t.cfg = byId('concord_explorer');
    }),
  },
  {
    ship: 'tomb_scythe',
    slot: 'secondary',
    type: 'shield',
    decision: 'does not shield against lightning from a beam that will aim itself elsewhere',
    press: lightningAt(180),
    leave: both(lightningAt(180), ({ w, s, t }) => {
      t.cfg = withAbility('psion_arbiter', 'primary', { autoAim: true });
      shotAt(100)({ w, s, t: s });
      w.arena.placeFrom(w.projectiles[0], t, radians(0), 100);
    }),
  },
  {
    ship: 'tomb_scythe',
    slot: 'secondary',
    type: 'shield',
    decision: 'does not shield against lightning from a beam that its own shot will stop',
    press: lightningAt(180),
    leave: both(lightningAt(180), ({ w, s, t }) => {
      t.cfg = withAbility('psion_arbiter', 'primary', { autoAim: true });
      shotAt(100)({ w, s, t: s });
      w.arena.placeFrom(w.projectiles[0], t, t.angle, 100);
    }),
  },
  {
    ship: 'tomb_scythe',
    slot: 'secondary',
    type: 'shield',
    decision: 'shields against lightning for every shot, one of which it will arc on to us from',
    press: lightningForShots(0, 150),
    leave: lightningForShots(0, 90),
  },
  {
    ship: 'tomb_scythe',
    slot: 'secondary',
    type: 'shield',
    decision: 'shields against lightning for a shot behind another, which other lightning takes',
    press: lightningForShots(150, 150),
    leave: lightningForShots(90, 90),
  },
  {
    ship: 'tomb_scythe',
    slot: 'secondary',
    type: 'shield',
    decision: 'does not shield against a beam that the central body stops',
    press: acrossTheBody(-10),
    leave: acrossTheBody(-40),
  },
  {
    ship: 'tomb_scythe',
    slot: 'secondary',
    type: 'shield',
    decision: 'shields against a beam that is charging behind the central body, which may come round it first',
    press: both(acrossTheBody(-40), ({ t }) => {
      t.charging = { ab: ability(t.cfg, 'primary', 'beam'), slot: 'primary', t: 0.2 };
    }),
    leave: acrossTheBody(-40),
  },
  {
    ship: 'wraithsong_corsair',
    slot: 'secondary',
    type: 'buff',
    decision: 'raises its holo-field when an enemy beam bears on it',
    press: beamBears(180),
    leave: beamBears(0),
  },
  {
    ship: 'wraithsong_corsair',
    slot: 'secondary',
    type: 'buff',
    decision: "raises its holo-field against a beam that aims itself, wherever the enemy's nose points",
    press: beamBears(0, 'nova_ascendant'),
    leave: beamBears(0),
  },
  {
    ship: 'veiled_crescent',
    slot: 'secondary',
    type: 'buff',
    decision: 'stops dead before it hits the central body',
    press: both(falling(90), energy(6)),
    leave: enemyAt(400),
  },
  {
    ship: 'variable_kestrel',
    slot: 'secondary',
    type: 'transform',
    decision: 'changes to Guardian up close',
    press: enemyAt(300),
    leave: enemyAt(900),
  },
  {
    ship: 'variable_kestrel',
    slot: 'secondary',
    type: 'transform',
    decision: 'changes shape on just enough energy for it',
    press: both(enemyAt(300), energy(3)),
    leave: both(enemyAt(300), energy(2)),
  },
  {
    ship: 'variable_kestrel',
    slot: 'secondary',
    type: 'transform',
    decision: 'changes back to Fighter to cover distance',
    press: both(enemyAt(900), asGuardian),
    leave: both(enemyAt(300), asGuardian),
  },
  {
    ship: 'kharr_raptor',
    slot: 'secondary',
    type: 'cloak',
    decision: 'cloaks while the enemy is still far off',
    press: enemyAt(500),
    leave: enemyAt(300),
  },
  {
    ship: 'golden_improbability',
    slot: 'secondary',
    type: 'improbability',
    decision: 'tries its luck with energy to spare',
    press: enemyAt(500),
    leave: both(enemyAt(500), energy(20)),
  },
  {
    ship: 'golden_improbability',
    slot: 'secondary',
    type: 'improbability',
    decision: 'tries its luck against a shot about to hit',
    press: both(energy(20), shotAt(80)),
    leave: both(energy(20), shotAt(400)),
  },

  // Fields around the ship
  {
    ship: 'hex_bloom',
    slot: 'secondary',
    type: 'area',
    decision: 'shuts down an enemy inside the field',
    press: enemyAt(300),
    leave: enemyAt(500),
  },
  {
    ship: 'hex_bloom',
    slot: 'secondary',
    type: 'area',
    decision: 'shuts an enemy down without keeping energy for a missile',
    press: both(enemyAt(250), energy(5)),
    leave: both(enemyAt(250), energy(4)),
  },
  {
    ship: 'hex_bloom',
    slot: 'secondary',
    type: 'area',
    decision: 'shuts an enemy down again only once the last time has ended',
    press: enemyAt(250),
    leave: both(enemyAt(250), ({ t }) => {
      t.status.shutdown = 0.1;
    }),
  },
  {
    ship: 'hex_bloom',
    slot: 'secondary',
    type: 'area',
    decision: 'shuts down the enemy itself, not its decoy',
    press: both(enemyAt(250), droneAt(200, 'decoy')),
    leave: both(enemyAt(600), droneAt(200, 'decoy')),
  },
  {
    ship: 'polite_disagreement',
    slot: 'secondary',
    type: 'area',
    decision: 'turns a single shot around as soon as it has the energy',
    press: both(energy(6), shotAt(80)),
    leave: both(energy(5), shotAt(80)),
  },
  {
    ship: 'polite_disagreement',
    slot: 'secondary',
    type: 'area',
    decision: 'does not try to turn a claw on a chain',
    press: shotAt(80),
    leave: shotAt(80, { tether: ability(byId('scrap_krusha'), 'secondary', 'projectile').tether }),
  },
  {
    ship: 'concord_explorer',
    slot: 'secondary',
    type: 'area',
    decision: 'pushes away a close enemy',
    press: enemyAt(120),
    leave: enemyAt(300),
  },
  {
    ship: withAbility('concord_explorer', 'secondary', { subvert: true }),
    slot: 'secondary',
    type: 'area',
    decision: 'pushes away a close enemy with a pulse that turns shots around too',
    press: enemyAt(120),
    leave: enemyAt(300),
  },
  {
    ship: 'polite_disagreement',
    slot: 'secondary',
    type: 'area',
    decision: 'does not try to push with one that only turns shots',
    press: shotAt(80),
    leave: enemyAt(120),
  },
  {
    ship: 'concord_explorer',
    slot: 'secondary',
    type: 'area',
    decision: 'pushes away two shots',
    press: both(shotAt(80), shotAt(120)),
    leave: shotAt(80),
  },

  // A drone on our hull, which nothing we fire can touch
  {
    ship: 'polite_disagreement',
    slot: 'secondary',
    type: 'area',
    decision: 'turns a leech on its way, not one on its hull',
    press: droneAt(80, 'leech'),
    leave: leechOnUs,
  },
  {
    ship: 'bastion_carrier',
    slot: 'primary',
    type: 'projectile',
    decision: 'bursts its flak for a leech on its way, not for one on its hull',
    press: both(enemyAt(200), enemyShield(5), droneAt(80, 'leech')),
    leave: both(enemyAt(200), enemyShield(5), leechOnUs),
  },
  {
    ship: 'nova_ascendant',
    slot: 'primary',
    type: 'beam',
    decision: 'does not clear harmless shots away for a leech on its hull',
    press: both(shotAt(200), droneAt(100, 'leech')),
    leave: both(shotAt(200), leechOnUs),
  },
  {
    ship: 'psion_arbiter',
    slot: 'primary',
    type: 'beam',
    decision: 'does not count on its lightning arcing from a shielded enemy to a leech on its hull',
    press: both(enemyAt(180), droneAt(60, 'leech'), enemyShield(3)),
    leave: both(enemyAt(180), leechOnUs, enemyShield(3)),
  },

  // Shields: nothing gets through but a pull, a leech, or what waits for the end
  {
    ship: 'starwing_brawler',
    slot: 'primary',
    type: 'projectile',
    decision: 'holds a shot that would only hit a shield, and fires one that gets there as it ends',
    press: both(enemyAt(400), enemyShield(0.3)),
    leave: both(enemyAt(400), enemyShield(0.8)),
  },
  {
    ship: 'starwing_brawler',
    slot: 'primary',
    type: 'projectile',
    decision: 'counts how fast it and the enemy move when it judges that',
    press: both(enemyAt(400), enemyShield(0.45)),
    leave: both(enemyAt(400), enemyShield(0.45), drifting(300)),
  },
  {
    ship: 'starwing_brawler',
    slot: 'primary',
    type: 'projectile',
    decision: 'holds its fire while nothing can hurt the enemy after a blink',
    press: enemyAt(200),
    leave: both(enemyAt(200), ({ t }) => {
      t.invuln = 0.3;
    }),
  },
  {
    ship: 'starwing_brawler',
    slot: 'primary',
    type: 'projectile',
    decision: 'fires at a decoy though the enemy behind it is shielded',
    press: both(enemyAt(500), droneAt(200, 'decoy'), enemyShield(5)),
    leave: both(enemyAt(400), enemyShield(5)),
  },
  {
    ship: 'red_marlin',
    slot: 'primary',
    type: 'projectile',
    decision: 'starts charging a shot in time for the end of a shield',
    press: both(enemyAt(400), enemyShield(1)),
    leave: both(enemyAt(400), enemyShield(2)),
  },
  {
    ship: 'red_marlin',
    slot: 'primary',
    type: 'projectile',
    decision: 'keeps holding a charged shot until the shield is about to end',
    press: both(enemyAt(400), charging(1), enemyShield(3)),
    leave: both(enemyAt(400), charging(1), enemyShield(0.2)),
  },
  {
    ship: 'ragnarok_ark',
    slot: 'secondary',
    type: 'projectile',
    decision: 'puts no bomb beside an enemy whose shield outlasts it',
    press: both(enemyAt(500), enemyShield(1)),
    leave: both(enemyAt(500), enemyShield(3)),
  },
  {
    ship: 'polite_disagreement',
    slot: 'primary',
    type: 'projectile',
    decision: 'keeps throwing knives that circle it until a shield ends, but not where they would strike at once',
    press: both(enemyAt(700), enemyShield(5)),
    leave: both(enemyAt(400), enemyShield(5)),
  },
  {
    ship: 'bastion_carrier',
    slot: 'primary',
    type: 'projectile',
    decision: 'bursts its flak for a shot coming in, not for a shielded enemy',
    press: both(enemyAt(200), enemyShield(5), shotAt(200)),
    leave: both(enemyAt(200), enemyShield(5)),
  },
  {
    ship: 'ragnarok_ark',
    slot: 'primary',
    type: 'beam',
    decision: 'holds its beam while the enemy is shielded',
    press: enemyAt(300),
    leave: both(enemyAt(300), enemyShield(0.2)),
  },
  {
    ship: 'veiled_crescent',
    slot: 'primary',
    type: 'beam',
    decision: 'starts charging its beam in time for the end of a shield',
    press: both(enemyAt(400), enemyShield(0.4)),
    leave: both(enemyAt(400), enemyShield(0.6)),
  },
  {
    ship: 'veiled_crescent',
    slot: 'primary',
    type: 'beam',
    decision: 'starts charging a beam it holds before it is lined up',
    press: enemyAt(500, 40),
    leave: enemyAt(500, 80),
  },
  {
    ship: 'veiled_crescent',
    slot: 'primary',
    type: 'beam',
    decision: 'keeps charging a beam until it is ready, and lets go once lined up',
    press: both(enemyAt(400), holdingBeam(0.1)),
    leave: both(enemyAt(400), holdingBeam(0)),
  },
  {
    ship: 'veiled_crescent',
    slot: 'primary',
    type: 'beam',
    decision: 'holds a charged beam until the enemy is in its sights',
    press: both(enemyAt(400, 30), holdingBeam(0)),
    leave: both(enemyAt(400), holdingBeam(0)),
  },
  {
    ship: 'veiled_crescent',
    slot: 'primary',
    type: 'beam',
    decision: 'holds a charged beam until the enemy is in range',
    press: both(enemyAt(700), holdingBeam(0)),
    leave: both(enemyAt(600), holdingBeam(0)),
  },
  {
    ship: 'veiled_crescent',
    slot: 'primary',
    type: 'beam',
    decision: 'holds a charged beam until a shield is down',
    press: both(enemyAt(400), holdingBeam(0), enemyShield(0.2)),
    leave: both(enemyAt(400), holdingBeam(0)),
  },
  {
    ship: 'veiled_crescent',
    slot: 'primary',
    type: 'beam',
    decision: 'holds on to a charged beam while the enemy hides',
    press: both(enemyAt(400), holdingBeam(0), cloaked),
    leave: both(enemyAt(400), holdingBeam(0)),
  },
  {
    ship: 'veiled_crescent',
    slot: 'primary',
    type: 'beam',
    decision: 'charges its beam for a rock in its way, and lets go at it',
    press: rockAhead,
    leave: both(rockAhead, holdingBeam(0)),
  },
  {
    ship: 'tomb_scythe',
    slot: 'secondary',
    type: 'shield',
    decision: 'shields against a beam that is held once it is all but charged, not one only pointed at it',
    press: both(beamBears(180, 'veiled_crescent'), enemyCharging(0.1)),
    leave: beamBears(180, 'veiled_crescent'),
  },
  {
    ship: withAbility('veiled_crescent', 'primary', { firesOnRelease: false }),
    slot: 'primary',
    type: 'beam',
    decision: 'does not go on pressing for a beam that charges by itself, into a shield',
    press: enemyAt(400),
    leave: both(enemyAt(400), enemyShield(5), ({ s }) => {
      s.charging = { ab: ability(s.cfg, 'primary', 'beam'), slot: 'primary', t: 0.1 };
    }),
  },
  {
    ship: 'tomb_scythe',
    slot: 'secondary',
    type: 'shield',
    decision: 'does not shield against a held beam from behind the central body',
    press: both(beamBears(180, 'veiled_crescent'), enemyCharging(0)),
    leave: both(({ w, s, t }) => {
      t.cfg = byId('veiled_crescent');
      w.arena.placeFrom(s, w.centralBody, fromDegrees(180), 200);
      w.arena.placeFrom(t, w.centralBody, fromDegrees(0), 200);
      t.angle = fromDegrees(180);
    }, enemyCharging(0)),
  },
  {
    ship: 'tomb_scythe',
    slot: 'secondary',
    type: 'shield',
    decision: 'waits for a beam that is held to charge',
    press: both(beamBears(180, 'veiled_crescent'), enemyCharging(0)),
    leave: both(beamBears(180, 'veiled_crescent'), enemyCharging(0.4)),
  },
  {
    ship: 'nova_ascendant',
    slot: 'primary',
    type: 'beam',
    decision: 'fires a beam that aims itself past a shielded enemy at its drone',
    press: both(enemyAt(200), enemyShield(5), droneAt(150, 'fighter')),
    leave: both(enemyAt(200), enemyShield(5)),
  },
  {
    ship: 'zealot_lantern',
    slot: 'secondary',
    type: 'channel',
    decision: 'does not burn a shield',
    press: enemyAt(300),
    leave: both(enemyAt(300), enemyShield(1)),
  },
  {
    ship: 'hive_kraken',
    slot: 'secondary',
    type: 'summon',
    decision: 'launches its drones when they would get there after a shield ends',
    press: both(enemyAt(800), enemyShield(1)),
    leave: both(enemyAt(800), enemyShield(5)),
  },
  {
    ship: 'basilica_dreadnought',
    slot: 'secondary',
    type: 'buff',
    decision: 'does not ram a shield',
    press: enemyAt(400),
    leave: both(enemyAt(400), enemyShield(5)),
  },
  {
    ship: 'teardrop_probe',
    slot: 'secondary',
    type: 'blink',
    decision: 'does not dive through a shield',
    press: enemyAt(250),
    leave: both(enemyAt(250), enemyShield(1)),
  },
  {
    ship: 'hex_bloom',
    slot: 'secondary',
    type: 'area',
    decision: 'does not try to shut down a shielded enemy',
    press: enemyAt(250),
    leave: both(enemyAt(250), enemyShield(1)),
  },
  {
    ship: 'fold_navigator',
    slot: 'secondary',
    type: 'teleport',
    decision: 'does not fold in behind a shielded enemy',
    press: both(enemyAt(800), enemyShield(0.5)),
    leave: both(enemyAt(800), enemyShield(3)),
  },
  {
    ship: 'paradox_box',
    slot: 'secondary',
    type: 'rewind',
    decision: 'does not rewind away from a shot that its shield will stop',
    press: both(shotAt(50), shield(0.05)),
    leave: both(shotAt(50), shield(1)),
  },
  {
    ship: 'paradox_box',
    slot: 'secondary',
    type: 'rewind',
    decision: 'rewinds away from a claw, which holds a shielded ship too',
    press: both(shotAt(50, { tether: { duration: 4, reelSpeed: 220, minLength: 60 } }), shield(1)),
    leave: both(shotAt(50), shield(1)),
  },
  {
    ship: 'golden_improbability',
    slot: 'secondary',
    type: 'improbability',
    decision: 'does not try its luck against a shot that its shield will stop',
    press: both(energy(20), shotAt(80)),
    leave: both(energy(20), shotAt(80), shield(1)),
  },
  {
    ship: 'wraithsong_corsair',
    slot: 'secondary',
    type: 'buff',
    decision: 'raises no holo-field behind a shield',
    press: both(beamBears(180), shield(0.1)),
    leave: both(beamBears(180), shield(1)),
  },
  {
    ship: 'concord_explorer',
    slot: 'secondary',
    type: 'area',
    decision: 'clears away shots only when they can hurt it',
    press: both(shotAt(80), shotAt(120)),
    leave: both(shotAt(80), shotAt(120), shield(1)),
  },
  {
    ship: 'polite_disagreement',
    slot: 'secondary',
    type: 'area',
    decision: 'turns shots around behind a shield too',
    press: both(shield(1), shotAt(80)),
    leave: both(shield(1), shotAt(400)),
  },
  {
    ship: 'starwing_brawler',
    slot: 'primary',
    type: 'projectile',
    decision: 'fires at an enemy that flees its shot until the shield is gone',
    press: both(enemyAt(400), enemyDrifting(200), enemyShield(0.6)),
    leave: both(enemyAt(400), enemyDrifting(-300), enemyShield(0.6)),
  },
  {
    ship: 'zealot_lantern',
    slot: 'primary',
    type: 'projectile',
    decision: 'counts how long a homing shot takes to speed up',
    press: both(enemyAt(700), enemyShield(1.7)),
    leave: both(enemyAt(700), enemyShield(2.2)),
  },
  {
    ship: 'zealot_lantern',
    slot: 'primary',
    type: 'projectile',
    decision: 'counts its own speed only up to the top speed of a homing shot',
    press: both(enemyAt(700), drifting(240), enemyShield(1.55)),
    leave: both(enemyAt(700), drifting(240), enemyShield(1.75)),
  },
  {
    ship: 'mine_layer',
    slot: 'secondary',
    type: 'projectile',
    decision: 'lays no mine that would chase the enemy down before its shield ends',
    press: both(enemyAt(400), enemyShield(1)),
    leave: both(enemyAt(400), enemyShield(6)),
  },
  {
    ship: withAbility('mine_layer', 'secondary', { drift: undefined }),
    slot: 'secondary',
    type: 'projectile',
    decision: 'lays a mine that waits, whatever the shield',
    press: both(enemyAt(400), enemyShield(6)),
    leave: enemyAt(500),
  },
  {
    ship: 'polite_disagreement',
    slot: 'primary',
    type: 'projectile',
    decision: 'throws a knife that strikes as a shield ends',
    press: both(enemyAt(400), enemyShield(0.2)),
    leave: both(enemyAt(400), enemyShield(1)),
  },
  {
    ship: withAbility('polite_disagreement', 'primary', { lifetime: 0 }),
    slot: 'primary',
    type: 'projectile',
    decision: 'throws knives that circle it for ever until any shield ends, but not ones that would be gone first',
    press: both(enemyAt(900), enemyShield(20)),
    leave: both(
      ({ s }) => {
        s.cfg = byId('polite_disagreement');
      },
      enemyAt(900),
      enemyShield(20),
    ),
  },
  {
    ship: 'polite_disagreement',
    slot: 'primary',
    type: 'projectile',
    decision: 'throws a knife at a decoy though the enemy is shielded',
    press: both(enemyAt(400), droneAt(100, 'decoy'), enemyShield(5)),
    leave: both(enemyAt(400), enemyShield(5)),
  },
  {
    ship: 'torch_corvette',
    slot: 'primary',
    type: 'projectile',
    decision: 'fires its spiral at a shot coming in, not at a shielded enemy',
    press: both(enemyAt(200), enemyShield(5), shotAt(200)),
    leave: both(enemyAt(200), enemyShield(5)),
  },
  {
    ship: 'nova_ascendant',
    slot: 'secondary',
    type: 'projectile',
    decision: 'does not throw a nova at an enemy whose guns fire a spiral',
    press: enemyAt(420),
    leave: both(enemyAt(420), foe('torch_corvette'), enemyFacing(90)),
  },
  {
    ship: 'bastion_carrier',
    slot: 'secondary',
    type: 'summon',
    decision: 'launches fighters at a decoy though the enemy is shielded',
    press: both(enemyAt(500), droneAt(200, 'decoy'), enemyShield(5)),
    leave: both(enemyAt(500), enemyShield(5)),
  },
  {
    ship: 'teardrop_probe',
    slot: 'secondary',
    type: 'blink',
    decision: 'dives through a decoy though the enemy is shielded',
    press: both(enemyAt(700), droneAt(200, 'decoy'), enemyShield(5)),
    leave: both(enemyAt(250), enemyShield(5)),
  },
  {
    ship: 'psion_arbiter',
    slot: 'primary',
    type: 'beam',
    decision: 'fires its lightning at a shielded enemy when it would arc on to a drone',
    press: both(enemyAt(300), droneAt(200, 'fighter'), enemyShield(3)),
    leave: both(enemyAt(300), enemyShield(3)),
  },
  {
    ship: 'psion_arbiter',
    slot: 'primary',
    type: 'beam',
    decision: 'knows how far lightning arcs on from a shielded enemy, from hull to hull',
    press: both(enemyAt(300), besideEnemy(179), enemyShield(3)),
    leave: both(enemyAt(300), besideEnemy(181), enemyShield(3)),
  },
  {
    ship: 'psion_arbiter',
    slot: 'primary',
    type: 'beam',
    decision: 'fires its lightning at an asteroid that it would arc on to the enemy from',
    press: both(enemyAt(330, 40), rockAt(250)),
    leave: enemyAt(330, 40),
  },
  {
    ship: 'psion_arbiter',
    slot: 'primary',
    type: 'beam',
    decision: 'does not fire its lightning at an asteroid when it would only arc on to a shield',
    press: both(enemyAt(330, 40), rockAt(250)),
    leave: both(enemyAt(330, 40), rockAt(250), enemyShield(3)),
  },
  {
    ship: 'psion_arbiter',
    slot: 'primary',
    type: 'beam',
    decision:
      'does not count a drone that its lightning would reach only straight from a shielded enemy, not by way of an asteroid',
    press: both(enemyAt(330, 40), rockAt(250), besideEnemy(110)),
    leave: both(enemyAt(330, 40), rockAt(250), besideEnemy(110), enemyShield(3)),
  },
  {
    ship: 'psion_arbiter',
    slot: 'primary',
    type: 'beam',
    decision: 'does not fire its lightning by way of an asteroid at a shield while it is after a decoy',
    press: both(enemyAt(330, 40), rockAt(250), decoyAside),
    leave: both(enemyAt(330, 40), rockAt(250), decoyAside, enemyShield(3)),
  },
  {
    ship: 'psion_arbiter',
    slot: 'primary',
    type: 'beam',
    decision: 'fires its lightning at a shot that it would arc on to the enemy from',
    press: both(enemyAt(330, 40), shotAhead(250, 0)),
    leave: enemyAt(330, 40),
  },
  {
    ship: 'psion_arbiter',
    slot: 'primary',
    type: 'beam',
    decision: 'fires its lightning at the central body when it would arc on to the enemy from there',
    press: byTheBody(130),
    leave: byTheBody(-130),
  },
  {
    ship: 'ragnarok_ark',
    slot: 'primary',
    type: 'beam',
    decision: 'fires its beam at a decoy though the enemy is shielded',
    press: both(enemyAt(600), droneAt(250, 'decoy'), enemyShield(5)),
    leave: both(enemyAt(300), enemyShield(5)),
  },
  {
    ship: 'zealot_lantern',
    slot: 'secondary',
    type: 'channel',
    decision: 'burns a decoy though the enemy is shielded',
    press: both(enemyAt(600), droneAt(250, 'decoy'), enemyShield(5)),
    leave: both(enemyAt(300), enemyShield(5)),
  },
  {
    ship: 'red_marlin',
    slot: 'secondary',
    type: 'summon',
    decision: 'launches its decoy near a shielded enemy too',
    press: both(enemyAt(200), enemyShield(5)),
    leave: both(enemyAt(500), enemyShield(5)),
  },
  {
    ship: 'basilica_dreadnought',
    slot: 'secondary',
    type: 'buff',
    decision: 'rams an enemy whose shield ends before it gets there',
    press: both(enemyAt(500), enemyShield(0.3)),
    leave: both(enemyAt(500), enemyShield(5)),
  },
  {
    ship: 'chrome_raider',
    slot: 'secondary',
    type: 'teleport',
    decision: 'jumps away from a shielded enemy too',
    press: both(enemyAt(250), crewLeft(0.3), enemyShield(5)),
    leave: both(enemyAt(250), crewLeft(0.6), enemyShield(5)),
  },
  {
    ship: withAbility('singularity_frigate', 'secondary', { burstOnRelease: true, lifetime: 2 }),
    slot: 'secondary',
    type: 'projectile',
    decision: 'holds its singularity until it hits, and lets go of one that has missed',
    press: both(enemyAt(600), stormShortOfEnemyBy(60)),
    leave: both(enemyAt(600), stormBeside(20)),
  },
  {
    ship: withAbility('singularity_frigate', 'secondary', { burstOnRelease: true, lifetime: 2 }),
    slot: 'secondary',
    type: 'projectile',
    decision: 'does not open its singularity on its own nose because the enemy draws away',
    press: both(enemyAt(600), stormShortOfEnemyBy(300), ({ t }) => {
      t.vx = 900;
    }),
    leave: both(enemyAt(600), stormBeside(20)),
  },
  {
    ship: 'shard_lattice',
    slot: 'primary',
    type: 'projectile',
    decision: 'does not let go of a crystal in flight because a shield comes up',
    press: both(enemyAt(600), crystalShortOfEnemyBy(300), enemyShield(5)),
    leave: both(enemyAt(600), crystalShortOfEnemyBy(80), enemyShield(5)),
  },
  {
    ship: withAbility('polite_disagreement', 'primary', {
      holdCharge: { maxTime: 1.5, drainPerSecond: 1, maxMultiplier: 3 },
    }),
    slot: 'primary',
    type: 'projectile',
    decision: 'goes on charging a knife when a shield comes up',
    press: both(enemyAt(400), enemyShield(5), charging(1)),
    leave: both(enemyAt(400), enemyShield(0.1), charging(1)),
  },
  {
    ship: withAbility('starwing_brawler', 'primary', { fuse: true, lifetime: 2 }),
    slot: 'primary',
    type: 'projectile',
    decision: 'judges a bomb on a timer by when it goes off',
    press: both(enemyAt(400), enemyShield(1.5)),
    leave: both(enemyAt(400), enemyShield(2.5)),
  },
  {
    ship: withAbility('hex_bloom', 'secondary', { push: 400 }),
    slot: 'secondary',
    type: 'area',
    decision: 'sets off a field that pushes a shielded enemy as well',
    press: both(enemyAt(200), enemyShield(2)),
    leave: both(enemyAt(400), enemyShield(2)),
  },
  {
    ship: withAbility('grid_lightjet', 'secondary', { damagePerSecond: 1 }),
    slot: 'secondary',
    type: 'channel',
    decision: 'lays any light wall for a shielded pursuer',
    press: both(enemyAt(400, 180), enemyShield(2)),
    leave: both(enemyAt(400), enemyShield(2)),
  },
  {
    ship: 'paradox_box',
    slot: 'secondary',
    type: 'rewind',
    decision: 'rewinds away from a storm that outlasts its shield',
    press: both(shotAt(50, { zone: { radius: 150, damagePerSecond: 3, duration: 4 } }), shield(2)),
    leave: both(shotAt(50, { zone: { radius: 150, damagePerSecond: 3, duration: 4 } }), shield(5)),
  },
  {
    ship: 'paradox_box',
    slot: 'secondary',
    type: 'rewind',
    decision: 'rewinds away from a flak shell whose cloud outlasts its shield',
    press: both(shotAt(50, { flak: { radius: 45, damage: 1, duration: 0.6 } }), shield(0.5)),
    leave: both(shotAt(50, { flak: { radius: 45, damage: 1, duration: 0.6 } }), shield(1)),
  },
  {
    ship: 'paradox_box',
    slot: 'secondary',
    type: 'rewind',
    decision: 'rewinds away from a gravity well, which pulls a shielded ship too',
    press: both(shotAt(50, { well: { strength: 4e6, radius: 420, duration: 3.5 } }), shield(1)),
    leave: both(shotAt(50), shield(1)),
  },
  {
    ship: 'paradox_box',
    slot: 'secondary',
    type: 'rewind',
    decision: 'judges a bomb on a timer by when it goes off, behind its shield',
    press: both(shotAt(50, { fuse: true, lifetime: 2, age: 1.81 }), shield(0.15)),
    leave: both(shotAt(50, { fuse: true, lifetime: 2, age: 1.81 }), shield(1)),
  },
  {
    ship: 'concord_explorer',
    slot: 'secondary',
    type: 'area',
    decision: 'clears away shots that will outlast its shield',
    press: both(shotAt(80), shotAt(120), shield(0.05)),
    leave: both(shotAt(80), shotAt(120), shield(0.5)),
  },
  {
    ship: 'psion_arbiter',
    slot: 'primary',
    type: 'beam',
    decision: 'fires its lightning at a shielded enemy with a shot near it that it would arc on to',
    press: both(enemyAt(150), shotAt(100), enemyShield(3)),
    leave: both(enemyAt(150), enemyShield(3)),
  },
  {
    ship: withAbility('zealot_lantern', 'primary', { homing: { turnRate: 120, acceleration: 0, maxSpeed: 400 } }),
    slot: 'primary',
    type: 'projectile',
    decision: 'counts a homing shot without an engine as keeping its speed',
    press: both(enemyAt(700), enemyShield(2)),
    leave: both(enemyAt(700), enemyShield(2.6)),
  },
  {
    ship: withAbility('starwing_brawler', 'primary', { fuse: true, lifetime: 2 }),
    slot: 'primary',
    type: 'projectile',
    decision: 'fires a bomb on a timer at a decoy though the enemy is shielded',
    press: both(enemyAt(500), droneAt(200, 'decoy'), enemyShield(5)),
    leave: both(enemyAt(400), enemyShield(5)),
  },
  {
    ship: 'mine_layer',
    slot: 'secondary',
    type: 'projectile',
    decision: 'counts how fast it is going when it lays a mine',
    press: both(enemyAt(440), drifting(300), enemyShield(1)),
    leave: both(enemyAt(440), drifting(300), enemyShield(1.6)),
  },
  ...(
    [
      ['scrap_krusha', 'projectile', 300],
      ['singularity_frigate', 'projectile', 300],
      ['shard_lattice', 'summon', 800],
      ['stasis_warden', 'channel', 400],
    ] as const
  ).map(
    ([ship, type, distance]): Row => ({
      ship,
      slot: 'secondary',
      type,
      decision: 'uses on a shielded enemy what does something all the same',
      press: both(enemyAt(distance), enemyShield(5)),
      leave: enemyAt(1200),
    }),
  ),
];

// Setups only a few rows need.
/** The Veiled Crescent (we, or the enemy) has its key down, its beam with this many seconds left to charge. */
const holds = (who: Ship, left: number) => {
  who.charging = { ab: ability(who.cfg, 'primary', 'beam'), slot: 'primary', t: left };
  who.energy = 0;
};
function holdingBeam(left: number): Setup {
  return ({ s }) => holds(s, left);
}
function enemyCharging(left: number): Setup {
  return ({ t }) => holds(t, left);
}
/** We drift at an asteroid close ahead, with the enemy far behind us. */
function rockAhead({ w, s, t }: Scene): void {
  s.vx = 200;
  w.spawnAsteroid({ x: s.x + 110, y: s.y, vx: 0, vy: 0, r: 20 });
  t.x = s.x - 700;
}
/** Has been charging its shot for this share of the longest charge. */
function charging(share: number): Setup {
  return ({ s }) => {
    const ab = ability(s.cfg, 'primary', 'projectile');
    s.holdCharge = { ab, slot: 'primary', t: ab.holdCharge!.maxTime * share };
  };
}
/** Our storm is in flight, with this Setup's say on where. */
function stormAt(place: (t: Ship) => { x: number; y: number }): Setup {
  return ({ w, s, t }) => {
    w.useAbility(s, 'secondary');
    s.heldShot.secondary = true;
    s.cd.secondary = 0;
    assert.equal(w.projectiles.length, 1);
    Object.assign(w.projectiles[0], place(t));
  };
}
/** Our storm is in flight, this far short of the enemy's hull. */
function stormShortOfEnemyBy(gap: number): Setup {
  return stormAt((t) => ({ x: t.x - t.r - gap, y: t.y }));
}
/** The enemy's decoy is this far ahead of us, and our storm this far short of it. */
function stormBefore(decoyAt: number, gap: number): Setup {
  return both(droneAt(decoyAt, 'decoy'), ({ w, s, t }) =>
    stormAt(() => ({ x: w.drones[0].x - gap, y: s.y }))({ w, s, t }),
  );
}
/** Our storm is flying past the enemy, too far to the side to reach it, and has come this much further than it. */
function stormBeside(further: number): Setup {
  return stormAt((t) => ({ x: t.x + further, y: t.y + 300 }));
}
/** Our crystal is in flight, this far short of the enemy's hull. */
function crystalShortOfEnemyBy(gap: number): Setup {
  return ({ w, s, t }) => {
    w.useAbility(s, 'primary');
    s.heldShot.primary = true;
    s.cd.primary = 0;
    assert.equal(w.projectiles.length, 1);
    w.projectiles[0].x = t.x - t.r - gap;
  };
}
function facingUs({ t }: Scene): void {
  t.angle = fromDegrees(180);
}
/** The enemy is heading straight at us (to our left) at this speed, whichever way its nose points. */
function comingAtUs(speed: number): Setup {
  return ({ t }) => {
    t.vx = -speed;
  };
}
/** The enemy's nose is this far round from pointing at us. */
function turnedFromUs(degreesOff: number): Setup {
  return ({ t }) => {
    t.angle = fromDegrees(180 - degreesOff);
  };
}
/** A rock hanging this far from us, so far round from our nose. */
function rockAt(distance: number, degreesOff = 0): Setup {
  return ({ w, s }) => {
    w.arena.placeFrom(w.spawnAsteroid({ x: 0, y: 0, vx: 0, vy: 0, r: 20 }), s, fromDegrees(degreesOff), distance);
  };
}
/** An enemy shot this far ahead of us, coming straight at us (or hanging there, at speed 0), with this long left. */
function shotAhead(distance: number, speed = 400, left = 5): Setup {
  return (at) => {
    shotAt(0, { vx: -speed, vy: 0, age: 0, lifetime: left })(at);
    at.w.arena.placeFrom(at.w.projectiles[0], at.s, radians(0), distance);
  };
}
function shredding({ w }: Scene): void {
  w.projectiles[0].destroysProjectiles = true;
}
function shotDown({ w }: Scene): void {
  w.projectiles[0].stoppedByShots = true;
}
/** One of our own shots, hanging this far ahead. */
function ourShotAt(distance: number): Setup {
  return (at) => {
    shotAhead(distance, 0)(at);
    at.w.projectiles[0].owner = at.s;
  };
}
/** The enemy has the abilities of this ship. */
function foe(id: string): Setup {
  return ({ t }) => {
    t.cfg = byId(id);
  };
}
/** An enemy flak cloud this far ahead, with this long left. */
function flakAt(distance: number, left: number): Setup {
  return (at) => {
    shotAhead(distance, 0)(at);
    burstFlak(at.w, Object.assign(at.w.projectiles[0], { flak: { radius: 40, damage: 1, duration: left } }));
    at.w.projectiles.length = 0;
  };
}
/** An enemy light wall across our path this far ahead, with this long left. */
function wallAt(distance: number, left: number): Setup {
  return ({ w, s, t }) => {
    w.walls.push({
      id: w.nextId++,
      kind: 'wall',
      owner: t,
      x: s.x + distance,
      y: s.y - 100,
      dx: 0,
      dy: 200,
      t: left,
      duration: left,
      damage: 1,
      color: '#ffffff',
      alive: true,
    });
  };
}
/** Our nose points left, and so does the enemy's. */
function facingLeft({ s, t }: Scene): void {
  s.angle = t.angle = fromDegrees(180);
}
/** The central body is to our left, near enough to stop a shot soon. */
function besideBody({ w, s }: Scene): void {
  Object.assign(s, { x: w.centralBody.r + 230, y: 0, vx: 60 });
}
function movingAt(speed: number): Setup {
  return ({ s }) => {
    s.vx = speed;
  };
}
function startingOut({ w }: Scene): void {
  w.time = 1;
}
function burning({ s }: Scene): void {
  s.channel = ability(s.cfg, 'secondary', 'channel');
}
function cloaked({ t }: Scene): void {
  t.cloak = 3;
}
/** Our claw whirls a rock round us, this many degrees round from our nose: it goes left round, so let go at 287 it flies at an enemy 400 ahead. */
function whirlingRock(degreesOff: number): Setup {
  return (at) => {
    rockAt(120, degreesOff)(at);
    const { w, s } = at,
      rock = w.asteroids[0];
    w.useAbility(s, 'secondary');
    Object.assign(w.projectiles[0], {
      whirl: { turned: 0, at: fromDegrees(degreesOff), radius: 90 },
      returning: true,
      spun: true,
    });
    rock.held = { by: w.projectiles[0].id, side: s.side, x: 30, y: 0 };
    const speed = 120 * toRadians(ability(s.cfg, 'secondary', 'projectile').tether!.spin!.degPerSecond),
      off = toRadians(degrees(degreesOff));
    Object.assign(rock, { vx: -speed * sin(off), vy: speed * cos(off) });
  };
}
function hooked({ s, t }: Scene): void {
  s.tether = { target: t, t: 2, reel: 0, minLength: 60, length: 300 };
}
/** An enemy with a beam (a Ragnarok Ark, unless another is named) 300 to our right (or as far as given), its nose `degreesOff` from pointing the way we face, or as far off as given. */
function beamBears(degreesOff: number, foe = 'ragnarok_ark', distance = 300): Setup {
  return ({ w, s, t }) => {
    Object.assign(t, { cfg: byId(foe), r: byId(foe).radius, angle: fromDegrees(degreesOff) });
    w.arena.placeFrom(t, s, radians(0), distance);
  };
}
/** A Psion Arbiter 250 to our right, its nose 60 degrees off us, and an asteroid this far ahead of it (at 180, 223 from us), with this many more in a row beside that one, as far from us. */
function lightningAt(distance: number, more = 0): Setup {
  return both(beamBears(180 - 60, 'psion_arbiter', 250), ({ w, s, t }) => {
    const rock = () => w.spawnAsteroid({ x: 0, y: 0, vx: 0, vy: 0, r: 20 }),
      first = rock();
    w.arena.placeFrom(first, t, fromDegrees(180 - 60), distance);
    for (let i = 1; i <= more; i++)
      w.arena.placeFrom(rock(), s, turned(w.arena.bearing(s, first), fromDegrees(12 * i)), w.arena.distance(s, first));
  });
}
/** The same enemy and asteroid, but its lightning goes for every shot of ours: one close to it and one further off, in these directions (the asteroid is at 120, between the two distances). Each arcs once, to whatever is nearest. */
function lightningForShots(near: number, far: number): Setup {
  return both(lightningAt(180), ({ w, s, t }) => {
    t.cfg = withAbility('psion_arbiter', 'primary', {
      autoAim: true,
      everyShot: true,
      chain: { jumps: 1, range: 300 },
    });
    for (const [angle, distance] of [
      [near, 100],
      [far, 240],
    ]) {
      shotAt(0, { vx: 0, vy: 0 })({ w, s, t: s });
      w.arena.placeFrom(w.projectiles.at(-1)!, t, fromDegrees(angle), distance);
    }
  });
}
/** An enemy whose lightning goes for every asteroid, with asteroids this far from it on the line to us. We are 100 beyond the edge of one at 400. */
function lightningForRocks(...distances: number[]): Setup {
  return ({ w, s, t }) => {
    beamBears(90, 'psion_arbiter', 520 + s.r)({ w, s, t });
    t.cfg = withAbility('psion_arbiter', 'primary', {
      autoAim: true,
      everyAsteroid: true,
      range: 400,
      chain: { jumps: 1, range: 140 },
    });
    for (const d of distances)
      w.arena.placeFrom(w.spawnAsteroid({ x: 0, y: 0, vx: 0, vy: 0, r: 20 }), t, fromDegrees(180), d);
  };
}
/** An Umbral Weaver in the middle of its sweep, which has or hasn't hit us yet, with this much energy left. */
function sweeping(hitUs: boolean, left: number): Setup {
  return both(beamBears(180, 'umbral_weaver'), ({ s, t }) => {
    t.energy = left;
    t.sweep = { ab: ability(t.cfg, 'primary', 'beam'), t: 0.2, hit: new Set(hitUs ? [s.id] : []), mult: 1 };
  });
}
/** A Dawnstar Battleship 200 to our right, its nose 15 degrees off us, charging its cannon to this many times its damage. */
function waveCannon(mult: number): Setup {
  return both(beamBears(180 - 15, 'dawnstar_battleship', 200), ({ t }) => {
    t.charging = { ab: ability(t.cfg, 'secondary', 'beam'), slot: 'secondary', t: 0.5, mult };
  });
}
/** An enemy whose beam sweeps a mere 2 degrees. */
function tinySweep(degreesOff: number): Setup {
  return both(beamBears(degreesOff), ({ t }) => {
    t.cfg = withAbility('ragnarok_ark', 'primary', { sweepArc: degrees(2) });
  });
}
/** A Nova Ascendant 200 to our right, facing away, and a shot of ours a little further from it than we are, this far round from behind us. */
function aimedAtOurShot(degreesRound: number): Setup {
  return both(beamBears(0, 'nova_ascendant', 200), ({ w, s, t }) => {
    shotAt(100)({ w, s, t: s });
    w.arena.placeFrom(w.projectiles[0], t, fromDegrees(180 - degreesRound), 270);
  });
}
/** An enemy whose sweeping beam that aims itself has to charge first, so that it fires straight ahead. */
function chargesFirst(degreesOff: number): Setup {
  return both(beamBears(degreesOff), ({ t }) => {
    t.cfg = withAbility('ragnarok_ark', 'primary', { chargeTime: 0.5, sweepArc: degrees(60), autoAim: true });
  });
}
/** A Mire Leech's mine this far from us, coming at us at 250. */
function mineAt(distance: number): Setup {
  return shotAt(distance, { ...ability(byId('mine_layer'), 'secondary', 'projectile'), speed: 250 });
}
/** One of the enemy's decoys, well off our nose and nearer than the enemy. */
function decoyAside(at: Scene): void {
  droneAt(0, 'decoy')(at);
  at.w.arena.placeFrom(at.w.drones[0], at.s, fromDegrees(-60), 240);
}
/** We are 200 off the central body's surface and face it; the enemy is this far round it from where our beam strikes, near to us (or on its far side, if negative). */
function byTheBody(aside: number): Setup {
  return ({ w, s, t }) => {
    const { centralBody } = w;
    w.arena.placeFrom(s, centralBody, fromDegrees(180), centralBody.r + 200);
    const strikes = w.arena.pointFrom(centralBody, fromDegrees(180), centralBody.r);
    w.arena.placeFrom(t, strikes, fromDegrees(aside > 0 ? 120 : 60), Math.abs(aside));
  };
}
/** The enemy is this far to our right, and the line to it passes the central body, half way, with this much room (or, if negative, goes this deep into it). */
function pastTheBody(distance: number, room: number): Setup {
  return ({ w, s, t }) => {
    const y = w.centralBody.r + room;
    Object.assign(s, { x: -distance / 2, y });
    Object.assign(t, { x: distance / 2, y });
  };
}
/** A Ragnarok Ark there, facing us. */
function acrossTheBody(room: number): Setup {
  return both(pastTheBody(400, room), foe('ragnarok_ark'), facingUs);
}
/** We face the central body from 400 away, with the enemy on its far side. */
function atTheBody({ w, s, t }: Scene): void {
  w.arena.placeFrom(s, w.centralBody, fromDegrees(180), 400);
  w.arena.placeFrom(t, w.centralBody, fromDegrees(0), 160);
}
/** The enemy is far away, but a mine of its is 300 to our right, past the central body as above. */
function mineAcrossTheBody(room: number): Setup {
  return (at) => {
    pastTheBody(300, room)(at);
    shotAt(0, { vx: 0, vy: 0, triggerRadius: 40, x: at.t.x, y: at.t.y })(at);
    at.t.x = 1500;
  };
}
/** One of the enemy's drones beyond it, with this much room between their hulls. */
function besideEnemy(gap: number): Setup {
  return (at) => {
    droneAt(0, 'fighter')(at);
    const { w, t } = at,
      [d] = w.drones;
    w.arena.placeFrom(d, t, radians(0), t.r + gap + d.r);
  };
}
/** One of the enemy's drones this far off, on its way to us or home. */
function droneAt(distance: number, type: DroneType, returning = false): Setup {
  return ({ w, s, t }) => {
    const { cfg } = t;
    t.cfg = withAbility('ravager_hulk', 'secondary', { drone: type, count: 1 });
    t.energy = 99;
    assert.ok(w.useAbility(t, 'secondary'));
    t.cfg = cfg;
    w.arena.placeFrom(w.drones[0], s, radians(0), distance);
    Object.assign(w.drones[0], { vx: 0, vy: 0, returning });
  };
}
/** An enemy leech that has latched on to our hull. */
function leechOnUs(scene: Scene): void {
  droneAt(0, 'leech')(scene);
  Object.assign(scene.w.drones[0], { attached: scene.s, offX: 0, offY: 10, drain: 20 });
}
function crewLeft(share: number): Setup {
  return ({ s }) => {
    s.crew = Math.floor(s.crewMax * share);
  };
}
function crewOf(most: number): Setup {
  return ({ s }) => {
    s.crew = s.crewMax = most;
  };
}
function climbing({ s }: Scene): void {
  s.vy = 100;
}
function rushingIn({ s }: Scene): void {
  s.vx = s.cfg.maxSpeed * 0.9;
}
function asGuardian({ s }: Scene): void {
  s.mode = 1;
  s.modeAb = ability(s.cfg, 'secondary', 'transform');
}

for (const { ship, slot, type, decision, press, leave } of rows) {
  const cfg = typeof ship === 'string' ? byId(ship) : ship;
  test(`the computer ${cfg.name} ${decision}`, () => {
    ability(cfg, slot, type); // throws if the ship has changed
    const decide = (setup: Setup) => {
      const at = scene(cfg);
      setup(at);
      return think(at)[slot];
    };
    assert.equal(decide(press), true, 'presses');
    assert.equal(decide(leave), false, 'leaves it');
  });
}

test("every type of ability, and every ship's special one, has a row above", () => {
  assert.deepEqual(
    ABILITY_TYPES.filter((type) => !rows.some((r) => r.type === type)),
    [],
  );
  const tested = new Set(
    rows.filter((r) => r.slot === 'secondary').map((r) => (typeof r.ship === 'string' ? r.ship : r.ship.id)),
  );
  // These share every line of their decision with a ship above: a plain or homing shot.
  const sameAsAnother = ['formic_breaker', 'torch_corvette'];
  assert.deepEqual(
    ships
      .map((s) => s.id)
      .filter((id) => !tested.has(id))
      .sort(),
    sameAsAnother,
  );
});

test('the computer fires its spiral at whatever is in reach, on any side, and turns its nose to the enemy for the railgun', () => {
  const at = (setup: Setup) => {
    const it = scene(byId('torch_corvette'));
    setup(it);
    return think(it);
  };
  for (const off of [0, 90, 160, -90]) assert.equal(at(enemyAt(200, off)).primary, true, `${off} degrees off the nose`);
  assert.equal(at(enemyAt(350)).primary, false);
  const { left, right } = at(enemyAt(100, 170));
  assert.deepEqual([left, right], [true, false], 'the nose, not the tail gun');
  // Crossing at 200, the enemy has gone 57 further by the time a slug has flown 250.
  const {
    left: turns,
    right: turnsBack,
    secondary,
  } = at(both(enemyAt(250), enemyRising(200), facing(toDegrees(angleOf(880, 200)))));
  assert.deepEqual([turns, turnsBack, secondary], [false, false, true], 'led for the railgun');
});

test('the computer holds its railgun until an enemy is near enough to be worth the energy, however far the slug flies', () => {
  const fires = (distance: number) => {
    const at = scene(byId('torch_corvette'));
    enemyAt(distance)(at);
    return think(at).secondary;
  };
  assert.equal(fires(1000), true);
  assert.equal(fires(1300), false);
  assert.equal(fires(2000), false);
});

test('with a web as the primary and a burning beam as the secondary, the computer lets go of the web to burn', () => {
  const web = byId('stasis_warden').secondary,
    burn = byId('zealot_lantern').secondary;
  const keys = (setup: Setup, primary = web, secondary = burn) => {
    const at = scene({ ...byId('zealot_lantern'), primary, secondary });
    setup(at);
    const { primary: p, secondary: q } = think(at);
    return [p, q];
  };
  assert.deepEqual(keys(enemyAt(300)), [false, true]);
  assert.deepEqual(keys(enemyAt(300, 40)), [true, false], 'the web, with the enemy out of its sights');
  assert.deepEqual(keys(enemyAt(300), burn, web), [true, true], 'the other way round, the primary burns anyway');
});

test('the forecast of where a nova goes off agrees with the simulation, whatever drifts past', () => {
  const none: Input = { thrust: false, left: false, right: false, primary: false, secondary: false };
  // (No proximity trigger: a bomb that trips waits until it can't catch us, so it is not forecast.)
  const { proximity: _, ...explode } = ability(byId('nova_ascendant'), 'secondary', 'projectile').explode!;
  const nova = withAbility('nova_ascendant', 'secondary', { inheritFraction: 0.5, explode }),
    ab = ability(nova, 'secondary', 'projectile');
  const reach = ab.explode!.radius + nova.radius + 60; // how near it may go off: OWN_BLAST_ROOM in src/ai/projectile.ts
  const seen = { holds: 0, throws: 0 };
  for (let seed = 1; seed <= 900; seed++) {
    const { w, s, t } = scene(nova),
      rng = makeRng(seed);
    const between = (from: number, to: number) => from + rng() * (to - from);
    // From 330 to 900 off the central body, so that some bombs meet it and all of them fall.
    w.arena.placeFrom(s, w.centralBody, fromDegrees(between(0, 360)), w.centralBody.r + between(150, 700));
    Object.assign(s, { vx: between(-150, 150), vy: between(-150, 150), angle: fromDegrees(between(0, 360)) });
    w.arena.placeFrom(t, s, radians(s.angle + between(-0.2, 0.2)), between(370, 700));
    Object.assign(t, { vx: between(-150, 150), vy: between(-150, 150), angle: w.arena.bearing(s, t) });
    if (seed % 3 === 0) shotAhead(between(150, 500), between(300, 900))({ w, s, t });
    if (seed % 3 === 1)
      w.spawnAsteroid({
        ...w.arena.pointFrom(s, s.angle, between(150, 500)),
        vx: between(-90, 90),
        vy: between(-90, 90),
        r: 25,
      });
    const holds = bombsUs(new AIPilot(w, s), ab, t);
    s.energy = 99;
    assert.ok(w.useAbility(s, 'secondary'));
    const bomb = w.projectiles.find((p) => p.look === 'nova')!;
    let bumped = false;
    while (bomb.alive) {
      w.step([none, none]);
      const drifts = [s, t, ...w.asteroids];
      bumped ||= drifts.some((a) => [w.centralBody, ...drifts].some((b) => a !== b && w.arena.touching(a, b, 10)));
    }
    if (bumped) continue; // the forecast doesn't bounce things off each other
    const wentOffAt = w.arena.distance(bomb, s);
    if (Math.abs(wentOffAt - reach) < 25) continue; // too near the line to call
    if (holds && seed % 3 === 0) continue; // it holds for a shot that only just misses the bomb, too
    assert.equal(
      holds,
      wentOffAt < reach,
      `seed ${seed}: went off ${wentOffAt.toFixed(0)} away after ${bomb.age.toFixed(2)} s`,
    );
    seen[holds ? 'holds' : 'throws']++;
  }
  assert.ok(seen.holds > 20 && seen.throws > 200, JSON.stringify(seen));
});

test('the forecast of where a nova goes off has decoys fall, but not other drones, which fly', () => {
  // Near the central body the nova drops as it goes: a drone that hangs beside its path stays clear of it, one that falls along is hit.
  const held = (type: DroneType) => {
    const at = scene(SLOW_NOVA),
      { w, s, t } = at;
    s.y = 300;
    both(enemyAt(420), droneAt(250, type))(at);
    Object.assign(w.drones[0], { x: s.x + 250, y: s.y - 5, vx: 0, vy: 0, r: 15 });
    return bombsUs(new AIPilot(w, s), ability(s.cfg, 'secondary', 'projectile'), t);
  };
  assert.deepEqual([held('fighter'), held('decoy')], [false, true]);
});

test('the forecast of where a bomb goes off stays short, however long the bomb lasts', () => {
  const lasting = withAbility('nova_ascendant', 'secondary', { lifetime: 1e6, fuse: true, gravity: false });
  const at = scene(lasting);
  let moves = 0;
  const { w, s, t } = at,
    integrate = w.integrate.bind(w);
  w.integrate = (...args) => {
    moves++;
    integrate(...args);
  };
  bombsUs(new AIPilot(w, s), ability(lasting, 'secondary', 'projectile'), t);
  assert.ok(moves > 0 && moves < 2000, String(moves));
});

test('the computer shields against a beam in either slot of the enemy', () => {
  const beam = ability(byId('ragnarok_ark'), 'primary', 'beam'),
    short = { ...beam, range: 100 };
  const shields = (primary: typeof beam, secondary: typeof beam) => {
    const at = scene(byId('tomb_scythe'));
    beamBears(180)(at);
    at.t.cfg = { ...at.t.cfg, primary, secondary };
    return think(at).secondary;
  };
  assert.deepEqual([shields(beam, short), shields(short, beam), shields(short, short)], [true, true, false]);
});

// ---------------------------------------------------------------- steering

/** What the pilot of ship `id` does in that position. */
const steering = (setup: Setup, id = 'starwing_brawler') => {
  const at = scene(byId(id));
  setup(at);
  return think(at);
};

test('the computer pilot closes in on a distant enemy, and stops burning once near or fast enough', () => {
  assert.equal(steering(enemyAt(700)).thrust, true, 'far');
  assert.equal(steering(enemyAt(200)).thrust, false, 'near');
  assert.equal(steering(both(enemyAt(700), rushingIn)).thrust, false, 'fast enough');
});

/** How far the enemy is and how far round from our nose, how fast we drift at it, and whether the Hulk then turns and burns. */
const HULK: [string, Setup[], boolean, boolean][] = [
  ['flies nose first at a distant enemy', [enemyAt(700)], false, true],
  ['does not burn away from a distant enemy behind it, but turns', [enemyAt(700, 180)], true, false],
  ['holds still with its tail to a near enemy', [enemyAt(200, 180)], false, false],
  ['turns its tail to a near enemy ahead', [enemyAt(200)], true, false],
  // Turning round takes it 2.25 seconds: at 150 a second it starts some 340 before its fighting distance of 220.
  ['turns round in time as it arrives at an enemy', [enemyAt(500), drifting(150)], true, false],
  ['flies on while it is still too soon to turn round', [enemyAt(620), drifting(150)], false, true],
];
for (const [what, setup, turns, thrust] of HULK) {
  test(`the computer Ravager Hulk, whose gun points backwards, ${what}`, () => {
    const { left, right, thrust: burns } = steering(both(...setup), 'ravager_hulk');
    assert.deepEqual({ turns: left || right, thrust: burns }, { turns, thrust });
  });
}

test('the computer Ravager Hulk keeps its tail to an enemy that charges at it', () => {
  const charged = both(enemyAt(500, 180), enemyDrifting(200));
  assert.deepEqual([steering(charged, 'ravager_hulk').left, steering(charged, 'ravager_hulk').right], [false, false]);
  const waiting = steering(enemyAt(500, 180), 'ravager_hulk');
  assert.ok(waiting.left || waiting.right, 'one that waits, it turns to');
});

test('the computer Ravager Hulk finishes turning its gun to an enemy, even if they stop nearing each other half-way', () => {
  const { w, s, t } = scene(byId('ravager_hulk')),
    pilot = new AIPilot(w, s);
  const turns = (deg: number, vx: number) => {
    facing(deg)({ w, s, t });
    s.vx = vx;
    const { left, right } = pilot.think();
    return left ? 'left' : right ? 'right' : 'neither';
  };
  assert.equal(turns(10, 150), 'left', 'time to turn round');
  assert.equal(turns(40, 0), 'left', 'and on it goes');
  pilot.remember(new AIPilot(w, s).memory());
  assert.equal(turns(40, 0), 'right', 'a pilot that had not begun flies there nose first');
  assert.equal(turns(10, 150), 'left');
  turns(180, 0);
  assert.equal(turns(140, 0), 'right', 'once it has been round, it may fly there again');
});

test('the computer Ravager Hulk forgets a turn that something else interrupted', () => {
  const interrupted = (interrupt: Setup) => {
    const at = scene(byId('ravager_hulk')),
      pilot = new AIPilot(at.w, at.s);
    enemyAt(200)(at);
    pilot.think();
    assert.equal(pilot.gunFirst, true);
    interrupt(at);
    pilot.think();
    return pilot.gunFirst;
  };
  assert.equal(
    interrupted(() => {}),
    true,
  );
  assert.equal(interrupted(falling(0)), false, 'by a fall');
  assert.equal(
    interrupted(({ w, s }) => {
      w.powerUps.push({
        id: w.nextId++,
        kind: 'powerUp',
        what: w.game.powerUps.kinds.find((k) => k.shieldSeconds)!,
        r: 12,
        presence: 1,
        t: 20,
        duration: 20,
        alive: true,
        x: s.x,
        y: s.y + 100,
        vx: 0,
        vy: 0,
      });
    }),
    false,
    'by a power-up to fetch',
  );
});

test('the computer races an enemy to a power-up by the speed that one has left', () => {
  const goes = (setup: Setup) => {
    const at = scene(byId('starwing_brawler')),
      { w, s, t } = at;
    enemyAt(700)(at);
    setup(at);
    w.powerUps.push({
      id: w.nextId++,
      kind: 'powerUp' as const,
      what: w.game.powerUps.kinds.find((k) => k.shieldSeconds)!,
      r: 12,
      presence: 1,
      t: 20,
      duration: 20,
      alive: true,
      ...w.arena.pointFrom(s, w.arena.bearing(s, t), 580),
      vx: 0,
      vy: 0,
    });
    return new AIPilot(w, s).powerUpToFetch() !== null;
  };
  assert.deepEqual([goes(() => {}), goes(limpetsOn(5))], [false, true]);
});

test('with a gun that points backwards, the computer counts on its turn rate as it is now, and closes in even if it cannot turn', () => {
  const hulk = byId('ravager_hulk'),
    arriving = both(enemyAt(500), drifting(150));
  const quick: Setup = ({ s }) => {
    s.buff = {
      ab: { ...ability(byId('basilica_dreadnought'), 'secondary', 'buff'), ramDamage: 0, turnMultiplier: 3 },
      t: 5,
    };
  };
  const thrusts = (cfg: ShipConfig, setup: Setup) => {
    const at = scene(cfg);
    setup(at);
    return think(at).thrust;
  };
  assert.deepEqual([thrusts(hulk, arriving), thrusts(hulk, both(arriving, quick))], [false, true]);
  assert.equal(thrusts({ ...hulk, turnRate: degrees(0) }, enemyAt(700)), true);
  const stuck = scene({ ...hulk, turnRate: degrees(0) }),
    pilot = new AIPilot(stuck.w, stuck.s);
  enemyAt(200)(stuck);
  pilot.think();
  both(enemyAt(700), drifting(50))(stuck);
  assert.equal(pilot.think().thrust, true, 'and even after being near');
});

test('with a gun that points a little backwards, the computer stops burning when it is time to turn it to the enemy', () => {
  const slanting = scene(withAbility('ravager_hulk', 'primary', { sides: [degrees(100)] }));
  both(enemyAt(320, 35), ({ s, t }) => {
    s.vx = 100;
    t.vx = -100;
  })(slanting); // the nose is near enough to them to burn, and to where it is turning
  assert.deepEqual([think(slanting).thrust, think(slanting).right], [false, true]);
});

test('a ship with a gun that points backwards aims its storm, which does not, ahead of an enemy beyond the reach of the gun', () => {
  const at = scene({ ...byId('psion_arbiter'), primary: byId('ravager_hulk').primary });
  both(enemyAt(600), enemyRising(200), facing(12))(at);
  assert.equal(think(at).left, true);
});

/** An enemy at rest this far off and `side` degrees to the left, and which way the Dreadnought turns. */
const BROADSIDE: [string, number, number, string][] = [
  ['is side-on to an enemy beyond the reach of its broadside, on its left', 900, 90, 'left, burning'],
  ['leans in at an enemy beyond reach', 900, 60, 'neither, burning'],
  ['turns back when it leans in too far', 900, 45, 'right, burning'],
  ['is side-on to an enemy beyond reach, with its other deck', 900, -90, 'right, burning'],
  ['leans in at an enemy beyond reach on its right', 900, -60, 'neither, burning'],
  ['stays side-on to an enemy within reach', 600, 90, 'neither, burning'],
  ['turns side-on to an enemy within reach', 600, 60, 'right, burning'],
  ['is side-on, ready to fire, to an enemy just past where it fires', 630, 90, 'neither, burning'],
];
for (const [what, distance, side, does] of BROADSIDE) {
  test(`the computer Basilica Dreadnought ${what}`, () => {
    const { left, right, thrust } = steering(both(enemyAt(distance, side), energy(5)), 'basilica_dreadnought');
    assert.equal(`${left ? 'left' : right ? 'right' : 'neither'}${thrust ? ', burning' : ''}`, does);
  });
}

test('a computer ship whose guns point backwards or sideways closes in on an enemy that waits for it', () => {
  const none: Input = { thrust: false, left: false, right: false, primary: false, secondary: false };
  // The Basilica starts side-on, its guns lined up but out of reach, and is there to fire them: it can't stop, so it only has to stay near.
  for (const [ship, side, near, end] of [
    ['ravager_hulk', 180, 220, Infinity],
    ['basilica_dreadnought', 90, 650, 800],
    ['basilica_dreadnought', -90, 650, 800],
  ] as const) {
    const { w, s, t } = scene(byId(ship));
    s.x = -600; // the enemy stays out of the slingshot zone, and in one piece
    enemyAt(700, side)({ w, s, t });
    const pilot = new AIPilot(w, s);
    let nearest = Infinity;
    for (let i = 0; i < 10 / w.dt; i++) {
      w.step([pilot.update(), none]);
      nearest = Math.min(nearest, w.arena.distance(s, t));
    }
    const last = w.arena.distance(s, t);
    assert.ok(t.alive, 'there is an enemy to stay near');
    assert.ok(nearest < near, `${ship} at ${side} came no nearer than ${nearest.toFixed(0)}`);
    assert.ok(last < end, `${ship} at ${side} ended ${last.toFixed(0)} away`);
  }
});

test('the computer Psion Arbiter aims its storm ahead of an enemy beyond the reach of its beam', () => {
  const turns = (...setup: Setup[]) => {
    const { left, right } = steering(both(enemyRising(200), facing(12), ...setup), 'psion_arbiter');
    return left ? 'ahead' : right ? 'at it' : 'neither';
  };
  assert.equal(turns(enemyAt(600, 0)), 'ahead');
  assert.equal(turns(enemyAt(300, 0)), 'at it', 'in reach of the beam');
  assert.equal(turns(enemyAt(600, 0), energy(11)), 'at it', 'no energy for a storm');
  assert.equal(turns(enemyAt(600, 0), stormShortOfEnemyBy(300)), 'at it', 'its last storm is still in flight');
  assert.equal(
    turns(enemyAt(600, 0), ({ s }) => {
      s.charging = { ab: ability(s.cfg, 'primary', 'beam'), slot: 'primary', t: 0.5 };
    }),
    'at it',
    'its beam is charging',
  );
});

test('a ship with a held burn and a storm aims the burn at an enemy in its reach', () => {
  const at = scene({ ...byId('zealot_lantern'), primary: byId('psion_arbiter').secondary });
  both(enemyAt(300), enemyRising(200), facing(12))(at);
  assert.equal(think(at).right, true);
});

test('the computer goes on steering a ram into a ship whose shield has come up', () => {
  const at = scene(byId('basilica_dreadnought'));
  both(enemyAt(400), enemyShield(5), ({ s }) => {
    s.buff = { ab: ability(s.cfg, 'secondary', 'buff'), t: 2 };
  })(at);
  assert.equal(think(at).thrust, true);
});

test('the computer pilot turns aside from an asteroid in its way, and shoots it', () => {
  const rock =
    (ahead: number): Setup =>
    ({ w, s }) => {
      s.vx = 200;
      w.spawnAsteroid({ x: s.x + ahead, y: s.y, vx: 0, vy: 0, r: 20 });
    };
  const blocked = steering(both(enemyAt(700, 180), rock(100)));
  assert.deepEqual([blocked.left, blocked.primary], [true, true]);
  assert.equal(steering(both(enemyAt(700, 180), rock(600))).primary, false, 'too far off to matter');
});

/** An enemy, and why the charge of a Dreadnought that faces right wouldn't hurt it. */
const OUT_OF_REACH: [string, Setup][] = [
  ['flies off faster than it can charge', both(enemyAt(400), enemyDrifting(300))],
  ['would only be nudged, as it flies off nearly as fast', both(enemyAt(130), enemyDrifting(200))],
  ['is behind it, so that the charge runs out on the turn', enemyAt(400, 180)],
  ['has time to turn away', enemyAt(530)],
];
for (const [what, enemy] of OUT_OF_REACH) {
  test(`the computer Basilica Dreadnought doesn't ram an enemy that ${what}`, () => {
    assert.equal(steering(enemy, 'basilica_dreadnought').secondary, false);
  });
}

test("the computer Basilica Dreadnought doesn't ram an enemy when the central body is in the way", () => {
  // It flies past the central body (of radius 90) without falling into it, its prow on an enemy beyond.
  const pastIt: Setup = ({ s, t }) => {
    Object.assign(s, { x: 0, y: 365, vx: 150, vy: 53, angle: fromDegrees(-128) });
    Object.assign(t, { x: 290, y: 33 });
  };
  const at = scene(byId('basilica_dreadnought'));
  pastIt(at);
  assert.equal(think(at).secondary, false);
  at.w.centralBody.r = 1;
  assert.equal(think(at).secondary, true, 'were it not so big');
});

/** The Dreadnought faces a Red Marlin this far off, and its guns are for the decoy to its left. */
function besideDecoy(distance: number): Scene {
  const at = scene(byId('basilica_dreadnought'), 'red_marlin'),
    { w, s, t } = at;
  enemyAt(distance)(at);
  w.useAbility(t, 'secondary');
  w.arena.placeFrom(w.drones[0], s, fromDegrees(90), 250);
  assert.equal(w.lureOf(s), w.drones[0]);
  return at;
}

test('the computer Basilica Dreadnought starts a ram at the enemy itself, not at its decoy', () => {
  const { left, right, thrust, secondary } = think(besideDecoy(400));
  assert.deepEqual([left, right, thrust, secondary], [false, false, true, true]);
});

test('the computer Basilica Dreadnought keeps its prow on the enemy through a ram, not on its decoy', () => {
  const at = besideDecoy(400);
  at.s.buff = { ab: ability(at.s.cfg, 'secondary', 'buff'), t: 2 };
  const { left, right, thrust } = think(at);
  assert.deepEqual([left, right, thrust], [false, false, true]);
});

test('the computer Basilica Dreadnought does not ram an enemy too far off, though its decoy is near', () => {
  assert.equal(think(besideDecoy(530)).secondary, false);
});

test('the computer Basilica Dreadnought rams an enemy that gets away too fast but for the tear that it is in', () => {
  const fleeing = both(enemyAt(400, 30), enemyRising(250));
  const torn: Setup = ({ w, s, t }) => {
    w.zones.push({ x: t.x, y: t.y, vx: 0, vy: 0, radius: 400, pace: 0.2, owner: s } as World['zones'][number]);
  };
  assert.equal(steering(fleeing, 'basilica_dreadnought').secondary, false);
  assert.equal(steering(both(fleeing, torn), 'basilica_dreadnought').secondary, true);
});

test('the computer Basilica Dreadnought starts no ram while it dodges a rock', () => {
  const rock: Setup = ({ w, s }) => {
    s.vx = 200;
    w.spawnAsteroid({ x: s.x + 100, y: s.y, vx: 0, vy: 0, r: 20 });
  };
  assert.equal(steering(both(enemyAt(400), rock), 'basilica_dreadnought').secondary, false);
});

test('the computer Basilica Dreadnought rams further round while a power-up makes it turn faster', () => {
  const quick: Setup = ({ s }) => {
    s.boost = { what: { name: 'Quick helm', color: '#ffffff', weight: 1, turnMultiplier: 4 }, t: 9, duration: 9 };
  };
  assert.equal(steering(enemyAt(300, 80), 'basilica_dreadnought').secondary, false);
  assert.equal(steering(both(enemyAt(300, 80), quick), 'basilica_dreadnought').secondary, true);
});

test('the computer Basilica Dreadnought leads by the speed of its charge from the thought that starts it', () => {
  // At the speed it has before, it would lead by 52 degrees, at that of the charge by 32.
  const { left, right, secondary } = steering(both(enemyAt(400), enemyRising(150), facing(42)), 'basilica_dreadnought');
  assert.deepEqual([left, right, secondary], [false, true, true]);
});

test('the computer Basilica Dreadnought rams an enemy that it drifts back to, as its engine waits for the turn', () => {
  const back = steering(both(enemyAt(200, 160), drifting(-190)), 'basilica_dreadnought');
  assert.deepEqual([back.thrust, back.secondary], [false, true]);
});

test('the computer Basilica Dreadnought rams with the fall of its enemy in mind', () => {
  // Beside the central body, where it is below the ship and falls away from the charge.
  const low: Setup = ({ s }) => {
    s.y = 700;
  };
  assert.equal(steering(both(low, enemyAt(350, -50)), 'basilica_dreadnought').secondary, false);
  assert.equal(steering(enemyAt(350, -50), 'basilica_dreadnought').secondary, true, 'far from it');
  const floating: Setup = ({ s, t }) => {
    t.buff = { ab: { ...ability(s.cfg, 'secondary', 'buff'), ignoreGravity: true }, t: 2 };
  };
  const { secondary } = steering(both(low, enemyAt(350, -50), floating), 'basilica_dreadnought');
  assert.equal(secondary, true, 'an enemy that gravity does not pull');
});

test('the computer Basilica Dreadnought steers a ram ahead of an enemy that flies across', () => {
  const charging: Setup = ({ s }) => {
    s.buff = { ab: ability(s.cfg, 'secondary', 'buff'), t: 2 };
  };
  const { left, thrust } = steering(both(enemyAt(400), enemyRising(150), charging), 'basilica_dreadnought');
  assert.deepEqual([left, thrust], [true, true]);
});

test('the computer Basilica Dreadnought turns to an enemy beside it in the thought that starts the ram', () => {
  const { left, thrust, secondary } = steering(enemyAt(400, 45), 'basilica_dreadnought');
  assert.deepEqual([left, thrust, secondary], [true, true, true]);
});

test('the computer pilot points its prow, not its guns, at an enemy it is about to ram', () => {
  const ram = steering(enemyAt(400, 45), 'basilica_dreadnought');
  assert.deepEqual([ram.left, ram.right], [true, false], 'swings its prow round');
  // Without the energy to ram it brings the nearer gun deck to bear instead, the other way round.
  const broadside = steering(both(enemyAt(400, 45), energy(5)), 'basilica_dreadnought');
  assert.deepEqual([broadside.left, broadside.right], [false, true]);
});

test('the computer pilot aims ahead of a moving target', () => {
  assert.equal(steering(enemyAt(400)).left, false);
  assert.equal(
    steering(
      both(enemyAt(400), ({ t }) => {
        t.vy = 200;
      }),
    ).left,
    true,
  );
});

test('the computer pilot points a held beam, which goes straight ahead, right at the enemy, and leads it with its torpedoes from further off', () => {
  const crossing: Setup = ({ t }) => {
    t.vy = 100;
  };
  assert.equal(steering(both(enemyAt(350), crossing), 'zealot_lantern').left, false, 'in the range of the beam');
  assert.equal(steering(both(enemyAt(700), crossing), 'zealot_lantern').left, true, 'out of it');
});

test('the computer pilot leads with its gun while it has not the energy for its beam', () => {
  const crossing: Setup = ({ t }) => {
    t.vy = 100;
  };
  assert.equal(steering(both(enemyAt(350), crossing, energy(3)), 'zealot_lantern').left, true);
});

test("the computer shields against a beam in range of itself, wherever the enemy's decoy is", () => {
  const shields = (decoyAt: number, shipAt: number) => {
    const at = scene(byId('tomb_scythe')),
      { w, s, t } = at;
    t.cfg = byId('red_marlin');
    assert.ok(w.useAbility(t, 'secondary'));
    beamBears(180, 'ragnarok_ark', shipAt)(at);
    w.arena.placeFrom(w.drones[0], s, fromDegrees(90), decoyAt);
    return think(at).secondary;
  };
  assert.deepEqual([shields(700, 300), shields(300, 700)], [true, false]);
});

/** Whether a computer Hex Bloom uses its field with two enemies inside it, the first nearer. */
function shutsDown(nearer: (enemy: Ship) => void, further: (enemy: Ship) => void = () => {}): boolean {
  const w = new World(exact, [byId('hex_bloom'), byId('dominion_wedge'), byId('dominion_wedge')], { seed: 2 }),
    [s, near, far] = w.ships;
  w.arena.placeFrom(near, s, fromDegrees(0), 200);
  w.arena.placeFrom(far, s, fromDegrees(90), 300);
  nearer(near);
  further(far);
  return new AIPilot(w, s).think().secondary;
}
const shutDown = (enemy: Ship) => {
  enemy.status.shutdown = 1;
};
const shielded = (enemy: Ship) => {
  enemy.shield = 9;
};

test('a computer Hex Bloom shuts down a free enemy in its field, though a nearer one is shut down already', () => {
  assert.deepEqual([shutsDown(shutDown), shutsDown(shutDown, shutDown)], [true, false]);
});

test('a computer Hex Bloom shuts down a free enemy in its field, though a nearer one has its shield up', () => {
  assert.equal(shutsDown(shielded), true);
});

test('a computer Hex Bloom keeps its field when the only enemy in it that is not shut down has its shield up', () => {
  assert.equal(shutsDown(shutDown, shielded), false);
});

test('the computer pilot webs or pulls in the enemy itself, wherever its decoy is', () => {
  const holds = (id: string, decoyAt: number, shipAt: number) => {
    const at = scene(byId(id), 'red_marlin');
    const { w, s, t } = at;
    t.energy = 24;
    w.useAbility(t, 'secondary');
    assert.equal(w.drones.length, 1);
    w.arena.placeFrom(w.drones[0], s, fromDegrees(90), decoyAt);
    enemyAt(shipAt)(at);
    return think(at).secondary;
  };
  assert.equal(holds('stasis_warden', 700, 550), true, 'in range, its decoy not');
  assert.equal(holds('stasis_warden', 300, 650), false, 'out of range, its decoy not');
  assert.equal(holds('dominion_wedge', 300, 600), true, 'far enough to pull in, its decoy not');
  assert.equal(holds('dominion_wedge', 500, 1200), false, 'out of range, its decoy not');
});

test('the computer pilot goes for a decoy that looks closer than its enemy', () => {
  const decoy: Setup = (at) => {
    const { w, s, t } = at;
    Object.assign(t, { cfg: byId('red_marlin'), energy: 24 });
    enemyAt(300, 90)(at);
    w.useAbility(t, 'secondary');
    enemyAt(400, -90)(at);
    assert.ok(w.drones.length === 1 && w.arena.distance(s, w.drones[0]) < 350);
  };
  assert.equal(steering(enemyAt(400, -90)).right, true, 'the enemy itself');
  assert.equal(steering(decoy).left, true, 'the decoy');
});

test('the computer pilot cannot see a cloaked enemy until it is close, and cruises meanwhile', () => {
  assert.equal(steering(enemyAt(400)).primary, true, 'uncloaked');
  assert.equal(steering(both(enemyAt(400), cloaked)).primary, false, 'cloaked');
  assert.equal(steering(both(enemyAt(200), cloaked)).primary, true, 'cloaked but close');
  // Nose along the orbit it cruises in: it burns until it is up to speed.
  const cruise = steering(
    both(enemyAt(400), cloaked, ({ s }) => {
      s.angle = fromDegrees(180);
    }),
  );
  assert.deepEqual([cruise.thrust, cruise.left, cruise.right], [true, false, false]);
});

test('the computer pilot sticks to a decision for its reaction time, and aims a little off', () => {
  const at = scene(byId('starwing_brawler'));
  enemyAt(300)(at);
  const pilot = new AIPilot(at.w, at.s);
  assert.equal(pilot.update().primary, true);
  enemyAt(300, 90)(at);
  assert.equal(pilot.update().primary, true, 'has not noticed yet');
  for (let t = 0; t < still.ai.reactionTime; t += at.w.dt) pilot.update();
  assert.equal(pilot.update().primary, false);

  const w = new World(still, [byId('iron_swarm'), byId('dominion_wedge')], { seed: 2 });
  const shaky = new AIPilot(w, w.ships[0]);
  const errors = Array.from({ length: 50 }, () => {
    shaky.thinkTimer = 0;
    shaky.update();
    return Math.abs(shaky.aimError);
  });
  assert.ok(Math.max(...errors) > fromDegrees(still.ai.aimErrorDegrees * 0.8));
  assert.ok(Math.max(...errors) <= fromDegrees(still.ai.aimErrorDegrees));
});

// ---------------------------------------------------------------- the central body

test('the computer pilot sees gravity bending its path into the central body', () => {
  // Crossing above it at a share of the speed of a circular orbit: a straight line passes far clear, but gravity bends a slow one in.
  const crossing = (share: number) => {
    const { w, s, t } = scene(byId('dominion_wedge'));
    Object.assign(s, { x: 0, y: 420 });
    Object.assign(t, { x: 1500, y: 420 });
    const orbit = Math.sqrt(w.GM / 420);
    s.vx = orbit * share;
    return new AIPilot(w, s).think();
  };
  assert.deepEqual([crossing(0.3).left, crossing(0.3).right], [true, false], 'turns to climb out');
  assert.deepEqual(
    [crossing(1).left, crossing(1).right],
    [false, false],
    'a circular orbit is safe: it carries on at the enemy',
  );
});

test('the computer pilot does not burn its own way into the central body', () => {
  // Coasting is safe; burning at the enemy on the far side is not.
  const pursue = (enemyBeyond: boolean) => {
    const { w, s, t } = scene(byId('dominion_wedge'));
    Object.assign(s, { x: 0, y: 540, vx: 60, angle: fromDegrees(enemyBeyond ? -90 : 90) });
    Object.assign(t, { x: 0, y: enemyBeyond ? -600 : 1300 });
    const pilot = new AIPilot(w, s);
    assert.equal(pilot.fallsIn(), false, 'not falling yet');
    return pilot.think().thrust;
  };
  assert.equal(pursue(true), false);
  assert.equal(pursue(false), true);
});

/** The pilot flies `id` for `seconds` from above the central body, an enemy held still beyond it; returns the crew lost. */
const crewLostFrom = (id: string, y: number, noseUp: boolean, seconds: number, setup: Setup = () => {}) => {
  const at = scene(byId(id), 'iron_swarm');
  const { w, s, t } = at;
  Object.assign(s, { x: 0, y, angle: fromDegrees(noseUp ? 90 : -90) });
  Object.assign(t, { x: 0, y: -250 });
  setup(at);
  t.status.shutdown = seconds;
  const pilot = new AIPilot(w, s);
  for (let i = 0; i < seconds / w.dt; i++) {
    w.step([pilot.update()]);
    Object.assign(t, { x: 0, y: -250, vx: 0, vy: 0 });
  }
  return s.cfg.crew - s.crew;
};

test('the computer pilot lets go of a tractor that would drag it into the central body', () => {
  assert.equal(crewLostFrom('dominion_wedge', 420, true, 4), 0);
});

test('the computer pilot breaks off a ram to get clear of the central body', () => {
  const ramming: Setup = ({ w }) => {
    w.step([{ secondary: true }]);
  };
  assert.equal(crewLostFrom('basilica_dreadnought', 500, false, 4, ramming), 0);
  // Away from it, the ram goes on.
  const { w, s, t } = scene(byId('basilica_dreadnought'));
  w.step([{ secondary: true }]);
  s.vx = 0;
  w.arena.placeFrom(t, s, fromDegrees(45), 400);
  const { left, thrust } = new AIPilot(w, s).think();
  assert.deepEqual([left, thrust], [true, true]);
});

test('a Kestrel on its way in fires only what its full battery would waste, and reaches less far as a Guardian', () => {
  const fires = (distance: number, spent: number, ...setups: Setup[]) => {
    const at = scene(byId('variable_kestrel'));
    both(enemyAt(distance), ...setups)(at);
    at.s.energy = at.s.cfg.energy.max - spent;
    return think(at).primary;
  };
  assert.deepEqual([fires(600, 0), fires(600, 1), fires(900, 0)], [true, false, false]);
  assert.deepEqual([fires(300, 1), fires(300, 1, asGuardian)], [true, true], 'close in it needs no full battery');
  assert.equal(fires(600, 0, asGuardian), false, "a Guardian's shots end before that");
});

test('a ship on its way in to a mode that hits no harder fires whatever its battery', () => {
  const at = scene(withAbility('variable_kestrel', 'secondary', { damageMultiplier: 1 }));
  enemyAt(600)(at);
  at.s.energy = 10;
  assert.equal(think(at).primary, true);
});

test('a Guardian leads an enemy only as far as its shots fly, a Fighter further', () => {
  const lead = (...setups: Setup[]) => {
    const at = scene(byId('variable_kestrel'));
    both(
      enemyAt(800),
      ({ t }) => {
        t.vy = 200;
      },
      ...setups,
    )(at);
    return new AIPilot(at.w, at.s).leadFor(at.s.cfg.primary, at.t);
  };
  const ahead = (seconds: number) => Math.atan2(200 * seconds, 800);
  assert.ok(Math.abs(lead() - lead(asGuardian) - (ahead(1) - ahead(0.55))) < 1e-6);
});

test('the forecast of a fall knows how fast the ship turns now, and when a buff that ignores gravity runs out', () => {
  // The same slow fall, seen in time by a ship that turns slowly and left for later by one that turns fast.
  const kestrel = scene(byId('variable_kestrel'));
  Object.assign(kestrel.s, { x: 0, y: 340 });
  const seesFall = () => new AIPilot(kestrel.w, kestrel.s).fallsIn();
  const heights = (mode: 0 | 1) => {
    asGuardian(kestrel);
    kestrel.s.mode = mode;
    let y = 150;
    while (((kestrel.s.y = y), seesFall())) y += 5;
    return y;
  };
  assert.ok(heights(1) < heights(0), 'a Guardian turns faster, so it looks less far ahead');

  const { w, s } = scene(byId('veiled_crescent'));
  Object.assign(s, { x: 0, y: 260 });
  const ab = ability(s.cfg, 'secondary', 'buff');
  const falls = (buffLeft: number) => {
    s.buff = buffLeft ? { ab, t: buffLeft } : null;
    return new AIPilot(w, s).fallsIn();
  };
  assert.deepEqual([falls(0), falls(0.05), falls(10)], [true, true, false]);
});

test('a fall counts from a little above the surface, and only stops the engine, never a boost or an escape', () => {
  // Passing just clear of the surface, but closer than the pilot likes.
  const { w, s } = scene(byId('iron_swarm'));
  const passing = (gap: number) => {
    Object.assign(s, { x: 0, y: w.centralBody.r + s.r + gap, vx: 800, vy: 0 });
    return new AIPilot(w, s).fallsIn();
  };
  assert.deepEqual([passing(20), passing(60)], [true, false]);

  // Nose on the way out at a slant, but still sinking: it must burn, though a second's burn doesn't clear it.
  const wedge = scene(byId('dominion_wedge'));
  Object.assign(wedge.s, { x: 0, y: 260, vx: 30, vy: -120, angle: fromDegrees(40) });
  assert.equal(new AIPilot(wedge.w, wedge.s).fallsIn(1), true);
  assert.equal(think(wedge).thrust, true);

  // Already ramming an enemy beyond it: coasting is safe, so the ram goes on.
  const ram = scene(byId('basilica_dreadnought'));
  ram.w.step([{ secondary: true }]);
  Object.assign(ram.s, { x: 0, y: 540, vx: 60, vy: 0, angle: fromDegrees(-90) });
  Object.assign(ram.t, { x: 0, y: -600 });
  const pilot = new AIPilot(ram.w, ram.s);
  assert.deepEqual([pilot.fallsIn(), pilot.fallsIn(1), pilot.think().thrust], [false, true, true]);
});

test('every forecast of where a ship falls counts the harder pull on a fall in the slingshot zone', () => {
  /** What the pilot of a Nova Ascendant `s` says against a Dominion Wedge `t`, with a fall pulled as gravity does and 4 times as hard. */
  const asked = (s: object, t: object, ask: (pilot: AIPilot, enemy: Ship, bomb: ProjectileAbility) => boolean) =>
    [1, 4].map((fallMultiplier) => {
      const rules = {
        ...still,
        centralBody: { ...still.centralBody, slingshot: { ...still.centralBody.slingshot!, fallMultiplier } },
      };
      const w = new World(rules, [SLOW_NOVA, byId('dominion_wedge')], { seed: 2 }),
        [me, enemy] = w.ships;
      Object.assign(me, s);
      Object.assign(enemy, t);
      return ask(new AIPilot(w, me), enemy, ability(me.cfg, 'secondary', 'projectile'));
    });
  const at = (x: number, y: number, vx: number, vy: number, angle: number) => ({
    x,
    y,
    vx,
    vy,
    angle: fromDegrees(angle),
  });
  // Its own fall.
  assert.deepEqual(
    asked(at(-300, 350, 300, -120, 0), at(0, 1200, 0, 0, 0), (p) => p.fallsIn()),
    [false, true],
  );
  // Whether its bomb catches it: it falls away from the bomb, or the enemy falls out of the bomb's way.
  assert.deepEqual(
    asked(at(18, 253, -20, 0, 330), at(200, 709, 0, 0, 90), (p, e, bomb) => bombsUs(p, bomb, e)),
    [true, false],
  );
  assert.deepEqual(
    asked(at(100, 472, 0, 0, 265), at(-18, 240, 60, 0, -90), (p, e, bomb) => bombsUs(p, bomb, e)),
    [true, false],
  );
  // Whether the bomb trips near the enemy: the enemy falls away, or its own fall clears the bomb in time.
  assert.deepEqual(
    asked(at(300, 573, 0, 0, 245), at(-2, 264, 20, 0, -90), (p, e, bomb) => willTrip(p, bomb, e)),
    [true, false],
  );
  assert.deepEqual(
    asked(at(42, 296, 20, 0, 115), at(150, 446, 0, 0, 90), (p, e, bomb) => willTrip(p, bomb, e)),
    [false, true],
  );
});

test('a ship that cannot turn at all does not hang the computer pilot', () => {
  const { w, s } = scene({ ...byId('dominion_wedge'), turnRate: degrees(0) });
  assert.equal(new AIPilot(w, s).fallsIn(), false);
});

test('no computer pilot falls into the central body from a slow start above it', () => {
  const fell: string[] = [];
  for (const cfg of ships) {
    const w = new World(exact, [cfg], { seed: 2 });
    const s = w.ships[0];
    Object.assign(s, { x: 0, y: 600, vx: Math.sqrt(w.GM / 600) * 0.4, vy: 0, angle: radians(0) });
    const pilot = new AIPilot(w, s);
    for (let i = 0; i < 10 / w.dt; i++) w.step([pilot.update()]);
    if (s.crew < cfg.crew) fell.push(cfg.id);
  }
  assert.deepEqual(fell, []);
});

test('how far off the computer pilot may aim and still fire is a setting', () => {
  /** Does Starwing Brawler's pilot fire its gun when aimed `off` degrees from a small ship 400 away? */
  const fires = (off: number, shot = config.ai.minimumAimToleranceDegrees.shot) => {
    const ai = {
      ...still.ai,
      aimErrorDegrees: degrees(0),
      minimumAimToleranceDegrees: { ...still.ai.minimumAimToleranceDegrees, shot },
    };
    const w = new World({ ...still, ai }, [byId('starwing_brawler'), byId('talon_interceptor')], { seed: 2 });
    const [s, t] = w.ships;
    s.x = 0;
    s.y = 400;
    s.vx = s.vy = 0;
    s.angle = fromDegrees(off);
    t.x = 400;
    t.y = 400;
    t.vx = t.vy = 0;
    return new AIPilot(w, s).update().primary;
  };
  // The floor ships as 6 degrees.
  assert.equal(fires(4), true);
  assert.equal(fires(9), false);
  assert.equal(fires(9, degrees(12)), true, 'a looser floor fires');
  assert.equal(fires(4, degrees(2)), false, 'a tighter one holds fire (the target itself spans under 3 degrees)');
});

/**
 * One enemy shot `ahead` to our right, flying left at 400 a second (from 200, half a second away), passing `clear` beyond our hull:
 * does the pilot take it for one that is coming?
 */
function threatens(clear: number | 'dead on', extra: Record<string, unknown> = {}, ahead = 200): boolean {
  const { w, s, t } = duel('formic_breaker', 'starwing_brawler'); // Starwing Brawler's gun fires one plain shot
  const plain = {
    homing: null,
    drift: null,
    orbit: null,
    returns: null,
    explode: null,
    zone: null,
    well: null,
    triggerRadius: 0,
  };
  t.energy = t.cfg.energy.max;
  t.cd.primary = 0;
  w.useAbility(t, 'primary');
  assert.equal(w.projectiles.length, 1);
  Object.assign(
    w.projectiles[0],
    { x: s.x + ahead, y: s.y + s.r + (clear === 'dead on' ? -s.r : clear), vx: -400, vy: 0 },
    plain,
    extra,
  );
  return incoming(new AIPilot(w, s), 1);
}
const bomb = (radius: number, proximity?: number) => ({ explode: { radius, damage: 5, proximity } });
/** Things that can hurt from further off, or can still turn in, count although they would pass 100 clear. */
const SHOTS: [string, boolean, Parameters<typeof threatens>][] = [
  ['a shot dead on', true, ['dead on']],
  ['a shot that clips its hull', true, [0]],
  ['a plain shot passing 100 clear', false, [100]],
  ['a shot flying away', false, [100, { vx: 400 }]],
  ['a mine with a 150 trigger', true, [100, { triggerRadius: 150 }]],
  ['a bomb with a 150 blast', true, [100, bomb(150)]],
  ['a bomb whose blast falls short', false, [100, bomb(60)]],
  ['a bomb still too far off to touch it', false, [200, bomb(240), 900]],
  ['a bomb whose trigger it reaches sooner than its hull', true, [200, bomb(240, 220), 550]],
  ['the same bomb with no trigger', false, [200, bomb(240), 550]],
  [
    "a bomb with a mine's trigger too, of which the wider counts",
    true,
    [200, { ...bomb(240, 220), triggerRadius: 40 }, 550],
  ],
  ['a shot that leaves a storm', true, [100, { zone: { radius: 150 } }]],
  ['a shot that leaves a gravity well', true, [100, { well: { radius: 150 } }]],
  ['a homing shot', true, [100, { homing: { turnRate: 90 } }]],
  ['a drifting shot', true, [100, { drift: { acceleration: 100 } }]],
  ['an orbiting shot', true, [100, { orbit: { radius: 50 } }]],
  ['a disc that comes back', true, [100, { returns: { after: 1 } }]],
];
for (const [what, coming, shot] of SHOTS) {
  test(`the computer pilot ${coming ? 'reacts to' : 'takes no notice of'} ${what}`, () =>
    assert.equal(threatens(...shot), coming));
}

test('the computer pilot knows when a nova that waits for its owner to get clear goes off', () => {
  /** A nova thrown at an enemy this far ahead: when does it hurt it, and what do both pilots make of that? */
  const thrown = (distance: number, patch: object = {}) => {
    const { w, s, t } = duel('nova_ascendant', 'dominion_wedge', {
      aCfg: withAbility('nova_ascendant', 'secondary', patch),
      rules: weightless,
    });
    t.x = s.x + distance;
    const expected = flightTime(new AIPilot(w, s), ability(s.cfg, 'secondary', 'projectile'), t);
    w.step([{ secondary: true }]);
    const bomb = w.projectiles[0],
      pilot = new AIPilot(w, t);
    hold(w, 0.3, [{}], s, t);
    const from = w.time,
      stops = (shield: number) => {
        t.shield = shield;
        const is = shieldStops(pilot, bomb);
        t.shield = 0;
        return is;
      };
    const [short, long] = [stops(0.3), stops(2)];
    while (t.crew === t.cfg.crew) hold(w, w.dt, [{}], s, t);
    return { expected, took: w.time, left: w.time - from, short, long };
  };
  for (const distance of [380, 450, 600]) {
    const { expected, took, left, short, long } = thrown(distance);
    assert.ok(Math.abs(expected - took) < 0.1, `${distance} away: expected after ${expected}, went off after ${took}`);
    assert.ok(left > 0.3);
    assert.deepEqual([short, long], [false, true], `${distance} away: only the shield that is still up then stops it`);
  }
  // Without the wait it goes off as soon as the enemy is near enough, and with a timer only at the end.
  const { hurtsOwner: _, ...harmless } = ability(byId('nova_ascendant'), 'secondary', 'projectile').explode!;
  const { expected, took } = thrown(450, { explode: harmless });
  assert.ok(Math.abs(expected - took) < 0.1 && took < 0.9, `expected after ${expected}, went off after ${took}`);
  const { w, s, t } = duel('nova_ascendant', 'dominion_wedge', { rules: weightless });
  const nova = ability(s.cfg, 'secondary', 'projectile');
  t.x = 600;
  assert.ok(
    flightTime(new AIPilot(w, s), { ...nova, fuse: true }, t) > flightTime(new AIPilot(w, s), nova, t) + 0.5,
    'a timer takes no notice of the trigger',
  );
});

test('the forecast that a nova will trip on the enemy knows the central body and the time it takes to arm', () => {
  const { w, s, t } = duel('nova_ascendant', 'dominion_wedge', { rules: weightless }),
    { r } = w.centralBody;
  const nova = ability(s.cfg, 'secondary', 'projectile'),
    trips = (ab = nova) => willTrip(new AIPilot(w, s), ab, t);
  /** We are to the left of the central body, this high, and the enemy is beyond it, 150 higher. */
  const across = (y: number) => {
    Object.assign(s, { x: -r - 150, y });
    Object.assign(t, { x: s.x + 450, y: y + 150 });
  };
  across(r + 60);
  assert.equal(trips(), true, 'over the central body');
  across(0);
  assert.equal(trips(), false, 'into it');
  // One that need not wait for us, and ends before or after it is armed.
  const { hurtsOwner: _, ...explode } = nova.explode!,
    quick = { ...nova, lifetime: 0.24, explode };
  Object.assign(s, { x: 0, y: 1000 });
  Object.assign(t, { x: 200, y: 1000 });
  assert.equal(trips(quick), false, 'gone before it is armed');
  assert.equal(trips({ ...quick, lifetime: 0.5 }), true);
});

test('the computer brawler reverses course when rushing into a close enemy, not when drawing away', () => {
  const { w, s, t } = duel('starwing_brawler', 'iron_swarm');
  const pilot = new AIPilot(w, s);
  t.x = 180; // inside 0.6 of the brawler's preferred range
  s.energy = s.cfg.energy.max;
  s.vx = 300; // rushing in
  assert.equal(pilot.think().secondary, true);
  s.vx = -300; // drawing away
  assert.equal(pilot.think().secondary, false);
});

test('the AI reels an enemy in with a tractor only from beyond the range it likes to fight at', () => {
  const holds = (gap: number) => {
    const { w, s, t } = duel('dominion_wedge', 'iron_swarm');
    s.y = t.y = 1100; // too far from the planet to be falling
    t.x = s.x + gap;
    return new AIPilot(w, s).update().secondary;
  };
  const preferred = byId('dominion_wedge').ai!.preferredRange!;
  assert.equal(holds(preferred + 150), true, 'beyond it');
  assert.equal(holds(preferred - 100), false, 'inside it');
});

test('the computer pilot does not dive or blink to somewhere close to the central body', () => {
  const dives = (bodyAhead: number, id = 'teardrop_probe') => {
    const { w, s, t } = duel(id, 'dominion_wedge');
    s.y = t.y = 0;
    s.x = -bodyAhead;
    t.x = s.x + 200;
    // The Weaver blinks to dodge: give it something to dodge.
    w.useAbility(t, 'primary');
    const shot = w.projectiles[0];
    Object.assign(shot, { x: s.x + s.r + 40, y: 0, vx: -400, vy: 0 });
    return new AIPilot(w, s).think().secondary;
  };
  for (const id of ['teardrop_probe', 'umbral_weaver']) {
    const jump = ability(byId(id), 'secondary', 'blink').distance;
    assert.equal(dives(jump + 40, id), false, `${id} would land inside it, and so come out beside it`);
    assert.equal(dives(jump + 180, id), false, `${id} would land in front of it`);
    assert.equal(dives(jump + 800, id), true, `${id} has room to land`);
  }
});

test('the computer pilot still blinks out of a fall when the landing is close to the central body, but further out', () => {
  const { w, s, t } = duel('umbral_weaver', 'dominion_wedge', {
    aCfg: withAbility('umbral_weaver', 'secondary', { distance: 100 }),
  });
  t.x = -2000;
  s.x = w.centralBody.r + s.r + 20;
  s.y = 0;
  s.vx = -100; // falling in, nose pointing straight out
  assert.equal(new AIPilot(w, s).think().secondary, true);
});

test('while a beam charges, the computer pilot aims that beam and not its main gun', () => {
  const steer = (charging: boolean) => {
    const w = new World(
      { ...still, ai: { ...still.ai, aimErrorDegrees: degrees(0) } },
      [byId('dawnstar_battleship'), byId('iron_swarm')],
      { seed: 2 },
    );
    const [s, t] = w.ships;
    s.x = 0;
    s.y = 900;
    s.angle = radians(0);
    t.x = 600;
    t.y = 900;
    t.vy = 200; // straight ahead, crossing
    if (charging) s.charging = { ab: ability(s.cfg, 'secondary', 'beam'), slot: 'secondary', t: 1 };
    const { left, right } = new AIPilot(w, s).think();
    return { left, right };
  };
  assert.deepEqual(steer(false), { left: true, right: false }, 'leads the target for its bolts');
  assert.deepEqual(steer(true), { left: false, right: false }, 'keeps an instant beam right on it');
});

test('the pilot folds in with a jump that lands far back, or a ship that fights close in', () => {
  const folds = (cfg: ShipConfig, enemySpeed = 0, distance = 1000) => {
    const at = scene(cfg);
    both(enemyAt(distance), enemyDrifting(enemySpeed))(at);
    return think(at).secondary;
  };
  const navigator = byId('fold_navigator');
  const farBack = withAbility('fold_navigator', 'secondary', { behindDistance: 500 });
  assert.ok(folds(farBack));
  assert.ok(!folds(farBack, 400), 'but not where it would be left behind');
  assert.ok(!folds(farBack, 0, 600), 'nor from about as far as it would land: it would fold again at once');
  for (const preferredRange of [0, 100])
    assert.ok(folds({ ...navigator, ai: { ...navigator.ai, preferredRange } }), `${preferredRange}`);
});

/** A Fold Navigator starting to fold toward an enemy at rest dead ahead, which has turned its nose to our left. */
function folding() {
  const at = scene(byId('fold_navigator'));
  both(enemyAt(800), enemyFacing(60), energy(5))(at); // too little energy to fold again
  at.s.spool = { ab: ability(at.s.cfg, 'secondary', 'teleport'), t: 0.5 };
  return at;
}
/** The same with the enemy flying off the way it faces. */
function foldingAfterAFlyer() {
  const at = folding();
  Object.assign(at.t, { vx: 60, vy: 100 });
  return at;
}
const turnsAndBurns = (at: Scene) => [think(at).left, think(at).thrust];

test('before its fold spools up, the pilot flies straight at the enemy', () => {
  const at = folding();
  at.s.spool = null;
  assert.deepEqual(turnsAndBurns(at), [false, true]);
});

// Flying toward it would end in its back.
test('while its fold spools up, the pilot turns the way an enemy at rest faces, without burning', () => {
  assert.deepEqual(turnsAndBurns(folding()), [true, false]);
});

test('while its fold spools up, the pilot catches up with an enemy the way that one flies', () => {
  assert.deepEqual(turnsAndBurns(foldingAfterAFlyer()), [true, true]);
});

test('while its fold spools up, the pilot stops burning once faster than the enemy', () => {
  const at = foldingAfterAFlyer();
  Object.assign(at.s, { vx: 90, vy: 150 });
  assert.equal(think(at).thrust, false);
});

test('while its fold spools up, the pilot turns right after an enemy that faces that way', () => {
  const at = foldingAfterAFlyer();
  Object.assign(at.s, { vx: 90, vy: 150 });
  enemyFacing(-60)(at);
  assert.equal(think(at).right, true);
});

test('while its fold spools up, the pilot turns the way the enemy is turning', () => {
  const at = foldingAfterAFlyer();
  Object.assign(at.s, { vx: 90, vy: 150 });
  both(enemyFacing(0), enemyTurning('left'))(at);
  assert.equal(think(at).left, true);
});

test('the pilot starts to line up in the same thought as it folds', () => {
  const at = scene(byId('fold_navigator'));
  both(enemyAt(800, 20), enemyFacing(-50))(at); // the enemy itself is to our left
  const { secondary, left, right } = think(at);
  assert.deepEqual({ secondary, left, right }, { secondary: true, left: false, right: true });
});

/** What it does with an enemy that can do it no harm (yet) `distance` to its right, and another ship just further off, behind it, with its nose on it. */
function withASecondEnemy(
  id: string,
  near: string,
  distance: number,
  second: string,
  setup: (other: Ship, near: Ship, s: Ship, w: World) => void = () => {},
): Input {
  const w = new World(exact, [byId(id), byId(near), byId(second)], { seed: 2 }),
    [s, t, other] = w.ships;
  w.time = 10;
  Object.assign(s, { x: 0, y: 1100, vx: 0, vy: 0, angle: radians(0) });
  Object.assign(t, { x: distance, y: 1100, vx: 0, vy: 0, angle: radians(0) });
  Object.assign(other, { x: -distance - 1, y: 1100, vx: 0, vy: 0, angle: radians(0) });
  setup(other, t, s, w);
  return new AIPilot(w, s).think();
}
type SecondEnemy = Parameters<typeof withASecondEnemy>[4];
const LEFT = radians(Math.PI);

test('in a melee the computer pilot shields against a beam of any enemy it can see, not only of the nearest', () => {
  const shields = (setup?: SecondEnemy) =>
    withASecondEnemy('tomb_scythe', 'dominion_wedge', 400, 'ragnarok_ark', setup).secondary;
  assert.equal(shields(), true);
  assert.equal(
    shields((other) => {
      other.angle = LEFT;
    }),
    false,
    'turned away',
  );
  assert.equal(
    shields((other) => {
      other.cloak = 5;
    }),
    false,
    'cloaked, and too far off to notice',
  );
  assert.equal(
    shields((other) => {
      other.alive = false;
    }),
    false,
    'a wreck',
  );
  assert.equal(
    shields((other, _, s) => {
      other.side = s.side;
    }),
    false,
    'an ally',
  );
});

test('in a melee the computer pilot does not shield against a beam that another ship blocks', () => {
  const shields = (setup: SecondEnemy) =>
    withASecondEnemy('tomb_scythe', 'dominion_wedge', 210, 'ragnarok_ark', (other, near, s, w) => {
      Object.assign(other, { x: 420, angle: LEFT });
      setup!(other, near, s, w);
    }).secondary;
  assert.equal(
    shields(() => {}),
    false,
  );
  assert.equal(
    shields((_, near) => {
      near.y += 200;
    }),
    true,
    'out of its way',
  );
  assert.equal(
    shields((other, near) => {
      near.side = other.side;
    }),
    true,
    'its own ally, which it passes',
  );
  assert.equal(
    shields((other) => {
      other.cfg = withAbility('ragnarok_ark', 'primary', { pierces: true });
    }),
    true,
    'one that goes through',
  );
  assert.equal(
    shields((_, near) => {
      near.cfg = byId('iron_swarm');
      near.r = near.cfg.radius;
    }),
    true,
    'a ship so small that the beam can hit ours past it',
  );
});

test('in a melee the computer pilot uses its evasive field against the beam of any enemy, too', () => {
  const evades = (setup?: SecondEnemy) =>
    withASecondEnemy('wraithsong_corsair', 'dominion_wedge', 400, 'ragnarok_ark', setup).secondary;
  assert.equal(evades(), true);
  assert.equal(
    evades((other) => {
      other.angle = LEFT;
    }),
    false,
    'turned away',
  );
});

const behindTheOther: SecondEnemy = (other) => {
  Object.assign(other, { x: 600, angle: LEFT });
};
const pointsAway: SecondEnemy = (other) => {
  other.angle = LEFT;
};
/** The enemy thrown at and how far off it is, the second enemy and where, and whether the pilot throws its nova. */
const NOVAS: [string, string, number, string, SecondEnemy | undefined, boolean][] = [
  [
    'does not throw a nova that another enemy would shoot down beside it',
    'dominion_wedge',
    420,
    'dominion_wedge',
    undefined,
    false,
  ],
  ['throws a nova past an enemy whose guns point away', 'dominion_wedge', 420, 'dominion_wedge', pointsAway, true],
  [
    'throws a nova with a second enemy too far off to matter',
    'dominion_wedge',
    420,
    'dominion_wedge',
    (other) => {
      other.x = -1800;
    },
    true,
  ],
  [
    'does not throw a nova within reach of a gun beyond the target',
    'dominion_wedge',
    420,
    'teardrop_probe',
    behindTheOther,
    false,
  ],
  [
    'throws a nova that the gun beyond the target does not reach',
    'dominion_wedge',
    420,
    'umbral_weaver',
    behindTheOther,
    true,
  ],
  // The one it throws at may fly on toward the nova.
  [
    'counts the gun of the one it throws at from a little out of reach',
    'ravager_hulk',
    450,
    'dominion_wedge',
    pointsAway,
    false,
  ],
  [
    'throws a nova at an enemy a little out of reach whose gun points away',
    'ravager_hulk',
    450,
    'dominion_wedge',
    (other, near) => {
      other.angle = LEFT;
      near.angle = radians(Math.PI / 2);
    },
    true,
  ],
];
for (const [what, target, distance, second, setup, throws] of NOVAS) {
  test(`in a melee the computer pilot ${what}`, () => {
    assert.equal(withASecondEnemy('nova_ascendant', target, distance, second, setup).secondary, throws);
  });
}

test('a rock that the pilot lets fly hits an enemy that flies past, though it goes no faster than anything may once it is loose', () => {
  let thrown = 0;
  for (let off = 200; off < 360; off += 2)
    for (const vy of [-350, 350]) {
      const at = scene(byId('scrap_krusha'));
      enemyAt(500)(at);
      at.t.vy = vy;
      whirlingRock(off)(at);
      const { w, s, t } = at,
        [rock] = w.asteroids;
      if (!think(at).secondary) continue;
      thrown++;
      let nearest = Infinity;
      w.onEvent = (e) => {
        if (e.type === 'bump') nearest = 0;
      };
      w.step([{ secondary: true }]);
      assert.equal(rock.held, undefined);
      for (let i = 0; i < 1.3 / w.dt; i++) {
        w.step([{}]);
        nearest = Math.min(nearest, w.arena.distance(rock, t) - rock.r - t.r);
      }
      assert.ok(nearest <= 1, `let go at ${off}, ${vy}: ${nearest} wide`);
      assert.ok(s.alive);
    }
  assert.ok(thrown > 4, `${thrown}`);
});

test('a pilot of any skill thinks often enough to find the moment to let a rock fly', () => {
  for (const [skill, share] of [
    ['easy', 0.5],
    ['normal', 0.8],
    ['hard', 0.8],
  ] as const) {
    let thrown = 0,
      whirls = 0;
    for (const distance of [300, 400, 500])
      for (let off = 0; off < 360; off += 15) {
        const at = scene(byId('scrap_krusha'));
        enemyAt(distance, 40)(at);
        whirlingRock(off)(at);
        const { w, s } = at,
          [rock] = w.asteroids,
          claw = w.projectiles[0],
          pilot = new AIPilot(w, s, skill);
        Object.assign(s, { vx: 0, vy: 0 });
        pilot.thinkTimer = (off / 360) * 0.1;
        while (claw.whirl && rock.held) w.step([{ secondary: pilot.update().secondary }]);
        whirls++;
        if (!rock.held && rock.alive) thrown++;
      }
    assert.ok(thrown / whirls >= share, `${skill}: ${thrown} of ${whirls}`);
  }
});

test('a pilot does not steer clear of a rock that hangs on a claw, which bumps into nothing', () => {
  const dodges = (held: boolean) => {
    const { w, s, t } = scene(byId('red_marlin'));
    const rock = w.spawnAsteroid({ x: s.x + 90, y: s.y + 5, r: 20, vx: -300, vy: 0 });
    if (held) rock.held = { by: 1, side: t.side, x: 0, y: 0 };
    const { left, right } = new AIPilot(w, s).think();
    return left || right;
  };
  assert.deepEqual([dodges(false), dodges(true)], [true, false]);
});

/** A ship `id` at (0, 1100) facing right, and the others: which ship, on which side, how far off and how many degrees round from its nose. */
function crowd(id: string, ...others: { id: string; side: number; at: number; degreesOff: number }[]) {
  const w = new World(
    exact,
    seated([byId(id), ...others.map((o) => byId(o.id))], { sides: [0, ...others.map((o) => o.side)] }),
    { seed: 2 },
  );
  w.time = 10;
  const [s, ...rest] = w.ships;
  Object.assign(s, { x: 0, y: 1100, vx: 0, vy: 0, angle: radians(0) });
  rest.forEach((o, i) => {
    w.arena.placeFrom(o, s, fromDegrees(others[i].degreesOff), others[i].at);
    o.vx = o.vy = 0;
  });
  return { w, s, rest };
}

test('the computer judges a beam that tracks by the shield of the ship it would track, not of the nearest', () => {
  const burns = (shielded: number) => {
    const { w, s, rest } = crowd(
      'concord_explorer',
      { id: 'dominion_wedge', side: 1, at: 200, degreesOff: 80 },
      { id: 'dominion_wedge', side: 1, at: 300, degreesOff: 5 },
    );
    rest[shielded].shield = 3;
    return new AIPilot(w, s).think().primary;
  };
  assert.deepEqual([burns(0), burns(1)], [true, false]);
});

test('the computer does not shield against a beam that tracks somebody else', () => {
  const shields = (friendAt: number) => {
    const {
      w,
      rest: [scythe],
    } = crowd(
      'concord_explorer',
      { id: 'tomb_scythe', side: 1, at: 300, degreesOff: 14 },
      { id: 'dominion_wedge', side: 1, at: friendAt, degreesOff: -14 },
    );
    return new AIPilot(w, scythe).think().secondary;
  };
  assert.deepEqual([shields(200), shields(500)], [false, true]);
});

test('a pilot knows when it is getting out of the way of something', () => {
  const at = scene(byId('talon_interceptor')),
    pilot = new AIPilot(at.w, at.s);
  pilot.think();
  assert.equal(pilot.inDanger, false, 'at rest, far out');
  Object.assign(at.s, { y: 420, vy: -250 });
  pilot.think();
  assert.equal(pilot.inDanger, true, 'falling into the central body');
});
