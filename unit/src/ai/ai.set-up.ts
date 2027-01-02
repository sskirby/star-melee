// What the tests of the computer pilot share: a position that holds still, which the pilot is asked once what it would do,
// ways to change that position, and a row of a table of decisions.
import { byId, put, still, stillAsteroid, withAbility } from '../sim/arena.ts';
import { degrees, fromDegrees, radians } from '../../../src/maths/angles.ts';
import { Fight } from '../../../src/sim/fight.ts';
import { type Projectile, type Ship } from '../../../src/sim/world/world.ts';
import {
  type AbilityType,
  type DroneType,
  type Input,
  type PowerUpKind,
  type FittedShip,
  type ShipConfig,
  type Slot,
} from '../../../src/config/types.ts';
import { AIPilot } from '../../../src/ai/ai.ts';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { ability, readJson } from '../../support/helpers.ts';
import { type Mine, type Transport } from '../../../src/sim/world/entities.ts';
import { type Point } from '../../../src/sim/space/motion.ts';
import { spawnPowerUp } from '../../../src/sim/hazards/power-up.ts';
import assert from 'node:assert/strict';
import type { Side } from '../../../src/sim/world/sides.ts';
import { shipNumber } from '../../../src/sim/world/seats.ts';

/** A pilot that aims exactly, so a test's angles mean what they say. */
export const exact = { ...still, ai: { ...still.ai, aimErrorDegrees: degrees(0) } };

export interface Scene {
  w: Fight;
  s: Ship;
  t: Ship;
}

export type Setup = (scene: Scene) => void;

/** The pilot's ship far above the central body, at rest and facing right, with an enemy at rest 500 to its right facing away. */
export function scene(cfg: FittedShip, foe = 'dominion_wedge'): Scene {
  const w = new Fight(exact, [cfg, byId(foe)], { seed: 2 });
  w.time = 10; // past the start, when a pilot may hold back
  const [s, t] = w.ships;
  put(s, 0, 1100, { angle: radians(0) });
  put(t, 500, 1100, { angle: radians(0) });
  return { w, s, t };
}

export const think = ({ w, s }: Scene): Input => new AIPilot(w, s).think();

/** What the pilot of this ship does in that position. */
export function decide(setup: Setup, ship: FittedShip = byId('starwing_brawler')): Input {
  const at = scene(ship);
  setup(at);
  return think(at);
}

/** The furthest off, in steps of 10, that the computer in this ship fires its main gun at an enemy in front of it. */
export const firesUpTo = (ship: FittedShip): number =>
  Math.max(
    ...Array.from({ length: 200 }, (_, i) => i * 10).filter((d) => d >= 100 && decide(enemyAt(d), ship).primary),
  );

const campaign = campaignRules(loadConfig(readJson));

/** The kind of power-up that shields. */
export const shieldKind = (w: Fight): PowerUpKind => w.game.powerUps.kinds.find((k) => k.shieldSeconds)!;

/** A power-up of this kind, all there, at rest at this place. */
export function powerUpAt(w: Fight, what: PowerUpKind, { x, y }: Point, more: { r?: number } = {}) {
  return put(spawnPowerUp(w, what)!, x, y, { presence: 1, ...more });
}

/** A mine of a side's field, at rest here and ready. */
export function mineAt(w: Fight, side: Side, { x, y }: Point, more: Partial<Mine> = {}): Mine {
  const mine: Mine = {
    id: w.nextId++,
    kind: 'mine',
    side,
    x,
    y,
    vx: 0,
    vy: 0,
    r: 12,
    mass: 1,
    alive: true,
    hp: 1,
    orbit: radians(0),
    out: 0,
    fuse: 0,
    presence: 1,
    spec: campaign.mines,
    ...more,
  };
  w.mines.push(mine);
  return mine;
}

/** A transport of a side's convoy, at rest here. */
export function transportAt(w: Fight, side: Side, { x, y }: Point): Transport {
  const transport = {
    id: w.nextId++,
    kind: 'transport',
    side,
    x,
    y,
    vx: 0,
    vy: 0,
    r: 40,
    mass: 90,
    angle: 0,
    hp: 20,
    maxHp: 20,
    alive: true,
    spec: { speed: 60 },
  } as unknown as Transport;
  w.transports.push(transport);
  return transport;
}

/** A tear of `owner`'s round this place, which slows all in it. */
export function tearAt(w: Fight, owner: Ship, { x, y }: Point): void {
  w.zones.push({ x, y, vx: 0, vy: 0, radius: 400, pace: 0.2, owner } as Fight['zones'][number]);
}

/** Flies the ships for a while, each by its pilot: one without presses nothing. */
export function fly(w: Fight, seconds: number, pilots: readonly (AIPilot | undefined)[]): void {
  for (let i = 0; i < seconds / w.dt; i++) w.step(pilots.map((p) => p?.update() ?? {}));
}

/** Angles all the way round, an eighth of a turn apart. */
export const EIGHT_WAYS = Array.from({ length: 8 }, (_, k) => (k * Math.PI) / 4);

/** Flies the first ship by its pilot until the platform has fired, or for 10 seconds. */
export function flyUntilFired(w: Fight, pilot: AIPilot, platform: { rest: number }): void {
  while (platform.rest === 0 && w.time < 10) w.step([pilot.update()]);
}

/** The enemy is `distance` away, `degreesOff` to the left of where our nose points. */
export const enemyAt =
  (distance: number, degreesOff = 0): Setup =>
  ({ w, s, t }) => {
    w.arena.placeFrom(t, s, fromDegrees(degreesOff), distance);
  };

export const drifting =
  (vx: number): Setup =>
  ({ s }) => {
    s.vx = vx;
  };

/** Our own nose turned this way. */
export const facing =
  (deg: number): Setup =>
  ({ s }) => {
    s.angle = fromDegrees(deg);
  };

export const enemyFacing =
  (deg: number): Setup =>
  ({ t }) => {
    t.angle = fromDegrees(deg);
  };

export const enemyDrifting =
  (vx: number): Setup =>
  ({ t }) => {
    t.vx = vx;
  };

/** The enemy's shield (as from its own ability or a power-up) has this long to go. */
export const enemyShield =
  (seconds: number): Setup =>
  ({ t }) => {
    t.shield = seconds;
  };

export const limpetsOn =
  (n: number): Setup =>
  ({ t }) => {
    t.limpets = Array.from({ length: n }, (_, id) => ({
      id,
      does: ability(byId('mire_leech'), 'secondary', 'summon').limpet!,
      x: 0,
      y: 0,
      r: 8,
      player: shipNumber(0),
      hull: '#ffffff',
    }));
  };

export const shield =
  (seconds: number): Setup =>
  ({ s }) => {
    s.shield = seconds;
  };

export const enemyRising =
  (vy: number): Setup =>
  ({ t }) => {
    t.vy = vy;
  };

export const energy =
  (amount: number): Setup =>
  ({ s }) => {
    s.energy = amount;
  };

export const both =
  (...setups: Setup[]): Setup =>
  (scene) => {
    for (const setup of setups) setup(scene);
  };

export const enemyShutDown =
  (seconds: number): Setup =>
  ({ t }) => {
    t.status.shutdown = seconds;
  };

/** The first drone has latched on to our hull, this far to its side. */
export const latchedOn =
  (offY: number): Setup =>
  ({ w, s }) => {
    Object.assign(w.drones[0], { attached: s, offX: 0, offY });
  };

/** The enemy has the abilities of this ship. */
export const enemyArmedAs =
  (id: string): Setup =>
  ({ t }) => {
    t.cfg = byId(id);
  };

/** An enemy shot (a Talon's plain bolt unless `extra` says otherwise) this far above us, coming at us at 400 a second. */
export const shotAt =
  (gap: number, extra: Partial<Projectile> = {}): Setup =>
  ({ w, s, t }) => {
    const talon = new Fight(exact, [byId('talon_interceptor')], { seed: 1 });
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

/** What makes a shot home in. */
export const HOMING: Partial<Projectile> = { homing: { turnRate: degrees(90), acceleration: 0, maxSpeed: 400 } };

/** A Nova Ascendant whose bomb is slow enough for gravity, and for how everybody drifts, to matter. */
export const SLOW_NOVA = withAbility('nova_ascendant', 'secondary', { speed: 220 });

/** Falling at the central body from just above it, our nose `degreesOff` from straight away from it. */
export const falling =
  (degreesOff: number): Setup =>
  ({ w, s }) => {
    Object.assign(s, { x: 0, y: w.centralBody.r + s.r + 30, vy: -100, angle: fromDegrees(90 + degreesOff) });
  };

/** We drift at a rock this far ahead. */
export const rockInTheWay =
  (ahead: number): Setup =>
  ({ w, s }) => {
    s.vx = 200;
    stillAsteroid(w, s.x + ahead, s.y, 20);
  };

export interface Row {
  ship: ShipConfig;
  slot: Slot;
  type: AbilityType;
  decision: string;
  /** Where the pilot must press (or hold) the button... */
  press: Setup;
  /** ...and where it must not. */
  leave: Setup;
}

/** The ship's beam has this many seconds left to charge. */
export const charge = (who: Ship, left: number) => {
  who.charging = { ab: ability(who.cfg, 'primary', 'beam'), slot: 'primary', t: left };
};

/** The ship (we, or the enemy) has its key down on such a beam, with its battery spent. */
export const holds = (who: Ship, left: number) => {
  charge(who, left);
  who.energy = 0;
};

export function holdingBeam(left: number): Setup {
  return ({ s }) => holds(s, left);
}

/** Has been charging its shot for this share of the longest charge. */
export function charging(share: number): Setup {
  return ({ s }) => {
    const ab = ability(s.cfg, 'primary', 'projectile');
    s.holdCharge = { ab, slot: 'primary', t: ab.holdCharge!.maxTime * share };
  };
}

/** Our storm is in flight, with this Setup's say on where. */
export function stormAt(place: (t: Ship) => { x: number; y: number }): Setup {
  return ({ w, s, t }) => {
    w.useAbility(s, 'secondary');
    s.heldProjectile.secondary = true;
    s.cd.secondary = 0;
    assert.equal(w.projectiles.length, 1);
    Object.assign(w.projectiles[0], place(t));
  };
}

/** Our storm is in flight, this far short of the enemy's hull. */
export function stormShortOfEnemyBy(gap: number): Setup {
  return stormAt((t) => ({ x: t.x - t.r - gap, y: t.y }));
}

/** Our crystal is in flight, this far short of the enemy's hull. */
export function crystalShortOfEnemyBy(gap: number): Setup {
  return ({ w, s, t }) => {
    w.useAbility(s, 'primary');
    s.heldProjectile.primary = true;
    s.cd.primary = 0;
    assert.equal(w.projectiles.length, 1);
    w.projectiles[0].x = t.x - t.r - gap;
  };
}

/** A rock hanging this far from us, so far round from our nose. */
export function rockAt(distance: number, degreesOff = 0): Setup {
  return ({ w, s }) => {
    w.arena.placeFrom(stillAsteroid(w, 0, 0, 20), s, fromDegrees(degreesOff), distance);
  };
}

/** An enemy shot this far ahead of us, coming straight at us (or hanging there, at speed 0), with this long left. */
export function shotAhead(distance: number, speed = 400, left = 5): Setup {
  return (at) => {
    shotAt(0, { vx: -speed, vy: 0, age: 0, lifetime: left })(at);
    at.w.arena.placeFrom(at.w.projectiles[0], at.s, radians(0), distance);
  };
}

export function cloaked({ t }: Scene): void {
  t.cloak = 3;
}

/** An enemy with a beam (a Ragnarok Ark, unless another is named) 300 to our right (or as far as given), its nose `degreesOff` from pointing the way we face, or as far off as given. */
export function beamBears(degreesOff: number, foe = 'ragnarok_ark', distance = 300): Setup {
  return ({ w, s, t }) => {
    Object.assign(t, { cfg: byId(foe), r: byId(foe).radius, angle: fromDegrees(degreesOff) });
    w.arena.placeFrom(t, s, radians(0), distance);
  };
}

/** A Mire Leech's mine this far from us, coming at us at 250. */
export function mineComing(distance: number): Setup {
  return shotAt(distance, { ...ability(byId('mine_layer'), 'secondary', 'projectile'), speed: 250 });
}

/** The enemy is this far to our right, and the line to it passes the central body, half way, with this much room (or, if negative, goes this deep into it). */
export function pastTheBody(distance: number, room: number): Setup {
  return ({ w, s, t }) => {
    const y = w.centralBody.r + room;
    Object.assign(s, { x: -distance / 2, y });
    Object.assign(t, { x: distance / 2, y });
  };
}

/** One of the enemy's drones this far off, on its way to us or home. */
export function droneAt(distance: number, type: DroneType, returning = false): Setup {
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
export function leechOnUs(scene: Scene): void {
  droneAt(0, 'leech')(scene);
  latchedOn(10)(scene);
  scene.w.drones[0].drain = 20;
}

export function crewLeft(share: number): Setup {
  return ({ s }) => {
    s.crew = Math.floor(s.crewMax * share);
  };
}

export function rushingIn({ s }: Scene): void {
  s.vx = s.cfg.maxSpeed * 0.9;
}

export function asGuardian({ s }: Scene): void {
  s.mode = 1;
  s.modeAb = ability(s.cfg, 'secondary', 'transform');
}

export const rowName = (row: Row): string => `the computer ${row.ship.name} ${row.decision}`;

/** The pilot presses the row's button in one position, and leaves it in the other. */
export function checkRow(row: Row): void {
  const { ship, slot, type, press, leave } = row;
  ability(ship, slot, type); // throws if the ship has changed
  assert.equal(decide(press, ship)[slot], true, 'presses');
  assert.equal(decide(leave, ship)[slot], false, 'leaves it');
}
