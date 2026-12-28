'use strict';
var M, S, E, W, H, mem = {}, PI = Math.PI, TAU = PI * 2;
var P, Q, EW;
function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
function wrap(a) { a = (a + PI) % TAU; return a < 0 ? a + PI : a - PI; }
function wx(d) { return d > W / 2 ? d - W : d < -W / 2 ? d + W : d; }
function wy(d) { return d > H / 2 ? d - H : d < -H / 2 ? d + H : d; }

function analyse(ab, ship, foe) {
  var w = { ab: ab, type: ab.type, cost: ab.energyCost === undefined ? 1 : ab.energyCost, range: 0, dmg: 0, attack: false, sides: ab.sides || [0], speed: 0, tol: 0 };
  if (ab.type === 'projectile') {
    w.attack = true; w.speed = ab.speed === undefined ? 500 : ab.speed;
    var life = ab.lifetime === undefined ? 1 : ab.lifetime;
    w.life = life || 6;
    w.inherit = ab.inheritVelocity === false ? 0 : (ab.inheritFraction === undefined ? 1 : ab.inheritFraction);
    w.range = w.speed * w.life;
    if (ab.returns) w.range = w.speed * (ab.returns.after + 0.4);
    if (ab.burst) w.range += ab.burst.speed * ab.burst.lifetime * 0.6;
    var d = ab.damage === undefined ? 1 : ab.damage;
    if (ab.explode) d = Math.max(d, ab.explode.damage);
    if (ab.flak) { d += ab.flak.damage; w.range += ab.flak.radius; }
    if (ab.corrode) d += ab.corrode.damage * ab.corrode.ticks;
    if (ab.zone) d += ab.zone.damagePerSecond;
    if (ab.well) d += 4;
    if (ab.burst) d += ab.burst.count * ab.burst.damage * 0.3;
    w.unit = d;
    var cnt = ab.count || 1, hitc = 1;
    if (ab.spread && ab.spread < 60) hitc = Math.max(1, cnt * 0.5);
    else if (!ab.spread && cnt > 1) hitc = Math.max(1, Math.min(cnt, 2 * foe.radius / (ab.spacing || 10)));
    if (ab.salvo) hitc *= ab.salvo.count * 0.7;
    w.dmg = d * hitc;
    if (ab.holdCharge) w.dmg *= ab.holdCharge.maxMultiplier * 0.8;
    w.homing = !!(ab.homing || ab.drift);
    w.spawn = ab.spawnAt === 'enemy';
    if (w.spawn) w.range = ab.range || 600;
    w.mine = !!ab.triggerRadius && w.speed < 250;
    w.orbit = !!ab.orbit;
    if (w.orbit) w.range = Math.max(ab.orbit.strikeRange, 300);
    w.tether = !!ab.tether;
    if (w.tether) { w.range = w.speed * w.life; w.dmg = 3; }
    if (ab.status) w.dmg += 1.5;
  } else if (ab.type === 'beam') {
    w.attack = true; w.range = ab.range === undefined ? 250 : ab.range;
    w.unit = ab.damage === undefined ? 1 : ab.damage; w.dmg = w.unit + (ab.crewStolen || 0) + (ab.status ? 1 : 0) + (ab.energyDrain || 0) * 0.3;
    w.charge = ab.chargeTime || 0;
    if (ab.scalesWithEnergy) w.dmg = w.unit * ship.energy.max / Math.max(1, w.cost) * 0.8;
  } else if (ab.type === 'channel') {
    w.range = ab.range === undefined ? 350 : ab.range;
    w.dps = ab.damagePerSecond || 0;
    w.drain = ab.drainPerSecond === undefined ? 5 : ab.drainPerSecond;
    w.attack = w.dps > 0;
    w.trail = !!ab.trail;
    w.pull = !w.dps && !w.trail && (ab.pullForce === undefined ? 8000 : ab.pullForce) > 0;
    w.drag = !w.dps && !w.trail ? (ab.drag || 0) : 0;
  } else if (ab.type === 'summon') {
    w.drone = ab.drone || 'fighter';
    w.range = 900;
  } else if (ab.type === 'area') {
    w.range = ab.radius || 160;
  }
  return w;
}

// expected damage per second at distance d
function dpsAt(w, d, ship, foe) {
  var regen = ship.energy.regenPerSecond;
  if (w.type === 'projectile' || w.type === 'beam') {
    if (d > w.range * 0.95) return 0;
    if (w.mine) return d < 150 ? 0.3 : 0;
    var rate = Math.min(8, regen / Math.max(0.1, w.cost));
    if (w.charge) rate = Math.min(rate, 1 / (w.charge + 0.2));
    var p = 1;
    if (w.type === 'projectile' && !w.spawn) {
      var t = d / Math.max(100, w.speed);
      var miss = 0.3 * foe.thrust * t * t + 8 + d * 0.02 * (w.ab.jitter ? w.ab.jitter / 4 : 1);
      if (w.homing) miss *= 0.25;
      p = Math.min(1, (foe.radius + (w.ab.radius || 3)) / miss);
    } else if (w.spawn) p = clamp((w.ab.explode ? w.ab.explode.radius : 30) / (foe.maxSpeed * 0.5), 0.15, 0.8);
    else p = w.ab.sweepArc ? 1 : Math.min(1, foe.radius * 6 / Math.max(1, d));
    return w.dmg * rate * p;
  }
  if (w.type === 'channel' && w.dps) return d < w.range + foe.radius ? w.dps * Math.min(1, regen / w.drain + 0.25) : 0;
  if (w.type === 'summon') {
    var ab = w.ab;
    if (w.drone === 'fighter') return 0.6 * (ab.count || 1);
    if (w.drone === 'boarder') return 0.8;
    if (w.drone === 'swarmer') return 0.5;
  }
  return 0;
}

function choosePref() {
  var best = -1e9, bd = 300, curve = [];
  for (var d = S.radius + E.radius + 40; d <= 1000; d += 25) {
    var mine = dpsAt(P, d, S, E) + dpsAt(Q, d, S, E) * 0.8;
    var theirs = dpsAt(EW[0], d, E, S) + dpsAt(EW[1], d, E, S) * 0.8;
    var v = mine / E.crew - 0.8 * theirs / S.crew + (mine > 0 ? 0.004 : 0) - d * 0.000004;
    if (v > best) { best = v; bd = d; }
  }
  return bd;
}

function start(match) {
  M = match; S = match.ship; E = match.enemyShip; W = match.arena.width; H = match.arena.height;
  P = analyse(S.primary, S, E); Q = analyse(S.secondary, S, E);
  EW = [analyse(E.primary, E, S), analyse(E.secondary, E, S)];
  mem.pref = choosePref();
  mem.press = {};
  log('pref', mem.pref);
}

// ---------- physics ----------
function gravityAt(b, x, y, vx, vy, out, ship) {
  var dx = b.x - x, dy = b.y - y; dx = wx(dx); dy = wy(dy);
  var d2 = dx * dx + dy * dy, d = Math.sqrt(d2), s = M.gravitySoftening;
  var q = d2 + s * s;
  var k = b.gm / (q * Math.sqrt(q));
  var sl = M.slingshot, R = b.r * sl.radiusMultiplier, f = 0;
  if (ship && d < R) {
    f = clamp((R - d) / (R - b.r), 0, 1);
    if (vx * dx + vy * dy > 0) k *= 1 + (sl.fallMultiplier - 1) * f;
  }
  out.x = dx * k; out.y = dy * k; out.f = f; out.d = d;
}
var G = { x: 0, y: 0, f: 0, d: 0 };

var HZ = 18;
function stepTime(i) { return i < 8 ? 0.1 : 0.22; }

// keep only the threats that my ship could meet
function relevant(v, list) {
  var me = v.me, mine = ballistic(v, me, true), keep = [], times = [], t = 0, i, j;
  for (i = 0; i < HZ; i++) { t += stepTime(i); times.push(t); }
  var acc = me.thrust;
  for (j = 0; j < list.length; j++) {
    var o = list[j], rr = o.r + me.r, score = 1e9;
    var chasing = o.home || o.chase;
    for (i = 0; i < HZ; i += 2) {
      t = times[i];
      if (t > o.left + 0.2) break;
      var ox = chasing ? o.x + o.vx * t * 0.4 : o.path.x[i], oy = chasing ? o.y + o.vy * t * 0.4 : o.path.y[i];
      var dx = wx(ox - mine.x[i]), dy = wy(oy - mine.y[i]);
      var slack = Math.min(400, 0.5 * acc * t * t) + 50 + (chasing ? 250 * t : 0);
      var m = Math.sqrt(dx * dx + dy * dy) - rr - slack;
      if (m < 0) { score = t - (o.dmg > 2 ? 0.5 : 0) + (o.kind === 2 ? 0.3 : 0); break; }
    }
    if (score < 1e9) { o.score = score; keep.push(o); }
  }
  keep.sort(function (a, b) { return a.score - b.score; });
  if (keep.length > 12) keep.length = 12;
  return keep;
}

// predict a body moving freely under gravity
function ballistic(v, o, grav) {
  var x = o.x, y = o.y, vx = o.vx, vy = o.vy, xs = [], ys = [];
  for (var i = 0; i < HZ; i++) {
    var dt = stepTime(i);
    if (grav) { gravityAt(v.body, x, y, vx, vy, G, false); vx += G.x * dt; vy += G.y * dt; }
    x += vx * dt; y += vy * dt;
    xs.push(x); ys.push(y);
  }
  return { x: xs, y: ys };
}

function buildThreats(v) {
  var me = v.me, list = [], i, o, p;
  var reach = 700 + Math.hypot(me.vx, me.vy) * 2;
  for (i = 0; i < v.shots.length; i++) {
    o = v.shots[i];
    if (o.mine) continue;
    var dx = o.x - me.x, dy = o.y - me.y, d = Math.hypot(dx, dy);
    if (d > 1600) continue;
    var dmg = o.damage, rad = o.r;
    for (var k = 0; k < 2; k++) {
      var ew = EW[k];
      if (ew.type === 'projectile' && ew.ab.explode && (ew.ab.explode.radius > rad)) {
        if (o.damage === 0 || o.damage === ew.ab.explode.damage) { dmg = Math.max(dmg, ew.ab.explode.damage); rad = ew.ab.explode.radius * (ew.ab.fuse ? 1.05 : 0.6); }
      }
    }
    if (dmg <= 0) dmg = 1;
    var fuse = false, tl = o.left === null ? 99 : o.left;
    for (k = 0; k < 2; k++) if (EW[k].spawn && EW[k].ab.fuse && Math.hypot(o.vx, o.vy) < 450 && o.r >= (EW[k].ab.radius || 3) - 0.5) fuse = true;
    var home = o.homing ? (EW[0].homing ? EW[0] : EW[1].homing ? EW[1] : null) : null;
    list.push({ x: o.x, y: o.y, vx: o.vx, vy: o.vy, r: rad, dmg: dmg, grav: o.gravity, home: home, left: tl, fuse: fuse, kind: 0 });
  }
  for (i = 0; i < v.drones.length; i++) {
    o = v.drones[i];
    if (o.mine || o.on || o.type === 'decoy') continue;
    if (Math.hypot(o.x - me.x, o.y - me.y) > 900) continue;
    var dd = o.type === 'fighter' ? 0.4 : o.type === 'limpet' ? 3 : o.type === 'leech' ? 2.5 : 2;
    list.push({ x: o.x, y: o.y, vx: o.vx, vy: o.vy, r: o.r + (o.type === 'fighter' ? 30 : 0), dmg: dd, grav: false, home: null, left: 9, fuse: false, kind: 1, chase: o.type !== 'fighter' });
  }
  for (i = 0; i < v.rocks.length; i++) {
    o = v.rocks[i];
    if (Math.hypot(o.x - me.x, o.y - me.y) > reach) continue;
    list.push({ x: o.x, y: o.y, vx: o.vx, vy: o.vy, r: o.r + 6, dmg: 2, grav: true, home: null, left: 99, fuse: false, kind: 2 });
  }
  for (i = 0; i < v.mines.length; i++) {
    o = v.mines[i];
    if (Math.hypot(o.x - me.x, o.y - me.y) > reach) continue;
    var mr = o.fuse > 0 ? M.mines.blast + 5 : M.mines.trigger + o.r + 8;
    list.push({ x: o.x, y: o.y, vx: o.vx, vy: o.vy, r: mr, dmg: M.mines.damage, grav: false, home: null, left: o.fuse > 0 ? o.fuse + 0.1 : 99, fuse: o.fuse > 0, kind: 3 });
  }
  if (list.length > 45) {
    list.sort(function (a, b) { return Math.hypot(a.x - me.x, a.y - me.y) - Math.hypot(b.x - me.x, b.y - me.y); });
    list.length = 45;
  }
  for (i = 0; i < list.length; i++) {
    o = list[i];
    if (!o.home && !o.chase) o.path = ballistic(v, o, o.grav);
  }
  return relevant(v, list);
}

// simulate my ship holding a heading; returns penalty
function rollout(v, heading, thr, threats, ctx) {
  var me = v.me, b = v.body;
  var x = me.x, y = me.y, vx = me.vx, vy = me.vy, ang = me.angle;
  var pen = 0, t = 0, n = threats.length, i, j, o;
  var hit = new Array(n), st = new Array(n);
  var tr = me.turnRate, acc = me.thrust, ms = me.maxSpeed;
  var dead = false;
  for (i = 0; i < HZ; i++) {
    var dt = stepTime(i); t += dt;
    var diff = wrap(heading - ang), mx = tr * dt;
    ang += clamp(diff, -mx, mx);
    gravityAt(b, x, y, vx, vy, G, true);
    if (me.buff <= 0 || !ctx.ignoreG) { vx += G.x * dt; vy += G.y * dt; }
    if (thr && (i < 8 || thr === 1) && Math.abs(diff) < 1.4) {
      var mult = 1 + (M.slingshot.thrustMultiplier - 1) * G.f;
      var msm = ms * (1 + (M.slingshot.maxSpeedMultiplier - 1) * G.f);
      var before = Math.sqrt(vx * vx + vy * vy);
      vx += Math.cos(ang) * acc * mult * dt; vy += Math.sin(ang) * acc * mult * dt;
      var after = Math.sqrt(vx * vx + vy * vy), lim = Math.max(before, msm);
      if (after > lim) { vx *= lim / after; vy *= lim / after; }
    }
    x += vx * dt; y += vy * dt;
    var bd = Math.hypot(wx(b.x - x), wy(b.y - y));
    if (bd < b.r + me.r + 6) { pen += 300 - t * 40; dead = true; break; }
    if (bd < b.r + me.r + 45) pen += 0.3;
    for (j = 0; j < n; j++) {
      if (hit[j]) continue;
      o = threats[j];
      if (t > o.left + 0.1) continue;
      var ox, oy;
      if (o.path) { ox = o.path.x[i]; oy = o.path.y[i]; }
      else {
        var s = st[j] || (st[j] = { x: o.x, y: o.y, vx: o.vx, vy: o.vy });
        var sp = Math.hypot(s.vx, s.vy);
        var want = Math.atan2(wy(y - s.y), wx(x - s.x)), cur = Math.atan2(s.vy, s.vx);
        var rate = o.home ? ((o.home.ab.homing ? o.home.ab.homing.turnRate * PI / 180 : 1.5)) : 2.5;
        cur += clamp(wrap(want - cur), -rate * dt, rate * dt);
        if (o.home && o.home.ab.homing) sp = Math.min(Math.max(sp, o.home.ab.homing.maxSpeed || sp), sp + (o.home.ab.homing.acceleration || 0) * dt);
        s.vx = Math.cos(cur) * sp; s.vy = Math.sin(cur) * sp; s.x += s.vx * dt; s.y += s.vy * dt;
        ox = s.x; oy = s.y;
      }
      var rx = wx(ox - x), ry = wy(oy - y), rr = o.r + me.r;
      // swept distance over the step
      var px = o.path ? (i ? o.path.x[i - 1] : o.x) : ox - o.vx * dt, py = o.path ? (i ? o.path.y[i - 1] : o.y) : oy - o.vy * dt;
      var qx = wx(px - (x - vx * dt)), qy = wy(py - (y - vy * dt));
      var ex = rx - qx, ey = ry - qy, el = ex * ex + ey * ey;
      var u = el > 0 ? clamp(-(qx * ex + qy * ey) / el, 0, 1) : 0;
      var cx = qx + ex * u, cy = qy + ey * u, dist = Math.sqrt(cx * cx + cy * cy);
      if (o.fuse) {
        if (t + 0.06 >= o.left && t - dt < o.left + 0.06 && Math.hypot(rx, ry) < rr + 4) { pen += o.dmg * 2; hit[j] = 1; }
      } else if (dist < rr + 4) { pen += o.dmg * 2.2 / (1 + t * 0.5); hit[j] = 1; }
      else if (dist < rr + 30 && i < 9) pen += o.dmg * 0.015 * (1 - (dist - rr) / 30);
    }
    for (j = 0; j < v.zones.length; j++) {
      o = v.zones[j];
      if (!o.mine && t < o.left && Math.hypot(wx(o.x + o.vx * t - x), wy(o.y + o.vy * t - y)) < o.r + me.r) pen += 2 * dt;
    }
    for (j = 0; j < v.wells.length; j++) {
      o = v.wells[j];
      if (t > o.left) continue;
      var gx = wx(o.x - x), gy = wy(o.y - y), gd = Math.hypot(gx, gy);
      if (gd < o.reach) { var g2 = o.gm / Math.pow(gd * gd + 1600, 1.5); vx += gx * g2 * dt; vy += gy * g2 * dt; }
      if (gd < o.r + me.r + 8) { pen += 20; }
      else if (gd < o.reach * 0.5) pen += dt * (1 - gd / o.reach);
    }
    if (i % 2 === 0) for (j = 0; j < v.walls.length; j++) {
      o = v.walls[j];
      if (o.mine || t > o.left) continue;
      var ax = wx(x - o.x), ay = wy(y - o.y), l2 = o.dx * o.dx + o.dy * o.dy;
      var uu = l2 > 0 ? clamp((ax * o.dx + ay * o.dy) / l2, 0, 1) : 0;
      if (Math.hypot(ax - o.dx * uu, ay - o.dy * uu) < me.r + 8 + 10) pen += 1;
    }
    for (j = 0; j < v.hazards.length; j++) {
      o = v.hazards[j];
      var hx = wx(x - o.x === undefined ? 0 : x - b.x), hy = wy(y - b.y), hd = Math.hypot(hx, hy);
      if (o.type === 'flare') {
        var half = M.flares.spreadDegrees * PI / 360 + me.r / Math.max(hd, 1);
        if (hd < M.flares.reach + me.r && Math.abs(wrap(Math.atan2(hy, hx) - o.angle)) < half) {
          var ft = o.phase === 'warning' ? o.left + hd / M.flares.speed : (hd - o.front) / M.flares.speed;
          if (Math.abs(t - ft) < 0.2) pen += 2.5; else if (i === HZ - 1 && ft > t) pen += 0.8;
        }
      } else {
        var rel = wrap(Math.atan2(hy, hx) - o.angle); if (rel > PI / 2) rel -= PI; if (rel < -PI / 2) rel += PI;
        var on = o.phase === 'firing' ? t < o.left : t > o.left;
        if (hd < M.jets.reach && Math.abs(Math.sin(rel)) * hd < M.jets.width / 2 + me.r + 10) pen += on ? 0.5 : (i === HZ - 1 ? 1 : 0);
      }
    }
    for (j = 0; j < v.platforms.length; j++) {
      o = v.platforms[j];
      var lx = wx(x - (o.x + o.vx * t)), ly = wy(y - (o.y + o.vy * t));
      if (o.aim > 0 && Math.abs(t - o.aim) < 0.15) {
        var along = lx * Math.cos(o.angle) + ly * Math.sin(o.angle), off = Math.abs(-lx * Math.sin(o.angle) + ly * Math.cos(o.angle));
        if (along > 0 && along < M.platforms.range + 40 && off < M.platforms.width / 2 + me.r + 8) pen += M.platforms.damage * 2;
      }
      var pd = Math.hypot(lx, ly);
      if (pd < o.r + me.r + 10) pen += 1;
      else if (pd < M.platforms.range && i % 5 === 4) pen += 0.08;
    }
    if (ctx.foe) {
      var fx = wx(ctx.foe.x[i] - x), fy = wy(ctx.foe.y[i] - y), fd = Math.hypot(fx, fy);
      if (fd < me.r + ctx.er + 12) pen += ctx.ramCost;
      // being in the enemy's line of fire
      if (i >= 2 && i <= 12 && ctx.threat > 0) {
        var back = Math.atan2(-fy, -fx), off2 = Math.abs(wrap(back - ctx.ea));
        var reachT = Math.max(0, off2 - ctx.etr * t);
        for (var k = 0; k < 2; k++) {
          var ew = EW[k];
          if (!ew.attack || fd > ew.range + me.r) continue;
          var side = reachT;
          if (ew.ab.sides) { var bo = 9; for (var z = 0; z < ew.sides.length; z++) bo = Math.min(bo, Math.abs(wrap(back - ctx.ea - ew.sides[z] * PI / 180))); side = Math.max(0, bo - ctx.etr * t); }
          if (ew.ab.autoAim || ew.ab.aimsItself || ew.spawn) side = 0;
          if (side < 0.25) pen += ctx.threat * ctx.ed[k] * dt * (1.2 - fd / (ew.range + me.r + 1) * 0.6);
        }
        if (ctx.enemyDps[0] > 0 && fd < ctx.close) pen += 0.02;
      }
      if (i === 5 || i === 9 || i === 13 || i === 17) {
        pen += ctx.wd * Math.min(900, Math.abs(fd - ctx.pref)) / 400 * (i === 5 ? 0.6 : 0.5);
      }
      if (i === ctx.ai && ctx.aimW > 0) {
        var bestOff = 9;
        var toF = Math.atan2(fy, fx) + ctx.lead;
        for (var z2 = 0; z2 < ctx.sides.length; z2++) bestOff = Math.min(bestOff, Math.abs(wrap(toF - ang - ctx.sides[z2] * PI / 180)));
        pen += ctx.aimW * bestOff;
      }
    }
  }
  if (!dead) {
    // the orbit after this: will it hit the body?
    var ox2 = wx(x - b.x), oy2 = wy(y - b.y), r0 = Math.hypot(ox2, oy2);
    var v2 = vx * vx + vy * vy, en = v2 / 2 - b.gm / r0, hm = ox2 * vy - oy2 * vx;
    var ec = Math.sqrt(Math.max(0, 1 + 2 * en * hm * hm / (b.gm * b.gm)));
    var peri = hm * hm / (b.gm * (1 + ec));
    var need = b.r + me.r + 40;
    if (peri < need && (ox2 * vx + oy2 * vy < 0 || en < 0)) {
      var urg = clamp((700 - r0) / 500, 0, 1);
      pen += (need - peri) / need * (0.3 + 6 * urg * clamp(150 / Math.max(60, me.thrust), 0.5, 2.5));
    }
    if (r0 < b.r * 2.2) pen += (b.r * 2.2 - r0) / b.r * 0.4;
  }
  return pen;
}

// ---------- aiming ----------
function aimFor(v, w, tgt, delay) {
  var me = v.me;
  var ex = wx(tgt.x - me.x), ey = wy(tgt.y - me.y);
  var evx = tgt.vx, evy = tgt.vy;
  gravityAt(v.body, tgt.x, tgt.y, evx, evy, G, false);
  var gex = G.x, gey = G.y;
  if (w.type !== 'projectile') {
    var tt = delay + (w.charge || 0) + 0.05;
    var bx = ex + (evx - me.vx) * tt, by = ey + (evy - me.vy) * tt;
    return { a: Math.atan2(by, bx), d: Math.hypot(bx, by), t: 0 };
  }
  var sp = w.speed, ux = evx - me.vx * w.inherit, uy = evy - me.vy * w.inherit;
  var dist = Math.hypot(ex, ey), t = dist / Math.max(100, sp), px = ex, py = ey;
  for (var i = 0; i < 5; i++) {
    px = ex + ux * t + 0.5 * gex * t * t; py = ey + uy * t + 0.5 * gey * t * t;
    if (w.ab.gravity) {
      gravityAt(v.body, me.x + (tgt.x - me.x) * 0.5, me.y + (tgt.y - me.y) * 0.5, 0, 0, G, false);
      px -= 0.5 * G.x * t * t; py -= 0.5 * G.y * t * t;
    }
    var nt = Math.max(0, Math.hypot(px, py) - me.r) / Math.max(100, sp);
    t = Math.min(4, t * 0.3 + nt * 0.7);
  }
  return { a: Math.atan2(py, px), d: Math.hypot(px, py), t: t };
}

function blocked(v, a, d) {
  var me = v.me, b = v.body;
  var bx = wx(b.x - me.x), by = wy(b.y - me.y);
  var along = bx * Math.cos(a) + by * Math.sin(a);
  return along > 0 && along < d && Math.abs(-bx * Math.sin(a) + by * Math.cos(a)) < b.r;
}

function incoming(v, threats, within) {
  // damage that will hit me soon if I drift on
  var me = v.me, total = 0, first = 9;
  for (var j = 0; j < threats.length; j++) {
    var o = threats[j];
    var rx = wx(o.x - me.x), ry = wy(o.y - me.y), ux = o.vx - me.vx, uy = o.vy - me.vy;
    if (o.fuse) { if (o.left < within && Math.hypot(rx + ux * o.left, ry + uy * o.left) < o.r + me.r) { total += o.dmg; first = Math.min(first, o.left); } continue; }
    var u2 = ux * ux + uy * uy, t = u2 > 0 ? clamp(-(rx * ux + ry * uy) / u2, 0, Math.min(within, o.left)) : 0;
    var miss = Math.hypot(rx + ux * t, ry + uy * t);
    if (miss < o.r + me.r + (o.home ? 25 : 6)) { total += o.dmg; first = Math.min(first, Math.max(0, t - (o.r + me.r) / Math.max(1, Math.sqrt(u2)))); }
  }
  return { dmg: total, t: first };
}

function enemyBeamDanger(v, en) {
  var me = v.me, total = 0;
  if (!en) return 0;
  var dx = wx(me.x - en.x), dy = wy(me.y - en.y), d = Math.hypot(dx, dy);
  var off = Math.abs(wrap(Math.atan2(dy, dx) - en.angle));
  for (var k = 0; k < 2; k++) {
    var w = EW[k], key = k ? 'secondary' : 'primary';
    if (!w.attack || d > w.range + me.r) continue;
    var tol = Math.atan2(me.r + 8, d) + (w.ab.sweepArc ? w.ab.sweepArc * PI / 360 : 0) + (w.ab.trackArc ? w.ab.trackArc * PI / 180 : 0);
    var aimed = w.ab.autoAim || off < tol;
    if (!aimed) continue;
    if (w.type === 'beam' && en.ready[key] && en.energy >= w.cost * (w.ab.firesOnRelease ? 0.1 : 1)) total += w.charge && en.charging === null ? 0 : w.unit;
    if (w.type === 'channel' && en.energy > 1) total += w.dps * 0.6;
    if (w.type === 'beam' && en.charging !== null && en.charging < 0.35) total += w.dmg;
    if (w.type === 'projectile' && !w.spawn && d < 260 && en.ready[key] && en.energy >= w.cost) total += w.unit * 0.7;
  }
  return total;
}

function think(v) {
  var me = v.me, en = v.enemy, b = v.body, out = { turn: 0, thrust: false, primary: false, secondary: false };
  var ghost = false;
  if (en) { mem.last = { x: en.x, y: en.y, vx: en.vx, vy: en.vy, angle: en.angle, r: en.r, t: v.time, crew: en.crew, energy: en.energy, turnRate: en.turnRate, thrust: en.thrust }; }
  else if (mem.last && v.time - mem.last.t < 8) {
    var L = mem.last, dtg = v.time - L.t;
    en = { x: L.x + L.vx * dtg, y: L.y + L.vy * dtg, vx: L.vx, vy: L.vy, angle: L.angle, r: L.r, crew: L.crew, energy: L.energy, turnRate: L.turnRate, thrust: L.thrust, ready: { primary: true, secondary: true }, shield: 0, invulnerable: 0, charging: null };
    en.x = me.x + wx(en.x - me.x); en.y = me.y + wy(en.y - me.y);
    ghost = true;
  }
  var threats = buildThreats(v);
  var swap = me.scrambled > 0, inv = me.inverted > 0;

  var aimP = null, aimQ = null, dist = 9999;
  if (en) {
    dist = Math.hypot(wx(en.x - me.x), wy(en.y - me.y));
    aimP = aimFor(v, P, en, 0); aimQ = aimFor(v, Q, en, 0);
  }

  // ---- movement ----
  var ctx = { foe: null, pref: mem.pref, wd: 0.7, aimW: 0, sides: [0], lead: 0, ai: 3, threat: 0, ignoreG: !!S.secondary.ignoreGravity };
  var eng = 0;
  if (en) {
    ctx.foe = ballistic(v, en, true);
    for (var i = 0; i < HZ; i++) { ctx.foe.x[i] = me.x + wx(ctx.foe.x[i] - me.x); ctx.foe.y[i] = me.y + wy(ctx.foe.y[i] - me.y); }
    ctx.er = en.r; ctx.ea = en.angle; ctx.etr = en.turnRate;
    ctx.threat = ghost ? 0 : 0.15 * clamp(20 / me.crew, 0.6, 2);
    ctx.ed = [EW[0].attack ? dpsAt(EW[0], EW[0].range * 0.5, E, S) : 0, EW[1].attack ? dpsAt(EW[1], EW[1].range * 0.5, E, S) : 0];
    ctx.enemyDps = ctx.ed;
    ctx.close = mem.pref * 0.7;
    ctx.ramCost = S.secondary.ramDamage && me.buff > 0 ? -1 : (E.secondary.ramDamage && en.buff > 0 ? 3 : 0.15);
    // which weapon to point
    var main = null, mainAim = null;
    if (P.attack && !P.spawn && !P.ab.autoAim && !P.ab.aimsItself && !P.mine) { main = P; mainAim = aimP; }
    if (Q.attack && !Q.spawn && !Q.ab.autoAim && !Q.ab.aimsItself && !Q.mine && me.energy >= Q.cost && me.ready.secondary) {
      if (!main || (Q.dmg > P.dmg * 1.2 && dist < Q.range) || me.charging !== null) { main = Q; mainAim = aimQ; }
    }
    if (!main && Q.type === 'summon') ctx.aimW = 0;
    if (main) {
      var r = main.range;
      var have = me.energy >= main.cost * 0.9 || main.type === 'channel' && me.energy > 2 || me.charging !== null || me.charged !== null;
      var near = clamp(1.7 - dist / (r + 100), 0, 1);
      ctx.aimW = (have ? 2.6 : 0.4) * near * (main.homing ? 0.3 : 1);
      ctx.sides = main.sides;
      ctx.lead = wrap(mainAim.a - Math.atan2(wy(en.y - me.y), wx(en.x - me.x)));
      var ang0 = 9;
      for (var z = 0; z < main.sides.length; z++) ang0 = Math.min(ang0, Math.abs(wrap(mainAim.a - me.angle - main.sides[z] * PI / 180)));
      ctx.ai = clamp(Math.round(ang0 / Math.max(0.3, me.turnRate) / 0.1), 1, 7);
      eng = near;
    }
    // recharge: keep a bit more away when empty
    if (me.energy < Math.min(P.cost * 2, S.energy.max * 0.35) && EW[0].range < 700 && en.energy > 2) ctx.pref = Math.max(mem.pref, Math.min(EW[0].range + 80, 650));
    // a weakened enemy gets chased
    if (en.energy < 2 || en.shutdown > 0) ctx.pref = Math.min(ctx.pref, mem.pref * 0.7 + 50);
    if (ghost) ctx.pref = Math.max(300, ctx.pref);
    if (v.time > 100) ctx.wd = 1.5;
  }

  var cands = [], NH = 12, h;
  for (h = 0; h < NH; h++) cands.push([h * TAU / NH, 1]);
  for (h = 0; h < 6; h++) cands.push([h * TAU / 6 + 0.26, 2]);
  cands.push([me.angle, 0]);
  if (en) {
    var am = (P.attack ? aimP : aimQ).a;
    var sd = (P.attack ? P : Q).sides;
    for (var s2 = 0; s2 < sd.length; s2++) {
      var ha = am - sd[s2] * PI / 180;
      cands.push([ha, 0], [ha, 1], [ha, 2]);
    }
    if (Q.attack && me.energy >= Q.cost) cands.push([aimQ.a, 0], [aimQ.a, 1]);
  }
  var best = 1e9, bc = null;
  for (var c = 0; c < cands.length; c++) {
    var pen = rollout(v, cands[c][0], cands[c][1], threats, ctx);
    if (mem.h !== undefined) pen += 0.04 * Math.abs(wrap(cands[c][0] - mem.h));
    if (cands[c][1]) pen += 0.01;
    if (pen < best) { best = pen; bc = cands[c]; }
  }
  mem.h = bc[0];
  var turn = wrap(bc[0] - me.angle);
  out.turn = turn;
  out.thrust = bc[1] > 0 && Math.abs(turn) < 1.2;

  // ---- weapons ----
  var newAngle = me.angle + clamp(turn, -me.turnRate * 0.1, me.turnRate * 0.1);
  var inc = incoming(v, threats, 0.6);
  var beamD = enemyBeamDanger(v, ghost ? null : en);
  var st = { v: v, en: en, ghost: ghost, dist: dist, angle: newAngle, inc: inc, beam: beamD, best: best, threats: threats, out: out, bc: bc };
  out.primary = useAbility(st, P, Q, 'primary', aimP);
  out.secondary = useAbility(st, Q, P, 'secondary', aimQ);
  mem.pp = out.primary; mem.ps = out.secondary; mem.crew = me.crew;

  if (swap) { var tmp = out.primary; out.primary = out.secondary; out.secondary = tmp; }
  if (inv) out.turn = -out.turn;
  return out;
}

function angleOff(st, w, aim) {
  var best = 9;
  for (var z = 0; z < w.sides.length; z++) best = Math.min(best, Math.abs(wrap(aim.a - st.angle - w.sides[z] * PI / 180)));
  return best;
}

// expected damage for each unit of energy, at distance d
function worth(w, d) {
  if (w.type === 'channel') return w.dps && d < w.range + E.radius ? w.dps / Math.max(1, w.drain) : 0;
  if (!w.attack || d > w.range + E.radius) return 0;
  var p = 1;
  if (w.spawn) p = clamp((w.ab.explode ? w.ab.explode.radius : 30) / (E.maxSpeed * 0.5), 0.15, 0.8);
  else if (w.type === 'projectile' && w.ab.spread < 300 || w.type === 'projectile' && !w.ab.spread) {
    var t = d / Math.max(100, w.speed), miss = 0.3 * E.thrust * t * t + 8 + d * 0.02;
    if (w.homing) miss *= 0.25;
    p = Math.min(1, (E.radius + (w.ab.radius || 3)) / miss);
  }
  return w.dmg * p / Math.max(0.5, w.cost);
}

// should the offensive thing be fired now?
function goodShot(st, w, aim, slack) {
  var v = st.v, me = v.me, en = st.en, ab = w.ab;
  if (!en) return false;
  if (st.ghost && w.type === 'beam') return false;
  if (en.invulnerable > 0.2 || (en.shield > 0.25)) return false;
  if (w.spawn) return st.dist < w.range;
  if (ab.aimsItself) return st.dist < w.range * 0.9;
  if (ab.autoAim) return st.dist < w.range + en.r;
  if (ab.spread >= 300) {
    return st.dist < w.range + en.r + 30 || st.inc.dmg > 0;
  }
  var reach = w.type === 'beam' ? w.range + en.r * 0.8 : w.range * 0.95 + en.r;
  // a shot out of a cloak is worth waiting for
  if (v.me.cloak > 0.4 && (v.me.energy < S.energy.max * 0.95 || st.dist > w.range * 0.7)) reach = w.range * 0.55 + en.r;
  if (aim.d > reach) return false;
  var tol = Math.atan2(en.r + (ab.radius || 2), Math.max(1, aim.d)) * 0.9;
  if (ab.explode) tol += Math.atan2(ab.explode.radius * 0.5, Math.max(1, aim.d));
  if (ab.spread) tol += ab.spread * PI / 360 * 0.8;
  if (ab.sweepArc) tol += ab.sweepArc * PI / 360 * 0.8;
  if (ab.jitter) tol += ab.jitter * PI / 360;
  if (w.homing) tol += 0.35;
  if (ab.spacing && ab.count > 1) tol += Math.atan2(ab.spacing * (ab.count - 1) * 0.4, aim.d);
  if (angleOff(st, w, aim) > tol * (slack || 1)) return false;
  if (!ab.sides && blocked(v, st.angle, aim.d) && !ab.gravity && !w.homing) return false;
  return true;
}

function useAbility(st, w, other, key, aim) {
  var v = st.v, me = v.me, en = st.en, ab = w.ab, dist = st.dist;
  var ready = me.ready[key], energy = me.energy, max = S.energy.max;
  // energy kept back for a defensive other ability
  var reserve = 0;
  if (key === 'primary' && other.type === 'shield' && me.energy + 2 >= other.cost) reserve = other.cost * 0.5;
  if (key === 'secondary' && !w.attack && other.attack && (w.type === 'summon' || w.type === 'improbability' || w.type === 'cloak')) reserve = 0;
  var full = energy > max * 0.85;
  // don't drain the battery with the weaker of two weapons
  if (w.attack && other.attack && en && !(en.crew <= w.dmg) && !ab.autoAim && !(ab.spread >= 300)) {
    var mineW = worth(w, dist), theirsW = worth(other, dist);
    if (key === 'secondary' && theirsW > mineW * 2.5 && !full) return false;
  }

  if (w.type === 'projectile') {
    if (w.tether) {
      var out1 = false;
      for (var i = 0; i < v.shots.length; i++) if (v.shots[i].mine && v.shots[i].r >= (ab.radius || 3) - 0.1) out1 = true;
      return ready && energy >= w.cost && !out1 && goodShot(st, w, aim, 1.2);
    }
    if (w.mine) return ready && energy >= w.cost && en && dist < 450;
    if (w.orbit) return ready && energy >= w.cost && (full || (en && dist < 700));
    if (ab.holdCharge) {
      var hc = ab.holdCharge;
      if (me.charged === null) return ready && energy >= w.cost + 1 && en && dist < w.range * 1.3;
      var frac = me.charged / hc.maxTime;
      var good = goodShot(st, w, aim, 1);
      if (good && (frac > 0.6 || energy < 1.5 || st.inc.t < 0.3 || (en.crew <= (ab.damage || 1) * (1 + (hc.maxMultiplier - 1) * frac)) || (dist < 250 && frac > 0.25))) return false;
      return true;
    }
    if (ab.burstOnRelease) {
      var sh = null;
      for (var j = 0; j < v.shots.length; j++) { var s = v.shots[j]; if (s.mine && s.r >= (ab.radius || 3) - 0.1) sh = s; }
      if (mem['held' + key]) {
        if (!sh || !en) { if (!sh) mem['held' + key] = false; return !!sh && false; }
        var rx = wx(en.x - sh.x), ry = wy(en.y - sh.y), d = Math.hypot(rx, ry);
        var closing = rx * (en.vx - sh.vx) + ry * (en.vy - sh.vy) < 0;
        var burstR = ab.burst ? en.r + 40 : ab.zone ? ab.zone.radius * 0.7 : ab.well ? 150 : en.r + 30;
        if (d < burstR || (!closing && d < burstR * 3)) { mem['held' + key] = false; return false; }
        return true;
      }
      if (ready && energy >= w.cost && energy >= reserve && !(key === 'primary' ? mem.pp : mem.ps) && goodShot(st, w, aim, 1.3)) { mem['held' + key] = true; return true; }
      return false;
    }
    if (!ready || energy < w.cost) return false;
    if (ab.maxActive && ab.returns) reserve = 0;
    if (ab.spread >= 300 && ab.destroysProjectiles) {
      return (en && dist < w.range + en.r + 20) || st.inc.dmg > 0 || v.drones.some(function (dr) { return !dr.mine && Math.hypot(dr.x - me.x, dr.y - me.y) < w.range; });
    }
    if (energy - w.cost < reserve && !(en && en.crew <= w.dmg)) return false;
    if (goodShot(st, w, aim, full ? 1.5 : 1)) {
      if (!full && energy < max * 0.6 && !w.spawn && worth(w, dist) * w.cost < w.dmg * 0.25) return false;
      // costly homing or bombs: don't waste them from too far
      if (w.homing && dist > w.range * 0.6 && !full) return false;
      return true;
    }
    return platformShot(st, w);
  }

  if (w.type === 'beam') {
    if (w.charge) {
      if (ab.firesOnRelease) {
        if (me.charging === null) return ready && energy >= w.cost && en && !st.ghost && dist < w.range;
        if (me.charging <= 0) return !goodShot(st, w, aimFor(v, { type: 'beam' }, en || me, 0), 1.2);
        return true;
      }
      if (me.charging !== null || !ready || energy < w.cost) return false;
      if (!en || st.ghost) return false;
      if (ab.scalesWithEnergy && energy < max * 0.75 && en.crew > w.unit * energy / w.cost) return false;
      return goodShot(st, w, aim, 2.5);
    }
    if (!ready || energy < w.cost) return false;
    if (ab.autoAim) return (en && !st.ghost && dist < w.range + en.r) || st.inc.dmg > 0;
    if (ab.scalesWithEnergy && energy < max * 0.75 && en && en.crew > w.unit * energy / w.cost) return false;
    if (energy - w.cost < reserve && !(en && en.crew <= w.unit)) return false;
    return goodShot(st, w, aim, ab.sweepArc ? 1 : 1.1) || platformShot(st, w);
  }

  if (w.type === 'channel') {
    if (energy < 0.5) return false;
    if (w.trail) {
      if (!en) return false;
      var beh = Math.abs(wrap(Math.atan2(wy(en.y - me.y), wx(en.x - me.x)) - me.angle - PI));
      return dist < 500 && (beh < 1.4 || dist < 250) && (energy > (other.cost || 0) + 1);
    }
    if (!en || st.ghost) return false;
    if (w.dps) {
      var off = Math.abs(wrap(aim.a - st.angle));
      return dist < w.range + en.r * 0.8 && off < Math.atan2(en.r, dist) + (ab.trackArc || 0) * PI / 180 && en.shield <= 0.1;
    }
    if (dist > w.range + en.r * 0.5) return false;
    if (w.drag) {
      if (!other.attack || other.type === 'projectile') return energy > 3 || mem.ps;
      var inFlight = v.shots.some(function (s) { return s.mine && Math.hypot(wx(s.x - en.x), wy(s.y - en.y)) < 300; });
      return inFlight ? energy > 2 : energy > Math.min(max * 0.8, other.cost + 5);
    }
    if (other.attack) return dist > mem.pref * 0.9 && energy > other.cost + 3;
    return dist > mem.pref;
  }

  if (!ready || energy < w.cost) return false;
  var danger = st.inc.t < 0.35 ? st.inc.dmg : 0;
  var total = danger + st.beam;
  var crash = st.best > 60;

  switch (w.type) {
    case 'shield':
      if (me.shield > 0 || me.invulnerable > 0) return false;
      return (st.inc.t < 0.2 && st.inc.dmg >= 1) || st.beam >= 1 && (full || st.beam >= 2 || me.crew < 8);
    case 'blink': {
      var dd = ab.distance === undefined ? 300 : ab.distance;
      var nx = me.x + Math.cos(st.angle) * dd, ny = me.y + Math.sin(st.angle) * dd;
      var bx = wx(v.body.x - me.x), by = wy(v.body.y - me.y), ca = Math.cos(st.angle), sa = Math.sin(st.angle);
      var safe = Math.hypot(wx(nx - v.body.x), wy(ny - v.body.y)) > v.body.r + 120;
      if (!safe) return false;
      if (ab.pathDamage && en) {
        var ex = wx(en.x - me.x), ey = wy(en.y - me.y), al = ex * ca + ey * sa;
        if (al > 0 && al < dd && Math.abs(-ex * sa + ey * ca) < en.r + me.r) return true;
      }
      if (crash) return true;
      if ((total >= 2 && energy >= w.cost + other.cost * 0.5) || (danger >= 2 && energy > max * 0.8)) return true;
      if (en && full && other.attack) {
        var after = Math.hypot(wx(en.x - nx), wy(en.y - ny));
        if (Math.abs(after - mem.pref) + 150 < Math.abs(dist - mem.pref)) return true;
      }
      return false;
    }
    case 'teleport':
      if (crash) return true;
      if (total >= 2 && me.crew <= S.crew * 0.8) return true;
      return en && full && dist < mem.pref * 0.5 && E.primary && dist < 250;
    case 'rewind':
      return crash || st.inc.t < 0.25 && danger >= 3 && energy > max * 0.7 || st.beam >= 4;
    case 'maneuver': {
      // does the manoeuvre give a safer course than the best one found?
      var rot = (ab.rotate === undefined ? 180 : ab.rotate) * PI / 180, mode = ab.velocity || 'keep';
      var m2 = {}; for (var k in me) m2[k] = me[k];
      m2.angle = wrap(me.angle + rot);
      if (mode === 'rotate') { m2.vx = me.vx * Math.cos(rot) - me.vy * Math.sin(rot); m2.vy = me.vx * Math.sin(rot) + me.vy * Math.cos(rot); }
      else if (mode === 'reverse') { m2.vx = -me.vx; m2.vy = -me.vy; }
      else if (mode === 'stop') { m2.vx = 0; m2.vy = 0; }
      var v2 = {}; for (var k2 in v) v2[k2] = v[k2]; v2.me = m2;
      var c2 = { foe: null, pref: mem.pref, wd: 1, aimW: 0, threat: 0 };
      var a = rollout(v, st.bc[0], st.bc[1], st.threats, c2), bb = rollout(v2, m2.angle, 0, st.threats, c2);
      var bb2 = rollout(v2, m2.angle, 1, st.threats, c2);
      if (a > 3 && Math.min(bb, bb2) < a - 2.5) return true;
      if (en && mode === 'keep' && P.attack) {
        var now = Math.abs(wrap(aim.a - me.angle)), then = Math.abs(wrap(aim.a - m2.angle));
        return dist < P.range && now > 1.8 && then < 0.5;
      }
      if (en && mode !== 'keep' && dist > mem.pref + 200 && energy > max * 0.7) {
        var tx = wx(en.x - me.x), ty = wy(en.y - me.y);
        return (me.vx * tx + me.vy * ty) / dist < -150 && a < 1;
      }
      return false;
    }
    case 'summon':
      if (w.drone === 'decoy') {
        var homingNear = v.shots.some(function (s) { return !s.mine && s.homing && Math.hypot(s.x - me.x, s.y - me.y) < 500; }) || v.drones.some(function (d) { return !d.mine && Math.hypot(d.x - me.x, d.y - me.y) < 300; });
        return homingNear || en && full && dist < 600;
      }
      var mineOut = 0;
      for (var q = 0; q < v.drones.length; q++) if (v.drones[q].mine) mineOut++;
      if (ab.maxActive !== 0 && mineOut >= (ab.maxActive || 4)) return false;
      if (ab.crewFromShip && me.crew <= (ab.droneCrew || 2) * (ab.count || 1) + S.crew * 0.25) return false;
      if (!en) return false;
      if (other.attack && !full && energy - w.cost < other.cost && dist < other.range * 1.6 + 100) return false;
      if (w.drone === 'fighter') return true;
      if (mem.sum !== undefined && v.time - mem.sum < 1.5) return false;
      if (dist > (w.drone === 'limpet' ? 700 : 900)) return false;
      mem.sum = v.time;
      return true;
    case 'buff': {
      if (me.buff > 0) return false;
      if (ab.ignoreGravity && crash) return true;
      if (ab.zeroVelocity && crash) return true;
      if (!en) return false;
      var face = Math.abs(wrap(Math.atan2(wy(en.y - me.y), wx(en.x - me.x)) - me.angle));
      if (ab.ramDamage) return dist < 350 && face < 0.5;
      if (ab.evadeChance) return total > 0 || (dist < 400 && full);
      if (ab.damageMultiplier > 1) return dist < mem.pref + 150;
      if (ab.kamikaze && !(ab.thrustMultiplier > 1)) return false;
      if (ab.thrustMultiplier > 1 || ab.maxSpeedMultiplier > 1) {
        if (crash) return true;
        if (!out1thrust(st)) return false;
        return (dist > mem.pref + 150 && face < 0.6 && energy > w.cost + other.cost * 3) || st.inc.dmg >= 2 || (dist < mem.pref - 100 && face > 2 && energy > w.cost + 3);
      }
      return total > 0 || full;
    }
    case 'area': {
      var R = w.range, n = 0;
      for (var m = 0; m < v.shots.length; m++) { var p = v.shots[m]; if (!p.mine && Math.hypot(p.x - me.x, p.y - me.y) < Math.min(R, me.r + 110)) n += Math.max(1, p.damage); }
      for (var m3 = 0; m3 < v.drones.length; m3++) { var dr2 = v.drones[m3]; if (!dr2.mine && Math.hypot(dr2.x - me.x, dr2.y - me.y) < Math.min(R, 130)) n += 1; }
      if (ab.throwsKnives && en) return v.shots.filter(function (s) { return s.mine; }).length >= 3 && dist < 800;
      if (ab.status && en && dist < R + en.r) return true;
      if (n >= 2 || (danger >= 1 && (ab.destroysEnergyProjectiles || ab.subvert))) return true;
      return full && en && dist < R * 0.6 && (ab.push || 300) > 200;
    }
    case 'cloak':
      if (me.cloak > 0 || !en) return false;
      if ((ab.firstShotMultiplier || 1) > 1) return dist > mem.pref * 0.9 && dist < 1000 && energy > Math.min(max * 0.9, w.cost + other.cost * 4);
      return (st.inc.dmg > 0 || dist < 600) && energy > w.cost + other.cost;
    case 'transform': {
      if (!en) return false;
      var up = me.mode === 0;
      var reachG = P.range * (ab.lifetimeMultiplier === undefined ? 1 : ab.lifetimeMultiplier);
      var better = (ab.damageMultiplier || 1) > 1 || (ab.turnMultiplier || 1) > 1 || !!ab.sideShield;
      var want;
      var slowing = (ab.thrustMultiplier || 1) < 1;
      if (better && slowing && E.maxSpeed > 240 && en.shutdown <= 0) want = false;
      else if (better) want = dist < reachG * (up ? ((ab.thrustMultiplier || 1) < 1 ? 0.6 : 0.9) : ((ab.thrustMultiplier || 1) < 1 ? 0.9 : 1.2)) + en.r;
      else want = dist > reachG * 1.3;
      if (st.best > 3 && (ab.thrustMultiplier || 1) < 1) want = false;
      if (mem.tt && v.time - mem.tt < 0.8) return false;
      if ((up && want) || (!up && !want)) { if (mem.ps) return false; mem.tt = v.time; return true; }
      return false;
    }
    case 'improbability':
      return !!en && (energy > max * 0.95 && dist > P.range || total >= 2 || crash || energy < P.cost && energy >= w.cost);
  }
  return false;
}

function out1thrust(st) { return st.out.thrust; }

function platformShot(st, w) {
  var v = st.v, me = v.me;
  if (!v.platforms.length || me.energy < S.energy.max * 0.9 || st.dist < 700) return false;
  for (var i = 0; i < v.platforms.length; i++) {
    var p = v.platforms[i], dx = wx(p.x - me.x), dy = wy(p.y - me.y), d = Math.hypot(dx, dy);
    if (d < Math.min(w.range * 0.8, 500) && Math.abs(wrap(Math.atan2(dy, dx) - st.angle)) < Math.atan2(p.r, d)) return true;
  }
  return false;
}
