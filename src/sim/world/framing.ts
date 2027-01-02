// What the camera shows: the box it frames round the ships, and how it
// eases toward that box. The renderer's camera follows the ships this way, and
// the simulation follows them the same way (World.sight) to tell whether a
// shower asteroid is out of everyone's sight, so asteroids are only ever removed where
// nobody sees them go. The simulation can't know a player's window, so it
// follows the ships for the widest and the squarest windows the game is played
// in, which between them see all that any other window does.

import type { CameraConfig } from '../../config/types.ts';
import { shareClosed } from '../../maths/curves.ts';
import { exp, hypot } from '../../maths/trig.ts';
import { clamp } from '../../maths/util.ts';
import type { Arena } from '../space/arena.ts';
import type { Point } from '../space/motion.ts';
import type { World } from './world.ts';
import type { ShipNumber } from './seats.ts';

/**
 * A box on the arena: the middle of the ships in it, its full height, how far off that middle its centre is
 * (nowhere, unless the box is too small for all of them), and the way from the first ship in it to each.
 */
interface Frame {
  x: number;
  y: number;
  height: number;
  shiftX: number;
  shiftY: number;
  ways: Way[];
}

/** The tallest view that still fits inside the arena both ways, for a window this shape (width / height). */
export function maxViewHeight(arena: Arena, aspect: number): number {
  return Math.min(arena.height, arena.width / aspect);
}

/**
 * What the camera keeps in view: the ships, a ship to protect, and a gate that one is about to come through, or that a side may leave through. A ship that explodes too, where it died,
 * so that the explosion stays on screen: until the result shows if that ended the fight, or else for WRECK_SECONDS.
 * And where the ship to protect was, as the fight ends once it is destroyed or has jumped away.
 */
export function framed(world: FramedWorld): Framed[] {
  const { over, endTimer, game } = world,
    ending = endTimer === null ? 0 : game.match.endDelay - endTimer;
  const things: Framed[] = world.ships.filter(
    (s) => s.alive || (!over && !s.onCall && s.lostFor - ending < WRECK_SECONDS),
  );
  for (const g of world.gates)
    if ((g.t > 0 || g.exit) && endTimer === null) things.push({ id: g.id, x: g.x, y: g.y, r: g.r, alive: true });
  things.push(...world.wards);
  if (world.wardGone && !over) things.push({ ...world.wardGone, alive: false });
  return things;
}
type FramedWorld = Pick<World, 'ships' | 'gates' | 'wards' | 'wardGone' | 'over' | 'endTimer' | 'game'>;

/** How long a wreck stays in view while the fight goes on. */
const WRECK_SECONDS = 1.5;

/** A ship or a gate to frame: `alive` is false for a wreck. */
type Framed = Point & { id: number; r: number; alive: boolean };
/** The way from the first thing framed to the one with this id. */
type Way = Point & { id: number };

/**
 * Where a camera is looking: its centre and the height of arena it shows. `ways` is the way it takes from
 * the first ship it follows to each of them. The centre is the middle of the ships as the camera follows
 * them, moved by `shiftX`, `shiftY` on a window too small for a wreck and the survivor. The ways and that
 * middle are the same for every window shape, so all of them swing the same way round the arena
 * (but for a dead heat between the two ways, which a camera drawn less often can call differently: issue 174). `places` is where the ships were.
 */
export interface View {
  x: number;
  y: number;
  h: number;
  ways?: Way[];
  shiftX?: number;
  shiftY?: number;
  places?: Place[];
}
/** Where a living ship (or a gate) was when a view last followed it. */
type Place = Point & { id: number };

/** How much faster than it follows the ships the camera zooms out when one of them is about to leave the view. */
const ZOOM_OUT = 5 / 3;
/** The most it grows by that, as a rate: at 1.5 the view takes just under half a second to double. */
const MAX_ZOOM_OUT = 1.5;

/** A step of the camera made no longer than `most`. */
function atMost(most: number, step: Point): Point {
  const length = hypot(step.x, step.y);
  return length > most ? { x: (step.x * most) / length, y: (step.y * most) / length } : step;
}

/** The height of a view on its way to `to`, a share `k` of it in this time, but no faster than the camera may zoom. */
const zoomed = (h: number, to: number, k: number, cam: CameraConfig, dt: number): number =>
  clamp(h + (to - h) * k, h * exp(-cam.zoomSpeed * dt), h * exp(cam.zoomSpeed * dt));

/** A ship that is further than this from where it was a frame ago has teleported there... */
const LEAP = 20;
/** ...but for this much for each second the frame took: more than a ship flies. */
const LEAP_SPEED = 1500;
/** Whether something got from one of these places to the other in a frame of `dt` seconds by flying. */
const flew = (arena: Arena, from: Point, to: Point, dt: number): boolean =>
  arena.distance(from, to) <= LEAP + LEAP_SPEED * dt;

/** The seconds in which a view eases toward what it should show, or that it gets there at once. */
export type Elapsed = number | 'at once';

/**
 * Ease a camera's view toward these ships (framed), or, with
 * none, toward the whole arena where it is.
 * The view's centre is kept inside the arena.
 *
 * The centre moves along with the ships, and past them no faster than cam.swingSpeed: when the short way between them
 * flips, it has half the arena to swing across, and doing that at once is disorienting. The view stays big enough
 * meanwhile to hold them all, zooming no faster than cam.zoomSpeed unless a ship would be lost from view. (A window
 * that isn't about 16:9 can be too small for that. One player's own view then stays with their ship, and an arrow points to the other.)
 */
export function follow(
  view: View,
  arena: Arena,
  ships: readonly Framed[],
  cam: CameraConfig,
  aspect: number,
  dt: Elapsed,
): void {
  if (Number.isNaN(aspect)) return; // a window of no size has nothing to show, and the view could never ease back from it
  let { shiftX = 0, shiftY = 0 } = view;
  const middle = { x: view.x - shiftX, y: view.y - shiftY };
  const frame = frameShips(arena, ships, cam, aspect, view.ways) ?? {
    ...middle,
    height: maxViewHeight(arena, aspect),
    shiftX: 0,
    shiftY: 0,
    ways: undefined,
  };
  const k = shareMoved(cam, dt);
  let step = { x: arena.shortX(frame.x - middle.x) * k, y: arena.shortY(frame.y - middle.y) * k };
  if (dt !== 'at once' && k) step = noFasterPast(drift(arena, view.places ?? [], ships, dt), step, cam.swingSpeed * dt);
  shiftX += (frame.shiftX - shiftX) * k;
  shiftY += (frame.shiftY - shiftY) * k;
  // Keep the camera centre inside the arena so the nine copies always cover the view.
  view.x = arena.shortX(middle.x + step.x + shiftX);
  view.y = arena.shortY(middle.y + step.y + shiftY);
  // (The same rule for every window shape, or one could see past the views of Sight.)
  if (dt === 'at once' || !view.h) view.h = frame.height;
  else {
    const hold = heightToHold(arena, view, ships, cam, aspect);
    view.h = Math.min(
      zoomedToHold(view.h, frame.height, hold, k, cam, dt),
      maxViewHeight(arena, aspect), // (a window that was another shape)
    );
  }
  view.shiftX = shiftX;
  view.shiftY = shiftY;
  view.ways = frame.ways;
  view.places = ships.filter((s) => s.alive).map(({ id, x, y }) => ({ id, x, y }));
}

/**
 * The view the camera aims for on a window of this shape: both ships (taking
 * the short way across the wrap) with the configured margin round them, no
 * nearer than minViewHeight and no wider than the arena. Null when there are no
 * ships to frame (the camera then shows the whole arena).
 *
 * A survivor flies on from a wreck, and the camera must not lose it for that: with a wreck among them,
 * the way between them stays the one it was (`before`, View.ways), even once the other way round gets
 * shorter, and where a window can't hold both, the ship still alive stays in it.
 */
function frameShips(
  arena: Arena,
  ships: readonly Framed[],
  cam: CameraConfig,
  aspect: number,
  before?: readonly Way[],
): Frame | null {
  if (!ships.length) return null;
  const a = ships[0],
    wreck = ships.some((s) => !s.alive),
    was = wreck && before?.[0]?.id === a.id ? before : null;
  const frame = boxAround(arena, ships, waysTo(arena, ships, was), cam, aspect);
  if (wreck) shiftToLiving(frame, ships, cam, aspect);
  // (Until here its middle was measured from the first ship.)
  frame.x = a.x + frame.x;
  frame.y = a.y + frame.y;
  return frame;
}

/** The box round the ships with the margin, its middle still measured from the first of them, and not shifted. */
function boxAround(arena: Arena, ships: readonly Framed[], ways: Way[], cam: CameraConfig, aspect: number): Frame {
  let minX = 0,
    maxX = 0,
    minY = 0,
    maxY = 0;
  ships.forEach(({ r }, i) => {
    const { x, y } = ways[i];
    minX = Math.min(minX, x - r);
    maxX = Math.max(maxX, x + r);
    minY = Math.min(minY, y - r);
    maxY = Math.max(maxY, y + r);
  });
  const needH = Math.max(maxY - minY + 2 * cam.margin, (maxX - minX + 2 * cam.margin) / aspect);
  const height = Math.min(maxViewHeight(arena, aspect), Math.max(cam.minViewHeight, needH));
  return { x: (minX + maxX) / 2, y: (minY + maxY) / 2, height, shiftX: 0, shiftY: 0, ways };
}

/** The way from the first thing to each of them: on from the way it was (`was`), if that is to be kept. */
function waysTo(arena: Arena, ships: readonly Framed[], was: readonly Way[] | null): Way[] {
  const a = ships[0];
  // (A ship or gate that wasn't there yet comes the way round that is nearest the middle of those that were.)
  const middle = (axis: 'x' | 'y') => {
    const all = was!.map((w) => w[axis]);
    return (Math.min(...all) + Math.max(...all)) / 2;
  };
  let ways: Way[] = ships.map((s) => {
    const x = arena.dx(a, s),
      y = arena.dy(a, s);
    if (!was) return { id: s.id, x, y };
    const old = was.find((w) => w.id === s.id) ?? { x: middle('x'), y: middle('y') };
    return { id: s.id, x: old.x + arena.shortX(x - old.x), y: old.y + arena.shortY(y - old.y) };
  });
  if (!was && ships.length > 2) ways = arena.closest(ways).map((way, i) => ({ id: ships[i].id, ...way }));
  return ways;
}

/** Shift a box (boxAround) too small for all of them as far as it takes to have the ships still alive in it. */
function shiftToLiving(frame: Frame, ships: readonly Framed[], cam: CameraConfig, aspect: number): void {
  const { x, y, height, ways } = frame;
  let left = -Infinity,
    right = Infinity,
    low = -Infinity,
    high = Infinity; // where the centre has all that is alive in view
  ships.forEach((s, i) => {
    if (!s.alive) return;
    const roomX = Math.max(0, (height * aspect) / 2 - cam.margin - s.r),
      roomY = Math.max(0, height / 2 - cam.margin - s.r);
    left = Math.max(left, ways[i].x - roomX);
    right = Math.min(right, ways[i].x + roomX);
    low = Math.max(low, ways[i].y - roomY);
    high = Math.min(high, ways[i].y + roomY);
  });
  frame.shiftX = (left > right ? (left + right) / 2 : clamp(x, left, right)) - x;
  frame.shiftY = (low > high ? (low + high) / 2 : clamp(y, low, high)) - y;
}

/** A `step` of the camera that goes along with the ships, which have flown `along`, and past them no further than `most`. */
function noFasterPast(along: Point, step: Point, most: number): Point {
  const past = atMost(most, { x: step.x - along.x, y: step.y - along.y });
  return { x: along.x + past.x, y: along.y + past.y };
}

/** How far the ships have flown all together since they were at `places`, which the camera does with them. (Not their speed: the camera goes on where the world stands still.) */
function drift(arena: Arena, places: readonly Place[], ships: readonly Framed[], dt: number): Point {
  let x = 0,
    y = 0,
    alive = 0;
  for (const s of ships) {
    if (!s.alive) continue;
    alive++;
    const was = places.find((p) => p.id === s.id);
    if (was && flew(arena, was, s, dt)) {
      x += arena.dx(was, s);
      y += arena.dy(was, s);
    }
  }
  return { x: x / (alive || 1), y: y / (alive || 1) };
}

/** The height a view centred here needs to hold all of these ships, with half the usual margin round them, as far as the arena allows. */
function heightToHold(
  arena: Arena,
  centre: Point,
  ships: readonly Framed[],
  cam: CameraConfig,
  aspect: number,
): number {
  let height = 0;
  for (const s of ships) {
    const reach = s.r + cam.margin / 2;
    height = Math.max(
      height,
      2 * (Math.abs(arena.dy(centre, s)) + reach),
      (2 * (Math.abs(arena.dx(centre, s)) + reach)) / aspect,
    );
  }
  return Math.min(height, maxViewHeight(arena, aspect));
}

/** The height of a view on its way to `to`, and to the one that it takes to `hold` the ships where it looks now. */
function zoomedToHold(h: number, to: number, hold: number, k: number, cam: CameraConfig, dt: number): number {
  const height = zoomed(h, Math.max(to, hold), k, cam, dt);
  // A ship about to leave the view, or one that has teleported out of it, can't wait for that.
  return hold > h ? Math.max(height, zoomedOut(h, hold, cam, dt)) : height;
}

/** The height of a view zooming out, faster than it follows the ships, to `hold` one that is about to leave it. */
const zoomedOut = (h: number, hold: number, cam: CameraConfig, dt: number): number =>
  Math.min(h + (hold - h) * shareClosed(cam.followSpeed * ZOOM_OUT, dt), h * exp(MAX_ZOOM_OUT * dt));

/** How much of the way to what it follows a camera goes. */
const shareMoved = (cam: CameraConfig, dt: Elapsed): number =>
  dt === 'at once' ? 1 : shareClosed(cam.followSpeed, dt);

/** Ease a player's camera toward the ships of a world: round the arena the same way as the simulation's own cameras (World.sight). */
export function followWorld(
  view: View,
  world: FramedWorld & Pick<World, 'arena' | 'sight'>,
  cam: CameraConfig,
  aspect: number,
  dt: Elapsed,
): void {
  view.ways = world.sight.wide.ways;
  follow(view, world.arena, framed(world), cam, aspect, dt);
}

/** How much faster than cam.swingSpeed a player's view in a duel is shifted off the view of everyone to keep their ship in it, on a window too small for both ships. */
const DUEL_SWING = 3;

/** No way at all off the view of everyone. */
const NOWHERE: Readonly<Point> = { x: 0, y: 0 };

/**
 * What one player sees: the view of everyone (followWorld), but in a crowd no more than `maxViewHeight` of it, where their own
 * ship is. It lies inside the view of everyone, or no further out than room round that ship, but for the seconds it can trail
 * them by: the simulation allows for most of that (outOfSight, CROWD_SLACK).
 *
 * In a crowd it moves along with that ship, and past it no faster than cam.swingSpeed, so the ship never darts across the
 * screen when the others are suddenly on its other side.
 */
export class OwnView implements View {
  x = 0;
  y = 0;
  h = 0;
  /** The ship it moved along with in the last frame (nothing: it did with the view of everyone), and where that was. */
  private followed: number | undefined;
  private was: View = { x: 0, y: 0, h: 0 };
  /** The player's own ship in a duel: where it was, and whether it has teleported out of view and the view is still catching up with it. */
  private mine: (Place & { teleported: boolean }) | undefined;

  /**
   * Look at the view of everyone (`all`), staying with the player's `own` ship (nothing, for one who only watches: then it is all of it). In a duel (no `crowd`) it is
   * all of it too, but shifted as far as it takes to have `own` in it, where the window is too small for both.
   */
  update(
    { all, own, crowd = true }: { all: View; own: (Point & { id: number; r: number }) | undefined; crowd?: boolean },
    arena: Arena,
    cam: CameraConfig,
    aspect: number,
    dt: Elapsed,
  ): void {
    if (Number.isNaN(aspect)) return; // (as in `follow`)
    const ship = crowd ? own : undefined,
      snap = dt === 'at once',
      k = shareMoved(cam, dt),
      height = ship ? Math.min(all.h, cam.maxViewHeight) : all.h;
    const same = !snap && ship?.id === this.followed;
    if (snap || !this.h) this.h = height;
    // The view of everyone zooms as it should already: whoever sees that keeps up with it.
    else
      this.h = Math.min(
        maxViewHeight(arena, aspect),
        zoomed(!ship && same ? (this.h * height) / this.was.h : this.h, height, k, cam, dt),
      );
    // How far off the middle of its own view the ship may be. Within that, the view is the middle of `all`.
    // In a duel a ship that has teleported far out of view is brought well into it, and quickly. (After a short teleport, zooming out does.)
    const teleported = !snap && !!own && !crowd && this.isCatchingUp(arena, own, cam, aspect, dt);
    const room = roomIn(this.h, aspect, (own?.r ?? 0) + (crowd || teleported ? cam.margin : 0));
    const from = ship ?? all,
      along = same && (!ship || flew(arena, this.was, ship, dt)) ? this.was : from;
    let at = { x: arena.dx(along, this), y: arena.dy(along, this) },
      to = NOWHERE,
      fastest = cam.swingSpeed;
    if (ship) {
      to = middleNear(arena, ship, all, room);
      at = broughtBack(at, room, k); // (a ship that has teleported out of that room is soon back in it)
    } else if (own) {
      to = shiftToShow(arena, all, own, room, at);
      fastest *= DUEL_SWING;
      const left = hypot(to.x - at.x, to.y - at.y);
      if (teleported) fastest = Math.max(fastest, left * cam.followSpeed);
      this.mine = { id: own.id, x: own.x, y: own.y, teleported: teleported && left > 1 };
    }
    const past = { x: to.x - at.x, y: to.y - at.y },
      step = snap ? past : atMost(fastest * dt, past);
    this.x = arena.shortX(from.x + at.x + step.x);
    this.y = arena.shortY(from.y + at.y + step.y);
    this.followed = ship?.id;
    this.was = { x: from.x, y: from.y, h: height };
  }

  /** Whether the player's ship has teleported out of view since the last frame, or did before that and the view isn't there yet. */
  private isCatchingUp(
    arena: Arena,
    own: Point & { id: number },
    cam: CameraConfig,
    aspect: number,
    dt: number,
  ): boolean {
    const { mine } = this;
    if (mine?.id !== own.id) return false;
    return (
      mine.teleported ||
      (!flew(arena, mine, own, dt) &&
        (Math.abs(arena.dx(this, own)) > (this.h * aspect) / 2 + cam.margin ||
          Math.abs(arena.dy(this, own)) > this.h / 2 + cam.margin))
    );
  }
}

/** How far off the middle of a view this high something may be, to each side and up or down, and keep as much as `margin` from its edges. */
const roomIn = (h: number, aspect: number, margin: number): Point => ({
  x: Math.max(0, (h * aspect) / 2 - margin),
  y: Math.max(0, h / 2 - margin),
});

/** The middle of the view of everyone (`all`), from a ship, or as near to it as leaves the ship within its `room`. */
const middleNear = (arena: Arena, ship: Point, all: Point, room: Point): Point => ({
  x: clamp(arena.dx(ship, all), -room.x, room.x),
  y: clamp(arena.dy(ship, all), -room.y, room.y),
});

/** A view that is `at` this place from its ship, a share `k` of the way back to where that is within its `room`. */
const broughtBack = (at: Point, room: Point, k: number): Point => ({
  x: at.x + (clamp(at.x, -room.x, room.x) - at.x) * k,
  y: at.y + (clamp(at.y, -room.y, room.y) - at.y) * k,
});

/**
 * How far off the view of everyone (`all`) one has to be shifted to have this ship within its `room`, by the way there that
 * is nearest from where it is `at`: that round the back of the arena, if it is.
 */
function shiftToShow(arena: Arena, all: Point, own: Point, room: Point, at: Point): Point {
  const x = arena.dx(all, own),
    y = arena.dy(all, own);
  return {
    x: at.x + arena.shortX(x - clamp(x, -room.x, room.x) - at.x),
    y: at.y + arena.shortY(y - clamp(y, -room.y, room.y) - at.y),
  };
}

/** Whether a player's camera is limited to `maxViewHeight`, round their own ship: with more than two ships in the fight. */
export const isCrowd = (world: Pick<World, 'ships'>): boolean => world.ships.length > 2;

/** What the camera of whoever flies for `seat` stays with: their ship while the camera has it in view (framed), or the gate their next one comes through. */
export function followedBy(world: FramedWorld, seat: ShipNumber): Framed | undefined {
  const ship = world.ships.find((s) => s.player === seat),
    gate = world.gates.find((g) => g.player === seat && g.t > 0 && !g.exit);
  return framed(world).find((f) => f.id === ship?.id || f.id === gate?.id);
}

/** The squarest window the game is played in (a desktop window snapped to half a screen); phones held upright are asked to turn sideways. */
export const SQUAREST = 3 / 4;
/** The widest window the game is played in (a 32:9 monitor). */
export const WIDEST = 32 / 9;
/** Room for what a camera shows past these views: shake, a slow screen's longer steps, and what it zooms out over while an asteroid shrinks away. */
const SLACK = 250;
/** ...and past the room round a player's own ship in a crowd, which their view (OwnView) can take seconds to come round to. */
const CROWD_SLACK = SLACK + 600;

/**
 * Where every player's camera might be looking, followed in the simulation:
 * the camera on the widest window, which sees furthest sideways, and on the
 * squarest, which sees furthest up and down. Every other window shape's view
 * lies inside the two (its width and height are between theirs, and all of
 * them have the same centre, but for one too narrow or too low for a survivor
 * and a wreck, which shifts toward the survivor and so sees no further on that
 * side than a window that holds both; its zoom can
 * differ from theirs for a moment after a death, well within SLACK).
 */
export interface Sight {
  wide: View;
  square: View;
}

/** Views for a fight that is just starting, snapped onto the ships as the camera is. */
export function newSight(arena: Arena, ships: readonly Framed[], cam: CameraConfig): Sight {
  const sight = { wide: { x: 0, y: 0, h: 0 }, square: { x: 0, y: 0, h: 0 } };
  followSight(sight, arena, ships, cam, 'at once');
  return sight;
}

/** Ease the views toward these ships (framed), as the players' cameras do. */
export function followSight(
  sight: Sight,
  arena: Arena,
  ships: readonly Framed[],
  cam: CameraConfig,
  dt: Elapsed,
): void {
  follow(sight.wide, arena, ships, cam, WIDEST, dt);
  follow(sight.square, arena, ships, cam, SQUAREST, dt);
}

/**
 * Whether something of radius r at p is out of sight on every player's screen. A player's view stays with their own
 * ship (OwnView), so it can reach past the view of everyone, as far as the room round that ship: `crowd` is what they may stay with.
 */
export function outOfSight(
  arena: Arena,
  sight: Sight,
  p: Point & { r: number },
  crowd: readonly Framed[] = [],
  margin = 0,
  slack = CROWD_SLACK,
): boolean {
  const { wide, square } = sight,
    dx = arena.dx(wide, p),
    dy = arena.dy(square, p);
  /** Whether it is on the way from the middle to a ship this far off, or in the room beyond. (`off`: from halfway there.) */
  const onTheWay = (off: number, way: number, s: Framed) =>
    Math.abs(off) <= Math.abs(way) / 2 + margin + s.r + slack + p.r;
  return (
    (Math.abs(dx) > (wide.h * WIDEST) / 2 + SLACK + p.r &&
      !crowd.some((s) => {
        const way = arena.dx(wide, s);
        return onTheWay(arena.shortX(dx - way / 2), way, s);
      })) ||
    (Math.abs(dy) > square.h / 2 + SLACK + p.r &&
      !crowd.some((s) => {
        const way = arena.dy(square, s);
        return onTheWay(arena.shortY(dy - way / 2), way, s);
      }))
  );
}

/** Whether something is out of sight in this world. */
export const unseen = (world: World, p: Point & { r: number }): boolean =>
  outOfSight(world.arena, world.sight, p, framed(world), world.camera.margin, isCrowd(world) ? CROWD_SLACK : SLACK);

/** A circle on the screen: its centre and radius in CSS pixels, from the window's top left. */
export interface Spot {
  x: number;
  y: number;
  r: number;
}

/**
 * Where things of radius r show on a window `width` by `height` pixels whose
 * camera has this view: one spot for each copy of each thing in sight (a thing
 * near an edge of the arena can show at both sides of the screen). The camera
 * looks straight down, so the arena's y goes up the screen.
 */
export function screenSpots(
  arena: Arena,
  view: View,
  width: number,
  height: number,
  things: readonly (Point & { r: number })[],
): Spot[] {
  const scale = height / view.h,
    halfW = width / 2 / scale,
    halfH = view.h / 2;
  const spots: Spot[] = [];
  for (const p of things) {
    const dx = arena.dx(view, p),
      dy = arena.dy(view, p);
    for (const x of [dx, dx - arena.width, dx + arena.width]) {
      if (Math.abs(x) > halfW + p.r) continue;
      for (const y of [dy, dy - arena.height, dy + arena.height]) {
        if (Math.abs(y) > halfH + p.r) continue;
        spots.push({ x: width / 2 + x * scale, y: height / 2 - y * scale, r: p.r * scale });
      }
    }
  }
  return spots;
}

/**
 * The way from the middle of the window to a thing that is out of view, down the screen: the short way round the arena.
 * Null while it is in view. (src/ui/kit/edge-pointers.ts puts a pointer there.)
 */
export function wayOut(
  arena: Arena,
  view: View,
  width: number,
  height: number,
  p: Point & { r: number },
): Point | null {
  return screenSpots(arena, view, width, height, [p]).length ? null : { x: arena.dx(view, p), y: -arena.dy(view, p) };
}
