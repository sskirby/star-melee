// Gates: how a player's next ship comes into a fight that goes on. For a player who brought several ships
// (Seat.reserves), a gate opens a while after one is lost, somewhere at random but clear, where everyone can
// see it. Partners in a team that shares its ships (WorldOptions.teamFleets) take the next of theirs in the order they lose them.
// Then the next ship shoots out of it towards the nearest enemy in sight, and can't be hurt for a moment.
// Also swapping a ship for another in flight, on the practice range.
// The wait and the rest are in game.json (match.gate).

import { makeShip, setOff } from './new-ship.ts';
import { FULL_TURN, normAngle, QUARTER_TURN, radians, turned, type Radians } from '../maths/angles.ts';
import { flank, type AmbushPlan } from './ambush.ts';
import { markReturning, returningCrew } from './phoenix.ts';
import { structures } from './platforms.ts';
import { leaveByWayOut } from './way-out.ts';
import type { World } from './world.ts';
import type { Gate, Point, Ship } from './entities.ts';
import type { ShipConfig } from '../config/types.ts';
import { setCourse } from './motion.ts';
import { drain } from '../maths/curves.ts';
import { makeRng, type Rng } from '../maths/util.ts';

/** The room a gate keeps: from the central body's surface, from the edge of any rock, and from every ship and other gate. */
const FROM_BODY = 330,
  FROM_ROCKS = 90,
  FROM_SHIPS = 500;
/** The gate of a ship that joins in is no further from its side's first ship than FROM_SHIPS and this. */
const BESIDE = 250;
/** How many places to try. If none is clear, the gate opens at the one furthest from the other ships, or in an arena too small for that in its corner. */
const TRIES = 200;
/** How big a gate is, next to the ship that comes through it. */
export const SIZE = 2.2;
/** How long it takes to close behind the ship, in seconds. */
export const CLOSING_SECONDS = 0.6;

/** Those who share their ships with the player of this one, and that one: for one who joined in with ships of their own (Seat.joins), only itself. */
export const partnersOf = (world: World, s: Ship): Ship[] =>
  world.ships.filter((p) => world.fleets[p.player] === world.fleets[s.player]);

/**
 * Where in its player's fleet the ship is that comes after this one: past every ship that has flown, and those that partners
 * who have been waiting for longer will fly. A ship that comes at a time of its own (Seat.arrives) is left for it.
 */
function placeAfter(world: World, s: Ship): number {
  if (!world.teamed) return s.nth + 1;
  if (s.returns) return s.nth;
  const partners = partnersOf(world, s),
    flown = lastFlown(partners);
  const ahead = partners.filter((p) => takesBefore(p, s)),
    due = partners.filter((p) => isDue(world, p)),
    dueAhead = ahead.filter((p) => due.includes(p)).length,
    lostAhead = ahead.length - dueAhead;
  if (!due.length) return flown + 1 + ahead.length;
  // The seats of ships that were lost share what is left over.
  const { length } = world.fleets[s.player],
    leftOver = Math.max(0, length - flown - 1 - due.length);
  if (!s.alive && s.onCall !== 'free' && !due.includes(s) && lostAhead >= leftOver) return length;
  return flown + 1 + dueAhead + Math.min(lostAhead, leftOver);
}

/** Does this partner, waiting for a ship, take one before this one does? */
const takesBefore = (p: Ship, s: Ship): boolean =>
  !p.alive &&
  !p.returns &&
  p.onCall !== 'free' &&
  (s.alive || s.onCall === 'free' || p.lostFor > s.lostFor || (p.lostFor === s.lostFor && p.player < s.player));

/** Is this seat still empty, for a ship that comes at a time of its own? */
const isDue = (world: World, s: Ship): boolean =>
  s.onCall === 'called' && (world.seats[world.ships.indexOf(s)].arrives ?? 0) > 0;

/** The place in their fleet of the last ship that these have flown: -1 while all of their seats are still empty. */
export const lastFlown = (ships: readonly Pick<Ship, 'nth' | 'onCall'>[]): number =>
  Math.max(-1, ...ships.filter((s) => !s.onCall).map((s) => s.nth));

/** How many ships its player still has after this one: of a team's, those that no partner is waiting for already. None once they are leaving. */
export function shipsToCome(world: World, s: Ship): number {
  if (s.side === world.leaving || world.seats[s.player].turncoat) return 0;
  // (After one that comes back are those that would have come after it.)
  return world.endless
    ? Infinity
    : (s.returns ? 1 : 0) +
        Math.max(0, world.fleets[s.player].length - placeAfter(world, s.returns ? { ...s, returns: false } : s));
}

/** Has the player of this ship none left: it is lost, and no other is to come? */
export const isOut = (world: World, s: Ship): boolean => !s.alive && shipsToCome(world, s) <= 0;

/** The ship its player flies after this one, if any. */
export function shipAfter(world: World, s: Ship): ShipConfig | undefined {
  const fleet = world.fleets[s.player];
  return fleet[placeAfter(world, s)] ?? (world.endless ? fleet.at(-1) : undefined);
}

/**
 * In an endless fight, give a player another ship from now on, at once: where the one they fly is, on its course, and fresh.
 * If they have just lost theirs, it is the one that comes through the gate.
 */
export function swapShip(world: World, seat: number, cfg: ShipConfig): void {
  const was = world.ships[seat];
  world.fleets[seat] = [cfg];
  refitGate(world, was.player, cfg);
  if (!was.alive) return;
  const { x, y, vx, vy, angle } = was;
  was.alive = false; // (what belongs to it goes as if it were lost: its drones, and the knives round it)
  world.ships[seat] = Object.assign(another(world, was, cfg), { x, y, vx, vy, angle });
}

/** A gate that is open already fits the new ship. It is another gate, as one is drawn at the size it opened with. */
function refitGate(world: World, player: number, cfg: ShipConfig): void {
  world.gates = world.gates.map((g) =>
    g.player === player && g.t > 0 && !g.exit ? { ...g, id: world.nextId++, r: gateSize(cfg) } : g,
  );
}

/** How long after a ship is lost its player's next one comes in, in seconds. */
export function waitOf(world: World, lost: Ship): number {
  const { waitSeconds, openSeconds } = world.game.match.gate;
  return world.seats[world.ships.indexOf(lost)].prompt ? Math.min(openSeconds, waitSeconds) : waitSeconds;
}

/** How big a gate for this ship is. */
const gateSize = (cfg: ShipConfig): number => cfg.radius * SIZE;

/** Does this gate stay open, and is no way in? */
export const stands = (g: Gate): boolean => !!(g.exit || g.goal);

/** One step of the gates: open them for the ships that were lost, send the next ones through, and close them. */
export function advanceGates(world: World): void {
  const over = world.held || world.endTimer !== null;
  runGateClocks(world, over);
  leaveByWayOut(world);
  markReturning(world);
  for (const s of world.ships) if (!s.alive) s.lostFor += world.dt; // (of all before any, as who has waited longest comes first)
  if (over) return;
  sendNextShips(world);
  // (Last, as a new gate keeps away from where the ships are going.)
  openDueGates(world);
}

/** Every gate gets nearer to its ship, or to standing open, and those that have closed go. */
function runGateClocks(world: World, over: boolean): void {
  const { openSeconds } = world.game.match.gate;
  // (Once the fight is decided, or their side is leaving it, nobody comes through any more: a gate that was opening goes back to closed.)
  const inVain = (g: Gate) => over || (!stands(g) && world.sides[g.player] === world.leaving);
  for (const g of world.gates)
    g.t = stands(g) && !over ? drain(g.t, world.dt) : g.t + (inVain(g) && g.t > 0 ? world.dt : -world.dt);
  world.gates = world.gates.filter((g) => g.t > -CLOSING_SECONDS && !(inVain(g) && g.t >= (g.open ?? openSeconds)));
}

/** The next ship of each player whose gate has finished opening comes through it. */
function sendNextShips(world: World): void {
  const arrived: Ship[] = [];
  world.ships.forEach((s, seat) => {
    if (s.alive || shipsToCome(world, s) <= 0) return;
    const gate = gateOf(world, s);
    if (gate && gate.t <= 0) arrived.push((world.ships[seat] = nextShip(world, s, gate)));
  });
  // (Only once all are there, so that of two that arrive together both have the other to aim at.)
  for (const s of arrived) {
    shootOut(world, s);
    world.emit({ type: 'gate', player: s.player, x: s.x, y: s.y });
  }
}

/** A gate opens for every player who is waiting for a ship, once it is time. (It takes a step at least, or its ship would never find it.) */
function openDueGates(world: World): void {
  const { openSeconds } = world.game.match.gate;
  for (const s of world.ships) {
    if (s.alive || s.onCall === 'free' || shipsToCome(world, s) <= 0 || gateOf(world, s)) continue;
    const ambush = isDue(world, s) && world.ambush?.side === s.side ? world.ambush : undefined,
      warning = ambush?.spec.warning ?? openSeconds,
      waitSeconds = waitOf(world, s);
    if (s.lostFor < waitSeconds - warning) continue;
    open(world, s, Math.max(world.dt / 2, waitSeconds - s.lostFor), ambush);
  }
}

/** The gate that a player's next ship is on its way through. */
const gateOf = (world: World, lost: Ship): Gate | undefined =>
  world.gates.find((g) => g.player === lost.player && !stands(g) && g.t > -world.dt);

function open(world: World, lost: Ship, t: number, ambush?: AmbushPlan): void {
  const r = gateSize(shipAfter(world, lost)!);
  world.add(world.gates, {
    id: world.nextId++,
    kind: 'gate',
    player: lost.player,
    ...clearSpot(world, lost, ambush),
    r,
    t,
    ...(ambush ? { open: ambush.spec.warning } : {}),
  });
}

/**
 * Somewhere at random for the gate. The places to try hang only on the match and which ship was lost, not on the world's
 * own random numbers (and for an ambush, on where the others are): an online guest, who sees a guess at the fight (src/online/foresight.ts), then mostly sees the gate where the host will have it.
 */
function clearSpot(world: World, lost: Ship, ambush?: AmbushPlan): Point {
  const lead = leadOf(world, lost);
  const rng = gateRng(world, lost);
  let best = world.arena.pointAt(0, 0),
    room = -1;
  for (let i = 0; i < TRIES; i++) {
    const at = placeToTry(world, lost, lead, rng, ambush);
    if (!world.clearOfBodies(at, FROM_BODY)) continue;
    const alone = nearestShip(world, at);
    if (alone > FROM_SHIPS && isClearOfRocks(world, at)) return at;
    if (alone > room) {
      room = alone;
      best = at;
    }
  }
  return best;
}

/** For a player who joins their side with ships of their own: the ship of that side that their gate opens beside. */
const leadOf = (world: World, lost: Ship): Ship | undefined =>
  world.seats[world.ships.indexOf(lost)].joins ? world.ships.find((s) => s.alive && s.side === lost.side) : undefined;

/** The random numbers that the gate of this ship is placed with. */
const gateRng = (world: World, lost: Ship): Rng =>
  makeRng(world.seed + (lost.player + 1) * 7919 + (lost.nth + 1) * 104729);

/** The next place to try: by the one that an ambush is after, else beside the `lead`, else anywhere. */
const placeToTry = (world: World, lost: Ship, lead: Ship | undefined, rng: Rng, ambush?: AmbushPlan): Point =>
  (ambush && flank(world, ambush, lost, rng)) ??
  (lead && world.arena.pointFrom(lead, radians(rng() * FULL_TURN), FROM_SHIPS + rng() * BESIDE)) ??
  world.arena.pointAt(rng(), rng());

/** Is there room for a gate here, clear of every rock and structure? */
const isClearOfRocks = (world: World, at: Point): boolean =>
  [...world.asteroids, ...structures(world)].every((a) => world.arena.distance(at, a) > a.r + FROM_ROCKS);

/** How far it is to the nearest ship, as they will be in a second, or gate. */
function nearestShip(world: World, at: Point): number {
  let nearest = Infinity;
  for (const s of world.ships)
    if (s.alive) nearest = Math.min(nearest, world.arena.distance(at, { x: s.x + s.vx, y: s.y + s.vy }));
  for (const g of world.gates) nearest = Math.min(nearest, world.arena.distance(at, g));
  return nearest;
}

/** The player's next ship, at the gate. */
function nextShip(world: World, lost: Ship, gate: Gate): Ship {
  const s = another(world, lost, shipAfter(world, lost)!);
  world.arena.place(s, gate.x, gate.y);
  s.arriving = world.seats[world.ships.indexOf(lost)].guardSeconds ?? world.game.match.gate.guardSeconds;
  return s;
}

/** A new ship for the player of `was`. */
function another(world: World, was: Ship, cfg: ShipConfig): Ship {
  const s = makeShip(world, cfg, was.player, undefined, was.side);
  s.nth = placeAfter(world, was);
  if (was.returns) s.crew = returningCrew(cfg, world.phoenix!);
  // Mines wait for ever, and would pile up where ships never run out.
  if (world.endless) for (const p of world.projectiles) if (p.owner === was && !p.lifetime) p.alive = false;
  s.heldOver = { primary: true, secondary: true }; // keys that are down already have not been pressed for this ship
  return s;
}

/**
 * Send a new ship on its way: towards the nearest enemy in sight, or else round the central body, the way that ships start.
 * In an endless fight it only sets off as they do: nobody may be there to brake it.
 */
function shootOut(world: World, s: Ship): void {
  if (world.endless) {
    s.angle = roundTheBody(world, s);
    setOff(world, s);
    return;
  }
  const speed = s.cfg.maxSpeed * world.game.match.gate.topSpeedFraction,
    enemy = world.enemyOf(s);
  s.angle = enemy && enemy.cloak <= 0 ? world.arena.bearing(s, enemy) : roundTheBody(world, s);
  setCourse(s, s.angle, speed);
}

/** The way round the central body that ships start in, from where this one is. */
const roundTheBody = (world: World, s: Ship): Radians =>
  normAngle(turned(world.arena.bearing(world.centralBody, s), QUARTER_TURN));
