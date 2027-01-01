// What changes on the HUD every frame, which React would be too slow for: the bars, the fading of a box with a ship behind it, the power-up and its seconds, what dims for want of energy,
// the pointers to what is out of view, the marks of rocks, a battle's clock, a replay's timeline, the resting stick by touch and the frame rate.
// Game (src/app/main.ts) calls `update` each frame. What it writes in is drawn by src/ui/hud-ui.tsx, and by src/ui/touch-ui.tsx, src/ui/ui.tsx (the timeline),
// src/campaign/ui/campaign-ui.tsx (the clock) and src/ui/settings-ui.tsx (the frame rate).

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
import type { Ship } from '../sim/world/entities.ts';
import type { ShipConfig, Slot, StatusKind } from '../config/types.ts';
import type { Game } from '../app/main.ts';
import type { Box } from '../browser/element.ts';
import type { Hud } from '../app/screens.ts';

/** On the practice range, what the two sides are called. */
export const practiceName = (g: Game, i: number): string => (g.practice.on ? ['You', 'Target'][i] : '');

/** The seconds stand this far on from their arrow, in CSS pixels. */
const BY_ARROW = 26;
/** All on the screen that pointers keep clear of. */
const keptClear = (): DOMRect[] =>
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
const STATUS_NAMES: [StatusKind, string][] = [
  ['shutdown', 'Shut down'],
  ['freeze', 'Frozen'],
  ['scramble', 'Scrambled'],
  ['invert', 'Reversed'],
];

/** The status effects a ship is under, each with the seconds left of it. A scramble reverses the helm too, so a reversal is not told beside it. */
export function statusesUnder(s: Pick<Ship, 'status' | 'alive'>): { kind: StatusKind; words: string }[] {
  if (!s.alive) return [];
  return STATUS_NAMES.filter(([kind]) => s.status[kind] > 0 && !(kind === 'invert' && s.status.scramble > 0)).map(
    ([kind, name]) => ({ kind, words: `${name} ${Math.ceil(s.status[kind])}` }),
  );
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
    if (settings().frameRate) {
      const el = document.getElementById('fps');
      if (el) el.textContent = this.g.fps.text;
    }
    if (!this.g.world || this.g.state === 'menu') return;
    this.updatePanels(); // (these two first: they measure the page, which is slow after a change to it)
    this.updateTouch();
    this.updateLabels();
    this.g.world.ships.forEach((s, i) => {
      const p = document.querySelector(`#hud .p${i}`);
      if (!p) return;
      const part = (sel: string) => p.querySelector<HTMLElement>(sel)!; // drawn by hud-ui.tsx
      const crewLeft = s.crew / s.cfg.crew,
        width = `${100 * crewLeft}%`;
      part('.crew .fill').style.width = width;
      const trail = (this.trails[i] = followCrew(this.trails[i], s, this.g.world!));
      part('.crew .lost').style.width = `${(100 * trail.pale) / s.cfg.crew}%`;
      part('.crew').toggleAttribute('data-low', s.alive && isLowCrew(crewLeft));
      part('.crew .label').textContent = `Crew ${s.crew}`;
      const { energy } = this.g.shown!.ships[i]; // (crew are lost once the host says so, but what we use is gone at once)
      part('.energy .fill').style.width = `${(100 * energy) / s.cfg.energy.max}%`;
      part('.energy .label').textContent = `Energy ${Math.floor(energy)}`;
      const boost = part('.boost');
      boost.hidden = !s.alive || !s.boost;
      if (s.boost) {
        boost.textContent = `${s.boost.what.name} ${Math.ceil(s.boost.t)}`;
        boost.style.color = s.boost.what.color;
      }
      const status = part('.status'),
        under = statusesUnder(s);
      status.hidden = !under.length;
      if (under.length) {
        setText(status, under.map((u) => u.words).join(' · '));
        status.style.color = STATUS_COLORS[under[0].kind];
      }
      p.classList.toggle('dead', !s.alive);
    });
    const holdClock = document.getElementById('hold-clock');
    if (holdClock) {
      holdClock.textContent = this.g.clockText;
      holdClock.hidden = !holdClock.textContent;
    }
    this.updatePointers();
    this.updateRocks();
    const timeline = this.g.rewatch.replay && document.querySelector<HTMLInputElement>('#replay-timeline');
    if (timeline) {
      const { position, length } = this.g.rewatch.replay!;
      timeline.value = String(Math.round(position * Number(timeline.max)));
      const at = clock(position * length);
      document.getElementById('replay-time')!.textContent = at;
      timeline.ariaValueText = `${at} of ${clock(length)}`;
    }
  }

  /** Fade each player's box while a ship is behind it, so that the ship shows: the camera takes no account of the boxes. */
  private updatePanels() {
    const world = this.g.shown;
    if (!world) return;
    const panels = [...document.querySelectorAll('#hud [data-panel]')];
    if (!panels.length) return;
    // (A cloaked ship doesn't count, so as not to give it away, unless it is that of the one player at this screen, who sees it.)
    const here = this.g.playersHere(),
      seen = new Set([...this.g.renderer.revealCloaked, ...(here.length === 1 ? [world.ships[here[0]]?.id] : [])]);
    const ships = this.g.renderer.shipSpots(world, seen);
    const behind = panels.map((panel) => {
      // (With the status words, which in a duel hang outside the box.)
      const boxes = [panel, panel.querySelector('.status:not([hidden])')].flatMap((el) =>
        el ? [el.getBoundingClientRect()] : [],
      );
      return ships.some((ship) => boxes.some((box) => circleMeetsBox(ship, box)));
    });
    panels.forEach((panel, i) => panel.toggleAttribute('data-behind', behind[i]));
  }

  /** Show which way a power-up, a transport, a wreck or a gate is that is out of view, and each ship (EdgePointers in hud-ui.tsx), clear of what is marked `data-keep-clear`. */
  updatePointers() {
    const world = this.g.shown,
      out = world ? this.g.renderer.outOfView(world) : [],
      pointers: { el: HTMLElement; way: Point }[] = [];
    const fill = (id: string, at: (typeof out)[number] | undefined, color = '', name = '') => {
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
    };
    const sent = out.find((p) => p.what),
      transport = out.find((p) => p.transport),
      wayOut = out.find((p) => p.wayOut !== undefined),
      goal = out.find((p) => p.goal !== undefined),
      wreck = out.find((p) => p.wreck),
      ward = out.find((p) => p.ward);
    fill('power-up-pointer', sent, sent?.what!.color, sent?.what!.name);
    fill('transport-pointer', transport, transport?.transport, 'Transport');
    fill('gate-pointer', wayOut ?? goal, this.g.colors[wayOut?.wayOut ?? goal?.goal ?? 0], 'Gate');
    fill('wreck-pointer', wreck, wreck?.wreck, 'Wreck');
    fill('ward-pointer', ward, ward?.ward, 'Ship to protect');
    world?.ships.forEach((_, i) =>
      fill(
        `ship-pointer-${i}`,
        out.find((p) => p.player === i),
        this.g.colors[i],
        this.pointerName(i),
      ),
    );
    if (!pointers.length) return;
    // Measure everything first and move the pointers after, so that the page is laid out once.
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

  /** The seconds that each rock takes to hit the ship that is being protected, and an arrow where its path comes into view (RockMarks in hud-ui.tsx). */
  updateRocks() {
    const all = document.querySelectorAll<HTMLElement>('#rock-marks > *');
    if (!all.length) return;
    const marks = this.g.shown ? this.g.renderer.rockMarks(this.g.shown, keptClear) : [];
    all.forEach((el, i) => {
      const mark = marks[i];
      el.hidden = !mark;
      if (!mark) return;
      const { x, y, way, seconds } = mark,
        [arrow, text] = el.querySelectorAll<HTMLElement>('span');
      el.style.color = `hsl(${markHue(seconds)} 100% 60%)`;
      el.style.transform = `translate(${x}px, ${y}px)`;
      arrow.hidden = way === null;
      if (way !== null) arrow.style.transform = `translate(-50%, -50%) rotate(${way}rad)`;
      // (With an arrow, they stand on the path behind it, where there is room.)
      text.style.transform = `translate(-50%, -50%)${way === null ? '' : ` translate(${Math.cos(way) * BY_ARROW}px, ${Math.sin(way) * BY_ARROW}px)`}`;
      setText(text, String(Math.max(1, Math.ceil(seconds))));
    });
  }

  /** What to call player i in the little room there is at the edge of the screen. */
  pointerName(i: number): string {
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

  /**
   * Keep the resting stick and its words clear of the ships: hidden while one of them is under it, but moved to a free
   * spot by someone who has never touched it, who needs it just as their own ship starts there.
   */
  private placeStickHint(rest: HTMLElement, world: World, own: Ship): void {
    const moved = this.stickUsed ? null : this.hintSpot;
    // (Where it belongs: `offset...` leave a move out.)
    const area = rest.offsetParent!.getBoundingClientRect();
    const home: Box = {
      left: area.left + rest.offsetLeft,
      top: area.top + rest.offsetTop,
      width: rest.offsetWidth,
      height: rest.offsetHeight,
    };
    // (A cloaked ship of another doesn't count, so as not to give it away: at this screen only your own is always seen.)
    const ships = this.g.renderer.shipSpots(world, new Set([own.id]));
    // (The hint itself keeps off the ships' boxes, the ping and the frame rate, which say that others keep clear of them.)
    const spot = this.stickUsed
      ? ships.some((ship) => circleMeetsBox(ship, home))
        ? null
        : home
      : clearSpot(home, ships, keptClear(), { width: innerWidth, height: innerHeight }, moved);
    this.hintSpot = spot;
    rest.toggleAttribute('data-over-ship', !spot);
    rest.style.translate = spot ? `${spot.left - home.left}px ${spot.top - home.top}px` : '';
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
}
