// A fight: what is there as it starts, what goes on in each step, and who wins. Pure TypeScript with no DOM or three.js, so the same
// code drives the browser game and the headless balance simulator in tools/.

import type { BeamAbility, GameConfig, Input, Slot } from '../config/types.ts';
import type { Radians } from '../maths/angles.ts';
import type { Moving, Point } from './space/motion.ts';
import { living } from './world/bodies.ts';
import type { Asteroid, HitBy, HurtBy, Projectile, Ship, Target } from './world/entities.ts';
import { followSight, framed, newSight } from './world/framing.ts';
import type { Seated } from './world/seats.ts';
import { convoyWonBy } from './world/task.ts';
import { together } from './world/turns.ts';
import { World } from './world/world.ts';
import type { WorldOptions } from './world/world.ts';
import { bendAsteroids } from './asteroid/bend.ts';
import { damageAsteroid } from './asteroid/breaking.ts';
import { moveAsteroids, replaceLostAsteroids, spawnAsteroid } from './asteroid/supply.ts';
import { endParts, moveParts } from './ship/flagship-hull.ts';
import { damageShip } from './ship/hull.ts';
import { regrip } from './ship/limpets.ts';
import { makeShip } from './ship/new-ship.ts';
import { lureOf, quarryOf } from './ship/targets.ts';
import { reelTether } from './ship/tether.ts';
import { advanceProjectile } from './projectile/projectile.ts';
import { leechesDrain } from './drone/boarding.ts';
import { advanceDrone } from './drone/drone.ts';
import { fadeSpentWalls } from './field/wall.ts';
import { collapseSpentWells } from './field/well.ts';
import { advanceZones } from './field/zone.ts';
import { fireBeam } from './beam/beam.ts';
import type { BeamSpec } from './beam/beam.ts';
import { autoTargets } from './beam/targets.ts';
import { advanceHazards, makeHazard } from './hazards/flare-and-jets.ts';
import { advanceMines, placeMines, placePlanetMines } from './hazards/mine.ts';
import { advanceBodyChange } from './hazards/new-body.ts';
import { advancePlatforms, placeDefenses, placePlatforms } from './hazards/platform.ts';
import { advancePowerUps, powerUpWait } from './hazards/power-up.ts';
import { advanceClaw, moveClaws } from './claw/claw.ts';
import { advanceGates } from './gates/gates.ts';
import { advanceConvoys, convoyThrough, placeConvoy } from './missions/convoy.ts';
import { endHoldOut, gotOut, isDecided } from './missions/hold-out.ts';
import { placeTug, towWrecks } from './missions/tug.ts';
import { advanceWards, placeWard, wardLost } from './missions/ward.ts';
import { useAbility } from './abilities/use.ts';
import { advanceFlagships } from './turn/flagship.ts';
import { takeTurns } from './turn/turn.ts';
import { collide } from './encounters/collisions.ts';
import { damage } from './encounters/damage.ts';

/** A World that somebody fights in. It has no state of its own: a field goes in World, where online play and saved worlds know of it (src/sim/world/things.ts). */
export class Fight extends World {
  /** `game` is config/game.json (with defaults applied); `seated` is each player's seat, or only the ship in it. */
  constructor(game: GameConfig, seated: readonly Seated[], opts: WorldOptions = {}) {
    super(game, seated, opts);
    const hazard = makeHazard(this);
    if (hazard) this.add(this.hazards, hazard);

    this.addFirstShips();
    this.holdBackLateShips();
    if (opts.ward) placeWard(this, opts.ward); // (before the camera and the asteroids, which look where it is)
    this.sight = newSight(this.arena, this.ships, this.camera);
    for (let i = 0; i < this.theme.asteroidCount; i++) spawnAsteroid(this, undefined, 'start');
    this.powerUpTimer = powerUpWait(this, true);
    if (opts.platforms) placePlatforms(this, opts.platforms);
    if (opts.defenses ?? !this.endless) {
      placeDefenses(this);
      placePlanetMines(this);
    }
    if (opts.mines) placeMines(this, opts.mines);
    if (opts.convoy) placeConvoy(this, opts.convoy);
    if (opts.tug) placeTug(this, opts.tug);
    advanceFlagships(this);
  }

  private addFirstShips(): void {
    // Every ship clears the belt by the biggest hull's size, so all start on the same side of it.
    const biggestHull = Math.max(0, ...this.seats.map(({ ship }) => ship.radius));
    this.seats.forEach(({ ship: cfg, crew }, i) => {
      const s = makeShip(this, cfg, i, biggestHull, this.sides[i]);
      if (this.teamed) s.nth = this.placesInTeam[i];
      if (crew != null) s.crew = Math.max(1, Math.min(s.crewMax, crew));
      this.add(this.ships, s);
    });
  }

  /** Ships that come later aren't there yet. (An empty seat has had none of the fleet's ships yet, whatever `nth` says: see `lastFlown`.) */
  private holdBackLateShips(): void {
    const { waitSeconds, openSeconds } = this.game.match.gate;
    this.ships.forEach((s, i) => {
      if (!this.late[i]) return;
      const { arrives: at = 0, joins } = this.seats[i];
      Object.assign(s, {
        alive: false,
        nth: 0,
        ...(joins || at > 0
          ? { onCall: 'called', lostFor: waitSeconds - (joins ? openSeconds : at) }
          : { onCall: 'free' }),
      });
    });
  }

  // ---------------------------------------------------------------- main step

  /** Advance one fixed timestep. `inputs[i]` controls ships[i]. */
  step(inputs: (Partial<Input> | undefined)[] = []): void {
    this.beforeStep?.();
    this.time += this.dt;

    collapseSpentWells(this);
    if (this.zones.length) together(this, () => advanceZones(this));
    advanceHazards(this);
    fadeSpentWalls(this);

    takeTurns(this, inputs);
    if (this.ships.some((s) => s.cfg.flagship)) together(this, () => advanceFlagships(this));
    // (What there is none of has no round of its own: that would only be work.)
    if (this.projectiles.length)
      together(this, () => {
        for (const p of this.projectiles) {
          if (!p.alive) continue;
          if (p.tether) advanceClaw(this, p);
          else advanceProjectile(this, p);
        }
      });
    if (this.drones.length)
      together(this, () => {
        for (const d of this.drones) if (d.alive) advanceDrone(this, d);
        leechesDrain(this);
      });
    if (this.platforms.length) together(this, () => advancePlatforms(this));
    if (this.mines.length) together(this, () => advanceMines(this));
    advanceConvoys(this);
    followSight(this.sight, this.arena, framed(this), this.camera, this.dt);
    moveAsteroids(this);
    advancePowerUps(this);
    for (const s of this.ships) if (s.tether) reelTether(this, s);
    towWrecks(this);
    advanceWards(this);
    moveClaws(this);

    collide(this);
    moveParts(this);
    regrip(this);
    endParts(this);

    this.removeDead();
    replaceLostAsteroids(this);
    advanceBodyChange(this);
    bendAsteroids(this);
    advanceGates(this);
    this.checkEnd();
  }

  /** Take what was destroyed or has run out off the world's lists. (Wells, zones and the rest go as they are updated.) */
  private removeDead(): void {
    this.projectiles = living(this.projectiles);
    this.drones = living(this.drones);
    this.platforms = living(this.platforms);
    this.mines = living(this.mines);
    this.transports = living(this.transports);
    this.parts = living(this.parts);
    this.asteroids = living(this.asteroids);
    this.walls = living(this.walls);
  }

  /** The fight is over a moment after it is decided. */
  checkEnd(): void {
    if (this.over) return;
    endHoldOut(this);
    convoyThrough(this);
    if (isDecided(this) && this.endTimer === null) this.endTimer = this.game.match.endDelay;
    if (this.endTimer === null) return;
    this.endTimer -= this.dt;
    if (this.endTimer > 0) return;
    this.over = true;
    this.winner = this.wonBy();
    this.emit({ type: 'over', winner: this.winner });
  }

  /** The side that has won the fight, now that it is over, or -1 if none has. */
  private wonBy(): number {
    if (this.held) return this.doneBy();
    if (wardLost(this)) return -1;
    if (gotOut(this)) return this.holdOut!.side;
    return this.sidesLeft()[0] ?? this.gotAway();
  }

  /** The side that has won by what it had to do. A convoy that has got away whole has won, and so have the others if the wreck fell. */
  private doneBy(): number {
    if (this.towedBy !== null)
      return this.towedBy < 0 ? this.sides.find((side) => side !== this.tug!.side)! : this.towedBy;
    const [c] = this.convoys;
    return convoyWonBy(this) ?? (c && !c.caught ? c.side : this.tasked!);
  }

  /** With nobody left in the fight, those who flew out of it have outlived the others: they win, but for what they had to do. */
  private gotAway(): number {
    return this.leaving !== null &&
      !this.convoys.length &&
      !this.holdOut?.toTheEnd &&
      !this.tug?.falls &&
      this.ships.some((s) => s.flewOff)
      ? this.leaving
      : -1;
  }

  // ---------------------------------------------------------------- systems
  // What happens in a step lives in the directories beside this file, as functions of the world. `damage` is here for them, which only know a World
  // (so that what hurts a thing need not know every kind of thing there is), and the others for the tests.

  useAbility(s: Ship, slot: Slot, pressed = true): boolean {
    return useAbility(this, s, slot, pressed);
  }
  fireBeam(s: Ship, ab: BeamSpec, angle: Radians, opts?: Parameters<typeof fireBeam>[4]): number {
    return fireBeam(this, s, ab, angle, opts);
  }
  autoTargets(s: Ship, ab: BeamAbility): (Projectile | Target | Asteroid)[] {
    return autoTargets(this, s, ab);
  }
  lureOf(owner: Ship, from: Point = owner): Target | null {
    return lureOf(this, owner, from);
  }
  quarryOf(owner: Ship, from: Point, shipsOnly = false): Target | null {
    return quarryOf(this, owner, from, shipsOnly);
  }
  damage(t: Target, amount: number, x?: number, y?: number, source?: Ship, by?: HitBy, past = false): void {
    damage(this, t, amount, x, y, source, by, past);
  }
  damageShip(s: Ship, amount: number, x = s.x, y = s.y, crash: Ship['crashedInto'] = null, from: HurtBy = null): void {
    damageShip(this, s, amount, x, y, crash, undefined, false, from);
  }
  damageAsteroid(a: Asteroid, amount: number): void {
    damageAsteroid(this, a, amount);
  }
  spawnAsteroid(at?: Moving & { r: number }, when: 'start' | 'later' = 'later'): Asteroid {
    return spawnAsteroid(this, at, when);
  }
  collide(): void {
    collide(this);
  }
}

/** The fields that a Fight has and a World hasn't: none, or this fails the type check. */
type StateOfItsOwn = {
  [K in Exclude<keyof Fight, keyof World>]: Fight[K] extends (...args: never[]) => unknown ? never : K;
}[Exclude<keyof Fight, keyof World>];
type None<T extends never> = T;
export type NoStateOfItsOwn = None<StateOfItsOwn>;
