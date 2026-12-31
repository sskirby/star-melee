// Shots: launching volleys, flying (homing, orbiting, returning), and what
// they do when they burst, explode, stop or hit.

import { FULL_TURN, HALF_TURN, angleOf, degrees, normAngle, radians, times, toRadians, turned, turnIn, within, type Radians } from '../maths/angles.ts';
import { courseOf, kick, limitSpeed, setCourse, speedAlong, speedOf, turnToward } from './motion.ts';
import { afterTurns, isCloaked, isExposed, isLoose, type ShotLaunch } from './common.ts';
import { applyStatus, shotLifetime } from './ships.ts';
import { hullId, oncePerHull } from './flagship.ts';
import { quarryOf } from './drones.ts';
import { bankOff, banks, canBank, swing } from './gear.ts';
import { countActive } from './abilities.ts';
import { updateClaw } from './claw.ts';
import { flakHits, paceOf } from './fields.ts';
import { damage, damageShip, damageAsteroid, destroyAsteroid, isGuarded, shotBy, together, BLAST } from './damage.ts';
import { structures } from './platforms.ts';
import { cos, hypot, sin } from '../maths/trig.ts';
import { proximityOf, volleyGroups } from '../config/abilities/projectile.ts';
import type { World } from './sim.ts';
import type { ProjectileAbility } from '../config/types.ts';
import type { Blast, Body, ChainReaction, EveryField, Projectile, Ship, SolidBody, Target, Turns, Zone } from './entities.ts';
import { rampDown } from '../maths/curves.ts';

export function updateProjectile(world: World, p: Projectile): void {
  const dt = world.dt;
  p.age += dt;
  if (p.tether) {
    // A claw doesn't burst or fade at the end of its time: it goes home.
    if (!p.owner.alive || (p.lifetime && p.age >= p.lifetime)) p.returning = true;
    if (p.returning) { updateClaw(world, p); return; }
  }
  if (p.lifetime && p.age >= p.lifetime) { // a lifetime of 0 lasts until something destroys it
    runOut(world, p);
    return;
  }
  if (p.orbit && !p.launched) { orbitProjectile(world, p); return; }
  if (p.returns && !p.returning && p.age >= p.returns.after) p.returning = true;
  if (p.returning) {
    // A thrown disc flies back to the hand that threw it.
    const o = p.owner;
    if (!o.alive) { p.alive = false; world.emit({ type: 'fizzle', x: p.x, y: p.y, color: p.color }); return; }
    const tx = world.arena.dx(p, o), ty = world.arena.dy(p, o);
    const d = hypot(tx, ty);
    if (d < o.r + p.r + 4) {
      p.alive = false;
      o.energy = Math.min(o.cfg.energy.max, o.energy + (p.returns!.refund ?? 0));
      world.emit({ type: 'catch', id: o.id, x: p.x, y: p.y, color: p.color });
      return;
    }
    const maxTurn = turnIn(p.returns!.turnRate ?? degrees(360), dt);
    const heading = turnToward(courseOf(p), angleOf(tx, ty), maxTurn);
    setCourse(p, heading, Math.max(p.speed, speedOf(o) * 1.3));
  }
  if (p.homing) {
    const target = quarryOf(world, p.owner, p);
    let heading = courseOf(p);
    if (target && !isCloaked(target)) heading = turnToward(heading, world.arena.bearing(p, target), turnIn(p.homing.turnRate, dt));
    setCourse(p, heading, Math.min(p.homing.maxSpeed, speedOf(p) + p.homing.acceleration * dt));
  }
  if (p.drift) {
    // Pulled toward flying straight at the enemy. A launch faster than maxSpeed keeps its speed if it is
    // already heading there, and loses it in the turn if not. (A pull at the enemy itself would leave its
    // sideways speed alone, and the shot could circle it for ever.)
    const target = quarryOf(world, p.owner, p);
    if (target && !isCloaked(target)) {
      const d = Math.max(1e-6, world.arena.distance(p, target));
      const before = speedOf(p), top = Math.max(before, p.drift.maxSpeed);
      const wantX = (world.arena.dx(p, target) / d) * top - p.vx, wantY = (world.arena.dy(p, target) / d) * top - p.vy;
      const change = hypot(wantX, wantY);
      if (change > 0) kick(p, wantX / change, wantY / change, Math.min(change, p.drift.acceleration * dt));
      limitSpeed(p, top);
    }
  }
  if (p.tether) {
    // As fast as its chain is let out, however fast the ship flies after it: not held back by the top speed of all things, nor on its way home (updateClaw).
    const slowed = dt * paceOf(world, p);
    if (p.gravity) world.applyGravity(p, slowed);
    world.arena.shift(p, p.vx * slowed, p.vy * slowed);
  } else world.integrate(p, p.gravity);
  if (p.vx || p.vy) p.angle = courseOf(p);

  // Proximity mines.
  if (isArmedMine(world, p)) {
    for (const t of world.hostileTargets(p.owner)) {
      if (t.kind !== 'mine' && world.arena.distance(p, t) < p.triggerRadius + t.r) {
        setOffMine(world, p);
        break;
      }
    }
  }

  if (p.alive && proximityTripped(world, p)) goOff(world, p);
}

/** Whether this shot is a mine that something can set off by now. */
export const isArmedMine = (world: World, p: Projectile): boolean => p.triggerRadius > 0 && p.age > world.game.combat.projectileArmTime * 2;

/** A mine that a ship laid goes off, and hurts every enemy within its trigger distance. */
export function setOffMine(world: World, p: Projectile): void {
  p.alive = false;
  world.emit({ type: 'explosion', x: p.x, y: p.y, size: p.triggerRadius, color: p.color, debris: true, what: 'mine' });
  const caught = world.hostileTargets(p.owner).filter((u) => world.arena.distance(p, u) < p.triggerRadius + u.r);
  for (const u of oncePerHull(world, p, caught)) damage(world, u, p.damage, p.x, p.y, p.owner, undefined, true);
}

/** Is an enemy near enough to set off this bomb's proximity trigger? */
function proximityTripped(world: World, p: Projectile): boolean {
  const reach = proximityOf(p);
  if (!reach || p.age <= world.game.combat.projectileArmTime || sparesOwnerYet(world, p)) return false;
  return world.hostileTargets(p.owner).some((t) => t.kind !== 'mine' && world.arena.distance(p, t) < reach + t.r);
}

/** Does this bomb's proximity trigger still wait, because its blast would catch the ship that threw it? */
export function sparesOwnerYet(world: World, p: Projectile): boolean {
  return !!p.explode?.hurtsOwner && p.owner.alive && inBlast(world, { x: p.x, y: p.y, radius: p.explode.radius }, p.owner);
}

/** A shot's flight ends of itself, with its time up or its key let go: it bursts, opens or sets off what it carries. */
export function runOut(world: World, p: Projectile): void {
  p.alive = false;
  if (p.burst) burst(world, p);
  else if (p.well) openWell(world, p);
  else if (p.explode || p.flak) goOff(world, p);
  else if (p.zone) openZone(world, p);
  else world.emit({ type: 'fizzle', spent: true, x: p.x, y: p.y, color: p.color });
}

/**
 * A knife missile circling its ship (orbit {radius, degPerSecond, strikeRange, strikeTime}).
 * When an enemy (or its decoy, while it has one out) comes within strikeRange it breaks off and homes in, for strikeTime seconds or
 * what is left of its lifetime since it was thrown, whichever is less.
 */
export function orbitProjectile(world: World, p: Projectile): void {
  const o = p.owner, ob = p.orbit!;
  if (!o.alive) { p.alive = false; world.emit({ type: 'fizzle', x: p.x, y: p.y, color: p.color }); return; }
  p.theta = normAngle(p.theta + turnIn(ob.degPerSecond, world.dt));
  const w = toRadians(ob.degPerSecond);
  world.arena.placeFrom(p, o, p.theta, ob.radius);
  p.vx = o.vx - sin(p.theta) * ob.radius * w;
  p.vy = o.vy + cos(p.theta) * ob.radius * w;
  p.angle = angleOf(p.vx - o.vx, p.vy - o.vy);
  const t = quarryOf(world, o, p);
  if (t && !isCloaked(t) && world.arena.distance(p, t) <= ob.strikeRange) strikeAt(world, p, t);
}

/** A knife that circles its ship breaks off, straight at this target. */
export function strikeAt(world: World, p: Projectile, t: Target): void {
  const o = p.owner, ob = p.orbit!;
  p.launched = true;
  // It has this long to find its mark, or what is left of its life if that is less.
  if (ob.strikeTime) {
    p.lifetime ||= p.age + ob.strikeTime; // (a lifetime of 0 is no limit)
    p.age = Math.max(p.age, p.lifetime - ob.strikeTime);
  }
  const a = world.arena.bearing(p, t);
  p.vx = o.vx + cos(a) * p.speed; p.vy = o.vy + sin(a) * p.speed;
  p.angle = a;
  world.emit({ type: 'launch', id: o.id, x: p.x, y: p.y, color: p.color });
}

/** Can this shot fly all the way round the arena? Then it would come back at the ship that fired it, from behind. (One with a lifetime of 0 flies on for ever.) */
const goesRound = ({ arena }: World, speed = 0, lifetime = 0): boolean => speed > 0 && (!lifetime || speed * lifetime >= Math.min(arena.width, arena.height));

export function spawnProjectile(world: World, owner: Ship, o: ShotLaunch): Projectile {
  const ab = o.ab, lifetime = o.lifetime ?? ab.lifetime;
  const { bankShot } = owner.cfg.gear ?? {};
  const p: EveryField<Projectile> = {
    id: world.nextId++, kind: 'projectile', owner, ability: o.ability ?? null,
    x: world.arena.wrapX(o.x), y: world.arena.wrapY(o.y),
    vx: cos(o.angle) * (o.speed ?? ab.speed ?? 0) + (o.vx ?? 0),
    vy: sin(o.angle) * (o.speed ?? ab.speed ?? 0) + (o.vy ?? 0),
    angle: o.angle, r: ab.radius * (o.size ?? 1), mass: ab.mass ?? 0, damage: (o.damage ?? ab.damage) * (o.mult ?? 1),
    age: 0, lifetime, gravity: !!ab.gravity, homing: ab.homing ?? null, drift: ab.drift ?? null,
    shootable: !!ab.shootable, stoppedByShots: !!ab.stoppedByShots, destroysProjectiles: !!ab.destroysProjectiles,
    triggerRadius: ab.triggerRadius ?? 0, burst: ab.burst ?? null,
    tether: ab.tether ?? null, well: ab.well ?? null,
    speed: o.speed ?? ab.speed ?? 0, mult: o.mult ?? 1,
    explode: ab.explode ?? null, fuse: !!ab.fuse, zone: ab.zone ?? null, flak: ab.flak ?? null,
    corrode: ab.corrode ?? null, status: ab.status ?? null,
    pierces: !!ab.pierces, piercesRocks: !!ab.piercesRocks, hitPoints: ab.hitPoints ?? 1, hits: ab.pierces || ab.piercesRocks || ab.tether ? new Set() : null,
    orbit: ab.orbit ?? null, launched: false, theta: o.theta ?? radians(0),
    returns: ab.returns ?? null, returning: false, bounces: ab.bounces ?? 0,
    noFriendly: !!(o.noFriendly || ab.orbit || ab.returns || ab.salvo?.turn) || goesRound(world, ab.speed, lifetime),
    color: ab.color, look: ab.look ?? 'bolt', alive: true,
    banks: bankShot && o.ability && canBank(o.ability) ? bankShot.bounces : undefined,
    launcher: undefined, struckBy: undefined, missed: undefined, hitId: undefined, grip: undefined, whirl: undefined, spun: undefined,
  };
  world.add(world.projectiles, p);
  return p;
}

/**
 * Where round the ship a new knife missile goes: the first empty one of maxActive evenly
 * spaced places, counted from the oldest knife still circling, or behind the ship if none is.
 * Knives from both slots that keep to the same circle share its places, once both have some out.
 */
function freeOrbitPlace(world: World, s: Ship, ab: ProjectileAbility): Radians {
  const circling = world.projectiles.filter((p) => p.alive && p.owner === s && !p.launched
    && p.orbit?.radius === ab.orbit!.radius && p.orbit.degPerSecond === ab.orbit!.degPerSecond);
  if (!circling.length) return turned(s.angle, HALF_TURN);
  const sharing = new Set([ab, ...circling.map((p) => p.ability)]);
  let places = 0;
  for (const from of sharing) places += from?.maxActive || 6;
  const gap = times(FULL_TURN, 1 / places);
  const place = (n: number) => turned(circling[0].theta, times(gap, n));
  for (let n = 1; n < places; n++) {
    if (!circling.some((p) => within(normAngle(p.theta - place(n)), gap / 2))) return place(n);
  }
  if (circling.length >= places) return place(circling.length); // every place is taken: with no maxActive, they double up
  // Knives thrown before the other slot's came out are between places, and can be in the way of two: into the widest gap.
  let widest = 0, middle = turned(s.angle, HALF_TURN);
  for (const p of circling) {
    const toNext = Math.min(FULL_TURN, ...circling.map((q) => normAngle(q.theta - p.theta - HALF_TURN) + HALF_TURN).filter((by) => by > 1e-9));
    if (toNext > widest) { widest = toNext; middle = turned(p.theta, radians(toNext / 2)); }
  }
  return middle;
}

/** The way to what a shot that aims itself goes for: straight ahead, if there is nobody to see. */
function toEnemy(world: World, s: Ship): Radians {
  const t = quarryOf(world, s, s);
  return t && !isCloaked(t) ? world.arena.bearing(s, t) : s.angle;
}

export function fireProjectiles(world: World, s: Ship, ab: ProjectileAbility, mult = 1, size = 1, round = 0, lifetime = shotLifetime(s, ab)): void {
  if (ab.spawnAt === 'enemy') { beamIn(world, s, ab, mult, lifetime); return; }
  if (ab.orbit) {
    spawnProjectile(world, s, { x: s.x, y: s.y, angle: s.angle, vx: s.vx, vy: s.vy, ab, ability: ab, mult, lifetime, theta: freeOrbitPlace(world, s, ab) });
    return;
  }
  // (The guns of a burst with `turn` swivel where they stand, a step for each round before this one.)
  const aside = radians(swing(s, ab) + toRadians(times(ab.salvo?.turn ?? degrees(0), round)));
  const ahead = ab.aimsItself ? toEnemy(world, s) : s.angle;
  const noseX = cos(ahead), noseY = sin(ahead);
  const count = ab.count ?? 1;
  const spread = toRadians(ab.spread ?? degrees(0));
  const ring = spread >= FULL_TURN - 1e-6;
  let kickX = 0, kickY = 0;
  // `sides` fires the same volley in several directions (90 and -90 = broadsides).
  const sides = ab.sides?.length ? ab.sides : [degrees(0)];
  const groups = volleyGroups(ab);
  // No more than it may have out, shared among the sides and muzzles. (One is always let go: a charged shot is paid for
  // before a stolen one, turned back, may take the last place.)
  const volley = ab.maxActive ? Math.min(count * groups, Math.max(1, ab.maxActive - countActive(world, s, ab))) : count * groups;
  let group = 0;
  for (const sideDegrees of sides) {
    const side = toRadians(sideDegrees), fc = cos(side), fs = sin(side);
    let muzzles = ab.muzzles?.length ? ab.muzzles : [{ x: s.r * fc, y: s.r * fs }];
    if (ab.alternateMuzzles) muzzles = [muzzles[s.muzzleIndex++ % muzzles.length]];
    for (const m of muzzles) {
      const shots = Math.floor(volley / groups) + (group++ < volley % groups ? 1 : 0);
      for (let i = 0; i < shots; i++) {
        let off = 0, lateral = 0;
        if (shots > 1) {
          if (ring) off = (i * FULL_TURN) / shots;
          else if (spread > 0) off = -spread / 2 + (spread * i) / (shots - 1);
          else lateral = (i - (shots - 1) / 2) * (ab.spacing ?? Math.min(10, s.r * 0.5));
        }
        if (ab.jitter) off += toRadians(times(ab.jitter, world.rng() * 2 - 1));
        // Side-by-side shots line up across the firing direction.
        const mx = ring ? 0 : m.x - fs * lateral, my = m.y + fc * lateral;
        const a = turned(radians(ahead + side + off), aside);
        const startR = ring ? s.r + ab.radius + 2 : 0;
        spawnProjectile(world, s, {
          x: s.x + mx * noseX - my * noseY + cos(a) * startR,
          y: s.y + mx * noseY + my * noseX + sin(a) * startR,
          angle: a, vx: ab.inheritVelocity ? s.vx * (ab.inheritFraction ?? 1) : 0, vy: ab.inheritVelocity ? s.vy * (ab.inheritFraction ?? 1) : 0,
          ab, ability: ab, mult, size, lifetime,
        });
        kickX += cos(a); kickY += sin(a);
      }
    }
  }
  if (ab.recoil && ab.mass) {
    // Momentum goes both ways: the shot's push shoves the ship backwards.
    const k = (ab.recoil * ab.mass * ab.speed) / s.mass;
    afterTurns(world, () => kick(s, kickX, kickY, -k));
  }
}

export function burst(world: World, p: Projectile): void {
  const b = p.burst!;
  world.emit({ type: 'impact', x: p.x, y: p.y, color: p.color, by: shotBy(p) });
  for (let i = 0; i < b.count; i++) {
    const a = radians((i * FULL_TURN) / b.count + p.angle);
    spawnProjectile(world, p.owner, {
      x: p.x, y: p.y, angle: a, speed: b.speed, vx: p.vx, vy: p.vy,
      ab: { damage: b.damage, radius: 2.5, lifetime: b.lifetime, color: p.color, look: 'shard', gravity: p.gravity, mass: 0.1 },
      mult: p.mult, noFriendly: true,
    });
  }
}

/** Another weapon hits a shot, and destroys it unless it takes more than that. Bombs go off when hit, flak shells burst. */
export function shootDown(world: World, p: Projectile, x = p.x, y = p.y): void {
  if (!p.alive) return;
  if (--p.hitPoints > 0) { world.emit({ type: 'impact', x, y, color: p.color, by: shotBy(p) }); return; }
  p.alive = false;
  if (p.explode || p.flak) { goOff(world, p); return; }
  world.turns?.wrecks.add(p);
  world.emit({ type: 'impact', x, y, color: p.color, by: shotBy(p) });
}

/** Transporter: the shot appears right next to the enemy, drifting along with it. */
export function beamIn(world: World, s: Ship, ab: ProjectileAbility, mult: number, lifetime: number): void {
  const t = world.enemyOf(s);
  if (!t) return;
  const a = radians(world.rng() * FULL_TURN);
  const off = t.r + ab.radius + (ab.spawnOffset ?? 10);
  const p = spawnProjectile(world, s, {
    x: t.x + cos(a) * off, y: t.y + sin(a) * off, angle: a, speed: 0,
    vx: t.vx, vy: t.vy, ab, ability: ab, mult, lifetime, noFriendly: true,
  });
  world.emit({ type: 'blink', id: s.id, fromX: s.x, fromY: s.y, x: p.x, y: p.y, color: ab.color, by: ab });
}

/** A bomb or a flak shell goes off. (Two that do so in the same step both do, though each is in the other's blast.) */
export function goOff(world: World, p: Projectile): void {
  p.alive = false;
  if (!p.explode) afterTurns(world, () => burstFlak(world, p));
  else if (!p.explode.chain) afterTurns(world, () => blast(world, p, { x: p.x, y: p.y, radius: p.explode!.radius }, new Set()));
  else if (world.turns) startChain(world.turns, p);
  else together(world, () => startChain(world.turns!, p));
}

/**
 * One blast of a bomb's explosion (explode {radius, damage, push, hurtsOwner, chain}): the bomb's own, or one that its chain reaction set off.
 * Hurts enemy ships, drones and platforms in it, except those in `hurt`, which another blast of the same bomb has reached; cracks rocks, or
 * with chain destroys them; and wipes out enemy shots.
 */
function blast(world: World, p: Projectile, at: Blast, hurt: Set<number>): void {
  const ex = p.explode!, owner = p.owner;
  const dmg = ex.damage * p.mult;
  world.emit({ type: 'explosion', x: at.x, y: at.y, size: at.radius, color: p.color, debris: true, what: 'blast' });
  const shove = (e: Body, k = 1) => {
    if (!ex.push) return;
    const dx = world.arena.dx(at, e), dy = world.arena.dy(at, e), d = hypot(dx, dy) || 1;
    const f = ex.push * k * rampDown(d, at.radius + e.r);
    kick(e, dx / d, dy / d, f);
  };
  // Of a flagship, only what is nearest is hit.
  const caught = new Set(oncePerHull(world, at, [...world.ships, ...world.parts].filter((t) => t.alive && inBlast(world, at, t))));
  for (const t of world.ships) {
    if (!t.alive || hurt.has(t.id) || !caught.has(t)) continue;
    if (t.side === owner.side && !(ex.hurtsOwner && t === owner)) continue;
    hurt.add(t.id);
    shove(t);
    damageShip(world, t, dmg, t.x, t.y, null, BLAST, false, owner);
  }
  for (const d of world.drones) {
    if (isExposed(d) && !hurt.has(d.id) && d.owner.side !== owner.side && inBlast(world, at, d)) { hurt.add(d.id); damage(world, d, dmg, d.x, d.y, owner, BLAST); }
  }
  for (const d of structures(world)) {
    if (!d.alive || hurt.has(hullId(d)!) || d.side === owner.side || !inBlast(world, at, d) || (d.kind === 'part' && !caught.has(d))) continue;
    hurt.add(hullId(d)!);
    if (d.kind === 'part') shove(d.owner);
    damage(world, d, dmg, d.x, d.y, owner, BLAST);
  }
  for (const q of world.projectiles) {
    if (!isLoose(q) || q === p || q.owner.side === owner.side || !inBlast(world, at, q)) continue;
    q.alive = false;
    world.turns?.wrecks.add(q);
    world.emit({ type: 'fizzle', x: q.x, y: q.y, color: q.color });
  }
  for (const a of world.solidAsteroids()) {
    if (!inBlast(world, at, a)) continue;
    if (ex.chain) { destroyAsteroid(world, a, false); continue; }
    shove(a, 0.5);
    damageAsteroid(world, a, dmg);
  }
}

const inBlast = (world: World, at: Blast, e: Body): boolean => world.arena.distance(at, e) < at.radius + e.r;

/** A bomb with `chain` goes off, once everything else in this round has hit (settle, damage.ts). */
function startChain(turns: Turns, p: Projectile): void {
  turns.chains.push({ bomb: p, next: [{ x: p.x, y: p.y, radius: p.explode!.radius }], blasts: [], hurt: new Set(), set: new Set() });
}

/**
 * The chain reactions run their course, link by link: all of their new blasts, and then a new one, for each of them, for every
 * wreck in its blasts that has not gone off in it yet: a rock, a solid shot, a drone or a ship, whatever destroyed it in these
 * turns. (Which came first is chance.) It is as big as the bomb's own, or for a rock its size times radiusPerSize if that is
 * bigger. However many of them reach a ship or drone, one bomb hurts it once.
 */
export function spreadChains(world: World, turns: Turns): void {
  do {
    for (const c of turns.chains) {
      for (const b of c.next) blast(world, c.bomb, b, c.hurt);
      c.blasts.push(...c.next);
      c.next = [];
    }
    for (const c of turns.chains) c.next = nextBlasts(world, turns, c);
  } while (turns.chains.some((c) => c.next.length));
}

/** The blasts of the wrecks that a chain reaction has reached and not set off yet. */
function nextBlasts(world: World, turns: Turns, c: ChainReaction): Blast[] {
  const { radius, chain } = c.bomb.explode!, next: Blast[] = [];
  for (const e of turns.wrecks) {
    if (c.set.has(e.id) || (e.kind === 'projectile' && !isSolid(e))) continue;
    const side = e.kind === 'asteroid' ? null : 'side' in e ? e.side : e.owner.side;
    if (side === c.bomb.owner.side || !c.blasts.some((b) => inBlast(world, b, e))) continue;
    c.set.add(e.id);
    next.push({ x: e.x, y: e.y, radius: Math.max(radius, e.kind === 'asteroid' ? e.r * chain!.radiusPerSize : 0) });
  }
  return next;
}

/**
 * A shot with something to it, which a chain reaction can set off, not one of energy: a slug or shell (which have mass and fall), a
 * missile or mine (which can be shot down), a bomb, or a disc that flies back.
 */
const isSolid = (p: Projectile): boolean => (p.mass > 0 && p.gravity) || p.shootable || !!p.returns || (!!p.explode && !p.explode.chain);

/** A lingering field (zone {radius, damagePerSecond, duration}) where the shot stopped. */
export function openZone(world: World, p: Projectile): void {
  p.alive = false;
  const z = p.zone!;
  world.add(world.zones, {
    id: world.nextId++, kind: 'zone', owner: p.owner, x: p.x, y: p.y, vx: 0, vy: 0,
    look: 'storm', radius: z.radius, dps: z.damagePerSecond * p.mult, damage: 0, shredsShots: false,
    t: z.duration, duration: z.duration, acc: {}, hit: {}, color: p.color, alive: true,
  });
  world.emit({ type: 'zone', x: p.x, y: p.y, radius: z.radius, color: p.color });
}

/**
 * A flak shell bursts (flak {radius, damage, duration}): a cloud of shrapnel
 * hangs where it went off, hitting each enemy thing that touches it once and
 * shredding enemy shots. It hits whatever is already inside straight away.
 */
export function burstFlak(world: World, p: Projectile): void {
  p.alive = false;
  const f = p.flak!;
  const cloud: Zone = {
    id: world.nextId++, kind: 'zone', owner: p.owner, x: p.x, y: p.y, vx: 0, vy: 0,
    look: 'flak', radius: f.radius, dps: 0, damage: f.damage * p.mult, shredsShots: true,
    t: f.duration, duration: f.duration, acc: {}, hit: {}, color: p.color, alive: true,
  };
  world.add(world.zones, cloud);
  world.emit({ type: 'flak', x: p.x, y: p.y, radius: f.radius, color: p.color });
  flakHits(world, cloud);
}

/** A singularity: a short-lived pocket of gravity where the charge stopped, round a small black hole. (It is there once all shots have had their go, or it would pull only at those that come after.) */
export function openWell(world: World, p: Projectile): void {
  const w = p.well!;
  p.alive = false;
  afterTurns(world, () => world.add(world.wells, {
    id: world.nextId++, kind: 'well', owner: p.owner, x: p.x, y: p.y, vx: 0, vy: 0,
    r: w.coreRadius ?? 0, GM: w.strength, radius: w.radius, softening: w.softening ?? 40, t: w.duration, duration: w.duration,
    color: p.color, alive: true,
  }));
  world.emit({ type: 'well', x: p.x, y: p.y, radius: w.radius, color: p.color });
}

/** Corrosion and status effects a shot leaves on the ship it hit. */
export function afflict(world: World, s: Ship, p: Projectile): void {
  if (!s.alive || s.crew <= 0 || isGuarded(s)) return;
  if (p.corrode) world.record?.corrode(s, p.owner);
  if (p.corrode) s.dots.push({ damage: p.corrode.damage * p.mult, left: p.corrode.ticks, interval: p.corrode.interval, next: p.corrode.interval, color: p.color });
  applyStatus(world, s, p.status, p.color);
}

/** A shot that stops against the central body or a singularity: bombs blow, storms open, flak bursts, the rest just stop. */
export function stopShot(world: World, p: Projectile): void {
  if (p.explode || p.flak) { goOff(world, p); return; }
  world.emit({ type: 'impact', x: p.x, y: p.y, color: p.color, by: shotBy(p) });
  endShot(world, p);
}

/** A shot is spent on whatever it hit, leaving its gravity well or storm there if it carries one. */
export function endShot(world: World, p: Projectile): void {
  p.alive = false;
  if (p.well) openWell(world, p);
  else if (p.zone) openZone(world, p);
}

/** A shot that has just shot another down is used up, as on anything else it hits, and leaves there what it carries. */
export function spendOnShot(world: World, p: Projectile, on: Projectile): void {
  // Piercing shots and flak fly on, and so do a mine and a fused bomb, which go off in their own time.
  if (!p.alive || p.pierces || p.destroysProjectiles || p.triggerRadius || p.fuse) return;
  if (!on.alive && !p.explode && !p.returns && (on.explode || (on.flak && !p.flak))) p.alive = false; // the bomb or shell it set off takes it along
  else if (p.explode || p.flak) goOff(world, p);
  else if (p.returns) p.returning = true;
  else endShot(world, p);
}

/** Bounce a shot off a round body (central body, singularity or rock), mirror-like. */
export function ricochet(world: World, p: Projectile, body: Body | SolidBody): void {
  const dx = world.arena.dx(body, p), dy = world.arena.dy(body, p);
  const d = hypot(dx, dy) || 1, nx = dx / d, ny = dy / d;
  const away = speedAlong(p, body, nx, ny); // negative while it is still heading in
  if (away < 0) kick(p, nx, ny, -2 * away);
  const out = body.r + p.r + 1 - d;
  if (out > 0) world.arena.shift(p, nx * out, ny * out);
  if (banks(p, body)) { p.banks!--; bankOff(world, p, body); }
  else if (p.bounces > 0) p.bounces--;
  world.emit({ type: 'impact', x: p.x, y: p.y, color: p.color, by: shotBy(p) });
}

/** Momentum transfer from a kinetic projectile (mass 0 = energy weapon, no push). */
export function push(target: Body, p: Projectile): void {
  if (!p.mass || !target.mass) return;
  const k = p.mass / target.mass;
  kick(target, p.vx - target.vx, p.vy - target.vy, k);
}
