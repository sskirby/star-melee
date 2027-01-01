// A plain pilot, as an example: it keeps out of the central body, turns its nose to where the enemy will be, and fires.
let ship, topSpeed;

function start(match) {
  ship = match.ship;
  topSpeed = match.absoluteMaxSpeed;
}

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/** Which way to point a gun so that its shots meet the enemy. */
function lead(me, enemy, gun) {
  const own = gun.inheritVelocity ? me : { vx: 0, vy: 0 };
  let t = 0,
    aim = 0;
  // Where the enemy will be depends on how long the shot flies, and that on where the enemy will be: some rounds settle it.
  for (let i = 0; i < 20; i++) {
    const dx = enemy.x + enemy.vx * t - me.x,
      dy = enemy.y + enemy.vy * t - me.y,
      far = Math.hypot(dx, dy) || 1;
    const along = (own.vx * dx + own.vy * dy) / far,
      aside = (own.vy * dx - own.vx * dy) / far;
    // The shot keeps our own speed: point against the part of it that goes past the enemy.
    const off = Math.asin(Math.max(-1, Math.min(1, -aside / gun.speed)));
    aim = Math.atan2(dy, dx) + off;
    t = far / Math.max(50, Math.min(topSpeed, along + gun.speed * Math.cos(off)));
  }
  return aim;
}

/** Will we hit the central body within two seconds if we only drift? */
function falling(me, body) {
  let { x, y, vx, vy } = me;
  for (let t = 0; t < 2; t += 0.1) {
    const dx = body.x - x,
      dy = body.y - y,
      d = Math.hypot(dx, dy);
    if (d < body.r + me.r + 40) return true;
    const pull = body.gm / (d * d * d);
    vx += dx * pull * 0.1;
    vy += dy * pull * 0.1;
    x += vx * 0.1;
    y += vy * 0.1;
  }
  return false;
}

function think({ me, enemy, body, shots }) {
  if (falling(me, body)) {
    // Burn away from it, and to the side we are already going.
    const out = Math.atan2(me.y - body.y, me.x - body.x);
    const side = Math.sign((me.x - body.x) * me.vy - (me.y - body.y) * me.vx) || 1;
    const turn = wrap(out + side * 0.8 - me.angle);
    return { turn, thrust: Math.abs(turn) < 1 };
  }
  if (!enemy) return { thrust: false };
  const dx = enemy.x - me.x,
    dy = enemy.y - me.y,
    far = Math.hypot(dx, dy);
  const gun = ship.primary;
  const aim = gun.type === 'projectile' ? lead(me, enemy, gun) : Math.atan2(dy, dx);
  const turn = wrap(aim - me.angle);
  const range = gun.range ?? gun.speed * gun.lifetime;
  const onTarget = Math.abs(turn) < Math.max(0.04, Math.atan2(enemy.r, far)) && far < range;
  const incoming = shots.some((s) => !s.mine && Math.hypot(s.x - me.x, s.y - me.y) < 200);
  const special =
    ship.secondary.type === 'shield' ? incoming : onTarget || (ship.secondary.type === 'summon' && far < 900);
  return {
    turn,
    thrust: far > range * 0.6 && Math.abs(turn) < 0.6,
    primary: onTarget,
    secondary: special && me.energy > ship.energy.max * 0.6,
  };
}
