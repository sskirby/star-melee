// The combat simulation. Pure TypeScript with no DOM or three.js, so the same
// code drives the browser game and the headless balance simulator in tools/.
//
// Coordinates: x to the right, y up, angles in radians (0 = +x, CCW positive).
// The arena is a torus: leaving one edge brings you in at the opposite edge.

import { makeRng, type Rng } from '../maths/util.ts';
import { Arena } from './arena.ts';
import { degrees, radians, toRadians, type Radians } from '../maths/angles.ts';
import { kick, limitSpeed, pullPerDistance } from './motion.ts';
import { rollTheme, type Theme } from './theme.ts';
import { withHazardLevel, type Hazards } from './hazard-level.ts';
import { abilityOfType } from '../config/abilities/index.ts';
import { EMPTY_INPUT, TRAIL_STEP, isExposed, isNew, isSolidRock, living, type BeamSpec } from './common.ts';
import { useAbility } from './abilities.ts';
import { fireBeam, autoTargets } from './beams.ts';
import { collide } from './collisions.ts';
import { damage, damageShip, damageAsteroid, together } from './damage.ts';
import { followSight, framed, newSight, type Sight } from './framing.ts';
import { boulderRadius, moveAsteroids, placeAsteroid, replaceLostRocks, startClearOfBelt } from './asteroids.ts';
import { lureOf, quarryOf, updateDrone, leechesDrain, regrip } from './drones.ts';
import { endParts, isBehindEscorts, moveParts, updateFlagships } from './flagship.ts';
import { placeMines, placePlanetMines, updateMines, type Minefield } from './mines.ts';
import { orbitAndFirePlatforms, placeDefenses, placePlatforms, structures, type PlatformGuard } from './platforms.ts';
import { collapseSpentWells, fadeSpentWalls, paceOf, zonesTakeEffect } from './fields.ts';
import { addJetPush, advanceHazards, makeHazard } from './hazards.ts';
import { bringShipsThroughGates, shipsToCome } from './gates.ts';
import { bendRocks } from './bend.ts';
import { updateBodyChange, type BodyChange } from './new-body.ts';
import type { AmbushPlan } from './ambush.ts';
import { placeTug, towWrecks, type TugPlan } from './tug.ts';
import { convoyThrough, convoyWonBy, huntersOf, placeConvoy, updateConvoys, type ConvoyPlan } from './convoy.ts';
import type { PhoenixPlan } from './phoenix.ts';
import { placeWard, updateWards, wardLost, type WardPlan } from './ward.ts';
import { gotOut, isDecided, updateHoldOut, type HoldOut } from './hold-out.ts';
import { seatOf, type Seat, type Seated } from './seats.ts';
import { placesInTeam, TEAMS } from './sides.ts';
import { powerUpWait, updatePowerUps } from './power-ups.ts';
import { updateProjectile } from './projectiles.ts';
import { takeTurns, updateTether } from './ships.ts';
import { moveClaws } from './claw.ts';
import { hypot } from '../maths/trig.ts';
import type {
  BeamAbility,
  CameraConfig,
  FittedShip,
  GameConfig,
  Input,
  ShipConfig,
  Slot,
  WayOutConfig,
} from '../config/types.ts';
import type {
  EveryField,
  HitRecord,
  HurtBy,
  Asteroid,
  Drone,
  Gate,
  Hazard,
  Mine,
  Moving,
  CentralBody,
  Convoy,
  Hulk,
  Part,
  Platform,
  Point,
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
import { clamp01 } from '../maths/curves.ts';
import { bodiesIn } from './things.ts';

export type * from './entities.ts';

/** Options for a new World. */
export interface WorldOptions {
  seed?: number;
  /** Defaults to one rolled from the seed. */
  theme?: Theme;
  /** How many hazards the arena has, or exactly which (default normal): scales `game` for this match (src/sim/hazard-level.ts). */
  hazardLevel?: Hazards;
  /**
   * Teams that share their ships: a list for each of two sides (every `Seat.side` is 0 or 1: src/sim/sides.ts), of which its players start with the first, in their order.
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
  /** A ship to protect from rocks for as long as its side has to last (`holdOut`, to the end). If it is lost, so is the battle (default: none). */
  ward?: WardPlan;
  /** A side may leave the fight, through a gate like this (default: nobody can). */
  wayOut?: WayOutConfig;
  /** The first ship that this side loses comes back (default: none does). For teams that share their ships. */
  phoenix?: PhoenixPlan;
  /** Nobody runs out of ships: the last of each player's comes again and again, so the fight never ends (default: no). Such a world can't be saved (src/sim/netstate.ts). */
  endless?: boolean;
  /** The central body changes into another whenever a ship is lost (default: no). See src/sim/new-body.ts. */
  bodyChanges?: boolean;
  /** The most things there may be in it: creating more throws (default: no limit). */
  maxBodies?: number;
}

/**
 * The most things in a world whose rules or state come from another browser (WorldOptions.maxBodies):
 * more would freeze the page. The busiest fight between the game's own ships has under 300.
 */
export const MAX_BODIES = 1000;

/** More was put in a world than it may hold (WorldOptions.maxBodies). */
export class WorldFullError extends Error {}

export class World {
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
  readonly maxBodies: number;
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
  /** The side that had something else to do than beat the others (`tasked`) has done so. */
  held = false;
  /** The side that has called for a way out of the fight, and is on its way there (src/sim/way-out.ts). */
  leaving: number | null = null;
  readonly wayOut?: WayOutConfig;
  readonly tug?: TugPlan;
  readonly ward?: WardPlan;
  readonly phoenix?: PhoenixPlan;
  /** Whether the one ship that comes back (`phoenix`) has been lost. */
  risen = false;
  /** Whether each side is a team that shares its ships (WorldOptions.teamFleets), rather than each player bringing their own. */
  readonly teamed: boolean;
  /** Which side each player fights for. */
  readonly sides: readonly number[];
  /** Which of their side's players each is: 0 for the first. */
  readonly placesInTeam: readonly number[];
  /** Whether the last of them comes again and again. */
  readonly endless: boolean;
  projectiles: Projectile[] = [];
  drones: Drone[] = [];
  asteroids: Asteroid[] = [];
  /** Temporary gravity wells (singularity charges). */
  wells: Well[] = [];
  /** Lingering damage fields (psionic storms). */
  zones: Zone[] = [];
  /** Light-wall segments laid behind a ship. */
  walls: Wall[] = [];
  /** A star's flares or a black hole's jets (none round a planet). */
  hazards: Hazard[] = [];
  /** The power-up that is here or arriving, if any. */
  powerUps: PowerUp[] = [];
  /** Seconds until the next one starts to arrive, while there is none. */
  powerUpTimer: number;
  /** The gates that ships are coming through. */
  gates: Gate[] = [];
  /** Armed platforms on their way round the central body. */
  platforms: Platform[] = [];
  /** The mines of a minefield. */
  mines: Mine[] = [];
  /** The convoy that crosses the arena, if there is one, and its ships that are on their way. */
  convoys: Convoy[] = [];
  transports: Transport[] = [];
  /** The wreck to tow away, and the side that has: -1 if it fell. */
  hulks: Hulk[] = [];
  wards: Ward[] = [];
  /** Where that ship was, once it is destroyed or has jumped away. */
  wardGone: (Point & { id: number; r: number }) | null = null;
  towedBy: number | null = null;
  /** The side that each wreck so far counts for, where it takes several: who brought it in, or who was to see it burn up. */
  towed: number[] = [];
  /** The parts of the Dominion's flagship that haven't been shot off. */
  parts: Part[] = [];
  asteroidRespawnTimers: number[] = [];
  /** Where the players' cameras are looking, followed here so shower rocks leave only out of sight (src/sim/framing.ts). */
  sight: Sight;
  over = false;
  /** The side that won (its player's index, when everyone fights for themselves), or -1 for a draw. Whoever wants players asks `winners`. */
  winner: number | null = null;
  endTimer: number | null = null;
  centralBody: CentralBody;
  /** Whether it changes whenever a ship is lost, the change that is under way or about to be, and how many bodies there have been, with the one that is coming. */
  readonly bodyChanges: boolean;
  bodyChange: BodyChange | null = null;
  bodiesSoFar = 1;
  /** When the asteroids began to go over to a new field (src/sim/bend.ts), as `time` has it, or null if none do. */
  bendingSince: number | null = null;
  /** Gravitational constant times the central body's mass. */
  GM: number;
  /** The energy each player's ship has used on its own abilities so far, for the computer pilot (what an enemy drained isn't in it). Not saved: online only the host flies computers, and its world is never replaced. */
  energyUsed: number[] = [];
  /** How many saved worlds have replaced this one (loadWorld): after each, an id may belong to something else. */
  loads = 0;
  /** What waits until every ship has done the same part of its turn, while they take them (takeTurns), and then until every field has burnt, every shot has moved, every drone has, and every shot has hit (together). Null at any other time, when it happens at once. */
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
    this.maxBodies = opts.maxBodies ?? Infinity;
    game = withHazardLevel(game, opts.hazardLevel ?? 'normal');
    this.game = game;
    this.arena = new Arena(game.arena.width, game.arena.height);
    this.dt = game.physics.timestep;
    // Holding a key repeats an ability at a rate every ship shares; energy is
    // the only other limit (there are no per-ability cooldowns). Secondaries
    // repeat slower, so a press that lasts a moment too long uses one only once.
    this.repeatInterval = {
      primary: 1 / game.combat.repeatsPerSecond,
      secondary: 1 / game.combat.secondaryRepeatsPerSecond,
    };
    this.heldRestartSeconds = game.combat.heldRestartSeconds;
    this.seed = (opts.seed ?? Math.random() * 2 ** 32) >>> 0;
    this.rng = makeRng(this.seed);
    // This match's central body, asteroids and sky (see src/sim/theme.ts).
    this.theme = opts.theme ?? rollTheme(game, this.seed);

    const p = game.centralBody,
      tp = this.theme.centralBody;
    this.centralBody = { kind: 'centralBody', x: p.x, y: p.y, vx: 0, vy: 0, r: tp.radius, mass: tp.mass };
    this.GM = game.physics.gravitationalConstant * tp.mass;
    const hazard = makeHazard(this);
    if (hazard) this.add(this.hazards, hazard);

    this.endless = opts.endless ?? false;
    this.bodyChanges = opts.bodyChanges ?? false;
    const { teamFleets } = opts,
      seats = seated.map(seatOf),
      sides = seats.map(({ side }, i) => side ?? i);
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
    // (A ship that comes over keeps its place in the enemy's fleet, but its seat shares that with nobody: a list of its own.)
    this.fleets = seats.map(({ ship, joins, turncoat, reserves = [] }, i) =>
      turncoat && teamFleets
        ? [...teamFleets.find((_, side) => side !== sides[i])!]
        : ((joins ? undefined : teamFleets?.[sides[i]]) ?? [ship, ...reserves]),
    );
    // Every ship clears the belt by the biggest hull's size, so all start on the same side of it.
    const biggestHull = Math.max(0, ...seats.map(({ ship }) => ship.radius));
    seats.forEach(({ ship: cfg, crew }, i) => {
      const s = this.makeShip(cfg, i, biggestHull, sides[i]);
      if (this.teamed) s.nth = this.placesInTeam[i];
      if (crew != null) s.crew = Math.max(1, Math.min(s.crewMax, crew));
      this.add(this.ships, s);
    });
    // (An empty seat has had none of the fleet's ships yet, whatever `nth` says: see `lastFlown`.)
    const { waitSeconds, openSeconds } = game.match.gate;
    this.ships.forEach((s, i) => {
      if (!this.late[i]) return;
      const { arrives: at = 0, joins } = seats[i];
      Object.assign(s, {
        alive: false,
        nth: 0,
        ...(joins || at > 0
          ? { onCall: 'called', lostFor: waitSeconds - (joins ? openSeconds : at) }
          : { onCall: 'free' }),
      });
    });
    if (opts.ward) placeWard(this, opts.ward); // (before the camera and the rocks, which look where it is)
    this.camera = game.render.camera;
    this.sight = newSight(this.arena, this.ships, this.camera);
    for (let i = 0; i < this.theme.asteroidCount; i++) this.spawnAsteroid(undefined, 'start');
    this.powerUpTimer = powerUpWait(this, true);
    if (opts.platforms) placePlatforms(this, opts.platforms);
    if (opts.defenses ?? !this.endless) {
      placeDefenses(this);
      placePlanetMines(this);
    }
    if (opts.mines) placeMines(this, opts.mines);
    if (opts.convoy) placeConvoy(this, opts.convoy);
    if (opts.tug) placeTug(this, opts.tug);
    updateFlagships(this);
  }

  /** A ship pays for an ability. One that has just come through a gate can be hurt from then on. */
  useEnergy(s: Ship, amount: number): void {
    s.arriving = 0;
    s.energy -= amount;
    this.energyUsed[s.player] = (this.energyUsed[s.player] ?? 0) + amount;
  }

  // ---------------------------------------------------------------- spawning

  /** How many things there are in the world, as `maxBodies` counts them. */
  bodies(): number {
    return bodiesIn(this);
  }

  /** Put something new in one of the world's lists. Always add through here, so that nothing gets past `maxBodies`. */
  add<T>(list: T[], thing: T): void {
    if (this.bodies() >= this.maxBodies) throw new WorldFullError(`the world has over ${this.maxBodies} things in it`);
    list.push(thing);
  }

  makeShip(cfg: FittedShip, player: number, biggestHull = cfg.radius, side = player): Ship {
    const { startPositions, teamStartPositions } = this.game.match;
    const [starts, place] = this.teamed
      ? [teamStartPositions[TEAMS[side]], this.placesInTeam[player]]
      : [startPositions, player];
    const start = starts[place % starts.length];
    // Moved just inside or outside the belt if it would start in it.
    const at = startClearOfBelt(this, start, biggestHull);
    const ship: EveryField<Ship> = {
      id: this.nextId++,
      kind: 'ship',
      player,
      nth: 0,
      side,
      cfg,
      x: at.x,
      y: at.y,
      vx: 0,
      vy: 0,
      angle: toRadians(start.angle ?? degrees(0)),
      r: cfg.radius,
      mass: cfg.mass,
      crew: cfg.aboard ?? cfg.crew,
      crewMax: cfg.crewMax ?? cfg.crew,
      energy: cfg.energy.max,
      cd: { primary: 0, secondary: 0 },
      shield: 0,
      invuln: 0,
      arriving: 0,
      cloak: 0,
      buff: null,
      boost: null,
      charging: null,
      sweep: null,
      salvo: { primary: null, secondary: null },
      spool: null,
      channel: null,
      tractorTarget: null,
      ranDry: { primary: false, secondary: false },
      channelAcc: 0,
      channelLength: 0,
      channelAim: radians(0),
      channelOn: null,
      channelBounce: null,
      tether: null,
      // Invert swaps left and right, scramble the two abilities too, freeze locks the helm, shutdown kills every system.
      status: { invert: 0, scramble: 0, freeze: 0, shutdown: 0 },
      dots: [],
      mode: 0,
      holdCharge: null,
      wallLast: null,
      wallHitCooldown: 0,
      trail: null,
      trailTimer: 0,
      trailMax: 0,
      prev: EMPTY_INPUT,
      heldShot: { primary: false, secondary: false },
      centralBodyHitCooldown: 0,
      crashedInto: null,
      lostFor: 0,
      thrusting: false,
      alive: true,
      muzzleIndex: 0,
      gear: cfg.gear ? { mine: 0, fire: 0, shots: 0 } : undefined,
      towing: undefined,
      flagship: undefined,
      limpets: undefined,
      modeAb: undefined,
      sideShield: undefined,
      recalled: undefined,
      burnCooldown: undefined,
      heldOver: undefined,
      onCall: undefined,
      left: undefined,
      turned: undefined,
      returns: undefined,
    };
    const rewind = abilityOfType(cfg, 'rewind');
    if (rewind) {
      ship.trail = [];
      ship.trailMax = Math.ceil(rewind.seconds / TRAIL_STEP) + 1;
    }
    this.setOff(ship);
    return ship;
  }

  /** Have a new ship move as ships start: on a circular counter-clockwise orbit so nobody falls straight in, or at rest. */
  setOff(ship: Ship): void {
    ship.vx = ship.vy = 0;
    if (!this.game.match.startOrbiting) return;
    const dx = ship.x - this.centralBody.x,
      dy = ship.y - this.centralBody.y;
    const r = hypot(dx, dy);
    if (r > 0) {
      const v = Math.sqrt(this.GM / r);
      ship.vx = (-dy / r) * v;
      ship.vy = (dx / r) * v;
    }
  }

  /**
   * A new asteroid: at a given place and speed, or where the match's asteroid
   * field puts one (src/sim/asteroids.ts), at the start of the match or arriving later.
   */
  spawnAsteroid(at?: Moving & { r: number }, when: 'start' | 'later' = 'later'): Asteroid {
    const a = this.game.asteroids;
    const r = at?.r ?? (when === 'later' ? boulderRadius(this) : null) ?? this.rng.range(a.minRadius, a.maxRadius);
    const { x, y, vx, vy } = at ?? placeAsteroid(this, r, when);
    const hp = Math.max(1, Math.ceil(r * a.hpPerRadius * a.healthMultiplier));
    const ast: EveryField<Asteroid> = {
      id: this.nextId++,
      kind: 'asteroid',
      x,
      y,
      vx,
      vy,
      r,
      mass: a.density * r * r,
      hp,
      maxHp: hp,
      alive: true,
      held: undefined,
      presence: 1,
      bending: undefined,
      sent: undefined,
      lapped: undefined,
      leaving: undefined,
    };
    this.add(this.asteroids, ast);
    return ast;
  }

  /** The asteroids that can be hit and bumped into. */
  solidAsteroids(): Asteroid[] {
    return this.asteroids.filter(isSolidRock);
  }

  /** What everything crashes into and nothing goes through: the central body, and the black holes that singularity charges open. */
  solidBodies(): SolidBody[] {
    return [this.centralBody, ...this.wells.filter((w) => w.alive && w.r > 0)];
  }

  /** Is this place at least `room` from the surface of the central body and of every singularity? */
  clearOfBodies(p: Point, room: number): boolean {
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

  /** Move a body on by one step (of `dt` seconds), under gravity or not. Less time goes by for it in an enemy's tear. */
  integrate(e: Moving, gravity: boolean, dt = this.dt): void {
    dt *= paceOf(this, e);
    if (gravity) this.applyGravity(e, dt);
    const top = this.game.physics.absoluteMaxSpeed;
    limitSpeed(e, 'speed' in e && typeof e.speed === 'number' ? Math.max(top, e.speed) : top); // (a shot made to fly faster than that does)
    this.arena.shift(e, e.vx * dt, e.vy * dt);
  }

  /**
   * The nearest living enemy ship of `ship`'s side, measured from `from` (the ship itself unless something it launched is asking).
   * A cloaked one only if all of them are, or it would hide the others from whoever looks for an enemy. The same goes for a flagship that nothing hurts while it has escorts.
   */
  enemyOf(ship: { side: number } & Point, from: Point = ship): Ship | null {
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
  hostileTargets(owner: { side: number }): Target[] {
    const out: Target[] = [];
    for (const s of this.ships) if (s.alive && s.side !== owner.side) out.push(s);
    for (const d of this.drones) if (isExposed(d) && d.owner.side !== owner.side && !isNew(this, d)) out.push(d);
    for (const p of structures(this)) if (p.alive && p.side !== owner.side) out.push(p);
    return out;
  }

  // ---------------------------------------------------------------- main step

  /** Advance one fixed timestep. `inputs[i]` controls ships[i]. */
  step(inputs: (Partial<Input> | undefined)[] = []): void {
    this.beforeStep?.();
    this.time += this.dt;

    collapseSpentWells(this);
    if (this.zones.length) together(this, () => zonesTakeEffect(this));
    advanceHazards(this);
    fadeSpentWalls(this);

    takeTurns(this, inputs);
    if (this.ships.some((s) => s.cfg.flagship)) together(this, () => updateFlagships(this));
    // (What there is none of has no round of its own: that would only be work.)
    if (this.projectiles.length)
      together(this, () => {
        for (const p of this.projectiles) if (p.alive) updateProjectile(this, p);
      });
    if (this.drones.length)
      together(this, () => {
        for (const d of this.drones) if (d.alive) updateDrone(this, d);
        leechesDrain(this);
      });
    if (this.platforms.length) together(this, () => orbitAndFirePlatforms(this));
    if (this.mines.length) together(this, () => updateMines(this));
    updateConvoys(this);
    followSight(this.sight, this.arena, framed(this), this.camera, this.dt);
    moveAsteroids(this);
    updatePowerUps(this);
    for (const s of this.ships) if (s.tether) updateTether(this, s);
    towWrecks(this);
    updateWards(this);
    moveClaws(this);

    collide(this);
    moveParts(this);
    regrip(this);
    endParts(this);

    this.removeDead();
    replaceLostRocks(this);
    updateBodyChange(this);
    bendRocks(this);
    bringShipsThroughGates(this);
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

  /** The players who won: everyone of the side that did. None in a draw, or while the fight goes on. */
  winners(): number[] {
    return this.winner === null ? [] : this.ships.filter((s) => s.side === this.winner).map((s) => s.player);
  }

  /** The sides that still have a ship of their own, or one to come. (One that came over doesn't fight on for a fleet that is gone.) */
  sidesLeft(): number[] {
    return [
      ...new Set(
        this.ships
          .filter((s) => (s.alive && !this.seats[s.player].turncoat) || shipsToCome(this, s) > 0)
          .map((s) => s.side),
      ),
    ];
  }

  /** The side that has something else to do than beat the others: to last (`holdOut`), to stop a convoy, or to save a wreck that falls. */
  get tasked(): number | undefined {
    return this.tug?.falls ? this.tug.side : this.convoys[0] ? huntersOf(this, this.convoys[0]) : this.holdOut?.side;
  }

  checkEnd(): void {
    if (this.over) return;
    updateHoldOut(this);
    convoyThrough(this);
    if (isDecided(this) && this.endTimer === null) this.endTimer = this.game.match.endDelay;
    if (this.endTimer !== null) {
      this.endTimer -= this.dt;
      if (this.endTimer <= 0) {
        this.over = true;
        this.winner = this.held
          ? this.doneBy()
          : wardLost(this)
            ? -1
            : gotOut(this)
              ? this.holdOut!.side
              : (this.sidesLeft()[0] ?? this.gotAway());
        this.emit({ type: 'over', winner: this.winner });
      }
    }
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
      this.ships.some((s) => s.left)
      ? this.leaving
      : -1;
  }

  // ---------------------------------------------------------------- systems
  // What happens in a step lives in src/sim/*.ts, as functions of the world:
  // ships.ts, abilities.ts, projectiles.ts, beams.ts, drones.ts, fields.ts,
  // damage.ts and collisions.ts. These are the ones used from outside (the AI, the tests).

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
  damage(t: Target, amount: number, x?: number, y?: number, source?: Ship): void {
    damage(this, t, amount, x, y, source);
  }
  damageShip(s: Ship, amount: number, x = s.x, y = s.y, crash: Ship['crashedInto'] = null, from: HurtBy = null): void {
    damageShip(this, s, amount, x, y, crash, undefined, false, from);
  }
  damageAsteroid(a: Asteroid, amount: number): void {
    damageAsteroid(this, a, amount);
  }
  collide(): void {
    collide(this);
  }
}
