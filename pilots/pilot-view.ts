// What a guest pilot (pilots/guest-pilot.ts) is told: about the match before it starts, and about the fight each time it
// decides. pilots/PILOTS.md explains every field to whoever writes one, so change the two together.
//
// Everything is a plain copy, as it goes into the pilot's sandbox as JSON. A pilot is told what a player can see and
// nothing else: no seeds, and no cloaked enemy, unless it is as near as the computer pilot needs to notice one.

import { toRadians, times, type Radians } from '../src/maths/angles.ts';
import { CLOAK_SPOTTING_RANGE } from '../src/ai/ai.ts';
import { statMultiplier } from '../src/sim/ship/engine.ts';
import { reachIn } from '../src/sim/world/jets.ts';
import type { Ability } from '../src/config/types.ts';
import type { World } from '../src/sim/world/world.ts';
import type { Moving, Point } from '../src/sim/space/motion.ts';
import type { Hazard, PowerUp, Projectile, Ship } from '../src/sim/world/entities.ts';

/** Places and speeds to a hundredth, angles and times to a thousandth: plenty to fly by, and far less to read. */
const hundredth = (n: number) => Math.round(n * 100) / 100;
const thousandth = (n: number) => Math.round(n * 1000) / 1000;

/** What a pilot is told before the match starts. */
export function matchInfo(world: World, seat: number, rules: { stepsPerDecision: number; seconds: number }) {
  const { game } = world,
    about = ({ cfg: { model: _model, ai: _ai, signature: _signature, ...ship } }: Ship) => ({
      ...ship,
      primary: inPilotsWords(ship.primary),
      secondary: inPilotsWords(ship.secondary),
    });
  const { slingshot, solarFlares, ionJets, defensePlatforms: guns, minefield: field } = game.centralBody;
  const hazard = <T extends { reach: number; interval: unknown; color: unknown }>({
    interval: _interval,
    color: _color,
    ...rest
  }: T) => ({ ...rest, reach: reachIn(world.arena, rest.reach) });
  return {
    ship: about(world.ships[seat]),
    enemyShip: about(world.ships[1 - seat]),
    arena: { width: world.arena.width, height: world.arena.height },
    step: world.dt,
    stepsPerDecision: rules.stepsPerDecision,
    seconds: rules.seconds,
    endDelay: game.match.endDelay,
    gravitySoftening: game.physics.gravitySoftening,
    absoluteMaxSpeed: game.physics.absoluteMaxSpeed,
    slingshot: slingshot ? { ...slingshot } : null,
    flares: solarFlares ? hazard(solarFlares) : null,
    jets: ionJets ? hazard(ionJets) : null,
    platforms: guns
      ? {
          range: guns.range,
          damage: guns.damage,
          width: guns.width,
          aimSeconds: guns.aimSeconds,
          aimTurnRate: guns.aimTurnRate,
          restSeconds: guns.restSeconds,
        }
      : null,
    mines: field
      ? { trigger: field.trigger, fuseSeconds: field.fuseSeconds, blast: field.blast, damage: field.damage }
      : null,
  };
}

/** An ability by the type that pilots know it by: those that were written before one was renamed look for its old name. */
const inPilotsWords = <T extends Ability | undefined>(ability: T) =>
  ability?.type === 'gamble' ? { ...ability, type: 'improbability' as const } : ability;

/** What a pilot sees now, from its seat (its place in World.ships). */
export function pilotView(world: World, seat: number) {
  const me = world.ships[seat],
    enemy = world.ships[1 - seat];
  const { arena } = world;
  // Each thing is given at its copy nearest to the pilot's own ship, so the pilot can subtract places and forget that the arena wraps.
  const place = (p: Point) => ({ x: hundredth(me.x + arena.dx(me, p)), y: hundredth(me.y + arena.dy(me, p)) });
  const moving = (m: Moving) => ({ ...place(m), vx: hundredth(m.vx), vy: hundredth(m.vy) });
  const mine = (owner: Ship) => owner.side === me.side;
  const whose = (s: Ship) => (s === me ? 'me' : 'enemy');
  const ship = (s: Ship) => ({ ...moving(s), ...shipView(s) });
  const body = world.centralBody;
  return {
    time: thousandth(world.time),
    me: ship(me),
    enemy: seesEnemy(world, me, enemy) ? ship(enemy) : null,
    body: { kind: world.theme.centralBody.kind, ...place(body), r: hundredth(body.r), gm: hundredth(world.GM) },
    wells: world.wells
      .filter((w) => w.alive)
      .map((w) => ({ mine: mine(w.owner), ...moving(w), r: w.r, gm: w.GM, reach: w.radius, left: thousandth(w.t) })),
    rocks: world.solidAsteroids().map((a) => ({ ...moving(a), r: hundredth(a.r), hp: a.hp })),
    shots: world.projectiles
      .filter((p) => p.alive)
      .map((p) => ({ id: p.id, mine: mine(p.owner), ...moving(p), ...shotView(p) })),
    drones: world.drones
      .filter((d) => d.alive)
      .map((d) => ({
        id: d.id,
        mine: mine(d.owner),
        type: d.type,
        ...moving(d),
        r: d.r,
        crew: d.crew,
        left: thousandth(Math.max(d.life, 0)),
        returning: d.returning,
        on: d.attached ? whose(d.attached) : null,
      })),
    zones: world.zones
      .filter((z) => z.alive)
      .map((z) => ({ mine: mine(z.owner), look: z.look, ...moving(z), r: hundredth(z.radius), left: thousandth(z.t) })),
    walls: world.walls
      .filter((w) => w.alive)
      .map((w) => ({
        mine: mine(w.owner),
        ...place(w),
        dx: hundredth(w.dx),
        dy: hundredth(w.dy),
        left: thousandth(w.t),
      })),
    // (Nobody can see a calm one coming. A flare that fires is over when its front has gone its full reach, whatever its clock says.)
    hazards: world.hazards
      .filter((h) => h.alive && h.phase !== 'calm')
      .map((h) => ({ type: h.type, phase: h.phase, angle: thousandth(h.angle), ...frontAndLeft(world, h) })),
    platforms: world.platforms
      .filter((p) => p.alive)
      .map((p) => ({ ...moving(p), r: p.r, hp: p.hp, angle: thousandth(p.angle), aim: thousandth(p.aim) })),
    mines: world.mines
      .filter((m) => m.alive)
      .map((m) => ({ ...moving(m), r: m.r, hp: m.hp, fuse: thousandth(m.fuse) })),
    powerUps: world.powerUps
      .filter((p) => p.alive)
      .map((p) => ({ name: p.what.name, ...moving(p), r: p.r, ...powerUpClock(world, p) })),
  };
}

/** Whether the enemy can be seen: it is alive, and shows or is near enough to be spotted cloaked. */
const seesEnemy = (world: World, me: Ship, enemy: Ship): boolean =>
  enemy.alive && (enemy.cloak <= 0 || world.arena.distance(me, enemy) <= CLOAK_SPOTTING_RANGE + enemy.r);

/** How far a hazard's front has gone, if it is a flare that fires, and how long it has left. */
function frontAndLeft(world: World, h: Hazard): { front: number; left: number } {
  const flare = h.type === 'flare' && h.phase === 'firing' ? world.game.centralBody.solarFlares : undefined;
  if (!flare) return { front: 0, left: thousandth(h.t) };
  const toGo = Math.max(0, reachIn(world.arena, flare.reach) - h.front);
  return { front: hundredth(h.front), left: thousandth(toGo / flare.speed) };
}

/** How long a power-up has left, and how long until it has arrived. (Its own clock starts then.) */
function powerUpClock(world: World, p: PowerUp): { left: number; arriving: number } {
  const arriving = (1 - p.presence) * world.game.powerUps.arrivalSeconds;
  return { left: thousandth(arriving + p.t), arriving: thousandth(arriving) };
}

/** A ship as it is now, but for where it is. */
const shipView = (s: Ship) => ({
  r: s.r,
  angle: thousandth(s.angle),
  crew: s.crew,
  energy: hundredth(s.energy),
  thrust: hundredth(s.cfg.thrust * statMultiplier(s, 'thrustMultiplier')),
  maxSpeed: hundredth(s.cfg.maxSpeed * statMultiplier(s, 'maxSpeedMultiplier')),
  turnRate: thousandth(times(toRadians(s.cfg.turnRate), statMultiplier(s, 'turnMultiplier'))),
  ready: { primary: s.cd.primary <= 0, secondary: s.cd.secondary <= 0 },
  shield: thousandth(Math.max(s.shield, 0)),
  invulnerable: thousandth(Math.max(s.invuln, 0)),
  cloak: thousandth(Math.max(s.cloak, 0)),
  buff: s.buff ? thousandth(s.buff.t) : 0,
  boost: s.boost ? { name: s.boost.what.name, left: thousandth(s.boost.t) } : null,
  charging: s.charging ? thousandth(s.charging.t) : null,
  charged: s.holdCharge ? thousandth(s.holdCharge.t) : null,
  channelling: !!s.channel,
  mode: s.mode,
  inverted: thousandth(s.status.invert),
  scrambled: thousandth(s.status.scramble),
  frozen: thousandth(s.status.freeze),
  shutdown: thousandth(s.status.shutdown),
});

/** A projectile as it is now, but for where it is and whose. */
const shotView = (p: Projectile) => ({
  r: p.r,
  damage: p.damage,
  left: p.lifetime > 0 ? thousandth(p.lifetime - p.age) : null, // (0: it lasts until something destroys it)
  gravity: p.gravity,
  homing: !!p.homing,
  shootable: p.shootable || p.stoppedByShots,
});

export type PilotView = ReturnType<typeof pilotView>;
export type MatchInfo = ReturnType<typeof matchInfo>;

/** What a pilot answers: how far to turn (counter-clockwise if above 0), and which keys to hold until it decides again. */
export interface PilotOrders {
  turn: Radians;
  thrust: boolean;
  primary: boolean;
  secondary: boolean;
}
