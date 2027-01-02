// The HUD over a fight, as React components: each player's box with the bars and the names of the abilities, and the pointers and marks
// at the edges. Only the frame is drawn here: what changes every frame is written straight into it by HudUpdates (src/ui/hud.ts).

import { useLayoutEffect, type ReactNode } from 'react';
import { keyLabel } from '../settings/key-letters.ts';
import { MarkIcon } from './kit/ship-mark-ui.tsx';
import { marksShown } from '../settings/settings.ts';
import { othersName } from './kit/between-ui.tsx';
import { RunLine } from '../gauntlet/ui/gauntlet-between.tsx';
import { energyPrice, SLOTS } from '../config/abilities/index.ts';
import { ShipsLeft, sidesOfHud } from '../melee/ui/melee-ui.tsx';
import { isGuest, type ShipNumber, shipNumber, shipOf } from '../sim/world/seats.ts';
import { SKILL_NAMES } from '../config/skill.ts';
import { abilityName, practiceName } from './hud.ts';
import { cx, playerColor } from './kit/ui-kit.tsx';
import type { Game } from '../app/main.ts';
import type { Color, PlayerKeys, ShipConfig, Slot } from '../config/types.ts';

type GameProps = { g: Game };
type PlayerProps = { g: Game; i: ShipNumber };

/** The labels of the keys that do `action` for player i's ship. Online, either set of keys flies your own ship; offline, each player has their own. */
export function keysFor(g: Game, i: ShipNumber, action: keyof PlayerKeys): string[] {
  const { players } = g.config.controls;
  const codes = (g.online ? players : [players[g.playerAt(i)]]).map((k) => k[action]).filter((c): c is string => !!c);
  return [...new Set(codes)].map(keyLabel);
}

/** Who flies player i's ship, after its name: " (CPU)", or its skill if not normal (no longer than CPU: with a long name it must fit the panel), or online " (you)" / " (online)". */
export function playerTag(g: Game, i: ShipNumber) {
  const seat = g.fightCrowd?.[i];
  if (seat) return crowdTag(g, seat, i);
  const c = g.controllers[i];
  if (c && 'ai' in c) return ` (${c.ai.skill === 'normal' ? 'CPU' : SKILL_NAMES[c.ai.skill]})`;
  if (!g.online || g.spectating) return '';
  return i === shipOf(g.online.me) ? ' (you)' : ' (online)';
}

/** The tag of a player in a melee's crowd. */
function crowdTag(g: Game, seat: NonNullable<Game['fightCrowd']>[number], i: number): string {
  if (!seat.human) return seat.skill === 'normal' ? '' : ` (${SKILL_NAMES[seat.skill]})`;
  if (seat.covered) return ' (CPU)';
  return i === g.you ? ' (you)' : '';
}

/**
 * The two players' HUD panels. Only the frame is drawn here: the crew and energy
 * bars, the dimmed ability labels and the "dead" fade change every frame, so
 * HudUpdates writes those straight into the page and React leaves them alone.
 * `low`: under the How to play button, which the pause screen has in the corner.
 */
export function Hud({ g, hidden, low }: GameProps & { hidden: boolean; low: boolean }) {
  // New labels come up dimmed if they should be, not a frame later.
  useLayoutEffect(() => g.hud.updateLabels());
  // Only for whoever flies by keyboard here: the touch buttons have the names on them, and in a replay the keys do nothing.
  const labelled = g.touchUi || g.rewatch.replay ? [] : g.playersHere();
  if (g.fightCrowd && g.world) return <CrowdHud g={g} hidden={hidden} low={low} labelled={labelled} />;
  return (
    <div
      id="hud"
      className={cx(
        'pointer-events-none absolute inset-x-2.5 flex items-start justify-between',
        besideArk(g),
        low ? 'top-15 phone:top-13' : 'top-2.5',
      )}
      hidden={hidden}
    >
      {[0, 1].map(shipNumber).map((i) => {
        const ship = g.world?.ships[i];
        const tag = ship ? playerTag(g, i) : '';
        return (
          <HudPanel key={i} g={g} i={i} color={g.colors[i]}>
            <div className="wrap-anywhere phone:text-2xs">
              <MarkIcon player={i} severalFly={g.severalFly} />
              <span className="font-bold text-(--pc)">
                {practiceName(g, i) || (ship && othersName(g, i)) || `P${i + 1}`}
              </span>{' '}
              <span className="ship">
                {g.flownBy(i)?.name}
                <span className="phone:[display:none]">{tag}</span>
              </span>
            </div>
            <HudBar kind="crew" right={i > 0} />
            <HudBar kind="energy" right={i > 0} />
            {/* The power-up that is working for this ship, and its seconds left (HudUpdates). */}
            <div className="boost mt-1 text-2xs tabular-nums leading-4 font-bold" hidden></div>
            {ship &&
              labelled.includes(i) &&
              SLOTS.map((slot) => (
                <AbilityLabel key={slot} g={g} i={i} slot={slot} ship={g.flownBy(i) ?? ship.cfg} right={i > 0} />
              ))}
          </HudPanel>
        );
      })}
      <RunLine g={g} />
    </div>
  );
}

/** In a fight of the campaign the boxes leave room on a phone for the ark's buttons beside the pause button (ArkBar): for as long as it is fought, so that they don't change as those go. */
const besideArk = (g: Game) =>
  g.touchUi &&
  (g.overlay === null || g.overlay === 'pause') &&
  !!(g.setup?.help || g.world?.wayOut) &&
  'phone:[--least:130px] phone:[--widest:max(130px,min(calc(50*var(--vw))-10rem,11rem))]';

/** The boxes of a melee: those of whoever flies from this screen as in a duel, the others small under one another on the right. A spectator has two small ones on each side. */
function CrowdHud({ g, hidden, low, labelled }: GameProps & { hidden: boolean; low: boolean; labelled: ShipNumber[] }) {
  const own = g.playersHere(),
    [left, right] = sidesOfHud(g, own);
  const box = (i: ShipNumber, nth: number, { onRight }: { onRight: boolean }) => (
    <CrowdPanel
      key={i}
      g={g}
      i={i}
      right={onRight}
      nth={nth}
      small={!own.includes(i)}
      labelled={labelled.includes(i)}
    />
  );
  return (
    <div
      id="hud"
      className={cx(
        'pointer-events-none absolute inset-x-2.5 flex items-start justify-between',
        besideArk(g),
        low ? 'top-15 phone:top-13' : 'top-2.5',
      )}
      hidden={hidden}
    >
      <div className="flex flex-col items-start gap-1.5 phone:gap-1">
        {left.map((i, k) => box(i, k, { onRight: false }))}
      </div>
      <div className="flex flex-col items-end gap-1.5 phone:gap-1">
        {right.map((i, k) => box(i, k, { onRight: true }))}
      </div>
      <RunLine g={g} />
    </div>
  );
}

/** One of them, the `nth` on its side. */
function CrowdPanel({
  g,
  i,
  right,
  nth,
  small,
  labelled,
}: PlayerProps & { right: boolean; nth: number; small: boolean; labelled: boolean }) {
  const { ships, seats, teamed } = g.world!,
    ship = ships[i],
    name = othersName(g, i);
  return (
    <HudPanel
      g={g}
      i={i}
      color={g.colors[i]}
      right={right}
      small={small}
      crowd
      spare={isGuest(seats[i]) || (right && nth > 2)}
    >
      <div className="flex items-baseline gap-x-1.5 phone:text-2xs">
        <span className={cx('min-w-0 flex-1 truncate', right && 'order-2')}>
          <MarkIcon player={i} severalFly={g.severalFly} />
          <span className="font-bold text-(--pc)">
            {name || `P${g.playerAt(i) + 1}`}
            {small && playerTag(g, i)}
          </span>{' '}
          {name !== ship.cfg.name /* a monster goes by the name of its ship */ && (
            <span className={cx('ship', small && 'text-2xs phone:[display:none]')}>{ship.cfg.name}</span>
          )}
          {!small && <span className="phone:[display:none]">{playerTag(g, i)}</span>}
        </span>
        {(!teamed || !nth) && <ShipsLeft g={g} i={i} />}
      </div>
      <HudBar kind="crew" right={right} small={small} />
      <HudBar kind="energy" right={right} small={small} />
      <div className="boost mt-1 text-2xs tabular-nums leading-4 font-bold" hidden></div>
      {labelled &&
        SLOTS.map((slot) => <AbilityLabel key={slot} g={g} i={i} slot={slot} ship={ship.cfg} right={right} />)}
    </HudPanel>
  );
}

/** At the edge of the screen: the name of a power-up, a transport, a wreck, a ship to protect or a gate that is out of view, or of the player whose ship is, and an arrow the way it is. HudUpdates.updatePointers moves them, clear of whatever is marked `data-keep-clear`: mark anything new that stays on screen in a fight. They are over a phone's controls, which have the edges there, and let touches through. */
export const EdgePointers = ({ g }: GameProps) => (
  <>
    <Strips />
    <EdgePointer id="power-up-pointer" />
    <EdgePointer id="transport-pointer" />
    <EdgePointer id="gate-pointer" />
    <EdgePointer id="wreck-pointer" />
    <EdgePointer id="ward-pointer" />
    {g.world?.ward && <RockMarks />}
    {g.world?.ships.map((_, i) => (
      <EdgePointer key={i} id={`ship-pointer-${i}`} brief />
    ))}
  </>
);

/** What a phone with a notch wants kept clear at its sides, of what is placed by the whole glass, too. */
const Strips = () => (
  <>
    <div data-keep-clear className="pointer-events-none fixed inset-y-0 left-0 w-(--notch-left)" />
    <div data-keep-clear className="pointer-events-none fixed inset-y-0 right-0 w-(--notch-right)" />
  </>
);

/** The rocks that will hit a ship to protect, at most this many: an arrow where the path of one comes into view, and how many seconds it takes. HudUpdates.updateRocks moves them. */
const MOST_MARKS = 12;
const RockMarks = () => (
  <div
    id="rock-marks"
    aria-hidden="true"
    className="pointer-events-none fixed inset-0 z-14 text-lg leading-none font-bold tabular-nums [text-shadow:0_0_4px_var(--color-outline),0_0_2px_var(--color-outline),0_0_2px_var(--color-outline)]"
  >
    {Array.from({ length: MOST_MARKS }, (_, i) => (
      <div key={i} className="absolute top-0 left-0" hidden>
        <span className="absolute top-0 left-0">➤</span>
        <span className="absolute top-0 left-0"></span>
      </div>
    ))}
  </div>
);

/** A `brief` one is only the arrow on a phone, where a name would cover much of the fight. */
const EdgePointer = ({ id, brief }: { id: string; brief?: boolean }) => (
  <div
    id={id}
    className="pointer-events-none fixed top-0 left-0 z-15 flex items-center gap-1.5 rounded-md border border-current bg-space/85 px-2 py-0.5 text-2xs font-bold whitespace-nowrap"
    hidden
  >
    <span className={cx('name max-w-40 truncate', brief && 'phone:[display:none]')}></span>
    <span className="arrow leading-none">➤</span>
  </div>
);

/** One player's HUD box, mirrored for Player 2. On a phone it is small (and clear of the pause button), just the name and two thin bars, so that it covers less of the fight. A `spare` one has no room on a low screen. HudUpdates finds it as `.p0` / `.p1` and adds `dead`. */
function HudPanel({
  g,
  i,
  color,
  right = i > 0,
  small,
  spare,
  crowd,
  children,
}: GameProps & {
  i: number;
  color: Color;
  right?: boolean;
  small?: boolean;
  spare?: boolean;
  crowd?: boolean;
  children: ReactNode;
}) {
  const marked = marksShown(g.severalFly);
  const edge = right ? 'border-r-3 border-r-(--pc) text-right' : 'border-l-3 border-l-(--pc)';
  return (
    <div
      data-keep-clear
      data-panel
      className={cx(
        `p${i} relative rounded-md border border-line bg-space/60 px-2`,
        small ? smallBoxSize(marked) : boxSize(marked),
        'phone:wrap-anywhere phone:py-1 transition-opacity duration-500 [&.dead]:opacity-35 data-behind:opacity-30',
        edge,
        spare && '[@media(max-height:600px)]:[display:none]',
      )}
      style={playerColor(color)}
    >
      {children}
      {/* The status effects the ship is under, and their seconds left (HudUpdates). The box keeps its size: it hangs under it in a duel, and in a melee, where boxes are stacked, lies over its name. */}
      <div
        data-keep-clear
        className={cx(
          'status absolute rounded-md border border-current bg-space/95 px-2 text-xs font-bold tabular-nums phone:text-2xs',
          // (Inside a melee's box there is nothing for it to lie under: the ark's buttons, the pause button and the fight's rule are all beside them.)
          crowd
            ? 'inset-x-0 top-0 truncate text-center'
            : cx('top-full mt-1 whitespace-nowrap', right ? '-right-px' : '-left-px'),
        )}
        hidden
      ></div>
    </div>
  );
}

const smallBoxSize = (marked: boolean): string =>
  marked ? 'w-[244px] py-1 phone:w-[min(144px,calc(50*var(--vw))-154px)]' : 'w-[230px] py-1 phone:w-[130px]';

/** How large a player's box is: wider by the mark if that is shown, so that it takes nothing from the name. */
const boxSize = (marked: boolean): string =>
  cx(
    marked ? 'w-[274px]' : 'w-[260px]',
    'py-1.5 phone:w-max phone:max-w-(--widest,calc(50*var(--vw)-36px)) phone:min-w-(--least,150px)',
  );

/**
 * A crew or energy bar. HudUpdates sets its `.fill` width and `.label` text every frame. A crew bar has a pale `.lost` under
 * the fill too, which HudUpdates keeps wider for a moment, so that it shows what a hit took; and
 * HudUpdates marks a crew bar `data-low` when the ship is nearly lost, which turns it red and makes it pulse.
 */
function HudBar({ kind, right, small }: { kind: 'crew' | 'energy'; right: boolean; small?: boolean }) {
  const colors = kind === 'crew' ? 'from-crew-start to-crew' : 'from-energy-start to-energy';
  return (
    <div
      className={cx(
        kind,
        'group/bar relative overflow-hidden rounded-[3px] bg-track text-2xs data-low:motion-safe:animate-nudge phone:mt-0.5 phone:h-1.5',
        small ? 'mt-0.5 h-1.5' : 'mt-1 h-3.5 leading-3.5',
      )}
    >
      {kind === 'crew' && (
        <div
          className={cx(
            'lost absolute inset-y-0 bg-white/55 transition-[width] duration-100 ease-linear',
            /* (as the fill moves, so that it never shows ahead of it) */ right ? 'right-0' : 'left-0',
          )}
        ></div>
      )}
      {/* Dark at the label's end, on both sides. */}
      <div
        className={cx(
          'fill absolute inset-y-0 transition-[width] duration-100 ease-linear',
          right ? 'right-0 bg-linear-to-l' : 'left-0 bg-linear-to-r',
          colors,
          'group-data-low/bar:from-danger group-data-low/bar:to-muted',
        )}
      ></div>
      <span
        className={cx(
          'label relative px-1.5 tabular-nums [text-shadow:0_1px_2px_var(--color-black)] phone:[display:none]',
          small && '[display:none]',
        )}
      ></span>
    </div>
  );
}

/** One of a player's abilities under their energy bar: its key, name and energy cost. HudUpdates.updateLabels sets `data-no-energy`, which dims it. */
function AbilityLabel({ g, i, slot, ship, right }: PlayerProps & { slot: Slot; ship: ShipConfig; right: boolean }) {
  const ab = ship[slot];
  if (!ab) return null;
  return (
    <div
      className={cx(
        'ability mt-1 flex items-start gap-1.5 text-2xs leading-4 data-no-energy:opacity-45 phone:[display:none]',
        right && 'flex-row-reverse',
      )}
      data-player={i}
      data-slot={slot}
    >
      {/* (Two long key names go one above the other, or they would leave no room for the ability's.) */}
      <span className={cx('flex max-w-1/2 flex-none flex-wrap gap-1', right && 'justify-end')}>
        {keysFor(g, i, slot).map((key) => (
          <span
            key={key}
            className="key min-w-4 rounded-[3px] border border-edge px-1 text-center leading-3.5 font-bold"
          >
            {key}
          </span>
        ))}
      </span>
      <span className="name min-w-0 flex-1 wrap-anywhere">{abilityName(ship, slot)}</span>
      <span className="cost flex-none font-bold text-energy">{energyPrice(ab)}</span>
    </div>
  );
}
