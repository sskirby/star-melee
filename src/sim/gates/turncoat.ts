// A ship that changes sides in the middle of a fight, for the ark's turncoat codes in the campaign (src/fight-setup/ark-help.ts). It goes on where it is, in
// a seat that was kept for it (Seat.turncoat), under the pilot of that one. For those it leaves it is as good as lost: its old seat gets the next of their ships.

import type { Ship } from '../world/entities.ts';
import type { World } from '../world/world.ts';
import { endAll } from '../ship/hull.ts';
import { makeShip } from '../ship/new-ship.ts';
import { dropFriends } from '../drone/drone.ts';
import { everyCargo } from '../claw/cargo.ts';
import type { Side } from '../world/sides.ts';
import { shipNumber, type ShipNumber } from '../world/seats.ts';

/** The colour of the flash. */
const COLOR = '#ffd27a';

/** The seat for one that comes over to this side, while nobody has it. */
export const turncoatSeat = (world: World, side: Side): ShipNumber =>
  shipNumber(world.ships.findIndex((s) => s.side === side && s.onCall === 'free' && !!world.seats[s.player].turncoat));

/** This ship fights for the other side from now on, whose `seat` it takes. */
export function turnCoat(world: World, s: Ship, seat: ShipNumber): void {
  const { player: was, x, y } = s;
  const gone = leftBehind(world, s);
  // It lets go of everything but the asteroids on its own chain, and so does whoever had a hold on it. (A limpet has no side: it is a part of the hull.)
  shedAll(s);
  bringCargo(world, s, world.sides[seat]);
  breakHolds(world, s);
  // (With another id it is drawn afresh, in its new colours, and its new pilot knows it for another ship.)
  Object.assign(s, { player: seat, side: world.sides[seat], id: world.nextId++ });
  world.ships[was] = gone;
  world.ships[seat] = s;
  dropFriends(world);
  world.emit({ type: 'subvert', x, y, color: COLOR });
}

/** What the others see of it: a ship of theirs that is gone. */
function leftBehind(world: World, s: Ship): Ship {
  const { player, side, x, y, vx, vy, angle } = s;
  return Object.assign(makeShip(world, s.cfg, player, undefined, side), {
    nth: s.nth,
    x,
    y,
    vx,
    vy,
    angle,
    crew: 0,
    energy: 0,
    alive: false,
    changedSides: true,
  });
}

/** Whatever the ship is doing is over, and whatever was done to it. */
function shedAll(s: Ship): void {
  endAll(s);
  s.holdCharge = s.tether = null;
  s.dots = [];
  s.status = { invert: 0, scramble: 0, freeze: 0, shutdown: 0 };
}

/** The asteroids and power-ups on the ship's own chain come over to `side` with it. */
function bringCargo(world: World, s: Ship, side: Side): void {
  for (const c of everyCargo(world))
    if (c.carried && world.projectiles.some((p) => p.id === c.carried!.by && p.owner === s)) c.carried.side = side;
}

/** Nothing holds on to the ship any more, by beam, line or claw, and it holds on to no ship or wreck. */
function breakHolds(world: World, s: Ship): void {
  for (const o of world.ships) {
    if (o.tractorTarget === s) o.tractorTarget = o.channel = null;
    if (o.tether?.target === s) o.tether = null;
  }
  for (const p of world.projectiles) if (p.grip === s || (p.grip && p.owner === s)) p.grip = null;
  for (const h of world.wrecks) if (h.by === s.id) h.by = null;
  s.towing = undefined;
}
