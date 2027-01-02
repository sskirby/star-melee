// The things a World (src/sim/world/world.ts) simulates, and the events it reports.
// They are plain objects, not classes: online play copies them field by field
// (src/sim/netstate.ts), and the renderer keeps its meshes keyed by `id`.

import type {
  Ability,
  BeamAbility,
  BlinkAbility,
  BuffAbility,
  BurstConfig,
  ChannelAbility,
  Color,
  DroneType,
  FittedShip,
  ImprobabilityAbility,
  ImprobableEffect,
  Input,
  LimpetConfig,
  PowerUpKind,
  ProjectileAbility,
  PulseLook,
  RewindAbility,
  ShipConfig,
  Slot,
  StatusKind,
  SummonAbility,
  TeleportAbility,
  TransformAbility,
} from '../../config/types.ts';
import type { ConvoyConfig, MineConfig, PlatformConfig, TugConfig, WardConfig } from '../../config/mission-types.ts';
import type { Radians } from '../../maths/angles.ts';
import type { Moving, Point } from '../space/motion.ts';
import type { PartName } from './parts.ts';
import type { Side } from './sides.ts';
import type { ShipNumber } from './seats.ts';

/** A round body that collides. */
export interface Body extends Moving {
  id: number;
  kind: 'ship' | 'drone' | 'projectile' | 'asteroid' | 'platform' | 'transport' | 'mine' | 'part' | 'wreck' | 'ward';
  r: number;
  mass: number;
  alive: boolean;
}

export interface CentralBody extends Moving {
  kind: 'centralBody';
  r: number;
  mass: number;
}

/** What nothing moves or gets through: the central body, and the black hole in the middle of a singularity's well (World.solidBodies). */
export type SolidBody = CentralBody | Well;

/**
 * A new thing with every one of its fields named, also those it doesn't have yet (`carried: undefined`), so that all things of a kind have
 * the same fields in the same order for as long as they live. The JavaScript engine then knows where each field is, and doesn't have to
 * look it up. For the same reason, clear a field with `= undefined`, not `delete`.
 */
export type EveryField<T> = { [K in keyof Required<T>]: T[K] };

export interface Asteroid extends Body {
  kind: 'asteroid';
  hp: number;
  maxHp: number;
  /** Hanging on to a claw (src/sim/claw/cargo.ts). */
  carried?: Carried;
  /**
   * How much of an asteroid is there, 0 to 1: a new asteroid grows
   * in, and a shower asteroid shrinks away once it has wrapped and is out of sight.
   * Nothing hits or bumps an asteroid until it's whole (World.solidAsteroids).
   */
  presence: number;
  /** On its way from a belt to a shower or back, until it moves as the new one does (src/sim/asteroid/bend.ts). */
  bending?: boolean;
  /** Sent at a ship to protect (src/sim/missions/ward.ts), so not one of the arena's own. */
  sent?: boolean;
  /** A shower asteroid that has gone over an edge and wrapped round: it leaves once nobody can see it. */
  lapped?: boolean;
  /** A shower asteroid on its way out: shrinking, and no longer counted as one of the fight's asteroids. */
  leaving?: boolean;
}

/** An armed platform that circles the central body (src/sim/hazards/platform.ts). Its `mass` is 0: nothing moves it. */
export interface Platform extends Body {
  kind: 'platform';
  side: Side;
  spec: PlatformConfig;
  /** Where on its way round it is, seen from the central body. */
  orbit: Radians;
  /** Which way its gun points. */
  angle: Radians;
  hp: number;
  maxHp: number;
  /** Seconds until it fires, while it aims. 0 while it doesn't. */
  aim: number;
  /** Seconds until it may aim again. */
  rest: number;
  /** How far from the middle of the central body its orbit is. */
  out: number;
  /** How far it is on its way up from a new central body, or down into the one that goes (src/sim/hazards/launch.ts), from 0 to 1. Below 1 it does nothing, and nothing touches it. */
  presence: number;
  /** It is on its way down: out of its orbit, or back the way it came as it hadn't got there yet. */
  leaving?: 'dive' | 'back';
}

/** A mine of a field that circles the central body (src/sim/hazards/mine.ts). Its `side` is nobody's, and its `mass` 0: nothing moves it. */
export interface Mine extends Body {
  kind: 'mine';
  side: Side;
  spec: MineConfig;
  /** Where on its way round it is, and how far from the middle of the central body. */
  orbit: Radians;
  out: number;
  hp: number;
  /** Seconds until it blows up, once it is set off. 0 until then. */
  fuse: number;
  /** As for a platform. */
  presence: number;
  leaving?: 'dive' | 'back';
}

/** An unarmed ship of a convoy, which nobody flies (src/sim/missions/convoy.ts). Its `mass` is 0: nothing moves it off its way. */
export interface Transport extends Body {
  kind: 'transport';
  side: Side;
  spec: ConvoyConfig;
  angle: Radians;
  hp: number;
  maxHp: number;
  /** How far it has come from the first gate. */
  travelled: number;
}

/** A convoy that crosses the arena, from one gate to another. Its place is that of the gate it is headed for. */
export interface Convoy extends Point {
  id: number;
  kind: 'convoy';
  side: Side;
  spec: ConvoyConfig;
  /** From the first gate to the last: which way, and how far. */
  angle: Radians;
  length: number;
  /** How many transports it has, and how many of them have come in, were stopped, and got away. */
  count: number;
  sent: number;
  caught: number;
  away: number;
  /** Seconds until the next one comes in. */
  t: number;
  /** In a fight between two teams: how many of them have to be stopped for the others to win. */
  wins?: number;
}

/** A dead ship that two sides fight over, or that falls (src/sim/missions/tug.ts). Projectiles go past it, and ships fly over it. */
export interface Wreck extends Body {
  kind: 'wreck';
  spec: TugConfig;
  angle: Radians;
  /** The ship (id) that has it on its line, and how long that is. */
  by: number | null;
  length: number;
}

/** A ship to protect from asteroids until its jump drive is ready, which nobody flies (src/sim/missions/ward.ts). Its `mass` is 0: nothing moves it. */
export interface Ward extends Body {
  kind: 'ward';
  side: Side;
  spec: WardConfig;
  /** What it looks like: that of a ship. */
  look: Pick<ShipConfig, 'id' | 'model' | 'radius'>;
  angle: Radians;
  hp: number;
  maxHp: number;
  /** Seconds until the next asteroid is sent at it. */
  next: number;
}

/** A part of the flagship that can be shot off (src/sim/ship/flagship-hull.ts). It goes where its flagship does, so its `mass` is 0. */
export interface Part extends Body {
  kind: 'part';
  name: PartName;
  side: Side;
  owner: Ship;
  /** Which way its gun points, if it has one. */
  angle: Radians;
  hp: number;
  maxHp: number;
  /** Seconds until the nose gun fires, while it aims. 0 while it doesn't. */
  aim: number;
  /** Seconds until its gun may fire (or aim) again. */
  rest: number;
}

/** How far a flagship's fight has got (src/sim/turn/flagship.ts): its phase, the parts it has lost, and the seconds until its hangar launches again and until running into it hurts again. */
export interface FlagshipState {
  phase: 1 | 2 | 3;
  lost: PartName[];
  launch: number;
  ram: number;
}

/** Whose doing it is that a ship loses crew: a ship's, nobody's (an asteroid, a mine), or that of whoever's projectile had left the corrosion on it (HitRecord.corrode). */
export type HurtBy = Ship | 'corrosion' | null;

/** How something is hit. */
export interface Hit {
  /** Where: in its middle, if left out, as a crash or a blast that has no place of its own on the hull. */
  at?: Point;
  /** What struck it, so that the hit sounds like it. */
  by?: HitBy;
  /** Whose doing it is, for the record (World.record). */
  from?: HurtBy;
  /** It gets round any shield on one side of the hull, as a blast does, or is done by boarders who are inside. */
  past?: boolean;
  /** It flew into something, so a fatal crash can get a joke. */
  crash?: Ship['crashedInto'];
}

/** Is told who hits whom in a fight. */
export interface HitRecord {
  /** A ship is hit, and loses this many crew. */
  hurt(s: Ship, lost: number, from: HurtBy): void;
  /** A projectile of `from` leaves corrosion on a ship. */
  corrode(s: Ship, from: Ship): void;
}

/** Damage over time (corrosion) eating a ship's hull. */
export interface Dot {
  damage: number;
  left: number;
  interval: number;
  next: number;
  color: Color;
}

/** A limpet clamped to a ship's hull (clampOn, src/sim/drone/boarding.ts). */
export interface Limpet {
  id: number;
  /** What it does to the ship. */
  does: LimpetConfig;
  /** Where it holds on, from the ship's middle with its nose along x. */
  x: number;
  y: number;
  r: number;
  /** Whose it is, for the colour of its lights, and the colour of the hull it came from. */
  player: ShipNumber;
  hull: Color;
}

export interface Ship extends Body {
  /** What is left of its turn rate while it has a wreck on its line (src/sim/missions/tug.ts). */
  towing?: number;
  kind: 'ship';
  /** Whose ship it is: its place in World.ships, and its player's colour and keys. */
  player: ShipNumber;
  /** Which of its player's ships it is (World.fleets): 0 for the one that player started with, but for partners who share theirs. */
  nth: number;
  /** Which side it fights for. Ships on one side are allies: their weapons, drones and computer pilots leave each other alone. */
  side: Side;
  cfg: FittedShip;
  /** For a ship with gear: seconds until it can lay its next mine and its next bit of fire (src/sim/abilities/gear.ts), and how many volleys its swinging gun has fired (src/sim/ship/gear.ts). */
  gear?: { mine: number; fire: number; shots: number };
  /** For the Dominion's flagship. */
  flagship?: FlagshipState;
  angle: Radians;
  crew: number;
  crewMax: number;
  energy: number;
  /** Seconds until each slot can fire again. */
  cd: Record<Slot, number>;
  shield: number;
  invuln: number;
  /** Seconds until it can be hurt, for a ship that has just come through a gate: over at once when it uses an ability. */
  arriving: number;
  cloak: number;
  buff: { ab: BuffAbility; t: number } | null;
  /** The power-up that is still working for it, for `t` more seconds of `duration`. */
  boost: { what: PowerUpKind; t: number; duration: number } | null;
  /** A beam charging up, with `t` seconds to go: one that fires on release (firesOnRelease) is held at 0. */
  charging: { ab: BeamAbility; slot: Slot; t: number; mult?: number } | null;
  /** A sweeping beam: each target is hit once. */
  sweep: {
    ab: BeamAbility;
    t: number;
    hit: Set<number>;
    mult: number;
    /** How far off its aim it goes, from a gun that swings. */
    off?: Radians;
  } | null;
  /** A salvo under way in each slot: the volleys still to come, and the time to the next. */
  salvo: Record<
    Slot,
    { ab: ProjectileAbility; left: number; t: number; mult: number; size: number; lifetime: number } | null
  >;
  /** A teleport drive spooling, and where it goes `back` to if it is for the way back. */
  spool: { ab: TeleportAbility; t: number; back?: Point } | null;
  /** The ability being channelled this step (tractor beam, held beam, light wall). */
  channel: ChannelAbility | null;
  tractorTarget: Ship | null;
  /** Held abilities the battery cut out, waiting for it to charge up a little or for a fresh press. */
  ranDry: Record<Slot, boolean>;
  /** Damage owed by a held beam, paid in whole crew. */
  channelAcc: number;
  /** How far a held beam reaches this step (for drawing). */
  channelLength: number;
  /** The id of what it ends on there: null for nothing, or the central body. */
  channelOn: number | null;
  /** How far off the nose a held beam points this step: one that tracks swings to stay on its target. */
  channelAim: Radians;
  /** Which way it goes on from there, how far and what it ends on, if it bounced off something (a bank shot). */
  channelBounce: { angle: Radians; length: number; on: number | null } | null;
  /** A grapple line this ship fired. */
  tether: Tether | null;
  /** Status effects put on this ship by enemy weapons, in seconds left. */
  status: Record<StatusKind, number>;
  dots: Dot[];
  /** The limpets on its hull. Only on a ship that has caught one. */
  limpets?: Limpet[];
  /** Transforming ships: 0 = first mode, 1 = the other. */
  mode: number;
  modeAb?: TransformAbility;
  /** How much more damage its side shield soaks up. Only on a ship that has changed to a mode with one. */
  sideShield?: number;
  /** Are its fighters called back to guard it? Only on a ship that has done so. */
  recalled?: boolean;
  /** A projectile being charged while its key is held. */
  holdCharge: { ab: ProjectileAbility; slot: Slot; t: number } | null;
  /** Where the light wall being laid got to. */
  wallLast: [number, number] | null;
  /** Seconds until a light wall can hurt it again. */
  wallHitCooldown: number;
  /** Seconds until the fire of a hot exhaust burns it again. Only on a ship that has been in one. */
  burnCooldown?: number;
  /** Recent [x, y, vx, vy, angle] samples, kept only by ships that can rewind time. */
  trail: [number, number, number, number, Radians][] | null;
  trailTimer: number;
  trailMax: number;
  prev: Readonly<Partial<Input>>;
  /** During a shutdown: the keys that were already down when it began and haven't been let go since. */
  heldOver?: Record<Slot, boolean> | null;
  heldProjectile: Record<Slot, boolean>;
  centralBodyHitCooldown: number;
  /** Set when a crash finished the ship off: what it hit and how fast (see src/replay/joke.ts). */
  crashedInto: {
    what: 'centralBody' | 'singularity' | 'asteroid';
    speed: number;
    /** What the central body was called, which may be another a moment later. */
    name?: string;
  } | null;
  /** Seconds since it was lost. */
  lostFor: number;
  /**
   * A seat that nobody has flown from yet: 'free' for a ship that is called in early (src/fight-setup/ark-help.ts), and 'called' for one that
   * is on its way, from the start (Seat.arrives, Seat.joins) or since then, until that is there.
   */
  onCall?: 'free' | 'called';
  /** It is gone, but was not destroyed: it flew off (src/sim/missions/hold-out.ts). */
  flewOff?: boolean;
  /** It is gone, but was not destroyed: it fights for the other side now, from another seat (src/sim/gates/turncoat.ts). */
  changedSides?: boolean;
  /** It was lost, but comes back (src/sim/gates/phoenix.ts), and hasn't yet. */
  returns?: boolean;
  thrusting: boolean;
  muzzleIndex: number;
}

export interface Tether {
  target: Ship;
  t: number;
  reel: number;
  minLength: number;
  length: number;
}

export interface Drone extends Body {
  kind: 'drone';
  type: DroneType;
  owner: Ship;
  ab: SummonAbility;
  /** Who launched it, once a subverter has subverted it. Until then that is its owner. */
  launcher?: Ship;
  /** Which way a fighter circles its target: 1 or -1. */
  orbitWay: number;
  angle: Radians;
  crew: number;
  life: number;
  fireCd: number;
  acc: number;
  /** What is left for it to do on the hull it latched on to: energy to drain for a leech, seconds for a boarder. */
  drain: number;
  attached: Ship | null;
  offX?: number;
  offY?: number;
  color: Color;
  returning: boolean;
  /** Crew that a boarder is carrying off. Only on one that has caught some. */
  captives?: number;
}

/** The settings a projectile is made from: an ability, or a few fields for a burst shard or a drone's bolt. */
export type ProjectileSpec = Pick<
  ProjectileAbility,
  'damage' | 'radius' | 'lifetime' | 'color' | 'look' | 'gravity' | 'mass'
> &
  Partial<Omit<ProjectileAbility, 'type'>>;

export interface Projectile extends Body {
  kind: 'projectile';
  owner: Ship;
  /** The ability that fired it (null for burst shards and drone bolts). */
  ability: ProjectileAbility | null;
  /** Who launched it, once a subverter has subverted it. Until then that is its owner. */
  launcher?: Ship;
  angle: Radians;
  damage: number;
  age: number;
  lifetime: number;
  gravity: boolean;
  homing: ProjectileAbility['homing'] | null;
  drift: ProjectileAbility['drift'] | null;
  shootable: boolean;
  stoppedByShots: boolean;
  destroysProjectiles: boolean;
  triggerRadius: number;
  burst: BurstConfig | null;
  tether: ProjectileAbility['tether'] | null;
  well: ProjectileAbility['well'] | null;
  speed: number;
  mult: number;
  explode: ProjectileAbility['explode'] | null;
  fuse: boolean;
  zone: ProjectileAbility['zone'] | null;
  flak: ProjectileAbility['flak'] | null;
  corrode: ProjectileAbility['corrode'] | null;
  status: ProjectileAbility['status'] | null;
  pierces: boolean;
  piercesRocks: boolean;
  /** How many more hits it takes to shoot it down. */
  hitPoints: number;
  /** The projectiles that it has met and that both lived through: they hit each other only once. */
  struckBy?: Set<number>;
  hits: Set<number> | null;
  orbit: ProjectileAbility['orbit'] | null;
  launched: boolean;
  theta: Radians;
  returns: ProjectileAbility['returns'] | null;
  returning: boolean;
  bounces: number;
  /** How many times it can still bounce and turn on the enemy (a bank shot). */
  banks?: number;
  noFriendly: boolean;
  /** Id of the ship that has already dodged this projectile (mirage field). */
  missed?: number | null;
  /** Id of the ship a returning disc hit on the way out. */
  hitId?: number;
  color: Color;
  look: string;
  /** The ship that this claw holds on to. */
  grip?: Ship | null;
  /** A claw whirling its asteroids round its ship: how far it has gone, in radians, which way it is from the ship, and how much chain is out. */
  whirl?: { turned: number; at: Radians; radius: number } | null;
  /** This claw is back at its ship, and catches nothing more. */
  spun?: boolean;
}

/**
 * While the ships take their turns (takeTurns, src/sim/turn/turn.ts), or all zones burn, or all projectiles or drones move (together, src/sim/world/turns.ts): what keeps the order they take them in from mattering.
 * What one does to anything the others could notice waits here until all have done the same part of their turn.
 */
export interface Turns {
  after: (() => void)[];
  /** What was switched on that hits others, to do with the attacks: a dive's damage, an improbable swap. Null once they attack. */
  strikes: (() => void)[] | null;
  /** The ships out of crew, and how each blows up, once every hit of this part has landed. */
  dying: Map<Ship, () => void>;
  /** Projectiles and drones from this id on were launched in these turns: no beam hits them yet (isNew). */
  firstNew: number;
  /** What has been shot down, broken or blown up in these turns: a chain reaction (explode.chain) sets it off too, whichever came first. */
  destroyed: Set<Asteroid | Projectile | Drone | Ship | Platform | Transport | Part>;
  /** The bombs with `chain` that have gone off in these turns. */
  chains: ChainReaction[];
  /** Has those run their course, after everything else in a round. Null while there are none. */
  spreadChains: (() => void) | null;
}

/** Where an explosion is, and how far it reaches. */
export interface Blast extends Point {
  radius: number;
}

/** A bomb with `chain` going off: its blasts so far and the next ones, whom it has hurt, and the destroyed things it has set off (ids). */
export interface ChainReaction {
  bomb: Projectile;
  blasts: Blast[];
  next: Blast[];
  hurt: Set<number>;
  set: Set<number>;
}

/** A short-lived pocket of gravity (singularity), with a black hole of radius `r` in the middle that things crash into as into the central body (0: none). */
export interface Well extends Moving {
  id: number;
  kind: 'well';
  owner: Ship;
  r: number;
  GM: number;
  radius: number;
  softening: number;
  t: number;
  duration: number;
  color: Color;
  alive: boolean;
}

/**
 * An area that lingers for a while: a psychic storm, which burns whoever stays in it,
 * a flak cloud, which hits each thing that touches it once and shreds
 * enemy projectiles, the fire a hot exhaust leaves, a tear in spacetime, which
 * slows what is in it, or a way back, where a ship can teleport to again (src/sim/field/tear.ts).
 */
export interface Zone extends Moving {
  id: number;
  kind: 'zone';
  look: 'storm' | 'flak' | 'fire' | 'tear' | 'wayBack';
  owner: Ship;
  radius: number;
  dps: number;
  /** Crew (or asteroid health) taken from each enemy ship, drone or asteroid the first time it touches the zone. */
  damage: number;
  /** Destroys the enemy projectiles that touch it. */
  shredsProjectiles: boolean;
  t: number;
  duration: number;
  /** Damage owed to each target, by id, paid in whole crew. */
  acc: Record<number, number>;
  /** A tear in spacetime: enemy ships, projectiles and drones whose middle is in it move at this share of their speed. */
  pace?: number;
  /** Ids of the things the zone has already hit once (with `damage`). */
  hit: Record<number, boolean>;
  color: Color;
  alive: boolean;
}

/**
 * What a star or a black hole throws at ships, over and over: a calm spell,
 * then a warning everyone can see for a few seconds, then the real thing
 * (src/sim/hazards/flare-and-jets.ts). It sits at the central body's centre.
 */
export interface Hazard extends Point {
  id: number;
  kind: 'hazard';
  /** A star's solar flare (disables ships) or a black hole's ion jets (push them away). */
  type: 'flare' | 'jets';
  phase: 'calm' | 'warning' | 'firing';
  /** Seconds left in this phase. A firing flare ends instead when its front has gone its full reach. */
  t: number;
  /** The phase's length in seconds, so a view can tell how far along it is. */
  duration: number;
  /** Which way it points: the middle of the flare's wedge, or one of the two jets (the other points the opposite way). */
  angle: Radians;
  /** How far a flare's front has travelled from the centre. */
  front: number;
  /** Ids of the ships a flare has already caught (each is caught once). */
  caught: number[];
  color: Color;
  alive: boolean;
}

/** An asteroid or power-up on a claw (src/sim/claw/cargo.ts): the claw's id and side, and how far it hangs ahead of the claw, along the chain, and aside. `firm`: the jaws shut on it, so it stays just there. */
export interface Carried {
  by: number;
  side: Side;
  x: number;
  y: number;
  firm?: boolean;
}

/** Something for the ships to fight over: whichever touches it first, or catches it with a claw, has it (src/sim/hazards/power-up.ts). */
export interface PowerUp extends Moving {
  id: number;
  kind: 'powerUp';
  /** Its settings: one of game.json powerUps.kinds. */
  what: PowerUpKind;
  r: number;
  /** How much of it is there, 0 to 1. Nobody can take it until it is whole. */
  presence: number;
  /** Seconds until it goes, once it is whole, and how many that was to begin with. */
  t: number;
  duration: number;
  alive: boolean;
  /** Hanging on to a claw (src/sim/claw/cargo.ts). */
  carried?: Carried;
  /** Somebody sent it (src/fight-setup/ark-help.ts): it is none of those that come by themselves, and doesn't keep them away. */
  sent?: boolean;
}

/** One segment of a light wall, from (x, y) along (dx, dy). */
export interface Wall extends Point {
  id: number;
  kind: 'wall';
  owner: Ship;
  dx: number;
  dy: number;
  t: number;
  duration: number;
  damage: number;
  color: Color;
  alive: boolean;
}

/** A gate that a player's next ship comes through (src/sim/gates/gates.ts). It opens a while before that, and then closes behind the ship. */
export interface Gate {
  id: number;
  kind: 'gate';
  player: ShipNumber;
  x: number;
  y: number;
  r: number;
  /** Seconds until the ship comes through: below 0, since it did. */
  t: number;
  /** How long it is open before that, if not as long as the rules say (match.gate). */
  open?: number;
  /** The way out for its player's side (src/sim/gates/way-out.ts): once open it stays so while the fight goes on, and nobody comes through. */
  exit?: true;
  /** Where its player's side has to tow the wreck to (src/sim/missions/tug.ts): open all along, and no ship comes or goes. */
  goal?: true;
}

/** What an enemy weapon can hurt. */
export type Target = Ship | Drone | Platform | Transport | Mine | Part;
export type Entity = Ship | Drone | Projectile | Asteroid;

// ---------------------------------------------------------------- events
// What happened during a step, for the renderer, the sound and the HUD.

type At = Point & { color: Color };
/** What blew up, by the names of the sounds (explosion.shot: config/sound.json). */
export type ExplosionKind = 'mine' | 'blast' | 'shot' | 'drone' | 'ship' | 'asteroid';
type ShipAt = At & { id: number };
/** What struck something, so the sound can tell weapons apart: a projectile's look and whether it has mass, or a beam or a blast. `beam`: the line of the beam that did it, up to there. */
export type HitBy = { look: string; kinetic: boolean; beam?: BeamLine };
/** A beam from where it left, this way and this far, and what it ended on, with where that was at the time. */
export interface BeamLine extends Point {
  angle: Radians;
  length: number;
  on?: Point & { id: number };
}

export type SimEvent =
  | {
      type: 'ability';
      id: number;
      slot: Slot;
      ability: Ability['type'];
      look?: string;
      charge?: number;
      /** One more volley of a salvo that was fired before. */
      goesOn?: true;
    }
  | { type: 'charge'; id: number; slot: Slot; time: number; color: Color }
  /** The pilot pressed an ability's key without the energy to pay for it. */
  | { type: 'refused'; id: number; slot: Slot }
  | { type: 'buff'; id: number; color: Color }
  | ({ type: 'drain' | 'launch' | 'catch' | 'cloak' | 'heal' | 'phase' | 'board' } & ShipAt)
  | ({ type: 'status'; kind: StatusKind } & ShipAt)
  /** A star's flare or a black hole's jets start to build (warning) or let go (firing); `time` is how long that lasts. */
  | ({ type: 'hazard'; hazard: 'flare' | 'jets'; phase: 'warning' | 'firing'; angle: Radians; time: number } & At)
  /** A power-up starts to arrive, a ship (`id`) has taken it, or nobody did in time. */
  | ({ type: 'powerUp'; phase: 'arriving' | 'gone' } & At)
  | ({ type: 'powerUp'; phase: 'taken' } & ShipAt)
  /** A player's next ship shoots out of its gate. */
  | ({ type: 'gate'; player: ShipNumber } & Point)
  | ({ type: 'dock'; crew: number } & ShipAt)
  | ({ type: 'transform'; mode: number } & ShipAt)
  | ({ type: 'spool'; time: number } & ShipAt)
  | ({ type: 'improbable'; kind: ImprobableEffect } & ShipAt)
  /** A ship teleported from one place to another, or beamed a projectile over; `by` is the ability that did it. */
  | ({
      type: 'teleport';
      fromX: number;
      fromY: number;
      by: BlinkAbility | TeleportAbility | RewindAbility | ImprobabilityAbility | ProjectileAbility;
    } & ShipAt)
  | ({ type: 'impact'; id?: number; by?: HitBy } & At)
  | ({ type: 'subvert' | 'collapse' } & At)
  | ({ type: 'zone' | 'well' | 'flak'; radius: number } & At)
  | ({ type: 'pulse'; radius: number; look: PulseLook } & At)
  | ({
      type: 'explosion';
      size: number;
      debris?: boolean;
      what: ExplosionKind;
      id?: number;
      /** The asteroids that a broken one leaves. */
      pieces?: number[];
      /** How an asteroid was going, for its splinters. */
      vx?: number;
      vy?: number;
    } & At)
  | ({
      type: 'fizzle';
      /** A projectile, or a drone that is flung at a hull like one, whose time ran out with nothing to show for it: seen, but not heard. */
      spent?: boolean;
      size?: number;
      debris?: boolean;
      what?: ExplosionKind;
    } & At)
  | ({
      type: 'beam';
      color: Color;
      width: number;
      duration: number;
      owner: number;
      arc?: boolean;
      /** With `arc`: there is a gun at its start, though no ship. */
      flash?: boolean;
      look?: string;
    } & BeamLine)
  | { type: 'decloak' | 'tether' | 'snap' | 'ram'; id: number; x: number; y: number }
  | { type: 'deflect'; id: number; x: number; y: number; by?: HitBy }
  | { type: 'hit'; id: number; x: number; y: number; amount: number; by?: HitBy }
  | { type: 'bump'; x: number; y: number; speed: number; asteroids?: boolean }
  | { type: 'over'; winner: Side | null };
