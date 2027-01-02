// A simple computer pilot. Each tick it looks at the world and returns the same
// input shape a keyboard player produces: { thrust, left, right, primary, secondary }.
//
// Priorities, in order: don't hit the central body, get out of the way of its
// flare or jets, don't hit an asteroid, fly to the way out if their side is leaving, or else
// fetch a power-up, then fight.
//
// When it uses each type of ability: src/ai/<type>.ts. What it sees coming: src/ai/threats.ts.

import { autoTargets } from '../sim/beam/targets.ts';
import { aimTargetOf } from '../sim/ship/targets.ts';
import { clamp, type Rng } from '../maths/util.ts';
import {
  angleOf,
  degrees,
  fromDegrees,
  normAngle,
  QUARTER_TURN,
  radians,
  turned,
  times,
  toRadians,
  within,
  type Degrees,
  type Radians,
} from '../maths/angles.ts';
import type { World, Ship, PowerUp, Target } from '../sim/world/world.ts';
import type { Point } from '../sim/space/motion.ts';
import type {
  Ability,
  AbilityType,
  GameConfig,
  Input,
  PowerUpKind,
  ProjectileAbility,
  SkillLevel,
  Slot,
  Skill,
  TeleportAbility,
} from '../config/types.ts';
import type { Asteroid, FlagshipState, Gate, Wreck, Mine, SolidBody, Transport, Ward } from '../sim/world/entities.ts';
import type { Moving } from '../sim/space/motion.ts';
import { SLOTS } from '../config/abilities/index.ts';
import { goesAllRound } from '../config/abilities/projectile.ts';
import { type Seat, shipNumber, type ShipNumber } from '../sim/world/seats.ts';
import { skillLevel } from '../config/skill.ts';
import {
  aimAgainstDrift,
  courseOf,
  separationAfter,
  speedOf,
  speedToward,
  timeOfClosestApproach,
  timeToMeet,
} from '../sim/space/motion.ts';
import { EMPTY_INPUT } from '../sim/ship/new-ship.ts';
import { isOwn } from '../sim/world/bodies.ts';
import { lightPasses } from '../sim/beam/beam.ts';
import { whirledAsteroids } from '../sim/claw/cargo.ts';
import { hullReach } from '../sim/ship/flagship-hull.ts';
import { isBehindEscorts } from '../sim/world/bodies.ts';
import { isInNoseLine } from '../sim/turn/flagship.ts';
import { isAimedAt, isNeutral } from '../sim/hazards/platform.ts';
import { structures } from '../sim/world/bodies.ts';
import { wayOutOf } from '../sim/gates/way-out.ts';
import { goalOf, shareOfPush, towerOf } from '../sim/missions/tug.ts';
import { incoming } from '../sim/missions/ward.ts';
import { type Incoming } from '../sim/asteroid/forecast.ts';
import { paceOf } from '../sim/world/bodies.ts';
import { wayBackOf } from '../sim/field/tear.ts';
import { bites } from '../sim/ship/gear.ts';
import { inHazardPath } from '../sim/hazards/flare-and-jets.ts';
import { burnEngine, flyOn, statMultiplier } from '../sim/ship/engine.ts';
import { projectileLifetime } from '../sim/projectile/volley.ts';
import { cos, hypot, sin } from '../maths/trig.ts';
import type { Press, AbilityRules } from './rule.ts';
import { type Steering, Situation, THRUST_CONE } from './situation.ts';
import {
  lasts,
  guardLeft,
  isHeldReady,
  isWeapon,
  shootsAhead,
  stormOf,
  isDefence,
  burns,
  shotCost,
  abilityRange,
  preferredRange,
  topSpeed,
} from './weapons.ts';
import { chargeHeading } from './buff.ts';
import { canHold } from './channel.ts';
import { hasOwnLead } from './projectile.ts';
import { facingAfter } from './teleport.ts';
import { RULES } from './rules.ts';
import { type Side, sideNumber } from '../sim/world/sides.ts';

// Distances are in arena units, times in seconds.

/** A cloaked enemy is noticed only when this close (plus its own radius). */
export const CLOAK_SPOTTING_RANGE = 160;
/**
 * How far ahead to look for gravity pulling us into the central body: this
 * long, and the time it takes us to turn this far, so a ship that turns
 * slowly starts to get clear sooner.
 */
const FALL_LOOK_AHEAD = 2;
const FALL_TURN = degrees(108);
/** ...but never further than this, however slowly it turns (a modded ship may not turn at all). */
const FALL_LOOK_AHEAD_MAX = 6;
/** Count it as a fall if we'd come this close to the central body's surface. */
const FALL_CLEARANCE = 30;
/** Step of that forecast: coarser than the simulation's own, which would be slow. */
const FALL_FORECAST_STEP = 0.1;
/** Don't burn toward an enemy if keeping it up for this long would make us fall. */
const PURSUIT_BURN = 1;
/** Leaving the central body: this far to the side of straight away from it. */
const ESCAPE_ANGLE = fromDegrees(50);
/** Fetch a power-up we could reach within this many seconds (and before it goes), while the enemy is too far off to fight... */
const FETCH_TIME = 5;
/** ...which is this many times the distance we like to fight at... */
const FETCH_ENEMY_RANGES = 1.5;
/** ...or within this many seconds in the middle of a fight: turning away for longer costs more than it brings. */
const FETCH_TIME_FIGHTING = 1.2;
/** ...flying this share of our top speed on the way... */
const FETCH_SPEED = 0.8;
/** ...unless an enemy would be there in less than this share of the time we need. */
const FETCH_LOST_RACE = 0.6;
/** Fetch crew only when this much of what it gives would fit aboard. */
const FETCH_CREW_SHARE = 0.5;
/** Stop burning toward it once we close in on it at this share of our top speed. */
const FETCH_TOP_SPEED = 0.9;
/** Room to leave beyond the edge of a solar flare's wedge or an ion jet. */
const HAZARD_MARGIN = 60;
/** How far beyond our hull, or its circle, something we launch may appear. */
const LAUNCH_ROOM = 12;
/** Raise a shield when a flare's front is this close behind us. */
const FLARE_SHIELD_DISTANCE = 220;
/** How far ahead to look for an asteroid in the way. */
const ASTEROID_LOOK_AHEAD = 0.6;
/** ...and a mine, which is set off from further away. */
const MINE_LOOK_AHEAD = 3;
/** Turn to a mine and shoot it only if we are this many seconds from it; otherwise there is just time to go round it. */
const MINE_SHOOT_TIME = 1.2;
/** A ship that eats rocks goes after one when it is short of this many crew... */
const HUNGRY = 3;
/** ...that it can get to within this many seconds, out of a fight... */
const ROCK_TIME = 2.5;
/** ...with this much room between it and the central body there. */
const ROCK_ROOM = 150;
/** Count it as a hit if we'd pass this close to an asteroid's surface. */
const ASTEROID_CLEARANCE = 8;
/** Shoot an asteroid in the way if it is this close to dead ahead. */
const ASTEROID_SHOT_ANGLE = fromDegrees(15);
/** A pilot that uses only a share of its energy (an easy one) holds its fire after spending this much of a full battery more than that share. */
const BURST_ENERGY = 0.25;
/** ...and never owes more than this much of one, so that it is back before long, even after a shot that takes the whole battery (which then uses more than its share). */
const MOST_OWED = 0.5;
/** What it may use even then, to get away from the central body, its flares and jets, or an asteroid. Not against enemy fire: that it doesn't defend itself is part of being easy. */
const ESCAPES: ReadonlySet<AbilityType | undefined> = new Set<AbilityType>([
  'shield',
  'blink',
  'teleport',
  'rewind',
  'buff',
  'maneuver',
]);
/** Close in only while pointing this near the aim, and slower than this share of top speed. */
const CLOSE_IN_AIM = fromDegrees(40);
const CLOSE_IN_SPEED = 0.7;
/** How far a ship with its guns at its sides turns its nose in from broadside-on while they can't reach: more costs it fights, as it takes longer to bring them round. */
const BROADSIDE_LEAN = fromDegrees(30);
/** A second ability leaves energy for this many shots of the main weapon. */
const RESERVE_SHOTS = 1.5;
/** All that a ship can be up to, and a transport never is. */
const AT_REST = {
  alive: true,
  shield: 0,
  invuln: 0,
  arriving: 0,
  cloak: 0,
  buff: null,
  boost: null,
  charging: null,
  sweep: null,
  spool: null,
  channel: null,
  tether: null,
  holdCharge: null,
  status: { invert: 0, scramble: 0, freeze: 0, shutdown: 0 },
  prev: EMPTY_INPUT,
} satisfies Partial<Ship>;
/** Seconds ahead that it foresees where a drifting wreck will be. */
const WRECK_LOOK_AHEAD = 6;
/** It leaves the wreck to a computer that is nearer, and to a person only if they are this near to it... */
const PARTNER_AT_WRECK = 300;
/** ...or on their way: flying within this angle of straight at it, at this share of their top speed or more. */
const PARTNER_COURSE = fromDegrees(60),
  PARTNER_SPEED = 0.3;
/** The room it leaves between the gate of the others and a wreck that it tows, and the seconds ahead that it looks for it. */
const GATE_CLEARANCE = 100,
  GATE_LOOK_AHEAD = 8;
/** On the way to its own gate, the most seconds' worth of drifting past it that it steers against. */
const HOME_LOOK_AHEAD = 4;
/** The same for the central body, and how far round that it aims at a time. */
const WRECK_CLEARANCE = 150,
  WAY_ROUND = fromDegrees(50);
/** Leave a convoy alone for an escort that is nearer than this, and nearer than the convoy. */
const ESCORT_NEAR = 450;
/** How far in front of that ship to wait for a rock, how near that will do, how fast to go there (for each unit that it is away, a second), and how fast it may drift there. */
const POST_ROOM = 120,
  POST_SLACK = 60,
  POST_PACE = 0.7,
  POST_DRIFT = 50;
/** Room it leaves beside the line that a platform is about to fire along. */
const PLATFORM_BEAM_MARGIN = 30;
/** While its claw whirls something round it, a pilot re-plans after this share of its usual time: it goes round so fast that the moment to let go would slip by. */
const WHIRL_REACTION = 0.5;
/** With nobody to fight, cruise at this share of the speed of a circular orbit. */
const CRUISE_ORBIT_SPEED = 0.9;
/** Don't bother turning for less than this. */
const STEERING_DEAD_ZONE = fromDegrees(3);

/** What a pilot carries from one step to the next. A field added to that belongs here, or replays drift after a jump. */
export type PilotMemory = Pick<
  AIPilot,
  'decision' | 'thinkTimer' | 'aimError' | 'holdingFire' | 'spent' | 'lastUsed' | 'flying' | 'gunFirst' | 'inDanger'
>;

/** What can be bumped into, besides rocks and the bodies that pull. */
type Structure = ReturnType<typeof structures>[number];

/** The side of a rock, which is none of those in the fight, and not that of a mine either. */
const ROCKS_SIDE = sideNumber(-2);

export class AIPilot {
  world: World;
  /** The ship it flies: its player's next one, once that comes (takeNext). */
  ship: Ship;
  /** Its place in World.ships. */
  readonly seat: ShipNumber;
  /** The id of its ship. */
  flying: number;
  cfg: GameConfig['ai'];
  /** The floor under `hitTolerance` for each kind of weapon. */
  minimumAim: { shot: Radians; chargedShot: Radians; beam: Radians; burn: Radians; dive: Radians };
  rng: Rng;
  decision: Input;
  thinkTimer: number;
  aimError: Radians;
  skill: Skill;
  /** What that skill does to the config's settings. */
  level: Required<SkillLevel>;
  /** For a pilot that uses only a share of its energy: is it holding its fire, what has it spent beyond that share, and all it had used a step ago (world.energyUsed). */
  holdingFire = false;
  spent = 0;
  lastUsed: number;
  /** For a ship whose gun points backwards: is it turning that to the enemy, or has it done so, rather than fly there nose first? */
  gunFirst = false;
  /** When it last thought, it was getting out of the way of something: the central body, a hazard, a platform's beam or a rock. */
  inDanger = false;

  constructor(world: World, ship: Ship, skill: Skill = 'normal') {
    this.world = world;
    this.ship = ship;
    this.seat = shipNumber(world.ships.indexOf(ship));
    this.flying = ship.id;
    this.cfg = world.game.ai;
    this.skill = skill;
    this.level = skillLevel(world.game, skill);
    this.lastUsed = world.energyUsed[ship.player] ?? 0;
    const least = this.cfg.minimumAimToleranceDegrees;
    this.minimumAim = {
      shot: toRadians(least.shot),
      chargedShot: toRadians(least.chargedShot),
      beam: toRadians(least.beam),
      burn: toRadians(least.burn),
      dive: toRadians(least.dive),
    };
    this.rng = world.rng;
    this.decision = { thrust: false, left: false, right: false, primary: false, secondary: false };
    this.thinkTimer = 0;
    this.aimError = radians(0);
  }

  /** What it has in mind now, for `remember` to go back to. */
  memory(): PilotMemory {
    const { decision, thinkTimer, aimError, holdingFire, spent, lastUsed, flying, gunFirst, inDanger } = this;
    return {
      decision: { ...decision },
      thinkTimer,
      aimError,
      holdingFire,
      spent,
      lastUsed,
      flying,
      gunFirst,
      inDanger,
    };
  }

  remember(memory: PilotMemory): void {
    Object.assign(this, memory, { decision: { ...memory.decision } });
  }

  /** Called once per simulation step. Re-plans every `reactionTime` seconds (more or less often, by its skill). */
  update(): Input {
    this.takeNext();
    this.countEnergy();
    this.thinkTimer -= this.world.dt;
    if (this.thinkTimer <= 0) {
      this.thinkTimer = this.timeToReact();
      this.aimError = this.drawAimError();
      this.decision = this.think();
    }
    return this.decision;
  }

  /** How long until it thinks again. */
  private timeToReact(): number {
    const whirls = this.world.projectiles.some((p) => p.alive && p.whirl && p.owner === this.ship);
    return this.cfg.reactionTime * this.level.reactionTimeMultiplier * (whirls ? WHIRL_REACTION : 1);
  }

  /** How far off it aims until it thinks again, either way. */
  private drawAimError(): Radians {
    return toRadians(times(this.cfg.aimErrorDegrees, (this.rng() * 2 - 1) * this.level.aimErrorMultiplier));
  }

  /** Its player's ship may be another by now, with a full battery of its own. */
  private takeNext(): void {
    this.ship = this.world.ships[this.seat] ?? this.ship;
    if (this.ship.id === this.flying) return;
    this.flying = this.ship.id;
    this.spent = 0;
    this.holdingFire = false;
    this.gunFirst = false;
  }

  /**
   * An easy pilot uses only a share of the energy its battery takes in: after spending a burst's worth it
   * holds its fire until that share has paid for it. (Firing for a share of the time isn't enough: a ship with
   * homing shots or drones then spends as much as ever, as its battery fills up in the pauses.)
   */
  countEnergy(): void {
    const { max, regenPerSecond } = this.ship.cfg.energy;
    if (this.level.energyShare >= 1 || regenPerSecond <= 0) return; // (without regen nothing would ever pay for a burst)
    const used = this.world.energyUsed[this.ship.player] ?? 0;
    // What it does while it holds its fire counts too: without a limit it could be quiet for a minute.
    this.spent = Math.min(
      max * MOST_OWED,
      this.spent + used - this.lastUsed - regenPerSecond * this.world.dt * this.level.energyShare,
    );
    this.lastUsed = used;
    if (this.spent <= 0) {
      this.spent = 0;
      this.holdingFire = false;
    } else if (this.spent >= max * BURST_ENERGY) this.holdingFire = true;
  }

  /** May it press this button now? While it holds its fire, only to get away from something it is about to hit, or to see through what it has begun. */
  mayUse(slot: Slot, sit: Situation): boolean {
    return !this.holdingFire || (sit.danger && ESCAPES.has(this.ship.cfg[slot]?.type)) || this.hasBegun(slot);
  }

  /** Is it in the middle of something with this button: a shot or beam it holds (letting go would fire it), a ram (wantBuff steers it), rocks on its claw or a way back (letting them fly and taking it are free)? */
  private hasBegun(slot: Slot): boolean {
    const s = this.ship,
      ab = s.cfg[slot];
    return (
      s.heldProjectile[slot] ||
      s.holdCharge?.slot === slot ||
      (s.charging?.slot === slot && s.charging.ab.firesOnRelease) ||
      (ab?.type === 'buff' && !!ab.ramDamage && s.buff?.ab === ab) ||
      (ab?.type === 'projectile' && !!ab.tether && whirledAsteroids(this.world, s, ab).length > 0) ||
      (ab?.type === 'teleport' && !!wayBackOf(this.world, s, ab))
    );
  }

  /** Look around, choose where to fly, and press the keys for it. */
  think(): Input {
    const out: Input = { thrust: false, left: false, right: false, primary: false, secondary: false };
    if (!this.ship.alive) return out;
    const sit = this.lookAround();
    const steer = this.aimAndChooseCourse(sit);
    this.pressAbilityKeys(out, sit);
    this.changeCourse(out, sit, steer);
    this.pressSteeringKeys(out, sit, steer);
    this.inDanger = sit.danger;
    return out;
  }

  /** Who to fight, what to protect and where to go, if anywhere. */
  private lookAround(): Situation {
    const w = this.world,
      { side } = this.ship;
    const ward = w.wards.find((one) => one.side === side) ?? null,
      rock = ward ? this.rockToStop() : null;
    const sit = new Situation(this.wreckThief() ?? this.transportToStop() ?? rock ?? this.visibleEnemy());
    sit.ward = ward;
    sit.rockAtWard = rock;
    this.noteBodyToAvoid(sit, w.centralBody);
    sit.wayOut = (side === w.leaving && wayOutOf(w, side)) || null;
    sit.destination = sit.wayOut ?? this.placeToGo(sit);
    return sit;
  }

  /** Where it has to go, if anywhere, while its side isn't leaving: home with the wreck it tows, or to fetch something (`sit.fetch`). */
  private placeToGo(sit: Situation): Point | null {
    const wreck = this.wreckToFetch(),
      haul = wreck ? null : this.haulTo();
    return haul ?? (sit.fetch = wreck ?? this.powerUpToFetch() ?? this.rockToEat());
  }

  /** Take aim at the enemy, and choose where to head: out of danger before anything else, then to where it has to go or the ship that it protects, or else at the enemy. */
  private aimAndChooseCourse(sit: Situation): Steering {
    const steer: Steering = { heading: null, thrust: false };
    this.avoidDangers(sit, steer);
    // (Also in danger: it takes aim as it gets clear. Behind its escorts it leaves the fight to them.)
    if (sit.enemy && !isBehindEscorts(this.ship)) this.fight(sit, steer, sit.enemy);
    else if (!sit.danger) this.cruise(sit, steer);
    if (sit.danger) return steer;

    if (sit.destination) this.flyThere(sit.destination, steer);
    else if (sit.ward) this.standBy(sit.ward, sit.rockAtWard, sit, steer);
    return steer;
  }

  /** Steer clear of whatever we are about to hit, or that is about to hit us, the worst first. */
  private avoidDangers(sit: Situation, steer: Steering): void {
    this.avoidCentralBody(sit, steer);
    if (!sit.danger) this.avoidSingularities(sit, steer);
    if (!sit.danger) this.avoidHazards(sit, steer);
    if (!sit.danger) this.avoidPlatformBeams(sit, steer);
    if (!sit.danger && !this.ship.flagship /* (too big to mind them) */)
      sit.shootObstacle = this.avoidAsteroids(sit, steer);
  }

  /** Go where it has to, once a beam that needs its nose on the enemy is done. */
  private flyThere(destination: Point, steer: Steering): void {
    if (beamNeedsNose(this.ship)) return;
    this.fetch(destination, steer);
    this.gunFirst = false;
  }

  /** Press the keys of the abilities that it wants to use, or that of its main weapon at what is in the way, unless one would spoil the way out or a stronger burn. */
  private pressAbilityKeys(out: Input, sit: Situation): void {
    const { charging } = this.ship;
    // (A beam that fires on release is let go at it once it is charged.)
    out.primary = sit.shootObstacle
      ? !(charging?.slot === 'primary' && isHeldReady(charging))
      : this.mayUse('primary', sit) && this.want('primary', sit);
    out.secondary = this.mayUse('secondary', sit) && this.want('secondary', sit);
    if (sit.wayOut && !sit.danger) dontTeleportToEnemy(this.ship, out);
    preferStrongerBurn(this.ship, out);
  }

  /** Change the course it chose for what goes before that course: the last charge of the flagship, or an ability that wants the engine on, a ram or a teleport to line up for. */
  private changeCourse(out: Input, sit: Situation, steer: Steering): void {
    const { flagship } = this.ship;
    if (flagship && sit.enemy) this.flyFlagship(flagship, sit, steer, sit.enemy);
    if (sit.thrustOverride) steer.thrust = true;
    if (sit.ramHeading !== null && !sit.wayOut && !sit.fromBody()) steer.heading = sit.ramHeading; // unless we'd ram the central body or a singularity
    this.lineUpForTeleport(out, sit, steer);
  }

  /** A teleport keeps our facing and drift: from the moment we press it, turn the way the enemy will face, and catch up with them that way. */
  private lineUpForTeleport(out: Input, sit: Situation, steer: Steering): void {
    const s = this.ship,
      { enemy } = sit,
      teleport = this.teleportBegun(out);
    if (teleport?.destination !== 'behindEnemy' || !enemy || sit.danger) return;
    const facing = (steer.heading = facingAfter(enemy, s.spool?.t ?? teleport.spoolTime));
    const speedThatWay = (e: Moving) => speedToward(e.vx, e.vy, cos(facing), sin(facing), 1);
    steer.thrust = speedThatWay(s) < speedThatWay(enemy); // (any faster, and we'd fly into their back)
  }

  /** The teleport that our drive spools up for, or that we set off now, unless that is the way back from one. */
  private teleportBegun(out: Input): TeleportAbility | undefined {
    const s = this.ship;
    if (s.spool?.back) return undefined;
    let pressed: TeleportAbility | undefined;
    for (const slot of SLOTS) {
      const ab = s.cfg[slot];
      if (!out[slot] || ab?.type !== 'teleport') continue;
      if (wayBackOf(this.world, s, ab)) return undefined;
      pressed ??= ab;
    }
    return s.spool?.ab ?? pressed;
  }

  /** Turn to where it wants to head, and burn that way once it points there. */
  private pressSteeringKeys(out: Input, sit: Situation, steer: Steering): void {
    if (steer.heading === null) return;
    const turn = normAngle(steer.heading - this.ship.angle);
    if (turn > STEERING_DEAD_ZONE) out.left = true;
    else if (turn < -STEERING_DEAD_ZONE) out.right = true;
    out.thrust = steer.thrust && within(turn, THRUST_CONE);
    // Don't burn our own way into a fall that a slow turn or a weak engine couldn't get us out of.
    if (out.thrust && !sit.danger && !sit.thrustOverride && this.fallsIn(PURSUIT_BURN)) out.thrust = false;
  }

  /** What is special about flying the flagship: once it is desperate it goes straight for the enemy, to run into them. */
  flyFlagship({ phase }: FlagshipState, sit: Situation, steer: Steering, enemy: Ship): void {
    if (phase !== 3 || sit.danger) return;
    steer.heading = chargeHeading(this.world, this.ship, enemy);
    steer.thrust = true;
  }

  /** The enemy ship, unless it is cloaked and too far off to notice. */
  visibleEnemy(): Ship | null {
    const enemy = this.world.enemyOf(this.ship);
    return enemy && this.sees(enemy) ? enemy : null;
  }

  /**
   * The nearest transport of an enemy's convoy, unless an escort is nearer still, or as near as we like to fight. It is flown
   * at and fired at as a ship would be, one without weapons.
   */
  transportToStop(): Ship | null {
    const w = this.world,
      s = this.ship,
      far = (t: Point) => w.arena.distance(s, t);
    const [t] = w.transports.filter((one) => one.alive && one.side !== s.side).sort((a, b) => far(a) - far(b)),
      escort = this.visibleEnemy();
    if (!t || (escort && far(escort) < Math.min(far(t), ESCORT_NEAR))) return null;
    return standIn(w.ships.find((one) => one.side === t.side)!, t, t.side, t.angle, t.spec.speed);
  }

  /**
   * The rock to keep off the ship that we protect: the first that will hit it, but for those that a partner is nearer to. It is
   * fired at as a ship would be.
   */
  rockToStop(): Ship | null {
    const w = this.world,
      s = this.ship;
    const rocks = incoming(w),
      far = (from: Point, { asteroid: rock }: Incoming) => w.arena.distance(from, rock),
      others = w.ships.filter((one) => one !== s && one.alive && one.side === s.side);
    const next = rocks.find((one) => !others.some((o) => far(o, one) < far(s, one))) ?? rocks[0];
    return next ? standIn(s, next.asteroid, ROCKS_SIDE, courseOf(next.asteroid), speedOf(next.asteroid)) : null;
  }

  /**
   * Keep near the ship that we protect, on the side that the rock comes from, rather than fly out to meet it: it would be past us
   * before we had turned round. Once it is in range, all that counts is to hit it.
   */
  standBy(ward: Ward, rock: Ship | null, sit: Situation, steer: Steering): void {
    if (rock && sit.distance < longestReach(this.ship) + rock.r) {
      steer.thrust &&= sit.distance > sit.preferredRange;
      return;
    }
    const { arena } = this.world;
    this.keepPost(rock ? arena.pointFrom(ward, arena.bearing(ward, rock), ward.r + POST_ROOM) : ward, steer);
  }

  /** Fly to this place, the slower the nearer it is, and stay there. */
  private keepPost(post: Point, steer: Steering): void {
    const s = this.ship,
      { arena } = this.world,
      dx = arena.dx(s, post),
      dy = arena.dy(s, post);
    const far = hypot(dx, dy),
      pace = Math.min(1, (POST_PACE * Math.max(0, far - POST_SLACK)) / Math.max(far, 1)),
      top = topSpeed(s) * FETCH_TOP_SPEED;
    const least = Math.min(1, top / Math.max(far * pace, 1)) * pace,
      vx = dx * least - s.vx,
      vy = dy * least - s.vy;
    if (hypot(vx, vy) > POST_DRIFT) {
      steer.heading = angleOf(vx, vy);
      steer.thrust = true;
    } else steer.thrust = false; // (its nose is on the rock)
  }

  /** The enemy that has the wreck on its line, if we can see it: that one before any other. */
  wreckThief(): Ship | null {
    const w = this.world,
      [tower] = w.wrecks.flatMap((h) => towerOf(w, h) ?? []);
    return tower && tower.side !== this.ship.side && this.sees(tower) ? tower : null;
  }

  /** Where to meet the wreck that nobody has on a line, if our side has a gate for it and nobody nearer of our side will: a computer always does, a person may be busy with something else. */
  wreckToFetch(): Point | null {
    const w = this.world,
      s = this.ship,
      h = w.wrecks.find((one) => one.by === null);
    if (!h || w.endTimer !== null || !goalOf(w, s.side) || this.partnerFetches(h)) return null;
    const time = w.arena.distance(s, h) / fetchSpeed(s);
    return time < WRECK_LOOK_AHEAD ? this.onItsOrbit(h, time) : h;
  }

  /** Will somebody of our side who is nearer to this wreck fetch it? */
  private partnerFetches(wreck: Point): boolean {
    const w = this.world,
      s = this.ship,
      far = (one: Point) => w.arena.distance(one, wreck);
    return w.ships.some(
      (one) =>
        one !== s &&
        one.alive &&
        one.side === s.side &&
        far(one) < far(s) &&
        (!isPerson(w.seats[one.player]) || this.goesFor(one, wreck)),
    );
  }

  /** Does this partner go for the wreck, as far as we can tell? */
  private goesFor(partner: Ship, wreck: Point): boolean {
    const { arena } = this.world;
    return (
      arena.distance(partner, wreck) < PARTNER_AT_WRECK ||
      (speedOf(partner) > topSpeed(partner) * PARTNER_SPEED &&
        within(normAngle(courseOf(partner) - arena.bearing(partner, wreck)), PARTNER_COURSE))
    );
  }

  /** With the wreck behind us: where to fly so that it goes through our gate, a line's length past that. */
  haulTo(): Point | null {
    const w = this.world,
      h = w.wrecks.find((one) => one.by === this.ship.id),
      gate = h && goalOf(w, this.ship.side);
    if (!gate) return null;
    const theirs = w.gates.find((g) => g.goal && g !== gate);
    return (
      (theirs && this.clearOfTheirGate(h, gate, theirs)) ??
      (this.roomBeside(h, w.centralBody, gate) > WRECK_CLEARANCE
        ? this.straightHome(h, gate)
        : this.roundTheBody(h, gate))
    );
  }

  /** How much room there is between this wreck and something, on its way straight `to` somewhere. */
  private roomBeside(h: Wreck, something: Gate | SolidBody, to: Point): number {
    const { arena } = this.world;
    return this.roomOnCourse(h, something, arena.bearing(h, to), arena.distance(h, to));
  }

  /** The same for a wreck that goes this way for so far. */
  private roomOnCourse(h: Wreck, something: Gate | SolidBody, way: Radians, far: number): number {
    return this.world.arena.distanceToSegment(something, h, cos(way) * far, sin(way) * far) - something.r - h.r;
  }

  /** The others have the wreck if it goes through their gate. It may drift there by itself, or the short way home leads round the edge and right through: where to pull it aside, if so. */
  private clearOfTheirGate(h: Wreck, gate: Gate, theirs: Gate): Point | undefined {
    const { arena } = this.world,
      drift = courseOf(h),
      coming = speedOf(h) * GATE_LOOK_AHEAD,
      aside = theirs.r + h.r + 2 * GATE_CLEARANCE;
    if (
      this.roomOnCourse(h, gate, drift, coming) > -h.r &&
      this.roomOnCourse(h, theirs, drift, coming) < GATE_CLEARANCE
    )
      return arena.pointFrom(h, this.awayFrom(h, theirs, drift), aside);
    if (this.roomBeside(h, theirs, gate) < GATE_CLEARANCE)
      return arena.pointFrom(theirs, this.awayFrom(h, theirs, arena.bearing(h, gate)), aside);
    return undefined;
  }

  /** Square to the `way` that a wreck goes, on the side of it that is away from this gate. */
  private awayFrom(h: Wreck, gate: Gate, way: Radians): Radians {
    return turned(way, normAngle(this.world.arena.bearing(h, gate) - way) < 0 ? QUARTER_TURN : times(QUARTER_TURN, -1));
  }

  /** Past our gate, against what would carry the wreck past it, as it is slow to turn from its course. */
  private straightHome(h: Wreck, gate: Gate): Point {
    const { arena } = this.world,
      toGate = arena.bearing(h, gate),
      speed = speedOf(h);
    const past =
      speed *
      sin(radians(courseOf(h) - toGate)) *
      Math.min(arena.distance(h, gate) / Math.max(speed, 1), HOME_LOOK_AHEAD);
    return arena.pointFrom(arena.pointFrom(gate, toGate, h.length), turned(toGate, QUARTER_TURN), -past);
  }

  /** With the central body in the way: round it, on the side that the wreck is on already. */
  private roundTheBody(h: Wreck, gate: Gate): Point {
    const { arena, centralBody: body } = this.world,
      at = arena.bearing(body, h),
      round = normAngle(arena.bearing(body, gate) - at) > 0 ? WAY_ROUND : times(WAY_ROUND, -1);
    return arena.pointFrom(
      body,
      turned(at, round),
      Math.max(arena.distance(body, h), body.r + h.r + 2 * WRECK_CLEARANCE) + h.length,
    );
  }

  /** Is what we fight only the stand-in for a transport, or for a rock? */
  isTransport(enemy: Ship): boolean {
    return (
      this.world.transports.some((t) => t.id === enemy.id) ||
      (this.world.wards.length > 0 && this.world.asteroids.some((a) => a.id === enemy.id))
    );
  }

  sees(enemy: Ship): boolean {
    return enemy.cloak <= 0 || this.world.arena.distance(this.ship, enemy) <= CLOAK_SPOTTING_RANGE + enemy.r;
  }

  /** Every enemy ship we can see: in a melee the one we fight, the nearest, isn't the only one that can hurt us. */
  visibleEnemies(): Ship[] {
    return this.world.ships.filter((e) => e.alive && e.side !== this.ship.side && this.sees(e));
  }

  /** Priority 1: if we are too close to the central body, or soon will be, head out sideways. */
  avoidCentralBody(sit: Situation, steer: Steering): void {
    // (A power-up orbits close in: on the way to it, only a real fall is one too many.)
    if (
      sit.bodyDistance < sit.bodySafeDistance ||
      (!sit.fetch && this.timeToBody(sit) < this.cfg.lookAheadTime) ||
      this.fallsInto() === this.world.centralBody
    )
      this.leave(sit, steer);
  }

  /** In how many seconds we would be too close to it, flying on as we do now. */
  private timeToBody({ bodyDx, bodyDy, bodyDistance, bodySafeDistance }: Situation): number {
    const s = this.ship,
      approach = speedToward(s.vx, s.vy, bodyDx, bodyDy, bodyDistance);
    return approach > 0 ? (bodyDistance - bodySafeDistance) / approach : Infinity;
  }

  /** How far to keep from the middle of this body. */
  safeDistance(body: SolidBody): number {
    return (
      Math.max(body.r, body.kind === 'well' ? 0 : this.world.theme.centralBody.radius) +
      hullReach(this.ship) +
      this.cfg.centralBodySafetyMargin * (body.kind === 'well' ? 1 : this.world.theme.centralBody.densityMultiplier)
    );
  }

  /** This is the body to keep clear of: note where it is from here. */
  noteBodyToAvoid(sit: Situation, body: SolidBody): void {
    const { arena } = this.world;
    sit.body = body;
    sit.bodyDx = arena.dx(this.ship, body);
    sit.bodyDy = arena.dy(this.ship, body);
    sit.bodyDistance = hypot(sit.bodyDx, sit.bodyDy);
    sit.bodySafeDistance = this.safeDistance(body);
  }

  /** Get away from the body that we are about to hit: at a slant, on whichever side we're already drifting toward. */
  leave(sit: Situation, steer: Steering): void {
    const s = this.ship,
      { bodyDx, bodyDy } = sit;
    sit.danger = true;
    const away = angleOf(-bodyDx, -bodyDy);
    const driftingLeft = bodyDx * s.vy - bodyDy * s.vx > 0;
    steer.heading = turned(away, times(ESCAPE_ANGLE, driftingLeft ? -1 : 1));
    steer.thrust = true;
  }

  /** The same for a singularity that we are falling into, or flying at. */
  avoidSingularities(sit: Situation, steer: Steering): void {
    if (!this.world.wells.length) return;
    const hole = this.fallsInto();
    if (hole?.kind !== 'well') return;
    this.noteBodyToAvoid(sit, hole);
    this.leave(sit, steer);
  }

  /** Will gravity pull us into something? (See fallsInto.) */
  fallsIn(burnFor = 0, from: Point = this.ship): boolean {
    return this.fallsInto(burnFor, from) !== null;
  }

  /**
   * What will gravity pull us into (or as good as): the central body or a singularity, if we burn the
   * engine along our nose for `burnFor` seconds, and otherwise coast, starting `from` here or somewhere else? Null if
   * nothing. (Counts an ion jet, and a singularity's pull, as staying as it is now.)
   */
  fallsInto(burnFor = 0, from: Point = this.ship): SolidBody | null {
    const w = this.world,
      s = this.ship;
    const solid = w.solidBodies(),
      room = hullReach(s) + FALL_CLEARANCE,
      lookAhead = fallLookAhead(s);
    // (less, with a wreck on the line)
    const push = shareOfPush(w, s),
      wreck = w.wrecks.find((h) => h.by === s.id);
    // (`at` is spread for speed: V8 makes new numbers at each step of the forecast for a ghost written out field by field.)
    const at = { x: from.x, y: from.y },
      alone = { ...at, vx: s.vx, vy: s.vy },
      hit = this.comesDown(alone, solid, room, lookAhead, burnFor, push);
    if (hit || !wreck) return hit;
    // (Once the line pulls, both go on at the speed that they have together.)
    const share = (own: number, its: number) => own * push + its * (1 - push),
      together = { ...at, vx: share(s.vx, wreck.vx), vy: share(s.vy, wreck.vy) };
    return this.comesDown(together, solid, room, lookAhead, burnFor, push);
  }

  /** `fallsInto` for one speed to start with. Moves the `ghost`. */
  private comesDown(
    ghost: Point & { vx: number; vy: number },
    solid: readonly SolidBody[],
    room: number,
    lookAhead: number,
    burnFor: number,
    push: number,
  ): SolidBody | null {
    const w = this.world,
      s = this.ship;
    for (let t = 0; t < lookAhead; t += FALL_FORECAST_STEP) {
      const hit = solid.find((b) => w.arena.distance(ghost, b) < b.r + room && lasts(b, t));
      if (hit) return hit;
      if (t < burnFor) burnEngine(w, s, ghost, FALL_FORECAST_STEP * push);
      const weightless = !!s.buff?.ab.ignoreGravity && t < s.buff.t;
      flyOn(w, ghost, { gravity: !weightless, seconds: FALL_FORECAST_STEP });
    }
    return null;
  }

  /**
   * Priority 2: when the central body's flare is building or erupting, or its
   * jets are about to fire or firing, and we are in the way, head out of the
   * way, straight across its path. A flare whose front has already passed us
   * can do no more.
   */
  avoidHazards(sit: Situation, steer: Steering): void {
    const w = this.world,
      s = this.ship;
    for (const h of w.hazards) {
      if (h.phase === 'calm' || !inHazardPath(w, h, s, s.r, HAZARD_MARGIN)) continue;
      if (h.type === 'flare' && h.phase === 'firing') {
        const distance = w.arena.distance(h, s);
        if (h.front - w.game.centralBody.solarFlares!.thickness > distance + s.r) continue;
        sit.flareArriving = distance - s.r - h.front < FLARE_SHIELD_DISTANCE;
      }
      sit.danger = sit.hazard = true;
      this.stepOffLine(h, steer);
      return;
    }
  }

  /** Head straight across the line that something points along, toward whichever side of it we are on already. */
  private stepOffLine(from: Point & { angle: Radians }, steer: Steering): void {
    const { arena } = this.world,
      dx = arena.dx(from, this.ship),
      dy = arena.dy(from, this.ship);
    const leftOfLine = dy * cos(from.angle) - dx * sin(from.angle) > 0;
    steer.heading = turned(from.angle, leftOfLine ? QUARTER_TURN : times(QUARTER_TURN, -1));
    steer.thrust = true;
  }

  /** The same for the line that an enemy's platform, or the nose gun of a flagship, is about to fire along. */
  avoidPlatformBeams(sit: Situation, steer: Steering): void {
    const w = this.world,
      s = this.ship,
      p =
        w.platforms.find((one) => one.side !== s.side && isAimedAt(w, one, s, PLATFORM_BEAM_MARGIN)) ??
        w.parts.find((one) => one.side !== s.side && isInNoseLine(w, one, s, PLATFORM_BEAM_MARGIN));
    if (!p) return;
    sit.danger = true;
    this.stepOffLine(p, steer);
  }

  /**
   * Priority 3: turn aside from an asteroid, a platform or a transport we would hit, or a mine that we would set off, within the look-ahead
   * time. Returns whether to fire the main weapon at it.
   */
  avoidAsteroids(sit: Situation, steer: Steering): boolean {
    const w = this.world,
      s = this.ship;
    for (const a of [...w.solidAsteroids(), ...structures(w)]) {
      if (a.kind === 'asteroid' && a.carried) continue; // on a claw: it bumps into nothing
      const t = this.timeToHit(a);
      if (t === null) continue;
      if (a.kind === 'asteroid' && bites(w, s, a)) continue; // (it does us good)
      sit.danger = sit.asteroid = true;
      return a.kind === 'mine' ? this.shootOrPassMine(a, t, steer) : this.goRound(a, steer);
    }
    return false;
  }

  /** In how many seconds we hit this, or set it off if it is a mine, as both fly now. Null if we don't, or not soon. */
  private timeToHit(a: Asteroid | Structure): number | null {
    const { arena } = this.world,
      s = this.ship,
      dx = arena.dx(s, a),
      dy = arena.dy(s, a);
    const rvx = a.vx - s.vx,
      rvy = a.vy - s.vy;
    const t = timeOfClosestApproach(dx, dy, rvx, rvy);
    if (t < 0 || t > (a.kind === 'mine' ? MINE_LOOK_AHEAD : ASTEROID_LOOK_AHEAD)) return null;
    return separationAfter(dx, dy, rvx, rvy, t) < dangerRadius(a) + s.r + ASTEROID_CLEARANCE ? t : null;
  }

  /** Is this thing, the way to which is `way`, as good as dead ahead? */
  private isAhead(way: Radians): boolean {
    return within(normAngle(way - this.ship.angle), ASTEROID_SHOT_ANGLE);
  }

  /** Turn aside from a rock, a platform or a transport that is in the way. Returns whether to fire the main weapon at it meanwhile. */
  private goRound(a: Asteroid | Exclude<Structure, Mine>, steer: Steering): boolean {
    const s = this.ship,
      gun = s.cfg.primary,
      toIt = this.world.arena.bearing(s, a);
    steer.heading = turned(toIt, QUARTER_TURN);
    steer.thrust = true;
    const ours = a.kind !== 'asteroid' && a.side === s.side;
    // (Lasers that aim themselves aren't fired for a platform that is nobody's: see worthwhileTargets in ai/beam.ts. Those for a rock may hit one too.)
    const spared = a.kind === 'platform' && isNeutral(a) && gun?.type === 'beam' && gun.autoAim;
    return !ours && !spared && this.isAhead(toIt) && shootsAhead(gun);
  }

  /**
   * Shoot a mine that we would set off in `t` seconds, from outside its blast, if there is time. Otherwise go round it, on the side
   * that we would pass it on already. Returns whether to fire now.
   */
  private shootOrPassMine(mine: Mine, t: number, steer: Steering): boolean {
    const { arena } = this.world,
      s = this.ship,
      toMine = arena.bearing(s, mine);
    const shoot = this.canShootMine(mine) && arena.distance(s, mine) > mine.spec.blast + s.r && t > MINE_SHOOT_TIME;
    steer.heading = shoot ? toMine : this.pastMine(mine, toMine);
    steer.thrust = !shoot;
    return shoot && this.isAhead(toMine) && this.laserReaches(mine);
  }

  /** Is our main gun one for a mine, with the energy for it, and nothing that it would hit first? */
  private canShootMine(mine: Mine): boolean {
    const s = this.ship,
      gun = s.cfg.primary;
    return shootsAhead(gun) && s.energy >= gun.energyCost && !this.laserIsBusy(mine);
  }

  /** A beam that aims itself goes for shots, drones and ships in range first, even a shielded one, and for a nearer mine. */
  private laserIsBusy(mine: Mine): boolean {
    const gun = this.ship.cfg.primary;
    if (gun?.type !== 'beam' || !gun.autoAim) return false;
    const first = autoTargets(this.world, this.ship, gun).find((other) => other.kind !== 'asteroid');
    return !!first && first !== mine;
  }

  /** A beam that aims itself reaches a mine only from its range. */
  private laserReaches(mine: Mine): boolean {
    const gun = this.ship.cfg.primary;
    return !(gun?.type === 'beam' && gun.autoAim) || this.world.arena.distance(this.ship, mine) - mine.r <= gun.range;
  }

  /** Which way to go round a mine: on the side that we would pass it on already. */
  private pastMine(mine: Mine, toMine: Radians): Radians {
    const { arena } = this.world,
      s = this.ship;
    const onItsLeft = arena.dx(s, mine) * (mine.vy - s.vy) - arena.dy(s, mine) * (mine.vx - s.vx) > 0;
    return turned(toMine, onItsLeft ? times(QUARTER_TURN, -1) : QUARTER_TURN);
  }

  /**
   * Priority 5: work out where to aim, and (unless we are busy avoiding
   * something) turn there and keep to our preferred range.
   */
  fight(sit: Situation, steer: Steering, enemy: Ship): void {
    const w = this.world,
      s = this.ship;
    // A decoy that looks closer than the real ship draws our aim.
    const lure = aimTargetOf(w, s);
    const target = lure?.kind === 'drone' ? lure : enemy;
    const dx = w.arena.dx(s, target),
      dy = w.arena.dy(s, target);
    const distance = hypot(dx, dy);
    const weapon = this.weaponToAim(target, distance),
      storm = stormOf(s);
    if (storm && storm !== weapon) sit.stormOff = normAngle(this.leadFor(storm, target) - s.angle);
    const further = this.gunThatReaches(weapon, target, distance);
    const lead = this.leadFor(further ?? weapon, target);
    const gunAngle = further ? radians(0) : nearestGunDeck(weapon, lead, s.angle), // which way what we aim points, from the nose
      aim = radians(lead - gunAngle);
    sit.target = target;
    sit.distance = distance;
    sit.aimOff = normAngle(aim - s.angle);
    sit.noseOff = normAngle(angleOf(dx, dy) - s.angle);
    sit.preferredRange = preferredRange(s);
    sit.closingSpeed = speedToward(s.vx, s.vy, dx, dy, Math.max(distance, 1));
    if (sit.danger) {
      this.gunFirst = false;
      return;
    }

    steer.heading = aim;
    let linedUp = sit.aimedWithin(CLOSE_IN_AIM);
    // (not a broadside, at a quarter turn)
    if (Math.abs(gunAngle) > QUARTER_TURN) linedUp = this.arriveGunFirst(sit, steer, target, gunAngle);
    // (Not from where it stops firing, a hull's radius nearer: it wins fewer fights that way.)
    else if (gunAngle !== 0 && distance > abilityRange(s, weapon) + target.r) linedUp = this.leanIn(sit, steer, aim);
    if (distance > sit.preferredRange && linedUp && sit.closingSpeed < s.cfg.maxSpeed * CLOSE_IN_SPEED)
      steer.thrust = true;
  }

  /** The weapon that the nose is for, with the target this far off. */
  private weaponToAim(target: Target, distance: number): Ability | undefined {
    const { charging, cfg } = this.ship,
      { primary, secondary } = cfg;
    // A beam that is charging goes off where the nose points when it's ready, so aim that and not the main gun.
    if (charging) return charging.ab;
    // A held beam goes straight ahead (or nearly), and burns only what it touches: with the enemy in its range (and the energy for it), aim that.
    const burn = [primary, secondary].find(burns);
    if (burn && canHold(this, burn) && distance < burn.range + target.r) return burn;
    // A main gun that goes all round needs no aim, so the nose is for the special, if that is a weapon.
    const needsNoAim = primary?.type === 'projectile' && goesAllRound(primary) && isWeapon(secondary);
    return isWeapon(primary) && !needsNoAim ? primary : secondary;
  }

  /** What to aim instead of this weapon while the target is beyond its reach: a storm, when we can throw one, or at a level that leads exactly any second gun that reaches further. */
  private gunThatReaches(weapon: Ability | undefined, target: Target, distance: number): ProjectileAbility | undefined {
    const s = this.ship,
      second = s.cfg.secondary,
      storm = stormOf(s);
    if (s.charging || !(distance > abilityRange(s, weapon) + target.r)) return undefined;
    if (
      second !== weapon &&
      hasOwnLead(this, second) &&
      s.energy >= second.energyCost &&
      distance < abilityRange(s, second) + target.r
    )
      return second;
    return storm && storm !== weapon && this.canThrow(storm) ? storm : undefined;
  }

  /**
   * Burning with a gun that points backwards (this far round from the nose) aimed at them would take us away: fly there nose
   * first, and turn round in time to arrive gun first. Returns whether burning now takes us there.
   */
  private arriveGunFirst(sit: Situation, steer: Steering, target: Target, gunAngle: Radians): boolean {
    const { arena } = this.world,
      s = this.ship;
    const turnRate = toRadians(times(s.cfg.turnRate, statMultiplier(s, 'turnMultiplier')));
    const turnTime = turnRate > 0 ? Math.abs(gunAngle) / turnRate : 0; // (a modded ship may not turn at all)
    const nearing = speedToward(
      s.vx - target.vx,
      s.vy - target.vy,
      arena.dx(s, target),
      arena.dy(s, target),
      Math.max(sit.distance, 1),
    );
    // (Once begun, it turns the gun nearly to them before it thinks again: its own burn brings that moment nearer, so it would swing to and fro.)
    this.gunFirst =
      (this.gunFirst && turnRate > 0 && !sit.aimedWithin(CLOSE_IN_AIM)) ||
      sit.distance <= sit.preferredRange + (nearing > 0 ? nearing * turnTime : 0);
    if (!this.gunFirst) steer.heading = this.leadFor(undefined, target);
    return !this.gunFirst && sit.noseWithin(CLOSE_IN_AIM);
  }

  /**
   * A broadside burns along its nose, across the line to them, which is a dodge in range but no way to get there: beyond the
   * reach of its guns it leans in from its `aim`. Returns whether burning now takes us there.
   */
  private leanIn(sit: Situation, steer: Steering, aim: Radians): boolean {
    const lean = normAngle(sit.noseOff! - sit.aimOff); // how much nearer the enemy than broadside-on our nose could point
    steer.heading = turned(aim, radians(clamp(lean, -BROADSIDE_LEAN, BROADSIDE_LEAN)));
    return within(normAngle(steer.heading - this.ship.angle), CLOSE_IN_AIM);
  }

  /** Is this enemy near enough that a fight comes before all that there is to fetch? */
  private isFighting(enemy: Ship | null): boolean {
    return !!enemy && this.world.arena.distance(this.ship, enemy) < preferredRange(this.ship) * FETCH_ENEMY_RANGES;
  }

  /**
   * Which way to point to hit the target with this weapon, give or take our aim: a shot is led, to where the target will be when it gets there.
   * By the time it takes to where the target is now, unless this level leads exactly: that falls short of one that flies away, and overshoots one that comes nearer.
   */
  leadFor(weapon: Ability | undefined, target: Target): Radians {
    const { arena } = this.world,
      s = this.ship;
    let aimX = arena.dx(s, target),
      aimY = arena.dy(s, target);
    if (weapon?.type === 'projectile' && weapon.speed > 0) {
      if (this.level.leadsExactly && !weapon.homing) return turned(this.leadExactly(weapon, target), this.aimError); // (one that homes in speeds up and turns on its way)
      const pace = paceOf(this.world, target); // (it may be in a tear of ours)
      const rvx = target.vx * pace - (weapon.inheritVelocity ? s.vx : 0);
      const rvy = target.vy * pace - (weapon.inheritVelocity ? s.vy : 0);
      const flightTime = Math.min(hypot(aimX, aimY) / weapon.speed, projectileLifetime(s, weapon));
      aimX += rvx * flightTime;
      aimY += rvy * flightTime;
    }
    return turned(angleOf(aimX, aimY), this.aimError);
  }

  /** Which way to point for this shot and the target to meet, if both fly straight on (gravity left out). */
  leadExactly(weapon: ProjectileAbility, target: Target): Radians {
    const { arena, game } = this.world,
      s = this.ship,
      pace = paceOf(this.world, target);
    const dx = arena.dx(s, target),
      dy = arena.dy(s, target),
      tvx = target.vx * pace,
      tvy = target.vy * pace;
    const share = weapon.inheritVelocity ? (weapon.inheritFraction ?? 1) : 0,
      vx = s.vx * share,
      vy = s.vy * share;
    const muzzle = weapon.muzzles?.[0]?.x ?? s.r,
      longest = projectileLifetime(s, weapon) || Infinity;
    let time = Math.min(timeToMeet(dx, dy, tvx - vx, tvy - vy, weapon.speed, muzzle), longest);
    const aim = angleOf(dx + (tvx - vx) * time, dy + (tvy - vy) * time);
    const top = Math.max(game.physics.absoluteMaxSpeed, weapon.speed);
    if (
      weapon.tether /* which nothing slows */ ||
      hypot(vx + cos(aim) * weapon.speed, vy + sin(aim) * weapon.speed) <= top
    )
      return aim;
    // Our own speed on top of the shot's is more than anything can fly: it goes the same way, but only that fast.
    time = Math.min(timeToMeet(dx, dy, tvx, tvy, top, muzzle), longest);
    return aimAgainstDrift(dx + tvx * time, dy + tvy * time, vx, vy, weapon.speed);
  }

  /** Where to meet a rock to eat, when we are short of crew and can be there in a moment; null if there is none, or nothing to eat it with. */
  rockToEat(): Point | null {
    const w = this.world,
      s = this.ship,
      { maw } = s.cfg.gear ?? {};
    if (!maw || s.crewMax - s.crew < HUNGRY) return null;
    const speed = fetchSpeed(s);
    let best: Point | null = null,
      soonest = this.isFighting(this.visibleEnemy()) ? FETCH_TIME_FIGHTING : ROCK_TIME;
    for (const a of w.solidAsteroids()) {
      const time = Math.max(0, w.arena.distance(s, a) - s.r - a.r) / speed;
      if (a.carried || time > soonest) continue;
      const meet = { x: a.x, y: a.y };
      w.arena.shift(meet, a.vx * time, a.vy * time);
      if (!w.clearOfSolidBodies(meet, s.r + ROCK_ROOM)) continue;
      best = meet;
      soonest = time;
    }
    return best;
  }

  /** Is there the energy to throw this storm, and none of ours in flight? (Without the reserve that want() keeps, so that we are lined up by the time there is that too.) */
  canThrow(storm: ProjectileAbility): boolean {
    const s = this.ship;
    return s.energy >= storm.energyCost && !this.world.projectiles.some((p) => isOwn(p, s, storm));
  }

  /** Where to meet a power-up that is worth having and that we can get to first; null if there is none. */
  powerUpToFetch(): Point | null {
    for (const p of this.world.powerUps) {
      const meet = this.whereToFetch(p);
      if (meet) return meet;
    }
    return null;
  }

  private whereToFetch(p: PowerUp): Point | null {
    const w = this.world,
      s = this.ship;
    if (p.carried || !this.wantsPowerUp(p.what)) return null;
    const speed = fetchSpeed(s);
    let meet: Point = p,
      time = 0;
    // It moves while we fly: work out where it will be when we get there, then how long that takes.
    for (let i = 0; i < 3; i++) {
      time = w.arena.distance(s, meet) / speed;
      meet = this.onItsOrbit(p, time);
    }
    // Nobody can take it before it is all there: no use waiting beside it.
    if (time < (1 - p.presence) * w.game.powerUps.arrivalSeconds) return null;
    const enemy = this.visibleEnemy();
    if (time > Math.min(this.isFighting(enemy) ? FETCH_TIME_FIGHTING : FETCH_TIME, p.t)) return null;
    return enemy && w.arena.distance(enemy, p) / fetchSpeed(enemy) < time * FETCH_LOST_RACE ? null : meet;
  }

  wantsPowerUp(what: PowerUpKind): boolean {
    const s = this.ship;
    if (what.shieldSeconds || what.seconds) return true;
    if (what.crewShare && s.crewMax - s.crew >= s.cfg.crew * what.crewShare * FETCH_CREW_SHARE) return true;
    return !!what.energyShare && s.energy < s.cfg.energy.max * (1 - what.energyShare * FETCH_CREW_SHARE);
  }

  /** Where something circling the central body will be `seconds` from now. */
  onItsOrbit(p: Moving, seconds: number): Point {
    const { arena, centralBody } = this.world;
    const dx = arena.dx(centralBody, p),
      dy = arena.dy(centralBody, p),
      d = hypot(dx, dy);
    const turnRate = d > 0 ? (dx * p.vy - dy * p.vx) / (d * d) : 0; // radians a second
    return arena.pointFrom(centralBody, turned(angleOf(dx, dy), radians(turnRate * seconds)), d);
  }

  /** Priority 4: fly to where a power-up will be, or to the way out, against our drift. The guns still fire at whatever they happen to point at. */
  fetch(meet: Point, steer: Steering): void {
    const { arena } = this.world,
      s = this.ship;
    const dx = arena.dx(s, meet),
      dy = arena.dy(s, meet);
    const top = topSpeed(s);
    steer.heading = aimAgainstDrift(dx, dy, s.vx, s.vy, top);
    steer.thrust = speedToward(s.vx, s.vy, dx, dy, Math.max(hypot(dx, dy), 1)) < top * FETCH_TOP_SPEED;
  }

  /** Nobody to fight (or they're cloaked): cruise in a loose orbit round the central body. */
  cruise(sit: Situation, steer: Steering): void {
    const w = this.world;
    steer.heading = radians(angleOf(sit.bodyDx, sit.bodyDy) - QUARTER_TURN);
    const orbitSpeed = Math.sqrt(w.GM / Math.max(sit.bodyDistance, 1));
    steer.thrust = speedOf(this.ship) < orbitSpeed * CRUISE_ORBIT_SPEED;
  }

  /** Should we press (or keep holding) this ability's key right now? What decides that for each type of ability: src/ai/. */
  want(slot: Slot, sit: Situation): boolean {
    const s = this.ship;
    const ab = s.cfg[slot];
    if (!ab) return false;
    const { enemy } = sit;
    const other = s.cfg[slot === 'primary' ? 'secondary' : 'primary'];
    const affordable = this.canAfford(ab, slot === 'secondary' ? reserveFor(other, ab) : 0) && s.cd[slot] <= 0;
    const press: Press = { slot, other, affordable },
      rules = RULES[ab.type] as AbilityRules<Ability>;
    const first = rules.first?.(this, ab, sit, press);
    if (first !== undefined) return first;
    if (affordable && this.wouldBurnInJets(ab)) return false;
    if (this.wastedOnShield(slot, ab, sit)) return false;
    return (
      (enemy && this.isTransport(enemy) ? rules.atTransport?.(this, ab, press) : undefined) ??
      rules.want(this, ab, sit, press)
    );
  }

  /** Is there the energy for this, with so much left after it, or as much as the battery can hold? */
  private canAfford({ energyCost }: Ability, reserve: number): boolean {
    const { energy, cfg } = this.ship;
    return energy >= Math.max(energyCost, Math.min(energyCost + reserve, cfg.energy.max));
  }

  /** Would this only hit the enemy's shield? (AbilityRules.wasted) */
  wastedOnShield(slot: Slot, ab: Ability, sit: Situation): boolean {
    const w = this.world,
      s = this.ship,
      { enemy, target } = sit;
    if (!enemy || !target) return false;
    const guard = guardLeft(enemy);
    const passes = (ab.type === 'beam' || ab.type === 'channel') && lightPasses(enemy); // (its cloak is as good as a shield then)
    if (guard <= 0 && !passes) return false;
    const gap = Math.max(0, w.arena.distance(s, enemy) - s.r - enemy.r);
    return (
      (RULES[ab.type] as AbilityRules<Ability>).wasted?.(this, ab, sit, {
        slot,
        enemy,
        guard,
        gap,
        passes,
        aimed: target === enemy,
      }) ?? false
    );
  }

  /** Would what this launches appear in a firing ion jet, which burns it up? (A flare is past too soon to wait for.) */
  wouldBurnInJets(ab: Ability): boolean {
    const w = this.world,
      s = this.ship;
    if (!(ab.type === 'summon' || (ab.type === 'projectile' && ab.shootable))) return false;
    const reach = ab.type === 'projectile' && ab.orbit ? ab.orbit.radius : s.r;
    return w.hazards.some(
      (h) => h.type === 'jets' && h.phase === 'firing' && inHazardPath(w, h, s, reach, LAUNCH_ROOM),
    );
  }
}

/** Does a beam of this ship charge or sweep? It goes where the nose points, which fight() keeps on the enemy. (One that is held once it is charged can wait.) */
const beamNeedsNose = (s: Ship): boolean => (!!s.charging && !isHeldReady(s.charging)) || !!s.sweep;

/** A teleport to behind the enemy is no way to leave. */
function dontTeleportToEnemy(s: Ship, out: Input): void {
  for (const slot of SLOTS) {
    const ab = s.cfg[slot];
    if (ab?.type === 'teleport' && ab.destination === 'behindEnemy') out[slot] = false;
  }
}

/** Of two held abilities the primary's runs, so let go of it for a secondary that burns more. */
function preferStrongerBurn(s: Ship, out: Input): void {
  const { primary, secondary } = s.cfg;
  if (
    out.secondary &&
    primary?.type === 'channel' &&
    secondary?.type === 'channel' &&
    secondary.damagePerSecond > (primary.damagePerSecond || 0)
  )
    out.primary = false;
}

/** Something that nobody flies, as a ship without weapons for a pilot to fight. `someone` fills in the rest. */
function standIn(
  someone: Ship,
  { id, x, y, vx, vy, r, hp, maxHp }: Transport | Asteroid,
  side: Side,
  angle: Radians,
  maxSpeed: number,
): Ship {
  return {
    ...someone,
    ...AT_REST,
    id,
    x,
    y,
    vx,
    vy,
    r,
    angle,
    side,
    crew: hp,
    crewMax: maxHp,
    cfg: { ...someone.cfg, primary: undefined, secondary: undefined, maxSpeed, turnRate: degrees(0), radius: r },
  };
}

/** How far the weapon of this ship that reaches furthest does, or 0 if it has none. */
const longestReach = (s: Ship): number =>
  Math.max(
    0,
    ...SLOTS.map((slot) => s.cfg[slot])
      .filter(isWeapon)
      .map((ab) => abilityRange(s, ab)),
  );

/** How fast a ship gets along on its way to fetch something. */
const fetchSpeed = (s: Ship): number => Math.max(1, topSpeed(s) * FETCH_SPEED);

/** Does a person sit here? */
const isPerson = ({ human, computer }: Seat): boolean => !!human && !computer;

/** How far ahead this ship looks for a fall: the slower it turns, the further. */
const fallLookAhead = (s: Ship): number =>
  Math.min(FALL_LOOK_AHEAD + FALL_TURN / (s.cfg.turnRate * statMultiplier(s, 'turnMultiplier')), FALL_LOOK_AHEAD_MAX);

/** Which way the gun deck points, from the nose, that needs the least turning to bring it on to this aim: 0 for a weapon that fires ahead. */
function nearestGunDeck(weapon: Ability | undefined, aim: Radians, facing: Radians): Radians {
  if (weapon?.type !== 'projectile' || !weapon.sides?.length) return radians(0);
  const turn = (side: Degrees) => Math.abs(normAngle(aim - toRadians(side) - facing));
  return normAngle(toRadians(weapon.sides.reduce((a, b) => (turn(b) < turn(a) ? b : a))));
}

/** The energy to keep back for the main weapon when a special is used: for a shot and a half, unless the special is there to save us or changes how we fly and hit from then on. */
const reserveFor = (main: Ability | undefined, special: Ability): number =>
  isWeapon(main) && !isDefence(special) && special.type !== 'transform' ? shotCost(main) * RESERVE_SHOTS : 0;

/** How near the middle of it a ship comes to harm: by touching it, or a mine by setting it off, or by the blast once it is about to go off. */
function dangerRadius(a: Asteroid | Structure): number {
  if (a.kind !== 'mine') return a.r;
  return a.fuse > 0 ? a.spec.blast : a.spec.trigger;
}
