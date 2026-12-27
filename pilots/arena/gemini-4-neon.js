// Star Melee General-Purpose Pilot - Final (Round 5)

const PI = Math.PI;
const TWO_PI = PI * 2;
const DEG = PI / 180;

let M = null;
let W = 4800, H = 2700, halfW = 2400, halfH = 1350;
let dt = 0.1, simStep = 0.008333, soft2 = 400, absMaxSpeed = 900;
let slingshot = null;

let myProf = null;
let enProf = null;

// Persistent fight state
let tick = 0;
let history = [];
let lastEnemy = null;
let lastEnemyTime = -999;
let enAccelX = 0, enAccelY = 0;
let prevMeAngle = 0;
let seenMyShotIds = new Set();
let wasHeld = { primary: false, secondary: false };
let burstState = { primary: 'idle', secondary: 'idle' };
let burstShotId = { primary: null, secondary: null };
let burstWaitTicks = { primary: 0, secondary: 0 };
let muzzleIdx = { primary: 0, secondary: 0 };
let salvoEndTime = 0;
let orbitDir = 1;
let lastOrbitSwitch = 0;
let lastTransformTime = -10;
let recallActive = false;
let lastWayBackTime = -999;
let logCount = 0;

function dlog(msg) {
  if (logCount < 20) { logCount++; log(msg); }
}

function wrapAngle(a) {
  a = a % TWO_PI;
  return a > PI ? a - TWO_PI : (a < -PI ? a + TWO_PI : a);
}

function wrapDx(dx) { return dx > halfW ? dx - W : (dx < -halfW ? dx + W : dx); }
function wrapDy(dy) { return dy > halfH ? dy - H : (dy < -halfH ? dy + H : dy); }
function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
function distSq(x1, y1, x2, y2) { const dx = x2 - x1, dy = y2 - y1; return dx * dx + dy * dy; }

function closestApproach(rx, ry, rvx, rvy, maxT) {
  const v2 = rvx * rvx + rvy * rvy;
  let t = 0;
  if (v2 > 1e-6) t = clamp(-(rx * rvx + ry * rvy) / v2, 0, maxT);
  const cx = rx + rvx * t, cy = ry + rvy * t;
  return { t, d2: cx * cx + cy * cy };
}

function pointSegDistSq(px, py, x1, y1, x2, y2) {
  const vx = x2 - x1, vy = y2 - y1;
  const l2 = vx * vx + vy * vy;
  if (l2 < 1e-8) return distSq(px, py, x1, y1);
  const t = clamp(((px - x1) * vx + (py - y1) * vy) / l2, 0, 1);
  return distSq(px, py, x1 + vx * t, y1 + vy * t);
}

function segHitsCircle(x1, y1, x2, y2, cx, cy, r) {
  return pointSegDistSq(cx, cy, x1, y1, x2, y2) <= r * r;
}

function beamHitsCircle(x, y, ang, range, cx, cy, r) {
  const dx = cx - x, dy = cy - y;
  const ux = Math.cos(ang), uy = Math.sin(ang);
  const proj = dx * ux + dy * uy;
  if (proj < -r || proj > range + r) return false;
  const cl = clamp(proj, 0, range);
  const px = dx - ux * cl, py = dy - uy * cl;
  return (px * px + py * py) <= r * r;
}

function calcGravity(x, y, vx, vy, body, wells, isShip) {
  let ax = 0, ay = 0;
  if (body && body.gm > 0) {
    const dx = wrapDx(body.x - x), dy = wrapDy(body.y - y);
    const d2 = dx * dx + dy * dy;
    let f = body.gm / Math.pow(d2 + soft2, 1.5);
    if (isShip && slingshot) {
      const d = Math.sqrt(d2);
      const sMax = slingshot.radiusMultiplier * body.r;
      if (d < sMax && d > 1 && (vx * dx + vy * dy) > 0) {
        const frac = clamp((sMax - d) / Math.max(1, sMax - body.r), 0, 1);
        f *= 1 + (slingshot.fallMultiplier - 1) * frac;
      }
    }
    ax += dx * f; ay += dy * f;
  }
  if (wells && wells.length > 0) {
    for (let i = 0; i < wells.length; i++) {
      const w = wells[i];
      const dx = wrapDx(w.x - x), dy = wrapDy(w.y - y);
      const d2 = dx * dx + dy * dy;
      if (d2 < w.reach * w.reach) {
        const f = w.gm / Math.pow(d2 + soft2, 1.5);
        ax += dx * f; ay += dy * f;
      }
    }
  }
  return { ax, ay };
}

function getSlingshotMults(x, y, body) {
  if (!body || !slingshot) return { tm: 1, sm: 1 };
  const d = Math.hypot(wrapDx(body.x - x), wrapDy(body.y - y));
  const sMax = slingshot.radiusMultiplier * body.r;
  if (d >= sMax) return { tm: 1, sm: 1 };
  const frac = clamp((sMax - d) / Math.max(1, sMax - body.r), 0, 1);
  return {
    tm: 1 + (slingshot.thrustMultiplier - 1) * frac,
    sm: 1 + (slingshot.maxSpeedMultiplier - 1) * frac
  };
}

// --- Ship & Ability Analyzer ---

function analyzeAbility(ab, slot) {
  if (!ab) return { slot, type: 'none', cost: 0, isWeapon: false, isDirectWeapon: false, range: 0, sides: [0] };
  const type = ab.type || 'none';
  const defCosts = {
    projectile: 1, beam: 2, channel: 0, shield: 6, blink: 6, teleport: 10,
    rewind: 10, summon: 10, buff: 5, area: 8, cloak: 6, maneuver: 2,
    transform: 4, improbability: 10
  };
  const info = {
    slot, raw: ab, type,
    cost: ab.energyCost !== undefined ? ab.energyCost : (defCosts[type] || 0),
    drain: ab.drainPerSecond || 0,
    isWeapon: false, isDirectWeapon: false, isDefense: false, isMobility: false,
    isInstant: false, isHoming: false, isBurstOnRelease: false, isHoldCharge: false,
    isFiresOnRelease: false, isAutoAim: false, isSpawnAtEnemy: false,
    isMine: false, isOrbit: false, isTether: false, isReturns: false,
    range: 0, speed: 0, lifetime: 0, damage: ab.damage || 1,
    inheritFrac: 0, gravity: !!ab.gravity,
    pierces: !!ab.pierces, piercesRocks: !!(ab.pierces || ab.piercesRocks),
    sweepRad: 0, trackRad: 0, blastRadius: 0, burstRange: 0,
    sides: [0],
    muzzles: (ab.muzzles && ab.muzzles.length > 0) ? ab.muzzles : null,
    altMuzzles: !!ab.alternateMuzzles,
    improbWeights: null
  };

  if (type === 'projectile') {
    info.isWeapon = true;
    info.speed = ab.speed !== undefined ? ab.speed : 500;
    info.lifetime = ab.lifetime !== undefined ? ab.lifetime : 1;
    info.damage = ab.damage !== undefined ? ab.damage : 1;
    if (ab.corrode) info.damage += (ab.corrode.damage || 1) * (ab.corrode.ticks || 1);
    if (ab.count && ab.count > 1 && !ab.spread) info.damage *= ab.count;
    const inh = ab.inheritVelocity !== undefined ? ab.inheritVelocity : true;
    info.inheritFrac = inh ? (ab.inheritFraction !== undefined ? ab.inheritFraction : 1) : 0;
    info.isBurstOnRelease = !!ab.burstOnRelease;
    info.isHoldCharge = !!ab.holdCharge;
    info.isAutoAim = !!ab.aimsItself;
    info.isSpawnAtEnemy = ab.spawnAt === 'enemy';
    info.isMine = !!(ab.triggerRadius || (ab.explode && info.speed < 120));
    info.isOrbit = !!ab.orbit;
    info.isTether = !!ab.tether;
    info.isReturns = !!ab.returns;
    info.isHoming = !!(ab.homing || ab.drift);
    if (ab.sides && ab.sides.length > 0) info.sides = ab.sides.map(d => d * DEG);
    if (ab.burst) {
      info.burstRange = (ab.burst.speed || 300) * (ab.burst.lifetime || 0.5);
      info.blastRadius = info.burstRange;
    }
    if (ab.explode) {
      info.blastRadius = Math.max(info.blastRadius, ab.explode.radius || 0);
      info.damage = ab.explode.damage !== undefined ? ab.explode.damage : info.damage;
    }
    if (ab.flak) {
      info.blastRadius = Math.max(info.blastRadius, ab.flak.radius || 0);
      info.damage = Math.max(info.damage, ab.flak.damage || 1);
    }
    if (ab.well) info.blastRadius = Math.max(info.blastRadius, ab.well.radius || 0);
    if (ab.zone) info.blastRadius = Math.max(info.blastRadius, ab.zone.radius || 0);
    if (ab.triggerRadius) info.blastRadius = Math.max(info.blastRadius, ab.triggerRadius);

    if (info.isSpawnAtEnemy) {
      info.range = ab.range || 350;
      info.isInstant = true; info.isDirectWeapon = true;
      if (ab.flakAtHome) info.isDefense = true;
    } else if (info.isOrbit) {
      info.range = (ab.orbit.strikeRange || 250) + 100;
    } else if (info.isHoming) {
      const hSpd = (ab.homing && ab.homing.maxSpeed) || (ab.drift && ab.drift.maxSpeed) || info.speed;
      info.range = info.lifetime > 0 ? hSpd * info.lifetime * 0.85 : 1000;
      info.isDirectWeapon = true;
    } else {
      info.range = info.lifetime > 0 ? info.speed * info.lifetime : 900;
      if (!info.isMine) info.isDirectWeapon = true;
    }
  } else if (type === 'beam') {
    info.isWeapon = true; info.isDirectWeapon = true; info.isInstant = true;
    info.range = ab.range !== undefined ? ab.range : 250;
    info.damage = ab.damage !== undefined ? ab.damage : 1;
    info.sweepRad = (ab.sweepArc || 0) * DEG;
    info.isAutoAim = !!ab.autoAim;
    info.isFiresOnRelease = !!ab.firesOnRelease;
    if (ab.everyShot || ab.glowRadius > 0) info.isDefense = true;
  } else if (type === 'channel') {
    info.range = ab.range !== undefined ? ab.range : 350;
    info.drain = ab.drainPerSecond !== undefined ? ab.drainPerSecond : 5;
    info.trackRad = (ab.trackArc || 0) * DEG;
    if (ab.damagePerSecond > 0) {
      info.isWeapon = true; info.isDirectWeapon = true; info.isInstant = true;
      info.damage = ab.damagePerSecond;
    } else if (ab.trail) {
      info.isWeapon = true; info.range = 240;
    }
  } else if (type === 'shield') {
    info.isDefense = true;
  } else if (type === 'blink') {
    info.range = ab.distance !== undefined ? ab.distance : 300;
    info.isMobility = true;
    if (ab.pathDamage > 0) {
      info.isWeapon = true; info.isDirectWeapon = true; info.damage = ab.pathDamage;
    } else info.isDefense = true;
  } else if (type === 'teleport') {
    info.isMobility = true;
    if (ab.destination !== 'behindEnemy') info.isDefense = true;
  } else if (type === 'rewind') {
    info.isDefense = true; info.isMobility = true;
  } else if (type === 'summon') {
    info.isWeapon = ab.drone !== 'decoy';
    if (ab.drone === 'decoy') info.isDefense = true;
    info.range = 800;
  } else if (type === 'buff') {
    if (ab.ramDamage > 0) { info.isWeapon = true; info.damage = ab.ramDamage; info.range = 260; }
    if (ab.evadeChance > 0 || ab.zeroVelocity || ab.ignoreGravity) info.isDefense = true;
    if (ab.thrustMultiplier > 1 || ab.maxSpeedMultiplier > 1 || ab.turnMultiplier > 1) info.isMobility = true;
  } else if (type === 'area') {
    info.range = ab.radius !== undefined ? ab.radius : 160;
    if (ab.destroysEnergyProjectiles || ab.subvert || ab.push > 0) info.isDefense = true;
    if (ab.status || ab.throwsKnives || ab.subvert) info.isWeapon = true;
  } else if (type === 'cloak') {
    info.isDefense = true; info.isMobility = true;
  } else if (type === 'maneuver') {
    info.isMobility = true;
    if (ab.velocity === 'reverse' || ab.velocity === 'stop' || ab.tear) info.isDefense = true;
  } else if (type === 'transform') {
    info.isMobility = true;
    if (ab.sideShield) info.isDefense = true;
  } else if (type === 'improbability') {
    info.isDefense = true;
    const w = {};
    const effs = ab.effects || [{ kind: 'swap', weight: 1 }, { kind: 'tea', weight: 1 }];
    let tot = 0;
    for (let i = 0; i < effs.length; i++) tot += (effs[i].weight || 1);
    for (let i = 0; i < effs.length; i++) w[effs[i].kind] = (w[effs[i].kind] || 0) + (effs[i].weight || 1) / Math.max(1e-6, tot);
    info.improbWeights = w;
  }
  return info;
}

function analyzeShip(cfg) {
  const pri = analyzeAbility(cfg.primary, 'primary');
  const sec = analyzeAbility(cfg.secondary, 'secondary');
  const mainWeapon = pri.isDirectWeapon ? pri : (sec.isDirectWeapon ? sec : pri);

  let idealDist = 280;
  if (mainWeapon.type === 'beam') idealDist = clamp(mainWeapon.range * 0.68, 120, 340);
  else if (mainWeapon.type === 'channel' && mainWeapon.raw && mainWeapon.raw.damagePerSecond > 0) idealDist = clamp(mainWeapon.range * 0.6, 140, 330);
  else if (mainWeapon.type === 'projectile') {
    if (mainWeapon.isSpawnAtEnemy) idealDist = clamp(mainWeapon.range * 0.7, 120, 330);
    else if (mainWeapon.isHoming) idealDist = clamp(mainWeapon.range * 0.42, 240, 480);
    else {
      const r = mainWeapon.range;
      idealDist = r < 330 ? clamp(r * 0.62, 100, 220) : clamp(r * 0.48, 140, 395);
      if (mainWeapon.isBurstOnRelease && (cfg.maxSpeed || 260) <= 240) idealDist = clamp(r * 0.48, 360, 430);
    }
  } else if (mainWeapon.type === 'blink' && mainWeapon.raw && mainWeapon.raw.pathDamage > 0) {
    idealDist = mainWeapon.range * 0.6;
  }

  if (sec.type === 'channel' && sec.raw && sec.raw.pullForce > 0) idealDist = Math.min(idealDist, (sec.range || 300) * 0.72);
  if ((pri.type === 'buff' && pri.raw.ramDamage > 0) || (sec.type === 'buff' && sec.raw.ramDamage > 0)) idealDist = 85;

  const hasCloak = pri.type === 'cloak' || sec.type === 'cloak';
  const hasEnergyProj =
    (pri.type === 'projectile' && !pri.gravity && !pri.raw.mass) ||
    (sec.type === 'projectile' && !sec.gravity && !sec.raw.mass);
  const maxBlastRadius = Math.max(pri.blastRadius || 0, sec.blastRadius || 0);
  const enThreatRange = Math.max(pri.isWeapon ? pri.range : 0, sec.isWeapon ? sec.range : 0);

  return {
    cfg, pri, sec, mainWeapon, idealDist, hasCloak, hasEnergyProj, maxBlastRadius, enThreatRange,
    energyMax: (cfg.energy && cfg.energy.max) || 20,
    energyRegen: (cfg.energy && cfg.energy.regenPerSecond) || 2
  };
}

// --- LOS & Target Prediction ---

function findPathBlocker(x1, y1, x2, y2, body, wells, rocks, ignoreRocks, margin) {
  if (body) {
    const bx = wrapDx(body.x - x1) + x1, by = wrapDy(body.y - y1) + y1;
    if (segHitsCircle(x1, y1, x2, y2, bx, by, body.r + margin)) return { kind: 'body', x: bx, y: by, r: body.r };
  }
  if (wells) {
    for (let i = 0; i < wells.length; i++) {
      const w = wells[i];
      if (w.r > 0) {
        const wx = wrapDx(w.x - x1) + x1, wy = wrapDy(w.y - y1) + y1;
        if (segHitsCircle(x1, y1, x2, y2, wx, wy, w.r + margin)) return { kind: 'well', x: wx, y: wy, r: w.r };
      }
    }
  }
  if (!ignoreRocks && rocks) {
    const maxR = Math.hypot(x2 - x1, y2 - y1) + 70;
    const maxR2 = maxR * maxR;
    for (let i = 0; i < rocks.length; i++) {
      const rk = rocks[i];
      const rx = wrapDx(rk.x - x1) + x1, ry = wrapDy(rk.y - y1) + y1;
      if (distSq(x1, y1, rx, ry) > maxR2) continue;
      if (segHitsCircle(x1, y1, x2, y2, rx, ry, rk.r + margin)) return { kind: 'rock', x: rx, y: ry, r: rk.r };
    }
  }
  return null;
}

function checkPathClear(x1, y1, x2, y2, body, wells, rocks, ignoreRocks, margin) {
  return findPathBlocker(x1, y1, x2, y2, body, wells, rocks, ignoreRocks, margin) === null;
}

function predictBodyState(obj, t, body, wells, isShip, extraAx, extraAy) {
  let x = obj.x, y = obj.y, vx = obj.vx, vy = obj.vy;
  const steps = t > 0.35 ? 4 : (t > 0.12 ? 2 : 1);
  const h = t / steps;
  const eax = extraAx || 0, eay = extraAy || 0;
  for (let i = 0; i < steps; i++) {
    const g = calcGravity(x, y, vx, vy, body, wells, isShip);
    vx += (g.ax + eax) * h;
    vy += (g.ay + eay) * h;
    x += vx * h;
    y += vy * h;
  }
  return { x, y, vx, vy };
}

function solveProjectileLead(mePos, target, abInfo, view, modeMultLife, slot, useEnAccel) {
  const speed = abInfo.speed;
  const maxLife = abInfo.lifetime > 0 ? abInfo.lifetime * (modeMultLife || 1) : 2.5;
  const inherit = abInfo.inheritFrac;
  const rx = target.x - mePos.x, ry = target.y - mePos.y;
  const rvx = target.vx - mePos.vx * inherit, rvy = target.vy - mePos.vy * inherit;

  const a = rvx * rvx + rvy * rvy - speed * speed;
  const b = 2 * (rx * rvx + ry * rvy);
  const c = rx * rx + ry * ry;
  let t = -1;
  if (Math.abs(a) < 1e-4) {
    if (Math.abs(b) > 1e-4) t = -c / b;
  } else {
    const disc = b * b - 4 * a * c;
    if (disc >= 0) {
      const sq = Math.sqrt(disc);
      const t1 = (-b - sq) / (2 * a), t2 = (-b + sq) / (2 * a);
      if (t1 > 0 && t2 > 0) t = Math.min(t1, t2);
      else if (t1 > 0) t = t1;
      else if (t2 > 0) t = t2;
    }
  }

  if (abInfo.raw && abInfo.raw.fuse && abInfo.lifetime > 0) {
    const tFuse = maxLife;
    const pred = predictBodyState(target, tFuse, view.body, view.wells, false, 0, 0);
    const dx = pred.x - mePos.x - mePos.vx * inherit * tFuse;
    const dy = pred.y - mePos.y - mePos.vy * inherit * tFuse;
    if (Math.abs(Math.hypot(dx, dy) - speed * tFuse) <= Math.max(45, abInfo.blastRadius * 0.85)) {
      const ang = Math.atan2(dy, dx);
      const clear = checkPathClear(mePos.x, mePos.y, pred.x, pred.y, view.body, view.wells, view.rocks, abInfo.piercesRocks, 3);
      return { angle: ang, t: tFuse, clear, aimX: pred.x, aimY: pred.y };
    }
    return null;
  }

  if (t < 0 || t > maxLife * 1.08) {
    if (abInfo.isHoming && Math.sqrt(c) <= abInfo.range * 1.1) {
      return { angle: Math.atan2(ry, rx), t: Math.sqrt(c) / Math.max(150, speed), clear: true, approx: true };
    }
    return null;
  }

  const body = view.body, wells = view.wells;
  let eax = (useEnAccel && t < 0.65) ? enAccelX * 0.22 : 0;
  let eay = (useEnAccel && t < 0.65) ? enAccelY * 0.22 : 0;

  if (!useEnAccel && target.obj && target.obj.homing && t > 0.08) {
    const dToMe = Math.hypot(mePos.x - target.x, mePos.y - target.y) || 1;
    eax = ((mePos.x - target.x) / dToMe) * 52;
    eay = ((mePos.y - target.y) / dToMe) * 52;
  }

  let aimX = target.x + target.vx * t, aimY = target.y + target.vy * t;
  let aimAngle = Math.atan2(aimY - mePos.y - mePos.vy * inherit * t, aimX - mePos.x - mePos.vx * inherit * t);

  if (t > 0.05 && ((body && body.gm > 0) || eax !== 0 || eay !== 0)) {
    const targetGrav = (useEnAccel || !target.obj || target.obj.gravity !== false);
    const pred = targetGrav
      ? predictBodyState(target, t, body, wells, false, eax, eay)
      : { x: target.x + target.vx * t + 0.5 * eax * t * t, y: target.y + target.vy * t + 0.5 * eay * t * t };
    const tx = pred.x, ty = pred.y;
    let dx = tx - mePos.x - mePos.vx * inherit * t;
    let dy = ty - mePos.y - mePos.vy * inherit * t;
    aimAngle = Math.atan2(dy, dx);
    t = Math.hypot(dx, dy) / speed;

    if (abInfo.gravity && t <= maxLife * 1.08) {
      let corrX = tx, corrY = ty;
      for (let iter = 0; iter < 2; iter++) {
        dx = corrX - mePos.x - mePos.vx * inherit * t;
        dy = corrY - mePos.y - mePos.vy * inherit * t;
        aimAngle = Math.atan2(dy, dx);
        let sx = mePos.x, sy = mePos.y;
        let svx = mePos.vx * inherit + Math.cos(aimAngle) * speed;
        let svy = mePos.vy * inherit + Math.sin(aimAngle) * speed;
        const steps = 4, h = t / steps;
        for (let k = 0; k < steps; k++) {
          const g = calcGravity(sx, sy, svx, svy, body, wells, false);
          svx += g.ax * h; svy += g.ay * h;
          sx += svx * h; sy += svy * h;
        }
        const ex = tx - sx, ey = ty - sy;
        corrX += ex; corrY += ey;
        if (ex * ex + ey * ey < 9) break;
      }
      dx = corrX - mePos.x - mePos.vx * inherit * t;
      dy = corrY - mePos.y - mePos.vy * inherit * t;
      aimAngle = Math.atan2(dy, dx);
    }
    aimX = tx; aimY = ty;
  }

  const reachMargin = (abInfo.blastRadius > 0 ? abInfo.blastRadius * 0.5 : 0) + (target.r || 10);
  if (t > maxLife + reachMargin / Math.max(100, speed)) return null;

  if (abInfo.muzzles && abInfo.muzzles.length > 0 && abInfo.altMuzzles) {
    const mz = abInfo.muzzles[muzzleIdx[slot] % abInfo.muzzles.length];
    if (mz && Math.abs(mz.y) > 1.5) {
      const rayDist = Math.max(25, speed * t - (mz.x || 0));
      aimAngle = wrapAngle(aimAngle - Math.asin(clamp(mz.y / rayDist, -0.55, 0.55)));
    }
  }

  const shotR = (abInfo.raw && abInfo.raw.radius) || 3;
  let blocker = null;
  if (!abInfo.isHoming) {
    blocker = findPathBlocker(mePos.x, mePos.y, aimX, aimY, body, wells, view.rocks, abInfo.piercesRocks, shotR);
  } else {
    const lx = mePos.x + Math.cos(aimAngle) * Math.min(170, Math.sqrt(c));
    const ly = mePos.y + Math.sin(aimAngle) * Math.min(170, Math.sqrt(c));
    blocker = findPathBlocker(mePos.x, mePos.y, lx, ly, body, wells, view.rocks, false, shotR + 2);
  }

  return { angle: aimAngle, t, clear: blocker === null, blocker, aimX, aimY };
}

function bestNoseForSides(meAngle, fireAngle, sides) {
  let best = wrapAngle(fireAngle - sides[0]);
  let bestErr = Math.abs(wrapAngle(best - meAngle));
  for (let i = 1; i < sides.length; i++) {
    const cand = wrapAngle(fireAngle - sides[i]);
    const err = Math.abs(wrapAngle(cand - meAngle));
    if (err < bestErr) { bestErr = err; best = cand; }
  }
  return { noseAngle: best, err: bestErr };
}

// --- Hazard Helpers ---

function checkFlareStatus(x, y, body, hazards, tOffset) {
  if (!M.flares || !hazards || hazards.length === 0 || !body) return null;
  const dx = wrapDx(x - body.x), dy = wrapDy(y - body.y);
  const d = Math.hypot(dx, dy);
  if (d > M.flares.reach + 35) return null;
  const ang = Math.atan2(dy, dx);
  const halfSpread = (M.flares.spreadDegrees * DEG) * 0.5 + 0.07;

  for (let i = 0; i < hazards.length; i++) {
    const hz = hazards[i];
    if (hz.type !== 'flare') continue;
    if (Math.abs(wrapAngle(ang - hz.angle)) > halfSpread) continue;
    if (hz.phase === 'warning') {
      const tHit = Math.max(0, hz.left - tOffset) + Math.max(0, d - body.r) / Math.max(1, M.flares.speed);
      return { inWedge: true, firing: false, tHit, angle: hz.angle, d };
    } else {
      const frontNow = hz.front + M.flares.speed * tOffset;
      const tailNow = frontNow - M.flares.thickness;
      if (d >= tailNow - 22 && d <= frontNow + 28) return { inWedge: true, firing: true, tHit: 0, angle: hz.angle, d };
      if (d > frontNow) return { inWedge: true, firing: true, tHit: (d - frontNow) / Math.max(1, M.flares.speed), angle: hz.angle, d };
    }
  }
  return null;
}

function checkJetStatus(x, y, body, hazards, tOffset) {
  if (!M.jets || !hazards || hazards.length === 0 || !body) return null;
  const dx = wrapDx(x - body.x), dy = wrapDy(y - body.y);
  const d = Math.hypot(dx, dy);
  if (d > M.jets.reach + 20) return null;
  const prec = (M.jets.precessionDegreesPerSecond || 0) * DEG;
  const halfWJet = (M.jets.width || 140) * 0.5 + 15;
  for (let i = 0; i < hazards.length; i++) {
    const hz = hazards[i];
    if (hz.type !== 'jets') continue;
    const ja = hz.angle + prec * tOffset;
    const perp = Math.abs(-Math.sin(ja) * dx + Math.cos(ja) * dy);
    if (perp < halfWJet) return { firing: hz.phase === 'firing', jetAng: ja, perp };
  }
  return null;
}

// --- Threat Prefiltering & Safety Rollout ---

function prefilterThreats(me, view) {
  const rocks = [];
  if (view.rocks) {
    for (let i = 0; i < view.rocks.length; i++) {
      const rk = view.rocks[i];
      const d2 = distSq(me.x, me.y, rk.x, rk.y);
      if (d2 < 700 * 700) rocks.push({ rk, d2 });
    }
    rocks.sort((a, b) => a.d2 - b.d2);
    if (rocks.length > 10) rocks.length = 10;
  }

  const shots = [];
  if (view.shots) {
    for (let i = 0; i < view.shots.length; i++) {
      const s = view.shots[i];
      if (s.mine) continue;
      const d2 = distSq(me.x, me.y, s.x, s.y);
      if (d2 > 760 * 760) continue;
      const ca = closestApproach(s.x - me.x, s.y - me.y, s.vx - me.vx, s.vy - me.vy, 1.6);
      if (ca.d2 < 185 * 185 || s.homing) shots.push({ s, t: ca.t });
    }
    shots.sort((a, b) => a.t - b.t);
    if (shots.length > 14) shots.length = 14;
  }

  const walls = [];
  if (view.walls) {
    for (let i = 0; i < view.walls.length; i++) {
      const w = view.walls[i];
      if (w.mine) continue;
      const d2 = pointSegDistSq(me.x, me.y, w.x, w.y, w.x + w.dx, w.y + w.dy);
      if (d2 < 480 * 480) walls.push({ w, d2 });
    }
    walls.sort((a, b) => a.d2 - b.d2);
    if (walls.length > 10) walls.length = 10;
  }

  const zones = [];
  if (view.zones) {
    for (let i = 0; i < view.zones.length; i++) if (!view.zones[i].mine) zones.push(view.zones[i]);
  }

  return { rocks: rocks.map(o => o.rk), shots: shots.map(o => o.s), walls: walls.map(o => o.w), zones };
}

function evaluateManeuver(me, view, threats, steerAngle, doThrust, horizon, steps, desiredVx, desiredVy, combatAngle, survivalMode, pdShotId) {
  let x = me.x, y = me.y, vx = me.vx, vy = me.vy, ang = me.angle;
  const h = horizon / steps;
  const maxTurn = me.frozen > 0 ? 0 : me.turnRate * h;
  const body = view.body, wells = view.wells, hazards = view.hazards;
  const rShip = me.r, shielded = me.shield, invuln = me.invulnerable;
  const pad = survivalMode ? 12 : 0;
  const enBlastShotPad = enProf.maxBlastRadius > 60 ? 10 : 0;

  let hardDanger = 0, softDanger = 0, fatal = false, minBodyClear = 9999;

  for (let i = 1; i <= steps; i++) {
    const t = i * h;
    if (maxTurn > 0) {
      const diff = wrapAngle(steerAngle - ang);
      ang = Math.abs(diff) <= maxTurn ? steerAngle : wrapAngle(ang + (diff > 0 ? maxTurn : -maxTurn));
    }

    const g = calcGravity(x, y, vx, vy, body, wells, true);
    vx += g.ax * h; vy += g.ay * h;

    if (doThrust) {
      const sm = getSlingshotMults(x, y, body);
      const effT = me.thrust * sm.tm, effMax = me.maxSpeed * sm.sm;
      const oldSpd = Math.hypot(vx, vy);
      const nvx = vx + Math.cos(ang) * effT * h;
      const nvy = vy + Math.sin(ang) * effT * h;
      const newSpd = Math.hypot(nvx, nvy);
      if (newSpd > effMax && newSpd > oldSpd) {
        const s = Math.max(effMax, oldSpd) / newSpd;
        vx = nvx * s; vy = nvy * s;
      } else { vx = nvx; vy = nvy; }
    }

    const spd2 = vx * vx + vy * vy;
    if (spd2 > absMaxSpeed * absMaxSpeed) {
      const s = absMaxSpeed / Math.sqrt(spd2);
      vx *= s; vy *= s;
    }

    x += vx * h; y += vy * h;
    const wDecay = 1 / (0.3 + t);

    if (body) {
      const clear = Math.hypot(wrapDx(body.x - x), wrapDy(body.y - y)) - (body.r + rShip);
      if (clear < minBodyClear) minBodyClear = clear;
      if (clear < 14 + pad) { hardDanger += 140000 * wDecay; fatal = true; }
      else if (clear < 45 + pad) softDanger += (45 + pad - clear) * 35 * wDecay;
    }

    if (wells && wells.length > 0) {
      for (let k = 0; k < wells.length; k++) {
        const w = wells[k];
        if (w.left < t || w.r <= 0) continue;
        const clear = Math.hypot(wrapDx(w.x + w.vx * t - x), wrapDy(w.y + w.vy * t - y)) - (w.r + rShip);
        if (clear < 15 + pad) { hardDanger += 110000 * wDecay; fatal = true; }
        else if (clear < 45 + pad) softDanger += (45 + pad - clear) * 35 * wDecay;
      }
    }

    const prot = (shielded > t || invuln > t);
    if (!prot) {
      for (let k = 0; k < threats.rocks.length; k++) {
        const rk = threats.rocks[k];
        const dx = x - (rk.x + rk.vx * t), dy = y - (rk.y + rk.vy * t);
        const hitR = rk.r + rShip + 6 + pad;
        const d2 = dx * dx + dy * dy;
        if (d2 < hitR * hitR) { hardDanger += 22000 * wDecay; fatal = true; }
        else if (d2 < (hitR + 18) * (hitR + 18)) softDanger += (hitR + 18 - Math.sqrt(d2)) * 18 * wDecay;
      }

      if (i <= 8) {
        for (let k = 0; k < threats.shots.length; k++) {
          const s = threats.shots[k];
          if (s.left !== null && s.left < t) continue;
          // Don't turn away from a shootable missile we're actively shooting down while we still have time!
          if (pdShotId !== null && s.id === pdShotId && t > 0.34) continue;
          let sx = s.x + s.vx * t, sy = s.y + s.vy * t;
          if (s.homing) {
            const hx = x - sx, hy = y - sy;
            const hd = Math.hypot(hx, hy) || 1;
            const pull = Math.min(hd, 65 * t * t);
            sx += (hx / hd) * pull; sy += (hy / hd) * pull;
          }
          const dx = x - sx, dy = y - sy;
          const hitR = rShip + s.r + (s.homing ? 12 : 7) + (s.gravity ? enBlastShotPad : 0) + pad * 0.5;
          const d2 = dx * dx + dy * dy;
          if (d2 < hitR * hitR) {
            const dmg = Math.max(1, s.damage || 1);
            if (dmg >= 2 || t < 0.45 || survivalMode) {
              hardDanger += dmg * 3400 * wDecay;
              if (dmg >= 3 || survivalMode) fatal = true;
            } else softDanger += dmg * 900 * wDecay;
          }
        }
      }

      for (let k = 0; k < threats.walls.length; k++) {
        const wl = threats.walls[k];
        if (wl.left < t) continue;
        if (pointSegDistSq(x, y, wl.x, wl.y, wl.x + wl.dx, wl.y + wl.dy) < (rShip + 7) * (rShip + 7)) {
          hardDanger += 16000 * wDecay; fatal = true;
        }
      }

      for (let k = 0; k < threats.zones.length; k++) {
        const z = threats.zones[k];
        if (z.left < t) continue;
        if (distSq(x, y, z.x + z.vx * t, z.y + z.vy * t) < (z.r + rShip + 4) * (z.r + rShip + 4)) {
          softDanger += 1200 * wDecay;
        }
      }

      if (hazards && hazards.length > 0 && (i <= 5 || i % 2 === 1)) {
        const fl = checkFlareStatus(x, y, body, hazards, t);
        if (fl) {
          if (fl.tHit < 0.2) { hardDanger += 20000 * wDecay; fatal = true; }
          else if (fl.tHit < 1.2) softDanger += 1800 * wDecay;
        } else if (i <= 4) {
          const jt = checkJetStatus(x, y, body, hazards, t);
          if (jt && jt.firing) softDanger += 550 * wDecay;
        }
      }
    }
  }

  const vErr = Math.hypot(vx - desiredVx, vy - desiredVy);
  const angErr = combatAngle !== null ? Math.abs(wrapAngle(steerAngle - combatAngle)) : 0;
  return { cost: hardDanger + softDanger + vErr * 0.4 + angErr * 65, hardDanger, softDanger, fatal, minBodyClear };
}

// --- Immediate Threat & Point-Defense Assessment ---

function assessImmediateDanger(me, enemy, view, threats) {
  const res = {
    imminentHitDmg: 0, imminentHitT: 99, imminentRockT: 99,
    imminentFlareT: 99, imminentDroneT: 99, imminentBodyT: 99,
    enemyBeamThreat: false, enemyBeamDmg: 0, enemyBeamRange: 0, enemyBeamCost: 0,
    areaEnergyShots: 0, areaEnergyDmg: 0, areaSubvertVal: 0,
    totalEnemyShots: 0,
    dodgeVx: 0, dodgeVy: 0,
    pdTarget: null, pdScore: 0, pdFatal: false
  };

  const body = view.body, rShip = me.r;
  const areaR = myProf.sec.type === 'area' ? myProf.sec.range : (myProf.pri.type === 'area' ? myProf.pri.range : 160);
  const enBlastPad = enProf.maxBlastRadius > 0 ? Math.min(55, enProf.maxBlastRadius * 0.36) : 0;

  if (view.shots) {
    for (let i = 0; i < view.shots.length; i++) {
      const s = view.shots[i];
      if (s.mine) continue;
      res.totalEnemyShots++;
      const rx = s.x - me.x, ry = s.y - me.y;
      const d = Math.hypot(rx, ry);
      const rvx = s.vx - me.vx, rvy = s.vy - me.vy;
      const approaching = (rx * rvx + ry * rvy) < 0;
      const dmg = Math.max(1, s.damage || 1);

      const ca = closestApproach(rx, ry, rvx, rvy, 1.4);
      const hitR = rShip + s.r + 9;
      if (ca.d2 < hitR * hitR && (s.left === null || ca.t <= s.left + 0.05)) {
        if (ca.t < res.imminentHitT) res.imminentHitT = ca.t;
        if (ca.t < 0.38) res.imminentHitDmg += dmg;
      }

      const dodgeRad = rShip + s.r + 42 + (s.gravity && enBlastPad > 0 ? enBlastPad : 0);
      if ((approaching || s.homing) && ca.t > 0.03 && ca.t < 1.25 && ca.d2 < dodgeRad * dodgeRad) {
        const sLen = Math.hypot(rvx, rvy) || 1;
        const cax = rx + rvx * ca.t, cay = ry + rvy * ca.t;
        let px = -rvy / sLen, py = rvx / sLen;
        if (px * cax + py * cay > 0) { px = -px; py = -py; }
        const w = (dmg * (s.homing ? 240 : 180)) / (0.25 + ca.t);
        res.dodgeVx += px * w; res.dodgeVy += py * w;
      }

      if (d < areaR * 0.92 && (approaching || s.homing || d < areaR * 0.55)) {
        if (!s.gravity) { res.areaEnergyShots++; res.areaEnergyDmg += dmg; }
        res.areaSubvertVal += dmg * (s.homing ? 2.5 : 1.2);
      }

      if (s.shootable && d < 560 && (approaching || s.homing)) {
        const sc = (dmg * 36 + (s.homing ? 80 : 12)) * (560 / (d + 55));
        if (sc > res.pdScore) {
          res.pdScore = sc;
          res.pdFatal = (dmg >= me.crew) || (s.homing && d < 420);
          res.pdTarget = { kind: 'shot', obj: s, x: s.x, y: s.y, vx: s.vx, vy: s.vy, r: s.r + 2 };
        }
      }
    }
  }

  if (view.drones) {
    for (let i = 0; i < view.drones.length; i++) {
      const dr = view.drones[i];
      if (dr.mine || dr.on === 'me') continue;
      const rx = dr.x - me.x, ry = dr.y - me.y;
      const d = Math.hypot(rx, ry);
      const ca = closestApproach(rx, ry, dr.vx - me.vx, dr.vy - me.vy, 1.0);
      if ((dr.type === 'swarmer' || dr.type === 'boarder' || dr.type === 'limpet' || dr.type === 'leech') &&
          ca.d2 < (rShip + dr.r + 12) * (rShip + dr.r + 12)) {
        if (ca.t < res.imminentDroneT) res.imminentDroneT = ca.t;
      }
      if (d < areaR * 0.9) {
        res.areaSubvertVal += (dr.type === 'leech' || dr.type === 'boarder' || dr.type === 'fighter') ? 6 : 4;
      }
      if (d < 460 && dr.type !== 'decoy') {
        const highVal = (dr.type === 'leech' || dr.type === 'boarder' || dr.type === 'swarmer' || dr.type === 'limpet');
        const prio = highVal ? 74 : 30;
        const sc = prio * (460 / (d + 75));
        if (sc > res.pdScore) {
          res.pdScore = sc;
          res.pdFatal = highVal && d < 300;
          res.pdTarget = { kind: 'drone', obj: dr, x: dr.x, y: dr.y, vx: dr.vx, vy: dr.vy, r: dr.r, highVal };
        }
      }
    }
  }

  const fl = checkFlareStatus(me.x, me.y, body, view.hazards, 0);
  if (fl) res.imminentFlareT = fl.tHit;

  for (let i = 0; i < threats.rocks.length; i++) {
    const rk = threats.rocks[i];
    const ca = closestApproach(rk.x - me.x, rk.y - me.y, rk.vx - me.vx, rk.vy - me.vy, 0.45);
    if (ca.d2 < (rShip + rk.r + 4) * (rShip + rk.r + 4) && ca.t < res.imminentRockT) res.imminentRockT = ca.t;
  }

  if (body) {
    const bdx = wrapDx(body.x - me.x), bdy = wrapDy(body.y - me.y);
    const bca = closestApproach(bdx, bdy, -me.vx, -me.vy, 1.0);
    if (bca.d2 < (body.r + rShip + 15) * (body.r + rShip + 15)) res.imminentBodyT = bca.t;
  }

  if (enemy && enemy.shutdown <= 0) {
    const dx = me.x - enemy.x, dy = me.y - enemy.y;
    const d = Math.hypot(dx, dy);
    const enAimErr = Math.abs(wrapAngle(Math.atan2(dy, dx) - enemy.angle));

    const checkEnAb = (ab) => {
      if (!ab || !ab.isWeapon) return;
      if (ab.type === 'beam') {
        const arc = Math.max(0.17, ab.sweepRad * 0.55);
        const ready = ab.slot === 'primary' ? enemy.ready.primary : enemy.ready.secondary;
        if (d <= ab.range + rShip + 12 && (ab.isAutoAim || enAimErr <= arc) &&
            enemy.energy >= ab.cost * 0.9 && (ready || enemy.charging !== null)) {
          if (checkPathClear(enemy.x, enemy.y, me.x, me.y, body, view.wells, view.rocks, ab.pierces, 2)) {
            res.enemyBeamThreat = true;
            res.enemyBeamDmg = Math.max(res.enemyBeamDmg, ab.damage);
            res.enemyBeamRange = Math.max(res.enemyBeamRange, ab.range);
            res.enemyBeamCost = ab.cost;
          }
        }
      } else if (ab.type === 'channel' && ab.raw && ab.raw.damagePerSecond > 0) {
        const arc = Math.max(0.15, ab.trackRad * 0.55);
        if (d <= ab.range + rShip + 10 && enAimErr <= arc && enemy.energy >= 2.5) {
          if (checkPathClear(enemy.x, enemy.y, me.x, me.y, body, view.wells, view.rocks, false, 2)) {
            res.enemyBeamThreat = true;
            res.enemyBeamDmg = Math.max(res.enemyBeamDmg, ab.damage * 0.5);
            res.enemyBeamRange = Math.max(res.enemyBeamRange, ab.range);
            res.enemyBeamCost = 3;
          }
        }
      } else if (ab.type === 'blink' && ab.raw && ab.raw.pathDamage > 0) {
        if (d <= ab.range + rShip && enAimErr <= 0.22 && enemy.energy >= ab.cost) {
          res.enemyBeamThreat = true;
          res.enemyBeamDmg = Math.max(res.enemyBeamDmg, ab.damage);
          res.enemyBeamRange = Math.max(res.enemyBeamRange, ab.range);
          res.enemyBeamCost = ab.cost;
        }
      }
    };
    checkEnAb(enProf.pri); checkEnAb(enProf.sec);

    if (enemy.buff > 0 && ((enProf.pri.type === 'buff' && enProf.pri.raw.ramDamage > 0) ||
                           (enProf.sec.type === 'buff' && enProf.sec.raw.ramDamage > 0))) {
      const ca = closestApproach(enemy.x - me.x, enemy.y - me.y, enemy.vx - me.vx, enemy.vy - me.vy, 0.5);
      if (ca.d2 < (rShip + enemy.r + 12) * (rShip + enemy.r + 12) && ca.t < res.imminentHitT) {
        res.imminentHitT = ca.t; res.imminentHitDmg += 5;
      }
    }
  }

  return res;
}

// --- Blink Safety Check ---

function isBlinkSafe(me, view, threats, distance) {
  const lx = me.x + Math.cos(me.angle) * distance;
  const ly = me.y + Math.sin(me.angle) * distance;
  const body = view.body;
  if (body && Math.hypot(wrapDx(body.x - lx), wrapDy(body.y - ly)) < body.r + me.r + 48) return false;
  if (view.wells) {
    for (let i = 0; i < view.wells.length; i++) {
      const w = view.wells[i];
      if (w.r > 0 && Math.hypot(wrapDx(w.x - lx), wrapDy(w.y - ly)) < w.r + me.r + 42) return false;
    }
  }
  if (view.rocks) {
    for (let i = 0; i < view.rocks.length; i++) {
      const rk = view.rocks[i];
      if (Math.hypot(wrapDx(rk.x - lx), wrapDy(rk.y - ly)) < rk.r + me.r + 20) return false;
    }
  }
  if (view.zones) {
    for (let i = 0; i < view.zones.length; i++) {
      const z = view.zones[i];
      if (!z.mine && Math.hypot(wrapDx(z.x - lx), wrapDy(z.y - ly)) < z.r + me.r + 8) return false;
    }
  }
  const fakeMe = {
    x: lx, y: ly, vx: me.vx, vy: me.vy, angle: me.angle,
    r: me.r, thrust: me.thrust, maxSpeed: me.maxSpeed, turnRate: me.turnRate,
    shield: me.shield, invulnerable: Math.max(me.invulnerable, 0.3), frozen: me.frozen
  };
  const ev = evaluateManeuver(fakeMe, view, threats, me.angle, false, 0.65, 5, me.vx, me.vy, me.angle, false, null);
  return !ev.fatal && ev.minBodyClear > 18;
}

// --- Shot Tracking (burstOnRelease + Muzzle Sync) ---

function updateShotTracking(me, view) {
  const currentMyIds = new Set();
  const myShotsById = new Map();
  const newlySpawned = [];

  if (view.shots) {
    for (let i = 0; i < view.shots.length; i++) {
      const s = view.shots[i];
      if (s.mine) {
        currentMyIds.add(s.id);
        myShotsById.set(s.id, s);
        if (!seenMyShotIds.has(s.id)) newlySpawned.push(s);
      }
    }
  }

  for (const slot of ['primary', 'secondary']) {
    const ab = slot === 'primary' ? myProf.pri : myProf.sec;
    if (ab.muzzles && ab.altMuzzles && ab.muzzles.length > 1 && newlySpawned.length > 0) {
      const ux = Math.cos(prevMeAngle), uy = Math.sin(prevMeAngle);
      const expR = (ab.raw && ab.raw.radius) || 3;
      for (let i = 0; i < newlySpawned.length; i++) {
        const s = newlySpawned[i];
        if (Math.abs(s.r - expR) > 0.8 || !!s.homing !== ab.isHoming) continue;
        const dx = (s.x - s.vx * (dt * 0.5)) - (me.x - me.vx * (dt * 0.5));
        const dy = (s.y - s.vy * (dt * 0.5)) - (me.y - me.vy * (dt * 0.5));
        if (dx * dx + dy * dy < 160 * 160) {
          const lat = -uy * dx + ux * dy;
          let bestK = 0, bestDiff = 9999;
          for (let k = 0; k < ab.muzzles.length; k++) {
            const diff = Math.abs(lat - (ab.muzzles[k].y || 0));
            if (diff < bestDiff) { bestDiff = diff; bestK = k; }
          }
          muzzleIdx[slot] = (bestK + 1) % ab.muzzles.length;
          break;
        }
      }
    }

    if (!ab.isBurstOnRelease) continue;
    if (burstState[slot] === 'launching') {
      const expR = (ab.raw && ab.raw.radius) || 3;
      let match = null;
      for (let i = 0; i < newlySpawned.length; i++) {
        if (Math.abs(newlySpawned[i].r - expR) < 1.2) { match = newlySpawned[i]; break; }
      }
      if (match) {
        burstShotId[slot] = match.id;
        burstState[slot] = 'holding';
      } else {
        burstWaitTicks[slot]++;
        if (burstWaitTicks[slot] >= 1) {
          burstState[slot] = 'cooldown';
          burstShotId[slot] = null;
        }
      }
    } else if (burstState[slot] === 'holding') {
      if (!myShotsById.has(burstShotId[slot])) {
        burstState[slot] = 'cooldown';
        burstShotId[slot] = null;
      }
    } else if (burstState[slot] === 'cooldown') {
      if (!wasHeld[slot]) {
        burstState[slot] = 'idle';
        burstShotId[slot] = null;
      }
    }
  }

  seenMyShotIds = currentMyIds;
  return myShotsById;
}

function shouldReleaseBurstShot(shot, ab, me, enemy, view) {
  const raw = ab.raw;
  const isBurst = !!raw.burst, isWell = !!raw.well, isZone = !!raw.zone;
  const effR = isBurst ? ab.burstRange : (isWell ? raw.well.radius : (isZone ? raw.zone.radius : 120));

  if (isWell && raw.well.coreRadius > 0 && Math.hypot(shot.x - me.x, shot.y - me.y) < raw.well.coreRadius + me.r + 32) {
    return false;
  }

  // Detonate on high-value enemy drones ONLY close enough to guarantee kill (or let direct hit land!)
  if (isBurst && view.drones) {
    for (let i = 0; i < view.drones.length; i++) {
      const dr = view.drones[i];
      if (dr.mine || dr.type === 'decoy') continue;
      const ca = closestApproach(dr.x - shot.x, dr.y - shot.y, dr.vx - shot.vx, dr.vy - shot.vy, 0.3);
      const dC = Math.sqrt(ca.d2);
      if (dC <= dr.r + shot.r + 2 && ca.t <= 0.22) return false; // direct hit kills cleanly!
      const killR = dr.crew <= (raw.burst.damage || 1) ? effR * 0.65 : Math.min(effR * 0.42, 65);
      if (ca.t <= dt * 0.52 && dC <= killR) return true;
    }
  }

  if (enemy && enemy.shield <= 0.15 && enemy.invulnerable <= 0.15) {
    const rx = enemy.x - shot.x, ry = enemy.y - shot.y;
    const d = Math.hypot(rx, ry);
    const rvx = enemy.vx - shot.vx, rvy = enemy.vy - shot.vy;
    const ca = closestApproach(rx, ry, rvx, rvy, 0.45);
    const dClosest = Math.sqrt(ca.d2);

    if (isBurst) {
      const directHitR = enemy.r + shot.r + 1.5;
      const directBetter = ab.damage >= (raw.burst.damage || 1) * 3;
      if (directBetter && dClosest <= directHitR && ca.t <= 0.25) return false;
      if (ca.t <= dt * 0.52 && dClosest <= effR * 0.9) return true;
      if ((rx * rvx + ry * rvy) > 0 && d <= effR * 0.95) return true;
      if (d <= effR * 0.92 && view.rocks) {
        for (let i = 0; i < view.rocks.length; i++) {
          const rk = view.rocks[i];
          const rca = closestApproach(rk.x - shot.x, rk.y - shot.y, rk.vx - shot.vx, rk.vy - shot.vy, dt * 1.1);
          if (rca.d2 < (rk.r + shot.r + 3) * (rk.r + shot.r + 3)) return true;
        }
      }
    } else if (isWell || isZone) {
      if (ca.t <= dt * 0.52 && dClosest <= effR * 0.72) return true;
      if (d <= effR * 0.42) return true;
    }

    if ((rx * rvx + ry * rvy) > 0 && d > effR * 1.08) return true;
  }

  return false;
}

// --- Ability Decision Engine ---

function decideAbility(slot, ab, otherAb, me, enemy, view, threats, danger, myShotsById, fireLeads, primaryWanted, survivalMode) {
  if (!ab || ab.type === 'none') return false;
  const raw = ab.raw;
  const ready = slot === 'primary' ? me.ready.primary : me.ready.secondary;
  const inSalvo = view.time < salvoEndTime;

  if (ab.isBurstOnRelease) {
    if (burstState[slot] === 'holding') {
      const s = myShotsById.get(burstShotId[slot]);
      if (s) {
        if (shouldReleaseBurstShot(s, ab, me, enemy, view)) {
          burstState[slot] = 'cooldown'; return false;
        }
        return true;
      }
      burstState[slot] = 'cooldown'; return false;
    }
    if (burstState[slot] === 'launching') return true;
    if (burstState[slot] === 'cooldown' || wasHeld[slot]) return false;
  }

  if (ab.type === 'beam' && ab.isFiresOnRelease && me.charging !== null) {
    if (me.charging > 0) return true;
    if (enemy && enemy.shield <= 0.05 && enemy.invulnerable <= 0.05) {
      const hitOk = ab.sweepRad > 0
        ? (Math.hypot(enemy.x - me.x, enemy.y - me.y) <= ab.range + enemy.r - 4 &&
           Math.abs(wrapAngle(Math.atan2(enemy.y - me.y, enemy.x - me.x) - me.angle)) <= ab.sweepRad * 0.35)
        : beamHitsCircle(me.x, me.y, me.angle, ab.range, enemy.x, enemy.y, enemy.r * 0.92);
      if (hitOk && checkPathClear(me.x, me.y, enemy.x, enemy.y, view.body, view.wells, view.rocks, ab.pierces, 2)) {
        return false;
      }
    }
    return true;
  }

  if (ab.type === 'projectile' && ab.isHoldCharge && me.charged !== null) {
    const maxT = raw.holdCharge.maxTime || 1.5;
    const drain = raw.holdCharge.drainPerSecond || 0;
    const lead = fireLeads[slot];
    const aligned = lead && lead.clear && Math.abs(wrapAngle(lead.noseAngle - me.angle)) < 0.09;
    const fullEnough = me.charged >= maxT * 0.82 || (me.charged >= maxT * 0.35 && enemy && enemy.crew <= ab.damage * 1.6);
    const lowE = drain > 0 && me.energy < drain * dt * 2.5;
    if ((aligned && fullEnough) || lowE || me.charged >= maxT) return false;
    return true;
  }

  const cloakBonus = me.cloak > 0 && (
    (myProf.pri.type === 'cloak' && myProf.pri.raw.firstShotMultiplier > 1) ||
    (myProf.sec.type === 'cloak' && myProf.sec.raw.firstShotMultiplier > 1)
  );
  // Don't break a firstShotMultiplier cloak with a low-percentage long-range shot while cloak has time left!
  const holdCloakAmbush = cloakBonus && me.cloak > 0.5 && enemy &&
    Math.hypot(enemy.x - me.x, enemy.y - me.y) > Math.max(myProf.idealDist * 1.25, 320);

  // --- Defensive / Utility Abilities ---

  if (ab.type === 'shield') {
    if (me.shield > 0 || me.invulnerable > 0 || !ready || me.energy < ab.cost) return false;
    if (danger.imminentFlareT < 0.34 || danger.imminentDroneT < 0.32 || danger.imminentRockT < 0.24) return true;
    if (danger.imminentHitT < 0.36 && (danger.imminentHitDmg >= 2 || survivalMode || me.crew <= 4 || (danger.imminentHitDmg >= 1 && me.energy >= ab.cost + myProf.pri.cost * 2))) {
      return true;
    }
    if (danger.enemyBeamThreat && enemy) {
      const enHasVolley = enemy.energy >= Math.max(danger.enemyBeamCost * 1.8, 6) || danger.enemyBeamDmg >= 3;
      const worthIt = me.energy >= ab.cost + myProf.pri.cost * 1.6 || danger.enemyBeamDmg >= 3 || me.crew <= myProf.cfg.crew * 0.42;
      if (enHasVolley && worthIt) return true;
    }
    return false;
  }

  if (ab.type === 'area') {
    if (!ready || me.energy < ab.cost) return false;
    const r = ab.range;
    if (raw.subvert && danger.areaSubvertVal >= 2.5) return true;
    if (raw.destroysEnergyProjectiles && (danger.areaEnergyDmg >= 2 || (danger.areaEnergyShots >= 1 && danger.imminentHitT < 0.4))) return true;
    if (raw.status && enemy && enemy.shield <= 0 && enemy.invulnerable <= 0 && Math.hypot(enemy.x - me.x, enemy.y - me.y) <= r * 0.95) return true;
    if (raw.throwsKnives && enemy && enemy.shield <= 0.1 && enemy.invulnerable <= 0.1) {
      let c = 0;
      const expR = (otherAb && otherAb.raw && otherAb.raw.radius) || null;
      if (view.shots) {
        for (let i = 0; i < view.shots.length; i++) {
          const s = view.shots[i];
          if (s.mine && (expR === null || Math.abs(s.r - expR) < 1.0)) c++;
        }
      }
      if (c >= 2 || (c >= 1 && enemy.crew <= 3)) return true;
    }
    if (raw.push > 0) {
      if (danger.imminentDroneT < 0.32 || danger.imminentRockT < 0.25) return true;
      if (enemy && view.body) {
        const dEn = Math.hypot(enemy.x - me.x, enemy.y - me.y);
        if (dEn < r * 0.85 && me.energy >= ab.cost + 8) {
          const ebDx = wrapDx(view.body.x - enemy.x), ebDy = wrapDy(view.body.y - enemy.y);
          const ebD = Math.hypot(ebDx, ebDy);
          const pushDot = ((enemy.x - me.x) * ebDx + (enemy.y - me.y) * ebDy) / Math.max(1, dEn * ebD);
          if (ebD < view.body.r + 185 && pushDot > 0.52) return true;
        }
      }
    }
    return false;
  }

  if (ab.type === 'blink') {
    if (!ready || me.energy < ab.cost || inSalvo) return false;
    const dist = ab.range;
    if (!isBlinkSafe(me, view, threats, dist)) return false;

    const lx = me.x + Math.cos(me.angle) * dist, ly = me.y + Math.sin(me.angle) * dist;
    if (raw.pathDamage > 0 && enemy && enemy.shield <= 0.05 && enemy.invulnerable <= 0.05) {
      if (segHitsCircle(me.x, me.y, lx, ly, enemy.x, enemy.y, enemy.r + me.r * 0.85)) return true;
    }

    if (danger.imminentFlareT < 0.28 || danger.imminentRockT < 0.22 ||
        (danger.imminentHitT < 0.3 && danger.imminentHitDmg >= 3) || (survivalMode && danger.imminentHitT < 0.35)) {
      return true;
    }

    if (danger.enemyBeamThreat && danger.enemyBeamDmg >= 3 && !primaryWanted &&
        me.invulnerable <= 0 && me.shield <= 0 && enemy) {
      const worthDef = (me.crew <= danger.enemyBeamDmg * 2) ||
                       (me.energy >= ab.cost + myProf.pri.cost && !me.ready.primary) ||
                       (me.crew < enemy.crew && me.energy >= ab.cost + 4);
      if (worthDef) {
        const newDist = Math.hypot(lx - enemy.x, ly - enemy.y);
        const newEnErr = Math.abs(wrapAngle(Math.atan2(ly - enemy.y, lx - enemy.x) - enemy.angle));
        if (newDist > danger.enemyBeamRange + 25 || newEnErr > 1.15) return true;
      }
    }

    if (enemy && raw.pathDamage <= 0 && myProf.mainWeapon.range > 0) {
      const d = Math.hypot(enemy.x - me.x, enemy.y - me.y);
      const newDist = Math.hypot(enemy.x - lx, enemy.y - ly);
      const err = Math.abs(wrapAngle(Math.atan2(enemy.y - me.y, enemy.x - me.x) - me.angle));
      if (d > myProf.mainWeapon.range * 1.04 && err < 0.28 &&
          newDist >= 70 && newDist <= myProf.mainWeapon.range * 0.9 &&
          me.energy >= ab.cost + myProf.mainWeapon.cost) {
        return true;
      }
    }
    return false;
  }

  if (ab.type === 'teleport') {
    if (!ready || inSalvo) return false;
    if (raw.wayBack > 0 && (view.time - lastWayBackTime) < raw.wayBack - 0.3) {
      if (danger.imminentHitDmg >= 3 || danger.imminentFlareT < 0.7 || (enemy && Math.hypot(enemy.x - me.x, enemy.y - me.y) < 160 && me.energy < 4)) {
        lastWayBackTime = -999; return true;
      }
    }
    if (me.energy < ab.cost) return false;
    if (raw.destination === 'behindEnemy') {
      if (enemy && me.energy >= ab.cost + myProf.mainWeapon.cost &&
          (Math.hypot(enemy.x - me.x, enemy.y - me.y) > myProf.mainWeapon.range * 1.15 || danger.imminentHitDmg >= 3)) {
        lastWayBackTime = view.time + (raw.spoolTime || 0.5); return true;
      }
    } else if ((danger.imminentHitDmg >= 3 && danger.imminentHitT < 0.8) ||
               danger.imminentFlareT < (raw.spoolTime || 0.5) + 0.35 || danger.imminentBodyT < 0.85) {
      lastWayBackTime = view.time + (raw.spoolTime || 0.5); return true;
    }
    return false;
  }

  if (ab.type === 'rewind') {
    if (!ready || me.energy < ab.cost || history.length < 5) return false;
    const tGoal = view.time - (raw.seconds || 3);
    let past = history[0];
    for (let i = history.length - 1; i >= 0; i--) {
      if (history[i].time <= tGoal) { past = history[i]; break; }
    }
    if (view.body && Math.hypot(wrapDx(past.x - view.body.x), wrapDy(past.y - view.body.y)) < view.body.r + me.r + 45) return false;
    if (checkFlareStatus(past.x, past.y, view.body, view.hazards, 0)) return false;
    if (view.rocks) {
      for (let i = 0; i < view.rocks.length; i++) {
        if (Math.hypot(wrapDx(past.x - view.rocks[i].x), wrapDy(past.y - view.rocks[i].y)) < view.rocks[i].r + me.r + 14) return false;
      }
    }
    if ((danger.imminentHitT < 0.32 && danger.imminentHitDmg >= 2) || danger.imminentFlareT < 0.32 || danger.imminentRockT < 0.24 || danger.imminentBodyT < 0.55) {
      return true;
    }
    return false;
  }

  if (ab.type === 'cloak') {
    if (me.cloak > 0 || !ready || me.energy < ab.cost || inSalvo) return false;
    return !!(
      (raw.beamsPass && danger.enemyBeamThreat) ||
      danger.imminentHitDmg >= 2 ||
      (enemy && raw.firstShotMultiplier > 1 && Math.hypot(enemy.x - me.x, enemy.y - me.y) > myProf.mainWeapon.range * 1.05 && me.energy >= ab.cost + myProf.mainWeapon.cost)
    );
  }

  if (ab.type === 'buff') {
    if (me.buff > 0 || !ready || me.energy < ab.cost) return false;
    if (raw.ramDamage > 0 && enemy && enemy.shield <= 0.2 && enemy.invulnerable <= 0.2) {
      const d = Math.hypot(enemy.x - me.x, enemy.y - me.y);
      if (d < 420 && Math.abs(wrapAngle(Math.atan2(enemy.y - me.y, enemy.x - me.x) - me.angle)) < 0.55) return true;
    }
    if (raw.evadeChance > 0 && (danger.imminentHitT < 0.48 || danger.enemyBeamThreat)) return true;
    if (raw.damageMultiplier > 1 && enemy && Math.hypot(enemy.x - me.x, enemy.y - me.y) < myProf.mainWeapon.range * 1.05 && me.energy >= ab.cost + myProf.mainWeapon.cost) return true;
    if (raw.zeroVelocity && (danger.imminentBodyT < 0.85 || danger.imminentRockT < 0.32)) return true;
    if (raw.ignoreGravity && view.body && Math.hypot(wrapDx(me.x - view.body.x), wrapDy(me.y - view.body.y)) < view.body.r * 3.5) return true;
    if (raw.thrustMultiplier > 1 || raw.maxSpeedMultiplier > 1) {
      if (danger.imminentFlareT < 1.1 || danger.imminentBodyT < 1.0) return true;
      if (danger.imminentHitT < 0.38 && danger.imminentHitDmg >= 2) return true;
      if (enemy && Math.hypot(enemy.x - me.x, enemy.y - me.y) > myProf.mainWeapon.range * 1.65 && me.energy >= ab.cost + 4.5) return true;
    }
    return false;
  }

  if (ab.type === 'summon') {
    if (!ready) return false;
    let myDrones = 0, myLimpetsOnEn = 0;
    if (view.drones) {
      for (let i = 0; i < view.drones.length; i++) {
        const d = view.drones[i];
        if (d.mine) { myDrones++; if (d.type === 'limpet' && d.on === 'enemy') myLimpetsOnEn++; }
      }
    }
    const maxA = raw.maxActive !== undefined ? raw.maxActive : 4;
    if (raw.drone === 'limpet' && raw.limpet && raw.limpet.most > 0 && myLimpetsOnEn >= raw.limpet.most) return false;

    if (raw.drone === 'decoy') {
      if (me.energy < ab.cost || (maxA > 0 && myDrones >= maxA)) return false;
      return !!(danger.pdTarget || danger.imminentHitDmg >= 2 || danger.imminentDroneT < 1.4);
    }
    if (raw.recall && maxA > 0 && myDrones >= maxA) {
      if (wasHeld[slot]) return false;
      const wantRecall = !!(danger.pdTarget && danger.pdScore > 30);
      if (wantRecall !== recallActive) { recallActive = wantRecall; return true; }
      return false;
    }
    if ((maxA > 0 && myDrones >= maxA) || me.energy < ab.cost) return false;
    if (raw.crewFromShip && me.crew <= (raw.droneCrew || 2) + 3) return false;
    if (enemy || myProf.hasCloak) {
      if (myDrones >= 1 && ab.cost >= myProf.energyMax * 0.45 && me.energy < ab.cost + myProf.pri.cost * 0.85) return false;
      if (enemy && enemy.crew <= myProf.pri.damage && slot !== 'primary' && me.energy < ab.cost + myProf.pri.cost) return false;
      return true;
    }
    return false;
  }

  if (ab.type === 'maneuver') {
    if (!ready || me.energy < ab.cost) return false;
    const rotRad = (raw.rotate !== undefined ? raw.rotate : 180) * DEG;
    if (enemy && Math.abs(rotRad) > 0.6) {
      const angToEn = Math.atan2(enemy.y - me.y, enemy.x - me.x);
      if (Math.abs(wrapAngle(angToEn - me.angle)) > 1.7 &&
          Math.abs(wrapAngle(angToEn - (me.angle + rotRad))) < 0.7 &&
          me.energy >= ab.cost + myProf.mainWeapon.cost) return true;
    }
    if ((raw.velocity === 'reverse' || raw.velocity === 'stop') &&
        (danger.imminentBodyT < 0.85 || danger.imminentRockT < 0.3 || danger.imminentFlareT < 0.7)) return true;
    if (raw.tear && (danger.imminentHitT < 0.55 || danger.imminentDroneT < 0.8)) return true;
    return false;
  }

  if (ab.type === 'transform') {
    if (!ready || me.energy < ab.cost || wasHeld[slot] || (view.time - lastTransformTime) < 1.2) return false;
    const dmgMul = raw.damageMultiplier || 1, spdMul = raw.maxSpeedMultiplier || 1, lifeMul = raw.lifetimeMultiplier || 1;
    const hasSide = !!raw.sideShield;
    let wantMode = 0;
    if (enemy) {
      const d = Math.hypot(enemy.x - me.x, enemy.y - me.y);
      const baseRange = myProf.mainWeapon.range || 350;
      if ((dmgMul > 1.05 || lifeMul > 1.1 || hasSide) && (d <= baseRange * Math.max(1, lifeMul) * 1.08 || danger.imminentHitT < 0.7)) wantMode = 1;
      else if (spdMul < 0.9 && d > baseRange * 1.25) wantMode = 0;
      else if (dmgMul >= 1 && spdMul >= 1) wantMode = 1;
    } else wantMode = spdMul > 1 ? 1 : 0;
    if (me.mode !== wantMode) { lastTransformTime = view.time; return true; }
    return false;
  }

  if (ab.type === 'improbability') {
    if (!ready || me.energy < ab.cost) return false;
    const w = ab.improbWeights || {};
    if ((w.swap > 0.15 || w.jump > 0.15) && (danger.imminentBodyT < 0.65 || danger.imminentFlareT < 0.35)) return true;
    if (w.petunias > 0.15 && (danger.totalEnemyShots >= 4 || danger.imminentHitDmg >= 3)) return true;
    if (w.tea > 0.25 && me.energy < ab.cost + 4 && me.energy < myProf.energyMax * 0.55) return true;
    if (me.energy >= myProf.energyMax * 0.88 && enemy) return true;
    return false;
  }

  // --- Offensive Weapons ---

  if (ab.type === 'channel') {
    if (slot === 'secondary' && primaryWanted && otherAb.type === 'channel') return false;
    const killing = enemy && enemy.crew <= 1.2 && enemy.shield <= 0.05 && enemy.invulnerable <= 0.05;
    const netDrain = Math.max(0.25, (ab.drain - myProf.energyRegen) * dt);
    const minKeep = netDrain * 1.3;
    const lowCut = me.channelling ? minKeep : (minKeep + 0.9);
    if (!killing && me.energy < lowCut) return false;
    if (me.energy < 0.25) return false;

    if (raw.damagePerSecond > 0) {
      if (holdCloakAmbush) return false;
      const arcHalf = Math.max(0.06, ab.trackRad * 0.5);
      if (enemy && enemy.shield <= 0.05 && enemy.invulnerable <= 0.05) {
        const dx = enemy.x - me.x, dy = enemy.y - me.y, d = Math.hypot(dx, dy);
        if (d <= ab.range + enemy.r - 3) {
          const err = Math.abs(wrapAngle(Math.atan2(dy, dx) - me.angle));
          if (err <= arcHalf + Math.atan2(enemy.r * 0.9, Math.max(20, d)) &&
              checkPathClear(me.x, me.y, enemy.x, enemy.y, view.body, view.wells, view.rocks, false, 2)) {
            return true;
          }
        }
      }
      if (danger.pdTarget && danger.pdTarget.kind === 'drone') {
        const dr = danger.pdTarget;
        if (Math.hypot(dr.x - me.x, dr.y - me.y) <= ab.range + dr.r &&
            Math.abs(wrapAngle(Math.atan2(dr.y - me.y, dr.x - me.x) - me.angle)) <= arcHalf + 0.08 &&
            checkPathClear(me.x, me.y, dr.x, dr.y, view.body, view.wells, view.rocks, false, 2)) {
          return true;
        }
      }
      return false;
    }

    if (raw.pullForce > 0 || raw.drag > 0) {
      return !!(enemy && Math.hypot(enemy.x - me.x, enemy.y - me.y) <= ab.range && me.energy > myProf.mainWeapon.cost + 4);
    }
    if (raw.trail && enemy) {
      const dx = enemy.x - me.x, dy = enemy.y - me.y, d = Math.hypot(dx, dy);
      const behind = -(Math.cos(me.angle) * dx + Math.sin(me.angle) * dy) / Math.max(1, d);
      return d < 360 && behind > 0.15 && me.energy > 5;
    }
    return false;
  }

  if (ab.type === 'beam') {
    if (!ready || me.energy < ab.cost) return false;
    if (ab.isFiresOnRelease) {
      const cTime = raw.chargeTime || 0.5;
      return !!(enemy && Math.hypot(enemy.x - me.x, enemy.y - me.y) <= ab.range * 1.35 &&
                me.energy + myProf.energyRegen * cTime >= ab.cost * 1.05);
    }
    const killing = enemy && ab.damage >= enemy.crew && enemy.shield <= 0.05 && enemy.invulnerable <= 0.05;
    if (raw.scalesWithEnergy && !killing && me.energy < myProf.energyMax * 0.65) return false;

    if (ab.isAutoAim) {
      if (raw.everyShot && danger.pdTarget && Math.hypot(danger.pdTarget.x - me.x, danger.pdTarget.y - me.y) <= ab.range) return true;
      if (enemy && !holdCloakAmbush && enemy.shield <= 0.05 && enemy.invulnerable <= 0.05 && Math.hypot(enemy.x - me.x, enemy.y - me.y) <= ab.range + enemy.r) return true;
      return false;
    }

    const cTime = raw.chargeTime || 0;
    if (enemy && !holdCloakAmbush && enemy.shield <= cTime + 0.05 && enemy.invulnerable <= cTime + 0.06) {
      const leadT = cTime + simStep;
      const ex = enemy.x + enemy.vx * leadT, ey = enemy.y + enemy.vy * leadT;
      const mx = me.x + me.vx * cTime, my = me.y + me.vy * cTime;
      const d = Math.hypot(ex - mx, ey - my);
      if (d <= ab.range + enemy.r - 3 && checkPathClear(mx, my, ex, ey, view.body, view.wells, view.rocks, ab.pierces, 2)) {
        if (ab.sweepRad > 0) {
          const sMid = (raw.sweepTime || 0.5) * 0.35;
          const dMid = Math.hypot((enemy.x + enemy.vx * sMid) - (me.x + me.vx * sMid),
                                  (enemy.y + enemy.vy * sMid) - (me.y + me.vy * sMid));
          if (dMid <= ab.range + enemy.r - 6) {
            const err = Math.abs(wrapAngle(Math.atan2(ey - my, ex - mx) - me.angle));
            const tol = ab.sweepRad * (cloakBonus ? 0.25 : 0.36) + cTime * me.turnRate * 0.5;
            if (err <= tol) return true;
          }
        } else if (cTime > 0.05) {
          if (Math.abs(wrapAngle(Math.atan2(ey - my, ex - mx) - me.angle)) <= me.turnRate * cTime * 0.65 + 0.06) return true;
        } else {
          const hitR = enemy.r * (cloakBonus ? 0.72 : 0.94);
          if (beamHitsCircle(me.x, me.y, me.angle, ab.range, ex, ey, hitR)) return true;
        }
      }
    }

    if (danger.pdTarget && me.energy >= ab.cost + 4) {
      const pt = danger.pdTarget;
      if (beamHitsCircle(me.x, me.y, me.angle, ab.range, pt.x, pt.y, pt.r + 3)) return true;
    }
    return false;
  }

  if (ab.type === 'projectile') {
    if (!ready || me.energy < ab.cost) return false;
    if (raw.maxActive > 0 && view.shots) {
      let c = 0;
      const expR = raw.radius || 3;
      const bothProj = otherAb && otherAb.type === 'projectile';
      for (let i = 0; i < view.shots.length; i++) {
        const s = view.shots[i];
        if (s.mine && (!bothProj || Math.abs(s.r - expR) < 0.9)) c++;
      }
      if (c >= raw.maxActive) return false;
    }
    if (ab.isSpawnAtEnemy) {
      if (enemy && !holdCloakAmbush && enemy.shield <= 0.1 && enemy.invulnerable <= 0.1 && Math.hypot(enemy.x - me.x, enemy.y - me.y) <= ab.range) return true;
      if (raw.flakAtHome && !wasHeld[slot] &&
          (danger.imminentHitT < 0.35 || (danger.pdTarget && Math.hypot(danger.pdTarget.x - me.x, danger.pdTarget.y - me.y) <= raw.flakAtHome + me.r))) {
        return true;
      }
      return false;
    }
    if (ab.isOrbit) return me.energy >= ab.cost + 3;
    if (ab.isMine) return !!(enemy && Math.hypot(enemy.x - me.x, enemy.y - me.y) < 420 && me.energy >= ab.cost + 4);
    if (ab.isHoldCharge) return !!(enemy && Math.hypot(enemy.x - me.x, enemy.y - me.y) <= ab.range * 1.15 && me.energy >= ab.cost + 3);

    // Point-defense shot!
    if (fireLeads.pdSlot === slot && fireLeads.pdLead && !ab.isHoming) {
      const pdl = fireLeads.pdLead;
      if (pdl.clear) {
        const pt = danger.pdTarget;
        const dPt = Math.hypot(pt.x - me.x, pt.y - me.y);
        const pdTol = ab.isBurstOnRelease
          ? clamp(Math.atan2(pt.r + 22, Math.max(25, dPt)), 0.05, 0.15)
          : clamp(Math.atan2(pt.r + (raw.radius || 3) + 0.8, Math.max(25, dPt)), 0.028, 0.13);
        if (Math.abs(wrapAngle(pdl.noseAngle - me.angle)) <= pdTol) {
          if (ab.isBurstOnRelease) { burstState[slot] = 'launching'; burstWaitTicks[slot] = 0; }
          return true;
        }
      }
    }

    if (ab.isTether && raw.tether && raw.tether.crushEnergy > 0 && me.energy < myProf.energyMax * 0.45 && view.rocks) {
      const tRange = ab.range * 0.85;
      for (let i = 0; i < view.rocks.length; i++) {
        const rk = view.rocks[i];
        const d = Math.hypot(rk.x - me.x, rk.y - me.y);
        if (d < tRange && Math.abs(wrapAngle(Math.atan2(rk.y - me.y, rk.x - me.x) - me.angle)) < 0.12) return true;
      }
    }

    const lead = fireLeads[slot];
    if (!lead || !enemy || holdCloakAmbush) return false;
    if (!ab.isHoming && Math.max(enemy.shield, enemy.invulnerable) > lead.t + 0.06) return false;
    if (raw.explode && raw.explode.hurtsOwner && Math.hypot(enemy.x - me.x, enemy.y - me.y) < (raw.explode.radius || 60) + me.r + 20) return false;
    if (!lead.clear && !ab.isHoming) return false;

    if (ab.isHoming && slot === 'secondary' && ab.cost >= 6 && myProf.pri.isDirectWeapon) {
      const dEn = Math.hypot(enemy.x - me.x, enemy.y - me.y);
      if (dEn > ab.range * 0.9 || !lead.clear) return false;
      if (enemy.crew <= myProf.pri.damage * 2 && me.energy < myProf.energyMax * 0.92) return false;
      // Keep primary energy ready for blasters & torpedo point-defense!
      if (danger.pdTarget && danger.pdScore > 30 && me.energy < ab.cost + myProf.pri.cost * 4) return false;
      if (me.energy < ab.cost + myProf.pri.cost * 3 && dEn < 480) return false;
    }

    if (!ab.isAutoAim) {
      const err = Math.abs(wrapAngle(lead.noseAngle - me.angle));
      const d = Math.hypot(enemy.x - me.x, enemy.y - me.y);
      let tol = Math.atan2(enemy.r * 0.92 + (raw.radius || 3) + ab.blastRadius * 0.25, Math.max(25, d));
      if (ab.isHoming) tol = Math.max(tol, 0.55);
      else if (ab.isBurstOnRelease) tol = clamp(tol * 1.1, 0.055, 0.22);
      else tol = clamp(tol, 0.04, 0.18);
      if (cloakBonus) tol *= 0.6;
      if (err > tol) return false;
    }

    if (ab.isBurstOnRelease) { burstState[slot] = 'launching'; burstWaitTicks[slot] = 0; }
    if (raw.salvo && raw.salvo.count > 1) salvoEndTime = view.time + raw.salvo.count * (raw.salvo.interval || 0.1);
    return true;
  }

  return false;
}

// --- Entry Points ---

function start(match) {
  M = match;
  W = match.arena.width; H = match.arena.height;
  halfW = W * 0.5; halfH = H * 0.5;
  simStep = match.step;
  dt = match.step * match.stepsPerDecision;
  soft2 = match.gravitySoftening * match.gravitySoftening;
  absMaxSpeed = match.absoluteMaxSpeed || 900;
  slingshot = match.slingshot || null;

  myProf = analyzeShip(match.ship);
  enProf = analyzeShip(match.enemyShip);

  tick = 0; history = [];
  lastEnemy = null; lastEnemyTime = -999;
  enAccelX = 0; enAccelY = 0;
  prevMeAngle = 0;
  seenMyShotIds = new Set();
  wasHeld = { primary: false, secondary: false };
  burstState = { primary: 'idle', secondary: 'idle' };
  burstShotId = { primary: null, secondary: null };
  burstWaitTicks = { primary: 0, secondary: 0 };
  muzzleIdx = { primary: 0, secondary: 0 };
  salvoEndTime = 0;
  orbitDir = 1; lastOrbitSwitch = 0;
  lastTransformTime = -10; recallActive = false; lastWayBackTime = -999;
  logCount = 0;
}

function think(view) {
  try {
    tick++;
    const me = view.me, enemy = view.enemy, body = view.body;
    if (!me || me.shutdown > 0) {
      wasHeld.primary = false; wasHeld.secondary = false;
      return {};
    }

    history.push({ time: view.time, x: me.x, y: me.y, vx: me.vx, vy: me.vy, angle: me.angle });
    if (history.length > 100) history.shift();

    if (enemy) {
      if (lastEnemy && (view.time - lastEnemyTime) < 0.25) {
        const gEn = calcGravity(enemy.x, enemy.y, enemy.vx, enemy.vy, body, view.wells, true);
        const ax = (enemy.vx - lastEnemy.vx) / dt - gEn.ax;
        const ay = (enemy.vy - lastEnemy.vy) / dt - gEn.ay;
        const aMag = Math.hypot(ax, ay);
        const maxA = (enemy.thrust || 300) * 1.6;
        const sc = aMag > maxA ? maxA / aMag : 1;
        enAccelX = enAccelX * 0.55 + ax * sc * 0.45;
        enAccelY = enAccelY * 0.55 + ay * sc * 0.45;
      } else { enAccelX = 0; enAccelY = 0; }
      lastEnemy = { x: enemy.x, y: enemy.y, vx: enemy.vx, vy: enemy.vy, crew: enemy.crew, r: enemy.r };
      lastEnemyTime = view.time;
    }

    const survivalMode = (enemy === null && !enProf.hasCloak);
    const myShotsById = updateShotTracking(me, view);
    const threats = prefilterThreats(me, view);
    const danger = assessImmediateDanger(me, enemy, view, threats);

    const meNext = predictBodyState(me, dt, body, view.wells, true);
    const enNext = enemy ? predictBodyState(enemy, dt, body, view.wells, true) : null;

    const modeMultLife = (me.mode === 1 && myProf.sec.type === 'transform' && myProf.sec.raw.lifetimeMultiplier)
      ? myProf.sec.raw.lifetimeMultiplier :
      (me.mode === 1 && myProf.pri.type === 'transform' && myProf.pri.raw.lifetimeMultiplier)
      ? myProf.pri.raw.lifetimeMultiplier : 1;

    const fireLeads = { primary: null, secondary: null, pdSlot: null, pdLead: null };
    const steerLeads = { primary: null, secondary: null, pdLead: null };

    if (enemy) {
      for (const slot of ['primary', 'secondary']) {
        const ab = slot === 'primary' ? myProf.pri : myProf.sec;
        if (ab.type === 'projectile' && !ab.isSpawnAtEnemy && !ab.isOrbit && !ab.isMine) {
          const fl = solveProjectileLead(me, enemy, ab, view, modeMultLife, slot, true);
          if (fl) { fl.noseAngle = bestNoseForSides(me.angle, fl.angle, ab.sides).noseAngle; fireLeads[slot] = fl; }
          const sl = solveProjectileLead(meNext, enNext, ab, view, modeMultLife, slot, true);
          if (sl) { sl.noseAngle = bestNoseForSides(me.angle, sl.angle, ab.sides).noseAngle; steerLeads[slot] = sl; }
        } else if (ab.type === 'beam' || (ab.type === 'channel' && ab.raw && ab.raw.damagePerSecond > 0)) {
          const leadT = (ab.raw && ab.raw.chargeTime ? ab.raw.chargeTime : 0);
          const fx = enemy.x + enemy.vx * leadT, fy = enemy.y + enemy.vy * leadT;
          const fAng = Math.atan2(fy - me.y, fx - me.x);
          const blocker = findPathBlocker(me.x, me.y, fx, fy, body, view.wells, view.rocks, ab.pierces, 2);
          fireLeads[slot] = { angle: fAng, noseAngle: fAng, t: leadT, clear: blocker === null, blocker, dist: Math.hypot(fx - me.x, fy - me.y) };

          const sx = enNext.x + enNext.vx * leadT, sy = enNext.y + enNext.vy * leadT;
          const sAng = Math.atan2(sy - meNext.y, sx - meNext.x);
          steerLeads[slot] = { angle: sAng, noseAngle: sAng, t: leadT, clear: blocker === null, blocker, dist: Math.hypot(sx - meNext.x, sy - meNext.y) };
        } else if (ab.type === 'blink' && ab.raw && ab.raw.pathDamage > 0) {
          const fAng = Math.atan2(enemy.y - me.y, enemy.x - me.x);
          const sAng = Math.atan2(enNext.y - meNext.y, enNext.x - meNext.x);
          fireLeads[slot] = { angle: fAng, noseAngle: fAng, t: 0.04, clear: true };
          steerLeads[slot] = { angle: sAng, noseAngle: sAng, t: 0.04, clear: true };
        }
      }
    }

    // Point-defense lead (shootable missiles & high-value drones)
    let activePdShotId = null;
    if (danger.pdTarget && danger.pdScore > 22) {
      const pt = danger.pdTarget;
      const canUseForPd = (ab) => {
        if (!ab.isDirectWeapon || ab.isHoming) return false;
        if (!ab.isBurstOnRelease && ab.cost <= 5) return true;
        if (pt.kind === 'drone' && pt.highVal && ab.cost <= 8 && Math.hypot(pt.x - me.x, pt.y - me.y) < 390) return true;
        return false;
      };
      const pdSlot = canUseForPd(myProf.pri) ? 'primary' : (canUseForPd(myProf.sec) ? 'secondary' : null);
      if (pdSlot) {
        const ab = pdSlot === 'primary' ? myProf.pri : myProf.sec;
        const ptNext = { x: pt.x + pt.vx * dt, y: pt.y + pt.vy * dt, vx: pt.vx, vy: pt.vy, r: pt.r, obj: pt.obj };
        if (ab.type === 'projectile') {
          const fl = solveProjectileLead(me, pt, ab, view, modeMultLife, pdSlot, false);
          if (fl && fl.clear) {
            fl.noseAngle = bestNoseForSides(me.angle, fl.angle, ab.sides).noseAngle;
            fireLeads.pdSlot = pdSlot; fireLeads.pdLead = fl;
            const sl = solveProjectileLead(meNext, ptNext, ab, view, modeMultLife, pdSlot, false);
            steerLeads.pdLead = sl ? { noseAngle: bestNoseForSides(me.angle, sl.angle, ab.sides).noseAngle, clear: sl.clear } : fl;
            if (pt.kind === 'shot' && me.energy >= ab.cost) activePdShotId = pt.obj.id;
          }
        } else if (ab.type === 'beam' || ab.type === 'channel') {
          if (Math.hypot(pt.x - me.x, pt.y - me.y) <= ab.range + pt.r &&
              checkPathClear(me.x, me.y, pt.x, pt.y, body, view.wells, view.rocks, ab.pierces, 2)) {
            fireLeads.pdSlot = pdSlot;
            fireLeads.pdLead = { noseAngle: Math.atan2(pt.y - me.y, pt.x - me.x), clear: true };
            steerLeads.pdLead = { noseAngle: Math.atan2(ptNext.y - meNext.y, ptNext.x - meNext.x), clear: true };
            if (pt.kind === 'shot' && me.energy >= ab.cost) activePdShotId = pt.obj.id;
          }
        }
      }
    }

    // --- Decide Abilities ---
    const priUse = decideAbility('primary', myProf.pri, myProf.sec, me, enemy, view, threats, danger, myShotsById, fireLeads, false, survivalMode);
    const secUse = decideAbility('secondary', myProf.sec, myProf.pri, me, enemy, view, threats, danger, myShotsById, fireLeads, priUse, survivalMode);

    if (priUse && myProf.pri.muzzles && myProf.pri.altMuzzles && me.ready.primary && me.energy >= myProf.pri.cost) {
      muzzleIdx.primary = (muzzleIdx.primary + 1) % myProf.pri.muzzles.length;
    }
    if (secUse && myProf.sec.muzzles && myProf.sec.altMuzzles && me.ready.secondary && me.energy >= myProf.sec.cost) {
      muzzleIdx.secondary = (muzzleIdx.secondary + 1) % myProf.sec.muzzles.length;
    }

    // --- Combat Aim Angle & Priority ---
    let combatAimAngle = null;
    let aimUrgent = false;
    let losBlocker = null;

    if (me.charging !== null || me.charged !== null) {
      const sl = steerLeads.primary || steerLeads.secondary;
      if (sl) { combatAimAngle = sl.noseAngle; aimUrgent = true; }
    }

    if (combatAimAngle === null && steerLeads.pdLead && danger.pdScore > 28 &&
        (danger.pdFatal || !enemy || enemy.crew > myProf.mainWeapon.damage * 1.5)) {
      combatAimAngle = steerLeads.pdLead.noseAngle;
      aimUrgent = true;
    }

    const isRamming = me.buff > 0 && ((myProf.pri.type === 'buff' && myProf.pri.raw.ramDamage > 0) ||
                                      (myProf.sec.type === 'buff' && myProf.sec.raw.ramDamage > 0));

    if (combatAimAngle === null && enemy) {
      const mwSlot = myProf.mainWeapon.slot;
      const otSlot = mwSlot === 'primary' ? 'secondary' : 'primary';
      const mwAb = myProf.mainWeapon;
      const otAb = otSlot === 'primary' ? myProf.pri : myProf.sec;
      const mwLead = steerLeads[mwSlot] || fireLeads[mwSlot];
      const otLead = steerLeads[otSlot] || fireLeads[otSlot];
      const dEn = Math.hypot(enemy.x - me.x, enemy.y - me.y);

      if (mwLead && !mwLead.clear && mwLead.blocker) losBlocker = mwLead.blocker;

      if (isRamming) {
        const ramT = clamp(dEn / Math.max(150, me.maxSpeed), 0.05, 1.2);
        combatAimAngle = Math.atan2((enemy.y + enemy.vy * ramT) - me.y, (enemy.x + enemy.vx * ramT) - me.x);
        aimUrgent = true;
      } else {
        let effRange = mwAb.range;
        if (mwAb.type === 'projectile' && mwAb.lifetime > 0 && !mwAb.isHoming) {
          const ux = (enemy.x - me.x) / Math.max(1, dEn), uy = (enemy.y - me.y) / Math.max(1, dEn);
          const closing = ((me.vx - enemy.vx) * ux + (me.vy - enemy.vy) * uy) * mwAb.inheritFrac;
          effRange = Math.max(100, (mwAb.speed + closing) * mwAb.lifetime * modeMultLife);
        }
        const enProt = Math.max(enemy.shield, enemy.invulnerable) > (mwLead ? (mwLead.t || 0) + 0.35 : 0.35);
        const hasE = (mwAb.type === 'channel') ? (me.energy >= 0.4) : (me.energy >= mwAb.cost * 0.55);

        if (mwLead && mwLead.clear && dEn <= effRange * 1.18 && !enProt && hasE) {
          combatAimAngle = mwLead.noseAngle; aimUrgent = true;
        } else if (otLead && otLead.clear && otAb.isDirectWeapon && me.energy >= otAb.cost && !enProt) {
          combatAimAngle = otLead.noseAngle; aimUrgent = true;
        } else if (dEn <= effRange * 1.38 && !enProt && hasE && mwLead && mwLead.clear) {
          combatAimAngle = mwLead.noseAngle;
          aimUrgent = Math.abs(wrapAngle(combatAimAngle - me.angle)) > 0.35;
        } else {
          combatAimAngle = Math.atan2(enNext.y - meNext.y, enNext.x - meNext.x);
        }
      }
    }

    // --- Desired Velocity Vector ---
    let desiredVx = 0, desiredVy = 0;
    const cruiseSpd = me.maxSpeed * 0.9;

    let targetPu = null;
    if (view.powerUps && view.powerUps.length > 0) {
      let bestP = 0;
      for (let i = 0; i < view.powerUps.length; i++) {
        const pu = view.powerUps[i];
        if (pu.arriving > 2.2 || pu.left < 1.2) continue;
        const d = Math.hypot(pu.x - me.x, pu.y - me.y);
        if (d < 560) {
          if (body && Math.hypot(wrapDx(pu.x - body.x), wrapDy(pu.y - body.y)) < body.r + 75) continue;
          const sc = (580 - d) / (1 + pu.arriving);
          if (sc > bestP) { bestP = sc; targetPu = pu; }
        }
      }
    }

    if (targetPu && (!enemy || Math.hypot(enemy.x - me.x, enemy.y - me.y) > 280 || me.crew < myProf.cfg.crew * 0.55)) {
      const ang = Math.atan2(targetPu.y - me.y, targetPu.x - me.x);
      desiredVx = Math.cos(ang) * me.maxSpeed;
      desiredVy = Math.sin(ang) * me.maxSpeed;
    } else if (enemy) {
      const dx = enemy.x - me.x, dy = enemy.y - me.y;
      const d = Math.max(1, Math.hypot(dx, dy));
      const ux = dx / d, uy = dy / d;

      const relCross = dx * (me.vy - enemy.vy) - dy * (me.vx - enemy.vx);
      if (view.time - lastOrbitSwitch > 2.2) {
        if (relCross > 12000) orbitDir = 1;
        else if (relCross < -12000) orbitDir = -1;
        if (danger.enemyBeamThreat && (tick % 13 === 0)) { orbitDir = -orbitDir; lastOrbitSwitch = view.time; }
      }

      let idealD = myProf.idealDist;
      if (isRamming) {
        idealD = 0;
      } else if (me.shield > 0.4 || me.invulnerable > 0.25) {
        idealD *= 0.74;
      } else if (enemy.shield > 0.45 || enemy.invulnerable > 0.4) {
        idealD = Math.max(idealD * 1.35, Math.min(enProf.enThreatRange + 75, 560));
      }

      const radialFactor = clamp((d - idealD) / 140, -1, 1);
      const tangBase = danger.enemyBeamThreat ? 0.92 : 0.68;
      const tangFactor = isRamming ? 0 : (tangBase * orbitDir * (1 - 0.35 * Math.abs(radialFactor)));

      let tx = ux * radialFactor - uy * tangFactor;
      let ty = uy * radialFactor + ux * tangFactor;

      if (losBlocker && losBlocker.kind === 'rock' && d < myProf.mainWeapon.range * 1.15) {
        const bdx = losBlocker.x - me.x, bdy = losBlocker.y - me.y;
        const side = (ux * bdy - uy * bdx) >= 0 ? -1 : 1;
        tx += (-uy * side) * 1.4;
        ty += (ux * side) * 1.4;
      }

      const tl = Math.hypot(tx, ty) || 1;
      desiredVx = (tx / tl) * cruiseSpd + enemy.vx * 0.28 + danger.dodgeVx;
      desiredVy = (ty / tl) * cruiseSpd + enemy.vy * 0.28 + danger.dodgeVy;

      const ds = Math.hypot(desiredVx, desiredVy);
      if (ds > me.maxSpeed) { desiredVx = (desiredVx / ds) * me.maxSpeed; desiredVy = (desiredVy / ds) * me.maxSpeed; }
    } else if (body) {
      const dx = wrapDx(me.x - body.x), dy = wrapDy(me.y - body.y);
      const d = Math.max(1, Math.hypot(dx, dy));
      const ux = dx / d, uy = dy / d;
      const safeOrbitD = Math.max(body.r * 5.0, 620);
      const radF = clamp((safeOrbitD - d) / 180, -0.4, 1.0);
      const tx = ux * radF - uy * 0.85, ty = uy * radF + ux * 0.85;
      const tl = Math.hypot(tx, ty) || 1;
      desiredVx = (tx / tl) * cruiseSpd * 0.75 + danger.dodgeVx;
      desiredVy = (ty / tl) * cruiseSpd * 0.75 + danger.dodgeVy;
    }

    if (view.drones && me.crew < myProf.cfg.crew) {
      for (let i = 0; i < view.drones.length; i++) {
        const dr = view.drones[i];
        if (dr.mine && dr.returning && Math.hypot(dr.x - me.x, dr.y - me.y) < 180) {
          desiredVx = desiredVx * 0.65 + (dr.x - me.x) * 1.2;
          desiredVy = desiredVy * 0.65 + (dr.y - me.y) * 1.2;
          break;
        }
      }
    }

    if (body) {
      const dx = wrapDx(me.x - body.x), dy = wrapDy(me.y - body.y);
      const d = Math.max(1, Math.hypot(dx, dy));
      const ux = dx / d, uy = dy / d;
      const inwardVel = -(me.vx * ux + me.vy * uy);
      const closeR = body.r * 2.3 + 75;
      const slingR = slingshot ? body.r * slingshot.radiusMultiplier * 0.72 : closeR;
      if (d < closeR || (d < slingR && inwardVel > 45)) {
        const refR = Math.max(closeR, slingR);
        const urg = clamp((refR - d) / Math.max(40, refR - body.r), 0, 1);
        const tangSign = (dx * me.vy - dy * me.vx) >= 0 ? 1 : -1;
        const push = urg * me.maxSpeed * 1.15;
        desiredVx += (ux * 0.65 - uy * tangSign * 0.75) * push;
        desiredVy += (uy * 0.65 + ux * tangSign * 0.75) * push;
      }
    }

    const flNow = checkFlareStatus(me.x, me.y, body, view.hazards, 0);
    if (flNow && me.shield <= flNow.tHit && me.invulnerable <= flNow.tHit) {
      const angFromBody = Math.atan2(wrapDy(me.y - body.y), wrapDx(me.x - body.x));
      let escAng;
      if (M.flares && flNow.d > M.flares.reach * 0.8) escAng = angFromBody;
      else {
        const side = wrapAngle(angFromBody - flNow.angle) >= 0 ? 1 : -1;
        escAng = flNow.angle + side * (PI * 0.5);
      }
      desiredVx = Math.cos(escAng) * me.maxSpeed * 1.15;
      desiredVy = Math.sin(escAng) * me.maxSpeed * 1.15;
      if (flNow.tHit < 1.65) aimUrgent = false;
    }

    // --- Choose Base Steering & Thrust ---
    const gNow = calcGravity(me.x, me.y, me.vx, me.vy, body, view.wells, true);
    const dvx = (desiredVx - me.vx) - gNow.ax * 0.3;
    const dvy = (desiredVy - me.vy) - gNow.ay * 0.3;
    const dvMag = Math.hypot(dvx, dvy);
    const moveAngle = Math.atan2(dvy, dvx);

    let chosenAngle = moveAngle;
    let chosenThrust = dvMag > 40 && Math.abs(wrapAngle(moveAngle - me.angle)) < 1.15;

    if (combatAimAngle !== null && aimUrgent && !survivalMode) {
      let aimBias = 0;
      if (myProf.mainWeapon.type === 'channel' && myProf.mainWeapon.trackRad > 0.15 && dvMag > 65) {
        aimBias = clamp(wrapAngle(moveAngle - combatAimAngle) * 0.38, -myProf.mainWeapon.trackRad * 0.26, myProf.mainWeapon.trackRad * 0.26);
      }
      chosenAngle = wrapAngle(combatAimAngle + aimBias);
      chosenThrust = isRamming ? (Math.abs(wrapAngle(chosenAngle - me.angle)) < 0.7) : ((Math.cos(me.angle) * dvx + Math.sin(me.angle) * dvy) > 35);
    } else if (combatAimAngle !== null && !survivalMode && dvMag < 115 && !(flNow && flNow.tHit < 1.65)) {
      chosenAngle = combatAimAngle;
      chosenThrust = (Math.cos(me.angle) * dvx + Math.sin(me.angle) * dvy) > 50;
    }

    // --- Forward Safety Rollout ---
    const horizon = clamp((me.maxSpeed / Math.max(60, me.thrust)) * 1.1, 1.3, 2.45);
    const steps = 12;
    const baseEval = evaluateManeuver(me, view, threats, chosenAngle, chosenThrust, horizon, steps, desiredVx, desiredVy, combatAimAngle, survivalMode, activePdShotId);

    if (baseEval.fatal || baseEval.hardDanger > 0 || (survivalMode && baseEval.softDanger > 400)) {
      let bestEval = baseEval, bestAng = chosenAngle, bestThr = chosenThrust;

      const cands = [{ a: chosenAngle, t: !chosenThrust }];
      if (combatAimAngle !== null && Math.abs(wrapAngle(combatAimAngle - chosenAngle)) > 0.1) {
        cands.push({ a: combatAimAngle, t: false }, { a: combatAimAngle, t: true });
      }
      if (body) {
        const away = Math.atan2(wrapDy(me.y - body.y), wrapDx(me.x - body.x));
        cands.push({ a: away, t: true }, { a: wrapAngle(away + 1.15), t: true }, { a: wrapAngle(away - 1.15), t: true });
      }
      if (me.vx * me.vx + me.vy * me.vy > 400) cands.push({ a: Math.atan2(-me.vy, -me.vx), t: true });
      for (let i = 0; i < 8; i++) {
        const a = wrapAngle(me.angle + i * (PI * 0.25));
        cands.push({ a, t: true });
        if (i % 2 === 0) cands.push({ a, t: false });
      }

      for (let i = 0; i < cands.length; i++) {
        const ev = evaluateManeuver(me, view, threats, cands[i].a, cands[i].t, horizon, steps, desiredVx, desiredVy, combatAimAngle, survivalMode, activePdShotId);
        if (ev.cost < bestEval.cost) { bestEval = ev; bestAng = cands[i].a; bestThr = cands[i].t; }
      }
      chosenAngle = bestAng; chosenThrust = bestThr;
    }

    prevMeAngle = me.angle;
    wasHeld.primary = !!priUse;
    wasHeld.secondary = !!secUse;

    let turn = wrapAngle(chosenAngle - me.angle);
    let thrust = !!chosenThrust;
    let primary = !!priUse;
    let secondary = !!secUse;

    if (me.inverted > 0 || me.scrambled > 0) turn = -turn;
    if (me.scrambled > 0) { const tmp = primary; primary = secondary; secondary = tmp; }

    return { turn, thrust, primary, secondary };
  } catch (err) {
    dlog('ERR t=' + (view ? view.time : -1) + ' ' + String(err));
    return {};
  }
}