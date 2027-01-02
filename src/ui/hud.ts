// What changes on the HUD every frame, which React would be too slow for: the bars, the fading of a box with a ship behind it, the power-up and its seconds, what dims for want of energy,
// the pointers to what is out of view, the marks of rocks, a fight's clock, a replay's timeline, the resting stick by touch and the frame rate.
// Game (src/app/main.ts) calls `update` each frame. What it writes in is drawn by src/ui/hud-ui.tsx, and by src/ui/touch-ui.tsx, src/ui/result-ui.tsx (the timeline),
// src/ui/hold-clock.tsx (the clock) and src/ui/settings-ui.tsx (the frame rate).

import { placePointers } from './kit/edge-pointers.ts';
import { settings } from '../settings/settings.ts';
import { markHue } from '../render/rock-marks.ts';
import { STATUS_COLORS } from '../render/views/view.ts';
import { circleMeetsBox, clearSpot } from './kit/ui-layout.ts';
import { isPowered, modeToTell } from '../sim/abilities/use.ts';
import { angleOf } from '../maths/angles.ts';
import { isLowCrew } from '../sim/fight-cues.ts';
import { clock } from '../maths/util.ts';
import type { World } from '../sim/world/world.ts';
import type { Point } from '../sim/space/motion.ts';
import type { Spot } from '../sim/world/framing.ts';
import type { Ship } from '../sim/world/entities.ts';
import type { ShipConfig, Slot, StatusKind } from '../config/types.ts';
import type { Game } from '../app/main.ts';
import type { Box } from '../browser/element.ts';
import type { Hud } from '../app/screens.ts';
import { shipNumber, type ShipNumber } from '../sim/world/seats.ts';

type OutOfView = ReturnType<Game['renderer']['outOfView']>;
/** A pointer that shows, and which way it is to point. */
interface Pointer {
  el: HTMLElement;
  way: Point;
}
/** An element of a ship's box, by its selector. */
type Part = (selector: string) => HTMLElement;

/** On the practice range, what the two sides are called. */
export const practiceName = (g: Game, i: number): string => (g.practice.on ? ['You', 'Target'][i] : '');

/** The seconds stand this far on from their arrow, in CSS pixels. */
const BY_ARROW = 26;
/** All on the screen that pointers keep clear of. */
export const keptClear = (): DOMRect[] =>
  [...document.querySelectorAll('[data-keep-clear]')]
    .map((el) => el.getBoundingClientRect())
    .filter((box) => box.width > 0);
/** Change what an element says, only when that is something new. */
const setText = (el: Element | null, text: string): void => {
  if (el && el.textContent !== text) el.textContent = text;
};

/** How long what a hit took stays on a crew bar, pale, before it drains, in seconds... */
const PALE_HOLD = 0.5;
/** ...how fast it then does, in whole bars a second... */
const PALE_DRAIN = 2;
/** ...and the most a fight moves between two frames. More is a jump in a replay, where nobody saw what was lost. */
const MOST_STEP = 0.25;

/** The pale part of a crew bar, as of the last frame: it reaches `pale` crew, and the ship in the box had `crew`. */
export interface CrewTrail {
  ship: Ship;
  time: number;
  crew: number;
  pale: number;
  hitAt: number;
  newestDrone: number;
}

/**
 * The pale part of a crew bar this frame, which shows what hits took. It goes by the time of the fight, so it waits out a
 * pause. Crew who leave in the ship's own drones are not lost to a hit, and another ship in the box starts with none.
 */
export function followCrew(was: CrewTrail | undefined, ship: Ship, world: Pick<World, 'time' | 'drones'>): CrewTrail {
  const own = world.drones.filter((d) => (d.launcher ?? d.owner) === ship && d.ab.crewFromShip);
  const { time } = world,
    { crew } = ship,
    dt = was ? time - was.time : 0;
  const newestDrone = own.reduce((id, d) => Math.max(id, d.id), 0);
  if (!was || was.ship !== ship || dt < 0 || dt > MOST_STEP)
    return { ship, time, crew, pale: crew, hitAt: -Infinity, newestDrone };
  const sent = own.reduce((sum, d) => (d.id > was.newestDrone ? sum + d.ab.droneCrew! : sum), 0);
  const hitAt = crew < was.crew - sent ? time : was.hitAt;
  const drained = time - hitAt > PALE_HOLD ? ship.cfg.crew * PALE_DRAIN * dt : 0;
  return {
    ship,
    time,
    crew,
    pale: Math.max(crew, was.pale - sent - drained),
    hitAt,
    newestDrone: Math.max(newestDrone, was.newestDrone),
  };
}

/** An ability's name in the HUD, or which key it is on if it has none. */
export const abilityName = (ship: ShipConfig | null | undefined, slot: Slot): string =>
  ship?.[slot]?.name || (slot === 'primary' ? 'Primary' : 'Special');
/** ...and on its button by touch. */
export const buttonName = (ship: ShipConfig | null | undefined, slot: Slot): string =>
  ship?.[slot]?.name || (slot === 'primary' ? 'Fire' : 'Special');

/** What the HUD calls an ability that has its ship in one of two modes, and what its button by touch says. Undefined for other abilities, whose names stay as they were drawn. */
export function modeNames(s: Ship, slot: Slot): { label: string; button: string } | undefined {
  const mode = modeToTell(s, slot);
  return mode === undefined
    ? undefined
    : { label: `${abilityName(s.cfg, slot)}${mode && `: ${mode}`}`, button: mode || buttonName(s.cfg, slot) };
}

/** What a ship's box calls each status effect, the one that takes most from its pilot first. */
const STATUS_NAMES: Readonly<Record<StatusKind, string>> = {
  shutdown: 'Shut down',
  freeze: 'Frozen',
  scramble: 'Scrambled',
  invert: 'Reversed',
};
const STATUSES = Object.keys(STATUS_NAMES) as StatusKind[];

/** The status effects a ship is under, each with the seconds left of it. A scramble reverses the helm too, so a reversal is not told beside it. */
export function statusesUnder(s: Pick<Ship, 'status' | 'alive'>): { kind: StatusKind; words: string }[] {
  if (!s.alive) return [];
  return STATUSES.filter((kind) => s.status[kind] > 0 && !(kind === 'invert' && s.status.scramble > 0)).map((kind) => ({
    kind,
    words: `${STATUS_NAMES[kind]} ${Math.ceil(s.status[kind])}`,
  }));
}

/** Writes into the HUD what changes every frame. */
export class HudUpdates implements Hud {
  private readonly g: Game;
  /** The pale part of each player's crew bar. */
  private trails: CrewTrail[] = [];
  /** A thumb has been on the aiming stick (src/ui/touch-ui.tsx). Until then its hint moves out from under a ship, rather than hide. */
  stickUsed = false;
  /** Where that hint was moved to. */
  private hintSpot: Box | null = null;

  constructor(g: Game) {
    this.g = g;
  }

  update() {
    this.writeFrameRate();
    if (!this.g.world || this.g.state === 'menu') return;
    this.fadeBoxesOverShips(); // (these two first: they measure the page, which is slow after a change to it)
    this.updateTouch();
    this.updateLabels();
    this.g.world.ships.forEach((s, i) => this.writeShipBox(s, i));
    this.writeHoldClock();
    this.updatePointers();
    this.updateRocks();
    this.moveTimeline();
  }

  private writeFrameRate(): void {
    if (!settings().frameRate) return;
    const el = document.getElementById('fps');
    if (el) el.textContent = this.g.fps.text;
  }

  /** Write player i's box: its bars, its power-up, what it is under, and whether it is destroyed. */
  private writeShipBox(s: Ship, i: number): void {
    const p = document.querySelector(`#hud .p${i}`);
    if (!p) return;
    const part: Part = (sel) => p.querySelector<HTMLElement>(sel)!; // drawn by hud-ui.tsx
    this.trails[i] = followCrew(this.trails[i], s, this.g.world!);
    writeCrewBar(part, s, this.trails[i]);
    const { energy } = this.g.shown!.ships[i]; // (crew are lost once the host says so, but what we use is gone at once)
    writeEnergyBar(part, s, energy);
    writeBoost(part('.boost'), s);
    writeStatus(part('.status'), s);
    p.classList.toggle('dead', !s.alive);
  }

  /** A fight's clock, while there is one to tell. */
  private writeHoldClock(): void {
    const holdClock = document.getElementById('hold-clock');
    if (!holdClock) return;
    holdClock.textContent = this.g.clockText;
    holdClock.hidden = !holdClock.textContent;
  }

  /** Move a replay's timeline, and write the time beside it, to where the replay is. */
  private moveTimeline(): void {
    const timeline = this.g.rewatch.replay && document.querySelector<HTMLInputElement>('#replay-timeline');
    if (!timeline) return;
    const { position, length } = this.g.rewatch.replay!;
    timeline.value = String(Math.round(position * Number(timeline.max)));
    const at = clock(position * length);
    document.getElementById('replay-time')!.textContent = at;
    timeline.ariaValueText = `${at} of ${clock(length)}`;
  }

  /** Fade each player's box while a ship is behind it, so that the ship shows: the camera takes no account of the boxes. */
  private fadeBoxesOverShips() {
    const world = this.g.shown;
    if (!world) return;
    const panels = [...document.querySelectorAll('#hud [data-panel]')];
    if (!panels.length) return;
    const ships = this.g.renderer.shipSpots(world, this.seenThoughCloaked(world));
    const behind = panels.map((panel) => hasShipBehind(panel, ships));
    panels.forEach((panel, i) => panel.toggleAttribute('data-behind', behind[i]));
  }

  /** The ids of the ships that show here though cloaked. Others don't count, so as not to give them away; that of the one player at this screen, who sees it, does. */
  private seenThoughCloaked(world: World): Set<number> {
    const here = this.g.playersHere();
    return new Set([...this.g.renderer.revealCloaked, ...(here.length === 1 ? [world.ships[here[0]]?.id] : [])]);
  }

  /** Show which way a power-up, a transport, a wreck or a gate is that is out of view, and each ship (EdgePointers in hud-ui.tsx), clear of what is marked `data-keep-clear`. */
  updatePointers() {
    const world = this.g.shown,
      out = world ? this.g.renderer.outOfView(world) : [],
      pointers: Pointer[] = [];
    this.fillThingPointers(out, pointers);
    world?.ships.forEach((_, i) =>
      fillPointer(
        pointers,
        `ship-pointer-${i}`,
        out.find((p) => p.player === i),
        this.g.colors[i],
        this.pointerName(shipNumber(i)),
      ),
    );
    if (pointers.length) movePointers(pointers);
  }

  /** The pointers to all but ships. Those that show are added to `pointers`. */
  private fillThingPointers(out: OutOfView, pointers: Pointer[]): void {
    const sent = out.find((p) => p.what),
      transport = out.find((p) => p.transport),
      wayOut = out.find((p) => p.wayOut !== undefined),
      goal = out.find((p) => p.goal !== undefined),
      wreck = out.find((p) => p.wreck),
      ward = out.find((p) => p.ward);
    fillPointer(pointers, 'power-up-pointer', sent, sent?.what!.color, sent?.what!.name);
    fillPointer(pointers, 'transport-pointer', transport, transport?.transport, 'Transport');
    const gate = this.g.colors[wayOut?.wayOut ?? goal?.goal ?? 0];
    fillPointer(pointers, 'gate-pointer', wayOut ?? goal, gate, 'Gate');
    fillPointer(pointers, 'wreck-pointer', wreck, wreck?.wreck, 'Wreck');
    fillPointer(pointers, 'ward-pointer', ward, ward?.ward, 'Ship to protect');
  }

  /** The seconds that each rock takes to hit the ship that is being protected, and an arrow where its path comes into view (RockMarks in hud-ui.tsx). */
  updateRocks() {
    const all = document.querySelectorAll<HTMLElement>('#rock-marks > *');
    if (!all.length) return;
    const marks = this.g.shown ? this.g.renderer.rockMarks(this.g.shown, keptClear) : [];
    all.forEach((el, i) => writeRockMark(el, marks[i]));
  }

  /** What to call player i in the little room there is at the edge of the screen. */
  pointerName(i: ShipNumber): string {
    return practiceName(this.g, i) || (i === this.g.you ? 'You' : this.g.fightNames[i] || `P${this.g.playerAt(i) + 1}`);
  }

  /** Dim the HUD's label of each ability there isn't the energy for (AbilityLabel in hud-ui.tsx). */
  updateLabels() {
    const world = this.g.shown;
    if (!world) return;
    for (const label of document.querySelectorAll<HTMLElement>('#hud .ability')) {
      const s = world.ships[Number(label.dataset.player)];
      if (!s) continue;
      const slot = label.dataset.slot as Slot,
        names = modeNames(s, slot);
      label.toggleAttribute('data-no-energy', !isPowered(world, s, slot));
      // (Without a mode to tell too: the ship before may have had one, and React only looks at what it wrote itself.)
      if (names) setText(label.querySelector('.name'), names.label);
    }
  }

  /** Dim each on-screen ability button there isn't the energy for, name the mode on one that switches between two, and keep the resting stick clear of the ships (see touch-ui.tsx). */
  updateTouch() {
    const world = this.g.shown,
      s = world?.ships[this.g.playersHere()[0]];
    if (!world || !s) return;
    const rest = document.getElementById('touch-rest');
    if (rest) this.placeStickHint(rest, world, s);
    for (const slot of ['primary', 'secondary'] as const) {
      const button = document.getElementById(`touch-${slot}`),
        names = modeNames(s, slot);
      button?.setAttribute('aria-disabled', String(!isPowered(world, s, slot)));
      if (names) setText(button, names.button);
    }
  }

  /**
   * Keep the resting stick and its words clear of the ships: hidden while one of them is under it, but moved to a free
   * spot by someone who has never touched it, who needs it just as their own ship starts there.
   */
  private placeStickHint(rest: HTMLElement, world: World, own: Ship): void {
    const moved = this.stickUsed ? null : this.hintSpot;
    const home = homeOf(rest);
    // (A cloaked ship of another doesn't count, so as not to give it away: at this screen only your own is always seen.)
    const ships = this.g.renderer.shipSpots(world, new Set([own.id]));
    // (The hint itself keeps off the ships' boxes, the ping and the frame rate, which say that others keep clear of them.)
    const spot = this.stickUsed
      ? unlessCovered(home, ships)
      : clearSpot(home, ships, keptClear(), { width: innerWidth, height: innerHeight }, moved);
    this.hintSpot = spot;
    rest.toggleAttribute('data-over-ship', !spot);
    rest.style.translate = spot ? `${spot.left - home.left}px ${spot.top - home.top}px` : '';
  }
}

/** The crew bar, with the pale part that shows what hits took, red once the crew is low. */
function writeCrewBar(part: Part, s: Ship, trail: CrewTrail): void {
  const crewLeft = s.crew / s.cfg.crew;
  part('.crew .fill').style.width = `${100 * crewLeft}%`;
  part('.crew .lost').style.width = `${(100 * trail.pale) / s.cfg.crew}%`;
  part('.crew').toggleAttribute('data-low', s.alive && isLowCrew(crewLeft));
  part('.crew .label').textContent = `Crew ${s.crew}`;
}

function writeEnergyBar(part: Part, s: Ship, energy: number): void {
  part('.energy .fill').style.width = `${(100 * energy) / s.cfg.energy.max}%`;
  part('.energy .label').textContent = `Energy ${Math.floor(energy)}`;
}

/** The power-up a ship has, and its seconds. */
function writeBoost(boost: HTMLElement, s: Ship): void {
  boost.hidden = !s.alive || !s.boost;
  if (!s.boost) return;
  boost.textContent = `${s.boost.what.name} ${Math.ceil(s.boost.t)}`;
  boost.style.color = s.boost.what.color;
}

function writeStatus(status: HTMLElement, s: Ship): void {
  const under = statusesUnder(s);
  status.hidden = !under.length;
  if (!under.length) return;
  setText(status, under.map((u) => u.words).join(' · '));
  status.style.color = STATUS_COLORS[under[0].kind];
}

/** Is one of these ships behind a player's box, or behind its status words, which in a duel hang outside it? */
function hasShipBehind(panel: Element, ships: readonly Spot[]): boolean {
  const boxes = [panel, panel.querySelector('.status:not([hidden])')].flatMap((el) =>
    el ? [el.getBoundingClientRect()] : [],
  );
  return ships.some((ship) => boxes.some((box) => circleMeetsBox(ship, box)));
}

/** Show the pointer with this id as pointing to `at`, and add it to `pointers`; or hide it if there is no way to point. */
function fillPointer(pointers: Pointer[], id: string, at: OutOfView[number] | undefined, color = '', name = ''): void {
  const el = document.getElementById(id),
    way = at?.way;
  if (!el) return;
  el.hidden = !way;
  if (!way) return;
  el.style.color = color;
  const label = el.querySelector('.name')!;
  if (label.textContent !== name) label.textContent = name;
  el.querySelector<HTMLElement>('.arrow')!.style.transform = `rotate(${angleOf(way.x, way.y)}rad)`;
  pointers.push({ el, way });
}

/** Put the pointers at the edge of the screen. Everything is measured first and moved after, so that the page is laid out once. */
function movePointers(pointers: readonly Pointer[]): void {
  const taken = keptClear();
  const spots = placePointers(
    pointers.map(({ el, way }) => ({ way, width: el.offsetWidth, height: el.offsetHeight })),
    { width: window.innerWidth, height: window.innerHeight },
    taken,
  );
  pointers.forEach(({ el }, i) => {
    el.style.transform = `translate(${spots[i].x}px, ${spots[i].y}px) translate(-50%, -50%)`;
  });
}

/** Show a rock's mark, its seconds in the colour for how soon that is; or hide it if there is none. */
function writeRockMark(el: HTMLElement, mark: ReturnType<Game['renderer']['rockMarks']>[number] | undefined): void {
  el.hidden = !mark;
  if (!mark) return;
  const { x, y, way, seconds } = mark,
    [arrow, text] = el.querySelectorAll<HTMLElement>('span');
  el.style.color = `hsl(${markHue(seconds)} 100% 60%)`;
  el.style.transform = `translate(${x}px, ${y}px)`;
  arrow.hidden = way === null;
  if (way !== null) arrow.style.transform = `translate(-50%, -50%) rotate(${way}rad)`;
  text.style.transform = secondsPlace(way);
  setText(text, String(Math.max(1, Math.ceil(seconds))));
}

/** Where a mark's seconds stand: on the spot, or with an arrow on the path behind it, where there is room. */
function secondsPlace(way: number | null): string {
  const onArrow = way === null ? '' : ` translate(${Math.cos(way) * BY_ARROW}px, ${Math.sin(way) * BY_ARROW}px)`;
  return `translate(-50%, -50%)${onArrow}`;
}

/** Where an element belongs on the screen. (`offset...` leave a move out.) */
function homeOf(el: HTMLElement): Box {
  const area = el.offsetParent!.getBoundingClientRect();
  return {
    left: area.left + el.offsetLeft,
    top: area.top + el.offsetTop,
    width: el.offsetWidth,
    height: el.offsetHeight,
  };
}

/** The box where it is, or null while a ship is under it. */
const unlessCovered = (box: Box, ships: readonly Spot[]): Box | null =>
  ships.some((ship) => circleMeetsBox(ship, box)) ? null : box;
