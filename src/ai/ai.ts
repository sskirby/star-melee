// A simple computer pilot. Each tick it looks at the world and returns the same
// input shape a keyboard player produces: { thrust, left, right, primary, secondary }.
//
// Priorities, in order: don't hit the central body, get out of the way of its
// flare or jets, don't hit an asteroid, fly to the way out if their side is leaving, or else
// fetch a power-up, then fight.
//
// When it uses each type of ability: src/ai/<type>.ts. What it sees coming: src/ai/threats.ts.

import { autoTargets } from '../sim/beam/targets.ts';
import { lureOf } from '../sim/ship/targets.ts';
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
} from '../config/types.ts';
import type { Asteroid, FlagshipState, SolidBody, Transport, Ward } from '../sim/world/entities.ts';
import type { Moving } from '../sim/space/motion.ts';
import { SLOTS } from '../config/abilities/index.ts';
import { goesAllRound } from '../config/abilities/projectile.ts';
import type { Seat } from '../sim/world/seats.ts';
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
import { whirledRocks } from '../sim/claw/cargo.ts';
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
import { shotLifetime } from '../sim/projectile/volley.ts';
import { cos, hypot, sin } from '../maths/trig.ts';
import type { Press, AbilityRules } from './rule.ts';
import { DEFAULT_PREFERRED_RANGE, type Steering, Situation, THRUST_CONE } from './situation.ts';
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
} from './weapons.ts';
import { chargeHeading } from './buff.ts';
import { canHold } from './channel.ts';
import { hasOwnLead } from './projectile.ts';
import { facingAfter } from './teleport.ts';
import { RULES } from './rules.ts';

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

/** Does a person sit here? */
const isPerson = ({ human, computer }: Seat): boolean => !!human && !computer;

/** A rock is nobody's. */
const NOBODY = -2;
/** Something that nobody flies, as a ship without weapons for a pilot to fight. `someone` fills in the rest. */
function standIn(
  someone: Ship,
  { id, x, y, vx, vy, r, hp, maxHp }: Transport | Asteroid,
  side: number,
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

export class AIPilot {
  world: World;
  /** The ship it flies: its player's next one, once that comes (takeNext). */
  ship: Ship;
  /** Its place in World.ships. */
  readonly seat: number;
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
    this.seat = world.ships.indexOf(ship);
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
      const whirls = this.world.projectiles.some((p) => p.alive && p.whirl && p.owner === this.ship);
      this.thinkTimer = this.cfg.reactionTime * this.level.reactionTimeMultiplier * (whirls ? WHIRL_REACTION : 1);
      this.aimError = toRadians(times(this.cfg.aimErrorDegrees, (this.rng() * 2 - 1) * this.level.aimErrorMultiplier));
      this.decision = this.think();
    }
    return this.decision;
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

  /**
   * May it press this button now? While it holds its fire, only to get away from something it is about to hit, or to see
   * through what it has begun: a shot or beam it holds (letting go would fire it), a ram (wantBuff steers it) rocks on its claw or a way back (letting them fly and taking it are free).
   */
  mayUse(slot: Slot, sit: Situation): boolean {
    const s = this.ship,
      ab = s.cfg[slot];
    return (
      !this.holdingFire ||
      (sit.danger && ESCAPES.has(ab?.type)) ||
      s.heldShot[slot] ||
      s.holdCharge?.slot === slot ||
      (s.charging?.slot === slot && s.charging.ab.firesOnRelease) ||
      (ab?.type === 'buff' && !!ab.ramDamage && s.buff?.ab === ab) ||
      (ab?.type === 'projectile' && !!ab.tether && whirledRocks(this.world, s, ab).length > 0) ||
      (ab?.type === 'teleport' && !!wayBackOf(this.world, s, ab))
    );
  }

  think(): Input {
    const w = this.world,
      s = this.ship;
    const out: Input = { thrust: false, left: false, right: false, primary: false, secondary: false };
    if (!s.alive) return out;

    const ward = w.wards.find((one) => one.side === s.side),
      rock = ward ? this.rockToStop() : null;
    const enemy = this.thief() ?? this.transportToStop() ?? rock ?? this.visibleEnemy();
    const sit = new Situation(enemy);
    this.watch(sit, w.centralBody);
    const steer: Steering = { heading: null, thrust: false };

    const wayOut = s.side === w.leaving ? wayOutOf(w, s.side) : undefined;
    const wreck = wayOut ? null : this.wreckToFetch(),
      haul = wayOut || wreck ? null : this.haulTo();
    if (!wayOut && !haul) sit.fetch = wreck ?? this.powerUpToFetch() ?? this.rockToEat();
    this.avoidCentralBody(sit, steer);
    if (!sit.danger) this.avoidSingularities(sit, steer);
    if (!sit.danger) this.avoidHazards(sit, steer);
    if (!sit.danger) this.avoidPlatformBeams(sit, steer);
    const atRock = !sit.danger && !s.flagship /* (too big to mind them) */ && this.avoidAsteroids(sit, steer);
    if (isBehindEscorts(s)) {
      if (!sit.danger) this.cruise(sit, steer);
    } // (it leaves the fight to them)
    else if (enemy) this.fight(sit, steer, enemy);
    else if (!sit.danger) this.cruise(sit, steer);
    // (Not while a beam charges or sweeps: it goes where the nose points, which fight() keeps on the enemy. One that is held once it is charged can wait.)
    const goal = wayOut ?? haul ?? sit.fetch;
    if (goal && !sit.danger && !(s.charging && !isHeldReady(s.charging)) && !s.sweep) {
      this.fetch(goal, steer);
      this.gunFirst = false;
    } else if (!goal && !sit.danger && ward) this.standBy(ward, rock, sit, steer);

    // (A beam that fires on release is let go at a rock once it is charged.)
    out.primary = atRock
      ? !(s.charging?.slot === 'primary' && isHeldReady(s.charging))
      : this.mayUse('primary', sit) && this.want('primary', sit);
    out.secondary = this.mayUse('secondary', sit) && this.want('secondary', sit);
    // (A jump to behind the enemy is no way to leave.)
    if (wayOut && !sit.danger)
      for (const slot of SLOTS) {
        const ab = s.cfg[slot];
        if (ab?.type === 'teleport' && ab.destination === 'behindEnemy') out[slot] = false;
      }
    // Of two held abilities the primary's runs, so let go of it for a secondary that burns more.
    if (
      out.secondary &&
      s.cfg.primary?.type === 'channel' &&
      s.cfg.secondary?.type === 'channel' &&
      s.cfg.secondary.damagePerSecond > (s.cfg.primary.damagePerSecond || 0)
    )
      out.primary = false;
    if (s.flagship && enemy) this.flyFlagship(s.flagship, sit, steer, enemy);
    if (sit.thrustOverride) steer.thrust = true;
    if (sit.ramHeading !== null && !wayOut && !sit.fromBody()) steer.heading = sit.ramHeading; // unless we'd ram the central body or a singularity

    // A fold keeps our facing and drift: from the moment we press it, turn the way the enemy will face, and catch up with them that way.
    const goesBack =
      !!s.spool?.back ||
      SLOTS.some((slot) => {
        const ab = s.cfg[slot];
        return out[slot] && ab?.type === 'teleport' && !!wayBackOf(w, s, ab);
      });
    const fold = goesBack
      ? null
      : (s.spool?.ab ?? SLOTS.map((slot) => (out[slot] ? s.cfg[slot] : null)).find((ab) => ab?.type === 'teleport'));
    if (fold?.destination === 'behindEnemy' && enemy && !sit.danger) {
      const facing = (steer.heading = facingAfter(enemy, s.spool?.t ?? fold.spoolTime));
      const speedThatWay = (e: Moving) => speedToward(e.vx, e.vy, cos(facing), sin(facing), 1);
      steer.thrust = speedThatWay(s) < speedThatWay(enemy); // (any faster, and we'd fly into their back)
    }

    if (steer.heading !== null) {
      const turn = normAngle(steer.heading - s.angle);
      if (turn > STEERING_DEAD_ZONE) out.left = true;
      else if (turn < -STEERING_DEAD_ZONE) out.right = true;
      out.thrust = steer.thrust && within(turn, THRUST_CONE);
      // Don't burn our own way into a fall that a slow turn or a weak engine couldn't get us out of.
      if (out.thrust && !sit.danger && !sit.thrustOverride && this.fallsIn(PURSUIT_BURN)) out.thrust = false;
    }
    this.inDanger = sit.danger;
    return out;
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
      far = (from: Point, { rock }: Incoming) => w.arena.distance(from, rock),
      others = w.ships.filter((one) => one !== s && one.alive && one.side === s.side);
    const next = rocks.find((one) => !others.some((o) => far(o, one) < far(s, one))) ?? rocks[0];
    return next ? standIn(s, next.rock, NOBODY, courseOf(next.rock), speedOf(next.rock)) : null;
  }

  /**
   * Keep near the ship that we protect, on the side that the rock comes from, rather than fly out to meet it: it would be past us
   * before we had turned round. Once it is in range, all that counts is to hit it.
   */
  standBy(ward: Ward, rock: Ship | null, sit: Situation, steer: Steering): void {
    const s = this.ship,
      { arena } = this.world,
      guns = SLOTS.map((slot) => s.cfg[slot])
        .filter(isWeapon)
        .map((ab) => abilityRange(s, ab));
    if (rock && sit.distance < Math.max(0, ...guns) + rock.r) {
      steer.thrust &&= sit.distance > sit.preferredRange;
      return;
    }
    const post = rock ? arena.pointFrom(ward, arena.bearing(ward, rock), ward.r + POST_ROOM) : ward,
      dx = arena.dx(s, post),
      dy = arena.dy(s, post);
    const far = hypot(dx, dy),
      pace = Math.min(1, (POST_PACE * Math.max(0, far - POST_SLACK)) / Math.max(far, 1)),
      top = s.cfg.maxSpeed * statMultiplier(s, 'maxSpeedMultiplier') * FETCH_TOP_SPEED;
    const least = Math.min(1, top / Math.max(far * pace, 1)) * pace,
      vx = dx * least - s.vx,
      vy = dy * least - s.vy;
    if (hypot(vx, vy) > POST_DRIFT) {
      steer.heading = angleOf(vx, vy);
      steer.thrust = true;
    } else steer.thrust = false; // (its nose is on the rock)
  }

  /** The enemy that has the wreck on its line, if we can see it: that one before any other. */
  thief(): Ship | null {
    const w = this.world,
      [tower] = w.hulks.flatMap((h) => towerOf(w, h) ?? []);
    return tower && tower.side !== this.ship.side && this.sees(tower) ? tower : null;
  }

  /** Where to meet the wreck that nobody has on a line, if our side has a gate for it and nobody nearer of our side will: a computer always does, a person may be busy with something else. */
  wreckToFetch(): Point | null {
    const w = this.world,
      s = this.ship,
      far = (one: Point) => w.arena.distance(one, h),
      h = w.hulks.find((one) => one.by === null)!;
    if (
      !h ||
      w.endTimer !== null ||
      !goalOf(w, s.side) ||
      w.ships.some(
        (one) =>
          one !== s &&
          one.alive &&
          one.side === s.side &&
          far(one) < far(s) &&
          (!isPerson(w.seats[one.player]) || this.goesFor(one, h)),
      )
    )
      return null;
    const time = far(s) / Math.max(1, s.cfg.maxSpeed * statMultiplier(s, 'maxSpeedMultiplier') * FETCH_SPEED);
    return time < WRECK_LOOK_AHEAD ? this.onItsOrbit(h, time) : h;
  }

  /** Does this partner go for the wreck, as far as we can tell? */
  private goesFor(partner: Ship, wreck: Point): boolean {
    const { arena } = this.world;
    return (
      arena.distance(partner, wreck) < PARTNER_AT_WRECK ||
      (speedOf(partner) > partner.cfg.maxSpeed * statMultiplier(partner, 'maxSpeedMultiplier') * PARTNER_SPEED &&
        within(normAngle(courseOf(partner) - arena.bearing(partner, wreck)), PARTNER_COURSE))
    );
  }

  /** With the wreck behind us: where to fly so that it goes through our gate, a line's length past that. */
  haulTo(): Point | null {
    const w = this.world,
      h = w.hulks.find((one) => one.by === this.ship.id),
      gate = h && goalOf(w, this.ship.side);
    if (!gate) return null;
    const { arena, centralBody: body } = w,
      toGate = arena.bearing(h, gate),
      d = arena.distance(h, gate);
    const passes = (by: Point & { r: number }, way = toGate, far = d) =>
      arena.distanceToSegment(by, h, cos(way) * far, sin(way) * far) - by.r - h.r;
    // (The others have it if it goes through their gate. It may drift there by itself, or the short way home leads round the edge and right through: pull it aside, on the side it is on.)
    const theirs = w.gates.find((g) => g.goal && g !== gate),
      drift = courseOf(h),
      coming = speedOf(h) * GATE_LOOK_AHEAD,
      aside = (way: Radians) =>
        turned(way, normAngle(arena.bearing(h, theirs!) - way) < 0 ? QUARTER_TURN : times(QUARTER_TURN, -1));
    if (theirs && passes(gate, drift, coming) > -h.r && passes(theirs, drift, coming) < GATE_CLEARANCE)
      return arena.pointFrom(h, aside(drift), theirs.r + h.r + 2 * GATE_CLEARANCE);
    if (theirs && passes(theirs) < GATE_CLEARANCE)
      return arena.pointFrom(theirs, aside(toGate), theirs.r + h.r + 2 * GATE_CLEARANCE);
    if (passes(body) > WRECK_CLEARANCE) {
      // (Against what would carry it past, as a wreck is slow to turn from its course.)
      const past = speedOf(h) * sin(radians(drift - toGate)) * Math.min(d / Math.max(speedOf(h), 1), HOME_LOOK_AHEAD);
      return arena.pointFrom(arena.pointFrom(gate, toGate, h.length), turned(toGate, QUARTER_TURN), -past);
    }
    // (With the central body in the way: round it, on the side it is on already.)
    const at = arena.bearing(body, h),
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
    const s = this.ship;
    const { bodyDx, bodyDy, bodyDistance, bodySafeDistance } = sit;
    const approach = speedToward(s.vx, s.vy, bodyDx, bodyDy, bodyDistance);
    // (A power-up orbits close in: on the way to it, only a real fall is one too many.)
    const timeToSurface = approach > 0 && !sit.fetch ? (bodyDistance - bodySafeDistance) / approach : Infinity;
    if (
      !(
        bodyDistance < bodySafeDistance ||
        timeToSurface < this.cfg.lookAheadTime ||
        this.fallsInto() === this.world.centralBody
      )
    )
      return;
    this.leave(sit, steer);
  }

  /** How far to keep from the middle of this body. */
  safeDistance(body: SolidBody): number {
    return (
      Math.max(body.r, body.kind === 'well' ? 0 : this.world.theme.centralBody.radius) +
      hullReach(this.ship) +
      this.cfg.centralBodySafetyMargin * (body.kind === 'well' ? 1 : this.world.theme.centralBody.densityMultiplier)
    );
  }

  /** This is the body to keep clear of. */
  watch(sit: Situation, body: SolidBody): void {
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
    this.watch(sit, hole);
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
      room = hullReach(s) + FALL_CLEARANCE;
    const lookAhead = Math.min(
      FALL_LOOK_AHEAD + FALL_TURN / (s.cfg.turnRate * statMultiplier(s, 'turnMultiplier')),
      FALL_LOOK_AHEAD_MAX,
    );
    // (less, with a wreck on the line)
    const push = shareOfPush(w, s),
      wreck = w.hulks.find((h) => h.by === s.id);
    // (Once the line pulls, both go on at the speed that they have together.)
    const share = (own: number, its: number) => own * push + its * (1 - push),
      speeds = [{ vx: s.vx, vy: s.vy }, ...(wreck ? [{ vx: share(s.vx, wreck.vx), vy: share(s.vy, wreck.vy) }] : [])];
    for (const v of speeds) {
      const hit = this.comesDown({ x: from.x, y: from.y, ...v }, solid, room, lookAhead, burnFor, push);
      if (hit) return hit;
    }
    return null;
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
      flyOn(w, ghost, !weightless, FALL_FORECAST_STEP);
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
      const distance = w.arena.distance(h, s);
      if (h.type === 'flare' && h.phase === 'firing') {
        if (h.front - w.game.centralBody.solarFlares!.thickness > distance + s.r) continue;
        sit.flareArriving = distance - s.r - h.front < FLARE_SHIELD_DISTANCE;
      }
      sit.danger = sit.hazard = true;
      // Across the path, toward whichever side of its centre line we are on already.
      const dx = w.arena.dx(h, s),
        dy = w.arena.dy(h, s);
      const leftOfLine = dy * cos(h.angle) - dx * sin(h.angle) > 0;
      steer.heading = turned(h.angle, leftOfLine ? QUARTER_TURN : times(QUARTER_TURN, -1));
      steer.thrust = true;
      return;
    }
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
    const dx = w.arena.dx(p, s),
      dy = w.arena.dy(p, s),
      leftOfLine = dy * cos(p.angle) - dx * sin(p.angle) > 0;
    steer.heading = turned(p.angle, leftOfLine ? QUARTER_TURN : times(QUARTER_TURN, -1));
    steer.thrust = true;
  }

  /**
   * Priority 3: turn aside from an asteroid, a platform or a transport we would hit, or a mine that we would set off, within the look-ahead
   * time. Returns whether to fire the main weapon at it.
   */
  avoidAsteroids(sit: Situation, steer: Steering): boolean {
    const w = this.world,
      s = this.ship;
    for (const a of [...w.solidAsteroids(), ...structures(w)]) {
      if (a.kind === 'asteroid' && a.held) continue; // on a claw: it bumps into nothing
      const dx = w.arena.dx(s, a),
        dy = w.arena.dy(s, a);
      const rvx = a.vx - s.vx,
        rvy = a.vy - s.vy;
      const t = timeOfClosestApproach(dx, dy, rvx, rvy);
      if (t < 0 || t > (a.kind === 'mine' ? MINE_LOOK_AHEAD : ASTEROID_LOOK_AHEAD)) continue;
      const reach = a.kind !== 'mine' ? a.r : a.fuse > 0 ? a.spec.blast : a.spec.trigger;
      if (!(separationAfter(dx, dy, rvx, rvy, t) < reach + s.r + ASTEROID_CLEARANCE)) continue;
      if (a.kind === 'asteroid' && bites(w, s, a)) continue; // (it does us good)
      sit.danger = sit.asteroid = true;
      const toAsteroid = angleOf(dx, dy),
        ahead = within(normAngle(toAsteroid - s.angle), ASTEROID_SHOT_ANGLE);
      if (a.kind === 'mine') {
        // Shoot it from outside its blast if there is time. Otherwise go round it, on the side that we would pass it on already.
        // (A beam that aims itself reaches it only from its range, and goes for shots, drones and ships in range first, even a shielded one, and for a nearer mine.)
        const gun = s.cfg.primary,
          laser = gun?.type === 'beam' && gun.autoAim ? gun : null;
        const reaches = !laser || hypot(dx, dy) - a.r <= laser.range,
          first = laser && autoTargets(w, s, laser).find((other) => other.kind !== 'asteroid'),
          busy = !!first && first !== a;
        const shoot =
          shootsAhead(gun) &&
          s.energy >= gun.energyCost &&
          hypot(dx, dy) > a.spec.blast + s.r &&
          t > MINE_SHOOT_TIME &&
          !busy;
        steer.heading = shoot
          ? toAsteroid
          : turned(toAsteroid, dx * rvy - dy * rvx > 0 ? times(QUARTER_TURN, -1) : QUARTER_TURN);
        steer.thrust = !shoot;
        return shoot && ahead && reaches;
      }
      steer.heading = turned(toAsteroid, QUARTER_TURN);
      steer.thrust = true;
      // (Lasers that aim themselves aren't fired for a platform that is nobody's: see wantBeam in ai/beam.ts. Those for a rock may hit one too.)
      const spared = a.kind === 'platform' && isNeutral(a) && s.cfg.primary?.type === 'beam' && s.cfg.primary.autoAim;
      return !(a.kind !== 'asteroid' && a.side === s.side) && !spared && ahead && shootsAhead(s.cfg.primary);
    }
    return false;
  }

  /**
   * Priority 5: work out where to aim, and (unless we are busy avoiding
   * something) turn there and keep to our preferred range.
   */
  fight(sit: Situation, steer: Steering, enemy: Ship): void {
    const w = this.world,
      s = this.ship,
      c = s.cfg;
    // A decoy that looks closer than the real ship draws our aim.
    const lure = lureOf(w, s);
    const target = lure?.kind === 'drone' ? lure : enemy;
    const dx = w.arena.dx(s, target),
      dy = w.arena.dy(s, target);
    const distance = hypot(dx, dy);
    // A beam that is charging goes off where the nose points when it's ready, so aim that and not the main gun.
    // A held beam goes straight ahead (or nearly), and burns only what it touches: with the enemy in its range (and the energy for it), aim that.
    const burn = [c.primary, c.secondary].find(burns);
    // A main gun that goes all round needs no aim, so the nose is for the special, if that is a weapon.
    const gun =
      isWeapon(c.primary) && !(c.primary.type === 'projectile' && goesAllRound(c.primary) && isWeapon(c.secondary))
        ? c.primary
        : c.secondary;
    const weapon = s.charging?.ab ?? (burn && canHold(this, burn) && distance < burn.range + target.r ? burn : gun);

    let aim = this.leadFor(weapon, target);
    let gunAngle = radians(0); // which way what we aim points, from the nose
    if (weapon?.type === 'projectile' && weapon.sides?.length) {
      // Broadsides: turn whichever gun deck needs the least turning toward the target.
      const turn = (side: Degrees) => Math.abs(normAngle(aim - toRadians(side) - s.angle));
      gunAngle = normAngle(toRadians(weapon.sides.reduce((a, b) => (turn(b) < turn(a) ? b : a))));
      aim = radians(aim - gunAngle);
    }
    const storm = stormOf(s);
    if (storm && storm !== weapon) {
      const throwAt = this.leadFor(storm, target);
      sit.stormOff = normAngle(throwAt - s.angle);
      // Beyond the reach of its main gun, it aims the storm instead, when it can throw one.
      if (!s.charging && distance > abilityRange(s, weapon) + target.r && this.canThrow(storm)) {
        aim = throwAt;
        gunAngle = radians(0);
      }
    }
    // So does a level that leads exactly with any second gun that reaches further.
    const second = c.secondary;
    if (
      second !== weapon &&
      hasOwnLead(this, second) &&
      !s.charging &&
      s.energy >= second.energyCost &&
      distance > abilityRange(s, weapon) + target.r &&
      distance < abilityRange(s, second) + target.r
    ) {
      aim = this.leadFor(second, target);
      gunAngle = radians(0);
    }
    sit.target = target;
    sit.distance = distance;
    sit.aimOff = normAngle(aim - s.angle);
    sit.noseOff = normAngle(angleOf(dx, dy) - s.angle);
    const preferred = (sit.preferredRange = c.ai?.preferredRange ?? DEFAULT_PREFERRED_RANGE);
    const closingSpeed = (sit.closingSpeed = speedToward(s.vx, s.vy, dx, dy, Math.max(distance, 1)));
    if (sit.danger) {
      this.gunFirst = false;
      return;
    }

    steer.heading = aim;
    let linedUp = sit.aimedWithin(CLOSE_IN_AIM);
    // Burning with a gun that points backwards aimed at them would take us away: fly there nose first, and turn round in time to arrive gun first.
    // (not a broadside, at a quarter turn)
    if (Math.abs(gunAngle) > QUARTER_TURN) {
      const turnRate = toRadians(times(c.turnRate, statMultiplier(s, 'turnMultiplier')));
      const turnTime = turnRate > 0 ? Math.abs(gunAngle) / turnRate : 0; // (a modded ship may not turn at all)
      const nearing = speedToward(s.vx - target.vx, s.vy - target.vy, dx, dy, Math.max(distance, 1));
      // (Once begun, it turns the gun nearly to them before it thinks again: its own burn brings that moment nearer, so it would swing to and fro.)
      this.gunFirst =
        (this.gunFirst && turnRate > 0 && !linedUp) || distance <= preferred + (nearing > 0 ? nearing * turnTime : 0);
      if (!this.gunFirst) steer.heading = this.leadFor(undefined, target);
      linedUp = !this.gunFirst && within(sit.noseOff, CLOSE_IN_AIM);
    }
    // A broadside burns along its nose, across the line to them, which is a dodge in range but no way to get there: beyond the reach of its guns it leans in.
    // (Not from where it stops firing, a hull's radius nearer: it wins fewer fights that way.)
    else if (gunAngle !== 0 && distance > abilityRange(s, weapon) + target.r) {
      const lean = normAngle(sit.noseOff - sit.aimOff); // how much nearer the enemy than broadside-on our nose could point
      steer.heading = turned(aim, radians(clamp(lean, -BROADSIDE_LEAN, BROADSIDE_LEAN)));
      linedUp = within(normAngle(steer.heading - s.angle), CLOSE_IN_AIM);
    }
    if (distance > preferred && linedUp && closingSpeed < c.maxSpeed * CLOSE_IN_SPEED) steer.thrust = true;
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
      const flightTime = Math.min(hypot(aimX, aimY) / weapon.speed, shotLifetime(s, weapon));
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
      longest = shotLifetime(s, weapon) || Infinity;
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
    const enemy = this.visibleEnemy(),
      fighting =
        !!enemy &&
        w.arena.distance(s, enemy) < (s.cfg.ai?.preferredRange ?? DEFAULT_PREFERRED_RANGE) * FETCH_ENEMY_RANGES;
    const speed = Math.max(1, s.cfg.maxSpeed * statMultiplier(s, 'maxSpeedMultiplier') * FETCH_SPEED);
    let best: Point | null = null,
      soonest = fighting ? FETCH_TIME_FIGHTING : ROCK_TIME;
    for (const a of w.solidAsteroids()) {
      const time = Math.max(0, w.arena.distance(s, a) - s.r - a.r) / speed;
      if (a.held || time > soonest) continue;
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
    if (p.held || !this.wantsPowerUp(p.what)) return null;
    const speed = Math.max(1, s.cfg.maxSpeed * statMultiplier(s, 'maxSpeedMultiplier') * FETCH_SPEED);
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
    const fighting =
      !!enemy &&
      w.arena.distance(s, enemy) < (s.cfg.ai?.preferredRange ?? DEFAULT_PREFERRED_RANGE) * FETCH_ENEMY_RANGES;
    if (time > Math.min(fighting ? FETCH_TIME_FIGHTING : FETCH_TIME, p.t)) return null;
    if (
      enemy &&
      w.arena.distance(enemy, p) /
        Math.max(1, enemy.cfg.maxSpeed * statMultiplier(enemy, 'maxSpeedMultiplier') * FETCH_SPEED) <
        time * FETCH_LOST_RACE
    )
      return null;
    return meet;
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
    const topSpeed = s.cfg.maxSpeed * statMultiplier(s, 'maxSpeedMultiplier');
    steer.heading = aimAgainstDrift(dx, dy, s.vx, s.vy, topSpeed);
    steer.thrust = speedToward(s.vx, s.vy, dx, dy, Math.max(hypot(dx, dy), 1)) < topSpeed * FETCH_TOP_SPEED;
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
    // A second ability leaves enough energy for a shot and a half of the main weapon, or as much as the battery can hold, unless it is there to save us
    // or changes how we fly and hit from then on.
    const reserve =
      slot === 'secondary' && isWeapon(other) && !isDefence(ab) && ab.type !== 'transform'
        ? shotCost(other) * RESERVE_SHOTS
        : 0;
    const affordable =
      s.energy >= Math.max(ab.energyCost, Math.min(ab.energyCost + reserve, s.cfg.energy.max)) && s.cd[slot] <= 0;
    const press: Press = { slot, other, affordable },
      rules = RULES[ab.type] as AbilityRules<Ability>;
    const first = rules.first?.(this, ab, sit, press);
    if (first !== undefined) return first;
    if (affordable && this.burnsAtOnce(ab)) return false;
    if (this.wastedOnShield(slot, ab, sit)) return false;
    return (
      (enemy && this.isTransport(enemy) ? rules.atTransport?.(this, ab, press) : undefined) ??
      rules.want(this, ab, sit, press)
    );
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
  burnsAtOnce(ab: Ability): boolean {
    const w = this.world,
      s = this.ship;
    if (!(ab.type === 'summon' || (ab.type === 'projectile' && ab.shootable))) return false;
    const reach = ab.type === 'projectile' && ab.orbit ? ab.orbit.radius : s.r;
    return w.hazards.some(
      (h) => h.type === 'jets' && h.phase === 'firing' && inHazardPath(w, h, s, reach, LAUNCH_ROOM),
    );
  }
}
