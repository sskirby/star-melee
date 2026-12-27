const TAU = Math.PI * 2, RAD = Math.PI / 180, H = 0.05, NS = 20, NP = 90, NB = 100, BIN = 20;
const COST = { projectile: 1, beam: 2, channel: 0, shield: 6, blink: 6, teleport: 10, rewind: 10, summon: 10, buff: 5, area: 8, cloak: 6, maneuver: 2, transform: 4, improbability: 10 };
let M, S, AW, AH, soft2, sling, weps, errs = 0, absMax = 900;
const effT = new Float64Array(NB), capT = new Float64Array(NB), tolT = new Float64Array(NB), tofT = new Float64Array(NB), inhT = new Float64Array(NB), widT = new Int32Array(NB);
let maxEff = 0.0001, Rmax = 300, Ropt = 200, Rout = 400, hasCloak = false, beamShip = false, curMode = 0;
const EX = new Float64Array(NP + 2), EY = new Float64Array(NP + 2), EVX = new Float64Array(NP + 2), EVY = new Float64Array(NP + 2);
const FX = new Float64Array(NP + 2), FY = new Float64Array(NP + 2);
const MX = new Float64Array(NS + 1), MY = new Float64Array(NS + 1);
const MAXT = 14, MAXH = 4;
const TX = [], TY = [];
for (let i = 0; i < MAXT; i++) { TX.push(new Float64Array(NS + 1)); TY.push(new Float64Array(NS + 1)); }
const TR = new Float64Array(MAXT), TW = new Float64Array(MAXT), TD = new Float64Array(MAXT), TK = new Int32Array(MAXT), TS = new Int32Array(MAXT);
const HX = new Float64Array(MAXH), HY = new Float64Array(MAXH), HVX = new Float64Array(MAXH), HVY = new Float64Array(MAXH), HR = new Float64Array(MAXH), HD = new Float64Array(MAXH), HTR = new Float64Array(MAXH), HAC = new Float64Array(MAXH), HMX = new Float64Array(MAXH), HG = new Float64Array(MAXH), HK = new Int32Array(MAXH);
const hx = new Float64Array(MAXH), hy = new Float64Array(MAXH), hvx = new Float64Array(MAXH), hvy = new Float64Array(MAXH);
let nT = 0, nH = 0, zones = [], wells = [], rocks = [], hz = [];
let T = 0, ME, EN, VIEW, live = false, shapeOn = false, E = 0, MR = 10, ER = 10;
let bx = 0, by = 0, br = 100, gm = 0, slR = 0;
let thrustNow = 0, maxNow = 0, turnStep = 0, shutK = 0, frozK = 0, enShutK = 0, enTurn = 0, enA = 0, enSp = 0, enProtK = 0, OFFW = 1, enRam = 0, enRamK = 0;
let aimOff = 0, focus = null, engage = true, kD = 0.0035, crewVal = 10, pu = null;
let simCost = 1000, simUsed = 0;
let ages = {}, prevEn = null, prevT = 0, eax = 0, eay = 0, hist = [], lastEn = null, lastEnT = 0;
let prevCrew = -1, prevEnCrew = -1, lost = { body: 0, rock: 0, shot: 0, beam: 0 }, uses = [0, 0], modUse = [0, 0], dealt = 0, lastLog = 0, logEnd = false, logLow = false, lines = 0;
let prevNear = '', prevE = -1, prevOut = [false, false], latchMe = 0, latchEn = 0, prevP = [0, 0], prevD = 0, sumP = [0, 0], missLog = 0;
let homIds = {}, homN = 0, homHit = 0, uMul = 1, expGun = 0, prevExp = [0, 0];
let myDrones = {}, launched = 0, latched = 0;

function df(v, d) { return v === undefined || v === null ? d : v; }
function wr(a) { return a - TAU * Math.round(a / TAU); }
function wdx(d) { return d - AW * Math.round(d / AW); }
function wdy(d) { return d - AH * Math.round(d / AH); }
function say(s) { if (lines < 55) { lines++; log(s); } }
function homP(w) { return Math.min(0.8, (4 * w.hp0 + homHit) / (4 + homN)); }

function statusVal(s) {
  if (!s) return 0;
  const d = df(s.duration, 1);
  return s.kind === 'shutdown' ? 1.5 * d : s.kind === 'freeze' ? 0.8 * d : 0.5 * d;
}

function mk(ab, slot) {
  ab = ab || { type: 'none' };
  const w = { ab, slot, type: ab.type, cost0: df(ab.energyCost, df(COST[ab.type], 0)), cost: 1, atk: false, dmg: 0, n: 1, spread: 0, spacing: 0, offs: [0], speed: 0, life: 0, range: 0, tol: 0, free: false, hom: null, hp0: 0.3, grav: false, inh: 1, rad: 0, blast: 0, lat: 0, muz: 0, cap: 0, kind: '', charge: 0, lag: 0, p: 0, e: 0, short: 0, misses: 0, st: { hold: false, on: false, id: null, ft: null, t0: -9, last: -9 } };
  const rate = slot ? 4 : 8;
  w.cost = Math.max(0.3, w.cost0);
  w.cap = w.cost * rate;
  if (ab.type === 'projectile') {
    w.speed = Math.max(1, df(ab.speed, 500));
    w.life = df(ab.lifetime, 1);
    if (!(w.life > 0)) w.life = 8;
    w.rad = df(ab.radius, 3);
    w.grav = !!ab.gravity;
    w.inh = ab.inheritVelocity === false ? 0 : df(ab.inheritFraction, 1);
    w.n = Math.max(1, df(ab.count, 1));
    w.spread = w.n > 1 ? df(ab.spread, 0) * RAD : 0;
    w.spacing = df(ab.spacing, 0);
    let d = df(ab.damage, 1);
    if (ab.explode) d = Math.max(ab.triggerRadius ? d : 0, df(ab.explode.damage, 1));
    if (ab.corrode) d += df(ab.corrode.damage, 1) * df(ab.corrode.ticks, 1) * 0.9;
    if (ab.flak) d += df(ab.flak.damage, 1);
    if (ab.burst) d += 0.12 * df(ab.burst.count, 1) * df(ab.burst.damage, 1);
    if (ab.zone) d += 0.35 * df(ab.zone.damagePerSecond, 1) * df(ab.zone.duration, 1);
    if (ab.well) d += 1.5;
    if (ab.tether) d += 2;
    d += statusVal(ab.status);
    if (ab.holdCharge) d *= (1 + df(ab.holdCharge.maxMultiplier, 1)) / 2;
    if (ab.salvo) d *= Math.max(1, df(ab.salvo.count, 1) * 0.7);
    w.dmg = d;
    let bl = 0;
    if (ab.explode && (ab.explode.proximity || ab.fuse)) bl = Math.max(bl, df(ab.explode.radius, 0) * 0.6);
    if (ab.flak) bl = Math.max(bl, df(ab.flak.radius, 0) * 0.6);
    if (ab.triggerRadius) bl = Math.max(bl, ab.triggerRadius * 0.9);
    if (ab.zone) bl = Math.max(bl, df(ab.zone.radius, 0) * 0.6);
    if (ab.burst) bl = Math.max(bl, 10);
    w.blast = bl;
    if (ab.muzzles && ab.muzzles.length) {
      let my = 0;
      for (const m of ab.muzzles) my = Math.max(my, Math.abs(df(m.y, 0)));
      w.lat = Math.min(0.5 * my, S.radius * 0.5);
      w.muz = df(ab.muzzles[0].y, 0);
    }
    if (ab.sides && ab.sides.length) w.offs = ab.sides.map(a => a * RAD);
    w.range = w.speed * w.life;
    if (ab.homing) w.hom = { tr: df(ab.homing.turnRate, 90) * RAD, acc: df(ab.homing.acceleration, 0), max: df(ab.homing.maxSpeed, w.speed) };
    else if (ab.drift) w.hom = { tr: 1.0, acc: df(ab.drift.acceleration, 0), max: df(ab.drift.maxSpeed, w.speed) };
    if (w.hom) {
      w.hp0 = Math.min(0.7, 0.12 + (w.hom.tr / RAD) * 0.002);
      if (Math.max(w.hom.max, w.speed) < S.maxSpeed * 1.1) w.hp0 *= 0.6;
    }
    if (ab.aimsItself) w.free = true;
    if (w.spread > 5) w.free = true;
    w.tol = w.spread / 2;
    if (ab.orbit) w.kind = 'orbit';
    else if (ab.spawnAt === 'enemy') { w.kind = 'spawn'; w.atk = true; w.free = true; w.range = df(ab.range, 400); }
    else if (!w.hom && (w.speed < 160 || (ab.triggerRadius && w.range < 500))) w.kind = 'mine';
    else {
      w.kind = 'gun'; w.atk = true;
      if (w.hom) w.range = Math.max(w.speed * 0.8, Math.min(w.hom.max, 900)) * Math.min(w.life, 5) * 0.65;
    }
    if (w.dmg <= 0) w.dmg = 0.3;
  } else if (ab.type === 'beam') {
    w.kind = 'beam'; w.atk = true;
    w.range = df(ab.range, 250);
    w.dmg = df(ab.damage, 1) + df(ab.crewStolen, 0) * 0.8 + df(ab.energyDrain, 0) * 0.35 + statusVal(ab.status);
    if (w.dmg <= 0) w.dmg = 0.3;
    w.tol = df(ab.sweepArc, 0) * RAD * 0.42;
    w.charge = df(ab.chargeTime, 0);
    if (ab.sweepArc > 0) w.lag = Math.min(0.5, df(ab.sweepTime, 0.5) * 0.45);
    if (ab.autoAim) w.free = true;
    if (w.charge > 0) w.cap = w.cost / (w.charge + 0.12);
  } else if (ab.type === 'channel') {
    w.range = df(ab.range, 350);
    if (df(ab.damagePerSecond, 0) > 0) {
      w.kind = 'chan'; w.atk = true;
      w.dmg = ab.damagePerSecond;
      w.cost = Math.max(0.5, df(ab.drainPerSecond, 5));
      w.cap = w.cost;
      w.tol = df(ab.trackArc, 0) * RAD * 0.5;
    } else if (ab.trail) w.kind = 'trail';
    else w.kind = 'tractor';
  } else w.kind = ab.type;
  w.dmg0 = w.dmg; w.life0 = w.life; w.range0 = w.range;
  return w;
}

function hitsAt(w, d) {
  if (w.n <= 1) return 1;
  const R = S.radius + w.rad;
  if (w.spread > 0) {
    const h = w.n * 2 * Math.atan(R / Math.max(20, d)) / w.spread;
    return w.spread > 5 ? Math.min(w.n, h) : Math.max(1, Math.min(w.n, h));
  }
  if (w.spacing > 0) return Math.min(w.n, Math.max(1, Math.floor(2 * R / w.spacing) + 1));
  return w.n;
}

function pDist(w, d) {
  const R = S.radius, edge = Math.max(0, d - 2 * R);
  if (w.kind === 'beam' || w.kind === 'chan') return edge + w.short <= w.range * 0.99 ? (w.charge > 0 ? 0.75 : 1) : 0;
  if (w.kind === 'spawn') return d <= w.range ? 0.65 : 0;
  const tof = edge / Math.max(60, w.speed);
  const hr = R + w.rad + w.blast - w.lat, U = 0.35 * S.thrust * tof * tof;
  let p = hr / (hr + U);
  if (tof > w.life * 0.95) p = 0;
  if (w.hom && d <= w.range) p = Math.max(p, w.hp0);
  if (w.ab.aimsItself) p *= 0.8;
  return p;
}

function buildTables() {
  const def = weps[0].atk ? 0 : weps[1].atk ? 1 : 0;
  const twoGuns = weps[0].atk && weps[1].atk && !(weps[0].hom && weps[1].hom);
  maxEff = 0.0001;
  const rangeEff = new Float64Array(NB);
  let maxRE = 0.0001;
  for (let b = 0; b < NB; b++) {
    const d = (b + 0.5) * BIN;
    let best = 0, bi = def;
    for (let i = 0; i < 2; i++) {
      const w = weps[i];
      if (!w.atk) continue;
      const e = pDist(w, d) * w.dmg * hitsAt(w, d) / w.cost;
      if (e > best) { best = e; bi = i; }
      if (!(w.hom && twoGuns) && e > rangeEff[b]) rangeEff[b] = e;
    }
    const w = weps[bi];
    effT[b] = best; capT[b] = w.cap; widT[b] = bi;
    tolT[b] = w.free ? 4 : w.tol + Math.asin(Math.min(1, (S.radius + w.rad) / Math.max(d, 1))) * 0.7 + (w.hom ? 0.4 : 0);
    tofT[b] = w.kind === 'gun' && !w.free ? Math.min(w.life, Math.max(0, d - S.radius) / Math.max(60, w.speed)) : 0;
    inhT[b] = w.inh;
    if (best > maxEff) maxEff = best;
    if (rangeEff[b] > maxRE) maxRE = rangeEff[b];
  }
  Rmax = 0; Ropt = 0;
  for (let b = 0; b < NB; b++) {
    const d = (b + 0.5) * BIN;
    if (rangeEff[b] > 0.25 * maxRE) Rmax = d;
    if (rangeEff[b] >= 0.6 * maxRE) Ropt = d;
  }
  if (!Rmax) {
    const carrier = weps[0].type === 'summon' || weps[1].type === 'summon';
    Rmax = carrier ? 550 : 400; Ropt = carrier ? 480 : 300;
  }
  Ropt = Math.max(2 * S.radius + 40, Ropt * 0.88);
  Rmax = Math.max(Rmax, Ropt + 20);
  Rout = Math.min(1300, Rmax * 1.25 + 40);
  const mw = weps[widT[Math.min(NB - 1, (Ropt / BIN) | 0)]];
  beamShip = mw.kind === 'beam' || mw.kind === 'chan';
}

function modeChange(mode) {
  curMode = mode;
  let tf = null;
  for (const w of weps) if (w.type === 'transform') tf = w.ab;
  if (!tf) return;
  const dm = mode === 1 ? df(tf.damageMultiplier, 1) : 1, lm = mode === 1 ? df(tf.lifetimeMultiplier, 1) : 1;
  for (const w of weps) {
    if (!w.atk) continue;
    w.dmg = w.dmg0 * dm;
    if (w.type === 'projectile' && w.kind !== 'spawn') { w.life = w.life0 * lm; w.range = w.range0 * lm; }
  }
  buildTables();
}

function start(match) {
  M = match; S = match.ship;
  AW = M.arena.width; AH = M.arena.height;
  soft2 = M.gravitySoftening * M.gravitySoftening;
  sling = M.slingshot || { radiusMultiplier: 1, maxSpeedMultiplier: 1, thrustMultiplier: 1, fallMultiplier: 1 };
  absMax = df(M.absoluteMaxSpeed, 900);
  weps = [mk(S.primary, 0), mk(S.secondary, 1)];
  hasCloak = weps[0].type === 'cloak' || weps[1].type === 'cloak';
  crewVal = S.crew;
  kD = 0.0035 * S.crew / 15;
  buildTables();
  say(S.id + ' ' + weps[0].kind + '/' + weps[1].kind + ' Ropt=' + Math.round(Ropt) + ' Rmax=' + Math.round(Rmax) + ' eff=' + maxEff.toFixed(2));
}

// ---------- shot simulation ----------
let qMiss = 0, qT = 0, qErr = 0, qBlk = false, qVx = 0, qVy = 0;
function shotSim(w, dir, PX, PY, i0, x0, y0, vx0, vy0, life, latY) {
  const c = Math.cos(dir), s = Math.sin(dir);
  let x = x0 + c * MR - s * latY, y = y0 + s * MR + c * latY;
  let vx = vx0 * w.inh + c * w.speed, vy = vy0 * w.inh + s * w.speed;
  const sp = Math.sqrt(vx * vx + vy * vy);
  if (sp > absMax) { vx *= absMax / sp; vy *= absMax / sp; }
  qVx = vx; qVy = vy;
  const n = Math.max(1, Math.min(Math.ceil(life / H), NP - i0 - 1));
  let best = 1e18, bt = 0, bmx = 0, bmy = 0;
  let rx = PX[i0] - x, ry = PY[i0] - y;
  const br2 = br * br;
  qBlk = false;
  for (let i = 0; i < n; i++) {
    if (w.grav) {
      const gx = bx - x, gy = by - y, q = gx * gx + gy * gy + soft2, g = gm / (q * Math.sqrt(q));
      vx += g * gx * H; vy += g * gy * H;
    }
    x += vx * H; y += vy * H;
    const r1x = PX[i0 + i + 1] - x, r1y = PY[i0 + i + 1] - y;
    const ddx = r1x - rx, ddy = r1y - ry;
    let u = -(rx * ddx + ry * ddy) / (ddx * ddx + ddy * ddy + 1e-9);
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    const mx = rx + ddx * u, my = ry + ddy * u, m2 = mx * mx + my * my;
    if (m2 < best) { best = m2; bt = (i + u) * H; bmx = mx; bmy = my; }
    else if (m2 > best + 40000) break;
    const ox = x - bx, oy = y - by;
    if (ox * ox + oy * oy < br2) { if (bt >= i * H) qBlk = true; break; }
    rx = r1x; ry = r1y;
  }
  qMiss = Math.sqrt(best); qT = bt;
  qErr = Math.atan2(c * bmy - s * bmx, w.speed * bt + MR + c * bmx + s * bmy);
}

function solveAim(w, PX, PY, i0, x, y, vx, vy, latY) {
  let ang = Math.atan2(PY[i0] - y, PX[i0] - x);
  if (w.kind !== 'gun' || w.free) return ang;
  for (let it = 0; it < 5; it++) {
    shotSim(w, ang, PX, PY, i0, x, y, vx, vy, w.life * 1.5 + 0.1, latY);
    if (qBlk && it > 1) break;
    ang += qErr;
    if (Math.abs(qErr) < 0.002) break;
  }
  return ang;
}

function rockBlock(x, y, vx, vy, tt, rad) {
  for (const r of rocks) {
    const dx = r.x - x, dy = r.y - y, wx = r.vx - vx, wy = r.vy - vy;
    const vv = wx * wx + wy * wy + 1e-6;
    let u = -(dx * wx + dy * wy) / vv;
    if (u < 0 || u > tt) continue;
    const mx = dx + wx * u, my = dy + wy * u, R = r.r + rad;
    if (mx * mx + my * my < R * R) return true;
  }
  return false;
}

function losBlocked(x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy + 1e-6;
  const u = ((bx - x1) * dx + (by - y1) * dy) / l2;
  if (u > 0 && u < 1) {
    const px = x1 + dx * u - bx, py = y1 + dy * u - by;
    if (px * px + py * py < br * br) return true;
  }
  return false;
}
function losRock(x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy + 1e-6;
  for (const r of rocks) {
    const u = ((r.x - x1) * dx + (r.y - y1) * dy) / l2;
    if (u <= 0 || u >= 1) continue;
    const px = x1 + dx * u - r.x, py = y1 + dy * u - r.y;
    if (px * px + py * py < r.r * r.r) return true;
  }
  return false;
}

// chance that weapon w hits when fired with the nose at ang
function hitP(w, ang, i0) {
  if (!live) return 0;
  if (EN.invulnerable > 0.15) return 0;
  const tt = i0 * H, x = ME.x + ME.vx * tt, y = ME.y + ME.vy * tt;
  const dx = EX[i0] - x, dy = EY[i0] - y, d = Math.sqrt(dx * dx + dy * dy), dir = Math.atan2(dy, dx);
  let evade = 1;
  if (EN.buff > 0) for (const q of weps) if (q.type === 'buff') evade = 1 - df(q.ab.evadeChance, 0);
  if (w.kind === 'spawn') return EN.shield > 0.2 || d > w.range ? 0 : 0.65 * evade;
  if (w.kind === 'beam' || w.kind === 'chan') {
    const chg = w.ab.firesOnRelease ? 0 : w.charge;
    if (EN.shield > 0.05 + chg + w.lag * 0.7) return 0;
    if (d - MR - ER + w.short > w.range * (w.lag > 0 ? 0.97 : 0.995)) return 0;
    if (!w.free) {
      const err = Math.abs(wr(ang - dir));
      const slack = chg > 0 ? Math.min(1.2, ME.turnRate * chg * 0.7) : 0;
      if (err > w.tol + slack + Math.asin(Math.min(1, ER * 0.88 / Math.max(d, 1)))) return 0;
    }
    if (losBlocked(x, y, EX[i0], EY[i0])) return 0;
    if (!w.ab.pierces && losRock(x, y, EX[i0], EY[i0])) return 0;
    return evade * (chg > 0 ? 0.8 : 1);
  }
  let bp = 0;
  const thr = EN.thrust || S.thrust;
  for (const off of w.offs) {
    const dd = w.free ? dir : ang + off;
    if (!w.free && Math.abs(wr(dd - dir)) > 1.4 + w.spread / 2) continue;
    shotSim(w, dd, EX, EY, i0, x, y, ME.vx, ME.vy, w.life * 0.98, 0);
    const miss = qMiss, tf = qT;
    let p = 0;
    if (!qBlk && EN.shield < tf + 0.02) {
      const hr = ER + w.rad + w.blast - w.lat + (w.spread > 0 ? Math.tan(Math.min(1.2, w.spread / 2)) * w.speed * tf : 0);
      const U = 0.35 * thr * tf * tf * uMul + 1;
      const lo = Math.max(-hr, miss - U), hi = Math.min(hr, miss + U);
      p = Math.max(0, hi - lo) / (2 * U);
      if (p > 1) p = 1;
      if (tf >= w.life * 0.97 && miss > hr) p = 0;
      if (p > 0 && !w.ab.piercesRocks && !w.ab.pierces && rockBlock(x, y, qVx, qVy, tf, w.rad)) p = 0;
    }
    if (w.hom && d < w.range && d > 110 && Math.abs(wr(dd - dir)) < 0.5 && !losBlocked(x, y, EX[i0], EY[i0]) && !losRock(x, y, EX[i0], EY[i0]) && EN.shield < 0.3) p = Math.max(p, homP(w));
    if (p > bp) bp = p;
  }
  return bp * evade;
}

// ---------- planner ----------
function sim(mode, hd, nth, m) {
  simUsed += simCost;
  let x = m.x, y = m.y, vx = m.vx, vy = m.vy, a = m.a, ea = enA, cost = 0, mask = m.mask, puHit = false, flareHit = false, rammed = false, ramCost = 0;
  const hmask = m.hmask, prot = m.prot, sp = m.sp, touch = MR + ER + 4;
  for (let i = 0; i < nH; i++) { hx[i] = HX[i]; hy[i] = HY[i]; hvx[i] = HVX[i]; hvy[i] = HVY[i]; }
  let hhit = hmask;
  const crashD = br + MR + 3, crashD2 = crashD * crashD, softD2 = (crashD + 40) * (crashD + 40), slD = Math.max(1, slR - br);
  let dx = EX[0] - x, dy = EY[0] - y, d = Math.sqrt(dx * dx + dy * dy), b = (d / BIN) | 0;
  if (b >= NB) b = NB - 1;
  let aimD = Math.atan2(dy + (EVY[0] - vy * inhT[b]) * tofT[b], dx + (EVX[0] - vx * inhT[b]) * tofT[b]);
  let err = 0;
  for (let k = 0; k < NS; k++) {
    let tgt;
    if (mode === 1 && k < nth) tgt = hd;
    else if (focus !== null && k < 8) tgt = Math.atan2(FY[2 * k] - y, FX[2 * k] - x) - aimOff;
    else tgt = aimD - aimOff;
    let da = tgt - a;
    da -= TAU * Math.round(da / TAU);
    const act = k < m.ms;
    let on = k < nth && da < 0.9 && da > -0.9;
    let tr = act ? m.rm * turnStep : turnStep;
    if (k < frozK) tr = 0;
    if (k < shutK) { tr = 0; on = false; }
    da = da > tr ? tr : da < -tr ? -tr : da;
    da *= 0.5;
    const thr0 = act ? thrustNow * m.tm : thrustNow, mx0 = act ? maxNow * m.mm : maxNow;
    const grav = act && m.ng ? 0 : gm;
    const px = x, py = y;
    for (let j = 0; j < 2; j++) {
      a += da;
      const gx = bx - x, gy = by - y, d2 = gx * gx + gy * gy, q = d2 + soft2;
      let g = grav / (q * Math.sqrt(q)), th = thr0, mx = mx0;
      const bd = Math.sqrt(d2);
      if (bd < slR) {
        let f = (slR - bd) / slD;
        if (f > 1) f = 1;
        th *= 1 + (sling.thrustMultiplier - 1) * f;
        mx *= 1 + (sling.maxSpeedMultiplier - 1) * f;
        if (vx * gx + vy * gy > 0) g *= 1 + (sling.fallMultiplier - 1) * f;
      }
      vx += g * gx * H; vy += g * gy * H;
      if (on) {
        const s0 = vx * vx + vy * vy;
        let nx = vx + Math.cos(a) * th * H, ny = vy + Math.sin(a) * th * H;
        const s1 = nx * nx + ny * ny;
        if (s1 > mx * mx && s1 > s0) {
          const f = Math.max(mx, Math.sqrt(s0)) / Math.sqrt(s1);
          nx *= f; ny *= f;
        }
        vx = nx; vy = ny;
      }
      x += vx * H; y += vy * H;
      const cx = x - bx, cy = y - by, c2 = cx * cx + cy * cy;
      if (c2 < softD2) {
        if (c2 < crashD2) return cost + (crewVal * 2 + 15) * (1 - 0.02 * k);
        cost += 0.08;
      }
    }
    for (let i = 0; i < wells.length; i++) {
      const w = wells[i], gx = w.x + w.vx * k * 0.1 - x, gy = w.y + w.vy * k * 0.1 - y, d2 = gx * gx + gy * gy;
      if (d2 < w.reach * w.reach) {
        const q = d2 + 900, g = w.gm / (q * Math.sqrt(q));
        vx += g * gx * 0.1; vy += g * gy * 0.1;
        if (d2 < (w.r + MR + 5) * (w.r + MR + 5) && w.r > 0) cost += 3;
      }
    }
    // straight threats
    const safe = k < prot;
    for (let i = 0; i < nT; i++) {
      if (k >= TK[i]) continue;
      const r0x = TX[i][k] - px, r0y = TY[i][k] - py, r1x = TX[i][k + 1] - x, r1y = TY[i][k + 1] - y;
      const ddx = r1x - r0x, ddy = r1y - r0y, l2 = ddx * ddx + ddy * ddy + 1e-9;
      let u = -(r0x * ddx + r0y * ddy) / l2;
      u = u < 0 ? 0 : u > 1 ? 1 : u;
      const qx = r0x + ddx * u, qy = r0y + ddy * u, W = TW[i], R = TR[i] + W, m2 = qx * qx + qy * qy;
      if (m2 < R * R && !(mask & (1 << i)) && !safe) {
        const md = Math.sqrt(m2);
        let p = (R - md) / W;
        if (p >= 1) { p = 1; mask |= 1 << i; }
        cost += TD[i] * p * (1 - 0.02 * k);
      }
    }
    for (let i = 0; i < nH; i++) {
      if (k >= HK[i] || (hhit & (1 << i))) continue;
      const rx = x - hx[i], ry = y - hy[i];
      let va = Math.atan2(hvy[i], hvx[i]), s = Math.sqrt(hvx[i] * hvx[i] + hvy[i] * hvy[i]);
      let q = Math.atan2(ry, rx) - va;
      q -= TAU * Math.round(q / TAU);
      const lim = HTR[i] * 0.1;
      va += q > lim ? lim : q < -lim ? -lim : q;
      if (s < HMX[i]) s = Math.min(HMX[i], s + HAC[i] * 0.1);
      const gx = bx - hx[i], gy = by - hy[i], gq = gx * gx + gy * gy + soft2, gg = HG[i] * gm / (gq * Math.sqrt(gq)) * 0.1;
      const nvx = Math.cos(va) * s + gg * gx, nvy = Math.sin(va) * s + gg * gy;
      hvx[i] = nvx; hvy[i] = nvy;
      const ox = hx[i] - px, oy = hy[i] - py;
      hx[i] += nvx * 0.1; hy[i] += nvy * 0.1;
      const nx = hx[i] - x, ny = hy[i] - y, ddx = nx - ox, ddy = ny - oy;
      let u = -(ox * ddx + oy * ddy) / (ddx * ddx + ddy * ddy + 1e-9);
      u = u < 0 ? 0 : u > 1 ? 1 : u;
      const qx = ox + ddx * u, qy = oy + ddy * u;
      if (qx * qx + qy * qy < HR[i] * HR[i]) {
        hhit |= 1 << i;
        if (!safe) cost += HD[i] * (1 - 0.015 * k);
      }
    }
    for (let i = 0; i < zones.length; i++) {
      const z = zones[i], zx = z.x + z.vx * k * 0.1 - x, zy = z.y + z.vy * k * 0.1 - y, R = z.r + MR + 6;
      if (zx * zx + zy * zy < R * R && k * 0.1 < z.left && !safe) cost += z.dps * 0.1;
    }
    // duel geometry
    const e2 = 2 * (k + 1), odx = dx, ody = dy;
    dx = EX[e2] - x; dy = EY[e2] - y;
    const dd2 = dx * dx + dy * dy;
    d = Math.sqrt(dd2);
    b = (d / BIN) | 0;
    if (b >= NB) b = NB - 1;
    const tf = tofT[b], ih = inhT[b], evx = EVX[e2], evy = EVY[e2];
    aimD = Math.atan2(dy + (evy - vy * ih) * tf, dx + (evx - vx * ih) * tf);
    if (live) {
      let q = Math.atan2(-dy + (vy - evy * ih) * tf, -dx + (vx - evx * ih) * tf) - ea;
      q -= TAU * Math.round(q / TAU);
      const lim = k < enShutK ? 0 : enTurn;
      const mv = q > lim ? lim : q < -lim ? -lim : q;
      ea += mv;
      const ef = effT[b];
      // running into the enemy costs both ships crew: look at the closest point between the steps
      const cdx = dx - odx, cdy = dy - ody, cl2 = cdx * cdx + cdy * cdy + 1e-9;
      let cu = -(odx * cdx + ody * cdy) / cl2;
      cu = cu < 0 ? 0 : cu > 1 ? 1 : cu;
      const cxx = odx + cdx * cu, cyy = ody + cdy * cu, cm2 = cxx * cxx + cyy * cyy;
      if (cm2 < (touch + 40) * (touch + 40)) {
        const pc = Math.min(1, (touch + 40 - Math.sqrt(cm2)) / 40);
        if (m.ram > 0 && act) {
          if (!rammed && pc >= 1) { rammed = true; if (k >= enProtK) cost -= m.ram * 0.7 * (1 - 0.02 * k); }
        } else if (!safe) {
          const dm = Math.max(1, Math.min(7, Math.sqrt(cl2) * 10 / 90));
          let c = dm * 0.8;
          if (dm >= ME.crew) c = dm + 2 + 0.25 * crewVal;
          else if (EN.crew <= dm * 0.8 && ME.crew > dm + 2) c = 0;
          if (k < enRamK) c += enRam;
          c *= pc * (1 - 0.02 * k);
          if (c > ramCost) ramCost = c;
        }
      }
      if (ef > 0) {
        const u = ((bx - x) * dx + (by - y) * dy) / dd2;
        let blocked = false;
        if (u > 0 && u < 1) {
          const ox = x + dx * u - bx, oy = y + dy * u - by;
          blocked = ox * ox + oy * oy < br * br;
        }
        if (!blocked) {
          const tl = tolT[b], cp = capT[b], dis = 0.1 * (1 - 0.02 * k);
          err = a + aimOff - aimD;
          err -= TAU * Math.round(err / TAU);
          if (err < 0) err = -err;
          if (k >= enProtK) {
            const g = err < tl ? 1 : Math.max(0, 0.3 - 0.2 * (err - tl));
            cost -= OFFW * g * ef * (sp < cp ? sp : cp) * dis * (act ? m.om : 1);
          }
          if (k >= enShutK) {
            const e = Math.abs(q - mv);
            const g = e < tl ? 1 : Math.max(0, 0.3 - 0.2 * (e - tl));
            cost += 0.85 * g * ef * (enSp < cp ? enSp : cp) * dis * (safe ? m.sv : act ? 1 - m.ev : 1);
          }
        }
      }
    }
    if (pu !== null && !puHit) {
      const tt = (k + 1) * 0.1, qx = pu.x + pu.vx * tt - x, qy = pu.y + pu.vy * tt - y, R = pu.r + MR;
      if (qx * qx + qy * qy < R * R && tt >= pu.arriving && tt < pu.left) { puHit = true; cost -= 0.18 * crewVal * (1 - 0.02 * k); }
    }
    for (let i = 0; i < hz.length; i++) {
      const h = hz[i], tt = (k + 1) * 0.1, rx = x - bx, ry = y - by;
      if (h.type === 'flare') {
        if (flareHit) continue;
        const rd = Math.sqrt(rx * rx + ry * ry);
        if (rd < h.reach + h.thick) {
          const q = Math.abs(wr(Math.atan2(ry, rx) - h.angle));
          if (q < h.half + 1.4 * MR / rd) {
            const fr = h.firing ? h.front + h.speed * tt : h.speed * (tt - h.left);
            if (fr > 0 && fr >= rd - MR - 20 && fr - h.speed * 0.1 - h.thick <= rd + MR) { flareHit = true; if (!safe) cost += 0.25 * crewVal + 1.5; }
            else if (k === NS - 1 && fr < rd) cost += 0.12 * crewVal;
          }
        }
      } else {
        const al = Math.abs(rx * h.c + ry * h.s), la = Math.abs(ry * h.c - rx * h.s);
        if (al < h.reach && la < h.half + MR + 10) {
          if (h.firing ? tt < h.left : tt > h.left) cost += 0.012 * crewVal + 0.05;
          else if (k === NS - 1 && !h.firing) cost += 0.05 * crewVal;
        }
      }
    }
  }
  cost += ramCost;
  // end of horizon
  for (let i = 0; i < nH; i++) {
    if (hhit & (1 << i)) continue;
    const rx = x - hx[i], ry = y - hy[i];
    if (HK[i] >= NS && rx * rx + ry * ry < 40000) cost += HD[i] * 0.25;
  }
  const rx = x - bx, ry = y - by, rd = Math.sqrt(rx * rx + ry * ry), vr = (rx * vx + ry * vy) / rd;
  if (vr < 0) {
    const eta = (rd - br - MR) / -vr;
    if (eta < 3) {
      const h = rx * vy - ry * vx, en = (vx * vx + vy * vy) / 2 - gm / rd;
      const ecc = Math.sqrt(Math.max(0, 1 + 2 * en * h * h / (gm * gm + 1e-6)));
      const rp = h * h / ((gm + 1e-6) * (1 + ecc));
      const lim = (br + MR) * 1.25;
      if (rp < lim) cost += crewVal * 0.6 * (1 - eta / 3) * Math.min(1, 0.3 + (lim - rp) / lim);
    }
  }
  if (shapeOn) {
    const fx = EX[2 * NS] + EVX[2 * NS] * 0.6 - x - vx * 0.6, fy = EY[2 * NS] + EVY[2 * NS] * 0.6 - y - vy * 0.6;
    const fd = Math.sqrt(fx * fx + fy * fy);
    if (engage) cost += kD * Math.max(0, fd - Ropt);
    else cost += kD * 1.1 * Math.max(0, Rout - fd) + kD * 0.4 * Math.max(0, fd - 1.8 * Rout);
    let e = a + aimOff - aimD;
    e -= TAU * Math.round(e / TAU);
    cost += 0.012 * crewVal * Math.abs(e);
  }
  if (pu !== null && !puHit) {
    const qx = pu.x + pu.vx * 2 - x - vx * 0.3, qy = pu.y + pu.vy * 2 - y - vy * 0.3;
    cost += 0.12 * crewVal * Math.min(1, Math.sqrt(qx * qx + qy * qy) / 900);
  }
  if (focus !== null && mode === 0) cost -= 0.4 * focus.val;
  return cost;
}

function spendRate(en) { return Math.max(0, en) / 1.8 + S.energy.regenPerSecond; }

function baseMod() {
  const m = { x: ME.x, y: ME.y, vx: ME.vx, vy: ME.vy, a: ME.angle, sp: spendRate(E), prot: Math.floor(Math.max(ME.shield, ME.invulnerable) * 10), sv: 0, ms: 0, tm: 1, mm: 1, rm: 1, om: 1, ev: 0, ng: false, ram: 0, mask: 0, hmask: 0, bonus: 0 };
  if (ME.buff > 0.05) for (const w of weps) if (w.type === 'buff') {
    // thrust, speed and turning are already in what the view says of us
    m.ms = Math.ceil(ME.buff * 10);
    m.om = df(w.ab.damageMultiplier, 1); m.ev = df(w.ab.evadeChance, 0); m.ng = !!w.ab.ignoreGravity; m.ram = df(w.ab.ramDamage, 0);
  }
  return m;
}

let bMode = 0, bHd = 0, bNth = 0;
function plan(m, aimDir, full, limit) {
  let best = 1e9;
  const n0 = [20, 0, 8, 3];
  for (let i = 0; i < 4; i++) {
    const c = sim(0, 0, n0[i], m);
    if (c < best) { best = c; bMode = 0; bHd = 0; bNth = n0[i]; }
    if (!full && i === 1) break;
  }
  const durs = full ? [20, 8, 3] : [20, 7], nh = full ? 16 : 8;
  for (let j = 0; j < durs.length; j++) {
    for (let i = 0; i < nh; i++) {
      if (simUsed > limit) return best;
      const hd = aimDir + i * TAU / nh;
      const c = sim(1, hd, durs[j], m);
      if (c < best) { best = c; bMode = 1; bHd = hd; bNth = durs[j]; }
    }
  }
  if (full && bMode === 1) {
    // look closer round the best course
    const h0 = bHd, n1 = bNth, st = TAU / 48, tries = n1 === 20 ? [20, 13] : n1 === 8 ? [8, 5, 12] : [3, 5];
    for (let j = 0; j < tries.length; j++) {
      for (let i = -1; i <= 1; i++) {
        if (i === 0 && j === 0) continue;
        if (simUsed > limit) return best;
        const hd = h0 + i * st, c = sim(1, hd, tries[j], m);
        if (c < best) { best = c; bHd = hd; bNth = tries[j]; }
      }
    }
  }
  return best;
}

// ---------- perception ----------
function weaponOfShot(s) {
  let r = null;
  for (const w of weps) {
    if (w.type !== 'projectile') continue;
    if (Math.abs(w.rad - s.r) < 0.35 || w.ab.holdCharge) { r = w; if (!!w.ab.homing === !!s.homing) return w; }
  }
  return r;
}

function lethal(d) { return d >= ME.crew ? d * 1.5 + 2 : d; }

function addThreat(list, x, y, vx, vy, R, W, dmg, left, grav, isShot, thr) {
  const px = new Array(NS + 1), py = new Array(NS + 1);
  let bk = 0;
  const K = left === null || left === undefined ? NS : Math.min(NS, Math.ceil(left * 10));
  px[0] = x; py[0] = y;
  for (let k = 0; k < NS; k++) {
    if (grav) {
      const gx = bx - x, gy = by - y, q = gx * gx + gy * gy + soft2, g = gm / (q * Math.sqrt(q));
      vx += g * gx * 0.1; vy += g * gy * 0.1;
    }
    const ox = x - MX[k], oy = y - MY[k];
    x += vx * 0.1; y += vy * 0.1;
    px[k + 1] = x; py[k + 1] = y;
    if (k < K) {
      const nx = x - MX[k + 1], ny = y - MY[k + 1], ddx = nx - ox, ddy = ny - oy;
      let u = -(ox * ddx + oy * ddy) / (ddx * ddx + ddy * ddy + 1e-9);
      u = u < 0 ? 0 : u > 1 ? 1 : u;
      const mx = ox + ddx * u, my = oy + ddy * u, tt = (k + 1) * 0.1;
      const sl = Math.sqrt(mx * mx + my * my) - R - W - 2 - 0.5 * thr * tt * tt;
      if (sl < 0) { bk = k + 1; break; }
    }
  }
  if (bk === 0) return;
  for (let k = bk; k < NS; k++) {
    if (grav) {
      const gx = bx - x, gy = by - y, q = gx * gx + gy * gy + soft2, g = gm / (q * Math.sqrt(q));
      vx += g * gx * 0.1; vy += g * gy * 0.1;
    }
    x += vx * 0.1; y += vy * 0.1;
    px[k + 1] = x; py[k + 1] = y;
  }
  list.push({ px, py, R, W, dmg: lethal(dmg), K, key: bk - dmg * 0.5, isShot });
}

function perceive(view) {
  const me = ME;
  // own coasting path
  let x = me.x, y = me.y, vx = me.vx, vy = me.vy;
  MX[0] = x; MY[0] = y;
  for (let k = 0; k < NS; k++) {
    const gx = bx - x, gy = by - y, q = gx * gx + gy * gy + soft2, g = gm / (q * Math.sqrt(q));
    vx += g * gx * 0.1; vy += g * gy * 0.1;
    x += vx * 0.1; y += vy * 0.1;
    MX[k + 1] = x; MY[k + 1] = y;
  }
  const list = [], hom = [], thr = me.thrust;
  let cnt = 0;
  for (const s of view.shots) {
    const w = weaponOfShot(s);
    if (s.mine) {
      if (T - ages[s.id] < 0.4) continue;
      if (!w || w.ab.orbit || w.ab.returns || w.ab.tether || w.ab.triggerRadius || !(s.gravity || w.ab.explode || w.ab.bounces)) continue;
    }
    let R = s.r + MR, W = 12, dmg = Math.max(df(s.damage, 1), 0.3);
    if (w) {
      if (w.ab.triggerRadius) R += w.ab.triggerRadius;
      else if (w.blast > 0 && !w.ab.burst) R += w.blast;
      // a shell that shatters hurts those it narrowly misses too
      if (w.ab.burst && !s.mine && df(s.damage, 1) >= df(w.ab.damage, 1) * 0.9 && df(w.ab.damage, 1) > df(w.ab.burst.damage, 1)) W = 55;
      if (w.ab.explode || w.ab.corrode || w.ab.status || w.ab.flak) dmg = Math.max(dmg, w.dmg);
      if (w.ab.tether) dmg = Math.max(dmg, 2.5);
    }
    if (s.homing && !s.mine) {
      const h = (w && w.hom) || (weps[0].hom || weps[1].hom) || { tr: 1.5, acc: 100, max: 500 };
      const ddx = s.x - me.x, ddy = s.y - me.y;
      hom.push({ x: s.x, y: s.y, vx: s.vx, vy: s.vy, R, dmg: lethal(dmg), tr: h.tr, acc: h.acc, max: h.max, left: s.left, d: Math.sqrt(ddx * ddx + ddy * ddy), shot: true, grav: s.gravity ? 1 : 0 });
    } else if (cnt < 60) { cnt++; addThreat(list, s.x, s.y, s.vx, s.vy, R, W, dmg, s.left, s.gravity, s.gravity ? 2 : 1, thr); }
  }
  for (const dr of view.drones) {
    if (dr.mine || dr.on || dr.returning) continue;
    let sm = null;
    for (const w of weps) if (w.type === 'summon') sm = w.ab;
    let v = 0;
    if (dr.type === 'swarmer') v = df(sm && sm.damage, 1);
    else if (dr.type === 'boarder') v = df(sm && sm.crewPerSecond, 1) * df(sm && sm.boardTime, 4) * 0.8;
    else if (dr.type === 'leech') v = Math.min(5, df(sm && sm.drainPerSecond, 4) * df(sm && sm.drainTime, 6) * maxEff * 0.35);
    else if (dr.type === 'limpet') v = 2;
    if (v <= 0) continue;
    const ddx = dr.x - me.x, ddy = dr.y - me.y;
    hom.push({ x: dr.x, y: dr.y, vx: dr.vx, vy: dr.vy, R: dr.r + MR, dmg: v, tr: df(sm && sm.turnRate, 180) * RAD, acc: 200, max: df(sm && sm.speed, 260), left: null, d: Math.sqrt(ddx * ddx + ddy * ddy), shot: false, grav: 0 });
  }
  hom.sort((a, b) => a.d - b.d);
  nH = 0;
  for (const h of hom) {
    if (nH >= MAXH || h.d > 1300) break;
    HX[nH] = h.x; HY[nH] = h.y; HVX[nH] = h.vx; HVY[nH] = h.vy; HR[nH] = h.R + 2; HD[nH] = h.dmg; HTR[nH] = h.tr; HAC[nH] = h.acc; HMX[nH] = h.max; HG[nH] = h.grav;
    HK[nH] = h.left === null || h.left === undefined ? NS : Math.min(NS, Math.ceil(h.left * 10));
    nH++;
  }
  for (const r of rocks) addThreat(list, r.x, r.y, r.vx, r.vy, r.r + MR + 3, 12, 3 + r.r / 12, null, true, 0, thr);
  let trail = null;
  for (const w of weps) if (w.kind === 'trail') trail = w.ab.trail;
  if (view.walls.length) {
    let c = 0;
    for (const wl of view.walls) {
      if (wl.mine || c > 40) continue;
      c++;
      const l = Math.sqrt(wl.dx * wl.dx + wl.dy * wl.dy);
      addThreat(list, wl.x + wl.dx / 2, wl.y + wl.dy / 2, 0, 0, l / 2 + MR, 12, df(trail && trail.damage, 2), wl.left, false, 0, thr);
    }
  }
  list.sort((a, b) => a.key - b.key);
  nT = Math.min(MAXT, list.length);
  for (let i = 0; i < nT; i++) {
    const q = list[i];
    for (let k = 0; k <= NS; k++) { TX[i][k] = q.px[k]; TY[i][k] = q.py[k]; }
    TR[i] = q.R; TW[i] = q.W; TD[i] = q.dmg; TK[i] = q.K; TS[i] = q.isShot;
  }
  zones = [];
  let zdps = 2;
  for (const w of weps) if (w.ab.zone) zdps = df(w.ab.zone.damagePerSecond, 2);
  for (const z of view.zones) {
    if (z.mine) continue;
    const ddx = z.x - me.x, ddy = z.y - me.y;
    if (ddx * ddx + ddy * ddy < 1000 * 1000 && zones.length < 5) zones.push({ x: z.x, y: z.y, vx: df(z.vx, 0), vy: df(z.vy, 0), r: z.r, left: df(z.left, 5), dps: zdps });
  }
  wells = [];
  for (const w of view.wells) if (wells.length < 3) wells.push({ x: w.x, y: w.y, vx: df(w.vx, 0), vy: df(w.vy, 0), r: df(w.r, 0), gm: df(w.gm, 0), reach: df(w.reach, 300) });
  hz = [];
  for (const h of view.hazards) {
    if (hz.length >= 2) break;
    if (h.type === 'flare' && M.flares) hz.push({ type: 'flare', firing: h.phase === 'firing', left: h.left, angle: h.angle, front: df(h.front, 0), half: M.flares.spreadDegrees * RAD / 2, reach: M.flares.reach, speed: M.flares.speed, thick: M.flares.thickness });
    else if (h.type === 'jets' && M.jets) hz.push({ type: 'jets', firing: h.phase === 'firing', left: h.left, angle: h.angle, c: Math.cos(h.angle), s: Math.sin(h.angle), half: M.jets.width / 2, reach: M.jets.reach });
  }
  pu = null;
  let bd = 900;
  for (const p of view.powerUps) {
    const ddx = p.x - me.x, ddy = p.y - me.y, d = Math.sqrt(ddx * ddx + ddy * ddy);
    if (p.left < d / Math.max(100, me.maxSpeed) || df(p.arriving, 0) > 3) continue;
    if (Math.hypot(p.x - bx, p.y - by) < br + MR + 40) continue;
    if (d < bd) { bd = d; pu = { x: p.x, y: p.y, vx: df(p.vx, 0), vy: df(p.vy, 0), r: df(p.r, 15), left: df(p.left, 9), arriving: df(p.arriving, 0) }; }
  }
}

function enemyPath() {
  const en = EN;
  let x = en.x, y = en.y, vx = en.vx, vy = en.vy;
  const cx = x + wdx(bx - x), cy = y + wdy(by - y);
  let ax = eax, ay = eay;
  const dec = Math.exp(-H / 0.6), mxs = en.maxSpeed || S.maxSpeed;
  for (let i = 0; i <= NP; i++) {
    EX[i] = x; EY[i] = y; EVX[i] = vx; EVY[i] = vy;
    const gx = cx - x, gy = cy - y, d2 = gx * gx + gy * gy, q = d2 + soft2, g = d2 < br * br ? 0 : gm / (q * Math.sqrt(q));
    vx += g * gx * H; vy += g * gy * H;
    const s0 = vx * vx + vy * vy;
    let nx = vx + ax * H, ny = vy + ay * H;
    const s1 = nx * nx + ny * ny;
    if (s1 > mxs * mxs && s1 > s0) { const f = Math.max(mxs, Math.sqrt(s0)) / Math.sqrt(s1); nx *= f; ny *= f; }
    vx = nx; vy = ny; ax *= dec; ay *= dec;
    x += vx * H; y += vy * H;
  }
}

function book(view) {
  const me = view.me, t = view.time;
  const na = {};
  for (const s of view.shots) na[s.id] = ages[s.id] === undefined ? t : ages[s.id];
  ages = na;
  hist.push({ x: me.x, y: me.y, vx: me.vx, vy: me.vy, a: me.angle });
  if (hist.length > 120) hist.shift();
  if (prevCrew >= 0 && me.crew < prevCrew - 0.01) lost[prevNear || 'beam'] += prevCrew - me.crew;
  prevCrew = me.crew;
  prevNear = '';
  if (Math.hypot(me.x - view.body.x, me.y - view.body.y) < view.body.r + me.r + 60) prevNear = 'body';
  else {
    for (const r of view.rocks) if (Math.hypot(r.x - me.x, r.y - me.y) < r.r + me.r + 40) prevNear = 'rock';
    for (const s of view.shots) if (!s.mine && Math.hypot(s.x - me.x, s.y - me.y) < s.r + me.r + 170) prevNear = 'shot';
  }
  let hitNow = 0;
  if (view.enemy) {
    if (prevEnCrew >= 0 && view.enemy.crew < prevEnCrew) { hitNow = prevEnCrew - view.enemy.crew; dealt += hitNow; }
    prevEnCrew = view.enemy.crew;
  }
  // how often do our homing shots land?
  let hw = null;
  for (const w of weps) if (w.hom && w.kind === 'gun') hw = w;
  if (hw) {
    const nid = {};
    for (const s of view.shots) if (s.mine && s.homing) nid[s.id] = 1;
    for (const id in homIds) if (!nid[id]) { homN++; if (hitNow >= df(hw.ab.damage, 1) * 0.8 && hitNow > 0) homHit++; }
    homIds = nid;
  }
  const nd = {};
  for (const d of view.drones) {
    if (d.on === 'me' && !d.mine) latchMe++;
    if (d.on === 'enemy' && d.mine) latchEn++;
    if (d.mine) {
      let o = myDrones[d.id];
      if (!o) { o = { l: false }; launched++; }
      if (d.on === 'enemy' && !o.l) { o.l = true; latched++; }
      nd[d.id] = o;
    }
  }
  myDrones = nd;
  if (prevE >= 0) {
    const drop = prevE - me.energy + S.energy.regenPerSecond * 0.1 + 0.05;
    let u = -1;
    if (prevOut[1] && drop >= weps[1].cost0 && weps[1].cost0 > 0) u = 1;
    else if (prevOut[0] && drop >= weps[0].cost0) u = 0;
    if (u >= 0) {
      uses[u]++; sumP[u] += prevP[u];
      const w = weps[u];
      if (w.kind === 'gun' && !w.hom) expGun += prevExp[u];
      // beams that miss at the edge of their reach teach us where it starts
      if (w.kind === 'beam' && w.lag === 0 && w.charge === 0 && prevP[u] > 0.9 && hitNow === 0 && view.enemy && view.enemy.shield <= 0 && view.enemy.invulnerable <= 0 && df(w.ab.damage, 1) > 0) {
        w.misses++;
        if (missLog < 6) { missLog++; say('MISS t' + t.toFixed(1) + ' d' + prevD.toFixed(0) + ' reach ' + (w.range + me.r + view.enemy.r).toFixed(0) + ' short ' + w.short); }
        if (w.short === 0 && prevD - view.enemy.r > w.range + me.r * 0.25) { w.short = me.r; buildTables(); }
      }
    }
  }
  prevE = me.energy;
  // did our guns hit as often as we thought? If not, the enemy dodges better than we allow for
  for (const w of weps) if (w.kind === 'gun' && !w.hom) {
    const one = Math.max(0.5, w.dmg0), got = Math.max(0, dealt - (hw ? homHit * df(hw.ab.damage, 1) : 0));
    uMul = Math.max(0.75, Math.min(1.4, (expGun + 5 * one) / (got + 5 * one)));
    break;
  }
  const sum = () => 't' + t.toFixed(0) + ' crew ' + me.crew.toFixed(1) + '/' + prevEnCrew.toFixed(1) + ' E ' + me.energy.toFixed(0) + '/' + (view.enemy ? view.enemy.energy.toFixed(0) : '-') + ' lost b' + lost.body.toFixed(0) + ' r' + lost.rock.toFixed(0) + ' s' + lost.shot.toFixed(0) + ' o' + lost.beam.toFixed(0) + ' dealt ' + dealt.toFixed(0) + ' uses ' + uses[0] + '/' + uses[1] + ' p ' + sumP[0].toFixed(1) + '/' + sumP[1].toFixed(1) + ' u' + uMul.toFixed(2) + ' mod ' + modUse[0] + '/' + modUse[1] + ' hom ' + homHit + '/' + homN + ' latch ' + latchMe + '/' + latchEn + ' dr ' + latched + '/' + launched + ' eng' + (engage ? 1 : 0) + ' d' + (view.enemy ? Math.hypot(view.enemy.x - me.x, view.enemy.y - me.y).toFixed(0) : '-');
  if (t - lastLog >= 5) { lastLog = t; say(sum()); }
  if (!view.enemy && !hasCloak && !logEnd) { logEnd = true; say('KILL ' + sum()); }
  if (me.crew <= Math.max(2, S.crew * 0.2) && !logLow) { logLow = true; say('LOW ' + sum()); }
}

// ---------- firing ----------
function countMine(w) {
  let n = 0;
  for (const s of VIEW.shots) if (s.mine && Math.abs(s.r - w.rad) < 0.4) n++;
  return n;
}

function burstCtl(w, fire, view, ft) {
  const st = w.st;
  if (st.hold) {
    let s = null;
    if (st.id !== null) { for (const q of view.shots) if (q.id === st.id) s = q; }
    else {
      for (const q of view.shots) if (q.mine && ages[q.id] >= st.t0 && Math.abs(q.r - w.rad) < 0.5 && (s === null || ages[q.id] > ages[s.id])) s = q;
      if (s) st.id = s.id;
    }
    if (!s) {
      if (st.id !== null || T - st.t0 > 0.35) { st.hold = false; return false; }
      return true;
    }
    let tg = null;
    if (st.ft !== null) for (const d of view.drones) if (d.id === st.ft && !d.on) tg = d;
    if (!tg) { if (!live) return true; tg = EN; }
    const dx = tg.x - s.x, dy = tg.y - s.y, wx = tg.vx - s.vx, wy = tg.vy - s.vy, vv = wx * wx + wy * wy + 1e-6;
    const tca = -(dx * wx + dy * wy) / vv;
    const mx = dx + wx * Math.max(0, tca), my = dy + wy * Math.max(0, tca), miss = Math.sqrt(mx * mx + my * my), dn = Math.sqrt(dx * dx + dy * dy);
    const left = df(s.left, 9);
    const area = w.ab.zone ? df(w.ab.zone.radius, 60) * 0.5 : w.ab.well ? 60 : 0;
    if (area > 0 && dn < area + tg.r * 0.5) { st.hold = false; return false; }
    if (area === 0 && miss < tg.r + s.r * 0.6 && tca > 0 && tca < left) return true;
    if (tca <= 0.07 || left < 0.1) { st.hold = false; return false; }
    return true;
  }
  if (fire) { st.hold = true; st.id = null; st.t0 = T; st.ft = ft === undefined ? null : ft; return true; }
  return false;
}

function wantFire(w, other, dist) {
  if (E < w.cost0) return false;
  const f = E / S.energy.max;
  const rel = w.e / maxEff;
  if (w.p <= 0) return false;
  if (w.type === 'projectile' && w.ab.maxActive > 0 && countMine(w) >= w.ab.maxActive) return false;
  if (w.ab.scalesWithEnergy) {
    // the whole battery goes: only for a good chance
    const d = df(w.ab.damage, 1) * E / w.cost;
    return w.p >= 0.7 && (f > 0.6 || EN.crew <= d);
  }
  if (EN.crew <= w.dmg && w.p > 0.3) return true;
  let need = 0.5 - 0.35 * f;
  if (ME.cloak > 0) need = Math.max(need, 0.6);
  // a dear homing shot leaves us short when the guns are about to meet
  if (w.hom && other && other.atk && w.cost0 > 0.3 * S.energy.max && dist < Rmax + w.cost0 / Math.max(0.5, S.energy.regenPerSecond) * 180) need = Math.max(need, 0.33);
  if (rel < need) return false;
  if (other && other.atk && other.e > w.e * 1.1 && f < 0.85) return false;
  return true;
}

function fireSlot(w, other, dist, view) {
  const st = w.st, ab = w.ab;
  if (w.kind === 'chan') {
    if (w.p <= 0) { st.on = false; return false; }
    if (st.on) { if (E < w.cost * 0.11) { st.on = false; return false; } return true; }
    if (E > w.cost * 0.35 || E > 0.9 * S.energy.max) { st.on = true; return true; }
    return false;
  }
  if (w.kind === 'beam' && ab.firesOnRelease) {
    if (ME.charging !== null && ME.charging !== undefined && st.hold) {
      if (ME.charging > 0.01) return true;
      if (w.p >= 0.5) { st.hold = false; return false; }
      return true;
    }
    const ok = live && dist < w.range * 1.35 + 2 * MR && E >= w.cost0 && !losBlocked(ME.x, ME.y, EN.x, EN.y);
    if (ok && !st.hold) st.t0 = T;
    st.hold = ok;
    return ok;
  }
  if (ab.holdCharge && w.type === 'projectile') {
    const mt = df(ab.holdCharge.maxTime, 1), dr = df(ab.holdCharge.drainPerSecond, 0);
    if (ME.charged !== null && ME.charged !== undefined) {
      const c = ME.charged, full = c >= mt * 0.93;
      if ((full && w.p > 0.3) || (w.p > 0.8 && c > mt * 0.5) || (E < dr * 0.15 && w.p > 0.1) || (c > mt + 2 && w.p > 0.1)) return false;
      return true;
    }
    return live && E >= w.cost0 + dr * mt * 0.6 && dist < w.range * 1.2 + 2 * MR;
  }
  if (ab.burstOnRelease) return burstCtl(w, wantFire(w, other, dist), view);
  if (w.kind === 'beam' && ab.autoAim && E >= w.cost0) {
    for (const s of view.shots) {
      if (s.mine || df(s.damage, 1) * 1.5 < w.cost * maxEff * 0.5) continue;
      const dx = s.x - ME.x, dy = s.y - ME.y;
      if (dx * dx + dy * dy < w.range * w.range && dx * (s.vx - ME.vx) + dy * (s.vy - ME.vy) < 0) return true;
    }
  }
  if (w.charge > 0 && ME.charging !== null && ME.charging !== undefined) return false;
  return wantFire(w, other, dist);
}

function utility(w, dist, view, trouble) {
  const ab = w.ab, f = E / S.energy.max, mx = S.energy.max;
  if (w.kind === 'tractor') {
    return live && dist < w.range && dist > Ropt * 0.9 && engage && f > (w.st.on ? 0.3 : 0.5);
  }
  if (w.kind === 'trail') {
    if (!live || dist > 700 || f < 0.35) return false;
    const e = Math.abs(wr(Math.atan2(EN.y - ME.y, EN.x - ME.x) - Math.atan2(ME.vy, ME.vx)));
    return e > 1.3 || dist < 250;
  }
  if (E < w.cost0) return false;
  if (w.kind === 'mine') {
    if (ab.maxActive > 0 && countMine(w) >= ab.maxActive) return false;
    return live && dist < 550 && f > 0.55;
  }
  if (w.kind === 'orbit') {
    const n = countMine(w);
    return n < (ab.maxActive > 0 ? ab.maxActive : 6) && (f > 0.5 || dist < df(ab.orbit.strikeRange, 200) * 1.3);
  }
  switch (w.type) {
    case 'summon': {
      let act = 0;
      const kind = df(ab.drone, 'fighter');
      for (const d of view.drones) if (d.mine && d.type === kind) act++;
      const most = df(ab.maxActive, 4), cnt = df(ab.count, 1);
      if (most > 0 && act + Math.min(cnt, most) > most) return false;
      if (ab.crewFromShip && ME.crew - cnt < Math.max(3, 0.45 * S.crew)) return false;
      if (kind === 'decoy') return act === 0 && (nH > 0 || (f > 0.8 && dist < Rmax * 1.5));
      if (!live) return false;
      const reach = df(ab.speed, 260) * df(ab.droneLifetime, 15) * 0.5;
      const clings = kind === 'leech' || kind === 'boarder' || kind === 'limpet';
      // a dear leech is worth less than the shots its energy pays for
      if (kind === 'leech' && weps[1 - w.slot].atk && w.cost0 > 0.3 * mx) return false;
      // stop paying for drones that never get there
      if (clings && launched > 0 && (latched + 1) / (launched / cnt + 1) < 0.45) return false;
      const lim = clings ? Math.min(reach, 560) : Math.min(reach, 1300);
      return dist < lim && (f > 0.7 || E - w.cost0 >= 0.3 * mx);
    }
    case 'cloak':
      return live && ME.cloak <= 0 && ((dist > Rmax * 1.05 && dist < Rmax * 3 && E - w.cost0 >= 0.5 * mx) || (nH > 0 && f > 0.5));
    case 'transform': {
      if (T - w.st.last < 2) return false;
      const fight = df(ab.damageMultiplier, 1) * Math.sqrt(df(ab.lifetimeMultiplier, 1)) * Math.sqrt(df(ab.turnMultiplier, 1)) * Math.pow(df(ab.thrustMultiplier, 1), 0.4) * (ab.sideShield ? 1.15 : 1);
      const travel = df(ab.thrustMultiplier, 1) * df(ab.maxSpeedMultiplier, 1);
      let want;
      if (dist > Rmax * 1.7 || !engage) want = travel > 1 ? 1 : 0; else want = fight > 1 ? 1 : 0;
      if (want !== ME.mode && (dist < Rmax * 1.3 || dist > Rmax * 1.9 || f > 0.8)) { w.st.last = T; return true; }
      return false;
    }
    case 'improbability':
      return live && (f > 0.92 || trouble > 0.3 * ME.crew);
    case 'area': {
      if (!live) return false;
      if (ab.throwsKnives) {
        let n = 0;
        for (const s of view.shots) if (s.mine) n++;
        if (n >= 3 && dist < 700) return true;
      }
      if (ab.status && dist < df(ab.radius, 160) * 0.92 + ER * 0.5 && EN.shield <= 0) return !(EN.shutdown > 0) && !(EN.frozen > 0) && !(EN.inverted > 0);
      return false;
    }
  }
  return false;
}

function modOf(w) {
  const ab = w.ab, m = baseMod();
  m.sp = spendRate(E - w.cost0);
  switch (w.type) {
    case 'shield':
      if (ME.shield > 0.05) return null;
      // a shield only puts off the fire of an enemy that waits for it to end
      m.sv = 0.72;
      m.prot = Math.max(m.prot, Math.round(df(ab.duration, 1.5) * 10)); return m;
    case 'blink': {
      const D = df(ab.distance, 300), c = Math.cos(m.a), s = Math.sin(m.a);
      const pd = df(ab.pathDamage, 0);
      if (pd > 0 && live) {
        const dx = EN.x - m.x, dy = EN.y - m.y, al = dx * c + dy * s, la = Math.abs(dy * c - dx * s);
        if (al > 0 && al < D && la < ER + MR * 0.6 && EN.shield <= 0) m.bonus = pd;
      }
      m.x += c * D; m.y += s * D;
      m.prot = Math.max(m.prot, Math.round(df(ab.invulnerableTime, 0) * 10)); return m;
    }
    case 'maneuver': {
      const r = df(ab.rotate, 180) * RAD, v = df(ab.velocity, 'keep');
      m.a += r;
      if (v === 'rotate') { const c = Math.cos(r), s = Math.sin(r), x = m.vx * c - m.vy * s; m.vy = m.vx * s + m.vy * c; m.vx = x; }
      else if (v === 'reverse') { m.vx = -m.vx; m.vy = -m.vy; }
      else if (v === 'stop') { m.vx = 0; m.vy = 0; }
      return m;
    }
    case 'buff':
      if (ME.buff > 0.05) return null;
      m.ms = Math.round(df(ab.duration, 1.5) * 10);
      m.tm = df(ab.thrustMultiplier, 1); m.mm = df(ab.maxSpeedMultiplier, 1); m.rm = df(ab.turnMultiplier, 1);
      m.om = df(ab.damageMultiplier, 1); m.ev = df(ab.evadeChance, 0); m.ng = !!ab.ignoreGravity; m.ram = df(ab.ramDamage, 0);
      if (m.ev >= 0.6) { m.prot = Math.max(m.prot, Math.round(m.ms * m.ev * 0.7)); m.sv = 0.5; }
      if (ab.zeroVelocity) { m.vx = 0; m.vy = 0; }
      return m;
    case 'rewind': {
      const n = Math.round(df(ab.seconds, 3) * 10), i = hist.length - 1 - n;
      if (i < 0) return null;
      const h = hist[i];
      m.x += wdx(h.x - m.x); m.y += wdy(h.y - m.y); m.vx = h.vx; m.vy = h.vy; m.a = h.a;
      m.prot = Math.max(m.prot, Math.round(df(ab.invulnerableTime, 0) * 10)); return m;
    }
    case 'teleport': {
      if (ab.destination !== 'behindEnemy' || !live) return null;
      const k = Math.min(NP, Math.round(df(ab.spoolTime, 0.5) / H)), D = df(ab.behindDistance, 220);
      m.x = EX[k] - Math.cos(EN.angle) * D; m.y = EY[k] - Math.sin(EN.angle) * D;
      return m;
    }
    case 'area': {
      if (!ab.destroysEnergyProjectiles && !ab.subvert) return null;
      const R = df(ab.radius, 160);
      let any = false;
      for (let i = 0; i < nT; i++) {
        if (TS[i] === 0 || (TS[i] === 2 && !ab.subvert)) continue;
        const dx = TX[i][0] - m.x, dy = TY[i][0] - m.y;
        if (dx * dx + dy * dy < R * R) { m.mask |= 1 << i; any = true; }
      }
      if (ab.subvert) for (let i = 0; i < nH; i++) {
        const dx = HX[i] - m.x, dy = HY[i] - m.y;
        if (dx * dx + dy * dy < R * R) { m.hmask |= 1 << i; any = true; m.bonus += HD[i] * 0.4; }
      }
      return any ? m : null;
    }
  }
  return null;
}

function pickFocus(view, dist) {
  focus = null;
  let gw = null;
  for (const w of weps) if (!gw && w.atk && !w.free && (w.kind === 'gun' || w.kind === 'beam' || w.kind === 'chan') && !w.hom && !w.ab.firesOnRelease && !w.ab.holdCharge && !w.ab.scalesWithEnergy && w.charge === 0 && (w.kind === 'chan' || w.cost <= S.energy.max * 0.25)) gw = w;
  if (!gw) return;
  const dear = gw.kind !== 'chan' && (gw.cost > S.energy.max * 0.2 || gw.ab.burstOnRelease);
  if (E < gw.cost0 * (dear ? 1 : 2)) return;
  const reach = Math.min(gw.range * 0.85 + MR, 460);
  let bt = dear ? 2 : 1.6;
  const test = (o, val, drone) => {
    const dx = o.x - ME.x, dy = o.y - ME.y, d = Math.sqrt(dx * dx + dy * dy);
    if (d > reach || d < MR + 8) return;
    const cl = -(dx * (o.vx - ME.vx) + dy * (o.vy - ME.vy)) / d;
    if (cl < 30) return;
    const tt = d / cl;
    if (tt < bt) { bt = tt; focus = { x: o.x, y: o.y, vx: o.vx, vy: o.vy, r: o.r, val, w: gw, id: drone ? o.id : null }; }
  };
  if (!dear) for (const s of view.shots) {
    if (s.mine || !(s.shootable || (gw.kind !== 'gun' && s.homing))) continue;
    const w = weaponOfShot(s), dmg = Math.max(df(s.damage, 1), w && w.ab.explode ? w.dmg : 0);
    if (dmg >= 2) test(s, dmg, false);
  }
  for (const d of view.drones) {
    if (d.mine || d.on || d.returning || d.type === 'decoy') continue;
    if (dear && d.type !== 'leech' && d.type !== 'boarder') continue;
    if (d.type === 'fighter' && dist < Rmax) continue;
    test(d, dear ? 3 : 2, true);
  }
  if (focus) for (let i = 0; i <= NP; i++) { FX[i] = focus.x + focus.vx * i * H; FY[i] = focus.y + focus.vy * i * H; }
}

function decide(view) {
  const me = view.me;
  VIEW = view;
  T = view.time; ME = me; E = me.energy; MR = me.r;
  bx = view.body.x; by = view.body.y; br = view.body.r; gm = view.body.gm;
  slR = br * sling.radiusMultiplier;
  rocks = view.rocks;
  book(view);
  prevOut = [false, false];
  if (df(me.mode, 0) !== curMode) modeChange(df(me.mode, 0));
  live = !!view.enemy; shapeOn = true;
  if (live) {
    const en = view.enemy;
    if (prevEn && T - prevT < 0.25 && T > prevT) {
      const dt = T - prevT, gx = wdx(bx - en.x), gy = wdy(by - en.y), q = gx * gx + gy * gy + soft2, g = gm / (q * Math.sqrt(q));
      let ax = (en.vx - prevEn.vx) / dt - g * gx, ay = (en.vy - prevEn.vy) / dt - g * gy;
      const am = Math.sqrt(ax * ax + ay * ay), lim = en.thrust * 1.2;
      if (am > lim * 3) { ax = 0; ay = 0; } else if (am > lim) { ax *= lim / am; ay *= lim / am; }
      eax = eax * 0.4 + ax * 0.6; eay = eay * 0.4 + ay * 0.6;
    } else { eax = 0; eay = 0; }
    prevEn = { vx: en.vx, vy: en.vy }; prevT = T;
    EN = en; lastEn = en; lastEnT = T;
  } else {
    prevEn = null; eax = 0; eay = 0;
    if (hasCloak && lastEn && T - lastEnT < 15) {
      const dt = Math.min(T - lastEnT, 3), g = Object.assign({}, lastEn);
      g.x = me.x + wdx(lastEn.x + lastEn.vx * dt - me.x); g.y = me.y + wdy(lastEn.y + lastEn.vy * dt - me.y);
      EN = g;
    } else {
      shapeOn = false;
      EN = { x: me.x + 1500, y: me.y, vx: 0, vy: 0, r: me.r, angle: 0, crew: 99, energy: 0, thrust: S.thrust, maxSpeed: S.maxSpeed, turnRate: 1, shield: 0, invulnerable: 0, buff: 0, shutdown: 0, frozen: 0, inverted: 0 };
    }
  }
  ER = EN.r;
  if (me.shutdown > 0.1) return {};
  const dist = Math.hypot(EN.x - me.x, EN.y - me.y);
  prevD = dist;
  thrustNow = me.thrust; maxNow = me.maxSpeed; turnStep = me.turnRate * 0.1;
  shutK = Math.round(me.shutdown * 10); frozK = Math.round(me.frozen * 10);
  enShutK = Math.round(df(EN.shutdown, 0) * 10); enTurn = EN.turnRate * 0.1; enA = EN.angle; enSp = spendRate(EN.energy);
  enProtK = Math.round(Math.max(EN.shield, EN.invulnerable) * 10);
  enRam = 0; enRamK = 0;
  if (EN.buff > 0) for (const w of weps) if (w.type === 'buff' && df(w.ab.ramDamage, 0) > 0) { enRam = lethal(w.ab.ramDamage); enRamK = Math.ceil(EN.buff * 10); }
  OFFW = live ? Math.max(0.85, Math.min(1.3, 1 + 0.6 * (me.crew - EN.crew) / S.crew)) : 1;
  // engagement state
  const f = E / S.energy.max, fe = EN.energy / S.energy.max;
  if (engage) { if (f < 0.2 && fe > f + 0.15 && EN.crew > 2 && !(beamShip && dist < Rmax * 1.05)) engage = false; }
  else if (f > 0.7 || f > fe + 0.15 || (f >= fe && f > 0.4) || (beamShip && dist < Rmax * 0.8)) engage = true;
  if (EN.shutdown > 0.5 || T > df(M.seconds, 180) * 0.75) engage = true;

  perceive(view);
  enemyPath();
  pickFocus(view, dist);

  // aiming
  let b = Math.min(NB - 1, (dist / BIN) | 0), aw = weps[widT[b]];
  const ow = weps[1 - aw.slot];
  if ((aw.free || !aw.atk) && ow.atk && !ow.free) aw = ow;
  let i0 = 2;
  if (me.charging !== null && me.charging !== undefined) i0 = Math.max(2, Math.min(30, Math.round(me.charging / H)));
  const nx = me.x + me.vx * i0 * H, ny = me.y + me.vy * i0 * H;
  const dir = solveAim(aw, EX, EY, i0, nx, ny, me.vx, me.vy, 0);
  aimOff = 0;
  if (aw.offs.length > 1 || aw.offs[0] !== 0) {
    let be = 99;
    for (const o of aw.offs) { const e = Math.abs(wr(dir - o - me.angle)); if (e < be) { be = e; aimOff = o; } }
  }
  let aimAng = dir - aimOff;
  let fAim = 0;
  if (focus) {
    fAim = solveAim(focus.w, FX, FY, 2, me.x + me.vx * 0.1, me.y + me.vy * 0.1, me.vx, me.vy, focus.w.muz) - aimOff;
  }

  // plan the flight
  simUsed = 0;
  simCost = NS * (58 + 3.2 * nT + 17 * nH + 5 * zones.length + 5 * wells.length + 9 * hz.length + (pu ? 4 : 0)) + 40;
  const base = baseMod();
  let best = plan(base, dir, true, 112000);
  let mode = bMode, hd = bHd, nth = bNth, modSlot = -1;
  const troubled = best;
  const price = w => {
    if (w.type === 'shield') return w.cost0 * maxEff * 0.75 + 0.02 * crewVal;
    const k = w.type === 'blink' ? 0.4 : w.type === 'teleport' ? 0.4 : 0.25;
    return w.cost0 * maxEff * k * (f > 0.95 ? 0.6 : 1) + 0.02 * crewVal;
  };
  for (const w of weps) {
    if (w.atk || E < w.cost0 || !me.ready[w.slot ? 'secondary' : 'primary'] || simUsed > 165000) continue;
    if (me.cloak > 0 && w.type !== 'shield') continue;
    const m = modOf(w);
    if (!m) continue;
    const c = plan(m, dir, false, 185000) - m.bonus + price(w);
    if (c < best - 0.01) { best = c; mode = bMode; hd = bHd; nth = bNth; modSlot = w.slot; }
  }
  // random jump away from trouble
  for (const w of weps) {
    if (w.type === 'teleport' && w.ab.destination !== 'behindEnemy' && modSlot < 0 && E >= w.cost0 && live) {
      if (troubled > 0.35 * me.crew + price(w) || (!engage && dist < Rmax && f > 0.3)) modSlot = w.slot;
    }
  }

  const target = mode === 1 && nth > 0 ? hd : focus ? fAim : aimAng;
  let turn = wr(target - me.angle);
  const thrust = nth > 0 && Math.abs(turn) < 0.9;
  const mt = me.frozen > 0 ? 0 : turnStep;
  const angNext = me.angle + Math.max(-mt, Math.min(mt, turn));

  // weapons
  const out = [false, false];
  for (const w of weps) {
    if (!w.atk) { w.p = 0; w.e = 0; continue; }
    const rdy = me.ready[w.slot ? 'secondary' : 'primary'];
    let p = 0;
    if (live) {
      if (w.kind === 'chan') p = Math.max(hitP(w, me.angle, 0), hitP(w, angNext, 2));
      else if (w.lag > 0) p = hitP(w, rdy ? me.angle : angNext, Math.max(1, Math.round(w.lag / H)));
      else if (w.charge > 0 && !w.ab.firesOnRelease) p = hitP(w, angNext, Math.min(30, Math.round(w.charge / H)));
      else p = rdy ? hitP(w, me.angle, 0) : hitP(w, angNext, 1);
    }
    w.p = p;
    w.e = p * w.dmg * hitsAt(w, dist) / w.cost;
  }
  const relNow = [false, false];
  for (const w of weps) {
    const other = weps[1 - w.slot];
    if (modSlot === w.slot) { out[w.slot] = true; modUse[w.slot]++; continue; }
    const held = w.st.hold;
    if (w.atk) out[w.slot] = fireSlot(w, other, dist, view);
    else if (modSlot < 0) { out[w.slot] = utility(w, dist, view, troubled); if (w.kind === 'tractor') w.st.on = out[w.slot]; }
    if (held && !w.st.hold) relNow[w.slot] = true;
  }
  prevP = [weps[0].p, weps[1].p];
  prevExp = [weps[0].e * weps[0].cost, weps[1].e * weps[1].cost];
  if (focus && !out[focus.w.slot] && !relNow[focus.w.slot]) {
    const w = focus.w, rdy = me.ready[w.slot ? 'secondary' : 'primary'], a = rdy ? me.angle : angNext;
    let go = false;
    if (w.kind === 'gun') {
      for (const off of w.offs) {
        shotSim(w, a + off, FX, FY, rdy ? 0 : 1, me.x, me.y, me.vx, me.vy, w.life, w.muz);
        if (!qBlk && qMiss < (focus.r + w.rad) * 1.15 && qT < w.life * 0.95) go = true;
      }
    } else {
      const dx = focus.x - me.x, dy = focus.y - me.y, d = Math.hypot(dx, dy);
      if (d - MR < w.range && Math.abs(wr(a - Math.atan2(dy, dx))) < w.tol + Math.asin(Math.min(1, focus.r / d))) go = true;
    }
    if (go) { out[w.slot] = w.ab.burstOnRelease ? burstCtl(w, E >= w.cost0, view, focus.id) : true; prevP[w.slot] = 0; prevExp[w.slot] = 0; }
  }
  // a defensive move must not be starved by the gun in the same tick
  if (modSlot >= 0) {
    const w = weps[modSlot], o = weps[1 - modSlot];
    if (o.atk && !o.st.hold && E < w.cost0 + o.cost0) out[o.slot] = false;
  }
  prevOut = [out[0], out[1]];
  if (me.inverted > 0 || me.scrambled > 0) turn = -turn;
  let p0 = out[0], p1 = out[1];
  if (me.scrambled > 0) { const q = p0; p0 = p1; p1 = q; }
  return { turn, thrust, primary: p0, secondary: p1 };
}

function fallback(view) {
  const me = view.me, en = view.enemy, bo = view.body;
  const dx = me.x - bo.x, dy = me.y - bo.y, d = Math.hypot(dx, dy);
  let a;
  if (d < bo.r * 3 || !en) a = Math.atan2(dy, dx) + 0.6;
  else a = Math.atan2(en.y - me.y, en.x - me.x);
  const turn = Math.atan2(Math.sin(a - me.angle), Math.cos(a - me.angle));
  return { turn, thrust: Math.abs(turn) < 0.7, primary: !!en && Math.abs(turn) < 0.1 };
}

function think(view) {
  try { return decide(view); }
  catch (e) {
    if (errs < 4) { errs++; say('ERR ' + (e && e.message) + ' ' + String(e && e.stack).slice(0, 200)); }
    return fallback(view);
  }
}