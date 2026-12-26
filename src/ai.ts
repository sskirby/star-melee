// A simple computer pilot. Each tick it looks at the world and returns the same
// input shape a keyboard player produces: { thrust, left, right, primary, secondary }.
//
// Priorities, in order: don't hit the central body, get out of the way of its
// flare or jets, don't hit an asteroid, fly to the way out if their side is leaving, or else
// fetch a power-up, then fight.

import { clamp, type Rng } from './util.ts';
import { angleOf, angularRadius, degrees, fromDegrees, HALF_TURN, normAngle, QUARTER_TURN, radians, turned, times, toRadians, within, type Degrees, type Radians } from './angles.ts';
import type { World, Ship, Point, PowerUp, Projectile, Target } from './sim.ts';
import type { Ability, AbilityType, AreaAbility, BeamAbility, BlinkAbility, BuffAbility, ChannelAbility, GameConfig, Input, PowerUpKind, ProjectileAbility, SkillLevel, Slot, SummonAbility, TeleportAbility } from './types.ts';
import type { Asteroid, FlagshipState, Moving, SolidBody, Transport, Ward } from './entities.ts';
import { abilityOfType, SLOTS } from './abilities/index.ts';
import { goesAllRound, proximityOf } from './abilities/projectile.ts';
import { skillLevel, type Skill } from './skill.ts';
import { beamReach } from './beam-shape.ts';
import { aimAgainstDrift, courseOf, separationAfter, speedOf, speedToward, timeOfClosestApproach } from './motion.ts';
import { canRecall, foldSpot, isPowered } from './sim/abilities.ts';
import { EMPTY_INPUT, isLoose, isOwn } from './sim/common.ts';
import { arcGap, arcsOnTo, behindBody, inRange, lightPasses, stopsOnBody, trackedTarget } from './sim/beams.ts';
import { letGoShare, whirledRocks } from './sim/claw.ts';
import { chasesDecoys } from './sim/drones.ts';
import { shipsToCome } from './sim/gates.ts';
import { hullReach, isBehindEscorts, isInNoseLine } from './sim/flagship.ts';
import { isAimedAt, structures } from './sim/platforms.ts';
import { wayOutOf } from './sim/way-out.ts';
import { goalOf, shareOfPush, towerOf } from './sim/tug.ts';
import { incoming, type Incoming } from './sim/ward.ts';
import { paceOf, wallDist, wayBackOf } from './sim/fields.ts';
import { bites } from './sim/gear.ts';
import type { TearConfig } from './abilities/maneuver.ts';
import { Ray } from './ray.ts';
import { isGuarded } from './sim/damage.ts';
import { sparesOwnerYet } from './sim/projectiles.ts';
import { inHazardPath } from './sim/hazards.ts';
import { burnEngine, flyOn, shotLifetime, statMultiplier } from './sim/ships.ts';
import { cos, hypot, sin } from './trig.ts';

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
/** A shot that would pass this close to our hull still counts as about to hit: neither of us flies perfectly straight. */
const NEAR_MISS_MARGIN = 12;
/** A pilot that uses only a share of its energy (an easy one) holds its fire after spending this much of a full battery more than that share. */
const BURST_ENERGY = 0.25;
/** ...and never owes more than this much of one, so that it is back before long, even after a shot that takes the whole battery (which then uses more than its share). */
const MOST_OWED = 0.5;
/** Fighters are called back when a missile or an enemy drone comes this near their mothership, and sent out again when none is within the second. */
const GUARD_STARTS = 450;
const GUARD_ENDS = 700;
/** What it may use even then, to get away from the central body, its flares and jets, or an asteroid. Not against enemy fire: that it doesn't defend itself is part of being easy. */
const ESCAPES: ReadonlySet<AbilityType | undefined> = new Set<AbilityType>(['shield', 'blink', 'teleport', 'rewind', 'buff', 'maneuver']);
/** Fighting distance for a ship whose config doesn't give one. */
const DEFAULT_PREFERRED_RANGE = 250;
/** Close in only while pointing this near the aim, and slower than this share of top speed. */
const CLOSE_IN_AIM = fromDegrees(40);
const CLOSE_IN_SPEED = 0.7;
/** How far a ship with its guns at its sides turns its nose in from broadside-on while they can't reach: more costs it fights, as it takes longer to bring them round. */
const BROADSIDE_LEAN = fromDegrees(30);
/** Reverse course (a flip that keeps the nose) when closing faster than this share of top speed... */
const REVERSE_SPEED = 0.6;
/** ...while already nearer than this share of our preferred range... */
const REVERSE_TOO_CLOSE = 0.6;
/** ...or when falling toward the central body inside this share of the safe distance. */
const REVERSE_FALL_SHARE = 0.8;
/** A pilot turns back and leaves a tear when it is nearer to the enemy than this many times the tear's radius, and flies at it at this speed at least. */
const TEAR_REACH = 4;
const TEAR_CLOSING_SPEED = 60;
/** Start holding an ability (web, tractor, held beam, light wall) with more energy than this, and then hold on until the battery is dry. */
const HOLD_START_ENERGY = 4;
/** Web an enemy only while its nose is turned this far from us: slowing one that faces us only steadies its aim. */
const WEB_FACING_AWAY = fromDegrees(70);
/** Web one that is further off than we like to fight only with the energy for this many shots of the main weapon to spare. */
const WEB_SHOTS_TO_SPARE = 3;
/** ...and hold it until only that of so many is left, or the web would flicker. */
const WEB_SHOTS_TO_KEEP = 2;
/** Don't fold in behind an enemy until this long after the start, to give a person time to look up before the first hit. */
const FOLD_HOLD_BACK = 3;
/** Jump to an enemy only from beyond this distance (or well beyond where the jump would land us, if that is further): nearer, we may as well fly. */
const FOLD_MIN_DISTANCE = 500;
/** ...and with energy left over for this many shots of the main weapon once there. */
const FOLD_SHOTS_TO_SPARE = 2;
/** ...and only if this many seconds after landing... */
const FOLD_DRIFT_TIME = 1;
/** ...our drift would still have us within this many times the distance we like to fight at (or the jump's own distance, if longer), without hitting them on the way. */
const FOLD_DRIFT_RANGES = 1.5;
/** ...and only if we can line up with the enemy's heading, which is where our nose must point to have them ahead of us, to this near while the drive spools up. */
const FOLD_AIM = fromDegrees(12);
/** Turn a single shot around only with this share of the battery full; two are always worth it. */
const EFFECTOR_SPARE_ENERGY = 0.6;
/** How many shots an enemy drone near us is worth, to an effector or any other area that clears the space around us: it keeps coming back. */
const DRONE_THREAT = 2;
/** Set such an area off when at least this many threats are inside the area. */
const AREA_THREATS = 2;
/** It throws the knives that circle it at an enemy out of their reach once it has this many... */
const KNIVES_TO_THROW = 5;
/** ...and the enemy is within this share of how far they can fly. */
const KNIFE_REACH = 0.6;
/** It does so only with this share of its battery full, as it has to make new ones after that. */
const KNIFE_ENERGY = 0.85;
/** With no enemy in range, it sets off its charge beside itself for a shot or drone within this share of what that clears. */
const FLAK_SHARE = 0.7;
/** Set off an area that disables the enemy's ship once it is inside this share of the radius, so that it doesn't slip out... */
const AREA_STATUS_REACH = 0.9;
/** ...and one that pushes the enemy away only from nearer still, where the push is worth its energy. */
const AREA_PUSH_REACH = 0.8;
/** A second ability leaves energy for this many shots of the main weapon. */
const RESERVE_SHOTS = 1.5;
/** A launch of boarders that takes more than this share of a full crew costs a ship more than it can win. */
const BIG_LAUNCH = 0.25;
/** ...and for a held beam, a burn of this many seconds counts as a shot. */
const SHORT_BURN = 0.5;
/** Defend ourselves when a shot is this many seconds from hitting: a shield or a stroke of improbability first... */
const SHIELD_WARNING = 0.3;
/** ...beams that shoot down every shot in range at once as late, so that they catch more of them... */
const EVERY_SHOT_WARNING = 0.3;
/** ...a jump out of its way (or back in time) at the last moment, which is all it needs... */
const JUMP_WARNING = 0.2;
/** ...and an evasive buff sooner, since a shot may still get through it. */
const EVADE_WARNING = 0.4;
/** The enemy's beam is a threat when its nose is this near to pointing at us (or further off, if the beam sweeps or aims itself)... */
const BEAM_THREAT_AIM = fromDegrees(10);
/** ...and it is firing or charging already, or has the energy to and is ready within this many seconds. */
const BEAM_THREAT_TIME = 0.05;
/** One that its pilot lets go of may come at any moment once it is charged: it is a threat from this long before. */
const HELD_BEAM_WARNING = 0.15;
/** Dive through an enemy only when dead on for this share of its radius, not just its edge. */
const DIVE_TARGET_SHARE = 0.8;
/** Blink away from the central body when pointing this near to straight away from it. */
const BLINK_ESCAPE_CONE = fromDegrees(60);
/** Blink to close in when the enemy is this much further off than the jump, so that we don't land on top of it... */
const BLINK_CLOSE_IN_ROOM = 120;
/** ...and we are pointing this near the aim. */
const BLINK_CLOSE_IN_AIM = fromDegrees(10);
/** Teleport away once inside this share of the central body's safe distance: later than turning away, which may still work and is free... */
const TELEPORT_FALL_SHARE = 0.7;
/** ...or when down to this share of our crew with the enemy this close. */
const TELEPORT_LOW_CREW = 0.35;
const TELEPORT_ENEMY_DISTANCE = 320;
/** Rewind out of a fall inside this share of the safe distance. */
const REWIND_FALL_SHARE = 0.8;
/** All that a ship can be up to, and a transport never is. */
const AT_REST = {
  alive: true, shield: 0, invuln: 0, arriving: 0, cloak: 0, buff: null, boost: null, charging: null, sweep: null, spool: null, channel: null, tether: null, holdCharge: null,
  status: { invert: 0, scramble: 0, freeze: 0, shutdown: 0 }, prev: EMPTY_INPUT,
} satisfies Partial<Ship>;
/** Seconds ahead that it foresees where a drifting wreck will be. */
const WRECK_LOOK_AHEAD = 6;
/** The room it leaves between the gate of the others and a wreck that it tows, and the seconds ahead that it looks for it. */
const GATE_CLEARANCE = 100, GATE_LOOK_AHEAD = 8;
/** On the way to its own gate, the most seconds' worth of drifting past it that it steers against. */
const HOME_LOOK_AHEAD = 4;
/** The same for the central body, and how far round that it aims at a time. */
const WRECK_CLEARANCE = 150, WAY_ROUND = fromDegrees(50);
/** Leave a convoy alone for an escort that is nearer than this, and nearer than the convoy. */
const ESCORT_NEAR = 450;
/** How far in front of that ship to wait for a rock, how near that will do, how fast to go there (for each unit that it is away, a second), and how fast it may drift there. */
const POST_ROOM = 120, POST_SLACK = 60, POST_PACE = 0.7, POST_DRIFT = 50;
/** Room it leaves beside the line that a platform is about to fire along. */
const PLATFORM_BEAM_MARGIN = 30;
/** With no more of us than this left, a hard knock is the end of us, so we may as well make it count. */
const KAMIKAZE_CREW = 3;
/** Launch drones at an enemy within this distance: further off, they'd spend their lives getting there. */
const DRONE_LAUNCH_DISTANCE = 1000;
/** Drop a decoy when the enemy is this close, whether or not anything hunts us... */
const DECOY_ENEMY_DISTANCE = 280;
/** ...or when a homing or orbiting shot, or a mine that chases, is within this distance... */
const DECOY_SHOT_DISTANCE = 500;
/** ...or a drone worth drawing off (see `beingSought`) within this one. */
const DECOY_DRONE_DISTANCE = 450;
/** Change to the dogfighting form within this many times the distance we like to fight at. */
const DOGFIGHT_RANGES = 1.5;
/** Roll the dice of improbability at an enemy within this distance... */
const IMPROBABILITY_DISTANCE = 650;
/** ...only with this share of the battery full, so that there is energy left for whatever comes of it. */
const IMPROBABILITY_ENERGY = 0.85;
/** Ram an enemy within this distance: from further off the charge runs out first. */
const RAM_DISTANCE = 520;
/** Line up the prow for a ram only with this much more energy than it costs... */
const RAM_SPARE_ENERGY = 4;
/** ...and charge once it is this near to pointing at them. */
const RAM_AIM = fromDegrees(12);
/** Use a boost to catch an enemy further off than this... */
const BOOST_DISTANCE = 600;
/** ...when pointing this near the aim. */
const BOOST_AIM = fromDegrees(20);
/** Cloak only beyond this distance: nearer, the guns do more good. */
const CLOAK_DISTANCE = 380;
/** Flip round (a turn on the spot) to face an enemy at least this far behind our aim... */
const FLIP_ANGLE = fromDegrees(140);
/** ...and within this distance: with more room there is time to turn. */
const FLIP_DISTANCE = 450;

/** Let go of a shot that charges while held at this share of its full charge, once lined up. */
const CHARGED_ENOUGH = 0.6;
/** Start charging it a little out of range and well off the aim (we close in and turn meanwhile): this many times its range... */
const CHARGE_START_RANGES = 1.3;
/** ...and within this angle. */
const CHARGE_START_AIM = fromDegrees(60);
/** Launch shots that orbit us with an enemy within this distance. */
const ORBIT_SHOT_DISTANCE = 1100;
/** Don't throw a bomb that hurts its owner at an enemy less than this beyond where its blast reaches us, nor if it would go off that near. */
const OWN_BLAST_ROOM = 60;
/** Open a singularity only on an enemy at least this far away: any nearer, and we fall into it as often as they do. */
const SINGULARITY_ROOM = 250;
/** Throw one that can be shot down only while the enemy's guns point this far from us: otherwise they hit it before it is clear of us. */
const GUNS_AWAY = fromDegrees(45);
/** A rock whirling on the claw is let fly at an enemy it would reach within this many seconds, passing this share of the way from its middle to a miss. */
const ROCK_FLIGHT_MAX = 1.2;
const ROCK_AIM = 0.7;
/** While its claw whirls something round it, a pilot re-plans after this share of its usual time: it goes round so fast that the moment to let go would slip by. */
const WHIRL_REACTION = 0.5;
/** Step of the forecast of where it goes off... */
const BOMB_FORECAST_STEP = 0.05;
/** ...and how far ahead that looks, however long the bomb lasts. */
const BOMB_LOOK_AHEAD_MAX = 6;
/** Throw a bomb with a proximity trigger if it should pass within this share of the distance that sets it off, so that a small turn doesn't save the enemy. */
const TRIP_AIM = 0.8;
/** Shots hit each other, or a light wall, when they pass this close (as in the simulation). */
const SHOT_TOUCH_ROOM = 2;
/** Burst a crystal when it is this close to the enemy's hull... */
const BURST_DISTANCE = 90;
/** ...open a storm when its middle is within this share of its radius of the enemy's hull... */
const STORM_OPEN_SHARE = 0.8;
/** ...or this long before it would expire. */
const BURST_BEFORE_END = 0.05;
/** Lay a mine with an enemy within this distance. */
const MINE_DISTANCE = 450;
/** Fire a gun whose shots go all round (goesAllRound) at an enemy's shot or drone up to this far beyond its range: they are on their way in. */
const WIDE_SHOT_MARGIN = 40;
/** A homing shot finds its own way when fired within this angle of the aim. */
const HOMING_AIM = fromDegrees(50);
/** How much of a shot's spread to count as extra room for our aim. */
const SPREAD_TOLERANCE_SHARE = 0.4;
/** Put a light wall up behind us when an enemy within this distance... */
const TRAIL_DISTANCE = 650;
/** ...is this far round from our nose. */
const TRAIL_ANGLE = fromDegrees(100);
/** Stop reeling an enemy in when the gap between our hulls is this small, however near we like to fight. */
const TRACTOR_HULL_GAP = 60;
/** How much of the way a plain shot could fly in its lifetime we count as its range: at the very end a target has had time to move. */
const SHOT_RANGE_SHARE = 0.85;
/** Nor do we fire a plain shot from further than this, however far it flies: about 3 in 100 would hit, and the energy is missed when the fight gets close. */
const PLAIN_SHOT_REACH = 1200;
/** A homing or returning shot is worth firing from this many times as far as it flies (a returning one, before it turns back). */
const LONG_SHOT_RANGES = 1.3;

/** Don't blink to within this much of the central body's safe distance: the jump leaves no time to turn away. */
const BLINK_LANDING_ROOM = 60;
/** With nobody to fight, cruise at this share of the speed of a circular orbit. */
const CRUISE_ORBIT_SPEED = 0.9;
/** Don't bother turning for less than this. */
const STEERING_DEAD_ZONE = fromDegrees(3);
/** Thrust only when pointing this near the way we want to go. */
const THRUST_CONE = fromDegrees(70);

/** Where the pilot wants to point, and whether it wants the engine on. */
interface Steering {
  heading: Radians | null;
  thrust: boolean;
}

/**
 * What the pilot has worked out about this moment. think() fills it in as it
 * goes down its priorities, and want() reads it to decide on each ability.
 */
class Situation {
  /** The enemy ship, or null when there is none we can see. */
  enemy: Ship | null;
  /** About to hit the central body or an asteroid: getting clear comes before fighting. */
  danger = false;
  /** The danger is an asteroid, not a body that we would crash into. */
  asteroid = false;
  /** The danger is the central body's flare or jets, not the body itself. */
  hazard = false;
  /** A solar flare's front is about to reach us. */
  flareArriving = false;
  /** The body to keep clear of: the central body, or a singularity that we are about to hit. */
  body!: SolidBody;
  /** The arrow from us to it, and its length. */
  bodyDx = 0;
  bodyDy = 0;
  bodyDistance = Infinity;
  /** Closer to its centre than this is too close. */
  bodySafeDistance = 0;
  /** What we are aiming at: the enemy or its decoy. */
  target: Target | null = null;
  /** Distance to what we are aiming at (the enemy or its decoy); Infinity with no enemy. */
  distance = Infinity;
  /** How far we'd have to turn to bring our weapon onto the aim point (which leads a moving target). */
  aimOff: Radians = HALF_TURN;
  /** How far we'd have to turn to throw our storm where the target will be when it gets there; unset without one, or if it is our main gun (then `aimOff` says so). */
  stormOff?: Radians;
  /** How far we'd have to turn to point our nose straight at the target; unset with no enemy. */
  noseOff?: Radians;
  /** How fast we close on the target (negative while drawing away); 0 with no enemy. */
  closingSpeed = 0;
  /** The distance we like to fight at. */
  preferredRange = DEFAULT_PREFERRED_RANGE;
  /** Where the power-up we are going for will be when we get there. */
  fetch: Point | null = null;
  /** An ability wants the engine on whatever else is going on. */
  thrustOverride = false;
  /** An ability wants our prow pointed straight at the enemy. */
  ramming = false;

  constructor(enemy: Ship | null) {
    this.enemy = enemy;
  }

  /** Is our weapon within `tolerance` of the aim point? */
  aimedWithin(tolerance: number): boolean { return within(this.aimOff, tolerance); }

  /** Is our nose within `tolerance` of pointing straight at the target? */
  noseWithin(tolerance: number): boolean { return within(this.noseOff ?? radians(0), tolerance); }

  /** Would we have to turn more than `angle` to bring our weapon onto the aim point? */
  aimedBeyond(angle: number): boolean { return Math.abs(this.aimOff) > angle; }

  /** Is the target more than `angle` away from dead ahead? */
  noseBeyond(angle: number): boolean { return Math.abs(this.noseOff ?? 0) > angle; }

  /**
   * How far off the aim can be and still hit something of `radius` at the
   * target's distance, but never less than `least`.
   */
  hitTolerance(least: Radians, radius: number): number {
    return Math.max(least, angularRadius(radius, this.distance));
  }

  /** The danger of the central body or a singularity (not an asteroid), with us inside `share` of the safe distance. */
  fallingIntoBody(share: number): boolean {
    return this.fromBody() && this.bodyDistance < this.bodySafeDistance * share;
  }

  /** The danger is the central body itself, or a singularity: we are about to hit it. */
  fromBody(): boolean {
    return this.danger && !this.asteroid && !this.hazard;
  }
}

/** What a pilot carries from one step to the next. A field added to that belongs here, or replays drift after a jump. */
export type PilotMemory = Pick<AIPilot, 'decision' | 'thinkTimer' | 'aimError' | 'holdingFire' | 'spent' | 'lastUsed' | 'flying' | 'gunFirst' | 'inDanger'>;

/** Does this do nothing to a transport of a convoy, which has no crew to board, can't be held or switched off, and shoots at nobody? */
const onlyForShips = (ab: Ability): boolean => (ab.type === 'summon' && ['boarder', 'leech', 'limpet'].includes(ab.drone))
  || (ab.type === 'channel' && !(ab.damagePerSecond > 0) && !ab.trail) || (ab.type === 'area' && !!ab.status)
  || (ab.type === 'teleport' && ab.destination === 'behindEnemy') || (ab.type === 'projectile' && (!!ab.tether || ab.spawnAt === 'enemy'));

/** A rock is nobody's. */
const NOBODY = -2;
/** Something that nobody flies, as a ship without weapons for a pilot to fight. `someone` fills in the rest. */
function standIn(someone: Ship, { id, x, y, vx, vy, r, hp, maxHp }: Transport | Asteroid, side: number, angle: Radians, maxSpeed: number): Ship {
  return { ...someone, ...AT_REST, id, x, y, vx, vy, r, angle, side, crew: hp, crewMax: maxHp, cfg: { ...someone.cfg, primary: undefined, secondary: undefined, maxSpeed, turnRate: degrees(0), radius: r } };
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
    this.minimumAim = { shot: toRadians(least.shot), chargedShot: toRadians(least.chargedShot), beam: toRadians(least.beam), burn: toRadians(least.burn), dive: toRadians(least.dive) };
    this.rng = world.rng;
    this.decision = { thrust: false, left: false, right: false, primary: false, secondary: false };
    this.thinkTimer = 0;
    this.aimError = radians(0);
  }

  /** What it has in mind now, for `remember` to go back to. */
  memory(): PilotMemory {
    const { decision, thinkTimer, aimError, holdingFire, spent, lastUsed, flying, gunFirst, inDanger } = this;
    return { decision: { ...decision }, thinkTimer, aimError, holdingFire, spent, lastUsed, flying, gunFirst, inDanger };
  }

  remember(memory: PilotMemory): void { Object.assign(this, memory, { decision: { ...memory.decision } }); }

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
    this.spent = Math.min(max * MOST_OWED, this.spent + used - this.lastUsed - regenPerSecond * this.world.dt * this.level.energyShare);
    this.lastUsed = used;
    if (this.spent <= 0) { this.spent = 0; this.holdingFire = false; }
    else if (this.spent >= max * BURST_ENERGY) this.holdingFire = true;
  }

  /**
   * May it press this button now? While it holds its fire, only to get away from something it is about to hit, or to see
   * through what it has begun: a shot or beam it holds (letting go would fire it), a ram (want() steers it) rocks on its claw or a way back (letting them fly and taking it are free).
   */
  mayUse(slot: Slot, sit: Situation): boolean {
    const s = this.ship, ab = s.cfg[slot];
    return !this.holdingFire || (sit.danger && ESCAPES.has(ab?.type)) || s.heldShot[slot] || s.holdCharge?.slot === slot || (s.charging?.slot === slot && s.charging.ab.firesOnRelease) || (ab?.type === 'buff' && !!ab.ramDamage && s.buff?.ab === ab)
      || (ab?.type === 'projectile' && !!ab.tether && whirledRocks(this.world, s, ab).length > 0) || (ab?.type === 'teleport' && !!wayBackOf(this.world, s, ab));
  }

  think(): Input {
    const w = this.world, s = this.ship;
    const out: Input = { thrust: false, left: false, right: false, primary: false, secondary: false };
    if (!s.alive) return out;

    const ward = w.wards.find((one) => one.side === s.side), rock = ward ? this.rockToStop() : null;
    const enemy = this.thief() ?? this.transportToStop() ?? rock ?? this.visibleEnemy();
    const sit = new Situation(enemy);
    this.watch(sit, w.centralBody);
    const steer: Steering = { heading: null, thrust: false };

    const wayOut = s.side === w.leaving ? wayOutOf(w, s.side) : undefined;
    const wreck = wayOut ? null : this.wreckToFetch(), haul = wayOut || wreck ? null : this.haulTo();
    if (!wayOut && !haul) sit.fetch = wreck ?? this.powerUpToFetch() ?? this.rockToEat();
    this.avoidCentralBody(sit, steer);
    if (!sit.danger) this.avoidSingularities(sit, steer);
    if (!sit.danger) this.avoidHazards(sit, steer);
    if (!sit.danger) this.avoidPlatformBeams(sit, steer);
    const atRock = !sit.danger && !s.flagship /* (too big to mind them) */ && this.avoidAsteroids(sit, steer);
    if (isBehindEscorts(s)) { if (!sit.danger) this.cruise(sit, steer); } // (it leaves the fight to them)
    else if (enemy) this.fight(sit, steer, enemy);
    else if (!sit.danger) this.cruise(sit, steer);
    // (Not while a beam charges or sweeps: it goes where the nose points, which fight() keeps on the enemy. One that is held once it is charged can wait.)
    const goal = wayOut ?? haul ?? sit.fetch;
    if (goal && !sit.danger && !(s.charging && !isHeldReady(s.charging)) && !s.sweep) { this.fetch(goal, steer); this.gunFirst = false; }
    else if (!goal && !sit.danger && ward) this.standBy(ward, rock, sit, steer);

    // (A beam that fires on release is let go at a rock once it is charged.)
    out.primary = atRock ? !(s.charging?.slot === 'primary' && isHeldReady(s.charging)) : this.mayUse('primary', sit) && this.want('primary', sit);
    out.secondary = this.mayUse('secondary', sit) && this.want('secondary', sit);
    // (A jump to behind the enemy is no way to leave.)
    if (wayOut && !sit.danger) for (const slot of SLOTS) { const ab = s.cfg[slot]; if (ab?.type === 'teleport' && ab.destination === 'behindEnemy') out[slot] = false; }
    // Of two held abilities the primary's runs, so let go of it for a secondary that burns more.
    if (out.secondary && s.cfg.primary?.type === 'channel' && s.cfg.secondary?.type === 'channel' && s.cfg.secondary.damagePerSecond > (s.cfg.primary.damagePerSecond || 0)) out.primary = false;
    if (s.flagship && enemy) this.flyFlagship(s.flagship, sit, steer, enemy);
    if (sit.thrustOverride) steer.thrust = true;
    if (sit.ramming && enemy && !wayOut && !sit.fromBody()) steer.heading = w.arena.bearing(s, enemy); // point the prow at them, unless we'd ram the central body or a singularity

    // A fold keeps our facing and drift: from the moment we press it, turn the way the enemy will face, and catch up with them that way.
    const goesBack = !!s.spool?.back || SLOTS.some((slot) => { const ab = s.cfg[slot]; return out[slot] && ab?.type === 'teleport' && !!wayBackOf(w, s, ab); });
    const fold = goesBack ? null : s.spool?.ab ?? SLOTS.map((slot) => (out[slot] ? s.cfg[slot] : null)).find((ab) => ab?.type === 'teleport');
    if (fold?.destination === 'behindEnemy' && enemy && !sit.danger) {
      const facing = steer.heading = this.facingAfter(enemy, s.spool?.t ?? fold.spoolTime);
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
    const s = this.ship, w = this.world, dx = w.arena.dx(s, enemy), dy = w.arena.dy(s, enemy);
    steer.heading = aimAgainstDrift(dx, dy, s.vx - enemy.vx, s.vy - enemy.vy, s.cfg.maxSpeed * statMultiplier(s, 'maxSpeedMultiplier'));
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
    const w = this.world, s = this.ship, far = (t: Point) => w.arena.distance(s, t);
    const [t] = w.transports.filter((one) => one.alive && one.side !== s.side).sort((a, b) => far(a) - far(b)), escort = this.visibleEnemy();
    if (!t || (escort && far(escort) < Math.min(far(t), ESCORT_NEAR))) return null;
    return standIn(w.ships.find((one) => one.side === t.side)!, t, t.side, t.angle, t.spec.speed);
  }

  /**
   * The rock to keep off the ship that we protect: the first that will hit it, but for those that a partner is nearer to. It is
   * fired at as a ship would be.
   */
  rockToStop(): Ship | null {
    const w = this.world, s = this.ship;
    const rocks = incoming(w), far = (from: Point, { rock }: Incoming) => w.arena.distance(from, rock), others = w.ships.filter((one) => one !== s && one.alive && one.side === s.side);
    const next = rocks.find((one) => !others.some((o) => far(o, one) < far(s, one))) ?? rocks[0];
    return next ? standIn(s, next.rock, NOBODY, courseOf(next.rock), speedOf(next.rock)) : null;
  }

  /**
   * Keep near the ship that we protect, on the side that the rock comes from, rather than fly out to meet it: it would be past us
   * before we had turned round. Once it is in range, all that counts is to hit it.
   */
  standBy(ward: Ward, rock: Ship | null, sit: Situation, steer: Steering): void {
    const s = this.ship, { arena } = this.world, guns = SLOTS.map((slot) => s.cfg[slot]).filter(isWeapon).map((ab) => abilityRange(s, ab));
    if (rock && sit.distance < Math.max(0, ...guns) + rock.r) { steer.thrust &&= sit.distance > sit.preferredRange; return; }
    const post = rock ? arena.pointFrom(ward, arena.bearing(ward, rock), ward.r + POST_ROOM) : ward, dx = arena.dx(s, post), dy = arena.dy(s, post);
    const far = hypot(dx, dy), pace = Math.min(1, POST_PACE * Math.max(0, far - POST_SLACK) / Math.max(far, 1)), top = s.cfg.maxSpeed * statMultiplier(s, 'maxSpeedMultiplier') * FETCH_TOP_SPEED;
    const least = Math.min(1, top / Math.max(far * pace, 1)) * pace, vx = dx * least - s.vx, vy = dy * least - s.vy;
    if (hypot(vx, vy) > POST_DRIFT) { steer.heading = angleOf(vx, vy); steer.thrust = true; }
    else steer.thrust = false; // (its nose is on the rock)
  }

  /** The enemy that has the wreck on its line, if we can see it: that one before any other. */
  thief(): Ship | null {
    const w = this.world, [tower] = w.hulks.flatMap((h) => towerOf(w, h) ?? []);
    return tower && tower.side !== this.ship.side && this.sees(tower) ? tower : null;
  }

  /** Where to meet the wreck that nobody has on a line, if our side has a gate for it and none of us is nearer. */
  wreckToFetch(): Point | null {
    const w = this.world, s = this.ship, far = (one: Point) => w.arena.distance(one, h), h = w.hulks.find((one) => one.by === null)!;
    if (!h || w.endTimer !== null || !goalOf(w, s.side) || w.ships.some((one) => one !== s && one.alive && one.side === s.side && far(one) < far(s))) return null;
    const time = far(s) / Math.max(1, s.cfg.maxSpeed * statMultiplier(s, 'maxSpeedMultiplier') * FETCH_SPEED);
    return time < WRECK_LOOK_AHEAD ? this.onItsOrbit(h, time) : h;
  }

  /** With the wreck behind us: where to fly so that it goes through our gate, a line's length past that. */
  haulTo(): Point | null {
    const w = this.world, h = w.hulks.find((one) => one.by === this.ship.id), gate = h && goalOf(w, this.ship.side);
    if (!gate) return null;
    const { arena, centralBody: body } = w, toGate = arena.bearing(h, gate), d = arena.distance(h, gate);
    const passes = (by: Point & { r: number }, way = toGate, far = d) => arena.distanceToSegment(by, h, cos(way) * far, sin(way) * far) - by.r - h.r;
    // (The others have it if it goes through their gate. It may drift there by itself, or the short way home leads round the edge and right through: pull it aside, on the side it is on.)
    const theirs = w.gates.find((g) => g.goal && g !== gate), drift = courseOf(h), coming = speedOf(h) * GATE_LOOK_AHEAD, aside = (way: Radians) => turned(way, normAngle(arena.bearing(h, theirs!) - way) < 0 ? QUARTER_TURN : times(QUARTER_TURN, -1));
    if (theirs && passes(gate, drift, coming) > -h.r && passes(theirs, drift, coming) < GATE_CLEARANCE) return arena.pointFrom(h, aside(drift), theirs.r + h.r + 2 * GATE_CLEARANCE);
    if (theirs && passes(theirs) < GATE_CLEARANCE) return arena.pointFrom(theirs, aside(toGate), theirs.r + h.r + 2 * GATE_CLEARANCE);
    if (passes(body) > WRECK_CLEARANCE) {
      // (Against what would carry it past, as a wreck is slow to turn from its course.)
      const past = speedOf(h) * sin(radians(drift - toGate)) * Math.min(d / Math.max(speedOf(h), 1), HOME_LOOK_AHEAD);
      return arena.pointFrom(arena.pointFrom(gate, toGate, h.length), turned(toGate, QUARTER_TURN), -past);
    }
    // (With the central body in the way: round it, on the side it is on already.)
    const at = arena.bearing(body, h), round = normAngle(arena.bearing(body, gate) - at) > 0 ? WAY_ROUND : times(WAY_ROUND, -1);
    return arena.pointFrom(body, turned(at, round), Math.max(arena.distance(body, h), body.r + h.r + 2 * WRECK_CLEARANCE) + h.length);
  }

  /** Is what we fight only the stand-in for a transport, or for a rock? */
  isTransport(enemy: Ship): boolean { return this.world.transports.some((t) => t.id === enemy.id) || (this.world.wards.length > 0 && this.world.asteroids.some((a) => a.id === enemy.id)); }

  sees(enemy: Ship): boolean { return enemy.cloak <= 0 || this.world.arena.distance(this.ship, enemy) <= CLOAK_SPOTTING_RANGE + enemy.r; }

  /** Every enemy ship we can see: in a melee the one we fight, the nearest, isn't the only one that can hurt us. */
  visibleEnemies(): Ship[] { return this.world.ships.filter((e) => e.alive && e.side !== this.ship.side && this.sees(e)); }

  /** Priority 1: if we are too close to the central body, or soon will be, head out sideways. */
  avoidCentralBody(sit: Situation, steer: Steering): void {
    const s = this.ship;
    const { bodyDx, bodyDy, bodyDistance, bodySafeDistance } = sit;
    const approach = speedToward(s.vx, s.vy, bodyDx, bodyDy, bodyDistance);
    // (A power-up orbits close in: on the way to it, only a real fall is one too many.)
    const timeToSurface = approach > 0 && !sit.fetch ? (bodyDistance - bodySafeDistance) / approach : Infinity;
    if (!(bodyDistance < bodySafeDistance || timeToSurface < this.cfg.lookAheadTime || this.fallsInto() === this.world.centralBody)) return;
    this.leave(sit, steer);
  }

  /** How far to keep from the middle of this body. */
  safeDistance(body: SolidBody): number {
    return body.r + hullReach(this.ship) + this.cfg.centralBodySafetyMargin * (body.kind === 'well' ? 1 : this.world.theme.centralBody.densityMultiplier);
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
    const s = this.ship, { bodyDx, bodyDy } = sit;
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
  fallsIn(burnFor = 0, from: Point = this.ship): boolean { return this.fallsInto(burnFor, from) !== null; }

  /**
   * What will gravity pull us into (or as good as): the central body or a singularity, if we burn the
   * engine along our nose for `burnFor` seconds, and otherwise coast, starting `from` here or somewhere else? Null if
   * nothing. (Counts an ion jet, and a singularity's pull, as staying as it is now.)
   */
  fallsInto(burnFor = 0, from: Point = this.ship): SolidBody | null {
    const w = this.world, s = this.ship;
    const solid = w.solidBodies(), room = hullReach(s) + FALL_CLEARANCE;
    const lookAhead = Math.min(FALL_LOOK_AHEAD + FALL_TURN / (s.cfg.turnRate * statMultiplier(s, 'turnMultiplier')), FALL_LOOK_AHEAD_MAX);
    const push = shareOfPush(w, s), wreck = w.hulks.find((h) => h.by === s.id); // (less, with a wreck on the line)
    // (Once the line pulls, both go on at the speed that they have together.)
    const share = (own: number, its: number) => own * push + its * (1 - push), speeds = [{ vx: s.vx, vy: s.vy }, ...(wreck ? [{ vx: share(s.vx, wreck.vx), vy: share(s.vy, wreck.vy) }] : [])];
    for (const v of speeds) {
      const hit = this.comesDown({ x: from.x, y: from.y, ...v }, solid, room, lookAhead, burnFor, push);
      if (hit) return hit;
    }
    return null;
  }

  /** `fallsInto` for one speed to start with. Moves the `ghost`. */
  private comesDown(ghost: Point & { vx: number; vy: number }, solid: readonly SolidBody[], room: number, lookAhead: number, burnFor: number, push: number): SolidBody | null {
    const w = this.world, s = this.ship;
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
    const w = this.world, s = this.ship;
    for (const h of w.hazards) {
      if (h.phase === 'calm' || !inHazardPath(w, h, s, s.r, HAZARD_MARGIN)) continue;
      const distance = w.arena.distance(h, s);
      if (h.type === 'flare' && h.phase === 'firing') {
        if (h.front - w.game.centralBody.solarFlares!.thickness > distance + s.r) continue;
        sit.flareArriving = distance - s.r - h.front < FLARE_SHIELD_DISTANCE;
      }
      sit.danger = sit.hazard = true;
      // Across the path, toward whichever side of its centre line we are on already.
      const dx = w.arena.dx(h, s), dy = w.arena.dy(h, s);
      const leftOfLine = dy * cos(h.angle) - dx * sin(h.angle) > 0;
      steer.heading = turned(h.angle, leftOfLine ? QUARTER_TURN : times(QUARTER_TURN, -1));
      steer.thrust = true;
      return;
    }
  }

  /** The same for the line that an enemy's platform, or the nose gun of a flagship, is about to fire along. */
  avoidPlatformBeams(sit: Situation, steer: Steering): void {
    const w = this.world, s = this.ship, p = w.platforms.find((one) => one.side !== s.side && isAimedAt(w, one, s, PLATFORM_BEAM_MARGIN))
      ?? w.parts.find((one) => one.side !== s.side && isInNoseLine(w, one, s, PLATFORM_BEAM_MARGIN));
    if (!p) return;
    sit.danger = true;
    const dx = w.arena.dx(p, s), dy = w.arena.dy(p, s), leftOfLine = dy * cos(p.angle) - dx * sin(p.angle) > 0;
    steer.heading = turned(p.angle, leftOfLine ? QUARTER_TURN : times(QUARTER_TURN, -1));
    steer.thrust = true;
  }

  /**
   * Priority 3: turn aside from an asteroid, a platform or a transport we would hit, or a mine that we would set off, within the look-ahead
   * time. Returns whether to fire the main weapon at it.
   */
  avoidAsteroids(sit: Situation, steer: Steering): boolean {
    const w = this.world, s = this.ship;
    for (const a of [...w.solidAsteroids(), ...structures(w)]) {
      if (a.kind === 'asteroid' && a.held) continue; // on a claw: it bumps into nothing
      const dx = w.arena.dx(s, a), dy = w.arena.dy(s, a);
      const rvx = a.vx - s.vx, rvy = a.vy - s.vy;
      const t = timeOfClosestApproach(dx, dy, rvx, rvy);
      if (t < 0 || t > (a.kind === 'mine' ? MINE_LOOK_AHEAD : ASTEROID_LOOK_AHEAD)) continue;
      const reach = a.kind !== 'mine' ? a.r : a.fuse > 0 ? a.spec.blast : a.spec.trigger;
      if (!(separationAfter(dx, dy, rvx, rvy, t) < reach + s.r + ASTEROID_CLEARANCE)) continue;
      if (a.kind === 'asteroid' && bites(w, s, a)) continue; // (it does us good)
      sit.danger = sit.asteroid = true;
      const toAsteroid = angleOf(dx, dy), ahead = within(normAngle(toAsteroid - s.angle), ASTEROID_SHOT_ANGLE);
      if (a.kind === 'mine') {
        // Shoot it from outside its blast if there is time. Otherwise go round it, on the side that we would pass it on already.
        const shoot = shootsAhead(s.cfg.primary) && s.energy >= s.cfg.primary.energyCost && hypot(dx, dy) > a.spec.blast + s.r && t > MINE_SHOOT_TIME;
        // (One that aims itself would go for whatever else is in range until it reaches the mine.)
        const reaches = s.cfg.primary?.type !== 'beam' || !s.cfg.primary.autoAim || hypot(dx, dy) - a.r <= s.cfg.primary.range;
        steer.heading = shoot ? toAsteroid : turned(toAsteroid, dx * rvy - dy * rvx > 0 ? times(QUARTER_TURN, -1) : QUARTER_TURN);
        steer.thrust = !shoot;
        return shoot && ahead && reaches;
      }
      steer.heading = turned(toAsteroid, QUARTER_TURN);
      steer.thrust = true;
      return !(a.kind !== 'asteroid' && a.side === s.side) && ahead && shootsAhead(s.cfg.primary);
    }
    return false;
  }

  /**
   * Priority 5: work out where to aim, and (unless we are busy avoiding
   * something) turn there and keep to our preferred range.
   */
  fight(sit: Situation, steer: Steering, enemy: Ship): void {
    const w = this.world, s = this.ship, c = s.cfg;
    // A decoy that looks closer than the real ship draws our aim.
    const lure = w.lureOf(s);
    const target = lure?.kind === 'drone' ? lure : enemy;
    const dx = w.arena.dx(s, target), dy = w.arena.dy(s, target);
    const distance = hypot(dx, dy);
    // A beam that is charging goes off where the nose points when it's ready, so aim that and not the main gun.
    // A held beam goes straight ahead (or nearly), and burns only what it touches: with the enemy in its range (and the energy for it), aim that.
    const burn = [c.primary, c.secondary].find(burns);
    // A main gun that goes all round needs no aim, so the nose is for the special, if that is a weapon.
    const gun = isWeapon(c.primary) && !(c.primary.type === 'projectile' && goesAllRound(c.primary) && isWeapon(c.secondary)) ? c.primary : c.secondary;
    const weapon = s.charging?.ab ?? (burn && this.canHold(burn) && distance < burn.range + target.r ? burn : gun);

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
      if (!s.charging && distance > abilityRange(s, weapon) + target.r && this.canThrow(storm)) { aim = throwAt; gunAngle = radians(0); }
    }
    sit.target = target;
    sit.distance = distance;
    sit.aimOff = normAngle(aim - s.angle);
    sit.noseOff = normAngle(angleOf(dx, dy) - s.angle);
    const preferred = sit.preferredRange = c.ai?.preferredRange ?? DEFAULT_PREFERRED_RANGE;
    const closingSpeed = sit.closingSpeed = speedToward(s.vx, s.vy, dx, dy, Math.max(distance, 1));
    if (sit.danger) { this.gunFirst = false; return; }

    steer.heading = aim;
    let linedUp = sit.aimedWithin(CLOSE_IN_AIM);
    // Burning with a gun that points backwards aimed at them would take us away: fly there nose first, and turn round in time to arrive gun first.
    if (Math.abs(gunAngle) > QUARTER_TURN) { // (not a broadside, at a quarter turn)
      const turnRate = toRadians(times(c.turnRate, statMultiplier(s, 'turnMultiplier')));
      const turnTime = turnRate > 0 ? Math.abs(gunAngle) / turnRate : 0; // (a modded ship may not turn at all)
      const nearing = speedToward(s.vx - target.vx, s.vy - target.vy, dx, dy, Math.max(distance, 1));
      // (Once begun, it turns the gun nearly to them before it thinks again: its own burn brings that moment nearer, so it would swing to and fro.)
      this.gunFirst = (this.gunFirst && turnRate > 0 && !linedUp) || distance <= preferred + (nearing > 0 ? nearing * turnTime : 0);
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

  /** Which way to point to hit the target with this weapon, give or take our aim: a shot is led, to where the target will be when it gets there. */
  leadFor(weapon: Ability | undefined, target: Target): Radians {
    const { arena } = this.world, s = this.ship;
    let aimX = arena.dx(s, target), aimY = arena.dy(s, target);
    if (weapon?.type === 'projectile' && weapon.speed > 0) {
      const pace = paceOf(this.world, target); // (it may be in a tear of ours)
      const rvx = target.vx * pace - (weapon.inheritVelocity ? s.vx : 0);
      const rvy = target.vy * pace - (weapon.inheritVelocity ? s.vy : 0);
      const flightTime = Math.min(hypot(aimX, aimY) / weapon.speed, shotLifetime(s, weapon));
      aimX += rvx * flightTime;
      aimY += rvy * flightTime;
    }
    return turned(angleOf(aimX, aimY), this.aimError);
  }

  /** Where to meet a rock to eat, when we are short of crew and can be there in a moment; null if there is none, or nothing to eat it with. */
  rockToEat(): Point | null {
    const w = this.world, s = this.ship, { maw } = s.cfg.gear ?? {};
    if (!maw || s.crewMax - s.crew < HUNGRY) return null;
    const enemy = this.visibleEnemy(), fighting = !!enemy && w.arena.distance(s, enemy) < (s.cfg.ai?.preferredRange ?? DEFAULT_PREFERRED_RANGE) * FETCH_ENEMY_RANGES;
    const speed = Math.max(1, s.cfg.maxSpeed * statMultiplier(s, 'maxSpeedMultiplier') * FETCH_SPEED);
    let best: Point | null = null, soonest = fighting ? FETCH_TIME_FIGHTING : ROCK_TIME;
    for (const a of w.solidAsteroids()) {
      const time = Math.max(0, w.arena.distance(s, a) - s.r - a.r) / speed;
      if (a.held || time > soonest) continue;
      const meet = { x: a.x, y: a.y };
      w.arena.shift(meet, a.vx * time, a.vy * time);
      if (!w.clearOfBodies(meet, s.r + ROCK_ROOM)) continue;
      best = meet; soonest = time;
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
    const w = this.world, s = this.ship;
    if (p.held || !this.wantsPowerUp(p.what)) return null;
    const speed = Math.max(1, s.cfg.maxSpeed * statMultiplier(s, 'maxSpeedMultiplier') * FETCH_SPEED);
    let meet: Point = p, time = 0;
    // It moves while we fly: work out where it will be when we get there, then how long that takes.
    for (let i = 0; i < 3; i++) {
      time = w.arena.distance(s, meet) / speed;
      meet = this.onItsOrbit(p, time);
    }
    // Nobody can take it before it is all there: no use waiting beside it.
    if (time < (1 - (p.presence ?? 1)) * w.game.powerUps.arrivalSeconds) return null;
    const enemy = this.visibleEnemy();
    const fighting = !!enemy && w.arena.distance(s, enemy) < (s.cfg.ai?.preferredRange ?? DEFAULT_PREFERRED_RANGE) * FETCH_ENEMY_RANGES;
    if (time > Math.min(fighting ? FETCH_TIME_FIGHTING : FETCH_TIME, p.t)) return null;
    if (enemy && w.arena.distance(enemy, p) / Math.max(1, enemy.cfg.maxSpeed * statMultiplier(enemy, 'maxSpeedMultiplier') * FETCH_SPEED) < time * FETCH_LOST_RACE) return null;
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
    const dx = arena.dx(centralBody, p), dy = arena.dy(centralBody, p), d = hypot(dx, dy);
    const turnRate = d > 0 ? (dx * p.vy - dy * p.vx) / (d * d) : 0; // radians a second
    return arena.pointFrom(centralBody, turned(angleOf(dx, dy), radians(turnRate * seconds)), d);
  }

  /** Priority 4: fly to where a power-up will be, or to the way out, against our drift. The guns still fire at whatever they happen to point at. */
  fetch(meet: Point, steer: Steering): void {
    const { arena } = this.world, s = this.ship;
    const dx = arena.dx(s, meet), dy = arena.dy(s, meet);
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

  /** Should we press (or keep holding) this ability's key right now? */
  want(slot: Slot, sit: Situation): boolean {
    const s = this.ship;
    const ab = s.cfg[slot];
    if (!ab) return false;
    const { enemy, distance, danger } = sit;
    const other = s.cfg[slot === 'primary' ? 'secondary' : 'primary'];
    // A second ability leaves enough energy for a shot and a half of the main weapon, or as much as the battery can hold, unless it is there to save us
    // or changes how we fly and hit from then on.
    const reserve = slot === 'secondary' && isWeapon(other) && !isDefence(ab) && ab.type !== 'transform' ? shotCost(other) * RESERVE_SHOTS : 0;
    const affordable = s.energy >= Math.max(ab.energyCost, Math.min(ab.energyCost + reserve, s.cfg.energy.max)) && s.cd[slot] <= 0;
    // (Nor does the way back from a jump, which takes a new press as well.)
    if (ab.type === 'teleport' && wayBackOf(this.world, s, ab)) return !s.prev[slot] && this.wantWayBack(sit, other);
    // (Calling fighters back or sending them out again costs nothing, and takes a new press.)
    if (ab.type === 'summon' && canRecall(this.world, s, ab)) return !s.prev[slot] && !!s.recalled !== this.wantGuard();
    if (ab.type === 'projectile' && ab.flakAtHome && !inRange(this.world, s, this.world.enemyOf(s), ab.range ?? 0)) return affordable && !s.prev[slot] && this.wantFlak(s.r + ab.flakAtHome * FLAK_SHARE);
    if (affordable && this.burnsAtOnce(ab)) return false;
    if (this.wastedOnShield(slot, ab, sit)) return false;
    if (enemy && this.isTransport(enemy)) {
      if (onlyForShips(ab)) return false;
      // These are only for what its escort sends at us.
      if (ab.type === 'area' && !ab.subvert) return affordable && this.threatsWithin(ab.radius, true) >= AREA_THREATS;
      if (ab.type === 'summon' && ab.drone === 'decoy') return affordable && this.beingSought();
    }

    switch (ab.type) {
      case 'projectile':
        return this.wantShot(slot, ab, sit, affordable);
      case 'beam':
        return this.wantBeam(ab, sit, affordable);
      case 'channel':
        return this.wantChannel(ab, sit);
      case 'shield':
        if (affordable && sit.flareArriving) return true;
        if (!affordable || !enemy) return false;
        return this.incoming(SHIELD_WARNING) || this.beamOnMe();
      case 'blink':
        return affordable && this.wantBlink(ab, sit, other);
      case 'teleport':
        return affordable && !(ab.wayBack > 0 && s.prev[slot]) && this.wantTeleport(ab, sit, other); // (one with a way back takes a new press)
      case 'summon':
        if (ab.drone === 'decoy') return affordable && (this.beingSought() || (!!enemy && distance < DECOY_ENEMY_DISTANCE));
        if (ab.drone === 'limpet' && !!enemy && !this.roomForLimpet(ab, enemy)) return false;
        if (ab.drone === 'boarder' && ab.crewFromShip && ab.droneCrew * (ab.count ?? 1) > s.crewMax * BIG_LAUNCH) return false;
        return affordable && !!enemy && distance < DRONE_LAUNCH_DISTANCE;
      case 'transform': {
        // Guardian mode to dogfight up close, fighter mode to get there.
        const want = enemy && !danger && distance < dogfightDistance(s) ? 1 : 0;
        // A side shield that is used up is whole again after a change there and back, each of which takes a new press.
        if (ab.sideShield && s.prev[slot]) return false;
        if (want && s.mode && ab.sideShield && !s.sideShield) return s.cd[slot] <= 0 && s.energy >= 2 * ab.energyCost + (other ? shotCost(other) : 0);
        return affordable && s.mode !== want;
      }
      case 'improbability':
        if (!affordable || !enemy) return false;
        return this.incoming(SHIELD_WARNING) || (distance < IMPROBABILITY_DISTANCE && s.energy >= s.cfg.energy.max * IMPROBABILITY_ENERGY);
      case 'rewind':
        if (!affordable) return false;
        return this.incoming(JUMP_WARNING) || sit.fallingIntoBody(REWIND_FALL_SHARE);
      case 'buff':
        return this.wantBuff(ab, sit, affordable);
      case 'area':
        return affordable && this.wantArea(ab, sit);
      case 'cloak':
        return s.cloak <= 0 && affordable && ((!!enemy && distance > CLOAK_DISTANCE) || (ab.beamsPass && this.beamOnMe()));
      case 'maneuver':
        if (ab.velocity === 'reverse' && !ab.rotate) return affordable && (this.wantReverse(sit) || (!!ab.tear && this.wantTear(ab.tear, sit)));
        return affordable && !!enemy && sit.aimedBeyond(FLIP_ANGLE) && distance < FLIP_DISTANCE;
      default:
        ab satisfies never; // every type has its case above, held ones included, or this doesn't type-check
        return false;
    }
  }

  /**
   * Would this only hit the enemy's shield (or a moment when nothing hurts it, as after a blink), because it gets there before that ends?
   * What does something through a shield is never wasted: a tether, a gravity well, a leech, a push, a web or a tractor. Nor is a light
   * wall, which waits, or a shot at a decoy.
   */
  wastedOnShield(slot: Slot, ab: Ability, sit: Situation): boolean {
    const w = this.world, s = this.ship, { enemy, target } = sit;
    if (!enemy || !target) return false;
    const guard = guardLeft(enemy), aimed = target === enemy;
    const passes = (ab.type === 'beam' || ab.type === 'channel') && lightPasses(enemy); // (its cloak is as good as a shield then)
    if (guard <= 0 && !passes) return false;
    const gap = Math.max(0, w.arena.distance(s, enemy) - s.r - enemy.r);
    switch (ab.type) {
      case 'projectile': {
        if (s.heldShot[slot] || s.holdCharge?.slot === slot) return false; // it is in flight, or charging: see wantShot
        // A burst all round is also for shots and drones.
        if (goesAllRound(ab) && this.hostileWithin(abilityRange(s, ab) + WIDE_SHOT_MARGIN)) return false;
        // Knives circle us until an enemy is near.
        if (ab.orbit && gap >= ab.orbit.strikeRange && guard <= (shotLifetime(s, ab) || Infinity)) return false;
        // One that we charge is worth letting go of a while after we start.
        return this.stoppedByShield(ab, sit, ab.holdCharge ? ab.holdCharge.maxTime * CHARGED_ENOUGH : 0);
      }
      case 'beam':
        if (ab.firesOnRelease && s.charging?.ab === ab) return false; // see wantHeldBeam
        if (!passes && ab.chain && this.arcsOnFrom(enemy, ab.chain.range)) return false;
        return (passes || guard > ab.chargeTime) && (ab.autoAim ? w.autoTargets(s, ab)[0] === enemy : aimed);
      case 'channel':
        return ab.damagePerSecond > 0 && !ab.trail && aimed && !trackedTarget(w, s, ab); // (see wantChannel for one that tracks somebody)
      case 'summon':
        if (ab.drone === 'decoy' || ab.drone === 'leech') return false;
        return (aimed || ab.drone === 'boarder' || ab.drone === 'limpet') && guard > gap / Math.max(1, ab.speed); // (boarders and limpets are no use against a decoy)
      case 'buff':
        return !!ab.ramDamage && s.buff?.ab !== ab && guard > gap / Math.max(1, s.cfg.maxSpeed * ab.maxSpeedMultiplier);
      case 'area':
        return !!ab.status && !ab.push;
      case 'teleport':
        return ab.destination === 'behindEnemy' && guard > ab.spoolTime;
      default:
        return false;
    }
  }

  /** Would a shot at our target, this many seconds from now, do its harm while the enemy's shield is still up? (Not if we aim at a decoy.) */
  stoppedByShield(ab: ProjectileAbility, sit: Situation, wait = 0): boolean {
    const { enemy, target } = sit;
    if (!enemy || ab.tether || ab.well) return false;
    // A bomb on a timer goes off at the end of it, whatever it meets.
    if (ab.fuse || ab.spawnAt === 'enemy') return (target === enemy || ab.spawnAt === 'enemy') && guardLeft(enemy) > wait + (shotLifetime(this.ship, ab) || Infinity);
    return target === enemy && guardLeft(enemy) > wait + this.flightTime(ab, enemy);
  }

  /** How long a shot fired straight at this enemy takes to get to it, or to where its trigger goes off, if we both keep drifting as we do now. */
  flightTime(ab: ProjectileAbility, enemy: Ship): number {
    const trips = this.timeToReach(ab, enemy, tripsFrom(ab));
    if (!proximityOf(ab) || !ab.explode?.hurtsOwner) return trips;
    // Its trigger waits until we are out of the blast, unless it touches the enemy first.
    const clear = ab.explode.radius / Math.max(1, ab.speed);
    return Math.max(trips, Math.min(clear, this.timeToReach(ab, enemy, 0)));
  }

  /** How long until a shot fired straight at this enemy is this near its hull. */
  timeToReach(ab: ProjectileAbility, enemy: Ship, near: number): number {
    const { arena } = this.world, s = this.ship;
    const dx = arena.dx(s, enemy), dy = arena.dy(s, enemy), distance = Math.max(1, hypot(dx, dy));
    const gap = Math.max(0, distance - s.r - enemy.r - near);
    const fleeing = speedToward(enemy.vx, enemy.vy, dx, dy, distance);
    const launch = ab.speed + (ab.inheritVelocity ? speedToward(s.vx, s.vy, dx, dy, distance) * (ab.inheritFraction ?? 1) : 0);
    const engine = ab.homing ?? ab.drift;
    const start = ab.homing ? Math.min(launch, ab.homing.maxSpeed) : launch; // (a mine may start faster than its engine could push it)
    if (!engine || engine.acceleration <= 0 || start >= engine.maxSpeed) return gap / Math.max(1, start - fleeing);
    // One with an engine speeds up to its top speed, and then keeps that.
    const speedingUp = (engine.maxSpeed - start) / engine.acceleration;
    const covered = ((start + engine.maxSpeed) / 2 - fleeing) * speedingUp;
    if (covered < gap) return speedingUp + (gap - covered) / Math.max(1, engine.maxSpeed - fleeing);
    const closing = start - fleeing; // gap = closing * t + acceleration / 2 * t * t
    return (Math.sqrt(closing * closing + 2 * engine.acceleration * gap) - closing) / engine.acceleration;
  }

  /** Would what this launches appear in a firing ion jet, which burns it up? (A flare is past too soon to wait for.) */
  burnsAtOnce(ab: Ability): boolean {
    const w = this.world, s = this.ship;
    if (!(ab.type === 'summon' || (ab.type === 'projectile' && ab.shootable))) return false;
    const reach = ab.type === 'projectile' && ab.orbit ? ab.orbit.radius : s.r;
    return w.hazards.some((h) => h.type === 'jets' && h.phase === 'firing' && inHazardPath(w, h, s, reach, LAUNCH_ROOM));
  }

  /** Jump ahead, with the energy for it: through an enemy, out of trouble or to close in? `other` is our other ability. */
  wantBlink(ab: BlinkAbility, sit: Situation, other: Ability | undefined): boolean {
    const s = this.ship;
    const { enemy, distance, danger } = sit;
    if (!this.safeLanding(ab, sit)) return false;
    // A damaging dive goes straight through an enemy dead ahead.
    if (ab.pathDamage && enemy && !(sit.target === enemy && guardLeft(enemy) > 0) && !danger && distance < ab.distance - enemy.r && sit.noseWithin(sit.hitTolerance(this.minimumAim.dive, enemy.r * DIVE_TARGET_SHARE))) return true;
    // In danger from the central body: jump if we are pointing roughly away from it.
    if (sit.fromBody()) return within(normAngle(angleOf(-sit.bodyDx, -sit.bodyDy) - s.angle), BLINK_ESCAPE_CONE);
    if (!enemy) return false;
    if (this.incoming(JUMP_WARNING)) return true;
    return distance > ab.distance + BLINK_CLOSE_IN_ROOM && sit.aimedWithin(BLINK_CLOSE_IN_AIM) && s.cd.primary <= 0 && s.energy > ab.energyCost + (other?.energyCost ?? 0);
  }

  /** Teleport, with the energy for it: in behind a distant enemy, or away from trouble? `other` is our other ability. */
  wantTeleport(ab: TeleportAbility, sit: Situation, other: Ability | undefined): boolean {
    const s = this.ship;
    const { enemy, distance, danger } = sit;
    if (ab.destination === 'behindEnemy') {
      return this.world.time >= FOLD_HOLD_BACK && !!enemy && !danger && distance > Math.max(FOLD_MIN_DISTANCE, ab.behindDistance * FOLD_DRIFT_RANGES) && s.energy >= ab.energyCost + (other?.energyCost ?? 0) * FOLD_SHOTS_TO_SPARE
        && this.foldsInWell(ab, enemy, sit.preferredRange);
    }
    if (sit.bodyDistance < sit.bodySafeDistance * TELEPORT_FALL_SHARE) return true;
    return !!enemy && s.crew < s.crewMax * TELEPORT_LOW_CREW && distance < TELEPORT_ENEMY_DISTANCE;
  }

  /**
   * If we folded in behind this enemy now, could we have our nose on them as we land, and would our own drift keep us near enough to fight
   * for a while, clear of the enemy and out of the central body? (A jump changes neither.) Counts on the enemy flying straight on while the drive spools up, and turning as it does now.
   */
  foldsInWell(ab: TeleportAbility, enemy: Ship, preferredRange: number): boolean {
    const w = this.world, s = this.ship;
    const then = { x: enemy.x, y: enemy.y };
    w.arena.shift(then, enemy.vx * ab.spoolTime, enemy.vy * ab.spoolTime);
    const facing = this.facingAfter(enemy, ab.spoolTime);
    if (!within(normAngle(facing - s.angle), toRadians(times(s.cfg.turnRate, ab.spoolTime * statMultiplier(s, 'turnMultiplier'))) + FOLD_AIM)) return false; // we'd land with our nose off the enemy
    const landing = foldSpot(w, s, then, facing, ab.behindDistance);
    if (!landing) return false; // too near the central body: the jump would go somewhere random
    const dx = w.arena.dx(landing, then), dy = w.arena.dy(landing, then), rvx = enemy.vx - s.vx, rvy = enemy.vy - s.vy;
    if (separationAfter(dx, dy, rvx, rvy, FOLD_DRIFT_TIME) > Math.max(preferredRange, ab.behindDistance) * FOLD_DRIFT_RANGES) return false;
    const closest = clamp(timeOfClosestApproach(dx, dy, rvx, rvy), 0, FOLD_DRIFT_TIME);
    if (separationAfter(dx, dy, rvx, rvy, closest) < s.r + enemy.r) return false;
    return !this.fallsIn(0, landing);
  }

  /** Which way this enemy will face that many seconds from now, if it keeps turning as it does now. */
  facingAfter(enemy: Ship, seconds: number): Radians {
    const turning = Number(!!enemy.prev.left) - Number(!!enemy.prev.right);
    return turned(enemy.angle, times(toRadians(enemy.cfg.turnRate), turning * statMultiplier(enemy, 'turnMultiplier') * seconds));
  }

  /** Start a buff (a ram, an evasive field, a dead stop or a boost)? Also steers a ram, through `sit`. */
  wantBuff(ab: BuffAbility, sit: Situation, affordable: boolean): boolean {
    const s = this.ship;
    const { enemy, distance, danger } = sit;
    // Already charging: keep the prow on the enemy, whether or not another charge is ready.
    if (ab.ramDamage && s.buff?.ab === ab) { sit.thrustOverride = sit.ramming = true; return false; }
    // With too few of us left to live through a hard knock, charge them, with or without the energy for the boost.
    if (enemy && !danger && distance <= RAM_DISTANCE && this.lastChargePays(ab, enemy, sit)) {
      sit.thrustOverride = sit.ramming = true;
      return affordable && sit.noseWithin(RAM_AIM);
    }
    if (!affordable) return false;
    if (ab.ramDamage) {
      // Line up the prow first (only when there's energy to spare), then charge.
      if (!enemy || danger || distance > RAM_DISTANCE) return false;
      if (s.energy >= ab.energyCost + RAM_SPARE_ENERGY) sit.ramming = true;
      return sit.noseWithin(RAM_AIM);
    }
    if (ab.evadeChance) return this.incoming(EVADE_WARNING) || (guardLeft(s) < EVADE_WARNING && this.beamOnMe());
    if (ab.zeroVelocity) return sit.fallingIntoBody(1);
    if (danger) { sit.thrustOverride = true; return true; }
    return !!enemy && distance > BOOST_DISTANCE && sit.aimedWithin(BOOST_AIM);
  }

  /** Is it time to die ramming this enemy? Only if that takes them along, or as the last of our side, with no more to come; not while there is a power-up to fetch. */
  lastChargePays(ab: BuffAbility, enemy: Ship, sit: Situation): boolean {
    const w = this.world, s = this.ship;
    if (!ab.kamikaze || s.crew > KAMIKAZE_CREW || sit.fetch || this.isTransport(enemy) || isGuarded(enemy) || s.side === w.tasked) return false;
    return enemy.crew <= ab.kamikaze || !w.ships.some((o) => o.side === s.side && ((o !== s && o.alive) || shipsToCome(w, o) > 0));
  }

  /** Is there a shot or drone this near to clear away? (Not a claw: that is on its ship's chain.) */
  wantFlak(within: number): boolean {
    const w = this.world, s = this.ship, near = (e: Point) => w.arena.distance(s, e) < within;
    return w.projectiles.some((p) => isLoose(p) && !p.tether && p.owner.side !== s.side && near(p)) || w.drones.some((d) => d.alive && d.owner.side !== s.side && near(d));
  }

  /** Jump back to where we came from? Once there is no energy left to shoot with here, or if we fall. (The drive takes too long to get away from a shot.) */
  wantWayBack(sit: Situation, other: Ability | undefined): boolean {
    return sit.fromBody() || (isWeapon(other) && this.ship.energy < shotCost(other));
  }

  /** Are enough knives circling us, and the enemy near enough for them to get to but not for them to go by themselves, to throw them all at once? */
  wantKnives(enemy: Ship): boolean {
    const w = this.world, s = this.ship, knives = w.projectiles.filter((p) => p.alive && p.owner === s && p.orbit && !p.launched);
    if (knives.length < KNIVES_TO_THROW || enemy.cloak > 0 || isGuarded(enemy)) return false;
    const { orbit, speed } = knives[0], gap = w.arena.distance(s, enemy);
    return gap > orbit!.strikeRange && gap < speed * (orbit!.strikeTime || Infinity) * KNIFE_REACH;
  }

  /** Set off a field around us, with the energy for it? */
  wantArea(ab: AreaAbility, sit: Situation): boolean {
    const s = this.ship;
    const { enemy, distance } = sit;
    if (ab.status) return !!enemy && distance < ab.radius * AREA_STATUS_REACH + enemy.r;
    if (ab.throwsKnives && enemy && s.energy >= s.cfg.energy.max * KNIFE_ENERGY && this.wantKnives(enemy)) return true;
    // Turning shots around is worth it behind a shield too; clearing them away isn't.
    const threats = this.threatsWithin(ab.radius, !ab.subvert);
    if (threats >= AREA_THREATS || (ab.subvert && threats >= 1 && s.energy >= s.cfg.energy.max * EFFECTOR_SPARE_ENERGY)) return true;
    return (!ab.subvert || ab.push > 0) && !!enemy && !this.isTransport(enemy) && distance < ab.radius * AREA_PUSH_REACH + enemy.r;
  }

  /**
   * Would a blink leave us clear of the central body? If we are already falling
   * into it, anywhere will do: want() then only jumps when pointed away from it. (A blink that would end
   * inside the body comes out right beside it, so that is no safer.)
   */
  safeLanding(ab: BlinkAbility, sit: Situation): boolean {
    const w = this.world, s = this.ship;
    const landing = w.arena.pointFrom(s, s.angle, ab.distance);
    return w.solidBodies().every((b) => (b === sit.body && sit.fromBody()) || w.arena.distance(landing, b) >= this.safeDistance(b) + BLINK_LANDING_ROOM);
  }

  /**
   * Reverse course without turning? Yes when it throws us clear of the central body,
   * or stops us flying into an enemy we are already close to while the guns
   * keep pointing at it. (Reversing to win back an enemy we are drifting away
   * from lost more fights than it won in the balance sim.)
   */
  wantReverse(sit: Situation): boolean {
    const s = this.ship;
    if (sit.fallingIntoBody(REVERSE_FALL_SHARE)) return speedToward(s.vx, s.vy, sit.bodyDx, sit.bodyDy, Math.max(sit.bodyDistance, 1)) > 0;
    if (!sit.enemy || sit.danger) return false;
    const fast = s.cfg.maxSpeed * REVERSE_SPEED;
    return sit.distance < sit.preferredRange * REVERSE_TOO_CLOSE && sit.closingSpeed > fast;
  }

  /** Is this the moment to turn back and leave a tear between us and the enemy, with none of ours round here yet? */
  wantTear(tear: TearConfig, sit: Situation): boolean {
    const w = this.world, s = this.ship;
    if (!sit.enemy || this.isTransport(sit.enemy) /* (tears don't slow them) */ || sit.danger || sit.closingSpeed < TEAR_CLOSING_SPEED || sit.distance > tear.radius * TEAR_REACH) return false;
    return !w.zones.some((z) => z.pace !== undefined && z.owner === s && w.arena.distance(z, s) < 2 * z.radius);
  }

  /**
   * Is our crystal, storm or singularity where it should be let go: next to what it flies at (not a singularity), or (not a crystal) past it? That is the
   * enemy, or a decoy that draws the shot. While the enemy is cloaked, the shot flies on toward where it was.
   */
  reached(shot: Projectile, ab: ProjectileAbility, enemy: Ship | null): boolean {
    const { arena } = this.world;
    const lure = this.world.lureOf(this.ship, shot);
    const target = lure?.kind === 'drone' ? lure : enemy;
    if (!target) return false;
    const near = ab.zone ? ab.zone.radius * STORM_OPEN_SHARE : BURST_DISTANCE;
    // (One that opens a well should hit: it does its damage then, and opens there anyway.)
    if (!ab.well && arena.distance(shot, target) <= near + target.r) return true;
    // (Past it: as near as it will come, if both keep drifting as they do now.)
    const past = timeOfClosestApproach(arena.dx(shot, target), arena.dy(shot, target), target.vx - shot.vx, target.vy - shot.vy) <= 0;
    // (Nor is a well past an enemy that draws away ahead of it: it would open on our own nose.)
    return ab.well ? past && !within(normAngle(arena.bearing(shot, target) - courseOf(shot)), QUARTER_TURN) : !!ab.zone && past;
  }

  /** Fire (or keep holding) a projectile weapon? */
  wantShot(slot: Slot, ab: ProjectileAbility, sit: Situation, affordable: boolean): boolean {
    const w = this.world, s = this.ship;
    const { enemy, distance } = sit;
    const range = abilityRange(s, ab);
    if (ab.holdCharge) {
      const charge = s.holdCharge;
      if (charge?.slot === slot) {
        // Keep charging until it's worth it, then let go once lined up.
        if (!enemy) return false;
        const charged = charge.t / ab.holdCharge.maxTime;
        return !(charged >= CHARGED_ENOUGH && sit.aimedWithin(sit.hitTolerance(this.minimumAim.chargedShot, enemy.r)) && distance < range && !this.stoppedByShield(ab, sit));
      }
      if (s.heldShot[slot]) return false;
      return affordable && !!enemy && distance < range * CHARGE_START_RANGES && sit.aimedWithin(CHARGE_START_AIM);
    }
    if (ab.spawnAt === 'enemy') return affordable && !!enemy && distance < (ab.range ?? 0);
    if (ab.orbit) return affordable && !!enemy && distance < ORBIT_SHOT_DISTANCE;
    if (ab.explode?.hurtsOwner && enemy && distance < ab.explode.radius + s.r + OWN_BLAST_ROOM) return false; // too close to throw a nova
    if (ab.burstOnRelease) {
      // Hold while our crystal or storm flies; let go when it is next to the enemy.
      const mine = w.projectiles.find((p) => isOwn(p, s, ab));
      if (mine) return mine.age < mine.lifetime - BURST_BEFORE_END && !this.reached(mine, ab, enemy);
      // Our shot is gone but the key is still down: let go so the next press fires.
      if (s.heldShot[slot]) return false;
    }
    if (ab.tether && w.projectiles.some((p) => isOwn(p, s, ab))) return !s.prev[slot] && this.rockWouldHit(ab, enemy); // (a fresh press lets it fly)
    if (!enemy || !affordable) return false;
    if (ab.well?.coreRadius && distance < SINGULARITY_ROOM) return false; // it would pull us in as well
    if (ab.tether && s.tether) return false; // already hooked: save the energy
    if (ab.triggerRadius) return distance < MINE_DISTANCE;
    if (goesAllRound(ab)) {
      // A wide burst: fire when anything hostile is in its range.
      return this.hostileWithin(range + WIDE_SHOT_MARGIN) || distance < range + enemy.r;
    }
    // A storm needn't hit: it is enough that it opens over the target.
    const size = ab.zone ? enemy.r + ab.zone.radius * STORM_OPEN_SHARE : enemy.r, off = ab.zone && sit.stormOff !== undefined ? sit.stormOff : sit.aimOff;
    const tolerance = ab.homing ? HOMING_AIM : sit.hitTolerance(this.minimumAim.shot, size) + toRadians(ab.spread ?? degrees(0)) * SPREAD_TOLERANCE_SHARE;
    if (this.hitsHarderSoon(distance) && s.energy < s.cfg.energy.max) return false; // the energy is worth more there, unless the battery is full
    return distance < range && (within(off, tolerance) || (!!ab.aimsItself && enemy.cloak <= 0) || this.willTrip(ab, enemy)) && !this.bombsUs(ab, enemy);
  }

  /** Are we on our way in, to change there to a mode that hits harder? */
  hitsHarderSoon(distance: number): boolean {
    const s = this.ship, change = abilityOfType(s.cfg, 'transform');
    return !!change && !s.mode && change.damageMultiplier > 1 && distance >= dogfightDistance(s);
  }

  /** Would a rock that our claw whirls round us hit the enemy, let go now? */
  rockWouldHit(ab: ProjectileAbility, enemy: Ship | null): boolean {
    if (!enemy || enemy.cloak > 0) return false;
    const w = this.world;
    const rocks = whirledRocks(w, this.ship, ab), slowed = letGoShare(w, rocks);
    return rocks.some((a) => {
      const dx = w.arena.dx(a, enemy), dy = w.arena.dy(a, enemy), rvx = enemy.vx - a.vx * slowed, rvy = enemy.vy - a.vy * slowed;
      const t = timeOfClosestApproach(dx, dy, rvx, rvy);
      return t > 0 && t < ROCK_FLIGHT_MAX && separationAfter(dx, dy, rvx, rvy, t) < (a.r + enemy.r) * ROCK_AIM;
    });
  }

  /** Would this bomb, thrown now, pass near enough to the enemy for its proximity trigger, once we are out of its blast? */
  willTrip(ab: ProjectileAbility, enemy: Ship): boolean {
    const near = proximityOf(ab);
    if (!near || ab.homing || ab.drift) return false;
    const w = this.world, s = this.ship, { arena } = w, step = BOMB_FORECAST_STEP;
    const bomb = this.thrownNow(ab), us = { x: s.x, y: s.y, vx: s.vx, vy: s.vy }, them = { x: enemy.x, y: enemy.y, vx: enemy.vx, vy: enemy.vy }, falls = !this.isTransport(enemy);
    for (let t = step; t < Math.min(shotLifetime(s, ab) || Infinity, BOMB_LOOK_AHEAD_MAX); t += step) {
      w.integrate(bomb, ab.gravity, step);
      flyOn(w, us, true, step);
      flyOn(w, them, falls, step);
      if (w.solidBodies().some((b) => lasts(b, t) && arena.touching({ ...bomb, r: ab.radius }, b))) return false;
      const clear = !ab.explode!.hurtsOwner || arena.distance(bomb, us) > ab.explode!.radius + s.r;
      if (clear && t > w.game.combat.projectileArmTime && arena.distance(bomb, them) < (near + enemy.r) * TRIP_AIM) return true;
    }
    return false;
  }

  /** Where a shot fired now would start, and how fast. (Takes it to leave the nose, straight ahead.) */
  thrownNow(ab: ProjectileAbility): Moving & { speed: number } {
    const s = this.ship, ownSpeed = ab.inheritVelocity ? ab.inheritFraction ?? 1 : 0;
    return { ...this.world.arena.pointFrom(s, s.angle, s.r), vx: s.vx * ownSpeed + cos(s.angle) * ab.speed, vy: s.vy * ownSpeed + sin(s.angle) * ab.speed, speed: ab.speed };
  }

  /**
   * Would the blast of this bomb, thrown now, catch us too? Either because an enemy can shoot it down on the
   * way, or because it meets something (or runs out of time) while we are near, if everything keeps drifting
   * as it does now. (Takes it to leave the nose, straight ahead. Its proximity trigger never catches us: it waits until we are clear.)
   */
  bombsUs(ab: ProjectileAbility, enemy: Ship): boolean {
    if (!ab.explode?.hurtsOwner) return false;
    const w = this.world, s = this.ship, { arena } = w;
    const theirs = (b: { owner: Ship }) => b.owner.side !== s.side;
    const canBeShot = ab.shootable || ab.stoppedByShots;
    const shots = w.projectiles.filter((p) => isLoose(p) && theirs(p) && (canBeShot || p.destroysProjectiles || (!ab.fuse && (p.shootable || p.stoppedByShots))));
    // A shot that steers comes for us, so it crosses the bomb's path.
    if (shots.some(steers) || this.visibleEnemies().some((e) => this.gunsBear(e, e === enemy ? undefined : arena.distance(s, e) - ab.explode!.radius, !canBeShot))) return true;

    const bomb = this.thrownNow(ab);
    const us = { x: s.x, y: s.y, vx: s.vx, vy: s.vy };
    const drifting = (b: Moving & { speed?: number }, r: number, falls: boolean, left = Infinity, ship = false) => ({ speed: b.speed, x: b.x, y: b.y, vx: b.vx, vy: b.vy, reach: r + ab.radius, falls, left, ship });
    const inTheWay = [
      ...w.solidBodies().map((b) => drifting(b, b.r, false, b.kind === 'well' ? b.t : Infinity)),
      ...shots.map((p) => drifting(p, p.r + SHOT_TOUCH_ROOM, p.gravity, p.lifetime ? p.lifetime - p.age : Infinity)),
      ...w.zones.filter((z) => z.shredsShots && theirs(z)).map((z) => drifting(z, z.radius, false, z.t)),
      // A bomb on a timer flies on through these.
      ...(ab.fuse ? [] : w.hostileTargets(s)).map((b) => drifting(b, b.r, b.kind === 'ship' || (b.kind === 'drone' && b.type === 'decoy'), Infinity, b.kind === 'ship')), // other drones fly
      ...(ab.fuse ? [] : w.solidAsteroids()).map((a) => drifting(a, a.r, true)),
    ];
    const walls = w.walls.filter(theirs);
    const step = BOMB_FORECAST_STEP;
    /** Do they touch within the next step? (A fast shot can be past it by the end of one.) */
    const meets = (b: (typeof inTheWay)[number], t: number) => {
      if (t > b.left) return false;
      const dx = arena.dx(bomb, b), dy = arena.dy(bomb, b), rvx = b.vx - bomb.vx, rvy = b.vy - bomb.vy;
      return separationAfter(dx, dy, rvx, rvy, clamp(timeOfClosestApproach(dx, dy, rvx, rvy), 0, step)) < b.reach;
    };
    const lookAhead = Math.min(shotLifetime(s, ab), BOMB_LOOK_AHEAD_MAX);
    for (let t = 0, stopped = false; t < lookAhead && !stopped; t += step) {
      stopped = inTheWay.some((b) => meets(b, t)) || walls.some((wall) => t <= wall.t && wallDist(w, wall, bomb) < ab.radius + SHOT_TOUCH_ROOM);
      w.integrate(bomb, ab.gravity, step);
      flyOn(w, us, true, step);
      for (const b of inTheWay) { if (b.ship) flyOn(w, b, b.falls, step); else w.integrate(b, b.falls, step); }
    }
    return arena.distance(bomb, us) < ab.explode.radius + s.r + OWN_BLAST_ROOM;
  }

  /** Can the enemy hit something coming from us without turning far? It can turn its guns that far (or its nose) in the time a bomb takes to get clear of us. With `distance`, only what reaches that far counts, and with `beamsOnly`, only beams, which destroy any shot. */
  gunsBear(enemy: Ship, distance?: number, beamsOnly = false): boolean {
    const offNose = normAngle(this.world.arena.bearing(enemy, this.ship) - enemy.angle);
    const bears = (side: Degrees) => within(normAngle(offNose - toRadians(side)), GUNS_AWAY);
    return ([enemy.cfg.primary, enemy.cfg.secondary]).some((ab) => {
      if (beamsOnly && !isBeam(ab) && !burns(ab)) return false;
      if (distance !== undefined && (ab?.type === 'area' ? ab.radius : abilityRange(enemy, ab) || -Infinity) < distance) return false;
      if (ab?.type === 'beam' && ab.autoAim) return true;
      if (ab?.type === 'area' && ab.subvert) return true; // it turns the bomb round
      if (ab?.type === 'projectile' && goesAllRound(ab)) return true;
      return ab?.type === 'projectile' && !!ab.sides?.length ? ab.sides.some(bears) : bears(degrees(0));
    });
  }

  /** Fire a beam? */
  wantBeam(ab: BeamAbility, sit: Situation, affordable: boolean): boolean {
    const w = this.world, s = this.ship;
    const { enemy, target } = sit;
    if (ab.firesOnRelease) return this.wantHeldBeam(ab, sit, affordable);
    if (ab.autoAim) {
      // (Asteroids alone aren't worth the energy: one that we would hit is for avoidAsteroids, which fires only at one ahead.)
      const targets = affordable ? w.autoTargets(s, ab).filter((t) => t.kind !== 'asteroid' && !stopsOnBody(w, s, ab.range, w.arena.bearing(s, t), t)) : [];
      // Beams for every shot cost the same for one as for ten, so they wait until a shot is about to hit, or is nearly close enough for its blast to.
      // Not for a mine, which may never come nearer, nor with a drone about: either way, the shots in range keep them off the enemy.
      if (ab.everyShot && targets[0]?.kind === 'projectile') {
        const shots = targets.filter((t) => t.kind === 'projectile');
        return this.incoming(EVERY_SHOT_WARNING, shots) || shots.some((p) => p.triggerRadius > 0)
          || w.drones.some((d) => d.alive && d.owner.side !== s.side && w.arena.distance(s, d) - d.r <= ab.range);
      }
      return targets.length > 0;
    }
    if (!enemy || !target || !affordable) return false;
    if (!this.hasSuperweaponEnergy(ab)) return false;
    if (this.wouldHit(ab, sit, target)) return true;
    // Lightning gets to it as well from a rock, a drone, a shot or the central body, which is no use while it is shielded.
    return guardLeft(enemy) <= 0 && arcsOnTo(w, s, ab, s.angle, ab.width, enemy);
  }

  /** A battery-draining superweapon waits for a full-ish battery. */
  hasSuperweaponEnergy(ab: BeamAbility): boolean { return !ab.scalesWithEnergy || this.ship.energy >= this.ship.cfg.energy.max * this.cfg.superweaponCharge; }

  /** Start charging, or go on holding, a beam that fires when its key is let go? */
  wantHeldBeam(ab: BeamAbility, sit: Situation, affordable: boolean): boolean {
    const { charging } = this.ship, { enemy, target, distance } = sit;
    // Once it is charged, hold it until it would hit, and not a shield.
    if (charging?.ab === ab) return charging.t > 0 || !enemy || !target || (target === enemy && (guardLeft(enemy) > 0 || lightPasses(enemy))) || !this.wouldHit(ab, sit, target);
    return affordable && !!enemy && this.hasSuperweaponEnergy(ab) && distance < ab.range * CHARGE_START_RANGES && sit.aimedWithin(CHARGE_START_AIM);
  }

  /** Would this beam, fired now, hit our target? */
  wouldHit(ab: BeamAbility, sit: Situation, target: Target): boolean {
    const w = this.world, s = this.ship, { distance } = sit;
    const reach = beamReach(ab.look, ab.width ?? 3, distance - s.r, ab.range); // a tendril's writhing band is wider than its line
    const tolerance = ab.sweepArc ? toRadians(degrees(ab.sweepArc / 2)) : sit.hitTolerance(this.minimumAim.beam, sit.enemy!.r + reach);
    const hidden = ab.sweepArc ? behindBody(w, s, ab.range, target) : stopsOnBody(w, s, ab.range, s.angle, target);
    return distance < abilityRange(this.ship, ab) + sit.enemy!.r && sit.aimedWithin(tolerance) && !hidden;
  }

  /** Is there the energy to start holding this ability, or are we holding it already? */
  canHold(ab: ChannelAbility): boolean { return this.ship.channel === ab || this.ship.energy > HOLD_START_ENERGY; }

  /** Hold a channelled ability (light wall, burn, web or tractor)? */
  wantChannel(ab: ChannelAbility, sit: Situation): boolean {
    const w = this.world, s = this.ship;
    const { enemy, target, distance } = sit;
    if (!enemy || !target || !this.canHold(ab)) return false;
    // A light wall goes up when the enemy is behind us.
    if (ab.trail) return distance < TRAIL_DISTANCE && sit.noseBeyond(TRAIL_ANGLE);
    if (ab.damagePerSecond > 0 && ab.trackArc > 0) {
      // It aims itself at what is in its arc. That may be a drone, which isn't worth the energy.
      const tracked = trackedTarget(w, s, ab);
      if (tracked) return (tracked.target.kind === 'ship' ? guardLeft(tracked.target) <= 0 : tracked.target.kind === 'transport' || (tracked.target.kind === 'drone' && tracked.target.type === 'decoy')) && !stopsOnBody(w, s, ab.range, turned(s.angle, tracked.aim), tracked.target);
      // With nothing to track (it can't see a cloaked ship, as we may close by) it goes straight ahead.
    }
    if (ab.damagePerSecond > 0) return distance < ab.range + enemy.r && sit.aimedWithin(sit.hitTolerance(this.minimumAim.burn, enemy.r)) && !stopsOnBody(w, s, ab.range, s.angle, target);
    if (enemy.cloak > 0) return false; // neither a web nor a tractor can grip a cloaked ship
    // Both grip the enemy itself, never the decoy we may be aiming at.
    const gap = this.world.arena.distance(s, enemy);
    // A web that reaches further than we like to fight leaves the energy for our guns until they are near.
    if (!ab.pullForce && gap > sit.preferredRange && s.energy < (s.cfg.primary?.energyCost ?? 0) * (s.channel === ab ? WEB_SHOTS_TO_KEEP : WEB_SHOTS_TO_SPARE)) return false;
    if (!ab.pullForce) return gap < ab.range && !within(normAngle(this.world.arena.bearing(enemy, s) - enemy.angle), WEB_FACING_AWAY);
    if (sit.fromBody()) return false; // the beam pulls us too, harder than a big ship's engine
    // A tractor reels the enemy in to where we like to fight, and no closer, so it
    // keeps the energy for the guns once they are there.
    return gap < ab.range && gap > Math.max(s.r + enemy.r + TRACTOR_HULL_GAP, sit.preferredRange);
  }

  /** Is there room on this enemy for another limpet, once those that are on their way have landed? */
  roomForLimpet({ limpet }: SummonAbility, enemy: Ship): boolean {
    const coming = this.world.drones.filter((d) => d.alive && d.type === 'limpet' && d.owner.side === this.ship.side).length;
    return !!limpet && (enemy.limpets?.length ?? 0) + coming < limpet.most;
  }

  /** Is any enemy shot or drone within `range` of us? */
  hostileWithin(range: number): boolean {
    const w = this.world, s = this.ship;
    return w.projectiles.some((p) => isLoose(p) && p.owner.side !== s.side && w.arena.distance(s, p) < range)
      || w.drones.some((d) => d.owner.side !== s.side && w.arena.distance(s, d) < range);
  }

  /** Does this enemy have a drone or a shot near enough for lightning to arc on to from it? */
  arcsOnFrom(enemy: Ship, range: number): boolean {
    const w = this.world, s = this.ship;
    return [...w.drones, ...w.projectiles.filter(isLoose)].some((e) => e.owner.side !== s.side && arcGap(w, enemy, e) < range);
  }

  /** Is something that hunts us (a homing or orbiting shot, a mine that chases, or a drone that isn't on us yet) close enough for a decoy to help? Not a leech: a decoy costs more than it saves us from one. */
  beingSought(): boolean {
    const w = this.world, s = this.ship;
    return w.projectiles.some((p) => isLoose(p) && p.owner.side !== s.side && (p.homing || p.orbit || p.drift) && w.arena.distance(s, p) < DECOY_SHOT_DISTANCE)
      || w.drones.some((d) => d.owner.side !== s.side && chasesDecoys(d) && d.type !== 'leech' && w.arena.distance(s, d) < DECOY_DRONE_DISTANCE);
  }

  /** How much is coming at us within `radius`: one for each enemy shot (without those that our own shield will stop, if `unshielded`), DRONE_THREAT for each drone. */
  threatsWithin(radius: number, unshielded = false): number {
    const w = this.world, s = this.ship;
    let threats = 0;
    for (const p of w.projectiles) if (isLoose(p) && p.owner.side !== s.side && w.arena.distance(s, p) < radius && !(unshielded && this.shieldStops(p))) threats++;
    for (const d of w.drones) if (d.owner.side !== s.side && w.arena.distance(s, d) < radius) threats += DRONE_THREAT;
    return threats;
  }

  /** Should our fighters be home to guard us? While missiles or drones are coming for us, and until those are well gone. */
  wantGuard(): boolean {
    const w = this.world, s = this.ship, reach = s.recalled ? GUARD_ENDS : GUARD_STARTS;
    return w.projectiles.some((p) => isLoose(p) && p.owner.side !== s.side && (p.shootable || p.stoppedByShots) && !(p.orbit && !p.launched) && w.arena.distance(s, p) < reach)
      || w.drones.some((d) => d.alive && d.owner.side !== s.side && !d.returning && d.type !== 'decoy' && w.arena.distance(s, d) < reach);
  }

  /** Is a beam of any enemy we can see bearing on us, in range and able to fire? */
  beamOnMe(): boolean { return this.visibleEnemies().some((e) => this.beamOf(e)); }

  /** Is a beam of this one? */
  beamOf(enemy: Ship): boolean {
    const w = this.world, s = this.ship;
    const distance = w.arena.distance(s, enemy);
    return (['primary', 'secondary'] as const).some((slot) => {
      const beam = enemy.cfg[slot];
      if (!isBeam(beam) && !burns(beam)) return false;
      const held = isBeam(beam) && beam.firesOnRelease; // it waits for a clear shot
      const hidden = (held || enemy.charging?.ab !== beam) && behindBody(w, enemy, beam.range, s); // (one that is charging may come round the central body before it fires)
      const touches = !hidden && distance <= enemy.r + beam.range + s.r && this.beamBears(enemy, beam, distance) && ((isBeam(beam) && beam.pierces) || !this.behindAShip(enemy, distance)); // it starts at the enemy's nose
      // (Lightning can also get to us from whatever it hits first.)
      if (!touches && !(isBeam(beam) && this.lightningFinds(enemy, beam))) return false;
      if (held) return enemy.charging?.ab === beam && enemy.charging.t <= HELD_BEAM_WARNING;
      if (enemy.charging?.ab === beam) return true;
      if (enemy.sweep?.ab === beam && !enemy.sweep.hit.has(s.id)) return true; // it hits each ship once, but the next sweep may follow at once
      if (enemy.status.shutdown > BEAM_THREAT_TIME || (beam.type === 'beam' && (enemy.spool || enemy.charging))) return false;
      return isPowered(w, enemy, slot) && enemy.cd[slot] <= BEAM_THREAT_TIME;
    });
  }

  /** Does another ship, which its beams don't pass through, cover the whole of ours, as this enemy sees us? */
  behindAShip(enemy: Ship, distance: number): boolean {
    const { arena, ships } = this.world, toUs = arena.bearing(enemy, this.ship), ours = angularRadius(this.ship.r, distance);
    return ships.some((o) => {
      if (o === this.ship || !o.alive || o.side === enemy.side || lightPasses(o)) return false;
      const d = arena.distance(enemy, o);
      return d < distance && within(normAngle(arena.bearing(enemy, o) - toUs), angularRadius(o.r, d) - ours);
    });
  }

  /** Would this beam, fired now, arc on to us from the first thing it hits? (Of one that sweeps, we judge only where the nose points.) */
  lightningFinds(enemy: Ship, beam: BeamAbility): boolean {
    const w = this.world;
    if (beam.autoAim && !beam.sweepArc && beam.chargeTime <= 0) {
      const targets = w.autoTargets(enemy, beam);
      return targets.some((target, i) => arcsOnTo(w, enemy, beam, w.arena.bearing(enemy, target), beam.width, this.ship, new Set(targets.slice(0, i).map((t) => t.id)))); // (it passes the shots that those before it hit)
    }
    return arcsOnTo(w, enemy, beam, enemy.angle, beam.width, this.ship);
  }

  /**
   * Would this beam, fired now from an enemy this far off, touch us? Most go where the enemy's nose points,
   * and one that sweeps, or tracks and has found nobody yet, covers its arc to each side of it. One that aims itself picks its own target, which may
   * be a shot or a drone of ours, with us in the way. (One that charges first does neither, as in `useAbility`.)
   */
  beamBears(enemy: Ship, beam: BeamAbility | ChannelAbility, distance: number): boolean {
    const { arena } = this.world, s = this.ship;
    const toUs = arena.bearing(enemy, s);
    const width = beam.width * Math.sqrt(enemy.charging?.ab === beam ? enemy.charging.mult ?? 1 : 1); // the whole battery makes it wider, as in `updateOngoing`
    const touch = s.r + beamReach(beam.look, width, distance - enemy.r, beam.range);
    const hull = angularRadius(touch, Math.sqrt(Math.max(0, distance * distance - touch * touch))); // to the line that just touches us
    const instant = isBeam(beam) && beam.chargeTime <= 0 ? beam : null;
    if (instant?.autoAim && !instant.sweepArc) {
      return this.world.autoTargets(enemy, instant).some((target) => target === s || (arena.distance(enemy, target) > distance && within(normAngle(arena.bearing(enemy, target) - toUs), hull)));
    }
    const tracked = beam.type === 'channel' ? trackedTarget(this.world, enemy, beam) : null;
    if (tracked) return tracked.target === s || within(normAngle(toUs - enemy.angle - tracked.aim), hull);
    const arc = toRadians(degrees((instant?.sweepArc ?? (beam.type === 'channel' ? beam.trackArc : 0)) / 2));
    return within(normAngle(toUs - enemy.angle), Math.max(BEAM_THREAT_AIM, arc + hull));
  }

  /** Is our own shield up, and will it still be when this shot has done all it can to us? (What works through a shield, a tether or a gravity well, it never stops.) */
  shieldStops(p: Projectile): boolean {
    const { arena } = this.world, s = this.ship, guard = guardLeft(s);
    if (guard <= 0 || p.tether || p.well) return false;
    const dx = arena.dx(s, p), dy = arena.dy(s, p), distance = hypot(dx, dy);
    const closingSpeed = speedToward(s.vx - p.vx, s.vy - p.vy, dx, dy, Math.max(distance, 1));
    const arrival = p.fuse ? (p.lifetime ? this.untilBlast(p) : Infinity) : Math.max(0, distance - s.r - (sparesOwnerYet(this.world, p) ? p.triggerRadius : tripsFrom(p))) / Math.max(1, closingSpeed);
    return guard > arrival + (p.zone?.duration ?? 0) + (p.flak?.duration ?? 0); // a storm goes on for a while
  }

  /** In how many seconds this bomb on a timer goes off: when its time is up, or on the central body or a singularity if it flies into one first. */
  untilBlast(p: Projectile): number {
    const { arena } = this.world, left = p.lifetime - p.age, speed = speedOf(p);
    if (!(speed > 0)) return left;
    const way = new Ray(arena, p.x, p.y, courseOf(p));
    return Math.min(left, ...this.world.solidBodies().map((b) => {
      const landing = (way.entry(b, b.r + p.r, speed * left) ?? Infinity) / speed;
      return lasts(b, landing) ? landing : left;
    }));
  }

  /**
   * Is an enemy shot about to hit us within `t` seconds? A shot that is
   * closing on us but will pass wide of everything it could hurt us with
   * doesn't count, unless it steers. Nor does one that our own shield stops. A mine hits from as far off as it goes off,
   * and one that we would shoot down, if it is among `toShoot`, from as far off as the blast, storm or cloud it leaves can hurt us. (Then only those count.)
   * A bomb on a timer hits when it goes off, if we are still in its blast then: a shield raised sooner may not last until it.
   */
  incoming(t: number, toShoot: readonly Projectile[] | null = null): boolean {
    const w = this.world, s = this.ship;
    for (const p of toShoot ?? w.projectiles) {
      if (!isLoose(p) || p.owner.side === s.side) continue;
      const dx = w.arena.dx(s, p), dy = w.arena.dy(s, p);
      const distance = hypot(dx, dy);
      if (p.fuse && p.lifetime && !toShoot) {
        const left = this.untilBlast(p);
        if (left < t && !this.shieldStops(p) && separationAfter(dx, dy, p.vx - s.vx, p.vy - s.vy, left) < s.r + p.r + harmReach(p)) return true;
        continue;
      }
      // Our velocity as the shot sees it: how fast the gap between us is closing.
      const closingSpeed = speedToward(s.vx - p.vx, s.vy - p.vy, dx, dy, Math.max(distance, 1));
      if (!(closingSpeed > 0 && (distance - s.r - (toShoot ? harmReach(p) : tripsFrom(p))) / closingSpeed < t)) continue;
      if (this.shieldStops(p)) continue;
      if (steers(p)) return true;
      // How near will it come, if we both keep going straight?
      const rvx = p.vx - s.vx, rvy = p.vy - s.vy;
      const when = timeOfClosestApproach(dx, dy, rvx, rvy);
      // Hardly moving relative to us and this close: it is as near as it will get.
      if (!Number.isFinite(when)) return true;
      if (separationAfter(dx, dy, rvx, rvy, Math.max(0, when)) < s.r + p.r + harmReach(p)) return true;
    }
    return false;
  }
}

/** Will this body still be there in `t` seconds? A singularity collapses. */
const lasts = (b: SolidBody, t: number): boolean => b.kind !== 'well' || t < b.t;

/** For how many seconds yet nothing can hurt this ship: a shield of its own or from a power-up, or the moment after a blink or a rewind. */
function guardLeft(s: Ship): number { return Math.max(s.shield, s.invuln); }

/** Can this shot still turn toward us? Then where it is heading now says little about whether it will hit. */
function steers(p: Projectile): boolean {
  return !!(p.homing || p.drift || p.orbit || p.returns);
}

/** From how far off an enemy sets this shot off: the trigger of a mine or of a bomb, 0 if it has to touch. */
function tripsFrom(shot: ProjectileAbility | Projectile): number {
  return Math.max(shot.triggerRadius ?? 0, proximityOf(shot));
}

/**
 * How far beyond its own edge a shot can hurt: the blast of a bomb, the
 * trigger distance of a mine, the storm, flak cloud or gravity well it will leave. For a
 * plain shot, just the margin we allow for neither of us flying dead straight.
 */
function harmReach(p: Projectile): number {
  return Math.max(NEAR_MISS_MARGIN, p.triggerRadius, p.explode?.radius ?? 0, p.zone?.radius ?? 0, p.flak?.radius ?? 0, p.well?.radius ?? 0);
}

/** Is this beam charged, and waiting for its key to be let go? */
function isHeldReady({ ab, t }: NonNullable<Ship['charging']>): boolean { return ab.firesOnRelease && t <= 0; }

function isWeapon(ab: Ability | undefined): ab is ProjectileAbility | BeamAbility | ChannelAbility {
  return !!ab && (ab.type === 'beam' || burns(ab) || (ab.type === 'projectile' && !ab.triggerRadius));
}

/** Is this a weapon that hits what is in front of the ship? Not one whose shots leave for the enemy, whatever is ahead. */
const shootsAhead = (ab: Ability | undefined): ab is ProjectileAbility | BeamAbility | ChannelAbility => isWeapon(ab) && !(ab.type === 'projectile' && ab.aimsItself);

/** This ship's storm, if it throws one. */
function stormOf(s: Ship): ProjectileAbility | undefined {
  return SLOTS.map((slot) => s.cfg[slot]).find((ab): ab is ProjectileAbility => ab?.type === 'projectile' && !!ab.zone);
}

/**
 * A special that saves us (an effector turning shots around, a dead stop before a crash, a jump away), so it is worth more
 * than keeping back a shot. Doing the same for Basilica's ram lost it fights, and for Hex Bloom's shutdown field
 * it made no difference.
 */
function isDefence(ab: Ability): boolean {
  return (ab.type === 'area' && !!ab.subvert) || (ab.type === 'buff' && !!ab.zeroVelocity) || (ab.type === 'teleport' && ab.destination !== 'behindEnemy');
}

/** Is this a held beam that burns? */
function burns(ab: Ability | undefined): ab is ChannelAbility {
  return ab?.type === 'channel' && ab.damagePerSecond > 0;
}

/** The energy one shot of this weapon takes, or a short burn with a held beam. */
function shotCost(ab: Ability): number {
  return ab.type === 'channel' ? ab.drainPerSecond * SHORT_BURN : ab.energyCost;
}

function isBeam(ab: Ability | undefined): ab is BeamAbility {
  return ab?.type === 'beam';
}

/** Within this, a ship that can change its mode changes to the one for dogfights. */
const dogfightDistance = (s: Ship): number => (s.cfg.ai?.preferredRange ?? DEFAULT_PREFERRED_RANGE) * DOGFIGHT_RANGES;

/** How far this ship, in the mode it is in, reaches with an ability. */
function abilityRange(s: Ship, ab: Ability | undefined): number {
  if (!ab) return 0;
  if (ab.type === 'beam' || ab.type === 'channel') return ab.range;
  if (ab.type === 'projectile') {
    if (ab.returns) return ab.speed * ab.returns.after * LONG_SHOT_RANGES;
    // A flak shell's cloud reaches past where the shell bursts.
    const reach = ab.speed * shotLifetime(s, ab);
    return (ab.homing ? reach * LONG_SHOT_RANGES : Math.min(reach * SHOT_RANGE_SHARE, PLAIN_SHOT_REACH)) + (ab.flak?.radius ?? 0);
  }
  return 0;
}
