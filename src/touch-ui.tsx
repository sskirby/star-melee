// The on-screen controls for playing on a phone or tablet: an aiming stick
// under the left thumb, the two ability buttons under the right one, and a
// pause button. They hold the same inputs as the player's keys (Keyboard.touch), so
// the simulation, the AI and online play can't tell a thumb from a key.

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { dragStick, pressStick, readStick, STICK } from './touch.ts';
import type { Point, Stick, StickPosition } from './touch.ts';
import { buttonName } from './hud.ts';
import { cx, endedOn, playerColor } from './ui-kit.tsx';
import type { Game } from './main.ts';
import type { Input } from './types.ts';

/** No text selection, no long-press menu, no page scrolling or zooming under a thumb. */
const NO_GESTURES = 'touch-none select-none [-webkit-touch-callout:none] [-webkit-user-select:none]';

/**
 * Player `p`'s controls. HudUpdates.updateTouch (src/hud.ts) marks an ability button `aria-disabled` while there isn't the energy for it,
 * and hides or moves the resting stick so that no ship is under it (`data-over-ship`, `style.translate`); React leaves both alone.
 */
export function TouchControls({ g, p }: { g: Game; p: number }) {
  const [held, setHeld] = useState<Partial<Input> & Partial<Stick>>({});
  const heldRef = useRef(held);
  const hold = (change: Partial<Input> & Partial<Stick>) => {
    const next = { ...heldRef.current, ...change };
    heldRef.current = next;
    g.keys.touch[p] = next;
    setHeld(next);
  };
  // Leaving the match (or pausing) lets go of everything.
  useEffect(() => () => { g.keys.touch[p] = undefined; }, [g, p]);

  // New ones, as the thumb lifts or the fight goes on after a pause, come up as they should be, not a frame later.
  useLayoutEffect(() => g.hud.updateTouch());
  // Online, player 0's touches fly your own ship, which is the second one for a guest.
  const own = g.playersHere()[0] ?? p, ship = g.flownBy(own);
  return (
    <div id="touch-controls" className={cx('pointer-events-none absolute inset-0 z-10', NO_GESTURES)} style={playerColor(g.colors[own])}
         onContextMenu={(e) => e.preventDefault()}>
      <AimStick thrust={!!held.thrust} hold={hold} used={() => { g.hud.stickUsed = true; }} />
      <div className="absolute right-[max(20px,env(safe-area-inset-right))] bottom-5 flex items-end gap-4">
        <FireButton id="touch-secondary" size="size-[72px]" on={!!held.secondary} set={(on) => hold({ secondary: on })}>{buttonName(ship, 'secondary')}</FireButton>
        <FireButton id="touch-primary" size="size-[92px] mb-10" on={!!held.primary} set={(on) => hold({ primary: on })}>{buttonName(ship, 'primary')}</FireButton>
      </div>
      <PauseButton g={g} />
    </div>);
}

/**
 * The pause button, also for whoever only watches computers fight here. A finger pauses as it lifts: browsers send no click for a tap while
 * another finger (the one on the stick) is down. preventDefault stops the click that a tap on its own would add.
 */
export const PauseButton = ({ g }: { g: Game }) => (
  <button id="touch-pause" type="button" data-keep-clear aria-label="Pause"
          className={cx('pointer-events-auto absolute top-2.5 left-1/2 z-10 size-11 -translate-x-1/2 rounded-full border border-edge bg-space/60 text-lg font-bold', NO_GESTURES)}
          onTouchEnd={(e) => { e.preventDefault(); if (endedOn(e)) g.pauseOrWait(); }}
          onClick={() => g.pauseOrWait()}>II</button>);

/** How near the left edge of the page, in px, Safari takes a thumb that is dragged to the right for a swipe back to the page before (seen up to 6 px in Apple's simulator, iOS 27.3), with room to spare. */
const SWIPE_BACK = 25;
const refuseSwipe = (e: TouchEvent) => { if ([...e.changedTouches].some((t) => t.clientX < SWIPE_BACK)) e.preventDefault(); };
/** Keeps Safari from leaving the fight when a thumb lands here to steer. (Not by onTouchStart, as React's listeners are passive and can't refuse. The stick's pointer events come all the same.) */
function staysOnPage(el: HTMLElement | null): void { el?.addEventListener('touchstart', refuseSwipe, { passive: false }); }

/**
 * The aiming stick. It floats: it centres where the thumb lands in the lower
 * left of the screen, and follows a thumb that drags past its ring. Pointing
 * sets the heading to turn to; past the inner ring it thrusts (src/touch.ts does the geometry).
 */
function AimStick({ thrust, hold, used }: { thrust: boolean; hold: (change: Partial<Stick>) => void; used: () => void }) {
  const area = useRef<HTMLDivElement>(null);
  const finger = useRef<number | null>(null);
  const [pos, setPos] = useState<StickPosition | null>(null);
  useEffect(() => { staysOnPage(area.current); }, []);
  const at = (e: ReactPointerEvent): Point => {
    const r = area.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const place = (next: StickPosition | null) => {
    setPos(next);
    hold(next ? readStick(next) : { aim: null, thrust: false });
  };
  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (finger.current !== null) return; // one thumb flies
    finger.current = e.pointerId;
    used();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    place(pressStick(at(e)));
  };
  const move = (e: ReactPointerEvent) => { if (e.pointerId === finger.current && pos) place(dragStick(pos, at(e))); };
  const up = (e: ReactPointerEvent) => {
    if (e.pointerId !== finger.current) return;
    finger.current = null;
    place(null);
  };
  return (
    <div id="touch-stick" ref={area} className="pointer-events-auto absolute bottom-0 left-0 h-[75%] w-1/2"
         onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      {pos
        ? <>
            <Ring at={pos.centre} r={STICK.ringRadius} className="border-2 border-(--pc)/60 bg-space/30" />
            <Ring at={pos.centre} r={STICK.thrustRadius} className="border border-dashed border-(--pc)/50" />
            <Ring at={pos.thumb} r={22} className={cx('knob border-2 border-(--pc)', thrust ? 'thrusting bg-(--pc)/60' : 'bg-space/60')} />
          </>
        : <div id="touch-rest" ref={staysOnPage} /* (itself, as it is gone from the page, and from the stick, before the touch that lands on it is told of) */
               className="absolute bottom-6 left-[max(24px,env(safe-area-inset-left))] flex flex-col items-center gap-1 opacity-60 data-over-ship:opacity-0">
            <div className="rounded-full border-2 border-dashed border-(--pc)/60" style={{ width: STICK.ringRadius * 2, height: STICK.ringRadius * 2 }} />
            <span className="text-2xs">Drag to aim · farther to thrust</span>
          </div>}
    </div>);
}

/** A circle of radius `r` centred on `at`. */
const Ring = ({ at, r, className }: { at: Point; r: number; className: string }) => (
  <div className={cx('absolute -translate-1/2 rounded-full', className)} style={{ left: at.x, top: at.y, width: r * 2, height: r * 2 }} />);

/** A word with more letters than this is too wide for the smaller button, so its name is written smaller. */
const LONGEST_WORD = 12;

function FireButton({ id, size, on, set, children: name }: { id: string; size: string; on: boolean; set: (on: boolean) => void; children: string }) {
  const fingers = useRef(new Set<number>()); // held until the last one lifts
  const end = (e: ReactPointerEvent) => { if (fingers.current.delete(e.pointerId) && !fingers.current.size) set(false); };
  return (
    <div id={id} role="button"
         className={cx('pointer-events-auto flex items-center justify-center rounded-full border-2 border-(--pc) p-1.5 text-center leading-tight font-bold aria-disabled:opacity-35',
           name.split(/[\s-]/).some((word) => word.length > LONGEST_WORD) ? 'text-[9px] tracking-tighter' : 'text-2xs', size, on ? 'held bg-(--pc)/45' : 'bg-space/45')}
         onPointerDown={(e) => { e.currentTarget.setPointerCapture?.(e.pointerId); fingers.current.add(e.pointerId); set(true); }}
         onPointerUp={end} onPointerCancel={end}>{name}</div>);
}

/** Over everything on a touch screen held upright: the arena is wide, so ask for it sideways. */
export const RotateNote = () => (
  <div id="rotate-note" className="fixed inset-0 z-40 flex-col [display:none] items-center justify-center gap-3 bg-veil p-6 text-center text-xl portrait:pointer-coarse:flex">
    <span className="text-5xl">⟳</span>
    Turn your device sideways to play.
  </div>);
