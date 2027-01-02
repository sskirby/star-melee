// The countdown to a fight, 3, 2, 1, Go!, with each player's keys beside their ship: to find them, and to skip the countdown with. MatchFlow
// (src/match/match-flow.ts) says how long it is, and who is ready.

import { useLayoutEffect, useRef, type ReactNode } from 'react';
import type { Game } from '../app/main.ts';
import type { Box } from '../browser/element.ts';
import type { Input, PlayerKeys } from '../config/types.ts';
import type { Point } from '../sim/space/motion.ts';
import type { Spot } from '../sim/world/framing.ts';
import { keysFor } from './hud-ui.tsx';
import { keptClear } from './hud.ts';
import { placeBesideShip } from './kit/beside-ship.ts';
import { cx, playerColor } from './kit/ui-kit.tsx';
import { shipNumber, type ShipNumber } from '../sim/world/seats.ts';

type GameProps = { g: Game };
type PlayerProps = { g: Game; p: ShipNumber };

/** How a number of the countdown looks. */
const LAUNCHED_NUMBER =
  'absolute -translate-1/2 bg-linear-to-b from-white from-20% via-[color-mix(in_srgb,var(--pc),white_45%)] via-55% to-(--pc) to-85% bg-clip-text font-black whitespace-nowrap text-transparent phone:top-[40%]';

/** Where its middle comes to rest, its size, and that of the word that takes its place once the player is ready: in the middle of the screen, or for two at one keyboard one on each side, below their cards even if both are on the left. */
interface Rest {
  place: string;
  size: string;
  readySize: string;
}
const LAUNCHED_ALONE: Rest = {
  place: 'top-[max(40%,min(285px,83%))] left-1/2',
  size: 'text-[min(230px,18vw,30vh)]/none',
  readySize: 'text-[min(92px,7vw,12vh)]/none',
};
const LAUNCHED_PAIR: Rest[] = ['left-[35%]', 'left-[65%]'].map((left) => ({
  place: `top-[max(40%,min(330px,83%))] ${left}`,
  size: 'text-[min(180px,13vw,30vh)]/none',
  readySize: 'text-[min(72px,5vw,12vh)]/none',
}));

/**
 * 3, 2, 1, Go! over the arena as a fight begins or goes on after a pause, for each player here, in their colour, or once for whoever only watches. (Out of the way of fingers, and not
 * for the Announcer. Below the HUD's cards in a small window.)
 */
export function StartCountdown({ g }: GameProps) {
  const own = g.playersHere(),
    [one, two] = own.map((p) => g.launchSpot(p)),
    box = useRef<HTMLDivElement>(null);
  if (one && two && isRightOf(one, two)) own.reverse(); // (each on the side of their ship; one above the other, player 1 is on the left)
  useLayoutEffect(() => placeKeys(g, box.current!)); // (every time, as the camera may have moved)
  return (
    <div ref={box} id="countdown" aria-hidden className="pointer-events-none fixed inset-0 overflow-hidden">
      {!own.length && <Launch g={g} p={null} at={LAUNCHED_ALONE} />}
      {own.map((p, k) => (
        <Launch key={p} g={g} p={p} at={own.length > 1 ? LAUNCHED_PAIR[k] : LAUNCHED_ALONE} />
      ))}
      {own
        .filter((p) => showsKeys(g, p))
        .map((p) => (
          <ShipKeys key={p} g={g} p={p} />
        ))}
    </div>
  );
}

/** Is the one to the right of the other, and not just above or below it? */
const isRightOf = (one: Spot, other: Spot): boolean =>
  one.x - other.x > Math.min(window.innerWidth, window.innerHeight) / 8;

/**
 * One player's numbers: each shoots out of their ship, along a beam and with a trail, and fades out where it stops (`at`). With Go! a wave
 * spreads from the ship. Once the player is ready, it says so instead. With reduced motion, until the ship has been drawn, or for nobody's ship (null), they are only there.
 */
function Launch({ g, p, at }: GameProps & { p: ShipNumber | null; at: Rest }) {
  const ready = p !== null && g.readyInCountdown(p),
    text = ready ? 'Ready' : g.countdown,
    box = useRef<HTMLDivElement>(null),
    number = useRef<HTMLSpanElement>(null);
  const spot = p === null ? null : g.launchSpot(p),
    launched = !!spot && !ready; // (that stays, where the numbers come and go)
  useLayoutEffect(() => {
    if (!spot || !box.current || !number.current) return;
    const { offsetLeft, offsetTop } = number.current; // (where its middle comes to rest, wherever its animation has it)
    const way = wayOfLaunch(spot, { x: offsetLeft, y: offsetTop });
    for (const [name, value] of Object.entries(way)) box.current.style.setProperty(name, value);
  }, [text, launched]); // (from where the ship is as the number appears)
  const go = text === 'Go!';
  return (
    <div data-launch={p} ref={box} className="absolute inset-0" style={playerColor(p === null ? 'white' : g.colors[p])}>
      <div key={`${text}${launched}`} className="contents">
        {launched && (
          <>
            <div
              className={cx(
                'absolute top-(--y) left-(--x) -translate-1/2 rounded-full border-[color-mix(in_srgb,var(--pc),white_40%)] opacity-0 shadow-[0_0_18px_var(--pc),inset_0_0_18px_var(--pc)]',
                go
                  ? 'size-[200vmax] border-6 motion-safe:animate-launch-wave'
                  : 'size-65 border-4 motion-safe:animate-launch-ring',
              )}
            />
            <div className="absolute top-(--y) left-(--x) h-[min(190px,18vw)] w-(--far) origin-left -translate-y-1/2 bg-linear-to-r from-[color-mix(in_srgb,var(--pc),white_40%)] to-transparent opacity-0 [clip-path:polygon(0_50%,100%_0,100%_100%)] motion-safe:animate-launch-beam" />
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <div
                key={n}
                data-text={text}
                className={cx(
                  LAUNCHED_NUMBER,
                  at.place,
                  at.size,
                  'opacity-0 before:content-[attr(data-text)] motion-safe:animate-launch-ghost',
                )}
                style={{ animationDelay: `${n * 18}ms` }}
              />
            ))}
          </>
        )}
        <span
          ref={number}
          data-number
          className={cx(
            LAUNCHED_NUMBER,
            at.place,
            ready ? at.readySize : at.size,
            'drop-shadow-[0_0_14px_var(--pc)]',
            launched && 'launched',
            launched && (go ? 'motion-safe:animate-launch-go' : 'motion-safe:animate-launch'),
          )}
        >
          {text}
        </span>
      </div>
    </div>
  );
}

/** For the styles of a number that shoots out of a ship: where that is, and how far off and which way it is from where the number comes to rest. */
function wayOfLaunch(ship: Point, rest: Point): Record<`--${string}`, string> {
  const dx = ship.x - rest.x,
    dy = ship.y - rest.y;
  return {
    '--x': `${ship.x}px`,
    '--y': `${ship.y}px`,
    '--dx': `${dx}px`,
    '--dy': `${dy}px`,
    '--far': `${Math.hypot(dx, dy)}px`,
    '--turn': `${Math.atan2(-dy, -dx)}rad`,
  };
}

/** Whether the player of ship p still has their keys by it: until they are ready. (By touch there are none.) */
const showsKeys = (g: Game, p: ShipNumber): boolean =>
  !g.touchUi && g.startsIn > 0 && !g.readyInCountdown(p) && !!g.launchSpot(p);

/** The keys that fly ship p, as they lie under the fingers, those that fire, and what they do now. placeKeys says where. */
function ShipKeys({ g, p }: PlayerProps) {
  const { primary, secondary } = g.world!.ships[p].cfg;
  return (
    <div
      data-ship-keys={p}
      className="absolute flex flex-col items-center gap-1 text-xs font-semibold whitespace-nowrap text-white [text-shadow:0_0_5px_var(--color-black),0_0_5px_var(--color-black)]"
      style={playerColor(g.colors[p])}
    >
      <div className="flex items-end gap-5">
        <Keys word="fly">
          <KeyCap g={g} p={p} action="thrust" />
          <div className="flex gap-1">
            <KeyCap g={g} p={p} action="left" />
            <KeyCap g={g} p={p} action="right" />
          </div>
        </Keys>
        <Keys word="fire">
          <div className="flex gap-1">
            {primary && <KeyCap g={g} p={p} action="primary" />}
            {secondary && <KeyCap g={g} p={p} action="secondary" />}
          </div>
        </Keys>
      </div>
      One of each to start now
    </div>
  );
}

const Keys = ({ word, children }: { word: string; children: ReactNode }) => (
  <div className="flex flex-col items-center gap-1">
    {children}
    {word}
  </div>
);

/** A key that the player has, lit once they have pressed it. (Online, where both players' keys fly the ship, the first's.) */
function KeyCap({ g, p, action }: PlayerProps & { action: keyof PlayerKeys & keyof Input }) {
  const [label] = keysFor(g, p, action);
  if (!label) return null;
  return (
    <span
      data-pressed={g.readyKeys.pressedFor(p)[action] || undefined}
      className="flex h-8.5 min-w-8.5 items-center justify-center rounded-md border-2 border-(--pc) bg-space/80 px-1.5 text-base data-pressed:border-white data-pressed:bg-(--pc) data-pressed:text-space data-pressed:[text-shadow:none]"
    >
      {label}
    </span>
  );
}

/** Put each player's keys by their ship, clear of the HUD's cards, the numbers, the other ships here and each other. */
function placeKeys(g: Game, countdown: HTMLElement): void {
  const overlay = { width: countdown.offsetWidth, height: countdown.offsetHeight },
    ships = g.playersHere().flatMap((p) => g.launchSpot(p) ?? []),
    taken: Box[] = [...keptClear(), ...numbersAtRest(countdown), ...ships.map(boxAround)];
  for (const keys of countdown.querySelectorAll<HTMLElement>('[data-ship-keys]')) {
    const size = { width: keys.offsetWidth, height: keys.offsetHeight },
      place = placeBesideShip(size, g.launchSpot(shipNumber(Number(keys.dataset.shipKeys)))!, overlay, taken);
    keys.style.left = `${place.left}px`;
    keys.style.top = `${place.top}px`;
    taken.push(place);
  }
}

/** Where the numbers stop, wherever their animations have them. */
const numbersAtRest = (countdown: HTMLElement): Box[] =>
  [...countdown.querySelectorAll<HTMLElement>('[data-number]')].map((el) => ({
    left: el.offsetLeft - el.offsetWidth / 2,
    top: el.offsetTop - el.offsetHeight / 2,
    width: el.offsetWidth,
    height: el.offsetHeight,
  }));

const boxAround = ({ x, y, r }: Spot): Box => ({ left: x - r, top: y - r, width: 2 * r, height: 2 * r });
