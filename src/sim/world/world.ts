// The world of a fight: everything in it, and what every body shares (gravity, movement, whose enemy it is). What goes on in
// it, step by step, is the Fight of src/sim/fight.ts. The files that say how one kind of thing behaves only need this one.
//
// Coordinates: x to the right, y up, angles in radians (0 = +x, CCW positive).
// The arena is a torus: leaving one edge brings you in at the opposite edge.

import type { CameraConfig, GameConfig, ShipConfig, Slot } from '../../config/types.ts';
import type { WayOutConfig } from '../../config/mission-types.ts';
import { clamp01 } from '../../maths/curves.ts';
import { makeRng } from '../../maths/util.ts';
import type { Rng } from '../../maths/util.ts';
import { Arena } from '../space/arena.ts';
import { kick, limitSpeed, pullPerDistance } from '../space/motion.ts';
import type { Moving, Point } from '../space/motion.ts';
import { isBehindEscorts, isExposed, isSolidAsteroid, paceOf, structures } from './bodies.ts';
import type {
  Asteroid,
  CentralBody,
  Convoy,
  Drone,
  Gate,
  Hazard,
  Hit,
  HitRecord,
  Wreck,
  Mine,
  Part,
  Platform,
  PowerUp,
  Projectile,
  Ship,
  SimEvent,
  SolidBody,
  Target,
  Transport,
  Turns,
  Wall,
  Ward,
  Well,
  Zone,
} from './entities.ts';
import { shipsToCome } from './fleets.ts';
import type { Sight } from './framing.ts';
import { withHazardLevel } from './hazard-level.ts';
import type { Hazards } from './hazard-level.ts';
import { addJetPush } from './jets.ts';
import type {
  AmbushPlan,
  BodyChange,
  ConvoyPlan,
  HoldOut,
  Minefield,
  PhoenixPlan,
  PlatformGuard,
  TugPlan,
  WardPlan,
} from './plans.ts';
import { seatOf, shipNumber, type ShipNumber } from './seats.ts';
import type { Seat, Seated } from './seats.ts';
import { ownSide, placesInTeam, type Side } from './sides.ts';
import { rollTheme } from './theme.ts';
import type { Theme } from './theme.ts';
import { countThings } from './things.ts';
import { isNew } from './turns.ts';

export type * from './entities.ts';

/** Options for a new fight. */
export interface WorldOptions {
  seed?: number;
  /** Defaults to one rolled from the seed. */
  theme?: Theme;
  /** How many hazards the arena has, or exactly which (default normal): scales `game` for this fight (src/sim/world/hazard-level.ts). */
  hazardLevel?: Hazards;
  /**
   * Teams that share their ships: a list for each of two sides (src/sim/world/sides.ts), of which its players start with the first, in their order.
   * Whoever loses a ship flies the next that nobody of theirs has flown. Replaces `Seat.reserves`.
   */
  teamFleets?: readonly (readonly ShipConfig[])[];
  /** A side wins once it has lasted for so long (default: only by beating the others). */
  holdOut?: HoldOut;
  /** Whether a planet may have platforms and mines that are nobody's (game.json centralBody.defensePlatforms and .minefield). Default: yes, but in an endless fight. */
  defenses?: boolean;
  /** Armed platforms that circle the central body for one side (default: none). */
  platforms?: PlatformGuard;
  /** A belt of mines that circles the central body, and is nobody's (default: none). */
  mines?: Minefield;
  /** Unarmed transports of one side cross the arena. The fight is over once all of them were stopped or got away (default: none). */
  convoy?: ConvoyPlan;
  /** The gates of this side's first ships open on both sides of the others. `Seat.arrives` says when (default: nobody lies in wait). */
  ambush?: AmbushPlan;
  /** A wreck to tow through a gate of one's own, or that only one side is after, before it falls (default: none). */
  tug?: TugPlan;
  /** A ship to protect from asteroids for as long as its side has to last (`holdOut`, to the end). If it is lost, so is the fight (default: none). */
  ward?: WardPlan;
  /** A side may leave the fight, through a gate like this (default: nobody can). */
  wayOut?: WayOutConfig;
  /** The first ship that this side loses comes back (default: none does). For teams that share their ships. */
  phoenix?: PhoenixPlan;
  /** Nobody runs out of ships: the last of each player's comes again and again, so the fight never ends (default: no). Such a world can't be saved (src/sim/netstate.ts). */
  endless?: boolean;
  /** The central body changes into another whenever a ship is lost (default: no). See src/sim/hazards/new-body.ts. */
  bodyChanges?: boolean;
  /** The most things there may be in it: creating more throws (default: no limit). */
  maxThings?: number;
}

/**
 * The most things in a world whose rules or state come from another browser (WorldOptions.maxThings):
 * more would freeze the page. The busiest fight between the game's own ships has under 300.
 */
export const MAX_THINGS = 1000;

/** More was put in a world than it may hold (WorldOptions.maxThings). */
export class WorldFullError extends Error {}

/** What there is in a fight, and what everything in it shares: gravity, movement, who is whose enemy. `Fight` (src/sim/fight.ts) sets one up and has it go on. */
export abstract class World {
  game: GameConfig;
  /** Arena width and height. */
  arena: Arena;
  /** Fixed timestep, seconds. */
  dt: number;
  /** The camera's settings, for following the ships as the players' cameras do. */
  camera: CameraConfig;
  /** Least time between two uses of each ability, seconds. */
  repeatInterval: Record<Slot, number>;
  /** How many seconds of its drain a held ability that ran the battery dry waits for before it comes back. */
  heldRestartSeconds: number;
  seed: number;
  rng: Rng;
  theme: Theme;
  time = 0;
  readonly maxThings: number;
  nextId = 1;
  events: SimEvent[] = [];
  /** Each player's ship: the one that is flying, or the wreck of the last. */
  ships: Ship[] = [];
  /** All the ships each player brought, in the order they fly. Partners who share theirs (`teamed`) have the same list. */
  readonly fleets: (readonly ShipConfig[])[];
  /** Who sits where, as the fight started. */
  readonly seats: readonly Seat[];
  /** Which seats had no ship in the arena at the start. */
  readonly late: readonly boolean[];
  readonly holdOut?: HoldOut;
  readonly ambush?: AmbushPlan;
  /** What the fight is about, besides beating the others, is over with (src/sim/missions/task.ts), and the ships that are left only wait for its end. */
  decided = false;
  /** Once it is decided: the side whose ships nothing destroys any more, if any. It may have lost, as those do who let a whole convoy get away (src/sim/missions/tasks.ts says who wins). */
  safeSide: Side | null = null;
  /** The side that has called for a way out of the fight, and is on its way there (src/sim/gates/way-out.ts). */
  leaving: Side | null = null;
  readonly wayOut?: WayOutConfig;
  readonly tug?: TugPlan;
  readonly ward?: WardPlan;
  readonly phoenix?: PhoenixPlan;
  /** Whether the one ship that comes back (`phoenix`) has been lost. */
  risen = false;
  /** Whether each side is a team that shares its ships (WorldOptions.teamFleets), rather than each player bringing their own. */
  readonly teamed: boolean;
  /** Which side each player fights for. */
  readonly sides: readonly Side[];
  /** Which of their side's players each is: 0 for the first. */
  readonly placesInTeam: readonly number[];
  /** Whether the last of them comes again and again. */
  readonly endless: boolean;
  projectiles: Projectile[] = [];
  drones: Drone[] = [];
  asteroids: Asteroid[] = [];
  /** Temporary gravity wells (singularity charges). */
  wells: Well[] = [];
  /** Areas that linger: psychic storms, flak clouds, fire, and what a teleport leaves (tears, ways back). */
  zones: Zone[] = [];
  /** Light-wall segments laid behind a ship. */
  walls: Wall[] = [];
  /** A star's flares or a black hole's jets (none round a planet). */
  hazards: Hazard[] = [];
  /** The power-up that is here or arriving, if any. */
  powerUps: PowerUp[] = [];
  /** Seconds until the next one starts to arrive, while there is none. */
  powerUpTimer = 0;
  /** The gates that ships are coming through. */
  gates: Gate[] = [];
  /** Armed platforms on their way round the central body. */
  platforms: Platform[] = [];
  /** The mines of a minefield. */
  mines: Mine[] = [];
  /** The convoy that crosses the arena, if there is one, and its ships that are on their way. */
  convoys: Convoy[] = [];
  transports: Transport[] = [];
  /** The wreck to tow away, and the side that has: `NO_SIDE` if it fell. */
  wrecks: Wreck[] = [];
  wards: Ward[] = [];
  /** Where that ship was, once it is destroyed or has jumped away. */
  wardGone: (Point & { id: number; r: number }) | null = null;
  towedBy: Side | null = null;
  /** The side that each wreck so far counts for, where it takes several: who brought it in, or who was to see it burn up. */
  towed: Side[] = [];
  /** The parts of the Dominion's flagship that haven't been shot off. */
  parts: Part[] = [];
  asteroidRespawnTimers: number[] = [];
  /** Where the players' cameras are looking, followed here so shower asteroids leave only out of sight (src/sim/world/framing.ts). */
  sight!: Sight;
  over = false;
  /** The side that won (its player's index, when everyone fights for themselves), or `NO_SIDE` for a draw. Whoever wants players asks `winners`. */
  winner: Side | null = null;
  endTimer: number | null = null;
  centralBody: CentralBody;
  /** Whether it changes whenever a ship is lost, the change that is under way or about to be, and how many bodies there have been, with the one that is coming. */
  readonly bodyChanges: boolean;
  bodyChange: BodyChange | null = null;
  bodiesSoFar = 1;
  /** When the asteroids began to go over to a new field (src/sim/asteroid/bend.ts), as `time` has it, or null if none do. */
  bendingSince: number | null = null;
  /** Gravitational constant times the central body's mass. */
  GM: number;
  /** The energy each player's ship has used on its own abilities so far, for the computer pilot (what an enemy drained isn't in it). Not saved: online only the host flies computers, and its world is never replaced. */
  energyUsed: number[] = [];
  /** How many saved worlds have replaced this one (loadWorld): after each, an id may belong to something else. */
  loads = 0;
  /** What waits until every ship has done the same part of its turn, while they take them (takeTurns), and then until every zone has burnt, every projectile has moved, every drone has, and every projectile has hit (together). Null at any other time, when it happens at once. */
  turns: Turns | null = null;
  /** This world is only a guess at what comes next (src/online/foresight.ts): a ship without crew left flies on, until the host says it is lost. */
  spares = false;
  /** Whether it has let one do so. */
  spared = false;
  /** Called with every event as it happens (e.g. the sound system). */
  onEvent?: (ev: SimEvent, world: World) => void;
  /** Notes who hits whom, for the highlights (src/replay/highlights.ts). It must change nothing. */
  record?: HitRecord;
  /** Called as each step begins (the renderer remembers where everything was: src/render/between-steps.ts). */
  beforeStep?: () => void;

  /** `game` is config/game.json (with defaults applied); `seated` is each player's seat, or only the ship in it. */
  constructor(game: GameConfig, seated: readonly Seated[], opts: WorldOptions = {}) {
    this.maxThings = opts.maxThings ?? Infinity;
    this.game = withHazardLevel(game, opts.hazardLevel ?? 'normal');
    this.arena = new Arena(this.game.arena.width, this.game.arena.height);
    this.dt = this.game.physics.timestep;
    this.camera = this.game.render.camera;
    // Holding a key repeats an ability at a rate every ship shares; energy is
    // the only other limit (there are no per-ability cooldowns). Secondaries
    // repeat slower, so a press that lasts a moment too long uses one only once.
    this.repeatInterval = {
      primary: 1 / this.game.combat.repeatsPerSecond,
      secondary: 1 / this.game.combat.secondaryRepeatsPerSecond,
    };
    this.heldRestartSeconds = this.game.combat.heldRestartSeconds;
    this.seed = (opts.seed ?? Math.random() * 2 ** 32) >>> 0;
    this.rng = makeRng(this.seed);
    // This fight's central body, asteroids and sky (see src/sim/world/theme.ts).
    this.theme = opts.theme ?? rollTheme(this.game, this.seed);

    const p = this.game.centralBody,
      tp = this.theme.centralBody;
    this.centralBody = { kind: 'centralBody', x: p.x, y: p.y, vx: 0, vy: 0, r: tp.radius, mass: tp.mass };
    this.GM = this.game.physics.gravitationalConstant * tp.mass;
    this.endless = opts.endless ?? false;
    this.bodyChanges = opts.bodyChanges ?? false;
    const { teamFleets } = opts,
      seats = seated.map(seatOf),
      sides = seats.map(({ side }, i) => side ?? ownSide(shipNumber(i)));
    this.teamed = !!teamFleets;
    this.seats = seats;
    this.late = seats.map(({ empty, arrives = 0, joins }) => !!empty || arrives > 0 || !!joins);
    this.holdOut = opts.holdOut;
    this.ambush = opts.ambush;
    this.wayOut = opts.wayOut;
    this.tug = opts.tug;
    this.ward = opts.ward;
    this.phoenix = opts.phoenix;
    this.sides = sides;
    this.placesInTeam = placesInTeam(sides);
    this.fleets = seats.map((seat, i) => fleetOf(seat, sides[i], teamFleets));
  }

  /** Hurt a ship, drone, platform, transport, mine or part of a flagship: `damage` (src/sim/encounters/damage.ts), which knows them all. */
  abstract damage(t: Target, amount: number, hit?: Hit): void;

  /** A ship pays for an ability. One that has just come through a gate can be hurt from then on. */
  useEnergy(s: Ship, amount: number): void {
    s.arriving = 0;
    s.energy -= amount;
    this.energyUsed[s.player] = (this.energyUsed[s.player] ?? 0) + amount;
  }

  // ---------------------------------------------------------------- spawning

  /** How many things there are in the world, as `maxThings` counts them. */
  thingCount(): number {
    return countThings(this);
  }

  /** Put something new in one of the world's lists. Always add through here, so that nothing gets past `maxThings`. */
  add<T>(list: T[], thing: T): void {
    if (this.thingCount() >= this.maxThings)
      throw new WorldFullError(`the world has over ${this.maxThings} things in it`);
    list.push(thing);
  }

  /** The asteroids that can be hit and bumped into. */
  solidAsteroids(): Asteroid[] {
    return this.asteroids.filter(isSolidAsteroid);
  }

  /** What everything crashes into and nothing goes through: the central body, and the black holes that singularity charges open. */
  solidBodies(): SolidBody[] {
    return [this.centralBody, ...this.wells.filter((w) => w.alive && w.r > 0)];
  }

  /** Is this place at least `room` from the surface of the central body and of every singularity? */
  clearOfSolidBodies(p: Point, room: number): boolean {
    return this.solidBodies().every((b) => this.arena.distance(p, b) > b.r + room);
  }

  // ---------------------------------------------------------------- helpers

  emit(ev: SimEvent): void {
    this.events.push(ev);
    this.onEvent?.(ev, this); // e.g. the sound system
    if (this.events.length > 4000) this.events.splice(0, this.events.length - 4000);
  }

  /** Take and clear the event queue (explosions, beams, hits...). */
  drainEvents(): SimEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }

  /** Whether a point is close enough to the central body for ships to fall faster, and their engines to be stronger and pass top speed. */
  inSlingshotZone(p: Point): boolean {
    const z = this.game.centralBody.slingshot;
    return (
      !!z &&
      z.radiusMultiplier > 0 &&
      this.arena.distance(p, this.centralBody) < this.centralBody.r * z.radiusMultiplier
    );
  }

  /**
   * How much stronger a ship's engine is this far from the central body's centre, or how
   * far past its top speed it may push the ship: 1 at the edge of the slingshot zone, rising
   * in a straight line to the config's multiplier at the surface, so the closer you dare to
   * dive, the faster you leave.
   */
  slingshotMultiplier(of: 'thrustMultiplier' | 'maxSpeedMultiplier', distance: number): number {
    const z = this.game.centralBody.slingshot;
    if (!z || z.radiusMultiplier <= 1) return 1;
    const d = distance / this.centralBody.r; // in central-body radii
    const t = clamp01((z.radiusMultiplier - d) / (z.radiusMultiplier - 1));
    return 1 + (z[of] - 1) * t;
  }

  /** Pull a body toward the central body and any singularity wells in reach, and push it along a firing ion jet, for one step (of `dt` seconds). */
  applyGravity(e: Moving, dt = this.dt): void {
    const softening = this.game.physics.gravitySoftening;
    const dx = this.arena.dx(e, this.centralBody),
      dy = this.arena.dy(e, this.centralBody);
    const pull = pullPerDistance(this.GM, dx * dx + dy * dy, softening);
    let ax = dx * pull,
      ay = dy * pull;
    for (const w of this.wells) {
      const wx = this.arena.dx(e, w),
        wy = this.arena.dy(e, w);
      const r2 = wx * wx + wy * wy;
      if (r2 > w.radius * w.radius) continue; // wells only pull out to their radius
      const k = pullPerDistance(w.GM, r2, w.softening);
      ax += wx * k;
      ay += wy * k;
    }
    if (this.hazards.length) {
      const acc = { ax, ay };
      addJetPush(this, e, acc);
      ({ ax, ay } = acc);
    }
    kick(e, ax, ay, dt);
  }

  /** Move a body on by one step (of so many `seconds`), under gravity or not. Less time goes by for it in an enemy's tear. */
  integrate(e: Moving, { gravity, seconds = this.dt }: { gravity: boolean; seconds?: number }): void {
    const dt = seconds * paceOf(this, e);
    if (gravity) this.applyGravity(e, dt);
    const top = this.game.physics.absoluteMaxSpeed;
    limitSpeed(e, 'speed' in e && typeof e.speed === 'number' ? Math.max(top, e.speed) : top); // (a projectile made to fly faster than that does)
    this.arena.shift(e, e.vx * dt, e.vy * dt);
  }

  /**
   * The nearest living enemy ship of `ship`'s side, measured from `from` (the ship itself unless something it launched is asking).
   * A cloaked one only if all of them are, or it would hide the others from whoever looks for an enemy. The same goes for a flagship that nothing hurts while it has escorts.
   */
  enemyOf(ship: { side: Side } & Point, from: Point = ship): Ship | null {
    let best: Ship | null = null,
      bestD = Infinity;
    const isEnemy = (s: Ship) => s !== ship && s.alive && s.side !== ship.side;
    const open = this.ships.some((s) => isEnemy(s) && !isBehindEscorts(s)),
      isWorthIt = (s: Ship) => isEnemy(s) && !(open && isBehindEscorts(s));
    const seen = this.ships.some((s) => isWorthIt(s) && s.cloak <= 0);
    for (const s of this.ships) {
      if (!isWorthIt(s) || (seen && s.cloak > 0)) continue;
      const d = this.arena.distance(from, s);
      if (d < bestD) {
        bestD = d;
        best = s;
      }
    }
    return best;
  }

  /** Things an enemy weapon can damage: ships, platforms, transports, mines and drones (but those latched on to a hull) not owned by `owner`'s side (bar a drone launched in this same turn). */
  hostileTargets(owner: { side: Side }): Target[] {
    const out: Target[] = [];
    for (const s of this.ships) if (s.alive && s.side !== owner.side) out.push(s);
    for (const d of this.drones) if (isExposed(d) && d.owner.side !== owner.side && !isNew(this, d)) out.push(d);
    for (const p of structures(this)) if (p.alive && p.side !== owner.side) out.push(p);
    return out;
  }

  /** The players who won: everyone of the side that did. None in a draw, or while the fight goes on. */
  winners(): ShipNumber[] {
    return this.winner === null ? [] : this.ships.filter((s) => s.side === this.winner).map((s) => s.player);
  }

  /** The sides that still have a ship of their own, or one to come. (One that came over doesn't fight on for a fleet that is gone.) */
  sidesLeft(): Side[] {
    return [
      ...new Set(
        this.ships
          .filter((s) => (s.alive && !this.seats[s.player].turncoat) || shipsToCome(this, s) > 0)
          .map((s) => s.side),
      ),
    ];
  }
}

/** The ships that whoever sits here flies, one after another: their team's (`teamFleets`, by side), or those that they brought themselves. */
function fleetOf(
  { ship, joins, turncoat, reserves = [] }: Seat,
  side: Side,
  teamFleets: WorldOptions['teamFleets'],
): readonly ShipConfig[] {
  // (A ship that comes over keeps its place in the enemy's fleet, but its seat shares that with nobody: a list of its own.)
  if (turncoat && teamFleets) return [...teamFleets.find((_, other) => other !== side)!];
  return (joins ? undefined : teamFleets?.[side]) ?? [ship, ...reserves];
}
