// The campaign's ships: the list of the fleet, where they are docked, their crews, and building new ones.

import { useLayoutEffect, useRef, useState, type ComponentProps, type RefObject } from 'react';
import { shipsLeft } from '../campaign-words.ts';
import { scoreText } from '../../fight-setup/teams.ts';
import {
  Badge,
  Button,
  Card,
  CardList,
  cx,
  Detail,
  HoldButton,
  KeyButton,
  ListHeading,
  playerColor,
} from '../../ui/kit/ui-kit.tsx';
import type { Campaign, FleetShip } from '../campaign.ts';
import type { Game } from '../../app/main.ts';
import type { ShipConfig } from '../../config/types.ts';
import { SMALL, type MapProps, ShipPicture, Improvements, dockName, ScanMark } from './campaign-parts.tsx';
import { buildText } from './campaign-news.ts';
import { nextRank, winsForAce } from '../aces.ts';
import { improvementsOn } from '../blueprints.ts';
import {
  assignTo,
  builtAs,
  builtOf,
  canBuild,
  costOf,
  crewFor,
  fillAllCrews,
  fillCrew,
  putFirst,
  shortOf,
  perksOfAce,
} from '../fleet.ts';

/**
 * Sends people from the ark: `need` of them, if it has that many. It goes once nobody is needed (or `offered` says so), but not
 * from under the keyboard's focus: a second Enter would end the turn.
 */
function CrewButton({
  need,
  has,
  offered = need > 0,
  label = 'Crew',
  title,
  className,
  onClick,
  ...props
}: Omit<ComponentProps<typeof Button>, 'onClick'> & {
  need: number;
  has: number;
  offered?: boolean;
  label?: string;
  onClick: () => void;
}) {
  const [kept, keep] = useState(false),
    off = !need || !has;
  if (!offered && !kept) return null;
  return (
    <Button
      {...props}
      title={need ? title : undefined}
      className={cx(SMALL, 'aria-disabled:opacity-45', className)}
      disabled={off && !kept}
      aria-disabled={(off && kept) || undefined}
      onBlur={(e) => {
        if (e.currentTarget !== document.activeElement /* the window lost it, which gives it back */) keep(false);
      }}
      onClick={(e) => {
        if (off) return;
        keep(e.currentTarget === document.activeElement);
        onClick();
      }}
    >
      {need ? `${label} +${Math.min(need, has)}` : 'Full'}
    </Button>
  );
}

/** The fleet: who flies, who waits in reserve, and the crew each ship has left. */
export function FleetList({ g, c }: MapProps) {
  const { fleet, crew } = c.state,
    wing = c.launches,
    short = fleet.map((f) => shortOf(c, f)).filter((n) => n > 0),
    all = short.reduce((sum, n) => sum + n, 0);
  return (
    <section id="fleet" className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <ListHeading>
          Your fleet,{' '}
          {fleet.length > c.ark.docks
            ? `${fleet.length} ships, ${c.ark.docks} docks`
            : `${fleet.length} of ${c.ark.docks} docks`}
        </ListHeading>
        {/* (No taller than the line it is on, so that the ships below stay where they are when it comes and goes.) */}
        {!c.state.fight && (
          <CrewButton
            id="map-crew-all"
            label="Crew all"
            className="-my-1"
            need={all}
            offered={short.length > 1}
            has={crew}
            title={`Send up to ${all} people from the ark, to the first ships of your fleet first`}
            onClick={() => g.campaign.onFleet((x) => fillAllCrews(x))}
          />
        )}
      </div>
      {fleet.length === 0 && <p className="m-0">{shipsLeft(c) ? 'No others. Build some.' : 'No ships. Build some.'}</p>}
      <CardList className="m-0 flex-none list-none overflow-visible p-0">
        {fleet.map((f, i) => (
          <FleetCard key={i} g={g} c={c} f={f} role={roleText(g, i, wing)} at={i} />
        ))}
      </CardList>
      {(c.state.waiting ?? []).map((ace, i) => (
        <p key={i} className="m-0 text-sm phone:text-2xs">
          <span className="text-gold">★ {ace.name}</span> waits for a ship.
        </p>
      ))}
    </section>
  );
}

/** Who flies the ship at a place in the fleet. `wing`: how many of it fly at a time. */
function roleText(g: Game, at: number, wing: number): string {
  if (at < (g.campaign.twoFly ? 2 : 0)) return `Player ${at + 1}`;
  if (!at && !g.campaign.crewFlies) return 'You';
  return at < wing ? 'Wing' : 'Reserve';
}

/** More than this don't fit under a ship's picture. */
const MOST_STARS = 4;

function FleetCard({
  g,
  c,
  f,
  role,
  at,
}: MapProps & {
  f: FleetShip;
  role: string;
  /** Its place in the fleet. */
  at: number;
}) {
  const s = builtAs(c, f),
    perks = perksOfAce(c, f),
    kind = g.shipById(f.id)!.name,
    pilotColor = g.campaign.twoFly && at < 2 ? pilotColors(g)[at] : undefined;
  return (
    <Card data-tip-ship={s.id} data-tip-own={c.state.fleet.indexOf(f)} className="flex items-center gap-2 px-2! py-1!">
      <span className="relative flex-none">
        <ShipPicture g={g} s={g.shipById(f.id)!} className="block size-9 phone:size-7" />
        <WinMark c={c} f={f} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate font-semibold">
          {f.name && (
            <span className="text-gold" title={`An ace. Kind of ship: ${kind}. Fights won: ${f.wins ?? 0}`}>
              ★ <span className="sr-only">Ace, {kind}: </span>
            </span>
          )}
          {s.name}
        </div>
        <div
          className="flex flex-wrap items-center gap-x-1.5 text-xs whitespace-nowrap phone:text-2xs" /* (who flies it goes on a line of its own where there is no room) */
        >
          <span className="block h-1.5 max-w-14 min-w-4 flex-1 overflow-hidden rounded-sm bg-track">
            <span className="block h-full bg-crew" style={{ width: `${(100 * f.crew) / s.crew}%` }} />
          </span>
          {f.crew} / {s.crew}{' '}
          <span
            className={pilotColor ? 'font-semibold' : 'opacity-60'}
            style={pilotColor ? { color: pilotColor } : undefined}
          >
            {role}
          </span>
        </div>
        {(perks.length > 0 || improvementsOn(c, s.id).length > 0) && (
          <div className="mt-0.5 leading-none">
            <Improvements c={c} id={s.id} own={perks} />
          </div>
        )}
      </div>
      <span data-no-tip className="flex flex-none gap-1">
        {!c.state.fight && <FleetButtons g={g} c={c} f={f} at={at} />}
      </span>
    </Card>
  );
}

/** The colours of two players who fly along, as in the fight. */
const pilotColors = (g: Game) => g.config.game.render.teamColors.blue;

/** Over the picture of a ship of the fleet: how many wins it has of those it takes to be an ace, or an ace to get another perk. */
function WinMark({ c, f }: { c: Campaign; f: FleetShip }) {
  const { wins = 0, name } = f,
    needed = name ? nextRank(c, f) : winsForAce(c);
  if (!needed || !(name || wins)) return null;
  return (
    <span
      className="absolute inset-x-0 -bottom-0.5 text-center text-2xs leading-none tracking-tighter whitespace-nowrap text-gold"
      title={`${wins} of ${needed} wins: then it ${name ? 'gets another perk' : 'is an ace'}`}
    >
      <span className="sr-only">
        {wins} of {needed} wins{' '}
      </span>
      <span aria-hidden="true">
        {name || needed > MOST_STARS ? `${wins}/${needed}` : <WinStars wins={wins} of={needed} />}
      </span>
    </span>
  );
}

const WinStars = ({ wins, of }: { wins: number; of: number }) => (
  <>
    {'★'.repeat(wins)}
    <span className="opacity-35">{'★'.repeat(Math.max(0, of - wins))}</span>
  </>
);

/** What can be done with a ship of the fleet between fights: fill it up, and say who flies it. */
function FleetButtons({ g, c, f, at }: MapProps & { f: FleetShip; at: number }) {
  const { twoFly } = g.campaign,
    { crew, fleet } = c.state,
    short = shortOf(c, f),
    called = dockName(c, f);
  return (
    <>
      <CrewButton
        need={short}
        has={crew}
        title={`Send up to ${short} people from the ark`}
        aria-label={short ? `Crew +${Math.min(short, crew)}, ${called}` : `Full, ${called}`}
        onClick={() => g.campaign.onFleet((x) => fillCrew(x, f))}
      />
      {twoFly &&
        fleet.length > 1 &&
        ([0, 1] as const).map((p) => <PilotButton key={p} g={g} c={c} f={f} at={at} p={p} />)}
      {!twoFly && at > 0 && (
        <Button
          className={SMALL}
          title="Put this ship first: the one you fly"
          aria-label={`Lead with the ${called}`}
          onClick={() => g.campaign.onFleet((x) => putFirst(x, f))}
        >
          Lead
        </Button>
      )}
    </>
  );
}

/** Player p, of two, flies this ship. */
const PilotButton = ({ g, c, f, at, p }: MapProps & { f: FleetShip; at: number; p: 0 | 1 }) => (
  <Button
    className={cx(
      SMALL,
      'font-bold text-(--pc) aria-pressed:border-(--pc) aria-pressed:bg-(--pc) aria-pressed:text-black',
    )}
    style={playerColor(pilotColors(g)[p])}
    aria-pressed={at === p}
    aria-label={`Player ${p + 1} flies the ${dockName(c, f)}`}
    title={`Player ${p + 1} flies this one`}
    onClick={() => g.campaign.onFleet((x) => assignTo(x, f, p))}
  >
    P{p + 1}
  </Button>
);

/** How long a new ship takes to its dock, in ms: until the clunk of its sound (dockShip in config/sound.json). */
const DOCKING_MS = 500;
/** The docks stay in sight while the list scrolls under them, unless there are more than this: they would take too much of the panel. */
const MOST_IN_SIGHT = 12;

/** The ships the ark has blueprints of, and what each takes. */
export function BuildList({ g, c }: MapProps) {
  const ships = c.state.blueprints
    .flatMap((id) => g.shipById(id) ?? [])
    .sort((a, b) => costOf(c, a.id).metal - costOf(c, b.id).metal || a.score - b.score);
  const scans = Object.keys(c.state.scans ?? {}).flatMap((id) => g.shipById(id) ?? []);
  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <h2 className="m-0 text-xl phone:text-md">Build ships</h2>
        <KeyButton id="map-build-done" g={g} act={g.campaign.putAway}>
          Done
        </KeyButton>
      </div>
      {/* (Two lines high whatever it says, and the rows and buttons below as large as they get: what is under the mouse stays there as the ark runs out.) */}
      <p className="m-0 min-h-[2.8em] text-sm opacity-75 phone:text-2xs">{buildText(g, c)}</p>
      <Docks g={g} c={c} />
      <CardList className="m-0 flex-none list-none overflow-visible p-0">
        {ships.map((s) => (
          <ShipToBuild key={s.id} g={g} c={c} s={s} />
        ))}
      </CardList>
      {scans.length > 0 && <Scans g={g} c={c} scans={scans} />}
    </>
  );
}

/** The ark's docks with the ships in them, over the list of ships to build. One just built flies there from its row of the list. */
function Docks({ g, c }: MapProps) {
  const { fleet } = c.state,
    list = useRef<HTMLUListElement>(null),
    slots = Math.max(c.ark.docks, fleet.length),
    sticky = slots <= MOST_IN_SIGHT;
  useRoomUnderDocks(list, sticky);
  useArrivals(list, fleet);
  return (
    <ul
      ref={list}
      id="docks"
      aria-label="Your ships"
      className={cx(
        '-mx-1 m-0 flex list-none flex-wrap gap-1.5 bg-panel p-1',
        sticky && 'sticky -top-3 z-1 phone:-top-2',
      )}
    >
      {Array.from({ length: slots }, (_, i) => {
        const s = fleet[i] && g.shipById(fleet[i].id);
        return s ? (
          <li
            key={i}
            title={fleet[i].name ?? s.name}
            className="size-11 rounded-md border border-card-hover bg-field p-0.5 phone:size-8"
          >
            <ShipPicture g={g} s={s} className="block size-full" />
          </li>
        ) : (
          <li key={i} aria-hidden="true" className="size-11 rounded-md border border-dashed border-edge phone:size-8" />
        );
      })}
    </ul>
  );
}

/** While the docks are `sticky`, a button under them that Tab goes back to comes out from there. */
function useRoomUnderDocks(list: RefObject<HTMLUListElement | null>, sticky: boolean): void {
  useLayoutEffect(() => {
    if (!sticky) return;
    const docks = list.current!,
      panel = docks.closest<HTMLElement>('#map-panel')!;
    const watch = new ResizeObserver(() => {
      panel.style.scrollPaddingTop = `${docks.offsetHeight + 4}px`;
    });
    watch.observe(docks);
    return () => {
      watch.disconnect();
      panel.style.scrollPaddingTop = '';
    };
  }, [sticky]);
}

/** A ship that has just been built flies to its dock. */
function useArrivals(list: RefObject<HTMLUListElement | null>, fleet: readonly FleetShip[]): void {
  const had = useRef(fleet.length);
  useLayoutEffect(() => {
    const built = fleet.length > had.current;
    had.current = fleet.length;
    const dock = list.current?.children[fleet.length - 1],
      ship = dock?.firstElementChild;
    if (!built || !dock || !ship) return;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const from = document
      .querySelector(`[data-builds="${CSS.escape(fleet.at(-1)!.id)}"]`)
      ?.firstElementChild?.getBoundingClientRect();
    if (from && !still && ship.tagName === 'IMG' /* drawn by now */) flyIn(ship, from);
    flashDock(dock, still ? 0 : DOCKING_MS);
  }, [fleet.length]);
}

/** A ship that has just been built flies to its dock from `from`, where its picture was in the list. */
function flyIn(ship: Element, from: DOMRect): void {
  const to = ship.getBoundingClientRect(),
    x = from.x + from.width / 2 - to.x - to.width / 2,
    y = from.y + from.height / 2 - to.y - to.height / 2,
    k = from.width / to.width;
  ship.animate(
    [
      { transform: `translate(${x}px, ${y}px) scale(${k})` },
      { transform: `translate(${x * 0.6}px, ${y * 0.45}px) scale(${k * 1.35})` },
      { transform: 'none' },
    ],
    { duration: DOCKING_MS, easing: 'ease-in-out' },
  );
}

/** A dock glows as a ship comes into it, after `delay` ms. */
function flashDock(dock: Element, delay: number): void {
  dock.animate(
    [
      { boxShadow: '0 0 0 2px var(--color-gold), 0 0 20px var(--color-gold)' },
      { boxShadow: '0 0 0 0 transparent, 0 0 0 transparent' },
    ],
    { duration: 900, delay, easing: 'ease-out' },
  );
}

/** One of them, with what it takes of what the ark has. */
function ShipToBuild({ g, c, s }: MapProps & { s: ShipConfig }) {
  const { metal, crew } = c.state,
    need = costOf(c, s.id),
    { aboard } = crewFor(c, s.id),
    all = builtOf(c, s.id).crew,
    isShort = aboard > 0 && aboard < all;
  return (
    <Card data-builds={s.id} data-tip-ship={s.id} data-tip-own="" className="flex items-center gap-2 px-2! py-1!">
      <ShipPicture g={g} s={s} className="size-11 phone:size-8" />
      <div className="min-w-0 flex-1">
        <div className="font-semibold">
          {s.name} <Badge title="Balance score">{scoreText(s.score)}</Badge> <Improvements c={c} id={s.id} />
        </div>
        <Detail>
          <span
            data-longest={`${need.metal} metal, ${all} of ${all} crew`}
            className="grid *:[grid-area:1/1] before:invisible before:[grid-area:1/1] before:content-[attr(data-longest)]"
          >
            <span>
              <Cost n={need.metal} have={metal} what="metal" />,{' '}
              {isShort ? (
                <span
                  className="text-gold"
                  title="It takes everyone the ark has left, and flies without a full crew until you send more"
                >
                  {aboard} of {all} crew
                </span>
              ) : (
                <Cost n={need.crew} have={crew} what="crew" />
              )}
            </span>
          </span>
        </Detail>
      </div>
      <span data-no-tip>
        <HoldButton
          g={g}
          action={`build ${s.id}`}
          aria-disabled={!canBuild(c, s.id)}
          steady
          className="px-2.5 py-1 whitespace-nowrap aria-disabled:opacity-45"
          aria-label={`Build the ${s.name} (hold)`}
        >
          Build
        </HoldButton>
      </span>
    </Card>
  );
}

const Cost = ({ n, have, what }: { n: number; have: number; what: string }) => (
  <span className={cx(n > have && 'text-error')}>
    {n} {what}
  </span>
);

/** The ships that the ark has scans of, but not enough to build them. */
const Scans = ({ g, c, scans }: MapProps & { scans: readonly ShipConfig[] }) => (
  <section id="scans">
    <ListHeading className="mb-1.5">Scans: beat {c.rules.blueprints.scans} of a kind to build it</ListHeading>
    <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0">
      {scans.map((s) => (
        <li
          key={s.id}
          data-tip-ship={s.id}
          title={s.name}
          className="relative cursor-help rounded-md border border-line bg-field p-0.5"
        >
          <ShipPicture g={g} s={s} className="block size-11 phone:size-8" />
          <ScanMark c={c} s={s} />
        </li>
      ))}
    </ul>
  </section>
);
