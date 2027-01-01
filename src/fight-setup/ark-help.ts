// The ark's help in a battle of the campaign, when it is called: a repair crate, a volley across the arena, a ship of the
// reserve that comes in early, or codes that turn an enemy ship. A call is no key of a ship's, so a recording keeps it by itself (Recording.call, src/replay/replay.ts).

import { HALF_TURN, normAngle, QUARTER_TURN, turned } from '../maths/angles.ts';
import { spawnProjectile } from '../sim/projectile/projectile.ts';
import { orbitVelocity } from '../sim/world/bodies.ts';
import { lastFlown, partnersOf, shipsToCome } from '../sim/world/fleets.ts';
import { shipAfter, waitOf } from '../sim/gates/gates.ts';
import { turnCoat, turncoatSeat } from '../sim/gates/turncoat.ts';
import { cos, sin } from '../maths/trig.ts';
import type { World } from '../sim/world/world.ts';
import type { EveryField, PowerUp, Ship, Transport } from '../sim/world/entities.ts';
import type { Point } from '../sim/space/motion.ts';
import type { CampaignHelp, ShipConfig } from '../config/types.ts';

/** What the ark can do, in the order of its keys. */
export const HELP_KINDS = ['crate', 'volley', 'reserve', 'turncoat'] as const;
export type HelpKind = (typeof HELP_KINDS)[number];

/** What the help in a battle is like. */
export interface ArkHelp extends CampaignHelp {
  /** How often the ark can do each thing: not at all what is left out here, or each once if there is no list. */
  calls?: Partial<Record<HelpKind, number>>;
  /** It fires a volley by itself for each ship that is lost. */
  avenges?: boolean;
  /** A crate comes with energy for all of the ark's ships. */
  energy?: boolean;
}
/** How often the ark can do this in a battle. */
export const callsOf = ({ calls }: ArkHelp, kind: HelpKind): number => (calls ? (calls[kind] ?? 0) : 1);
/** Does the ark have what it takes for this? */
export const hasHelp = (help: ArkHelp, kind: HelpKind): boolean => callsOf(help, kind) > 0;
/** The same help after this call. */
export const withoutCall = (help: ArkHelp, kind: HelpKind): ArkHelp => ({
  ...help,
  calls: Object.fromEntries(HELP_KINDS.map((one) => [one, callsOf(help, one) - (one === kind ? 1 : 0)])),
});

/** The side that the ark is on. */
const ARKS = 0;
/** Where a crate appears, from the middle of the ship it is for: near enough to be drawn in, far enough to be seen coming. */
const CRATE_AWAY = 150;
/** The room a crate keeps from the central body. */
const CRATE_ROOM = 60;

/** It mustn't reach the central body by its own flight for this many seconds. */
const CRATE_FALL = 5;

/** The ship that help is for: the player's (`seat`, the first at the start of a battle), or while that is lost the next one of its side. */
const helped = (world: World, seat = 0): Ship | undefined =>
  [world.ships[seat], ...world.ships].find((s) => s.side === ARKS && s.alive);
/** The seat that a ship called early takes, while nobody has it. */
const spareSeat = (world: World): Ship | undefined =>
  world.ships.find((s) => s.onCall === 'free' && !world.seats[s.player].turncoat);

/** The enemy that a volley is for: the nearest that can be seen, a transport of a convoy too. */
function target(world: World, s: Ship | undefined): Ship | Transport | undefined {
  const foe = s && world.enemyOf(s);
  if (!s) return undefined;
  return [...(foe && foe.cloak <= 0 ? [foe] : []), ...world.transports.filter((t) => t.side !== ARKS)].sort(
    (a, b) => world.arena.distance(s, a) - world.arena.distance(s, b),
  )[0];
}

/** The enemy ship that would come over to the ark's side now: the nearest to this one that can be seen, but never the flagship. */
function turnable(world: World, s: Ship): Ship | undefined {
  if (turncoatSeat(world, ARKS) < 0) return undefined;
  const far = (o: Ship) => world.arena.distance(s, o);
  return world.ships
    .filter((o) => o.alive && o.side !== ARKS && !o.flagship && o.cloak <= 0)
    .sort((a, b) => far(a) - far(b))[0];
}

/** Is there an enemy ship that the codes could work on, now or later in the battle? */
export const hasTurnable = (world: World): boolean =>
  turncoatSeat(world, ARKS) >= 0 &&
  world.ships.some((s) => s.side !== ARKS && ((s.alive && !s.flagship) || shipsToCome(world, s) > 0));

/** The ship that would come in early, if there is one left in reserve. */
export function nextInReserve(world: World): ShipConfig | undefined {
  const seat = world.leaving === ARKS ? undefined : spareSeat(world);
  return seat && shipAfter(world, seat);
}

/** Can the ark do this now? Not once the battle is decided, nor without anyone there to help. */
export function canHelp(world: World, kind: HelpKind, seat?: number): boolean {
  const ship = helped(world, seat);
  if (world.endTimer !== null || !ship) return false;
  if (kind === 'turncoat') return !!turnable(world, ship);
  return kind === 'reserve' ? !!nextInReserve(world) : kind === 'crate' || !!target(world, ship);
}

/** The ark does it, for the ship in this seat. Returns whether it could. */
export function sendHelp(world: World, kind: HelpKind, help: ArkHelp, seat?: number): boolean {
  if (!hasHelp(help, kind) || !canHelp(world, kind, seat)) return false;
  const ship = helped(world, seat)!;
  if (kind === 'crate') {
    sendCrate(world, ship, help.crate);
    if (help.energy) rechargeArk(world);
  } else if (kind === 'turncoat') turnCoat(world, turnable(world, ship)!, turncoatSeat(world, ARKS));
  else if (kind === 'volley') sendVolley(world, ship, help.volley);
  else callReserve(world);
  return true;
}

/** All of the ark's ships get a full battery. */
function rechargeArk(world: World): void {
  for (const s of world.ships) if (s.alive && s.side === ARKS) s.energy = Math.max(s.energy, s.cfg.energy.max);
}

/** The ship of the reserve that would come next comes in early, in the spare seat. */
function callReserve(world: World): void {
  const seat = spareSeat(world)!,
    { openSeconds } = world.game.match.gate;
  // (Its gate opens at once, unless partners whose ships were lost are still waiting for theirs, which come before it.)
  seat.lostFor = Math.min(
    Math.max(0, waitOf(world, seat) - openSeconds),
    ...partnersOf(world, seat)
      .filter((s) => !s.alive && !s.onCall)
      .map((s) => s.lostFor),
  );
  seat.onCall = 'called';
}

/** How many of the ark's own ships have been lost in this battle so far. */
export function shipsDown(world: World): number {
  const own = partnersOf(world, world.ships.find((s) => s.side === ARKS)!);
  const notLost = own.filter((s) => !s.onCall && (s.alive || s.left)).length,
    // (One that has come back was lost all the same.)
    cameBack = world.risen && !own.some((s) => s.returns) ? 1 : 0;
  return 1 + lastFlown(own) - notLost + cameBack;
}
/** Should the ark fire by itself now, after this many volleys that it did fire for lost ships? It waits until there is a ship of its own to fire past. */
export const avengesNow = (world: World, help: ArkHelp, fired: number): boolean =>
  !!help.avenges && hasHelp(help, 'volley') && fired < shipsDown(world) && canHelp(world, 'volley');

/** Is what the ark sent last still under way? A crate, a ship, or shells, which nothing but their look tells from a ship's own. */
const helpUnderWay = (world: World, help: ArkHelp): boolean =>
  world.powerUps.some((p) => p.alive && p.sent) ||
  world.ships.some((s) => s.side === ARKS && s.onCall === 'called') ||
  world.projectiles.some((p) => p.alive && p.owner.side === ARKS && p.color === help.volley.color);

const CREW_ASKS: readonly HelpKind[] = ['turncoat', 'crate', 'reserve', 'volley'];
/** What a crew that flies by itself calls for now, once the ship in front has lost half its people: the codes or a crate if the ark has any, or else what it has, and one thing at a time. */
export function crewCallsFor(world: World, help: ArkHelp): HelpKind | null {
  const [ship] = world.ships;
  if (!ship.alive || ship.crew > ship.crewMax / 2 || helpUnderWay(world, help)) return null;
  return CREW_ASKS.find((kind) => hasHelp(help, kind) && canHelp(world, kind)) ?? null;
}

/** A repair crate drifts in ahead of the ship, or to a side of it if the central body or a singularity is there. */
function sendCrate(world: World, s: Ship, { name, crewShare, color, seconds }: CampaignHelp['crate']): void {
  const { radius } = world.game.powerUps;
  const { x, y } = crateSpot(world, s);
  const what = { name, weight: 1, color, crewShare };
  const { vx, vy } = crateVelocity(world, s, { x, y });
  const crate: EveryField<PowerUp> = {
    id: world.nextId++,
    kind: 'powerUp',
    what,
    x,
    y,
    vx,
    vy,
    r: radius,
    presence: 0,
    t: seconds,
    duration: seconds,
    alive: true,
    held: undefined,
    sent: true,
  };
  world.add(world.powerUps, crate);
  world.emit({ type: 'powerUp', phase: 'arriving', x, y, color });
}

/** Where the crate for a ship appears: the first clear place ahead of it, to its left, behind or to its right, or else away from the central body. */
function crateSpot(world: World, s: Ship): Point {
  const { arena, centralBody } = world,
    { radius } = world.game.powerUps;
  const clear = (at: Point) => world.clearOfSolidBodies(at, radius + CRATE_ROOM);
  const spots = [
    s.angle,
    turned(s.angle, QUARTER_TURN),
    turned(s.angle, HALF_TURN),
    normAngle(s.angle - QUARTER_TURN),
  ].map((way) => arena.pointFrom(s, way, s.r + CRATE_AWAY));
  return spots.find(clear) ?? arena.pointFrom(s, arena.bearing(centralBody, s), s.r + CRATE_AWAY);
}

/** A crate keeps up with the ship it is for, unless that is on its way into the central body: then it circles that, as others do. */
function crateVelocity(world: World, s: Ship, at: Point): { vx: number; vy: number } {
  const { arena, centralBody } = world,
    { radius } = world.game.powerUps;
  const falls =
    arena.distanceToSegment(centralBody, at, s.vx * CRATE_FALL, s.vy * CRATE_FALL) <
    centralBody.r + radius + CRATE_ROOM;
  return falls ? orbitVelocity(world, at) : s;
}

/** Rows of shells from behind the ship, side by side, all headed the way of its nearest enemy. */
function sendVolley(
  world: World,
  s: Ship,
  { rows, shells, spacing, behind, damage, speed, seconds, radius, color }: CampaignHelp['volley'],
): void {
  const { arena, centralBody } = world,
    way = arena.bearing(s, target(world, s)!),
    ahead = { x: cos(way), y: sin(way) };
  // The central body, if it is behind the ship: how far back, and how far aside.
  const bx = arena.dx(s, centralBody),
    by = arena.dy(s, centralBody),
    bodyBack = -(bx * ahead.x + by * ahead.y),
    bodyAside = by * ahead.x - bx * ahead.y;
  for (let row = 0; row < rows; row++) {
    for (let i = 0; i < shells; i++) {
      // (Each row fills the gaps of the one before.)
      const aside = (i - (shells - 1) / 2 + (row % 2) / 2) * spacing,
        room = centralBody.r + radius + 1,
        off = Math.abs(aside - bodyAside);
      // (One with the central body in its way to the ship starts on this side of that.)
      const back = Math.min(behind + row * spacing, furthestBack(bodyBack, off, room));
      spawnProjectile(world, s, {
        x: s.x - ahead.x * back - ahead.y * aside,
        y: s.y - ahead.y * back + ahead.x * aside,
        angle: way,
        speed,
        noFriendly: true,
        ab: { damage, radius, lifetime: seconds, color, look: 'bolt', mass: 0.5, gravity: false },
      });
    }
  }
  world.emit({ type: 'launch', id: s.id, x: s.x, y: s.y, color });
}

/**
 * How far behind the ship a shell can start at most, with the central body `bodyBack` behind the ship: this side of it,
 * if the shell would pass its middle `off` to the side, nearer than the `room` it needs.
 */
const furthestBack = (bodyBack: number, off: number, room: number): number =>
  bodyBack > 0 && off < room ? Math.max(0, bodyBack - Math.sqrt(room * room - off * off)) : Infinity;
