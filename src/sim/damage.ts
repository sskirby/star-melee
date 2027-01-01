// Hurting things: crew loss, shields and evasion, asteroids breaking up (where new ones come from is in asteroids.ts).

import { FULL_TURN, QUARTER_TURN, normAngle, radians, times, toRadians, turned, within } from '../maths/angles.ts';
import { spreadChains } from './projectiles.ts';
import { decloak } from './ships.ts';
import { killDrone } from './drones.ts';
import { damagePlatform } from './platforms.ts';
import { convoyWonBy, damageTransport } from './convoy.ts';
import { damagePart, isPartGuarded } from './flagship.ts';
import { damageMine } from './mines.ts';
import { cos, sin } from '../maths/trig.ts';
import { endBursts } from './abilities.ts';
import { shipLost } from './new-body.ts';
import type { World } from './sim.ts';
import type { Asteroid, HitBy, HurtBy, Projectile, Ship, Target, Turns } from './entities.ts';

/** A shot, as the sound tells hits apart. */
export const shotBy = (p: Projectile): HitBy => ({ look: p.look, kinetic: p.mass > 0 });
export const BEAM: HitBy = { look: 'beam', kinetic: false };
export const BLAST: HitBy = { look: 'blast', kinetic: true };
export const FIRE: HitBy = { look: 'flame', kinetic: false };
export const FLAK: HitBy = { look: 'flak', kinetic: true };

/** Holo-field: a ship with an evading buff shrugs off world hit by chance. */
export function evades(world: World, t: Ship, x: number, y: number): boolean {
  const buff = t.buff?.ab;
  if (!buff?.evadeChance || world.rng() >= buff.evadeChance) return false;
  world.emit({ type: 'phase', id: t.id, x, y, color: buff.color });
  return true;
}

/** Damage a ship, drone, platform, transport, mine or part of a flagship. */
export function damage(
  world: World,
  t: Target,
  amount: number,
  x?: number,
  y?: number,
  source?: Ship,
  by?: HitBy,
  past = false,
): void {
  if (t.kind === 'drone') {
    if (!t.alive) return;
    t.crew -= amount;
    world.emit({ type: 'impact', x: x ?? t.x, y: y ?? t.y, color: '#ffffff', by });
    if (t.crew <= 0) killDrone(world, t, true);
  } else if (t.kind === 'part') {
    if (!t.alive) return;
    if (isPartGuarded(t)) {
      world.emit({ type: 'deflect', id: t.owner.id, x: x ?? t.x, y: y ?? t.y, by });
      return;
    }
    world.emit({ type: 'impact', x: x ?? t.x, y: y ?? t.y, color: '#ffffff', by });
    damagePart(world, t, amount, source);
  } else if (t.kind === 'mine') {
    damageMine(world, t, amount);
  } else if (t.kind === 'platform' || t.kind === 'transport') {
    if (t.alive) world.emit({ type: 'impact', x: x ?? t.x, y: y ?? t.y, color: '#ffffff', by });
    if (t.kind === 'platform') damagePlatform(world, t, amount);
    else damageTransport(world, t, amount);
  } else {
    damageShip(world, t, amount, x, y, null, by, past, source);
  }
}

/**
 * `crash`: set when the damage is from flying into something, so a fatal crash can get a joke.
 * `by`: the weapon, so the hit sounds like it.
 * `past`: it gets round any shield on one side of the hull, as a blast does, or is done by boarders who are inside.
 * `from`: whose doing it is, for the record (World.record); null: nobody's.
 */
export function damageShip(
  world: World,
  s: Ship,
  amount: number,
  x = s.x,
  y = s.y,
  crash: Ship['crashedInto'] = null,
  by?: HitBy,
  past = false,
  from: HurtBy = null,
): void {
  if (!s.alive || amount <= 0) return;
  if (hasWon(world, s)) return; // (it has done what it came for: nothing takes that away in the fight's last moments)
  if (isGuarded(s)) {
    world.emit({ type: 'deflect', id: s.id, x, y, by });
    return;
  }
  if (!past && sideShieldStops(world, s, x, y)) {
    amount -= soakOnSide(s, amount);
    world.emit({ type: 'deflect', id: s.id, x, y, by });
    if (Math.round(amount) <= 0) return;
  }
  const before = s.crew;
  s.crew = Math.max(0, s.crew - Math.round(amount));
  world.record?.hurt(s, before - s.crew, from);
  world.emit({ type: 'hit', id: s.id, x, y, amount, by });
  if (s.cloak > 0) decloak(world, s);
  if (s.crew > 0) return;
  loseLastCrew(world, s, crash);
}

/** Is the fight held open with this ship's side as the one that has done its task? */
const hasWon = (world: World, s: Ship): boolean =>
  world.held && s.side === (world.towedBy ?? convoyWonBy(world) ?? world.tasked);

/** The shield on a side takes as much of a hit as it has left. Says how much that was. */
function soakOnSide(s: Ship, amount: number): number {
  const soaked = Math.min(s.sideShield!, Math.round(amount));
  s.sideShield! -= soaked;
  return soaked;
}

/** A ship with no crew left is destroyed: at once or, while things happen together, once all have had their go. */
function loseLastCrew(world: World, s: Ship, crash: Ship['crashedInto']): void {
  world.turns?.wrecks.add(s);
  if (world.spares) {
    world.spared = true;
    return;
  }
  if (world.turns) world.turns.dying.add(s);
  else destroyShip(world, s, crash);
}

/** Whether a ship's shield or invulnerability stops whatever hits it. */
export const isGuarded = (s: Ship): boolean => s.shield > 0 || s.invuln > 0 || s.arriving > 0;

/** Is one of the shields on this ship's sides between it and what hits it at (x, y)? What has no place of its own on the hull, such as a blast or a crash, gets round it. */
export function sideShieldStops(world: World, s: Ship, x: number, y: number): boolean {
  const has = s.mode && s.sideShield ? s.modeAb?.sideShield : undefined;
  if (!has || (x === s.x && y === s.y)) return false;
  const off = normAngle(world.arena.bearing(s, { x, y }) - s.angle),
    half = toRadians(times(has.arc, 0.5));
  return within(turned(off, times(QUARTER_TURN, -1)), half) || within(turned(off, QUARTER_TURN), half);
}

/** Does a shield, all round or on that side, soak up the whole of a hit of this much damage there? Then the hit does nothing else to the ship either. */
export function isSoaked(world: World, s: Ship, amount: number, x: number, y: number): boolean {
  const whole = Math.round(amount);
  return isGuarded(s) || (whole > 0 && whole <= (s.sideShield ?? 0) && sideShieldStops(world, s, x, y));
}

/** Every ship has done this part of its turn: do what waited for that (afterTurns), and then what waited for that in turn. */
export function settle(world: World, turns: Turns): void {
  do {
    const now = turns.after;
    turns.after = [];
    for (const act of now) act();
    spreadChains(world, turns); // last, so that all else in this round that breaks a rock or shoots a missile down has
    for (const s of turns.dying) destroyShip(world, s, null);
    turns.dying.clear();
  } while (turns.after.length);
}

/**
 * Do this for everything of a kind (all lingering fields burn, all shots move, all drones move, all shots hit), so that nothing hangs on which comes first: a ship
 * they destroy still counts as there until all have had their go, as in the ships' own turns.
 */
export function together(world: World, act: () => void): void {
  const turns: Turns = {
    after: [],
    strikes: null,
    dying: new Set(),
    firstNew: world.nextId,
    wrecks: new Set(),
    chains: [],
  };
  world.turns = turns;
  act();
  settle(world, turns);
  world.turns = null;
}

/** Whatever a ship is in the middle of is over, as it is lost or leaves. */
export function endAll(s: Ship): void {
  s.channel = null;
  s.tractorTarget = null;
  s.charging = null;
  s.sweep = null;
  endBursts(s);
  s.spool = null;
}

function destroyShip(world: World, s: Ship, crash: Ship['crashedInto']): void {
  s.alive = false;
  s.lostFor = 0;
  s.crashedInto = crash;
  endAll(s);
  world.emit({
    type: 'explosion',
    x: s.x,
    y: s.y,
    size: s.r * 4,
    color: s.cfg.model?.engine ?? '#ffaa55',
    id: s.id,
    what: 'ship',
  });
  shipLost(world);
}

export function damageAsteroid(world: World, a: Asteroid, amount: number): void {
  if (!a.alive) return;
  a.hp -= amount;
  if (a.hp <= 0) destroyAsteroid(world, a, true);
}

export function destroyAsteroid(world: World, a: Asteroid, canSplit: boolean): void {
  a.alive = false;
  world.turns?.wrecks.add(a);
  const pieces: number[] = [];
  world.emit({
    type: 'explosion',
    x: a.x,
    y: a.y,
    size: a.r * 1.5,
    color: '#c8b8a0',
    id: a.id,
    debris: true,
    what: 'asteroid',
    pieces,
    vx: a.vx,
    vy: a.vy,
  });
  const cfg = world.game.asteroids;
  if (canSplit && a.r >= cfg.splitMinRadius && cfg.fragments > 0) breakUp(world, a, pieces);
}

/** A rock flies apart into smaller ones, all round, and their ids go into `pieces`. */
function breakUp(world: World, a: Asteroid, pieces: number[]): void {
  const n = world.game.asteroids.fragments;
  const r = a.r * Math.sqrt(1 / n) * 0.9;
  const base = world.rng() * FULL_TURN;
  for (let i = 0; i < n; i++) {
    const th = radians(base + (i * FULL_TURN) / n);
    const kick = 40 + world.rng() * 40;
    const piece = world.spawnAsteroid({
      r,
      ...world.arena.pointFrom(a, th, r),
      vx: a.vx + cos(th) * kick,
      vy: a.vy + sin(th) * kick,
    });
    if (a.sent) piece.sent = true;
    if (a.bending) piece.bending = true;
    pieces.push(piece.id);
  }
}
