// Star Melee pilot: close-in aggression with a lead-aiming nose,
// dodging of predicted hits, energy reserve for the secondary weapon,
// hazard avoidance, and an earlier, stronger escape from the central body.

let ship = {};
let slots = [{ type: '' }, { type: '' }];
let slotState = [
  { hold: false, ticks: 0, prev: false },
  { hold: false, ticks: 0, prev: false }
];
let mainW = -1;
let mainRange = 300;
let standoff = 150;
let flareCfg = null;
let jetsCfg = null;
let maxCrew = 10;
let maxEnergy = 10;
let notes = 0;
let errors = 0;

const WEAPONS = { projectile: true, beam: true, channel: true };
const TAPS = { blink: true, teleport: true, cloak: true, improbability: true, rewind: true };
const COSTS = {
  shield: 6, area: 8, buff: 5, blink: 6, teleport: 10, cloak: 6, summon: 10,
  improbability: 10, rewind: 10, tether: 4, maneuver: 2, transform: 4,
  projectile: 1, beam: 2, channel: 0
};

function dflt(v, d) { return (v === undefined || v === null) ? d : v; }
function wrap(a) { return Math.atan2(Math.sin(a), Math.cos(a)); }
function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
function costOf(ab) { return dflt(ab.energyCost, dflt(COSTS[ab.type], 2)); }

function note(s) {
  if (notes < 40 && typeof log === 'function') { notes++; log(s); }
}

function weaponRange(ab) {
  if (ab.type === 'projectile') {
    const sp = dflt(ab.speed, 500);
    const lt = dflt(ab.lifetime, 1);
    return lt > 0 ? Math.min(sp * lt, 900) : 900;
  }
  if (ab.type === 'beam') return dflt(ab.range, 250);
  if (ab.type === 'channel') return dflt(ab.range, 350);
  return 300;
}

function start(match) {
  try {
    const m = match || {};
    ship = m.ship || {};
    slots = [ship.primary || { type: '' }, ship.secondary || { type: '' }];
    maxCrew = dflt(ship.crewMax, dflt(ship.crew, 10));
    maxEnergy = dflt(ship.energy ? ship.energy.max : undefined, 10);
    flareCfg = m.flares || null;
    jetsCfg = m.jets || null;
    mainW = -1;
    if (WEAPONS[slots[0].type]) mainW = 0;
    else if (WEAPONS[slots[1].type]) mainW = 1;
    mainRange = 300;
    standoff = 150;
    if (mainW >= 0) {
      mainRange = weaponRange(slots[mainW]);
      standoff = clamp(mainRange * 0.45, 120, 350);
    }
    note('ship ' + ship.name + ' primary ' + slots[0].type + ' secondary ' + slots[1].type +
      ' mainWeapon ' + mainW + ' standoff ' + Math.round(standoff));
  } catch (e) {
    note('start error ' + e);
  }
}

// Time for a shot of speed S to meet a target at relative position d, relative velocity rv.
function leadTime(dx, dy, vx, vy, S) {
  const a = vx * vx + vy * vy - S * S;
  const b = 2 * (dx * vx + dy * vy);
  const c = dx * dx + dy * dy;
  let best = -1;
  if (Math.abs(a) < 1e-6) {
    if (b < 0) best = -c / b;
  } else {
    const disc = b * b - 4 * a * c;
    if (disc >= 0) {
      const sq = Math.sqrt(disc);
      const t1 = (-b - sq) / (2 * a);
      const t2 = (-b + sq) / (2 * a);
      let cur = -1;
      if (t1 > 0) cur = t1;
      if (t2 > 0 && (cur < 0 || t2 < cur)) cur = t2;
      best = cur;
    }
  }
  if (!(best > 0)) best = Math.sqrt(c) / S;
  return Math.min(best, 3);
}

function aimInfo(ab, me, enemy) {
  const dx = enemy.x - me.x, dy = enemy.y - me.y;
  const dist = Math.hypot(dx, dy) || 1;
  let S = 0;
  if (ab.type === 'projectile') S = dflt(ab.speed, 500);
  let rvx = enemy.vx, rvy = enemy.vy;
  if (ab.inheritVelocity !== false) { rvx -= me.vx; rvy -= me.vy; }
  let t = 0;
  if (S > 0) t = leadTime(dx, dy, rvx, rvy, S);
  const ax = dx + rvx * t, ay = dy + rvy * t;
  const ang = Math.atan2(ay, ax);
  const diff = wrap(ang - me.angle);
  const tol = clamp(Math.atan2(enemy.r + 3, dist), 0.03, 0.35);
  return { ang: ang, diff: diff, tol: tol, dist: dist, aligned: Math.abs(diff) < tol };
}

// Finds the most imminent enemy shot that will pass through us, if any.
function findEvade(view, me) {
  let best = null;
  for (const s of view.shots || []) {
    if (s.mine) continue;
    const px = s.x - me.x, py = s.y - me.y;
    const wx = s.vx - me.vx, wy = s.vy - me.vy;
    const ww = wx * wx + wy * wy;
    if (ww < 1e-6) continue;
    const tc = -(px * wx + py * wy) / ww;
    if (tc < 0.08 || tc > 0.7) continue;
    let mx = px + wx * tc, my = py + wy * tc;
    const miss = Math.hypot(mx, my);
    const lim = me.r + dflt(s.r, 3) + 14;
    if (miss >= lim) continue;
    if (miss < 1) { mx = -wy; my = wx; }
    if (!best || tc < best.tc) best = { tc: tc, mx: mx, my: my };
  }
  return best;
}

function scan(view, me, enemy, dist) {
  let threat = false;
  let shotNear = 0;
  for (const s of view.shots || []) {
    if (s.mine) continue;
    const dx = s.x - me.x, dy = s.y - me.y;
    const d = Math.hypot(dx, dy);
    const closing = dx * (s.vx - me.vx) + dy * (s.vy - me.vy) < 0;
    if (closing && d < 220) threat = true;
    if (closing && d < 170) shotNear++;
  }
  for (const dr of view.drones || []) {
    if (dr.mine) continue;
    if (Math.hypot(dr.x - me.x, dr.y - me.y) < 120) threat = true;
  }
  if (enemy.channelling && dist < 420) threat = true;
  if (typeof enemy.charging === 'number' && enemy.charging < 0.5 && dist < 600) threat = true;
  return { threat: threat, shotNear: shotNear };
}

function blinkSafe(ab, me, body) {
  if (!body) return true;
  const d = dflt(ab.distance, 300);
  const lx = me.x + Math.cos(me.angle) * d - body.x;
  const ly = me.y + Math.sin(me.angle) * d - body.y;
  return Math.hypot(lx, ly) > body.r * 2.5 + 150;
}

function weaponWant(ab, inf, me, i) {
  const range = weaponRange(ab);
  const e = me.energy;
  if (ab.type === 'channel') {
    return Math.abs(inf.diff) < 0.5 && inf.dist < range * 0.9 && e > 2;
  }
  if (i !== mainW) {
    // Secondary weapon (e.g. a torpedo): only with a healthy energy reserve.
    return inf.dist < range * 0.9 && Math.abs(inf.diff) < inf.tol * 2 &&
      e >= costOf(ab) + 0.5 * maxEnergy;
  }
  return inf.aligned && inf.dist < range * 0.95 && e >= costOf(ab);
}

function abilityWant(ab, ctx) {
  const t = ab.type;
  const e = ctx.me.energy;
  const cost = costOf(ab);
  switch (t) {
    case 'shield':
      return ctx.threat && e >= cost;
    case 'area':
      return ctx.shotNear > 0 && e >= cost + 1;
    case 'buff':
      return !ctx.threat && ctx.enemyDist > ctx.standoff * 1.5 && ctx.aligned && e >= cost + 6;
    case 'blink':
      return ctx.aligned && ctx.enemyDist > 380 && ctx.enemyDist < 1400 &&
        e >= cost + 2 && blinkSafe(ab, ctx.me, ctx.body);
    case 'teleport':
      return (ctx.crewLow && ctx.enemyDist < 400 && e >= cost) ||
        (ab.destination === 'behindEnemy' && ctx.enemyDist > 450 && e >= cost + 3);
    case 'cloak':
      return ctx.crewLow && ctx.enemyDist > 250 && e >= cost;
    case 'summon':
      return ctx.enemyDist < 700 && e >= cost + 6 && ctx.myDrones < dflt(ab.maxActive, 4);
    case 'improbability':
      return ctx.enemyDist < 400 && e >= cost + 3;
    case 'tether':
      return ctx.aligned && ctx.enemyDist < 350 && e >= cost;
    case 'rewind':
      return ctx.crewLow && ctx.threat && e >= cost;
    default:
      return false;
  }
}

// Turns a slot's "want" into the key state for this decision.
function slotOut(i, ab, want, me, burstNear) {
  const s = slotState[i];
  const t = ab.type;
  if (!t) return false;
  let on = false;
  if (t === 'beam' && ab.firesOnRelease) {
    if (!s.hold) {
      if (want) { s.hold = true; s.ticks = 0; }
    } else {
      s.ticks++;
      const ch = me.charging;
      const ready = typeof ch === 'number' && ch <= 0.001;
      if (!want || ready || s.ticks > 40) s.hold = false;
    }
    on = s.hold;
  } else if (t === 'projectile' && ab.holdCharge) {
    const maxT = dflt(ab.holdCharge.maxTime, 1);
    if (!s.hold) {
      if (want) { s.hold = true; s.ticks = 0; }
    } else {
      s.ticks++;
      const chg = dflt(me.charged, 0);
      if (!want || chg >= maxT * 0.9 || s.ticks > 40) s.hold = false;
    }
    on = s.hold;
  } else if (t === 'projectile' && ab.burstOnRelease) {
    if (!s.hold) {
      if (want) { s.hold = true; s.ticks = 0; }
    } else {
      s.ticks++;
      if (!want || burstNear || s.ticks > 8) s.hold = false;
    }
    on = s.hold;
  } else if (TAPS[t]) {
    on = want && !s.prev;
  } else {
    on = want;
  }
  s.prev = want;
  return on;
}

function turnOut(t, me) {
  return dflt(me.inverted, 0) > 0 ? -t : t;
}

function fallback(view) {
  const me = view.me, en = view.enemy;
  if (!me || !en) return {};
  const dx = en.x - me.x, dy = en.y - me.y;
  const a = Math.atan2(dy, dx);
  const t = wrap(a - me.angle);
  return {
    turn: t,
    thrust: Math.abs(t) < 0.5 && Math.hypot(dx, dy) > 250,
    primary: Math.abs(t) < 0.1
  };
}

function decide(view) {
  const me = view.me;
  const enemy = view.enemy;
  const body = view.body || null;
  if (!me) return {};
  if (me.shutdown > 0) return {};
  const thrust = Math.max(1, dflt(me.thrust, 200));
  let ax = 0, ay = 0;
  let emergency = false, emergAng = 0;
  let bodyActive = false;

  // Central body and the star's flares or the black hole's jets.
  if (body) {
    const px = me.x - body.x, py = me.y - body.y;
    const rb = Math.hypot(px, py) || 1;
    const radial = (me.vx * px + me.vy * py) / rb; // negative when falling in
    const safe = body.r * 2.5 + 100;
    if (rb < safe * 1.1 || (rb < safe * 1.8 && radial < -60)) {
      emergency = true;
      emergAng = Math.atan2(py, px);
    } else if (rb < safe * 1.8) {
      bodyActive = true;
      const s = (safe * 1.8 - rb) / (safe * 0.8);
      ax += (px / rb) * thrust * 0.9 * s;
      ay += (py / rb) * thrust * 0.9 * s;
    }
    const theta = Math.atan2(py, px);
    for (const h of view.hazards || []) {
      if (h.type === 'flare') {
        if (h.phase !== 'warning' && h.phase !== 'firing') continue;
        const spread = flareCfg ? dflt(flareCfg.spreadDegrees, 40) : 40;
        const reach = flareCfg ? dflt(flareCfg.reach, 1000) : 1000;
        const half = spread * Math.PI / 360 + 0.15;
        const dd = wrap(theta - h.angle);
        if (Math.abs(dd) < half && rb < reach + 100) {
          const sg = dd >= 0 ? 1 : -1;
          ax += (-py / rb) * sg * thrust * 1.2;
          ay += (px / rb) * sg * thrust * 1.2;
          bodyActive = true;
        }
      } else if (h.type === 'jets') {
        const width = jetsCfg ? dflt(jetsCfg.width, 140) : 140;
        const reach = jetsCfg ? dflt(jetsCfg.reach, 1050) : 1050;
        for (let k = 0; k < 2; k++) {
          const ang = h.angle + (k ? Math.PI : 0);
          const ux = Math.cos(ang), uy = Math.sin(ang);
          const along = px * ux + py * uy;
          if (along <= 0 || along > reach + 100) continue;
          const qx = px - ux * along, qy = py - uy * along;
          const qd = Math.hypot(qx, qy) || 1;
          if (qd < width / 2 + 50) {
            ax += (qx / qd) * thrust * 1.2;
            ay += (qy / qd) * thrust * 1.2;
            bodyActive = true;
          }
        }
      }
    }
  }

  if (emergency) {
    const t = wrap(emergAng - me.angle);
    return { turn: turnOut(t, me), thrust: Math.abs(t) < 0.9 };
  }

  // Rocks.
  for (const r of view.rocks || []) {
    const dx = me.x - r.x, dy = me.y - r.y;
    const d = Math.hypot(dx, dy) || 1;
    const lim = r.r + me.r + 130;
    if (d < lim) {
      const s = (lim - d) / lim;
      ax += (dx / d) * thrust * 0.9 * s;
      ay += (dy / d) * thrust * 0.9 * s;
    }
  }

  let info = null;
  let navA = null;
  let enemyDist = 0;
  let threat = false;
  let shotNear = 0;
  let burstNear = false;

  if (enemy) {
    const dx = enemy.x - me.x, dy = enemy.y - me.y;
    enemyDist = Math.hypot(dx, dy) || 1;
    info = aimInfo(mainW >= 0 ? slots[mainW] : { type: 'beam' }, me, enemy);
    const rvx = enemy.vx - me.vx, rvy = enemy.vy - me.vy;
    const ux = dx / enemyDist, uy = dy / enemyDist;
    const e = enemyDist - standoff;
    const vrd = clamp(e * 0.8, -200, 200);
    navA = { x: 1.2 * (rvx + ux * vrd), y: 1.2 * (rvy + uy * vrd) };
    const sc = scan(view, me, enemy, enemyDist);
    threat = sc.threat;
    shotNear = sc.shotNear;
    for (const s of view.shots || []) {
      if (s.mine && Math.hypot(s.x - enemy.x, s.y - enemy.y) < 130) burstNear = true;
    }
  }

  let myDrones = 0;
  for (const d of view.drones || []) if (d.mine) myDrones++;

  const Ax = ax + (navA ? navA.x : 0);
  const Ay = ay + (navA ? navA.y : 0);
  const Amag = Math.hypot(Ax, Ay);
  const Adir = Math.atan2(Ay, Ax);

  let nose = info ? info.ang : me.angle;
  let thr = false;
  let evading = false;

  const ev = findEvade(view, me);
  if (ev) {
    // Step out of the path of a shot that is about to hit.
    evading = true;
    nose = Math.atan2(-ev.my, -ev.mx);
    thr = Math.abs(wrap(nose - me.angle)) < 0.5;
  } else if (info && enemyDist < mainRange * 1.2 && !bodyActive) {
    // Close: keep the nose on the target and thrust only toward where we want to go.
    nose = info.ang;
    if (Amag > 6) {
      thr = Math.abs(wrap(Adir - nose)) < 0.9 && Math.abs(wrap(nose - me.angle)) < 0.5;
    }
  } else if (Amag > 6) {
    if (info && !bodyActive && Math.abs(wrap(Adir - info.ang)) < 0.9) nose = info.ang;
    else nose = Adir;
    thr = Math.abs(wrap(Adir - me.angle)) < (bodyActive ? 0.9 : 0.6);
  }

  const out = { turn: turnOut(wrap(nose - me.angle), me), thrust: thr };

  const ctx = {
    me: me,
    body: body,
    enemyDist: enemyDist,
    aligned: info ? info.aligned : false,
    threat: threat,
    shotNear: shotNear,
    crewLow: me.crew < 0.35 * maxCrew,
    myDrones: myDrones,
    standoff: standoff
  };
  const wants = [false, false];
  if (enemy && !evading) {
    for (let i = 0; i < 2; i++) {
      const ab = slots[i];
      if (!ab || !ab.type) continue;
      if (WEAPONS[ab.type]) {
        const inf = (i === mainW) ? info : aimInfo(ab, me, enemy);
        wants[i] = weaponWant(ab, inf, me, i);
      } else {
        wants[i] = abilityWant(ab, ctx);
      }
    }
  } else if (enemy) {
    // While dodging, only non-weapon abilities (shield etc.) may be used.
    for (let i = 0; i < 2; i++) {
      const ab = slots[i];
      if (!ab || !ab.type || WEAPONS[ab.type]) continue;
      wants[i] = abilityWant(ab, ctx);
    }
  }
  out.primary = slotOut(0, slots[0], wants[0], me, burstNear);
  out.secondary = slotOut(1, slots[1], wants[1], me, burstNear);
  return out;
}

function think(view) {
  try {
    return decide(view);
  } catch (e) {
    errors++;
    if (errors < 5) note('error ' + e);
    return fallback(view);
  }
}