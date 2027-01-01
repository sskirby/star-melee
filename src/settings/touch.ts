// Touch controls for phones and tablets: what the aiming stick asks for, and
// how that becomes the ordinary flight keys.
//
// The left thumb drags a stick that floats where it first lands. Its direction
// is the heading the player wants; pushed past the inner ring, it also
// thrusts. The ship still turns at its own rate: each tick the stick holds
// left or right toward that heading and lets go once the ship faces it, like
// the computer pilot does. So the simulation, replays and online play only
// ever see the keyboard's inputs. Nothing in here touches the DOM, so it also
// runs under Node for the tests.

import { angleOf, normAngle, type Radians } from '../maths/angles.ts';
import type { Input } from '../config/types.ts';

/** What the stick holds: a heading to turn to (radians, world angles; null = keep turning keys off) and thrust. */
export interface Stick {
  aim: Radians | null;
  thrust: boolean;
}

/** A point in screen pixels (y grows downwards), within the stick's touch area. */
export interface Point {
  x: number;
  y: number;
}

/** Where the stick is: the centre of its ring (where the thumb landed, or dragged along) and the thumb. */
export interface StickPosition {
  centre: Point;
  thumb: Point;
}

/** The stick's size in px: its ring, the inner ring past which it thrusts, and the dead zone in the middle. */
export const STICK = { ringRadius: 80, thrustRadius: 46, deadzone: 10 };

/** A thumb landing: the stick centres under it. */
export function pressStick(at: Point): StickPosition {
  return { centre: at, thumb: at };
}

/** The thumb moving to `to`. Past the ring, the ring follows it, so the thumb never has to come back to find it. */
export function dragStick(pos: StickPosition, to: Point, ringRadius = STICK.ringRadius): StickPosition {
  const dx = to.x - pos.centre.x,
    dy = to.y - pos.centre.y,
    d = Math.hypot(dx, dy);
  if (d <= ringRadius) return { centre: pos.centre, thumb: to };
  return { centre: { x: to.x - (dx * ringRadius) / d, y: to.y - (dy * ringRadius) / d }, thumb: to };
}

/**
 * What the stick asks for: the heading from its centre to the thumb (the
 * arena's y grows upwards, the screen's down), and thrust past the inner ring.
 * Inside the dead zone it asks for nothing, so a resting thumb neither turns nor thrusts.
 */
export function readStick({ centre, thumb }: StickPosition, size = STICK): Stick {
  const dx = thumb.x - centre.x,
    dy = thumb.y - centre.y,
    d = Math.hypot(dx, dy);
  if (d < size.deadzone) return { aim: null, thrust: false };
  return { aim: angleOf(dx, -dy), thrust: d >= size.thrustRadius };
}

/**
 * How far a ship at `angle` is from the heading `aim` (radians, anticlockwise
 * positive, the short way round). Online, `turnsQueued` turns of `step` each
 * (left +1, right -1) are already sent but not yet played: this input lands
 * after them, so it measures from where they will leave the ship.
 */
export function headingOff(aim: Radians, angle: Radians, step: Radians, turnsQueued = 0): Radians {
  return normAngle(aim - (angle + turnsQueued * step));
}

/**
 * The turn key to hold this tick when the ship is `off` radians short of the
 * stick's heading (as headingOff gives it)
 * and one tick turns it by `step`: none once it is within half a step, so it
 * settles on the heading instead of rocking across it.
 */
export function steerToward(off: number, step: number): Pick<Input, 'left' | 'right'> {
  if (Math.abs(off) <= step / 2) return { left: false, right: false };
  return off > 0 ? { left: true, right: false } : { left: false, right: true }; // left turns anticlockwise
}
