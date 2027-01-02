// Fire-and-forget shots: bolts, missiles, mines, bombs, crystals, discs...
// Most of what makes one shot unlike another is an optional setting below.

import type { Degrees } from '../../maths/angles.ts';
import { short } from '../../maths/util.ts';
import { defineAbility, STATUS_FIELD, type CardRow } from './kind.ts';
import type { AbilityBase, Count, NonNegative, Positive, StatusConfig, WholeNumber } from '../types.ts';

export interface BurstConfig {
  count: Count;
  damage: number;
  speed: number;
  lifetime: NonNegative;
}
export interface FlakConfig {
  radius: Positive;
  damage: number;
  duration: NonNegative;
  shellScale?: Positive;
}
export interface TetherConfig {
  duration: NonNegative;
  reelSpeed?: NonNegative;
  minLength?: NonNegative;
  returnSpeed?: Positive;
  spin?: SpinConfig;
  crushEnergy?: NonNegative;
}
/** A claw whirls what it caught this many turns round its ship, at this distance. */
export interface SpinConfig {
  turns: Positive;
  radius: Positive;
  /** @exclusiveMinimum 0 */
  degPerSecond: Degrees;
}

/** A salvo: so many volleys, this far apart (s), each turned this much further round from the nose than the one before. */
export interface SalvoConfig {
  count: Count;
  interval: Positive;
  turn?: Degrees;
}

export interface ProjectileAbility extends AbilityBase {
  type: 'projectile';
  speed: number;
  inheritVelocity: boolean;
  inheritFraction?: NonNegative;
  damage: number;
  lifetime: NonNegative;
  radius: Positive;
  mass: NonNegative;
  gravity: boolean;
  look: string;
  count?: Count;
  spread?: Degrees;
  spacing?: NonNegative;
  salvo?: SalvoConfig;
  sides?: Degrees[];
  jitter?: Degrees;
  recoil?: number;
  muzzles?: { x: number; y: number }[];
  alternateMuzzles?: boolean;
  spawnOffset?: NonNegative;
  range?: NonNegative;
  homing?: { turnRate: Degrees; acceleration: NonNegative; maxSpeed: NonNegative };
  drift?: { acceleration: NonNegative; maxSpeed: NonNegative };
  shootable?: boolean;
  stoppedByShots?: boolean;
  destroysProjectiles?: boolean;
  triggerRadius?: NonNegative;
  maxActive?: Count;
  burstOnRelease?: boolean;
  burst?: BurstConfig;
  tether?: TetherConfig;
  well?: {
    strength: number;
    radius: Positive;
    duration: NonNegative;
    softening?: NonNegative;
    coreRadius?: NonNegative;
  };
  explode?: {
    radius: Positive;
    damage: number;
    push?: number;
    hurtsOwner?: boolean;
    proximity?: NonNegative;
    chain?: { radiusPerSize: NonNegative };
  };
  fuse?: boolean;
  spawnAt?: 'enemy';
  flakAtHome?: Positive;
  aimsItself?: boolean;
  zone?: { radius: Positive; damagePerSecond: NonNegative; duration: NonNegative };
  flak?: FlakConfig;
  corrode?: { damage: number; ticks: Count; interval: Positive };
  status?: StatusConfig;
  pierces?: boolean;
  piercesRocks?: boolean;
  hitPoints?: Count;
  orbit?: { radius: Positive; degPerSecond: Degrees; strikeRange: NonNegative; strikeTime?: NonNegative };
  returns?: { after: NonNegative; refund?: NonNegative; turnRate?: Degrees };
  bounces?: WholeNumber;
  holdCharge?: { maxTime: NonNegative; drainPerSecond?: NonNegative; maxMultiplier: NonNegative };
}

/** In how many places one volley sets off its shots: each side, from each muzzle unless they take turns. */
export const volleyGroups = (ab: ProjectileAbility): number =>
  (ab.sides?.length || 1) * (ab.alternateMuzzles ? 1 : ab.muzzles?.length || 1);

/** The most shots that one use can lead to, with every volley of a salvo and every shard. */
export function shotsPerUse(ab: ProjectileAbility): number {
  const volley = ab.orbit || ab.spawnAt === 'enemy' ? 1 : (ab.count ?? 1) * volleyGroups(ab); // (those come one at a time)
  return (
    (ab.maxActive ? Math.min(volley, ab.maxActive) : volley) *
    Math.max(1, ab.salvo?.count ?? 1) *
    (1 + (ab.burst?.count ?? 0))
  );
}

/** A gun goes all round if there is no wider gap than this between the ways its shots go, in degrees. */
const WIDEST_GAP = 60;
/** Do the shots of one use go all round the ship, or half of it: a wide fan, or a salvo whose guns swivel (`turn`) far enough? Then nobody needs to aim it. */
export function goesAllRound(ab: ProjectileAbility): boolean {
  if ((ab.spread ?? 0) >= 180) return true;
  const { count, turn = 0 } = ab.salvo ?? { count: 1 };
  if (!turn) return false;
  const ways = (ab.sides?.length ? ab.sides : [0])
    .flatMap((side) =>
      Array.from({ length: Math.max(1, count) }, (_, round) => (((side + turn * round) % 360) + 360) % 360),
    )
    .sort((a, b) => a - b);
  return ways.every((way, i) => (ways[i + 1] ?? ways[0] + 360) - way <= WIDEST_GAP);
}

/** Does letting go of the key end its shots' flight? (A charged shot is only fired then, and a blast goes off in its own time.) */
export const endsOnRelease = (ab: ProjectileAbility): boolean =>
  !!ab.burstOnRelease && !ab.holdCharge && !ab.explode && !ab.flak && !!(ab.burst || ab.well || ab.zone);

/** How near an enemy sets off this bomb without touching it: no further than its blast reaches, and 0 for one that has no trigger or goes off on a timer. */
export const proximityOf = ({
  explode,
  fuse,
}: {
  explode?: ProjectileAbility['explode'] | null;
  fuse?: boolean;
}): number => (fuse || !explode ? 0 : Math.min(explode.proximity ?? 0, explode.radius));

/** Which way a volley goes instead of straight ahead: [90, -90] are broadsides, [180] fires backwards. */
function sidesWords(sides: number[]): string {
  const named: Record<string, string> = {
    0: 'ahead',
    90: 'left',
    '-90': 'right',
    180: 'backwards',
    '-180': 'backwards',
  };
  const words = sides.map((a) => named[a] ?? `${a}°`);
  return sides.length === 2 && words.includes('left') && words.includes('right') ? 'broadsides' : words.join(', ');
}

export const projectile = defineAbility<ProjectileAbility>({
  type: 'projectile',
  doc: 'Fires shots that fly on their own. Shots are energy bolts unless they have mass and gravity.',
  defaults: {
    energyCost: 1,
    speed: 500,
    inheritVelocity: true,
    damage: 1,
    lifetime: 1,
    radius: 3,
    mass: 0,
    gravity: false,
    color: '#ffffff',
    look: 'bolt',
  },
  fields: {
    damage: {
      doc: "Crew each shot kills on a hit. A shot with `explode` does only its blast's damage, unless a mine's `triggerRadius` sets it off.",
      card: (d, ab) => (d && (!ab.explode || ab.triggerRadius) ? [['Damage', d]] : []),
    },
    count: { doc: 'Shots per use, fanned out over `spread` or side by side `spacing` apart.', label: 'Shots' },
    salvo: {
      doc: 'Fires a burst: { count, interval (s), turn (°) }. One use fires `count` volleys, one after another, each wherever the nose points by then, whether or not the key is still held. With `turn`, the guns swivel that far to the left after each volley (to the right if negative), which draws a spiral, and start again from the front with the next use. All of them do the damage the first did, and last as long, even if the ship transforms or came out of a cloak. The next use waits for the burst to end; a cloak, a teleport, a beam that charges up or a shutdown ends it early.',
      card: (b) => [
        ['Burst of', b.count, 'rounds'],
        ...(b.turn ? [['Swivels', `${Math.abs(b.turn)}° a round`] as CardRow] : []),
      ],
    },
    speed: { doc: "Launch speed, added to the ship's own velocity when inheritVelocity is on.", label: 'Speed' },
    lifetime: {
      doc: 'Seconds a shot lasts before it fizzles (or bursts, explodes, opens its well or zone, or turns into flak). 0 = it lasts until something destroys it.',
      card: (t) => [t ? ['Lifetime', t, 's'] : ['Lifetime', 'forever']],
    },
    homing: {
      doc: 'Steers toward the enemy (or a decoy): { turnRate (°/s), acceleration, maxSpeed }.',
      card: (h) => [['Homing', `turns ${h.turnRate}°/s`]],
    },
    drift: {
      doc: 'Steers toward the enemy (or a decoy) by pushing itself that way: { acceleration, maxSpeed }. The push never takes it past maxSpeed; a faster launch keeps its speed only while it already heads for the enemy.',
      card: () => [['Drifts toward', 'the enemy']],
    },
    gravity: { doc: "The central body's and wells' gravity pulls the shot.", label: 'Falls in gravity' },
    pierces: { doc: 'Passes through everything it hits, hitting each thing once.', label: 'Pierces' },
    piercesRocks: { doc: 'Passes through asteroids, hitting each once.', label: 'Flies through asteroids' },
    bounces: { doc: 'Ricochets off the central body, singularities and asteroids this many times.', label: 'Bounces' },
    sides: {
      doc: 'Fire the volley in each of these directions, in degrees off the nose: [90, -90] are broadsides, [180] fires backwards.',
      card: (s) => [['Fires', sidesWords(s)]],
    },
    burst: {
      doc: 'Breaks into shards at the end of its life (or on release, with burstOnRelease): { count, damage, speed, lifetime }.',
      card: (b) => [['Bursts into', `${b.count} ${b.count === 1 ? 'shard' : 'shards'}, ${b.damage} dmg each`]],
    },
    well: {
      doc: 'Opens a gravity well where it stops (or on release, with burstOnRelease): { strength, radius, duration (s), softening, coreRadius }. In its middle is a black hole of coreRadius, which ships, shots, beams, rocks and drones hit as they do the central body (none if left out: everything flies through).',
      card: (w) => [['Gravity well', `${2 * w.radius} wide for ${w.duration}s`]],
    },
    tether: {
      doc: 'A claw on a chain, which goes out for `lifetime`, or until it catches something, and comes back: { duration (s), reelSpeed, minLength, returnSpeed, spin: { turns, radius, degPerSecond }, crushEnergy }. An enemy ship it catches on either way it holds for `duration`, reeled in at reelSpeed to minLength. Rocks come home with it, are whirled round the ship by `spin`, and then crushed at the hull for crushEnergy each. Pressing the key again during the spins lets them fly. A power-up it brings to the ship. Enemy shots and drones it touches it destroys. It comes back at returnSpeed (as fast as it went out, if left out).',
      card: (t) =>
        [
          ['Grapples for', t.duration, 's'],
          ['Crushes rocks for', t.crushEnergy, 'energy'],
          ['Destroys shots and drones', true],
        ].filter(([, v]) => v !== undefined) as CardRow[],
    },
    status: STATUS_FIELD,
    flak: {
      doc: "Bursts into a cloud of shrapnel at the end of its life, or as soon as it touches something: { radius, damage, duration (s), shellScale }. shellScale draws the shell at that share of the shot's `radius` (1 if left out); what it hits doesn't change. The cloud hangs where it burst for `duration` seconds, hits each enemy ship, drone or rock that touches it once for `damage`, and shreds the enemy shots that fly into it.",
      card: (f) => [['Bursts into flak', `${f.damage} dmg, ${2 * f.radius} wide for ${f.duration}s`]],
    },
    corrode: {
      doc: 'Keeps eating the hull after a hit: { damage, ticks, interval (s) }.',
      card: (c) => [['Then corrodes', `${short(c.ticks * c.damage)} dmg over ${short(c.ticks * c.interval)}s`]],
    },
    explode: {
      doc: "Blows up on contact, or at the end of its life: { radius, damage, push, hurtsOwner, proximity, chain: { radiusPerSize } }. With proximity, also when an enemy ship, drone or platform comes this close, but with hurtsOwner not while its owner is in the blast. With chain, every rock, drone, ship and solid shot (with mass and gravity, `shootable`, `returns` or an ordinary bomb) that the blast destroys blows up in turn with the same blast, a rock's being its size times radiusPerSize if that is bigger. One shot hurts each ship once, however many of them reach it.",
      card: (e, ab) => {
        const rows: CardRow[] = [
          ['Blast', `${e.damage} dmg, ${2 * e.radius} wide${e.hurtsOwner ? ', hurts you too' : ''}`],
        ];
        if (proximityOf(ab)) rows.push(['Goes off within', `${proximityOf(ab)} of an enemy`]);
        if (e.chain) rows.push(['Solid things it destroys', 'blow up too']);
        return rows;
      },
    },
    spawnAt: {
      doc: '"enemy" beams the shot in right beside the enemy (if it is within `range`), drifting with it.',
      card: (_, ab) => [['Beamed in within', ab.range]],
    },
    zone: {
      doc: 'Leaves a damaging field where it stops (or on release, with burstOnRelease): { radius, damagePerSecond, duration (s) }.',
      card: (z) => [['Leaves a storm', `${2 * z.radius} wide, ${z.damagePerSecond}/s for ${z.duration}s`]],
    },
    orbit: {
      doc: 'Circles the ship until an enemy (or its decoy, while it has one out) comes close, then homes in: { radius, degPerSecond, strikeRange, strikeTime (s) }. It homes in for strikeTime, or for what is left of its `lifetime` since it was thrown if that is less, or if strikeTime is 0 or left out. One that an enemy turns round (`subvert`) has at least half its lifetime left again, whatever strikeTime is.',
      card: (o) => [['Circles until', `enemy within ${o.strikeRange}`]],
    },
    returns: {
      doc: 'Flies back after `after` seconds (or a hit) and refunds energy when caught: { after, refund, turnRate }.',
      card: (r) => [['Comes back', `refunds ${r.refund ?? 0}`]],
    },
    holdCharge: {
      doc: 'Charges while the key is held and fires on release, damage and size scaled by charge: { maxTime (s), drainPerSecond, maxMultiplier }.',
      card: (h) => [['Hold to charge', `up to ×${h.maxMultiplier} in ${h.maxTime}s`]],
    },
    inheritVelocity: { doc: "Shots start with the ship's velocity added to their own." },
    inheritFraction: { doc: "With inheritVelocity, how much of the ship's velocity: 1 = all of it, 0.8 = 80%." },
    radius: { doc: 'Size of each shot, for hits and drawing.' },
    mass: { doc: 'Mass of each shot: how hard it shoves what it hits, and the recoil it gives.' },
    look: {
      doc: 'How the shot is drawn: bolt, slug, shell, missile, crystal, mine, claw, spit, plasma, singularity, shard, knife, needle, disc, caustic, bomb, nova, storm, disruptor or flame.',
    },
    spread: { doc: 'Degrees the shots of one volley fan out over (360 fires a ring).' },
    spacing: { doc: 'With count > 1 and no spread, how far apart the side-by-side shots fly.' },
    jitter: { doc: 'Random aim error, in degrees either way.' },
    recoil: { doc: "1 = the shots' momentum pushes the ship back (needs mass)." },
    muzzles: { doc: 'Where shots leave the ship, as [{ x, y }] in ship units (x forward, y left). Default: the nose.' },
    alternateMuzzles: { doc: 'Fire from one muzzle at a time, in turn.' },
    flakAtHome: {
      doc: 'With spawnAt "enemy" and no enemy in range: a new press sets the shot off beside the ship instead, which destroys the enemy shots and drones within this distance of its hull, but not the drones on it. Left out, it does nothing then.',
      card: (r) => [['With no enemy near', `clears shots and drones within ${r}`]],
    },
    aimsItself: {
      doc: 'The shots leave the ship toward the nearest enemy (or its decoy), whichever way the nose points. Straight ahead if there is none to see.',
      card: (on) => (on ? [['Leaves the ship', 'toward the enemy']] : []),
    },
    spawnOffset: { doc: 'With spawnAt "enemy": how far outside the enemy\'s hull the shot appears.' },
    range: { doc: 'With spawnAt "enemy": how close the enemy must be.' },
    shootable: {
      doc: "Enemy shots can shoot it down, and are used up doing it unless they pierce, are flak, come back, or go off by a fuse or a trigger. Solar flares and ion jets burn it up, whoever's it is. (Beams hit every shot, with or without this.)",
    },
    hitPoints: {
      doc: 'How many hits it takes to shoot it down (1 if left out), by shots or beams. A held beam or a cloud of flak hits it many times a second. What destroys all shots alike still does at once: a blast, a claw, a pulse, a solar flare or an ion jet.',
      card: (n) => (n > 1 ? [['Hits to shoot down', n]] : []),
    },
    stoppedByShots: {
      doc: "Enemy shots can shoot it down, as with `shootable`, but solar flares and ion jets don't burn it up.",
    },
    destroysProjectiles: { doc: 'Destroys the enemy shots it touches (flak).' },
    triggerRadius: {
      doc: 'A mine: goes off when an enemy comes this close or an asteroid hits it, hurting every enemy within this distance, and that asteroid.',
    },
    maxActive: {
      doc: "Most of these shots the ship can have out at once. A volley fires only as many as there is room for, at full price, and none when all are out. 0 for no limit. Shots it stole from an enemy don't count, and stolen ones it turns back can take it past the limit.",
    },
    burstOnRelease: {
      doc: 'With burst, well or zone: one shot per press, which flies on while the key is held (for its `lifetime` at most). Letting go bursts it, or opens its well or zone, where it is. Letting go does nothing with holdCharge, explode or flak.',
      card: (_, ab) => (endsOnRelease(ab) ? [['Flies until', 'you let go']] : []),
    },
    fuse: { doc: 'With explode: goes off only at the end of its life, not on contact.' },
  },
});
