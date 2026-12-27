var PI = Math.PI, TAU = 2 * Math.PI;
var M, MYS, ENS, SOFT2 = 400, ABSMAX = 900, SLSM = 6, SLTM = 6, FALL = 2, SLR = 4.6;
var BX = 0, BY = 0, BR = 100, GM = 0, SR = 460;
var MA = [], EA = [];
var gx = 0, gy = 0, qx = 0, qy = 0, qvx = 0, qvy = 0;
var EX = [], EY = [], EVX = [], EVY = [];
var TS = [0.1, 0.2, 0.3, 0.4, 0.5, 0.62, 0.75, 0.9, 1.05, 1.22, 1.4, 1.62, 1.86, 2.12, 2.4];
var NT = TS.length;
var ST = { prevE: null, eax: 0, eay: 0, lastE: null, lastSeen: -99, keys: [false, false], crew: null, ecrew: null,
  lastDealt: 0, prevH: null, prevThr: false, burst: [false, false], lastSwitch: -9, lastTele: -9, errs: 0, busy: false, heavy: 0, recentHit: 0 };

function norm(a) { return a - TAU * Math.round(a / TAU); }
function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
function num(v, d) { return v === undefined || v === null ? d : v; }
function rad(d) { return d * PI / 180; }
function hyp(x, y) { return Math.sqrt(x * x + y * y); }
function has(v) { return v !== null && v !== undefined; }

function info(a, ship, slot) {
  var en = ship.energy || { max: 20, regenPerSecond: 3 };
  var o = { a: a || {}, type: a ? a.type : 'none', slot: slot, cost: 0, range: 0, dmg: 0, dps: 0, rate: slot === 0 ? 8 : 4,
    speed: 0, sp: 0, life: 0, inh: 0, half: 0, off: [0], weapon: false, rad: 3, regen: en.regenPerSecond, emax: en.max,
    blast: 0, spawn: false, orbit: false, mine: false, homing: false, spiral: false, charge: 0, drain: 0, shard: 0 };
  if (!a) return o;
  var t = a.type;
  var defCost = { projectile: 1, beam: 2, channel: 0, shield: 6, blink: 6, teleport: 10, rewind: 10, summon: 10, buff: 5, area: 8, cloak: 6, maneuver: 2, transform: 4, improbability: 10 };
  o.cost = num(a.energyCost, defCost[t] || 0);
  if (t === 'projectile') {
    o.rad = num(a.radius, 3); o.speed = num(a.speed, 500); o.life = num(a.lifetime, 1);
    o.inh = a.inheritVelocity === false ? 0 : num(a.inheritFraction, 1);
    var L = o.life > 0 ? Math.min(o.life, 4) : 3;
    var sp = o.speed;
    if (a.homing) { sp = (o.speed + Math.max(o.speed, num(a.homing.maxSpeed, o.speed))) / 2; o.homing = true; }
    if (a.drift) { sp = Math.max(o.speed, num(a.drift.maxSpeed, o.speed) * 0.7); o.homing = true; }
    o.sp = Math.max(60, sp);
    o.range = sp * L * (o.homing ? 0.75 : 1);
    var dmg = num(a.damage, 1);
    if (a.explode) { dmg = a.triggerRadius ? Math.max(dmg, num(a.explode.damage, dmg)) : num(a.explode.damage, dmg); o.blast = num(a.explode.radius, 50); }
    if (a.flak) { dmg = Math.max(dmg, num(a.flak.damage, 1)); o.blast = Math.max(o.blast, num(a.flak.radius, 40)); }
    if (a.triggerRadius) o.blast = Math.max(o.blast, a.triggerRadius);
    o.range += o.blast * 0.5;
    if (a.corrode) dmg += num(a.corrode.damage, 1) * num(a.corrode.ticks, 1);
    if (a.burst) { o.shard = num(a.burst.speed, 300) * num(a.burst.lifetime, 0.5); dmg += num(a.burst.damage, 1) * Math.min(num(a.burst.count, 6) * 0.2, 3); o.range += o.shard * 0.4; }
    if (a.zone) { dmg += num(a.zone.damagePerSecond, 1) * Math.min(num(a.zone.duration, 3), 2); o.blast = Math.max(o.blast, num(a.zone.radius, 50)); }
    if (a.well) { dmg += 2; o.blast = Math.max(o.blast, num(a.well.radius, 80) * 0.4); }
    if (a.status) dmg += 3;
    if (a.tether) dmg += 2;
    var cnt = num(a.count, 1), mult = 1, spr = num(a.spread, 0);
    if (cnt > 1) mult = spr > 25 ? 1 + (cnt - 1) * 0.12 : (spr > 8 ? 1 + (cnt - 1) * 0.4 : 1 + (cnt - 1) * 0.7);
    if (a.salvo) mult *= 1 + (num(a.salvo.count, 1) - 1) * 0.5;
    dmg *= mult;
    if (a.holdCharge) dmg *= 1 + (num(a.holdCharge.maxMultiplier, 2) - 1) * 0.6;
    o.dmg = dmg;
    if (a.sides && a.sides.length) o.off = a.sides.map(rad);
    if (cnt > 1) o.half = Math.min(PI, rad(spr) / 2 * 0.8);
    if (a.salvo && a.salvo.turn) {
      var sweep = Math.abs(a.salvo.turn) * (num(a.salvo.count, 1) - 1);
      if (sweep >= 90) { o.spiral = true; o.half = Math.min(PI, o.half + rad(sweep) / 2); }
    }
    if (a.spawnAt === 'enemy') { o.spawn = true; o.range = num(a.range, 5000); o.half = PI; }
    if (a.orbit) { o.orbit = true; o.range = num(a.orbit.strikeRange, 300); o.half = PI; }
    if (a.aimsItself) o.half = PI;
    if (a.triggerRadius && o.speed < 220) { o.mine = true; o.range = a.triggerRadius + o.speed * L * 0.3; o.half = PI; }
    if (a.salvo) o.rate = Math.min(o.rate, 1 / Math.max(0.12, num(a.salvo.count, 1) * num(a.salvo.interval, 0.1)));
    o.weapon = true;
  } else if (t === 'beam') {
    o.range = num(a.range, 250); o.charge = num(a.chargeTime, 0); o.half = rad(num(a.sweepArc, 0)) / 2;
    var d = num(a.damage, 1) + num(a.crewStolen, 0) * 0.5 + num(a.energyDrain, 0) * 0.3 + (a.status ? 3 : 0);
    if (a.scalesWithEnergy) { d *= Math.max(1, en.max / Math.max(0.5, o.cost)) * 0.8; o.rate = 0.7; }
    if (a.autoAim) o.half = PI;
    if (o.charge > 0) o.rate = Math.min(o.rate, 1 / (o.charge + 0.15));
    o.dmg = d; o.weapon = true;
  } else if (t === 'channel') {
    o.range = num(a.range, 350); o.dps = num(a.damagePerSecond, 0); o.drain = num(a.drainPerSecond, 5);
    o.half = rad(num(a.trackArc, 0)) / 2; o.weapon = o.dps > 0; o.dmg = o.dps; o.rate = 1;
  }
  return o;
}

function start(match) {
  M = match; MYS = match.ship; ENS = match.enemyShip;
  SOFT2 = match.gravitySoftening * match.gravitySoftening;
  ABSMAX = match.absoluteMaxSpeed || 900;
  var s = match.slingshot || {};
  SLR = num(s.radiusMultiplier, 4.6); SLSM = num(s.maxSpeedMultiplier, 6); SLTM = num(s.thrustMultiplier, 6); FALL = num(s.fallMultiplier, 2);
  MA = [info(MYS.primary, MYS, 0), info(MYS.secondary, MYS, 1)];
  EA = [info(ENS.primary, ENS, 0), info(ENS.secondary, ENS, 1)];
  log('ship', MYS.id, MA[0].type, MA[1].type);
}

function grav(x, y) {
  var dx = BX - x, dy = BY - y, q = dx * dx + dy * dy + SOFT2;
  var k = GM / (q * Math.sqrt(q));
  gx = dx * k; gy = dy * k;
}
// a ship diving near the body is pulled harder, the more directly it dives
function diveMult(x, y, vx, vy) {
  var dx = BX - x, dy = BY - y, d2 = dx * dx + dy * dy;
  if (d2 >= SR * SR) return 1;
  var vin = vx * dx + vy * dy;
  if (vin <= 0) return 1;
  return 1 + (FALL - 1) * vin / (Math.sqrt(d2 * (vx * vx + vy * vy)) || 1);
}

// ---------- own ship simulation ----------
var S = { x: 0, y: 0, vx: 0, vy: 0, a: 0 };
var SH = { tr: 3, th: 200, ms: 300, th2: 200, ms2: 300, bEnd: 99, r: 16, ig: false, wells: [], jets: null };

function simStep(h, thrust, dt, t) {
  var d = h - S.a; d -= TAU * Math.round(d / TAU);
  var mt = SH.tr * dt; if (d > mt) d = mt; else if (d < -mt) d = -mt;
  S.a += d;
  var dx = BX - S.x, dy = BY - S.y, dist = Math.sqrt(dx * dx + dy * dy) || 1;
  var ux = dx / dist, uy = dy / dist;
  var f = 0;
  var q = dist * dist + SOFT2, g = GM * dist / (q * Math.sqrt(q));
  if (dist < SR) {
    f = (SR - dist) / (SR - BR); if (f > 1) f = 1;
    var vin = S.vx * ux + S.vy * uy;
    if (vin > 0) g *= 1 + (FALL - 1) * vin / (Math.sqrt(S.vx * S.vx + S.vy * S.vy) || 1);
  }
  if (SH.ig) g = 0;
  var ax = ux * g, ay = uy * g;
  for (var i = 0; i < SH.wells.length; i++) {
    var w = SH.wells[i], wx = w.x + w.vx * t - S.x, wy = w.y + w.vy * t - S.y, wd = wx * wx + wy * wy;
    if (wd < w.reach * w.reach && t < w.left) { var wq = wd + SOFT2, wk = w.gm / (wq * Math.sqrt(wq)); ax += wx * wk; ay += wy * wk; }
  }
  var J = SH.jets;
  if (J && t > J.t0 && t < J.t1) {
    var along = -(dx * J.ux + dy * J.uy), perp = Math.abs(-(dx * J.uy - dy * J.ux));
    if (perp < J.w && Math.abs(along) < J.reach) {
      var push = J.push * clamp((J.t1 - t) / J.dur, 0, 1) * (along > 0 ? 1 : -1);
      ax += J.ux * push; ay += J.uy * push;
    }
  }
  S.vx += ax * dt; S.vy += ay * dt;
  if (thrust) {
    var now = t <= SH.bEnd;
    var th = (now ? SH.th : SH.th2) * (1 + (SLTM - 1) * f), ms = (now ? SH.ms : SH.ms2) * (1 + (SLSM - 1) * f);
    var s0 = Math.sqrt(S.vx * S.vx + S.vy * S.vy);
    S.vx += Math.cos(S.a) * th * dt; S.vy += Math.sin(S.a) * th * dt;
    var s1 = Math.sqrt(S.vx * S.vx + S.vy * S.vy), lim = s0 > ms ? s0 : ms;
    if (s1 > lim) { S.vx *= lim / s1; S.vy *= lim / s1; }
  }
  var sp = S.vx * S.vx + S.vy * S.vy;
  if (sp > ABSMAX * ABSMAX) { var k = ABSMAX / Math.sqrt(sp); S.vx *= k; S.vy *= k; }
  S.x += S.vx * dt; S.y += S.vy * dt;
}

// moves from t0 to t1 in steps fine enough for where we are; returns how close the hull came to the body
function advance(h, thrust, t0, t1) {
  var dx = S.x - BX, dy = S.y - BY, d = Math.sqrt(dx * dx + dy * dy);
  var dt = t1 - t0, reach = Math.sqrt(S.vx * S.vx + S.vy * S.vy) * dt + 30;
  var mx = d < 2.2 * BR + reach ? 0.035 : (d < SR + reach ? 0.07 : (t0 < 0.15 ? 0.055 : 0.16));
  var n = Math.ceil(dt / mx - 0.01);
  if (n < 1) n = 1;
  var h2 = dt / n, min = 1e12;
  for (var i = 0; i < n; i++) {
    var ox = S.x - BX, oy = S.y - BY;
    simStep(h, thrust, h2, t0 + h2 * (i + 1));
    var s2 = segDist2(ox, oy, S.x - BX, S.y - BY);
    if (s2 < min) min = s2;
  }
  return Math.sqrt(min) - BR - SH.r;
}

// ---------- enemy prediction ----------
function predictEnemy(e) {
  var x = e.x, y = e.y, vx = e.vx, vy = e.vy, dt = 0.05;
  var cap = Math.max(e.maxSpeed || ENS.maxSpeed, hyp(vx, vy));
  EX[0] = x; EY[0] = y; EVX[0] = vx; EVY[0] = vy;
  for (var i = 1; i <= 80; i++) {
    var t = i * dt;
    grav(x, y);
    var m = diveMult(x, y, vx, vy);
    var fade = t < 0.35 ? 0.9 : (t < 1.3 ? (1.3 - t) * 0.9 : 0);
    vx += (gx * m + ST.eax * fade) * dt; vy += (gy * m + ST.eay * fade) * dt;
    var s = vx * vx + vy * vy;
    if (s > cap * cap * 1.25) { var k = cap * 1.118 / Math.sqrt(s); vx *= k; vy *= k; }
    x += vx * dt; y += vy * dt;
    var dx = x - BX, dy = y - BY, d = dx * dx + dy * dy, mr = BR + e.r + 5;
    if (d < mr * mr) {
      var dd = Math.sqrt(d) || 1, nx = dx / dd, ny = dy / dd, vn = vx * nx + vy * ny;
      x = BX + nx * mr; y = BY + ny * mr;
      if (vn < 0) { vx -= vn * nx; vy -= vn * ny; }
    }
    EX[i] = x; EY[i] = y; EVX[i] = vx; EVY[i] = vy;
  }
}
function enemyAt(t) {
  var u = t * 20; if (u < 0) u = 0; if (u > 79.999) u = 79.999;
  var i = u | 0, f = u - i;
  qx = EX[i] + (EX[i + 1] - EX[i]) * f; qy = EY[i] + (EY[i + 1] - EY[i]) * f;
  qvx = EVX[i]; qvy = EVY[i];
}

function blocked(x1, y1, x2, y2) {
  var dx = x2 - x1, dy = y2 - y1, L = dx * dx + dy * dy;
  if (L <= 0) return false;
  var u = ((BX - x1) * dx + (BY - y1) * dy) / L;
  if (u <= 0 || u >= 1) return false;
  var cx = x1 + dx * u - BX, cy = y1 + dy * u - BY;
  return cx * cx + cy * cy < BR * BR;
}
function segDist2(ax, ay, bx, by) {
  var dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy, u = 0;
  if (L > 0) { u = -(ax * dx + ay * dy) / L; if (u < 0) u = 0; else if (u > 1) u = 1; }
  var cx = ax + dx * u, cy = ay + dy * u;
  return cx * cx + cy * cy;
}

// ---------- weapon evaluation ----------
function burstDps(w, energy) {
  if (!w.weapon) return 0;
  if (w.type === 'channel') return energy > 1.5 ? w.dps : w.dps * 0.25;
  var uses = w.cost > 0 ? (energy + w.regen * 0.5) / w.cost : w.rate;
  if (uses < 1) uses *= 0.25;
  return w.dmg * Math.min(uses, w.rate);
}
// chance that a shot from distance d hits a target of radius r that can accelerate at acc
function hitProb(w, d, r, acc) {
  if (w.type === 'beam' || w.type === 'channel') return w.a.autoAim ? 0.9 : 0.85;
  if (w.spawn) return 0.6;
  if (w.orbit) return 0.5;
  if (w.mine) return 0.25;
  if (w.homing) return clamp(0.9 - d / (w.range + 1) * 0.55, 0.2, 0.75);
  var tt = d / (w.sp || 500);
  var R = r + w.rad + w.blast * 0.5 + w.shard * 0.4;
  var p = R / (R + 0.45 * acc * tt * tt);
  return p < 0.05 ? 0.05 : p;
}

// ---------- shot test against predicted enemy ----------
function testShot(w, me, e, ang, rocks) {
  var a = w.a, cnt = num(a.count, 1), spread = rad(num(a.spread, 0)), spacing = num(a.spacing, 0);
  var best = 1e9, bt = 9;
  var muz = a.muzzles && a.muzzles.length ? a.muzzles : [{ x: me.r + 2, y: 0 }];
  var nm = Math.min(muz.length, 3), nc = Math.min(cnt, 9);
  var life = w.life > 0 ? Math.min(w.life, 3.5) : 2.5;
  var dt = 0.05, steps = Math.max(1, Math.ceil(life / dt - 0.001));
  var atEnd = a.fuse || (a.zone && !a.burstOnRelease) || (a.well && !a.burstOnRelease);
  var hr = e.r + w.rad - 1;
  if (a.explode && !a.fuse && a.explode.proximity) hr = e.r + w.blast * 0.8;
  if (a.triggerRadius) hr = e.r + a.triggerRadius * 0.8;
  if (a.flak) hr = e.r + w.blast * 0.6;
  var work = 0;
  for (var oi = 0; oi < w.off.length && oi < 4; oi++) {
    for (var ci = 0; ci < nc; ci++) {
      for (var mi = 0; mi < nm; mi++) {
        if (work > 900) return { miss: best, t: bt };
        var dirA = ang + w.off[oi], lat = 0;
        if (cnt > 1) {
          if (spread > 0) dirA += spread >= TAU - 0.02 ? spread * ci / cnt : -spread / 2 + spread * ci / (cnt - 1);
          else lat = (ci - (cnt - 1) / 2) * (spacing || 6);
        }
        var mx = muz[mi].x, my = muz[mi].y + lat, c = Math.cos(ang + w.off[oi]), s = Math.sin(ang + w.off[oi]);
        var x = me.x + c * mx - s * my, y = me.y + s * mx + c * my;
        var sp = w.speed;
        var vx = Math.cos(dirA) * sp + me.vx * w.inh, vy = Math.sin(dirA) * sp + me.vy * w.inh;
        var px = x - e.x, py = y - e.y;
        for (var k = 1; k <= steps; k++) {
          work++;
          var t = k * dt;
          enemyAt(t);
          if (a.gravity) { grav(x, y); vx += gx * dt; vy += gy * dt; }
          if (a.homing) {
            var va = Math.atan2(vy, vx), want = Math.atan2(qy - y, qx - x), tr = rad(num(a.homing.turnRate, 90)) * dt;
            va += clamp(norm(want - va), -tr, tr);
            var v = hyp(vx, vy), mxs = num(a.homing.maxSpeed, w.speed);
            if (v < mxs) v = Math.min(mxs, v + num(a.homing.acceleration, 100) * dt);
            vx = Math.cos(va) * v; vy = Math.sin(va) * v;
          } else if (a.drift) {
            var ddx = qx - x, ddy = qy - y, dl = hyp(ddx, ddy) || 1, acc = num(a.drift.acceleration, 100) * dt;
            var ov = hyp(vx, vy);
            vx += ddx / dl * acc; vy += ddy / dl * acc;
            var nv = hyp(vx, vy), lim = Math.max(num(a.drift.maxSpeed, w.speed), ov);
            if (nv > lim) { vx *= lim / nv; vy *= lim / nv; }
          }
          x += vx * dt; y += vy * dt;
          var rx = x - qx, ry = y - qy;
          if (!atEnd) {
            var m = Math.sqrt(segDist2(px, py, rx, ry)) - hr;
            if (m < best) { best = m; bt = t; }
            if (m <= 0) break;
          }
          px = rx; py = ry;
          var bx = x - BX, by = y - BY;
          if (bx * bx + by * by < BR * BR) break;
          if (rocks.length && !a.pierces && !a.piercesRocks && !a.spawnAt) {
            var hitRock = false;
            for (var ri = 0; ri < rocks.length; ri++) {
              var rk = rocks[ri], kx = rk.x + rk.vx * t - x, ky = rk.y + rk.vy * t - y, kr = rk.r + w.rad;
              if (kx * kx + ky * ky < kr * kr) { hitRock = true; break; }
            }
            if (hitRock) break;
          }
        }
        if (atEnd || (a.burst && !a.burstOnRelease)) {
          enemyAt(life);
          var reach = atEnd ? Math.max(e.r + w.blast * 0.8, hr) : e.r + w.shard * 0.45;
          var m2 = hyp(x - qx, y - qy) - reach;
          if (m2 < best) { best = m2; bt = life; }
        }
      }
    }
  }
  return { miss: best, t: bt };
}

function leadSolve(w, me, e) {
  var sp = w.sp || 500, t = hyp(e.x - me.x, e.y - me.y) / sp, th = 0;
  var maxT = w.life > 0 ? Math.min(w.life, 3.5) : 3;
  if (w.type === 'beam' || w.type === 'channel') {
    t = w.charge > 0 ? Math.max(0, num(me.charging, w.charge)) : 0.05;
    enemyAt(t);
    return { th: Math.atan2(qy - me.y - me.vy * t, qx - me.x - me.vx * t), t: t };
  }
  for (var it = 0; it < 4; it++) {
    if (t > maxT) t = maxT;
    enemyAt(t);
    var rx = qx - me.x - me.vx * w.inh * t, ry = qy - me.y - me.vy * w.inh * t;
    if (w.a.gravity) { grav((me.x + qx) / 2, (me.y + qy) / 2); rx -= gx * t * t * 0.5; ry -= gy * t * t * 0.5; }
    th = Math.atan2(ry, rx);
    var d = hyp(rx, ry) - me.r;
    t = Math.max(0, d) / sp;
  }
  return { th: th, t: t };
}

// ---------- threats ----------
function matchShot(s, list) {
  var best = null, bs = 1e9;
  for (var i = 0; i < list.length; i++) {
    var w = list[i];
    if (w.type !== 'projectile') continue;
    var sc = Math.abs(w.rad - s.r) + (!!s.homing !== !!w.homing ? 8 : 0) + (!!s.gravity !== !!w.a.gravity ? 5 : 0);
    if (sc < bs) { bs = sc; best = w; }
  }
  return bs < 7 ? best : null;
}

function buildThreats(view, me, e) {
  var st = [], hm = [];
  var shots = view.shots;
  for (var i = 0; i < shots.length; i++) {
    var s = shots[i];
    var dx = s.x - me.x, dy = s.y - me.y, d2 = dx * dx + dy * dy;
    if (d2 > 1700 * 1700) continue;
    var w = matchShot(s, s.mine ? MA : EA);
    var hurtsOwn = w && w.a.explode && w.a.explode.hurtsOwner;
    if (s.mine) {
      if (w && (w.orbit || w.a.returns || w.a.tether)) continue;
      var rvx = s.vx - me.vx, rvy = s.vy - me.vy;
      if (dx * rvx + dy * rvy >= 0 && !(w && (w.mine || hurtsOwn))) continue;
      if (w && w.spawn) continue;
    }
    var hr = me.r + s.r + 3, dmg = s.damage || 0, blast = 0, bR = 0, bD = 0, orb = null;
    if (w) {
      var a = w.a;
      if (a.explode) {
        dmg = Math.max(dmg, num(a.explode.damage, 1));
        if (!s.mine || hurtsOwn) { blast = num(a.explode.radius, 50); if (a.explode.proximity && !a.fuse) hr = Math.max(hr, me.r + blast * 0.8); }
      }
      if (a.triggerRadius && !s.mine) hr = Math.max(hr, me.r + a.triggerRadius + 5);
      if (a.flak) { blast = num(a.flak.radius, 40); dmg = Math.max(dmg, num(a.flak.damage, 1)); hr = Math.max(hr, me.r + blast * 0.6); }
      if (a.status) dmg += 4;
      if (a.tether) dmg += 3;
      if (a.corrode) dmg += num(a.corrode.damage, 1) * num(a.corrode.ticks, 1);
      if (a.orbit && !s.mine) {
        hr += 8;
        if (e) {
          var ox0 = s.x - e.x, oy0 = s.y - e.y;
          if (hyp(ox0, oy0) < num(a.orbit.radius, 60) + e.r + 25) {
            var turnDir = ox0 * (s.vy - e.vy) - oy0 * (s.vx - e.vx) >= 0 ? 1 : -1;
            orb = { x: ox0, y: oy0, w: turnDir * rad(num(a.orbit.degPerSecond, 180)) };
          }
        }
      }
      // shots that break up or leave something behind are dangerous to pass near
      if (!s.mine && a.burst) { bR = me.r + w.shard * 0.65; bD = num(a.burst.damage, 1) * Math.min(num(a.burst.count, 6) * 0.3, 3); }
      else if (!s.mine && (a.zone || a.well)) { var zw = a.zone || a.well; bR = me.r + num(zw.radius, 60); bD = 2.5; }
    }
    if (dmg <= 0) dmg = 1;
    if (s.homing && !s.mine && !orb) {
      var hc = w && w.a.homing ? w.a.homing : null, dr = w && w.a.drift ? w.a.drift : null;
      hm.push({ x: s.x, y: s.y, vx: s.vx, vy: s.vy, tr: rad(hc ? num(hc.turnRate, 90) : (dr ? 60 : 100)),
        acc: hc ? num(hc.acceleration, 100) : (dr ? num(dr.acceleration, 100) : 100),
        max: hc ? num(hc.maxSpeed, 500) : (dr ? num(dr.maxSpeed, 400) : Math.max(400, hyp(s.vx, s.vy))),
        hr: hr, dmg: dmg, left: s.left === null ? 99 : s.left, grav: s.gravity, shoot: s.shootable, r: s.r, d2: d2 });
      continue;
    }
    var vx = s.vx - me.vx, vy = s.vy - me.vy, vv = vx * vx + vy * vy;
    var tc = vv > 1 ? clamp(-(dx * vx + dy * vy) / vv, 0, 2.4) : 0;
    var cx = dx + vx * tc, cy = dy + vy * tc, lim = hr + blast + bR + 120 + 200 * tc;
    if (!orb && cx * cx + cy * cy > lim * lim) continue;
    st.push({ s: s, hr: hr, dmg: dmg, blast: blast, bR: bR, bD: bD, orb: orb, md: 1e12, mds: 0, tc: tc + d2 * 1e-7, shoot: s.shootable, kind: 'shot' });
  }
  var rocks = view.rocks;
  for (var j = 0; j < rocks.length; j++) {
    var r = rocks[j];
    var rx = r.x - me.x, ry = r.y - me.y;
    var ux = r.vx - me.vx, uy = r.vy - me.vy, uu = ux * ux + uy * uy;
    var rt = uu > 1 ? clamp(-(rx * ux + ry * uy) / uu, 0, 2.4) : 0;
    var ex = rx + ux * rt, ey = ry + uy * rt, rl = r.r + me.r + 150 + 150 * rt;
    if (ex * ex + ey * ey > rl * rl) continue;
    st.push({ s: r, hr: r.r + me.r + 6, dmg: 2.5, blast: 0, bR: 0, bD: 0, orb: null, md: 1e12, mds: 0, tc: rt, shoot: false, kind: 'rock' });
  }
  var most = ST.heavy > 0 ? 16 : 32;
  if (st.length > most) { st.sort(function (a, b) { return a.tc - b.tc; }); st.length = most; }
  for (var n = 0; n < st.length; n++) {
    var th = st[n], o = th.s, X = [o.x], Y = [o.y];
    var x = o.x, y = o.y, vxx = o.vx, vyy = o.vy, prev = 0, end = NT + 1;
    var left = th.kind === 'rock' || o.left === null || o.left === undefined ? 99 : o.left;
    var gr = th.kind === 'rock' ? true : o.gravity;
    for (var k = 0; k < NT; k++) {
      var t = TS[k], dt = t - prev;
      if (t > left) dt = Math.max(0, left - prev);
      prev = t;
      if (th.orb) {
        enemyAt(t);
        var c = Math.cos(th.orb.w * t), sn = Math.sin(th.orb.w * t);
        x = qx + th.orb.x * c - th.orb.y * sn; y = qy + th.orb.x * sn + th.orb.y * c;
      } else {
        if (gr) { grav(x, y); vxx += gx * dt; vyy += gy * dt; }
        x += vxx * dt; y += vyy * dt;
      }
      X.push(x); Y.push(y);
      var bx = x - BX, by = y - BY;
      if (t >= left || (th.kind !== 'rock' && bx * bx + by * by < BR * BR)) { end = k + 1; break; }
    }
    th.X = X; th.Y = Y; th.end = end; th.left = left;
  }
  var dr2 = view.drones;
  for (var q = 0; q < dr2.length; q++) {
    var dn = dr2[q];
    if (dn.mine || dn.on) continue;
    var ddx = dn.x - me.x, ddy = dn.y - me.y;
    if (ddx * ddx + ddy * ddy > 800 * 800) continue;
    if (dn.type === 'fighter' || dn.type === 'decoy') continue;
    var cfg = null;
    for (var z = 0; z < 2; z++) if (EA[z].type === 'summon') cfg = EA[z].a;
    var dd = dn.type === 'boarder' ? 5 : (dn.type === 'limpet' ? 4 : (dn.type === 'swarmer' ? (cfg ? num(cfg.damage, 2) : 2) : 3));
    var spd = cfg ? num(cfg.speed, 260) : 260;
    hm.push({ x: dn.x, y: dn.y, vx: dn.vx, vy: dn.vy, tr: rad(cfg ? num(cfg.turnRate, 180) : 180), acc: spd * 2, max: spd,
      hr: me.r + dn.r + 3, dmg: dd, left: dn.left > 0 ? dn.left : 9, grav: false, shoot: true, r: dn.r, d2: ddx * ddx + ddy * ddy, drone: true });
  }
  if (hm.length > 7) { hm.sort(function (a, b) { return a.d2 - b.d2; }); hm.length = 7; }
  return { st: st, hm: hm };
}

// ---------- planner ----------
var C = null;

// can the ship still get clear of the body from where S is now?
function canEscape(sign, t0) {
  var ax = S.x - BX, ay = S.y - BY, d = Math.sqrt(ax * ax + ay * ay) || 1;
  var nx = ax / d, ny = ay / d, tx = -ny, ty = nx;
  if (S.vx * tx + S.vy * ty < 0) { tx = -tx; ty = -ty; }
  var h = Math.atan2(ny * 0.8 + ty * sign, nx * 0.8 + tx * sign), t = t0;
  for (var i = 0; i < 9; i++) {
    if (advance(h, true, t, t + 0.18) < 7) return false;
    t += 0.18;
    var bx = S.x - BX, by = S.y - BY;
    if (S.vx * bx + S.vy * by > 0 && bx * bx + by * by > 4 * BR * BR) return true;
  }
  return true;
}

function evaluate(c) {
  var me = C.me, e = C.e, st = C.th.st, hm = C.th.hm;
  S.x = me.x; S.y = me.y; S.vx = me.vx; S.vy = me.vy; S.a = me.angle;
  var cost = 0, px = me.x, py = me.y, prev = 0, hitT = 9, hitD = 0, crash = 9, flareT = 9;
  var prx = e ? me.x - e.x : 0, pry = e ? me.y - e.y : 0, bumped = false, risk = 0;
  C.stamp++;
  var stamp = C.stamp;
  var H = [];
  for (var h = 0; h < hm.length; h++) { var o = hm[h]; H.push({ x: o.x, y: o.y, vx: o.vx, vy: o.vy, done: false }); }
  var kill = c.kill === undefined ? -1 : c.kill;
  var gotPU = false, flared = false, collided = false;
  var dodge = C.dodge;
  for (var k = 0; k < NT; k++) {
    var t = TS[k], dt = t - prev;
    var disc = 1 - 0.14 * t;
    var burning = t <= c.burn + 0.001;
    var hd, thr = false;
    if (burning) thr = c.thrust;
    if (c.aim || !burning) {
      if (k === 0) hd = C.aimTh;
      else if (e) {
        enemyAt(t);
        var lx = qx - S.x, ly = qy - S.y;
        if (C.leadSp > 0) { var tau = Math.sqrt(lx * lx + ly * ly) / C.leadSp; lx += (qvx - S.vx * C.leadInh) * tau; ly += (qvy - S.vy * C.leadInh) * tau; }
        hd = Math.atan2(ly, lx) - C.leadOff;
      } else hd = S.a;
    } else hd = c.h;
    var ox = S.x, oy = S.y;
    var surf = advance(hd, thr, prev, t);
    // the body
    if (surf < 7) { cost += C.crashCost * (1.6 - t * 0.35); if (t < hitT) { hitT = t; hitD = 50; } crash = t; collided = true; break; }
    if (surf < 320) {
      var bx0 = S.x - BX, by0 = S.y - BY, bd0 = Math.sqrt(bx0 * bx0 + by0 * by0) || 1;
      var vin = -(S.vx * bx0 + S.vy * by0) / bd0;
      var need = 45 + (vin > 0 ? vin * 0.35 : 0);
      if (surf < need) cost += (need - surf) / need * 10 * dt;
    }
    // where an enemy gunner expects us to be
    for (var dg = 0; dg < dodge.length; dg++) {
      var D = dodge[dg];
      if (D.tau > prev && D.tau <= t) {
        var fr = (D.tau - prev) / dt;
        var dev = Math.abs((ox + (S.x - ox) * fr - D.x) * D.nx + (oy + (S.y - oy) * fr - D.y) * D.ny);
        var wid = me.r * 2.3 + 6;
        if (dev < wid) cost += D.w * (1 - dev / wid);
      }
    }
    prev = t;
    // static threats
    for (var i = 0; i < st.length; i++) {
      var q = st[i];
      if (q.stamp === stamp || k >= q.end) continue;
      var ax = q.X[k] - px, ay = q.Y[k] - py, bx = q.X[k + 1] - S.x, by = q.Y[k + 1] - S.y;
      var ex = bx - ax, ey = by - ay, L = ex * ex + ey * ey, u = 0;
      if (L > 0) { u = -(ax * ex + ay * ey) / L; if (u < 0) u = 0; else if (u > 1) u = 1; }
      var cx = ax + ex * u, cy = ay + ey * u, d2 = cx * cx + cy * cy;
      if (q.bR > 0) {
        if (q.mds !== stamp) { q.mds = stamp; q.md = d2; }
        else if (d2 < q.md) q.md = d2;
      }
      if (d2 < q.hr * q.hr) {
        q.stamp = stamp;
        cost += q.dmg * C.hitW * disc;
        var at = t - dt + dt * u;
        if (at < hitT) hitT = at;
        if (at < 0.55) hitD += q.dmg;
      } else {
        var near = q.hr + 18;
        if (d2 < near * near) cost += q.dmg * 0.1 * disc * (near - Math.sqrt(d2)) / 18;
        if (q.blast > 0 && q.left <= t && q.left > t - dt) {
          var br = q.blast + me.r;
          if (bx * bx + by * by < br * br) { cost += q.dmg * C.hitW * disc; q.stamp = stamp; if (t < hitT) hitT = t; if (t < 0.55) hitD += q.dmg; }
        }
      }
    }
    // homing threats
    for (var j = 0; j < hm.length; j++) {
      var p = H[j], m = hm[j];
      if (p.done || t > m.left) continue;
      if (j === kill && t >= c.killT) { p.done = true; continue; }
      var ox2 = p.x - px, oy2 = p.y - py;
      var va = Math.atan2(p.vy, p.vx), want = Math.atan2(S.y - p.y, S.x - p.x), mt = m.tr * dt;
      var df = want - va; df -= TAU * Math.round(df / TAU);
      if (df > mt) df = mt; else if (df < -mt) df = -mt;
      va += df;
      var v = Math.sqrt(p.vx * p.vx + p.vy * p.vy);
      if (v < m.max) { v += m.acc * dt; if (v > m.max) v = m.max; }
      p.vx = Math.cos(va) * v; p.vy = Math.sin(va) * v;
      if (m.grav) { grav(p.x, p.y); p.vx += gx * dt; p.vy += gy * dt; }
      p.x += p.vx * dt; p.y += p.vy * dt;
      var hd2 = segDist2(ox2, oy2, p.x - S.x, p.y - S.y);
      if (hd2 < m.hr * m.hr) {
        p.done = true; cost += m.dmg * C.hitW * disc;
        if (t < hitT) hitT = t;
        if (t < 0.55) hitD += m.dmg;
      } else {
        var hx = p.x - BX, hy = p.y - BY;
        if (hx * hx + hy * hy < BR * BR) p.done = true;
        else cost += m.dmg * 0.12 * dt * Math.max(0, 1 - Math.sqrt(hd2) / 500);
      }
    }
    var zs = C.zones;
    for (var z = 0; z < zs.length; z++) {
      var zn = zs[z];
      if (t > zn.left) continue;
      var zx = zn.x + zn.vx * t - S.x, zy = zn.y + zn.vy * t - S.y, zr = zn.r + me.r;
      if (zx * zx + zy * zy < zr * zr) cost += C.zoneDps * dt * C.hitW;
    }
    var ws = C.walls;
    for (var n = 0; n < ws.length; n++) {
      var wl = ws[n];
      if (t > wl.left) continue;
      var w1x = wl.x - S.x, w1y = wl.y - S.y;
      var wr = me.r + 5;
      if (segDist2(w1x, w1y, w1x + wl.dx, w1y + wl.dy) < wr * wr) cost += 3 * dt * C.hitW;
    }
    var wells = SH.wells;
    for (var wi = 0; wi < wells.length; wi++) {
      var we = wells[wi];
      if (t > we.left) continue;
      var vx = we.x + we.vx * t - S.x, vy = we.y + we.vy * t - S.y, vr = we.r + me.r + 6;
      if (vx * vx + vy * vy < vr * vr) { cost += 20; if (t < hitT) hitT = t; }
    }
    var F = C.flare;
    if (F && !flared) {
      var front = F.front0 + F.speed * (t - F.t0);
      if (t >= F.t0 && front > 0) {
        var fx = S.x - BX, fy = S.y - BY, fd = Math.sqrt(fx * fx + fy * fy) || 1;
        if (fd < F.reach + me.r && fd < front + me.r + F.speed * dt && fd > front - F.thick - me.r) {
          var fa = Math.atan2(fy, fx) - F.angle; fa -= TAU * Math.round(fa / TAU);
          if (Math.abs(fa) < F.half + me.r / fd) { cost += 10 * disc; flared = true; flareT = t; }
        }
      }
    }
    var J = SH.jets;
    if (J && t > J.t0 && t < J.t1) {
      var jx = S.x - BX, jy = S.y - BY;
      if (Math.abs(jx * J.uy - jy * J.ux) < J.w && Math.abs(jx * J.ux + jy * J.uy) < J.reach) cost += 1.2 * dt;
    }
    if (!gotPU) {
      var pu = C.pups;
      for (var u2 = 0; u2 < pu.length; u2++) {
        var pp = pu[u2];
        if (t < pp.arriving || t > pp.left) continue;
        var ux = pp.x + pp.vx * t - S.x, uy = pp.y + pp.vy * t - S.y, ur = pp.r + me.r;
        if (ux * ux + uy * uy < ur * ur) { cost -= 3.5 * disc; gotPU = true; }
      }
    }
    if (e) {
      enemyAt(t);
      var rx = S.x - qx, ry = S.y - qy, d = Math.sqrt(rx * rx + ry * ry) || 1;
      var minD = e.r + me.r + 30;
      if (d < minD && !C.ram) cost += 4 * C.bumpCost * dt * (minD - d) / 30;
      // running into each other hurts, the harder the faster
      var touch = e.r + me.r + 4;
      if (!bumped && segDist2(prx, pry, rx, ry) < touch * touch) {
        bumped = true;
        if (C.ram) cost -= 12 * disc;
        else cost += Math.min(6, 1 + hyp(rx - prx, ry - pry) / dt / 100) * C.bumpCost * C.hitW * disc;
      }
      prx = rx; pry = ry;
      if (d < C.eArea) cost += 3 * dt;
      var blk = blocked(qx, qy, S.x, S.y);
      if (!blk && C.ew.length) {
        var toMe = Math.atan2(ry, rx), m1 = 0, m2 = 0;
        for (var wn = 0; wn < C.ew.length; wn++) {
          var W = C.ew[wn];
          var gap = d - me.r - C.ewr[wn];
          if (gap > 150) continue;
          var rf = gap <= 0 ? 1 : 1 - gap / 150;
          var af = 1;
          if (W.half < 3) {
            var best = 9;
            for (var oi = 0; oi < W.off.length; oi++) {
              var er = toMe - e.angle - W.off[oi]; er -= TAU * Math.round(er / TAU); er = Math.abs(er);
              if (er < best) best = er;
            }
            best -= C.eTurn * Math.min(t, 0.8) * 0.6 + me.r / d + W.half + (W.homing ? 0.45 : 0.05);
            af = best <= 0 ? 1 : (best < 1.4 ? 0.45 * (1 - best / 1.4) + 0.08 : 0.08);
          }
          var val = C.ewv[wn] * hitProb(W, d, me.r, me.thrust) * rf * af;
          if (val > m1) { m2 = m1; m1 = val; } else if (val > m2) m2 = val;
        }
        cost += (m1 + 0.3 * m2) * C.kDef * dt * disc;
      }
      // a heavy shot fired from close up can't be dodged
      if (!blk && C.heavyW.length) {
        for (var hw = 0; hw < C.heavyW.length; hw++) {
          var G = C.heavyW[hw];
          if (d >= G.reach) continue;
          var ge = Math.atan2(ry, rx) - e.angle - G.w.off[0]; ge -= TAU * Math.round(ge / TAU);
          ge = Math.abs(ge) - G.half - me.r / d - C.eTurn * Math.min(t, 0.5) * 0.4;
          var gf = ge <= 0 ? 1 : (ge < 0.8 ? 1 - ge / 0.8 : 0);
          var rk = gf * Math.min(1, 1.35 - d / G.reach) * disc * G.w.dmg;
          if (rk > risk) risk = rk;
        }
      }
      if (!blk && C.mw.length) {
        var best1 = 0;
        for (var mn = 0; mn < C.mw.length; mn++) {
          var Q = C.mw[mn];
          var g2 = d - e.r - Q.range;
          if (g2 > 100) continue;
          var rf2 = g2 <= 0 ? 1 : 1 - g2 / 100;
          var af2 = 1;
          if (Q.half < 3) {
            var lx2 = -rx, ly2 = -ry;
            if (Q.speed > 0) { var ta = d / Q.sp; lx2 += (qvx - S.vx * Q.inh) * ta; ly2 += (qvy - S.vy * Q.inh) * ta; }
            var lead = Math.atan2(ly2, lx2), bb = 9;
            for (var o2 = 0; o2 < Q.off.length; o2++) {
              var er2 = lead - S.a - Q.off[o2]; er2 -= TAU * Math.round(er2 / TAU); er2 = Math.abs(er2);
              if (er2 < bb) bb = er2;
            }
            bb -= (e.r * 0.8 + Q.shard * 0.3) / d + Q.half + (Q.homing ? 0.25 : 0);
            af2 = bb <= 0 ? 1 : (bb < 1.6 ? 0.3 * (1 - bb / 1.6) : 0);
          }
          var v2 = C.mwv[mn] * hitProb(Q, d, e.r, C.eAcc) * rf2 * af2;
          if (v2 > best1) best1 = v2;
        }
        // a shot now is worth more than one planned for later
        cost -= best1 * C.kOff * dt * (t < 0.65 ? 1.35 : 0.75);
      }
      cost += Math.min(Math.abs(d - C.pref), 1500) * C.kRange * dt;
      if (k === NT - 1) cost += Math.min(Math.abs(d - C.pref), 1500) * C.kRange * 1.2;
    }
    px = S.x; py = S.y;
  }
  cost += risk * C.hitW * 0.45;
  for (var bi = 0; bi < st.length; bi++) {
    var qb = st[bi];
    if (qb.bR > 0 && qb.mds === stamp && qb.stamp !== stamp && qb.md < qb.bR * qb.bR) cost += qb.bD * C.hitW * (1 - Math.sqrt(qb.md) / qb.bR) * 1.1;
  }
  if (!collided) {
    var ddx = S.x - BX, ddy = S.y - BY, dd = Math.sqrt(ddx * ddx + ddy * ddy) || 1;
    var G2 = C.flare;
    if (G2 && G2.t0 > TS[NT - 1] && dd < G2.reach && Math.abs(norm(Math.atan2(ddy, ddx) - G2.angle)) < G2.half + me.r / dd) cost += 2.5;
    if (dd < SR + Math.sqrt(S.vx * S.vx + S.vy * S.vy) * 1.1) {
      var sx = S.x, sy = S.y, svx = S.vx, svy = S.vy, sa = S.a, tend = TS[NT - 1];
      if (!canEscape(1, tend)) {
        S.x = sx; S.y = sy; S.vx = svx; S.vy = svy; S.a = sa;
        if (!canEscape(-0.6, tend)) cost += C.crashCost * 0.45;
        else cost += 2;
      }
      cost += Math.max(0, (BR + 140 - dd)) * 0.012;
    }
  }
  c.cost = cost; c.hitT = hitT; c.hitD = hitD; c.crash = crash; c.flare = flareT;
  return cost;
}

// ---------- ability logic ----------
function canPay(w, me) { return me.energy >= w.cost - 0.001; }

function pointDefenseTarget(view, me, w) {
  var range = w.range, lst = view.shots;
  var c = Math.cos(me.angle), s = Math.sin(me.angle);
  var isBeam = w.type === 'beam';
  var anyShot = isBeam || w.a.destroysProjectiles || w.a.flak;
  for (var i = 0; i < lst.length; i++) {
    var o = lst[i];
    if (o.mine || (!o.shootable && !anyShot)) continue;
    var dx = o.x - me.x, dy = o.y - me.y, d = hyp(dx, dy);
    if (d > Math.min(range, 500) || d < 1) continue;
    var closing = -(dx * (o.vx - me.vx) + dy * (o.vy - me.vy)) / d;
    if (closing <= 0 && !o.homing) continue;
    if (o.damage < 2 && !o.homing) continue;
    var t = isBeam ? 0 : d / (w.sp + Math.max(0, closing));
    var rx = dx + (o.vx - me.vx * w.inh) * t, ry = dy + (o.vy - me.vy * w.inh) * t;
    var along = rx * c + ry * s, perp = Math.abs(ry * c - rx * s);
    if (along > 0 && perp < o.r + 4) return o;
  }
  var dr = view.drones;
  for (var j = 0; j < dr.length; j++) {
    var q = dr[j];
    if (q.mine || q.on) continue;
    var ex = q.x - me.x, ey = q.y - me.y, ed = hyp(ex, ey);
    if (ed > Math.min(range, 450)) continue;
    var tt = isBeam ? 0 : ed / w.sp;
    var ux = ex + (q.vx - me.vx * w.inh) * tt, uy = ey + (q.vy - me.vy * w.inh) * tt;
    if (ux * c + uy * s > 0 && Math.abs(uy * c - ux * s) < q.r + 4) return q;
  }
  return null;
}

function incoming(view, me, radius, tmax) {
  var n = 0, dmg = 0, energyN = 0;
  for (var i = 0; i < view.shots.length; i++) {
    var o = view.shots[i];
    if (o.mine) continue;
    var dx = o.x - me.x, dy = o.y - me.y;
    var vx = o.vx - me.vx, vy = o.vy - me.vy, vv = vx * vx + vy * vy;
    var tc = vv > 1 ? clamp(-(dx * vx + dy * vy) / vv, 0, tmax) : 0;
    var d = hyp(dx, dy);
    if (d > radius) continue;
    var cd = hyp(dx + vx * tc, dy + vy * tc);
    if (cd < me.r + o.r + 8 || (o.homing && d < me.r + 120)) { n++; dmg += Math.max(1, o.damage); if (!o.gravity) energyN++; }
  }
  return { n: n, dmg: dmg, energy: energyN };
}

function beamAligned(w, me, e, ang) {
  var t = w.charge > 0 && !w.a.firesOnRelease ? Math.max(0, num(me.charging, w.charge)) : 0;
  enemyAt(t + 0.03);
  var mx = me.x + me.vx * (t + 0.03), my = me.y + me.vy * (t + 0.03);
  var dx = qx - mx, dy = qy - my, d = hyp(dx, dy) || 1;
  if (d - e.r * 0.6 > w.range + me.r * 0.5) return false;
  if (blocked(mx, my, qx, qy)) return false;
  if (w.a.autoAim) return true;
  var err = Math.abs(norm(Math.atan2(dy, dx) - ang));
  var tol = Math.atan(e.r * 0.85 / d) + w.half * 0.85;
  return err <= tol;
}

// energy that the weapon in `slot` should leave for a shield in the other one
function keepForShield(slot) {
  var sh = MA[1 - slot], w = MA[slot], me = C.me, e = C.e;
  if (sh.type !== 'shield' || !e || me.shield > 0.4) return 0;
  var d = hyp(e.x - me.x, e.y - me.y), dur = num(sh.a.duration, 1.5), pot = 0;
  for (var i = 0; i < 2; i++) {
    var ew = EA[i];
    if (!ew.weapon || d > ew.range + 150) continue;
    var v = ew.type === 'channel' ? Math.min(dur, e.energy / Math.max(1, ew.drain - ew.regen)) * ew.dps
      : Math.min(Math.floor((e.energy + ew.regen) / Math.max(0.1, ew.cost)), ew.rate * dur) * ew.dmg;
    if (v > pot) pot = v;
  }
  if (pot < Math.min(5, me.crew)) return 0;
  if (Math.floor(me.energy / Math.max(0.1, w.cost)) * w.dmg >= e.crew + 1) return 0;
  return sh.cost;
}

function decide(slot) {
  var w = MA[slot], other = MA[1 - slot], me = C.me, e = C.e, view = C.view, a = w.a, t = w.type;
  if (t === 'none') return false;
  var ready = slot === 0 ? me.ready.primary : me.ready.secondary;
  var real = C.real;
  var d = e ? hyp(e.x - me.x, e.y - me.y) : 1e9;
  var full = me.energy > w.emax * 0.85;
  var protectedE = e && (e.shield > 0.25 || e.invulnerable > 0.25);
  var best = C.best;
  var danger = best.hitT < 0.3 && best.hitD > 0 && best.crash > 0.35;

  // hidden: don't give ourselves away for a poor shot
  if (w.weapon && me.cloak > 0 && !(me.charged > 0)) {
    if (!e || !real) return false;
    var lim = w.range * (num(other.a.firstShotMultiplier, 1) > 1 ? 0.55 : 0.45);
    if (me.cloak > 0.4 && d > lim) return false;
  }

  if (t === 'projectile') {
    if (a.burstOnRelease) return burstLogic(slot);
    var reserve = 0;
    if (other.type === 'shield') reserve = keepForShield(slot);
    if (other.type === 'blink' && C.eThreat > 0) reserve = other.cost * 0.7;
    if (other.weapon && other.cost > w.cost * 2.5 && other.homing && d > 180) reserve = other.cost * 0.9;
    if (e && e.crew <= w.dmg * 1.5) reserve = 0;
    if (w.orbit) {
      var cnt = 0;
      for (var i = 0; i < view.shots.length; i++) { var s = view.shots[i]; if (s.mine && Math.abs(s.r - w.rad) < 1) cnt++; }
      var max = a.maxActive || 6;
      return cnt < max && canPay(w, me) && (full || me.energy - w.cost >= reserve) && d < 1500;
    }
    if (a.holdCharge) return chargeLogic(slot);
    if (!canPay(w, me)) return false;
    var maxOut = a.maxActive || 0;
    if (maxOut) {
      var out = 0;
      for (var j = 0; j < view.shots.length; j++) { var sh = view.shots[j]; if (sh.mine && Math.abs(sh.r - w.rad) < 0.6) out++; }
      if (out >= maxOut) return false;
    }
    if (w.mine) {
      if (!e || d > 650) return false;
      var back = Math.abs(norm(Math.atan2(e.y - me.y, e.x - me.x) - me.angle));
      var closing = -((e.x - me.x) * (e.vx - me.vx) + (e.y - me.y) * (e.vy - me.vy)) / (d || 1);
      return (full || (me.energy - w.cost >= reserve && (back > 1.8 || closing > 120 || d < 300)));
    }
    var pd = !w.spawn && pointDefenseTarget(view, me, w);
    if (pd && me.energy - w.cost >= reserve * 0.3 && w.cost <= 3) return true;
    if (w.spawn) {
      if (!e || d > w.range) return !!a.flakAtHome && !ST.keys[slot] && incoming(view, me, num(a.flakAtHome, 80) + me.r, 0.3).n > 0;
      if (!real && !full) return false;
      if (protectedE && !full) return false;
      if (a.explode && a.explode.hurtsOwner && d < w.blast + me.r + e.r) return false;
      return me.energy - w.cost >= reserve || full;
    }
    if (!e) return false;
    if (!real && !(w.cost <= 1 && full)) return false;
    if (protectedE && !full) return false;
    if (a.explode && a.explode.hurtsOwner && d < w.blast + me.r + 10) return false;
    if (d > w.range + 250) return false;
    if (w.spiral && d < w.range * 0.6) return me.energy - w.cost >= reserve || full;
    // expensive missiles are wasted from far away
    if (w.homing && w.cost > w.regen * 1.5 && d > Math.min(w.range * 0.8, full ? 700 : 500)) return false;
    var fa = a.aimsItself ? Math.atan2(e.y - me.y, e.x - me.x) - w.off[0] : C.fireAng;
    var res = testShot(w, me, e, fa, C.nearRocks);
    var cheap = w.cost <= w.regen * 0.6;
    var slack = cheap ? (full ? e.r * 1.2 + 10 : (me.energy > w.emax * 0.5 ? e.r * 0.5 : 3)) : (full ? 12 : 1);
    if (me.cloak > 0) slack = 0;
    if (res.miss > slack) return false;
    if (!w.homing && !full && w.dmg < 8 && hitProb(w, d, e.r, C.eAcc) < (cheap ? 0.2 : 0.3)) return false;
    if (w.homing && !full && d > w.range * 0.8) return false;
    if (me.energy - w.cost < reserve && !(e.crew <= w.dmg)) return false;
    return true;
  }

  if (t === 'beam') {
    var pdB = pointDefenseTarget(view, me, w);
    if (a.firesOnRelease && w.charge > 0) {
      if (me.charging === null) {
        if (!e || d > w.range + 250) return false;
        return me.energy >= w.cost * 0.9;
      }
      if (me.charging <= 0.001) {
        if (e && !protectedE && beamAligned(w, me, e, C.fireAng)) return false;
        return true;
      }
      return !!e && d < w.range + 500;
    }
    if (!canPay(w, me)) return false;
    if (a.autoAim) {
      if (e && d - e.r <= w.range && !protectedE) return me.energy - w.cost >= keepForShield(slot);
      var inc = incoming(view, me, w.range, 0.5);
      return inc.n > 0;
    }
    if (pdB && (pdB.damage >= 3 || pdB.crew !== undefined) && w.cost <= me.energy * 0.6) return true;
    if (!e || protectedE) return false;
    if (a.scalesWithEnergy && me.energy < w.emax * 0.7 && e.crew > num(a.damage, 1) * me.energy / Math.max(0.5, w.cost)) return false;
    if (!real && w.cost > 2) return false;
    if (!beamAligned(w, me, e, C.fireAng)) return false;
    var resB = keepForShield(slot);
    if (e.crew <= w.dmg * 2) resB = 0;
    return me.energy - w.cost >= resB;
  }

  if (t === 'channel') {
    if (slot === 1 && MA[0].type === 'channel' && C.want[0]) return false;
    var on = ST.keys[slot];
    if (a.trail) {
      if (!e || d > 700) return false;
      var beh = Math.abs(norm(Math.atan2(e.y - me.y, e.x - me.x) - Math.atan2(me.vy, me.vx)));
      return beh > 1.6 && me.energy > 1;
    }
    if (!e) return false;
    if (d - e.r > w.range) return false;
    if (blocked(me.x, me.y, e.x, e.y)) return false;
    if (w.dps > 0) {
      if (protectedE) return false;
      var err = Math.abs(norm(Math.atan2(e.y + e.vy * 0.05 - me.y - me.vy * 0.05, e.x + e.vx * 0.05 - me.x - me.vx * 0.05) - C.fireAng));
      var tol = w.half + Math.atan(e.r / (d || 1)) * 0.95;
      return err < tol + 0.02 && me.energy > 0.3 && (on || me.energy > 1.5);
    }
    var intoBody = blockedNear(me, e, 60);
    if (intoBody && me.energy > 1) return true;
    if (other.weapon && other.range < d - 40 && me.energy > w.emax * 0.5) return true;
    return me.energy > w.emax * (on ? 0.4 : 0.75) && d < w.range;
  }

  if (!canPay(w, me) || (!ready && t !== 'transform')) return false;

  if (t === 'shield') {
    if (me.shield > 0 || me.invulnerable > 0.15) return false;
    if (danger && (best.hitD >= 2 || me.crew <= 5 || full || w.cost <= 7)) return true;
    if (best.flare < 0.25) return true;
    if (C.beamDanger) return true;
    for (var q = 0; q < view.drones.length; q++) {
      var dn = view.drones[q];
      if (!dn.mine && !dn.on && (dn.type === 'boarder' || dn.type === 'limpet' || dn.type === 'swarmer') && hyp(dn.x - me.x, dn.y - me.y) < me.r + 45) return true;
    }
    if (e && real) {
      var dur = num(a.duration, 1.5);
      for (var n = 0; n < 2; n++) {
        var ew = EA[n];
        if (!ew.weapon || (ew.type !== 'beam' && ew.type !== 'channel' && !(ew.speed > 700 && d < 250))) continue;
        if (ew.charge > 0) continue;
        if (d - me.r > ew.range + 15) continue;
        var er = Math.abs(norm(Math.atan2(me.y - e.y, me.x - e.x) - e.angle));
        var tl = Math.atan(me.r / (d || 1)) + ew.half + 0.1;
        if (er > tl && !ew.a.autoAim) continue;
        var exp = ew.type === 'channel' ? Math.min(dur, e.energy / Math.max(1, ew.drain - ew.regen)) * ew.dps
          : Math.min(Math.floor((e.energy + ew.regen * dur) / Math.max(0.1, ew.cost)), ew.rate * dur) * ew.dmg;
        var hurt = ST.recentHit > 0 || (ew.dmg >= 3 && e.energy >= ew.cost) || me.crew <= ew.dmg;
        if (e.energy >= ew.cost && exp >= Math.min(5, me.crew) && (hurt || d < ew.range * 0.8)) return true;
      }
    }
    return false;
  }

  if (t === 'area') {
    var R = num(a.radius, 160);
    var inc2 = incoming(view, me, R + 20, 0.3);
    if (a.destroysEnergyProjectiles && inc2.energy > 0 && (inc2.dmg >= 2 || me.crew <= 4 || full)) return true;
    if ((a.subvert || num(a.push, 300) >= 250) && inc2.dmg >= 3) return true;
    for (var p = 0; p < view.drones.length; p++) {
      var dr = view.drones[p];
      if (!dr.mine && !dr.on && dr.type !== 'fighter' && hyp(dr.x - me.x, dr.y - me.y) < R * 0.8 && (a.subvert || me.energy > w.emax * 0.5)) return true;
    }
    if (a.throwsKnives) {
      var kn = 0;
      for (var s2 = 0; s2 < view.shots.length; s2++) { var so = view.shots[s2]; if (so.mine && hyp(so.x - me.x, so.y - me.y) < me.r + 150) kn++; }
      if (kn >= 3 && e && d < 900) return true;
    }
    if (e && d - e.r < R) {
      if (a.status) return true;
      var out2 = Math.abs(norm(Math.atan2(e.y - me.y, e.x - me.x) - Math.atan2(BY - e.y, BX - e.x)));
      if (num(a.push, 300) > 100 && out2 < 0.7 && hyp(e.x - BX, e.y - BY) < BR + 260) return true;
    }
    return false;
  }

  if (t === 'blink') {
    var dist = num(a.distance, 300);
    var nx = me.x + Math.cos(me.angle) * dist, ny = me.y + Math.sin(me.angle) * dist;
    var pathBody = segDist2(me.x - BX, me.y - BY, nx - BX, ny - BY);
    var safe = hyp(nx - BX, ny - BY) > BR + me.r + 90 && !(num(a.pathDamage, 0) > 0 && pathBody < (BR + me.r) * (BR + me.r));
    if (safe) {
      var fx = nx + me.vx * 0.8, fy = ny + me.vy * 0.8;
      if (segDist2(nx - BX, ny - BY, fx - BX, fy - BY) < (BR + me.r + 30) * (BR + me.r + 30)) safe = false;
      for (var rr = 0; rr < view.rocks.length && safe; rr++) { var rk = view.rocks[rr]; if (hyp(rk.x - nx, rk.y - ny) < rk.r + me.r + 30) safe = false; }
    }
    if (!safe) return false;
    if (best.crash < 0.7) return true;
    if (best.hitT < 0.35 && (best.hitD >= 2 || me.crew <= 4)) return true;
    if (!e) return false;
    if (C.beamDanger) return true;
    if (num(a.pathDamage, 0) > 0 && !protectedE && segDist2(me.x - e.x, me.y - e.y, nx - e.x, ny - e.y) < (e.r + me.r * 0.5) * (e.r + me.r * 0.5)) return true;
    var wp = other;
    if (wp.weapon && me.energy >= w.cost + wp.cost && !protectedE) {
      var nd = hyp(e.x - nx, e.y - ny);
      var nerr = Math.abs(norm(Math.atan2(e.y - ny, e.x - nx) - me.angle));
      var good = nd - e.r < wp.range * 0.95 && nerr < wp.half + Math.atan(e.r / (nd || 1)) && nd > me.r + e.r + 30;
      var already = d - e.r < wp.range && Math.abs(norm(Math.atan2(e.y - me.y, e.x - me.x) - me.angle)) < wp.half + Math.atan(e.r / (d || 1));
      if (good && !already && (e.energy < EA[0].cost || full || e.crew <= wp.dmg || me.energy > w.emax * 0.75)) return true;
    }
    if (C.eThreat > 0 && e.energy >= EA[0].cost && me.energy < other.cost && d < EA[0].range + 40 && me.energy >= w.cost + 2) {
      var aimed = Math.abs(norm(Math.atan2(me.y - e.y, me.x - e.x) - e.angle)) < EA[0].half + 0.25;
      if (aimed && hyp(e.x - nx, e.y - ny) > EA[0].range + 40) return true;
    }
    return false;
  }

  if (t === 'teleport') {
    if (ST.keys[slot] || view.time - ST.lastTele < 2) return false;
    var spool = num(a.spoolTime, 0.5), go = false;
    if (best.crash < 1.4 && best.crash > spool * 0.8) go = true;
    else if (best.hitT < 1.2 && best.hitT > spool * 0.9 && best.hitD >= 3) go = true;
    else if (e) {
      if (a.destination === 'behindEnemy') {
        var cst = other.weapon ? other.cost : 0;
        var lined = other.weapon && d - e.r < other.range && Math.abs(norm(Math.atan2(e.y - me.y, e.x - me.x) - me.angle)) < 0.3;
        var bd = num(a.behindDistance, 220);
        var lx = e.x - Math.cos(e.angle) * bd, ly = e.y - Math.sin(e.angle) * bd;
        go = !lined && me.energy >= w.cost + cst && d > 220 && !protectedE && hyp(lx - BX, ly - BY) > BR + 150 && Math.abs(norm(e.angle - me.angle)) < 1.8;
      } else go = d < 300 && C.eThreat > 0 && (me.crew < e.crew || (other.weapon && me.energy < w.cost + other.cost));
    }
    if (go) ST.lastTele = view.time;
    return go;
  }

  if (t === 'rewind') {
    if (best.crash < 0.4) return true;
    return best.hitT < 0.2 && best.hitD >= 3;
  }

  if (t === 'summon') {
    var kind = a.drone || 'fighter', mine = 0;
    for (var u = 0; u < view.drones.length; u++) { var m = view.drones[u]; if (m.mine && m.type === kind) mine++; }
    var mx = num(a.maxActive, 4);
    if (mx && mine >= mx) return false;
    if (a.crewFromShip && me.crew <= num(a.droneCrew, 2) * num(a.count, 1) + 4) return false;
    if (kind === 'decoy') return C.th.hm.length > 0 || (full && d < 800);
    var keep = (other.type === 'shield') ? other.cost : 0;
    if (!e && !full) return false;
    if ((kind === 'boarder' || kind === 'leech' || kind === 'swarmer' || kind === 'limpet') && d > 1300 && !full) return false;
    return me.energy - w.cost >= keep || full;
  }

  if (t === 'buff') {
    if (me.buff > 0) return false;
    if (a.zeroVelocity) return best.crash < 0.5;
    if (a.ignoreGravity && (best.crash < 1 || hyp(me.x - BX, me.y - BY) < BR + 90)) return true;
    if (num(a.ramDamage, 0) > 0 || num(a.kamikaze, 0) > 0) {
      if (!e) return false;
      var fe = Math.abs(norm(Math.atan2(e.y - me.y, e.x - me.x) - me.angle));
      if (num(a.ramDamage, 0) > 0 && d < 300 && fe < 0.6) return true;
      if (num(a.kamikaze, 0) > 0 && d < 150 && me.crew <= 3) return true;
    }
    if (num(a.evadeChance, 0) > 0) return C.beamDanger || (best.hitT < 0.5) || (e && C.eThreat > 0 && d < EA[0].range + 50 && e.energy >= EA[0].cost);
    if (num(a.damageMultiplier, 1) > 1) return !!e && d < other.range && me.energy >= w.cost + other.cost;
    return C.buffGain;
  }

  if (t === 'cloak') {
    if (me.cloak > 0 || !e || ST.keys[slot]) return false;
    var need = other.weapon ? other.cost : 0;
    var aimedAt = d < EA[0].range + 100 && Math.abs(norm(Math.atan2(me.y - e.y, me.x - e.x) - e.angle)) < EA[0].half + 0.35;
    if (num(a.firstShotMultiplier, 1) > 1) {
      var ready2 = other.weapon && d - e.r < other.range * 0.55 && Math.abs(norm(Math.atan2(e.y - me.y, e.x - me.x) - me.angle)) < 0.25;
      return me.energy >= w.cost + need && d < 1000 && !ready2;
    }
    if (C.th.hm.length > 0) return true;
    if (C.eThreat <= 0) return false;
    if (best.hitT < 0.6 && best.hitD > 0) return true;
    return aimedAt && (me.energy - w.cost < need * 2 || me.crew < e.crew);
  }

  if (t === 'maneuver') {
    var rot = rad(num(a.rotate, 180)), mode = a.velocity || 'keep';
    var vx = me.vx, vy = me.vy;
    if (mode === 'stop') { vx = 0; vy = 0; }
    else if (mode === 'reverse') { vx = -vx; vy = -vy; }
    else if (mode === 'rotate') { var cr = Math.cos(rot), sr = Math.sin(rot); vx = me.vx * cr - me.vy * sr; vy = me.vx * sr + me.vy * cr; }
    var sim = function (ux, uy) {
      var x = me.x, y = me.y;
      for (var k = 0; k < 12; k++) { grav(x, y); ux += gx * 0.1; uy += gy * 0.1; x += ux * 0.1; y += uy * 0.1; if (hyp(x - BX, y - BY) < BR + me.r + 15) return false; }
      return true;
    };
    if (best.crash < 0.6 && mode !== 'keep' && sim(vx, vy)) return true;
    if (e && other.weapon && other.half < 1.5 && me.energy >= w.cost + other.cost && d - e.r < other.range) {
      var toE = Math.atan2(e.y - me.y, e.x - me.x);
      var bef = Math.abs(norm(toE - me.angle - other.off[0])), aft = Math.abs(norm(toE - me.angle - rot - other.off[0]));
      if (bef > 1.3 && aft < other.half + 0.35 && (mode === 'keep' || sim(vx, vy))) return true;
    }
    if (best.hitT < 0.3 && best.hitD >= 2 && mode !== 'keep' && sim(vx, vy)) return true;
    return false;
  }

  if (t === 'transform') {
    if (ST.keys[slot]) return false;
    if (view.time - ST.lastSwitch < 2.5 || !e) return false;
    var dm = num(a.damageMultiplier, 1), lm = num(a.lifetimeMultiplier, 1);
    var mobi = num(a.thrustMultiplier, 1) * num(a.maxSpeedMultiplier, 1) * Math.sqrt(num(a.turnMultiplier, 1));
    var base = other.range / (me.mode === 1 ? lm : 1);
    var wantMode;
    if (mobi < 0.95) wantMode = (d < base * lm + 200 && (dm > 1 || lm > 1 || a.sideShield)) ? 1 : 0;
    else if (mobi > 1.05) wantMode = (dm >= 1 && lm >= 1) ? 1 : (d > base + 250 ? 1 : 0);
    else wantMode = (dm > 1 || lm > 1 || a.sideShield) ? 1 : 0;
    if (wantMode !== me.mode && me.energy >= w.cost + (other.weapon ? other.cost : 0)) { ST.lastSwitch = view.time; return true; }
    return false;
  }

  if (t === 'improbability') {
    if (best.hitT < 0.5 && best.hitD > 0) return true;
    return !!e && (me.energy > w.emax * 0.8 || (d < 500 && me.energy >= w.cost + (other.weapon ? other.cost * 2 : 0)));
  }
  return false;
}

function blockedNear(me, e, pad) {
  var dx = e.x - me.x, dy = e.y - me.y, L = dx * dx + dy * dy;
  if (L <= 0) return false;
  var u = ((BX - me.x) * dx + (BY - me.y) * dy) / L;
  if (u <= 0.3 || u >= 1) return false;
  var cx = me.x + dx * u - BX, cy = me.y + dy * u - BY;
  return cx * cx + cy * cy < (BR + pad) * (BR + pad);
}

function chargeLogic(slot) {
  var w = MA[slot], me = C.me, e = C.e, a = w.a, hc = a.holdCharge;
  var maxT = num(hc.maxTime, 1);
  if (!has(me.charged)) {
    if (!e) return false;
    var d = hyp(e.x - me.x, e.y - me.y);
    return canPay(w, me) && d < w.range + 300 && me.energy >= w.cost + num(hc.drainPerSecond, 0) * maxT * 0.6;
  }
  if (me.energy < 0.3 || me.charged > maxT + 4) return false;
  if (!e) return true;
  var res = testShot(w, me, e, C.fireAng, C.nearRocks);
  var protectedE = e.shield > 0.25 || e.invulnerable > 0.25;
  if (!protectedE && res.miss <= 2 && (me.charged >= maxT * 0.8 || me.energy < 1 || (me.charged >= maxT * 0.35 && res.t < 0.3))) return false;
  if (me.charged > maxT + 2 && res.miss < e.r) return false;
  return true;
}

function burstLogic(slot) {
  var w = MA[slot], me = C.me, e = C.e, view = C.view;
  if (ST.burst[slot]) {
    var shot = null;
    for (var i = 0; i < view.shots.length; i++) {
      var s = view.shots[i];
      if (s.mine && Math.abs(s.r - w.rad) < 0.7 && (!shot || num(s.left, 99) > num(shot.left, 99))) shot = s;
    }
    if (!shot) { ST.burst[slot] = false; return false; }
    if (!e) return true;
    var reach = w.a.burst ? w.shard * 0.6 : w.blast * 0.8;
    var x = shot.x, y = shot.y, vx = shot.vx, vy = shot.vy, now = hyp(x - e.x, y - e.y), min = now, mt = 0;
    var left = num(shot.left, 2);
    for (var k = 1; k <= 20; k++) {
      var t = k * 0.05;
      if (t > left) break;
      if (w.a.gravity) { grav(x, y); vx += gx * 0.05; vy += gy * 0.05; }
      x += vx * 0.05; y += vy * 0.05;
      enemyAt(t);
      var dd = hyp(x - qx, y - qy);
      if (dd < min) { min = dd; mt = t; }
    }
    if (min < e.r + w.rad - 2) return true;
    var release = false;
    if (now < e.r + reach && mt < 0.08) release = true;
    else if (w.a.zone || w.a.well) release = now < e.r + reach * 0.7;
    if (release) { ST.burst[slot] = false; return false; }
    return true;
  }
  if (ST.keys[slot]) return false;
  if (!e || !C.real || !canPay(w, me)) return false;
  var d = hyp(e.x - me.x, e.y - me.y);
  if (d > w.range) return false;
  var full = me.energy > w.emax * 0.8;
  var res = testShot(w, me, e, C.fireAng, C.nearRocks);
  var reach2 = w.a.burst ? w.shard * 0.5 : w.blast * 0.7;
  if (res.miss < (full ? reach2 * 1.6 : reach2) && (full || hitProb(w, d, e.r, C.eAcc) > 0.25)) { ST.burst[slot] = true; return true; }
  return false;
}

// ---------- main ----------
function run(view) {
  var me = view.me, e = view.enemy, b = view.body, time = view.time;
  // if the last decision never finished, do less from now on
  if (ST.busy) ST.heavy++;
  ST.busy = true;
  BX = b.x; BY = b.y; BR = b.r; GM = b.gm; SR = BR * SLR;
  var real = !!e;
  if (e) {
    var p = ST.prevE;
    if (p && time - p.t < 0.15) {
      var dt = time - p.t || 0.1;
      grav(p.x, p.y);
      var pm = diveMult(p.x, p.y, p.vx, p.vy);
      var ax = (e.vx - p.vx) / dt - gx * pm, ay = (e.vy - p.vy) / dt - gy * pm;
      var am = hyp(ax, ay), lim = (e.thrust || 200) * 2;
      if (am < (e.thrust || 200) * 7) {
        if (am > lim) { ax *= lim / am; ay *= lim / am; }
        ST.eax = ST.eax * 0.5 + ax * 0.5; ST.eay = ST.eay * 0.5 + ay * 0.5;
      }
    } else { ST.eax = 0; ST.eay = 0; }
    ST.prevE = { x: e.x, y: e.y, vx: e.vx, vy: e.vy, t: time };
    ST.lastE = e; ST.lastSeen = time;
  } else {
    var hasCloak = EA[0].type === 'cloak' || EA[1].type === 'cloak';
    if (hasCloak && ST.lastE && time - ST.lastSeen < 8) {
      var L = ST.lastE, g = time - ST.lastSeen;
      e = {};
      for (var key in L) e[key] = L[key];
      e.x = L.x + L.vx * Math.min(g, 2); e.y = L.y + L.vy * Math.min(g, 2);
      ST.eax = 0; ST.eay = 0;
    }
  }
  if (e) predictEnemy(e);

  var lm = 1, dm = 1;
  for (var mi = 0; mi < 2; mi++) {
    if (MA[mi].type === 'transform' && me.mode === 1) { lm = num(MA[mi].a.lifetimeMultiplier, 1); dm = num(MA[mi].a.damageMultiplier, 1); }
  }
  if (ST.baseLife === undefined) ST.baseLife = [[MA[0].life, MA[0].range, MA[0].dmg], [MA[1].life, MA[1].range, MA[1].dmg]];
  for (var bi = 0; bi < 2; bi++) {
    var bw = MA[bi];
    if (bw.type === 'projectile') { bw.life = ST.baseLife[bi][0] * lm; bw.range = ST.baseLife[bi][1] * lm; }
    bw.dmg = ST.baseLife[bi][2] * dm;
  }

  ST.recentHit = Math.max(0, ST.recentHit - 0.1);
  if (ST.crew !== null && me.crew < ST.crew) ST.recentHit = 1;
  ST.crew = me.crew;
  if (view.enemy) {
    if (ST.ecrew !== null && view.enemy.crew < ST.ecrew) ST.lastDealt = time;
    ST.ecrew = view.enemy.crew;
  }

  // ship parameters for the simulation
  SH.tr = me.frozen > 0 ? 0 : me.turnRate; SH.th = me.shutdown > 0 ? 0 : me.thrust; SH.ms = me.maxSpeed; SH.r = me.r;
  SH.th2 = SH.th; SH.ms2 = SH.ms; SH.bEnd = 99;
  SH.ig = false;
  var buffSlot = -1;
  for (var ai = 0; ai < 2; ai++) {
    if (MA[ai].type !== 'buff') continue;
    var ba = MA[ai].a;
    var mobile = num(ba.thrustMultiplier, 1) > 1 || num(ba.maxSpeedMultiplier, 1) > 1 || num(ba.turnMultiplier, 1) > 1;
    if (me.buff > 0) {
      if (ba.ignoreGravity) SH.ig = true;
      SH.bEnd = me.buff; SH.th2 = SH.th / num(ba.thrustMultiplier, 1); SH.ms2 = SH.ms / num(ba.maxSpeedMultiplier, 1);
    } else if (mobile && me.energy >= MA[ai].cost && (ai === 0 ? me.ready.primary : me.ready.secondary) && me.shutdown <= 0) buffSlot = ai;
  }
  var wellList = view.wells;
  if (wellList.length > 3) {
    wellList = wellList.slice().sort(function (p1, p2) { return hyp(p1.x - me.x, p1.y - me.y) - hyp(p2.x - me.x, p2.y - me.y); });
    wellList.length = 3;
  }
  SH.wells = wellList;
  SH.jets = null;
  var flare = null;
  for (var hz = 0; hz < view.hazards.length; hz++) {
    var h = view.hazards[hz];
    if (h.type === 'flare' && M.flares) {
      flare = { angle: h.angle, half: rad(M.flares.spreadDegrees) / 2 + 0.05, reach: M.flares.reach, speed: M.flares.speed, thick: M.flares.thickness,
        t0: h.phase === 'warning' ? h.left : 0, front0: h.phase === 'warning' ? 0 : h.front };
    } else if (h.type === 'jets' && M.jets) {
      var jt0 = h.phase === 'warning' ? h.left : 0, jt1 = h.phase === 'warning' ? h.left + M.jets.duration : h.left;
      SH.jets = { ux: Math.cos(h.angle), uy: Math.sin(h.angle), w: M.jets.width / 2 + me.r, reach: M.jets.reach, push: M.jets.push, t0: jt0, t1: jt1, dur: M.jets.duration };
    }
  }

  var th = buildThreats(view, me, e);

  // only what is near enough to matter
  var walls = [], zones = [], pups = [];
  for (var wq = 0; wq < view.walls.length; wq++) {
    var wl = view.walls[wq], wx0 = wl.x - me.x, wy0 = wl.y - me.y;
    var wd2 = segDist2(wx0, wy0, wx0 + wl.dx, wy0 + wl.dy);
    if (wd2 < 450 * 450) walls.push({ x: wl.x, y: wl.y, dx: wl.dx, dy: wl.dy, left: wl.left, d2: wd2 });
  }
  if (walls.length > 14) { walls.sort(function (p1, p2) { return p1.d2 - p2.d2; }); walls.length = 14; }
  for (var zq = 0; zq < view.zones.length && zones.length < 8; zq++) {
    var zz = view.zones[zq];
    if (!zz.mine && hyp(zz.x - me.x, zz.y - me.y) < zz.r + 700) zones.push(zz);
  }
  for (var uq = 0; uq < view.powerUps.length && pups.length < 3; uq++) {
    var pu = view.powerUps[uq];
    if (hyp(pu.x - me.x, pu.y - me.y) < 800) pups.push(pu);
  }

  var d = e ? hyp(e.x - me.x, e.y - me.y) : 1e9;
  var closeV = e ? -((e.x - me.x) * (e.vx - me.vx) + (e.y - me.y) * (e.vy - me.vy)) / (d || 1) : 0;
  var eAcc = e ? (e.thrust || ENS.thrust) : 0;
  var ew = [], ewv = [], ewr = [], mw = [], mwv = [], heavyW = [];
  var eThreat = 0, beamDanger = false, eArea = 0;
  var charging = null;
  for (var cq = 0; cq < 2; cq++) {
    if ((MA[cq].a.holdCharge && has(me.charged)) || (MA[cq].type === 'beam' && MA[cq].charge > 0 && has(me.charging) && MA[cq].half < 3)) charging = MA[cq];
  }
  if (e) {
    for (var i = 0; i < 2; i++) {
      if (EA[i].type === 'area' && EA[i].a.status && e.energy >= EA[i].cost) eArea = Math.max(eArea, num(EA[i].a.radius, 160) + me.r);
      var E = EA[i];
      if (E.type === 'projectile' && !E.spawn && !E.mine && !E.orbit && E.half < 3 && E.dmg >= Math.max(3, Math.min(4, me.crew * 0.3)) && e.energy >= E.cost && me.shield <= 0.3 && me.cloak <= 0.3) {
        heavyW.push({ w: E, reach: E.homing ? 320 : Math.min(E.range, E.sp * 0.32 + 60), half: E.half + (E.homing ? 0.5 : 0.1) });
      }
      if (EA[i].weapon && !EA[i].mine) {
        var val = burstDps(EA[i], e.energy);
        if (EA[i].type === 'beam' && EA[i].charge > 0 && real && has(e.charging)) {
          val = Math.max(val, EA[i].dmg * 3);
          var aerrB = Math.abs(norm(Math.atan2(me.y - e.y, me.x - e.x) - e.angle));
          if (e.charging < 0.15 && d - me.r < EA[i].range && (EA[i].a.autoAim || aerrB < Math.atan(me.r / (d || 1)) + EA[i].half + 0.1)) beamDanger = true;
        }
        if (e.shutdown > 0) val *= 0.2;
        eThreat = Math.max(eThreat, val);
        if (me.cloak > 0.3) val *= 0.15;
        ew.push(EA[i]); ewv.push(val);
        ewr.push(EA[i].range + (EA[i].type === 'projectile' && !EA[i].spawn ? clamp(closeV, -100, 400) * EA[i].inh * Math.min(EA[i].life || 2, 2) * 0.6 : 0));
      }
      if (MA[i].weapon && !MA[i].mine) {
        var mv = burstDps(MA[i], me.energy);
        if (MA[i] === charging) mv = Math.max(mv, MA[i].dmg * 2);
        if (e.shield > 0.6 || e.invulnerable > 0.6) mv *= 0.1;
        mw.push(MA[i]); mwv.push(mv);
      }
    }
  }

  // where each enemy gun will expect to find us
  var dodge = [];
  if (e) {
    grav(me.x, me.y);
    var mdm = diveMult(me.x, me.y, me.vx, me.vy);
    var g0x = gx * mdm, g0y = gy * mdm;
    for (var dw = 0; dw < ew.length; dw++) {
      var W = ew[dw];
      if (W.type !== 'projectile' || W.spawn || W.homing || W.orbit || W.half >= 3 || d - me.r > ewr[dw] + 120) continue;
      var tau = clamp(d / Math.max(150, W.sp + closeV * 0.5), 0.15, 1.3);
      var lpx = me.x + (me.vx - e.vx * W.inh) * tau - e.x, lpy = me.y + (me.vy - e.vy * W.inh) * tau - e.y;
      var want = Math.atan2(lpy, lpx), aerr = 9;
      for (var of = 0; of < W.off.length; of++) aerr = Math.min(aerr, Math.abs(norm(want - e.angle - W.off[of])));
      aerr -= 0.2 + W.half;
      var aimF = aerr <= 0 ? 1 : Math.max(0.15, 1 - aerr / 1.3);
      var los = hyp(lpx, lpy) || 1;
      var wt = ewv[dw] * Math.max(0.15, hitProb(W, d, me.r, me.thrust)) * aimF * 0.3;
      dodge.push({ tau: tau, x: me.x + me.vx * tau + g0x * tau * tau * 0.5, y: me.y + me.vy * tau + g0y * tau * tau * 0.5, nx: -lpy / los, ny: lpx / los, w: Math.min(wt, 6) });
    }
  }

  var aimTh = me.angle, leadSp = 0, leadInh = 0, leadOff = 0, bestVal = -1, aimW = null;
  if (e) {
    aimTh = Math.atan2(e.y - me.y, e.x - me.x);
    for (var s = 0; s < 2; s++) {
      var w = MA[s];
      if (!w.weapon || w.mine || w.half >= 3) continue;
      var v = burstDps(w, Math.min(w.emax, me.energy + w.regen * 0.8)) * hitProb(w, d, e.r, eAcc) * (d - e.r < w.range * 1.05 ? 1 : 0.15);
      if (w.homing && canPay(w, me) && d < w.range) v *= 1.3;
      if (s === 1 && !canPay(w, me)) v *= 0.2;
      if (w === charging) v = 1e9;
      if (v > bestVal) { bestVal = v; aimW = w; }
    }
    if (aimW) {
      var sol = leadSolve(aimW, me, e);
      var bo = 0, be = 99;
      for (var o = 0; o < aimW.off.length; o++) {
        var er = Math.abs(norm(sol.th - aimW.off[o] - me.angle));
        if (er < be) { be = er; bo = aimW.off[o]; }
      }
      var th0 = sol.th - bo;
      if (aimW.type === 'projectile' && (aimW.a.gravity || num(aimW.a.spacing, 0) > 2 * e.r) && d < aimW.range * 1.1) {
        var r0 = testShot(aimW, me, e, th0, []);
        if (r0.miss > 0) {
          var step = Math.atan(e.r / (d || 1)) * 1.2;
          var r1 = testShot(aimW, me, e, th0 + step, []);
          var r2 = testShot(aimW, me, e, th0 - step, []);
          if (r1.miss < r0.miss && r1.miss <= r2.miss) th0 += step;
          else if (r2.miss < r0.miss) th0 -= step;
        }
      }
      aimTh = th0; leadOff = bo; leadInh = aimW.inh; leadSp = aimW.type === 'projectile' ? aimW.sp : 0;
    }
  }

  var mr = 0, er2 = 0, fsm = 1;
  for (var k = 0; k < 2; k++) {
    if (MA[k].weapon && !MA[k].spawn) mr = Math.max(mr, Math.min(MA[k].range, 900));
    if (EA[k].weapon && !EA[k].spawn && !EA[k].homing) er2 = Math.max(er2, Math.min(EA[k].range, 900));
    if (MA[k].type === 'cloak') fsm = num(MA[k].a.firstShotMultiplier, 1);
  }
  if (MA[0].weapon && !MA[0].spawn) mr = Math.min(MA[0].range, 900);
  if (!er2) er2 = 350;
  var pref;
  var ramShip = false;
  for (var rs = 0; rs < 2; rs++) if (MA[rs].type === 'buff' && num(MA[rs].a.ramDamage, 0) > 0) ramShip = true;
  if (!mr) pref = ramShip ? 80 : er2 * 1.25 + 120;
  else {
    if (mr > er2 * 1.25) pref = clamp(er2 * 1.25 + 60, mr * 0.35, mr * 0.75);
    else if (mr < er2 * 0.8) pref = mr * 0.55;
    else pref = mr * 0.6;
    if (e) {
      var pw = MA[0].weapon ? MA[0] : MA[1];
      var iCan = pw.type === 'channel' ? me.energy > pw.emax * 0.35 : me.energy >= pw.cost * 2;
      var iLow = pw.type === 'channel' ? me.energy < pw.emax * 0.2 : me.energy < pw.cost;
      var pe = EA[0].weapon ? EA[0] : EA[1];
      var theyLow = pe.weapon && (pe.type === 'channel' ? e.energy < 2 : e.energy < pe.cost);
      if (iLow && !theyLow) pref = Math.max(pref, er2 * 1.15 + 70);
      else if (theyLow && iCan) pref = Math.min(pref, mr * 0.45);
      else if (pe.weapon && (pw.type === 'channel' || pw.cost > pw.regen * 0.9)) {
        var adv = me.energy / pw.emax - e.energy / pe.emax;
        if (adv > 0.3 && iCan) pref = Math.min(pref, mr * 0.45);
        else if (adv < -0.35) pref = Math.max(pref, er2 * 1.1 + 40);
      }
      if (e.shield > 0.5 || e.invulnerable > 0.5) pref = Math.max(pref, er2 + 80);
      if (me.cloak > 0 && fsm > 1) pref = mr * 0.3;
    }
  }
  if (e) pref = clamp(pref, e.r + me.r + 70, 1100);

  var aggr = 1;
  if (e) {
    if (e.crew <= 4) aggr = 1.4;
    if (time - ST.lastDealt > 20) aggr = 1.6;
    if (time - ST.lastDealt > 40) aggr = 2.3;
    var myFrac = me.crew / (MYS.crew || 1), eFrac = e.crew / (ENS.crew || 1);
    if (time > 120 && myFrac < eFrac) aggr += 1;
    if (time > 130 && myFrac > eFrac + 0.25) aggr *= 0.6;
  }

  var zoneDps = 2;
  for (var zi = 0; zi < 2; zi++) if (EA[zi].a.zone) zoneDps = num(EA[zi].a.zone.damagePerSecond, 2);

  var nearRocks = [];
  for (var nr = 0; nr < view.rocks.length && nearRocks.length < 8; nr++) {
    var ro = view.rocks[nr];
    if (hyp(ro.x - me.x, ro.y - me.y) < Math.min(d, 700) + 60) nearRocks.push(ro);
  }

  var ram = false;
  if (me.buff > 0 && ramShip) ram = true;
  var bump = 1;
  for (var bk = 0; bk < 2; bk++) if (EA[bk].type === 'buff' && (num(EA[bk].a.ramDamage, 0) > 0 || num(EA[bk].a.kamikaze, 0) > 0)) bump = 2.5;

  C = {
    me: me, e: e, view: view, real: real, th: th, stamp: 0, aimTh: aimTh, leadSp: leadSp, leadInh: leadInh, leadOff: leadOff,
    ew: ew, ewv: ewv, ewr: ewr, mw: mw, mwv: mwv, heavyW: heavyW, dodge: dodge, eTurn: e ? (e.frozen > 0 ? 0 : (e.turnRate || rad(ENS.turnRate))) : 0,
    eThreat: eThreat, eAcc: eAcc, eArea: eArea, beamDanger: beamDanger, pref: ram ? 0 : pref, kDef: 0.44 * (1 + Math.max(0, 8 - me.crew) * 0.06) / Math.sqrt(aggr), kOff: 0.45 * aggr,
    kRange: 0.0022 * (aggr > 1.5 ? 1.8 : 1), hitW: 1.5 + 5 / Math.max(2, me.crew), crashCost: 200,
    zones: zones, zoneDps: zoneDps, walls: walls, flare: flare,
    pups: pups, ram: ram, bumpCost: bump, nearRocks: nearRocks, want: [false, false], buffGain: false
  };

  // candidates: fewer when there is a lot to check, to stay within the work limit
  var load = th.st.length + th.hm.length * 2.5 + walls.length * 0.6 + zones.length * 0.5 + (ST.heavy > 0 ? 50 : 0);
  var cands = [];
  cands.push({ h: aimTh, thrust: false, burn: 0, aim: true });
  cands.push({ h: aimTh, thrust: true, burn: 0.4, aim: true });
  cands.push({ h: aimTh, thrust: true, burn: 9, aim: true });
  cands.push({ h: aimTh, thrust: true, burn: 0.1, aim: true });
  var nd1 = load > 42 ? 8 : (load > 28 ? 12 : 16), nd2 = load > 42 ? 4 : (load > 28 ? 8 : 12);
  for (var c1 = 0; c1 < nd1; c1++) cands.push({ h: me.angle + c1 * TAU / nd1, thrust: true, burn: 0.4, aim: false });
  for (var c2 = 0; c2 < nd2; c2++) cands.push({ h: me.angle + (c2 + 0.5) * TAU / nd2, thrust: true, burn: 9, aim: false });
  if (ST.prevH !== null) cands.push({ h: ST.prevH, thrust: true, burn: 0.62, aim: false });
  var bodyD = hyp(me.x - BX, me.y - BY);
  if (bodyD < SR + 250) {
    var outA = Math.atan2(me.y - BY, me.x - BX);
    var offs = load > 42 ? [0, 1.2, -1.2] : [0, 0.8, -0.8, 1.5, -1.5];
    for (var oa = 0; oa < offs.length; oa++) cands.push({ h: outA + offs[oa], thrust: true, burn: 9, aim: false });
  }

  // turning to shoot down a missile or drone
  var pdW = MA[0].weapon && (MA[0].type === 'beam' || MA[0].type === 'projectile') && MA[0].half < 3 && !MA[0].a.burstOnRelease && !MA[0].a.holdCharge && !(MA[0].charge > 0) ? MA[0] : null;
  if (pdW && me.energy >= pdW.cost && pdW.cost <= 7) {
    var found = 0, maxFound = load > 42 ? 1 : 2;
    for (var pj = 0; pj < th.hm.length && found < maxFound; pj++) {
      var hm = th.hm[pj];
      if (!hm.shoot || hm.dmg < 2 || hm.d2 > 600 * 600) continue;
      var dist = Math.sqrt(hm.d2), tt = pdW.type === 'beam' ? 0 : dist / (pdW.sp + hyp(hm.vx, hm.vy));
      if (dist > pdW.range) continue;
      var pdH = Math.atan2(hm.y + (hm.vy - me.vy * pdW.inh) * tt - me.y, hm.x + (hm.vx - me.vx * pdW.inh) * tt - me.x) - pdW.off[0];
      var killT = Math.abs(norm(pdH - me.angle)) / Math.max(0.5, me.turnRate) + tt + 0.05;
      cands.push({ h: pdH, thrust: false, burn: 9, aim: false, kill: pj, killT: killT });
      cands.push({ h: pdH, thrust: true, burn: 9, aim: false, kill: pj, killT: killT });
      found++;
    }
  }

  var best = null, bc = 1e18, plain = 1e18;
  for (var ci = 0; ci < cands.length; ci++) {
    var c = cands[ci];
    var cost = evaluate(c);
    if (cost < plain) plain = cost;
    var first = c.aim ? aimTh : c.h;
    var thrNow = c.burn >= 0.1 && c.thrust;
    if (ST.prevH !== null && thrNow === ST.prevThr && Math.abs(norm(first - ST.prevH)) < 0.25) cost -= 0.12;
    if (cost < bc || best === null) { bc = cost; best = c; }
  }
  C.best = best;

  // would a speed boost make things clearly better?
  if (buffSlot >= 0 && load <= 24) {
    var B = MA[buffSlot].a;
    var keepT = SH.th, keepM = SH.ms, keepR = SH.tr;
    SH.th = me.thrust * num(B.thrustMultiplier, 1); SH.ms = me.maxSpeed * num(B.maxSpeedMultiplier, 1);
    SH.tr = me.turnRate * num(B.turnMultiplier, 1); SH.bEnd = num(B.duration, 1.5); SH.th2 = keepT; SH.ms2 = keepM;
    var boosted = 1e18;
    var tries = [{ h: aimTh, thrust: true, burn: 0.4, aim: true }, { h: aimTh, thrust: true, burn: 9, aim: true }];
    for (var tb = 0; tb < 10; tb++) tries.push({ h: me.angle + tb * TAU / 10, thrust: true, burn: tb % 2 ? 9 : 0.62, aim: false });
    for (var te = 0; te < tries.length; te++) { var bcost = evaluate(tries[te]); if (bcost < boosted) boosted = bcost; }
    SH.th = keepT; SH.ms = keepM; SH.tr = keepR; SH.bEnd = 99; SH.th2 = keepT; SH.ms2 = keepM;
    var spareOk = !MA[1 - buffSlot].weapon || me.energy - MA[buffSlot].cost >= MA[1 - buffSlot].cost * 3;
    var gain = plain - boosted;
    var nearBody = bodyD < SR + 150;
    C.buffGain = best.crash < 2.4 ? gain > 5 : (!nearBody && gain > (spareOk ? 2.5 : 5));
  }

  var heading = best.aim ? aimTh : best.h;
  var thrust = best.thrust && best.burn >= 0.1;
  ST.prevH = heading; ST.prevThr = thrust;

  var turn = norm(heading - me.angle);
  var maxTurn = me.turnRate * 0.02;
  C.fireAng = me.frozen > 0 ? me.angle : me.angle + clamp(turn, -maxTurn, maxTurn);

  var order = [0, 1];
  var t1 = MA[1].type;
  if (t1 === 'shield' || t1 === 'blink' || t1 === 'area' || t1 === 'transform' || t1 === 'cloak' || (MA[1].weapon && MA[1].cost > MA[0].cost)) order = [1, 0];
  var energy0 = me.energy;
  if (me.shutdown <= 0) {
    for (var oi = 0; oi < 2; oi++) {
      var sl = order[oi];
      C.want[sl] = decide(sl);
      if (C.want[sl] && oi === 0) {
        // don't break a cloak in the moment it is raised
        if (MA[sl].type === 'cloak' && MA[1 - sl].weapon) break;
        var ww = MA[sl];
        var rdy = sl === 0 ? me.ready.primary : me.ready.secondary;
        if (rdy && ww.type !== 'channel' && !(ww.a.firesOnRelease) && !ww.a.holdCharge && !ST.burst[sl]) me.energy = Math.max(0, me.energy - ww.cost);
      }
    }
  }
  me.energy = energy0;
  for (var fi = 0; fi < 2; fi++) ST.keys[fi] = C.want[fi];

  if (me.inverted > 0 || me.scrambled > 0) turn = -turn;
  var pr = C.want[0], se = C.want[1];
  if (me.scrambled > 0) { var tmp = pr; pr = se; se = tmp; }
  if (!(turn === turn)) turn = 0;
  ST.busy = false;
  return { turn: turn, thrust: thrust, primary: pr, secondary: se };
}

function think(view) {
  try { return run(view); }
  catch (err) {
    ST.busy = false; ST.heavy++;
    if (ST.errs < 6) { ST.errs++; log('ERR', String(err && err.message), String(err && err.stack).slice(0, 200)); }
    return {};
  }
}