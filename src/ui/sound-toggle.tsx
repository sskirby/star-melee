// The sound button, and the volume that it opens.

import { useRef, useState, useEffect, type MouseEvent as ReactMouseEvent, type RefObject } from 'react';
import { VolumeSlider } from './settings-ui.tsx';
import type { Game } from '../app/main.ts';
import { Button, cx, whenLifted } from './kit/ui-kit.tsx';
import { highlight } from './pause-ui.tsx';

type GameProps = { g: Game };

/**
 * Corner speaker icon: shows muted / waiting-for-a-key / on, and toggles on click. Its volume slider shows above it
 * while the mouse is over it. By touch, once sound is on, the first tap opens the slider and the next one mutes, except
 * in a fight, where the fire buttons are over that corner: there a tap mutes, and the slider waits for a pause.
 */
export function SoundToggle({ g, short }: GameProps & { short: boolean }) {
  const st = g.sound.status;
  const key = g.acts.nameFor(g.acts.mute),
    muteKey = key ? ` (${key})` : '';
  const box = useRef<HTMLDivElement>(null),
    [pressed, setPressed] = usePressedWhileLocked(g, box);
  const inFight = () => g.touchPlayer() !== null && !g.onlinePaused,
    [tapped, setTapped] = useOpenedByTap(box, inFight());
  const shown = pressed && st === 'on' ? 'locked' : st;
  // The press or key that first lets the browser play sound does only that: by the time it is a click, sound is on, and it would mute it again.
  const unlocking = useRef(false);
  const locked = () => g.sound.status === 'locked'; // (asked at the press: sound may be on before the button is drawn again)
  const click = (e: ReactMouseEvent<HTMLButtonElement>) => {
    const byKey = e.detail === 0;
    g.sound.unlock();
    setPressed(false);
    if (unlocking.current) {
      if (!byKey) unlocking.current = false;
      return;
    } // (a held key clicks again and again)
    if (g.touchUi && !tapped && !inFight()) {
      setTapped(true);
      return;
    }
    if (g.sound.ready || g.sound.muted) g.sound.toggleMute();
  };
  return (
    <div ref={box} className="group relative">
      <Button
        id="sound-toggle"
        title={st === 'muted' ? `Sound is muted: click to unmute${muteKey}` : `Click to mute${muteKey}`}
        className={cx(
          'flex items-center gap-1.5 bg-space/65 px-2.5 py-[5px] text-xs',
          st === 'muted' && 'border-danger text-muted',
          st === 'locked' && 'motion-safe:animate-nudge text-gold',
        )}
        onPointerDown={() => {
          unlocking.current = locked();
        }}
        onClick={click}
        onKeyDown={(e) => {
          if (!e.repeat) unlocking.current = locked();
        }}
      >
        <SpeakerIcon status={st} />
        <span
          className={cx(
            g.online &&
              g.touchUi &&
              shown === 'locked' &&
              'max-[760px]:sr-only' /* nor beside the online status line */,
            short && noRoomBesideGear(g, shown),
          )}
        >
          {soundLabel(g, shown, muteKey)}
        </span>
      </Button>
      {/* The gap below it is padding, so the mouse can cross to it without leaving. */}
      {/* (Enter presses nothing on a slider, so on the pause screen it is the menu's: to go on, not to quit.) */}
      <div
        id="volume"
        onFocus={() => {
          if (!g.spectating) highlight(g, 0);
        }}
        className={cx(
          'absolute right-0 bottom-full pb-1.5 group-hover:visible group-focus-within:visible',
          !tapped && 'invisible',
        )}
      >
        <div className="rounded-md border border-edge bg-space/90 px-2.5 py-1">
          <VolumeSlider g={g} />
        </div>
      </div>
    </div>
  );
}

/** Milliseconds to wait for the click of a press that has lifted. */
const CLICK_WAIT = 400;

/**
 * Whether a press is on, or its click is still to come, that began while sound waited for one. It can let sound start before it lifts. The label of SoundToggle, and so its size and the place of the gear beside
 * it, stays until the press is over, or a click on either lands on whatever is behind where it was.
 */
function usePressedWhileLocked(g: Game, box: RefObject<HTMLDivElement | null>) {
  const state = useState(false),
    [, setPressed] = state;
  useEffect(() => {
    const press = ({ pointerId, target }: PointerEvent) => {
      if (g.sound.status !== 'locked' || !box.current!.parentElement!.contains(target as Node)) return;
      setPressed(true);
      const until = new AbortController();
      const lifted = () => {
        until.abort();
        setTimeout(() => setPressed(false), CLICK_WAIT); // (the click comes just after the finger lifts, if it comes at all)
      };
      whenLifted(pointerId, lifted, until.signal); // (a thumb resting elsewhere may lift first)
    };
    window.addEventListener('pointerdown', press, true); // (first of all, before it lets sound start)
    return () => window.removeEventListener('pointerdown', press, true);
  }, []);
  return state;
}

/** Whether a tap has opened the volume slider in the box. A press anywhere else closes it, and so does a fight. */
function useOpenedByTap(box: RefObject<HTMLDivElement | null>, fighting: boolean) {
  const state = useState(false),
    [tapped, setTapped] = state;
  useEffect(() => {
    if (fighting) setTapped(false);
  }, [fighting]);
  useEffect(() => {
    if (!tapped) return;
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setTapped(false);
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [tapped]);
  return state;
}

/** Crossed out while muted, its waves faint until sound may play. */
const SpeakerIcon = ({ status }: { status: Game['sound']['status'] }) => (
  <svg
    className="size-5 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round]"
    viewBox="0 0 24 24"
    aria-hidden="true"
  >
    <path className="fill-current" d="M4 9h4l5-4v14l-5-4H4z" />
    {status === 'muted' ? (
      <path d="M16 9l6 6M22 9l-6 6" />
    ) : (
      <path className={status === 'locked' ? 'opacity-35' : ''} d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" />
    )}
  </svg>
);

/** In which windows the words beside the gear have no room, and only a screen reader has them. */
function noRoomBesideGear(g: Game, shown: Game['sound']['status']): string {
  if (shown === 'muted' && g.overlay === 'replay' && !g.online /* (there the bar is above these) */)
    return 'max-[620px]:sr-only min-[800px]:max-[1279px]:sr-only'; // or the gear is over the replay's Back, once its bar is beside them
  if (shown === 'locked' && !g.touchUi) return 'max-[900px]:sr-only'; // or, online, the gear is over Leave
  return 'max-[620px]:sr-only'; // (the smallest phones and windows)
}

/** What the sound button says beside its icon. */
function soundLabel(g: Game, shown: Game['sound']['status'], muteKey: string): string {
  // (Beside a replay and the highlights without its key, whose name can be long: the title has it.)
  if (shown === 'muted') return `Muted${g.replayed ? '' : muteKey}`;
  if (shown === 'locked') return g.touchUi ? 'Tap for sound' : 'Press any key for sound';
  return '';
}
