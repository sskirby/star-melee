const TAU = Math.PI * 2, DEG = Math.PI / 180, PI = Math.PI;
const LOG = false, DBG = false;
let dbgP = null, dbgN = 0, dbgS = 0, dbgV = 0, dbgL = 0, dbgE = [], dbg5 = 0, dbg5n = 0, dbg1 = 0, dbg1n = 0;
const NB = 90, BW = 20;
function wrap(a) { a %= TAU; if (a > PI) a -= TAU; else if (a < -PI) a += TAU; return a; }
function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
let M, S, E, myW, enW, homCfg = null;
const DT = [], TT = [];
{ let t = 0; for (let k = 0; k < 19; k++) { const d = k < 10 ? 0.1 : 0.2; t += d; DT.push(d); TT.push(t); } }
const K = DT.length, TEND = TT[K - 1];
const P = { kMine: 0.4, kTheirs: 0.9, wOff: 1.15, wDef: 1.3, pull: 0.14, wHit: 1.5, dear: 0.4, bump: 1, far: 0.4, calK: 1e6, baitA: 0.6, baitB: 1.2, rec: 0, jE: 0.65, chase: 0, th: 0.6 };

function statusVal(s) { if (!s) return 0; return s.kind === 'shutdown' ? 3 : s.kind === 'freeze' ? 0.7 : 1; }
// digest one ability into numbers
function dig(ab, slot, ship, mode, foe, kEv) {
  if (!ab) return null;
  const other = slot === 'primary' ? ship.secondary : ship.primary;
  const tr = other && other.type === 'transform' ? other : null;
  const dm = mode && tr ? tr.damageMultiplier || 1 : 1, lm = mode && tr ? tr.lifetimeMultiplier || 1 : 1;
  const w = { slot, ab, type: ab.type, cost: ab.energyCost || 0, kind: null, D: 0, range: 0, speed: 1e9, life: 0, sides: [0], spread: 0, cov: 0, rof: slot === 'primary' ? 8 : 4, hom: ab.homing || null, tab: null, tol: null, maxTab: 0 };
  if (ab.type === 'projectile') {
    const n = ab.count || 1, sv = ab.salvo ? ab.salvo.count || 1 : 1;
    let one = (ab.damage || 0);
    if (ab.explode) { one = ab.explode.damage || 0; w.cov = ab.explode.radius * 0.7; }
    if (ab.flak) { one = Math.max(one, ab.flak.damage || 0); w.cov = ab.flak.radius * 0.7; }
    if (ab.burst) one = Math.max(one, (ab.burst.damage || 1) * 1.5), w.cov = 25;
    if (ab.corrode) one += ab.corrode.damage * ab.corrode.ticks * 0.8;
    if (ab.zone) { one += ab.zone.damagePerSecond * Math.min(1.5, ab.zone.duration); w.cov = Math.max(w.cov, ab.zone.radius * 0.7); }
    if (ab.well) { one += 1.5; w.cov = Math.max(w.cov, 60); }
    one += statusVal(ab.status) ;
    w.one = one * dm;
    w.D = one * dm * n * sv; w.speed = Math.max(ab.speed === undefined ? 500 : ab.speed, 1); w.life = (ab.lifetime === undefined ? 1 : ab.lifetime) * lm;
    if (w.life === 0) w.life = 6;
    if (ab.homing) w.speed = Math.max(w.speed, (w.speed + (ab.homing.maxSpeed || w.speed)) / 2);
    if (ab.drift) { w.speed = Math.max(w.speed, (ab.drift.maxSpeed || 200) * 0.7); w.hom = { turnRate: 90, acceleration: ab.drift.acceleration, maxSpeed: ab.drift.maxSpeed, drift: true }; }
    if (ab.sides) w.sides = ab.sides.map(s => s * DEG);
    w.spread = (ab.spread || 0) * DEG; w.n = n; if (sv > 1 && ab.salvo.turn) { w.spread += Math.abs(ab.salvo.turn) * sv * DEG; w.n = n * sv; }
    if (ab.energyCost === undefined) w.cost = 1;
    w.jit = (ab.jitter || 0) * DEG;
    w.sr = ab.radius === undefined ? 3 : ab.radius;
    if (sv > 1) w.rof = 1 / Math.max(0.15, (sv - 1) * (ab.salvo.interval || 0.1) + 0.12);
    if (ab.holdCharge) { const h = ab.holdCharge; w.D *= h.maxMultiplier || 1; w.cost += (h.drainPerSecond || 0) * h.maxTime; w.rof = 1 / (h.maxTime + 0.2); w.sr *= 1.5; }
    w.range = w.speed * w.life;
    w.kind = 'gun';
    if (ab.returns) { w.range = w.speed * Math.min(w.life, (ab.returns.after || 0.6) * 1.2); w.cost = Math.max(1, w.cost - (ab.returns.refund || 0) * 0.6); w.rof = 1.2; }
    if (ab.maxActive) w.rof = Math.min(w.rof, ab.maxActive / Math.max(0.3, Math.min(w.life, 1.5)));
    if (ab.spawnAt === 'enemy') { w.kind = 'bomb'; w.range = ab.range || 500; w.D *= 0.45; w.rof = 1; w.auto = true; }
    else if (ab.orbit) { w.kind = 'orbit'; w.range = ab.orbit.strikeRange || 300; w.auto = true; w.D *= 0.6; }
    else if (ab.tether) { w.kind = 'claw'; w.rof = 0.4; w.D = 2; }
    else if (ab.triggerRadius && w.speed < 250) { w.kind = 'mine'; w.range = ab.drift || ab.homing ? 450 : ab.triggerRadius + 60; w.auto = true; w.D *= 0.3; w.rof = 1; }
    if (ab.aimsItself) w.auto = true;
  } else if (ab.type === 'beam') {
    w.kind = 'beam'; w.range = ab.range === undefined ? 250 : ab.range;
    w.D = ((ab.damage === undefined ? 1 : ab.damage) + statusVal(ab.status) + (ab.crewStolen || 0) * 0.7 + (ab.energyDrain || 0) * 0.3) * dm;
    if (ab.energyCost === undefined) w.cost = 2;
    if (ab.scalesWithEnergy) { w.D *= ship.energy.max / w.cost; w.cost = ship.energy.max; w.rof = 0.3; }
    if (ab.chargeTime) { w.rof = Math.min(w.rof, 1 / (ab.chargeTime + 0.15)); w.D *= 0.8; }
    if (ab.sweepArc) { w.arc = ab.sweepArc * DEG / 2; w.rof = Math.min(w.rof, 1 / ((ab.sweepTime || 0.5) + 0.1)); }
    if (ab.autoAim) w.auto = true;
  } else if (ab.type === 'channel') {
    if (ab.damagePerSecond) { w.kind = 'chan'; w.range = ab.range || 350; w.D = ab.damagePerSecond * dm / 5; w.rof = 5; w.cost = (ab.drainPerSecond === undefined ? 5 : ab.drainPerSecond) / 5; w.arc = (ab.trackArc || 0) * DEG / 2; }
  } else if (ab.type === 'summon') {
    const n = ab.count || 1, dr = ab.drone || 'fighter';
    if (dr !== 'decoy') {
      w.kind = 'drone'; w.auto = true; w.range = Math.min(900, (ab.speed || 260) * (dr === 'fighter' || dr === 'leech' ? 2.5 : 1.6)); w.rof = 0.4;
      w.D = dr === 'fighter' ? n * (ab.damage || 1) * 5 : dr === 'swarmer' ? n * (ab.damage || 1) * 0.7 : dr === 'boarder' ? n * (ab.crewPerSecond || 1) * (ab.boardTime || 4) * 0.6 : dr === 'leech' ? n * 2 : 2;
    }
  }
  if (w.kind) {
    w.tab = []; w.tol = []; w.pt = {};
    const tR = foe.radius, tA = foe.thrust;
    for (let b = 0; b < NB; b++) {
      const d = (b + 0.5) * BW, gap = d - tR; let v = 0, tol = PI;
      if (gap <= w.range) {
        if (w.kind === 'gun') {
          const t = d / w.speed, cover = tR + w.sr + w.cov;
          let p = cover / (cover + 0.5 * tA * t * t * kEv + 25 * t);
          if (w.hom) p = clamp(p, 0.45, 0.8);
          if (w.jit) p *= Math.min(1, Math.atan(cover / d) / w.jit);
          const n = w.n || 1; let fr = 1;
          if (n > 1 && w.spread && !w.hom) fr = clamp(2 * Math.atan(cover / d) / w.spread, 1 / n, 1);
          else if (n > 1 && ab.spacing) fr = clamp(2 * cover / ((n - 1) * ab.spacing + 1), 1 / n, 1);
          v = w.D * p * fr; w.pt[b] = p * Math.sqrt(Math.sqrt(fr));
          tol = Math.atan(cover / d) * 0.8 + (n > 1 ? w.spread / 2 : 0) + (w.hom ? 0.7 : 0);
        } else if (w.kind === 'claw') { v = w.D * 0.5; tol = Math.atan(tR / d); }
        else { v = w.D; tol = Math.atan(tR / d) * 0.8 + (w.arc || 0); }
        if (w.auto) tol = PI;
      } else v = w.D * 0.12 * Math.max(0, 1 - (gap - w.range) / 120), tol = 0.3;
      w.tab.push(v); w.tol.push(tol); if (v > w.maxTab) w.maxTab = v;
    }
  }
  return w;
}
function makeSet(ship, foe, kEv) {
  const out = [];
  for (let m = 0; m < 2; m++) out.push([dig(ship.primary, 'primary', ship, m, foe, kEv), dig(ship.secondary, 'secondary', ship, m, foe, kEv)]);
  return out;
}
function start(match) {
  M = match; S = match.ship; E = match.enemyShip;
  myW = makeSet(S, E, P.kMine); enW = makeSet(E, S, P.kTheirs);
}

// ---- state
let hist = [], ghost = null, lastSeen = 0, eax = 0, eay = 0, pev = null, lastOut = {}, prevPlan = null, lastTrans = -9, lastUse = { primary: -9, secondary: -9 };
let ex = new Array(K + 1), ey = new Array(K + 1), evx = 0, evy = 0;
const FN = 60, FS = 0.05; let fx = new Array(FN + 1), fy = new Array(FN + 1);
let threats = [], view, me, en, body, crewM, crewE, dpref = 300, hz = null, plats = [], wells = [], zones = [], walls = [], pows = [];
let mySet, enSet, myUses = [0, 0], enUses = [0, 0], leadW = null;
let RH = 0, RHs = 0, REX = 0, REN = 0;

function uses(w, energy, regen) {
  if (!w || !w.kind) return 0;
  if (w.cost <= 0) return w.rof;
  return Math.min(w.rof, (energy / w.cost) / 2.4 + regen / w.cost);
}
function grav(x, y) {
  const dx = body.x - x, dy = body.y - y, q = dx * dx + dy * dy + M.gravitySoftening * M.gravitySoftening;
  const f = body.gm / (q * Math.sqrt(q)); return [dx * f, dy * f];
}
function predictEnemy() {
  let x = en.x, y = en.y, vx = en.vx, vy = en.vy;
  fx[0] = x; fy[0] = y;
  const ms = Math.max(en.maxSpeed || E.maxSpeed, Math.sqrt(vx * vx + vy * vy));
  for (let i = 1; i <= FN; i++) {
    const g = grav(x, y), t = i * FS, dec = t < 0.4 ? 1 : t < 1.2 ? 0.5 : 0.1;
    vx += (g[0] + eax * dec) * FS; vy += (g[1] + eay * dec) * FS;
    const s = Math.sqrt(vx * vx + vy * vy); if (s > ms) { vx *= ms / s; vy *= ms / s; }
    x += vx * FS; y += vy * FS; fx[i] = x; fy[i] = y;
  }
  evx = vx; evy = vy; ex[0] = en.x; ey[0] = en.y;
  if (!P.chase) for (let k = 0; k < K; k++) { const i = Math.min(FN, Math.round(TT[k] / FS)); ex[k + 1] = fx[i]; ey[k + 1] = fy[i]; }
  else { // for the plan: it soon turns and comes for us
    x = en.x; y = en.y; vx = en.vx; vy = en.vy;
    for (let k = 0; k < K; k++) {
      const t = TT[k], d = DT[k], g = grav(x, y), dx = me.x + me.vx * Math.min(t, 1) - x, dy = me.y + me.vy * Math.min(t, 1) - y, r = Math.sqrt(dx * dx + dy * dy) + 1;
      const th = r > 200 && t > 0.35 ? en.thrust * P.chase * Math.min(1, t) : 0, dec = t < 0.4 ? 1 : t < 1.2 ? 0.4 : 0;
      vx += (g[0] + eax * dec + dx / r * th) * d; vy += (g[1] + eay * dec + dy / r * th) * d;
      const s = Math.sqrt(vx * vx + vy * vy); if (s > ms) { vx *= ms / s; vy *= ms / s; }
      x += vx * d; y += vy * d; ex[k + 1] = x; ey[k + 1] = y;
    }
  }
}
function shotInfo(s) { // match a shot to the ability of its owner
  let best = null, bs = 1e9;
  const sh = s.mine ? S : E;
  for (const ab of [sh.primary, sh.secondary]) {
    if (!ab || ab.type !== 'projectile') continue;
    const sc = Math.abs((ab.radius === undefined ? 3 : ab.radius) - s.r) + (!!ab.homing !== !!s.homing && !ab.drift ? 5 : 0) + (!!ab.gravity !== !!s.gravity ? 3 : 0);
    if (sc < bs) { bs = sc; best = ab; }
  }
  return best;
}
function addThreat(o, R, dmg, left, hom, fuse) {
  const dx = o.x - me.x, dy = o.y - me.y, d = Math.sqrt(dx * dx + dy * dy), sv = Math.sqrt(o.vx * o.vx + o.vy * o.vy);
  const T = Math.min(TEND, left === null || left === undefined ? 99 : left);
  if (d > R + (Math.max(sv, hom ? hom.maxSpeed || 0 : 0) + Math.max(me.maxSpeed, Math.sqrt(me.vx * me.vx + me.vy * me.vy))) * T + 30) return;
  let k1 = K - 1, k0 = 0;
  if (left !== null && left !== undefined && left < TEND) { k1 = 0; while (k1 < K - 1 && TT[k1] < left) k1++; }
  if (fuse) k0 = k1;
  else if (!hom) { const rv = sv + Math.max(me.maxSpeed, Math.hypot(me.vx, me.vy)) * 1.1 + 30, te = (d - R - 30) / rv; while (k0 < k1 && TT[k0] < te) k0++; }
  const t = { R, dmg, k0, k1, d: d - R, hom: null, sx: null, sy: null };
  if (hom) { t.hom = hom; t.x = o.x; t.y = o.y; t.vx = o.vx; t.vy = o.vy; t.tr = (hom.turnRate || 90) * DEG; t.ms = hom.maxSpeed || sv; t.ac = hom.acceleration || 0; }
  else {
    t.sx = new Array(K + 1); t.sy = new Array(K + 1); t.sx[0] = o.x; t.sy[0] = o.y;
    if (o.gravity) {
      let x = o.x, y = o.y, vx = o.vx, vy = o.vy;
      for (let k = 0; k < K; k++) { const g = grav(x, y); vx += g[0] * DT[k]; vy += g[1] * DT[k]; x += vx * DT[k]; y += vy * DT[k]; t.sx[k + 1] = x; t.sy[k + 1] = y; }
    } else for (let k = 0; k < K; k++) { t.sx[k + 1] = o.x + o.vx * TT[k]; t.sy[k + 1] = o.y + o.vy * TT[k]; }
  }
  threats.push(t);
}
function buildThreats() {
  threats = [];
  const mr = me.r;
  for (const s of view.shots) {
    const ab = shotInfo(s);
    let dmg = s.damage || 0, R = s.r + mr + 4, fuse = false, hom = null;
    if (ab) {
      if (ab.explode) { dmg = Math.max(dmg, ab.explode.damage || 0); fuse = !!ab.fuse; R = (fuse || ab.explode.proximity ? ab.explode.radius * 0.95 : ab.explode.radius * 0.45) + mr + 6; }
      if (s.mine) {
        if (!(ab.explode && ab.explode.hurtsOwner) || !(fuse || s.left !== null && s.left < 0.5)) continue;
      }
      if (ab.triggerRadius) R = Math.max(R, ab.triggerRadius + mr + 5);
      if (ab.flak) { R = Math.max(R, ab.flak.radius * 0.8 + mr); dmg = Math.max(dmg, ab.flak.damage || 0); }
      if (ab.corrode) dmg += ab.corrode.damage * ab.corrode.ticks;
      if (ab.status) dmg += statusVal(ab.status) * 1.5;
      if (ab.well) { dmg += 2; R += 30; }
      if (ab.tether) dmg += 3;
      if (ab.homing && s.homing) hom = ab.homing;
      else if (ab.drift) hom = { turnRate: 60, acceleration: ab.drift.acceleration * 0.5, maxSpeed: ab.drift.maxSpeed };
    } else if (s.mine) continue;
    if (dmg <= 0) dmg = 0.5;
    addThreat(s, R, dmg, s.left, hom, fuse);
  }
  for (const r of view.rocks) addThreat(r, r.r + mr + 8, 1.5, null, null, false);
  for (const m of view.mines) {
    if (m.fuse > 0) addThreat(m, M.mines.blast + mr + 5, M.mines.damage, m.fuse, null, true);
    else addThreat(m, M.mines.trigger + mr + 8, M.mines.damage * 0.8, null, null, false);
  }
  const da = [E.primary, E.secondary];
  for (const dr of view.drones) {
    if (dr.mine || dr.on || dr.returning) continue;
    const ab = da.find(a => a && a.type === 'summon' && (a.drone || 'fighter') === dr.type);
    if (!ab || dr.type === 'decoy') continue;
    if (dr.type === 'fighter') { addThreat(dr, mr + 40, 0.3, null, null, false); continue; }
    const v = dr.type === 'swarmer' ? ab.damage || 1 : dr.type === 'boarder' ? (ab.crewPerSecond || 1) * (ab.boardTime || 4) : dr.type === 'leech' ? 2 : 3;
    addThreat(dr, dr.r + mr + 5, v, dr.left || null, { turnRate: ab.turnRate || 180, acceleration: 300, maxSpeed: ab.speed || 260 }, false);
  }
  if (threats.length > 26) { threats.sort((a, b) => a.d - b.d); threats.length = 26; }
}

// Simulate one plan. mode 0: head for h (burning) until t1, then aim. mode 1: aim all the time, burn if aimThr.
const hit = new Array(32), hx = new Array(32), hy = new Array(32), hvx = new Array(32), hvy = new Array(32);
function roll(st, mode, h, t1, aimThr) {
  let x = st.x, y = st.y, vx = st.vx, vy = st.vy, ang = st.ang, score = 0;
  RH = 0; RHs = 0; REX = 0; REN = 0;
  const nT = threats.length, R0 = body.r, sl = M.slingshot, RS = R0 * sl.radiusMultiplier, mr = me.r;
  for (let i = 0; i < nT; i++) { hit[i] = 0; const s = threats[i]; if (s.hom) { hx[i] = s.x; hy[i] = s.y; hvx[i] = s.vx; hvy[i] = s.vy; } }
  const ws = st.set, w0 = ws[0], w1 = ws[1], e0 = enSet[0], e1 = enSet[1], soft = M.gravitySoftening * M.gravitySoftening;
  const eAng = en.angle, eTr = en.frozen > 0 ? en.turnRate * 0.3 : en.turnRate, spd = leadW ? leadW.speed : 1e9;
  const side = leadW ? leadW.sides : [0], inv = st.inv || 0;
  let bumped = false, dead = false, dE = 0, minPow = 1e9;
  for (let k = 0; k < K; k++) {
    const dt = DT[k], t = TT[k], t0 = t - dt;
    const ox = x, oy = y;
    let dxe = ex[k] - x, dye = ey[k] - y;
    dE = Math.sqrt(dxe * dxe + dye * dye);
    const tl = Math.min(1.2, dE / spd);
    const aimDir = Math.atan2(dye + (evx - vx) * tl, dxe + (evy * 0 + evx * 0 + 0) + (0) + 0 * tl + 0);
    let ldx = dxe + (evx - vx) * tl, ldy = dye + (evy - vy) * tl;
    const aim = Math.atan2(ldy, ldx);
    const ctl = t0 >= st.shut;
    let burn = false;
    if (ctl) {
      let want;
      if (mode === 0 && t0 < t1) { want = h; }
      else {
        let bd = 9; want = aim;
        for (let i = 0; i < side.length; i++) { const e = wrap(aim - side[i] - ang); if (Math.abs(e) < bd) { bd = Math.abs(e); want = aim - side[i]; } }
      }
      const tr = t0 < st.froz ? 0 : st.tr * dt;
      const e = wrap(want - ang);
      ang += e > tr ? tr : e < -tr ? -tr : e;
      burn = mode === 0 && t0 < t1 ? Math.abs(wrap(h - ang)) < 1.05 : aimThr;
    }
    const bx = body.x - x, by = body.y - y, q = bx * bx + by * by, bd = Math.sqrt(q);
    const u = bd < RS ? Math.min(1, (RS - bd) / (RS - R0)) : 0;
    if (burn) {
      const th = (t0 < st.buffT ? st.thr * st.bThr : st.thr) * (1 + (sl.thrustMultiplier - 1) * u), ms = (t0 < st.buffT ? st.ms * st.bMs : st.ms) * (1 + (sl.maxSpeedMultiplier - 1) * u);
      const s0 = Math.sqrt(vx * vx + vy * vy);
      vx += Math.cos(ang) * th * dt; vy += Math.sin(ang) * th * dt;
      const s1 = Math.sqrt(vx * vx + vy * vy), cap = s0 > ms ? s0 : ms;
      if (s1 > cap) { vx *= cap / s1; vy *= cap / s1; }
    }
    if (!st.noG) {
      const f = body.gm / ((q + soft) * Math.sqrt(q + soft)) * (u > 0 && vx * bx + vy * by > 0 ? 1 + (sl.fallMultiplier - 1) * u : 1);
      vx += bx * f * dt; vy += by * f * dt;
    }
    for (let i = 0; i < wells.length; i++) {
      const w = wells[i]; if (w.left < t0) continue;
      const wx = w.x + w.vx * t - x, wy = w.y + w.vy * t - y, wq = wx * wx + wy * wy;
      if (wq < w.reach * w.reach) { const f = w.gm / ((wq + 1600) * Math.sqrt(wq + 1600)); vx += wx * f * dt; vy += wy * f * dt; if (wq < (w.r + mr + 12) * (w.r + mr + 12) && w.r > 0) { score -= 0.7; } }
    }
    x += vx * dt; y += vy * dt;
    // body
    const cx = x - body.x, cy = y - body.y, cd = Math.sqrt(cx * cx + cy * cy), lim = R0 + mr + 8;
    if (cd < lim + 14 || (bd < R0 * 4 && segD(ox - body.x, oy - body.y, cx, cy) < lim)) { if (cd < lim + 1 || segD(ox - body.x, oy - body.y, cx, cy) < lim) { score -= 3 - t * 0.4; dead = true; break; } score -= 0.05; }
    // threats
    for (let i = 0; i < nT; i++) {
      const s = threats[i];
      if (k > s.k1 || hit[i] === 2 || k < s.k0 && !s.hom) continue;
      let ax, ay, qx, qy;
      if (s.hom) {
        const px = hx[i], py = hy[i]; let hvX = hvx[i], hvY = hvy[i];
        const ha = Math.atan2(hvY, hvX), e = wrap(Math.atan2(y - py, x - px) - ha), mt = s.tr * dt;
        const na = ha + (e > mt ? mt : e < -mt ? -mt : e), sp = Math.min(Math.max(s.ms, 1), Math.sqrt(hvX * hvX + hvY * hvY) + s.ac * dt);
        hvX = Math.cos(na) * sp; hvY = Math.sin(na) * sp; hvx[i] = hvX; hvy[i] = hvY;
        hx[i] = px + hvX * dt; hy[i] = py + hvY * dt;
        ax = px - ox; ay = py - oy; qx = hx[i] - x; qy = hy[i] - y;
      } else { ax = s.sx[k] - ox; ay = s.sy[k] - oy; qx = s.sx[k + 1] - x; qy = s.sy[k + 1] - y; }
      if (k < s.k0) continue;
      const gx = qx - ax, gy = qy - ay, gg = gx * gx + gy * gy; let tt = gg > 0 ? -(ax * gx + ay * gy) / gg : 0; tt = tt < 0 ? 0 : tt > 1 ? 1 : tt;
      const mx = ax + gx * tt, my = ay + gy * tt, m2 = mx * mx + my * my, R = s.R;
      if (m2 < (R + 14) * (R + 14)) {
        if (m2 < R * R) {
          if (t > inv && t > st.shield) { const v = s.dmg * (hit[i] ? 0.7 : 1); RH += v; if (t <= 0.61) RHs += v; score -= P.wHit * v / crewM * (1.1 - t * 0.12); }
          hit[i] = 2;
        } else if (!hit[i]) { hit[i] = 1; score -= P.wHit * 0.3 * s.dmg / crewM; }
      }
    }
    // hazards
    if (hz) for (let i = 0; i < hz.length; i++) {
      const z = hz[i];
      if (z.type === 'flare') {
        if (cd < M.flares.reach + mr && Math.abs(wrap(Math.atan2(cy, cx) - z.angle)) < M.flares.spreadDegrees * DEG / 2 + 0.05 + mr / cd) {
          const front = z.phase === 'firing' ? z.front + M.flares.speed * t : t > z.left ? M.flares.speed * (t - z.left) : -1;
          if (front > cd - mr - 20 && front - M.flares.speed * dt - M.flares.thickness < cd + mr) score -= 0.25 * dt / 0.1 * 0.5;
          else if (front < 0) score -= 0.02;
        }
      } else if (z.type === 'jets') {
        const a = Math.abs(Math.sin(Math.atan2(cy, cx) - z.angle)) * cd;
        if (cd < M.jets.reach && a < M.jets.width / 2 + mr) score -= (z.phase === 'firing' || t > z.left ? 0.15 : 0.03) * dt;
      }
    }
    for (let i = 0; i < plats.length; i++) {
      const p = plats[i], px = p.x + p.vx * t - x, py = p.y + p.vy * t - y, pd = Math.sqrt(px * px + py * py);
      if (pd < M.platforms.range + 20) {
        score -= 0.35 / crewM * dt;
        if (p.aim > 0 && t >= p.aim - 0.05 && t0 <= p.aim + 0.1) { const a = Math.abs(wrap(Math.atan2(-py, -px) - p.angle)); if (a < (mr + 14) / pd + 0.06) score -= M.platforms.damage / crewM; }
      }
      if (pd < p.r + mr + 8) score -= 0.2;
    }
    for (let i = 0; i < zones.length; i++) { const z = zones[i]; if (z.left > t0) { const px = z.x + z.vx * t - x, py = z.y + z.vy * t - y; if (px * px + py * py < (z.r + mr + 5) * (z.r + mr + 5)) score -= 3 / crewM * dt; } }
    for (let i = 0; i < walls.length; i++) { const w = walls[i]; if (w.left > t0 && segD(w.x - x, w.y - y, w.x + w.dx - x, w.y + w.dy - y) < mr + 6) { score -= 2 / crewM; break; } }
    // exchange of fire
    dxe = ex[k + 1] - x; dye = ey[k + 1] - y; dE = Math.sqrt(dxe * dxe + dye * dye);
    if (dE < NB * BW) {
      const b = dE / BW | 0, disc = dt * (1 - t * 0.2);
      let blocked = false;
      if (cd < dE + R0) { const mbx = x - body.x, mby = y - body.y; blocked = segD(mbx, mby, mbx + dxe, mby + dye) < R0; }
      if (!blocked) {
        const dir = Math.atan2(dye, dxe);
        let mine = 0;
        for (let j = 0; j < 2; j++) {
          const w = j ? w1 : w0; if (!w || !w.kind) continue;
          const v = w.tab[b] * myUses[j]; if (v <= 0) continue;
          let er = 9;
          if (w.auto) er = 0; else { const dd = w === leadW ? aim : dir; for (let i = 0; i < w.sides.length; i++) { const e = Math.abs(wrap(dd - w.sides[i] - ang)); if (e < er) er = e; } }
          const tol = w.tol[b], f = er < tol ? 1 : er < tol + 0.8 ? 0.5 * (1 - (er - tol) / 0.8) : 0;
          if (v * f > mine) mine = v * f;
        }
        let their = 0;
        const back = dir + PI;
        for (let j = 0; j < 2; j++) {
          const w = j ? e1 : e0; if (!w || !w.kind) continue;
          const v = w.tab[b] * enUses[j]; if (v <= 0) continue;
          let er = 9;
          if (w.auto) er = 0; else for (let i = 0; i < w.sides.length; i++) { const e = Math.abs(wrap(back - w.sides[i] - eAng)); if (e < er) er = e; }
          er -= eTr * t * 0.85;
          const tol = w.tol[b], f = er < tol ? 1 : er < tol + 0.8 ? 0.6 * (1 - (er - tol) / 0.8) : 0;
          if (v * f > their) their = v * f;
        }
        if (t < st.shield) their = 0;
        if (dE > myReach) their *= P.far;
        mine *= calM / crewE; their *= calE / crewM;
        REX += mine * disc; REN += their * disc;
        score += (P.wOff * mine * st.dmg - P.wDef * their) * disc;
      }
      if (cw && t >= cw.t - 0.05 && t0 <= cw.t + 0.05 && dE < cw.range + mr + 40) { // the charged beam goes off about now
        const er = Math.abs(wrap(Math.atan2(-dye, -dxe) - eAng)) - eTr * Math.min(t, cw.t) * 0.95;
        const near = clamp(1.2 - Math.max(0, er - Math.atan(mr / dE) - 0.03) / 0.35, 0, 1);
        if (near > 0 && t > st.shield && t > inv) { score -= cw.dmg / crewM * near * 0.7; if (near >= 1) { RH += cw.dmg; if (t < 0.3) RHs += cw.dmg; } }
      }
      if (st.ram) { if (dE < mr + en.r + 15) score += st.ram / crewE; }
      else if (dE < mr + en.r + 20 && !bumped) { // a collision hurts, throws the lighter ship about and leaves it helpless for a moment
        const rv = Math.hypot(vx - (ex[k + 1] - ex[k]) / dt, vy - (ey[k + 1] - ey[k]) / dt);
        bumped = true; score -= P.bump * (0.1 + 0.4 * E.mass / (E.mass + S.mass)) * Math.min(1.5, 0.3 + rv / 250);
      }
    }
    for (let i = 0; i < pows.length; i++) {
      const p = pows[i]; if (p.arriving > t || p.left < t) continue;
      const px = p.x + p.vx * t - x, py = p.y + p.vy * t - y, pd = Math.sqrt(px * px + py * py) - p.r - mr;
      if (pd < minPow) minPow = pd;
    }
  }
  if (minPow < 1e8) score += minPow < 0 ? 0.2 : 0.1 * Math.max(0, 1 - minPow / 700);
  if (!dead) {
    const off = Math.abs(dE - dpref);
    score -= P.pull * Math.min(2.5, off / 500);
    // where would it drift to from here
    const rx = x - body.x, ry = y - body.y, rr = Math.sqrt(rx * rx + ry * ry);
    if (rr < 1100) {
      const L = rx * vy - ry * vx, en2 = (vx * vx + vy * vy) / 2 - body.gm / rr, e2 = 1 + 2 * en2 * L * L / (body.gm * body.gm);
      const peri = L * L / body.gm / (1 + Math.sqrt(Math.max(0, e2)));
      const inward = (rx * vx + ry * vy) < 0 || en2 < 0, safe = R0 + mr + 30;
      if (inward && peri < safe) {
        const g = body.gm / (rr * rr), vr = Math.max(0, -(rx * vx + ry * vy) / rr);
        const tf = (rr - safe) / Math.max(30, vr + 0.5 * g);
        const need = clamp((g * 1.5 + vr * vr / Math.max(40, 2 * (rr - safe))) / st.thr, 0, 2);
        score -= 0.8 * need * clamp(1 - peri / safe, 0.15, 1) / (0.6 + Math.max(0, tf));
      }
    }
  }
  return score;
}
function segD(ax, ay, bx, by) {
  const gx = bx - ax, gy = by - ay, gg = gx * gx + gy * gy; let t = gg > 0 ? -(ax * gx + ay * gy) / gg : 0; t = t < 0 ? 0 : t > 1 ? 1 : t;
  const x = ax + gx * t, y = ay + gy * t; return Math.sqrt(x * x + y * y);
}
let best;
// how the guess of what the guns do compares with what they did so far in this fight
let calM = 1, calE = 1, expM = 0, expE = 0, gotM = 0, gotE = 0, crewWas = null, enWas = null;
function calibrate() {
  if (crewWas !== null) { gotE += Math.max(0, crewWas - me.crew); if (en !== ghost && enWas !== null) gotM += Math.max(0, enWas - en.crew); }
  crewWas = me.crew; if (en !== ghost) enWas = en.crew;
  expE += Math.min(nowThreat(0.1), 3);
  const D = Math.hypot(en.x - me.x, en.y - me.y), b = clamp(D / BW | 0, 0, NB - 1);
  if (lastOut.p && mySet[0] && mySet[0].kind) expM += Math.min(mySet[0].D, mySet[0].tab[b] * Math.min(1, mySet[0].rof * 0.1));
  if (lastOut.s && mySet[1] && mySet[1].kind) expM += Math.min(mySet[1].D, mySet[1].tab[b] * Math.min(1, mySet[1].rof * 0.1));
  const ke = S.crew * P.calK, km = E.crew * P.calK;
  calE = clamp((gotE + ke) / (expE + ke), 0.3, 1.5); calM = clamp((gotM + km) / (expM + km), 0.5, 1.5);
}
let myReach = 0, cw = null, preE = 0;
let work = 0, rollCost = 0, coastS = 0;
function tryPlan(st, mode, h, t1, aimThr, bonus) {
  if (work + rollCost > 205000 && best) return;
  work += rollCost;
  const s = roll(st, mode, h, t1, aimThr) + (bonus || 0);
  if (!best || s > best.s) best = { s, mode, h, t1, aimThr, RH, RHs, REX, REN };
}
function search(st, nH, full) {
  best = null;
  tryPlan(st, 1, 0, 0, false, 0.004); if (full) coastS = best.s; tryPlan(st, 1, 0, 0, true, 0.002);
  const base = Math.atan2(en.y - me.y, en.x - me.x);
  if (full && prevPlan && prevPlan.mode === 0) tryPlan(st, 0, prevPlan.h, Math.max(0.1, prevPlan.t1 - 0.1), prevPlan.aimThr, 0.01);
  for (let i = 0; i < nH; i++) tryPlan(st, 0, base + i * TAU / nH, 9, true, 0);
  if (full) for (let i = 0; i < nH; i++) tryPlan(st, 0, base + i * TAU / nH, 0.75, false, 0);
  if (full > 1) for (let i = 0; i < nH; i++) tryPlan(st, 0, base + i * TAU / nH, 1.5, false, 0);
  if (0) { tryPlan(st, 0, prevPlan.h, Math.max(0.1, prevPlan.t1 - 0.1), prevPlan.aimThr, 0.01); }
  if (full && best.mode === 0) { const b = best; tryPlan(st, 0, b.h + 0.18, b.t1, b.aimThr); tryPlan(st, 0, b.h - 0.18, b.t1, b.aimThr); }
  return best;
}
function copySt(st, o) { const r = {}; for (const k in st) r[k] = st[k]; for (const k in o) r[k] = o[k]; return r; }

// direction to point a gun so that the shot meets the enemy; null if out of reach
function solve(w, off) { // off: from so many FS from now
  off = off || 0;
  if (w.kind === 'beam' || w.kind === 'chan') { const i = Math.max(off, w.ab.chargeTime && me.charging ? Math.min(FN, Math.round(me.charging / FS)) : 0); return { a: Math.atan2(fy[i] - me.y - me.vy * i * FS, fx[i] - me.x - me.vx * i * FS), t: 0, d: Math.hypot(fx[i] - me.x, fy[i] - me.y) }; }
  const inh = w.ab.inheritVelocity === false ? 0 : w.ab.inheritFraction === undefined ? 1 : w.ab.inheritFraction;
  const g = w.ab.gravity ? grav((me.x + en.x) / 2, (me.y + en.y) / 2) : [0, 0];
  let sp = w.ab.speed || w.speed;
  if (w.hom) sp = w.speed;
  const n = Math.min(FN, Math.ceil(w.life / FS) + 2);
  for (let i = 0; i <= n; i++) {
    const t = i * FS, q = Math.min(FN, i + off), rx = fx[q] - me.x - me.vx * (off * FS + inh * t) - 0.5 * g[0] * t * t, ry = fy[q] - me.y - me.vy * (off * FS + inh * t) - 0.5 * g[1] * t * t, d = Math.sqrt(rx * rx + ry * ry);
    if (d <= sp * t + me.r) return { a: Math.atan2(ry, rx), t, d };
  }
  return null;
}
function pathClear(ang, dist) { // is the body or a rock in the way
  const dx = Math.cos(ang) * dist, dy = Math.sin(ang) * dist;
  if (segD(me.x - body.x, me.y - body.y, me.x - body.x + dx, me.y - body.y + dy) < body.r + 3) return false;
  for (const r of view.rocks) if (segD(me.x - r.x, me.y - r.y, me.x - r.x + dx, me.y - r.y + dy) < r.r) return false;
  return true;
}
function think(v) {
  view = v; me = v.me; body = v.body;
  hist.push({ x: me.x, y: me.y, vx: me.vx, vy: me.vy, ang: me.angle, crew: me.crew }); if (hist.length > 80) hist.shift();
  const seen = !!v.enemy;
  if (seen) {
    en = v.enemy; lastSeen = v.time;
    if (pev && v.time - pev.t < 0.15) {
      const g = grav(en.x, en.y); let ax = (en.vx - pev.vx) / 0.1 - g[0], ay = (en.vy - pev.vy) / 0.1 - g[1]; const m = Math.hypot(ax, ay), mx = en.thrust * 1.2;
      if (m > mx) { ax *= mx / m; ay *= mx / m; }
      eax += (ax - eax) * 0.4; eay += (ay - eay) * 0.4;
    }
    pev = { vx: en.vx, vy: en.vy, t: v.time }; ghost = null;
  } else {
    if (!en) return { thrust: true };
    if (!ghost) ghost = Object.assign({}, en);
    const g = grav(ghost.x, ghost.y);
    { const a = Math.atan2(me.y - ghost.y, me.x - ghost.x), th = E.thrust * 0.7 * 0.1; ghost.angle = a; ghost.vx += Math.cos(a) * th; ghost.vy += Math.sin(a) * th; const s = Math.hypot(ghost.vx, ghost.vy); if (s > E.maxSpeed) { ghost.vx *= E.maxSpeed / s; ghost.vy *= E.maxSpeed / s; } }
    ghost.vx += g[0] * 0.1; ghost.vy += g[1] * 0.1; ghost.x += ghost.vx * 0.1; ghost.y += ghost.vy * 0.1; ghost.energy = Math.min(E.energy.max, ghost.energy + E.energy.regenPerSecond * 0.1);
    const W = M.arena.width, Hh = M.arena.height;
    ghost.x -= Math.round((ghost.x - me.x) / W) * W; ghost.y -= Math.round((ghost.y - me.y) / Hh) * Hh;
    en = ghost; eax = eay = 0;
  }
  crewM = Math.max(1, me.crew); crewE = Math.max(1, en.crew);
  mySet = myW[me.mode || 0]; enSet = enW[en.mode || 0];
  for (let j = 0; j < 2; j++) { myUses[j] = uses(mySet[j], me.energy, S.energy.regenPerSecond); enUses[j] = uses(enSet[j], en.energy, E.energy.regenPerSecond); }
  calibrate(); predictEnemy(); buildThreats();
  hz = v.hazards.length ? v.hazards : null; plats = v.platforms; wells = v.wells; zones = v.zones.filter(z => !z.mine); walls = v.walls.filter(w => !w.mine); if (walls.length > 40) walls = walls.slice(-40);
  pows = v.powerUps.filter(p => Math.hypot(p.x - me.x, p.y - me.y) < 1000).slice(0, 2);
  const D = Math.hypot(en.x - me.x, en.y - me.y);
  // which weapon to aim with, and from how far
  leadW = null; let bv = 0, bf = -1e9, mx = 0;
  const fr = [];
  for (let b = 1; b < NB; b++) {
    let m = 0, t = 0;
    for (let j = 0; j < 2; j++) {
      const w = mySet[j], q = enSet[j];
      if (w && w.kind) m = Math.max(m, w.tab[b] * Math.max(myUses[j], uses(w, S.energy.max * 0.5, S.energy.regenPerSecond)));
      if (q && q.kind) t = Math.max(t, q.tab[b] * Math.max(enUses[j], uses(q, E.energy.max * 0.5, E.energy.regenPerSecond)));
    }
    fr.push([m / crewE, t / crewM]); if (m / crewE > mx) mx = m / crewE;
  }
  myReach = 0; for (let b = NB - 1; b > 0; b--) if (fr[b - 1][0] >= 0.35 * mx) { myReach = (b + 1) * BW; break; }
  const minD = me.r + en.r + 40;
  for (let b = 1; b < NB; b++) {
    const f = fr[b - 1], d = (b + 0.5) * BW; if (d < minD) continue;
    if (f[0] < 0.3 * mx) continue;
    const s = f[0] * 1.2 - f[1]; if (s > bf) { bf = s; dpref = d - 10; }
  }
  if (mx === 0) dpref = 300;
  else { // outgunned by a full battery: hang about at the edge of its reach until it has shot itself empty
    const b = clamp((dpref + 10) / BW | 0, 1, NB - 2); let mb = 0, tb = 0, far = 0;
    for (let j = 0; j < 2; j++) {
      const w = mySet[j], q = enSet[j];
      if (w && w.kind) mb = Math.max(mb, w.tab[b] * Math.min(w.rof * 2.5, me.energy / Math.max(0.1, w.cost)));
      if (q && q.kind && q.kind !== 'drone' && q.kind !== 'bomb') { const z = q.tab[b] * Math.min(q.rof * 2.5, en.energy / Math.max(0.1, q.cost)); if (z > tb) { tb = z; far = NB - 1; while (far > b && q.tab[far] < q.maxTab * 0.3) far--; } }
    }
    const full = en.energy / E.energy.max;
    // battery empty while the other's is not: stay out of its reach until it has filled up again
    const mf = me.energy / S.energy.max, q0 = Math.min(0.25, 2 * Math.max(mySet[0] && mySet[0].kind ? mySet[0].cost : 0, 1) / S.energy.max);
    if (recover && (mf > 0.75 || mf > full + 0.25)) recover = false;
    else if (!recover && P.rec && mf < q0 && full > mf + 0.15 && S.maxSpeed > E.maxSpeed * 0.8 && en.crew > E.crew * 0.2) recover = true;
    if (recover) { let r = 0; for (const q of enSet) if (q && q.kind && q.kind !== 'drone' && q.kind !== 'bomb') { let z = NB - 1; while (z > 5 && q.tab[z] < q.maxTab * 0.3) z--; r = Math.max(r, z * BW); } dpref = Math.max(dpref, Math.min(1000, r + 100)); }
    if (tb > P.baitA * crewM && tb / crewM > P.baitB * mb / crewE && full > 0.55 && baited < 30 && far * BW > dpref + 60) { dpref = far * BW + 60; if (D < dpref + 400) baited += 0.1; }
  }
  for (let j = 0; j < 2; j++) { const w = mySet[j]; if (!w || !w.kind || w.auto) continue; const val = w.tab[clamp(D / BW | 0, 0, NB - 1)] * myUses[j] + w.maxTab * 0.001; if (val > bv) { bv = val; leadW = w; } }

  const chg = me.charging !== null ? mySet.find(w => w && w.type === 'beam' && w.ab.chargeTime && !w.ab.firesOnRelease) : null;
  if (chg) leadW = chg;
  const st = { x: me.x, y: me.y, vx: me.vx, vy: me.vy, ang: me.angle, thr: me.thrust, ms: me.maxSpeed, tr: me.turnRate, froz: me.frozen, shut: me.shutdown, shield: Math.max(me.shield, me.invulnerable), buffT: 0, bThr: 1, bMs: 1, set: mySet, dmg: 1, noG: false, ram: 0 };
  if (me.buff > 0) {
    const bf2 = S.secondary && S.secondary.type === 'buff' ? S.secondary : S.primary;
    st.buffT = 9; if (bf2.type === 'buff' && me.buff < TEND) { st.thr /= bf2.thrustMultiplier || 1; st.ms /= bf2.maxSpeedMultiplier || 1; st.buffT = me.buff; st.bThr = bf2.thrustMultiplier || 1; st.bMs = bf2.maxSpeedMultiplier || 1; }
    if (bf2.type === 'buff') { st.ram = bf2.ramDamage || 0; st.noG = !!bf2.ignoreGravity; }
  }
  const nH = threats.length > 16 ? 12 : 16;
  cw = null;
  if (seen && en.charging !== null) {
    for (const q of enSet) if (q && q.type === 'beam' && q.ab.chargeTime) {
      const base = (q.ab.damage || 1) * (q.ab.scalesWithEnergy ? Math.max(preE, q.ab.energyCost) / q.ab.energyCost : 1) + statusVal(q.ab.status);
      cw = { t: Math.max(0.05, en.charging), range: q.range, dmg: Math.min(base, me.crew * 1.2) };
    }
  } else preE = en.energy;
  let nh = 0, na = 0; for (const t of threats) if (t.hom) nh++; else na += (t.k1 - t.k0 + 1) / K;
  if (v.time - lastT > 0.15 && lastT > 0) costMul = Math.min(1.6, costMul * 1.12); // the last decision took too long
  lastT = v.time;
  work = 15000; rollCost = costMul * K * (85 + 4 * threats.length + 9 * na + 30 * nh + 14 * walls.length + 12 * plats.length + 4 * zones.length + 4 * wells.length + 8 * pows.length + (hz ? 12 : 0));
  let plan = search(st, nH, 2);
  const ctx = { D, st, plan, seen, out: {} };
  const fired = { primary: false, secondary: false };
  for (const j of [1, 0]) { const w = mySet[j]; if (w) fired[w.slot] = use(w, j, ctx) || false; }
  if (ctx.plan) plan = ctx.plan;
  prevPlan = plan;
  // steering
  let want, thrust;
  let aimA = null;
  if (leadW) { const s = solve(leadW, 2); if (s) { let bd = 9; for (const sd of leadW.sides) { const e = wrap(s.a - sd - me.angle); if (Math.abs(e) < bd) { bd = Math.abs(e); aimA = me.angle + e; } } } }
  const dt = droneTarget(ctx);
  if (dt && (plan.mode === 1 || dt.free && coastS > plan.s - 0.35 || Math.abs(wrap(dt.a - plan.h)) < 0.5)) { want = dt.a; thrust = plan.mode === 1 ? plan.aimThr : true; if (dt.fire && me.ready[dt.w.slot] && me.energy >= (dt.w.ab.energyCost || 0) && !me.charging) fired[dt.w.slot] = true; }
  else if (chg && aimA !== null && seen && coastS > plan.s - 0.6 && D < chg.range + 150) { want = aimA; thrust = false; }
  else if (plan.mode === 1) { want = aimA === null ? Math.atan2(en.y - me.y, en.x - me.x) - (leadW ? leadW.sides[0] : 0) : aimA; thrust = plan.aimThr; }
  else {
    want = plan.h; thrust = Math.abs(wrap(plan.h - me.angle)) < 1.05 + me.turnRate * 0.05;
    if (aimA !== null && D < (leadW.range + en.r) * 1.05 && Math.abs(wrap(aimA - plan.h)) < 0.35 && plan.RH < 1) want = aimA;
  }
  if (DBG) {
    if (dbgP && Math.abs(dbgP.t - v.time) < 0.02) { const e = Math.hypot(dbgP.x - me.x, dbgP.y - me.y), ve = Math.hypot(dbgP.vx - me.vx, dbgP.vy - me.vy); dbgN++; dbgS += e; dbgV += ve; if (ve > 12 && dbgL++ < 25) log(v.time.toFixed(1), 'pos err', e.toFixed(1), 'vel err', ve.toFixed(1), 'ang err', wrap(dbgP.a - me.angle).toFixed(3), 'v', Math.hypot(me.vx, me.vy) | 0, 'h', Math.hypot(me.x - body.x, me.y - body.y) - body.r | 0, 'burn', dbgP.burn); }
    if (seen) { dbgE.push([v.time + 0.5, fx[10], fy[10], v.time + 1, fx[20], fy[20], D]); for (const q of dbgE) { if (Math.abs(q[0] - v.time) < 0.02) { dbg5 += Math.hypot(q[1] - en.x, q[2] - en.y) < 300 ? Math.hypot(q[1] - en.x, q[2] - en.y) : 0; dbg5n++; } if (Math.abs(q[3] - v.time) < 0.02) { const z = Math.hypot(q[4] - en.x, q[5] - en.y); if (z < 400) { dbg1 += z; dbg1n++; } } } if (dbgE.length > 12) dbgE.shift(); }
    if (Math.round(v.time * 10) % 50 === 49) log('cal', calM.toFixed(2), calE.toFixed(2), expM.toFixed(1), gotM.toFixed(1), expE.toFixed(1), gotE.toFixed(1),'mean pos', (dbgS / dbgN).toFixed(2), 'vel', (dbgV / dbgN).toFixed(2), 'enemy .5s', (dbg5 / dbg5n).toFixed(1), '1s', (dbg1 / dbg1n).toFixed(1));
    const tr = clamp(wrap(want - me.angle), -me.turnRate * 0.1, me.turnRate * 0.1), g = grav(me.x, me.y); let nx = me.vx, ny = me.vy;
    if (thrust) { nx += Math.cos(me.angle + tr) * me.thrust * 0.1; ny += Math.sin(me.angle + tr) * me.thrust * 0.1; const s0 = Math.max(me.maxSpeed, Math.hypot(me.vx, me.vy)), s1 = Math.hypot(nx, ny); if (s1 > s0) { nx *= s0 / s1; ny *= s0 / s1; } }
    nx += g[0] * 0.1; ny += g[1] * 0.1; dbgP = { t: v.time + 0.1, x: me.x + (nx + me.vx) * 0.05, y: me.y + (ny + me.vy) * 0.05, vx: nx, vy: ny, a: me.angle + tr, burn: thrust };
  }
  if (LOG && Math.round(v.time * 10) % 5 === 0) log(v.time.toFixed(1), 'D', D | 0, 'pref', dpref | 0, 'm', plan.mode, 't1', plan.t1, 'aim', aimA === null ? '-' : wrap(aimA - me.angle).toFixed(2), 'h', plan.mode ? '' : wrap(plan.h - me.angle).toFixed(2), 's', plan.s.toFixed(2), 'X', plan.REX.toFixed(2), 'N', plan.REN.toFixed(2), 'hit', plan.RH.toFixed(1), fired.primary ? 'P' : '', fired.secondary ? 'S' : '', 'wk', work / 1000 | 0);
  let turn = wrap(want - me.angle);
  if (me.inverted > 0) turn = -turn;
  let p = fired.primary, s = fired.secondary;
  if (p) lastUse.primary = v.time; if (s) lastUse.secondary = v.time;
  if (me.scrambled > 0) { const q = p; p = s; s = q; }
  lastOut = { p: fired.primary, s: fired.secondary };
  return { turn, thrust, primary: p, secondary: s };
}

// an enemy drone worth shooting at before the ship
function droneTarget(c) {
  const w = leadW; if (!w || w.ab.holdCharge || w.ab.chargeTime || w.ab.burstOnRelease || w.ab.scalesWithEnergy || w.kind === 'claw' || w.kind === 'chan' && !w.D) return null;
  let bs = 0, b = null, n = 0;
  for (const d of view.drones) {
    if (d.mine || d.on || d.type === 'decoy' || d.returning) continue;
    const dx = d.x - me.x, dy = d.y - me.y, D = Math.hypot(dx, dy); if (D > Math.min(w.range, 420)) continue;
    n++;
    const val = d.type === 'fighter' ? 1 : d.type === 'boarder' ? 1.5 : 1, t = D / w.speed;
    const need = Math.ceil(d.crew / Math.max(0.5, w.kind === 'gun' ? w.D * 0.5 : 99)) * w.cost;
    let er = 9, a = 0; const ta = Math.atan2(dy + (d.vy - me.vy) * t, dx + (d.vx - me.vx) * t);
    for (const s of w.sides) { const e = wrap(ta - s - me.angle); if (Math.abs(e) < Math.abs(er)) { er = e; a = me.angle + e + wrap(Math.atan2(dy + (d.vy - me.vy) * (t + 0.1), dx + (d.vx - me.vx) * (t + 0.1)) - ta); } }
    const s = val / (0.4 + D / 400 + Math.abs(er) / me.turnRate) / (1 + need / S.energy.max * 3);
    if (s > bs) { bs = s; b = { a, w, fire: Math.abs(er) < Math.atan((d.r + (w.sr || 0) + w.cov) / D) + (w.arc || 0) + (w.spread || 0) / 3 }; }
  }
  if (!b) return null;
  const s = solve(w), inR = s && D_ok(c, w) && Math.abs(wrap(s.a - me.angle)) < me.turnRate * 0.6 + 0.2;
  if (inR && (n < 2 || crewE < 6)) return null;
  if (bs < (inR ? 1.0 : 0.22)) return null;
  b.free = !inR;
  return b;
}
function D_ok(c, w) { return c.seen && c.D - en.r < w.range; }
function gunAim(w) { // best {err, t, side} of the gun as the ship points now
  const s = solve(w); if (!s) return null;
  let er = 9; for (const sd of w.sides) er = Math.min(er, Math.abs(wrap(s.a - sd - me.angle)));
  return { er, t: s.t, d: s.d, a: s.a };
}
function use(w, j, c) {
  const ab = w.ab, slot = w.slot, was = slot === 'primary' ? lastOut.p : lastOut.s;
  const o = mySet[1 - j], D = c.D, plan = c.plan, Emax = S.energy.max;
  const bin = clamp(D / BW | 0, 0, NB - 1), gap = D - en.r;
  const ready = me.ready[slot], can = me.energy >= (ab.energyCost || 0);
  const full = me.energy / Emax;
  const eInv = en.shield > 0.15 || en.invulnerable > 0.15;
  const effOK = () => { // do not spend on the poorer weapon what the better one needs
    if (!o || !o.kind || !o.cost || full > 0.85) return true;
    const mineE = w.tab[bin] / Math.max(0.3, w.cost), oth = o.tab[bin] / o.cost;
    return mineE >= 0.6 * oth || me.energy >= w.cost + o.cost;
  };
  const saved = () => { // energy kept back for a defence
    if (!o || o.kind) return 0;
    return o.type === 'shield' || o.type === 'area' && (o.ab.destroysEnergyProjectiles || o.ab.subvert) ? o.cost * 0.4 : 0;
  };
  switch (ab.type) {
    case 'projectile': {
      if (w.kind === 'bomb') { // it drifts on with the enemy: only good while that flies straight
        const i = Math.min(FN, Math.round(w.life / FS)), dv = Math.hypot(fx[i] - en.x - en.vx * i * FS, fy[i] - en.y - en.vy * i * FS);
        if (ab.speed < 50 && dv > (ab.explode ? ab.explode.radius : 60) * 0.9 + en.r) return false;
      }
      if (w.kind === 'bomb') return ready && can && c.seen && !eInv && gap < w.range && effOK() && (full > 0.5 || en.crew <= w.D * 2);
      if (w.kind === 'orbit') { return ready && can && (!ab.maxActive || v_count(ab) < ab.maxActive) && (full > 0.5 || D < w.range * 1.5); }
      if (w.kind === 'mine') return ready && can && D < 500 && (!ab.maxActive || v_count(ab) < ab.maxActive) && full > 0.55;
      if (w.kind === 'claw') { const g = gunAim(w); return !was && ready && can && c.seen && !eInv && g !== null && g.d < w.range * 0.95 && g.er < Math.atan((en.r + w.sr) / g.d) * 0.8 && pathClear(g.a, g.d) && me.energy > w.cost + (o && o.cost || 0) * 2; }
      const g = c.seen || view.time - lastSeen < 0.4 ? gunAim(w) : null;
      if (ab.burstOnRelease && was) {
        const sh = view.shots.filter(s => s.mine && Math.abs(s.r - w.sr) < 0.6);
        let sd = null; for (const s of sh) if (!sd || s.id > sd.id) sd = s;
        if (sd) {
          const rx = en.x - sd.x, ry = en.y - sd.y, rvx = en.vx - sd.vx, rvy = en.vy - sd.vy, d = Math.hypot(rx, ry), rr = (rx * rvx + ry * rvy);
          const tc = -rr / (rvx * rvx + rvy * rvy + 1), miss = Math.hypot(rx + rvx * tc, ry + rvy * tc);
          const br = ab.burst ? ab.burst.speed * ab.burst.lifetime * 0.7 : ab.zone ? ab.zone.radius * 0.7 : ab.well ? ab.well.radius * 0.3 : 60;
          if (tc < 0.06) return false;
          if (miss < en.r + sd.r) return ab.burst ? true : d > br * 0.3 + en.r;
          return !(tc < 0.13 && d < br + en.r) || d > br + en.r + 100;
        }
        return view.time - lastUse[slot] < 0.05 ? false : false;
      }
      if (ab.holdCharge) {
        const mt = ab.holdCharge.maxTime, ch = me.charged;
        if (ch === null) return ready && can && D < w.range * 1.6 && me.energy > w.cost * 0.7;
        if (!g || eInv) return true;
        const okA = g.er < Math.atan((en.r + w.sr * 2) / Math.max(30, g.d)) * 0.7 && pathClear(me.angle, g.d - en.r);
        const enough = ch >= mt * 0.95 || me.energy < 1 || (g.t < 0.35 && ch > mt * 0.4) || (g.t < 0.2);
        return !(okA && enough);
      }
      if (!ready || !can || !g || eInv) return false;
      if (ab.maxActive && v_count(ab) >= ab.maxActive) return false;
      if (ab.well && D < 280) return false;
      if (ab.explode && ab.explode.hurtsOwner && D < ab.explode.radius + me.r + en.r + 30) return false;
      if (ab.explode && ab.explode.hurtsOwner && !pathClear(me.angle, ab.explode.radius + me.r + 40)) return false;
      if (g.t > w.life + 0.05 || ab.returns && g.t > (ab.returns.after || 0.6) * 1.5) return false;
      const cover = en.r + w.sr + w.cov, n = w.n || 1;
      if (ab.fuse && ab.explode && Math.abs(g.t - w.life) > 0.15 + ab.explode.radius * 0.7 / w.speed) return false;
      const tol = w.spread >= 6 ? PI : w.auto ? PI : Math.atan(cover / Math.max(30, g.d)) * 0.85 + (n > 1 ? w.spread / 2 * 0.8 : 0) + w.jit * 0.3 + (w.hom ? (w.hom.drift ? 2 : 0.8) : 0);
      if (g.er > tol) return false;
      if (!w.hom && !ab.piercesRocks && !pathClear(me.angle, g.d - en.r)) { if (!pathClear(w.sides.length > 1 ? g.a : me.angle, g.d - en.r)) return false; }
      let p = w.pt[bin] || w.tab[bin] / w.D;
      if (ab.returns) p = Math.max(p, 0.5);
      if (w.cost > 0 && me.energy - (ab.energyCost || 0) < saved() && full < 0.9) return false;
      const th = P.th * (full > 0.9 ? 0.12 : full > 0.6 ? 0.22 : 0.32) + P.dear * Math.min(0.6, (ab.energyCost || 0) / Emax);
      if (p < th && !(w.spread >= 6)) return false;
      if (w.spread >= 6 && gap > w.range) return false;
      return effOK();
    }
    case 'beam': {
      const g = gunAim(w), inR = g.d - en.r < w.range * 0.99;
      const tol = Math.atan(en.r / Math.max(30, g.d)) * 0.9 + (w.arc || 0) * 0.8;
      if (ab.firesOnRelease) {
        if (me.charging === null) return can && D < w.range + 350 && c.seen;
        if (me.charging > 0) return true;
        return !(c.seen && inR && g.er < tol && !eInv && pathClear(me.angle, g.d - en.r));
      }
      if (me.charging !== null) return false;
      if (!ready || !can) return false;
      if (w.auto) {
        let sh = 0; for (const s of view.shots) if (!s.mine && Math.hypot(s.x - me.x, s.y - me.y) < Math.min(w.range, 220)) sh += s.damage || 1;
        for (const s of view.drones) if (!s.mine && Math.hypot(s.x - me.x, s.y - me.y) < w.range * 0.9) sh += 1;
        return sh > 0 || c.seen && !eInv && gap < w.range;
      }
      if (c.seen && !eInv && w.cost > 0 && (me.energy - ab.energyCost >= saved() || full > 0.9)) {
        if (ab.scalesWithEnergy) { if (me.energy >= Math.min(Emax * 0.8, Math.max(ab.energyCost, ab.energyCost * en.crew / ab.damage)) && gap < w.range * 0.9 && g.er < tol + 0.15 && pathClear(me.angle, g.d - en.r)) return true; return false; }
        if (inR && g.er < tol + (ab.chargeTime ? Math.min(0.4, me.turnRate * ab.chargeTime * 0.4) : 0) && pathClear(me.angle, g.d - en.r) && effOK()) return true;
      }
      if (full > 0.5) for (const s of view.drones) if (!s.mine && !s.on && s.type !== 'decoy') { // swat drones
        const dd = Math.hypot(s.x - me.x, s.y - me.y); if (dd < w.range && Math.abs(wrap(Math.atan2(s.y - me.y, s.x - me.x) - me.angle)) < s.r / dd + (w.arc || 0)) return true;
      }
      return false;
    }
    case 'channel': {
      if (ab.damagePerSecond) { const g = gunAim(w); return c.seen && !eInv && g.d - en.r < w.range && g.er < Math.atan(en.r / Math.max(30, g.d)) + (w.arc || 0) && pathClear(g.a, g.d - en.r) && me.energy > 0.5; }
      if (ab.trail) { // wall behind when the enemy is behind and near
        const b = Math.abs(wrap(Math.atan2(en.y - me.y, en.x - me.x) - Math.atan2(me.vy, me.vx)));
        return D < 450 && b > 1.7 && me.energy > (o && o.cost || 0) * 1.5 && c.seen;
      }
      if (!c.seen || D > (ab.range || 350)) return false;
      const need = (o && o.cost || 0) * 1.1;
      if (ab.pullForce && !ab.drag && (Math.hypot(en.vx, en.vy) > E.maxSpeed * 1.05 || (en.x - me.x) * (en.vx - me.vx) + (en.y - me.y) * (en.vy - me.vy) < -60 * D)) return false;
      if (ab.pullForce && !ab.drag) return D > dpref + 80 && D > (o && o.range || 0) * 0.5 && me.energy > Math.max(need + (was ? 0 : 4), Emax * (was ? 0.5 : 0.65));
      return D > me.r + en.r && me.energy > need + (was ? 0 : 3);
    }
    case 'shield': {
      if (!ready || !can || me.shield > 0.1) return false;
      const near = nowThreat(ab.duration || 1.5);
      if (cw && cw.t > 0.3 && plan.RHs < crewM * 0.6) return false;
      if (cw && D < cw.range + 60 && cw.dmg >= 2 && Math.abs(wrap(Math.atan2(me.y - en.y, me.x - en.x) - en.angle)) < 0.5) return true;
      const sum = plan.RHs + near * 0.7;
      return plan.RHs >= Math.min(4, crewM * 0.4) || (plan.RHs >= 1 && full > 0.95) || sum > Math.min(4.5, crewM * 0.45);
    }
    case 'area': {
      if (!ready || !can) return false;
      let inc = 0;
      for (const s of view.shots) { if (s.mine) continue; const d = Math.hypot(s.x - me.x, s.y - me.y); if (d > (ab.radius || 160)) continue; if (ab.subvert || ab.destroysEnergyProjectiles && !s.gravity || ab.push > 200) { const mv = (me.x - s.x) * (s.vx - me.vx) + (me.y - s.y) * (s.vy - me.vy); if (mv > 0) inc += (s.damage || 2) * (ab.push > 200 && !ab.subvert && s.gravity ? 0.5 : 1); } }
      for (const s of view.drones) if (!s.mine && Math.hypot(s.x - me.x, s.y - me.y) < (ab.radius || 160)) inc += ab.subvert ? 2 : 0.7;
      if (plan.RHs >= 1 && inc >= 2 || inc >= 4) return true;
      if (ab.status && gap < (ab.radius || 160) * 0.95 && c.seen && !eInv) return true;
      if (ab.throwsKnives && D < 400 && v_count(null) >= 3) return true;
      return false;
    }
    case 'blink': {
      if (!ready || !can) return false;
      const dist = ab.distance || 300, ca = Math.cos(me.angle), sa = Math.sin(me.angle);
      if (ab.pathDamage && c.seen && !eInv) { const dx = fx[1] - me.x, dy = fy[1] - me.y, al = dx * ca + dy * sa, pe = Math.abs(dx * sa - dy * ca); if (al > 0 && al < dist && pe < en.r + me.r * 0.5 && segD(me.x - body.x, me.y - body.y, me.x - body.x + ca * dist, me.y - body.y + sa * dist) > body.r + me.r + 20) return true; }
      return tryJump(c, { x: me.x + ca * dist, y: me.y + sa * dist, inv: ab.invulnerableTime || 0 }, ab.energyCost, 0.1);
    }
    case 'teleport': {
      if (!ready || !can) return false;
      if (ab.destination === 'behindEnemy') { const bd = ab.behindDistance || 220, sp = ab.spoolTime || 0.5, i = Math.min(FN, Math.round(sp / FS)); return c.seen && me.energy >= ab.energyCost + (o && o.cost || 0) * 2 && tryJump(c, { x: fx[i] - Math.cos(en.angle) * bd, y: fy[i] - Math.sin(en.angle) * bd }, ab.energyCost, 0.12); }
      return plan.s < -0.9 || (plan.RH >= Math.min(4, crewM * 0.4)) || (plan.REN > 0.6 && plan.REN > plan.REX * 2 && full > 0.7);
    }
    case 'rewind': {
      const n = Math.round((ab.seconds || 3) * 10); if (!ready || !can || hist.length <= n) return false;
      const h = hist[hist.length - 1 - n];
      if (Math.hypot(h.x - me.x, h.y - me.y) > 2000) return false;
      return tryJump(c, { x: h.x, y: h.y, vx: h.vx, vy: h.vy, ang: h.ang, inv: ab.invulnerableTime || 0 }, ab.energyCost, 0.12);
    }
    case 'maneuver': {
      if (!ready || !can) return false;
      const rot = (ab.rotate === undefined ? 180 : ab.rotate) * DEG, vel = ab.velocity || 'keep'; let vx = me.vx, vy = me.vy;
      if (vel === 'reverse') { vx = -vx; vy = -vy; } else if (vel === 'stop') { vx = vy = 0; } else if (vel === 'rotate') { const q = Math.cos(rot), r = Math.sin(rot); vx = me.vx * q - me.vy * r; vy = me.vx * r + me.vy * q; }
      return tryJump(c, { vx, vy, ang: me.angle + rot }, ab.energyCost, 0.04);
    }
    case 'transform': {
      if (!ready || !can || was || view.time - lastTrans < 0.8) return false;
      const to = me.mode ? 0 : 1, f = x => to ? x || 1 : 1 / (x || 1);
      const r = tryJump(c, { thr: me.thrust * f(ab.thrustMultiplier), ms: me.maxSpeed * f(ab.maxSpeedMultiplier), tr: me.turnRate * f(ab.turnMultiplier), set: myW[to] }, ab.energyCost, 0.03);
      if (r) lastTrans = view.time; return r;
    }
    case 'buff': {
      if (!ready || !can || me.buff > 0) return false;
      if (ab.evadeChance && (plan.RH >= 2 || nowThreat(1) > 1.5)) return true;
      if (ab.damageMultiplier > 1 && o && o.kind && D < o.range && me.energy > w.cost + o.cost * 2) return true;
      if (ab.ramDamage && c.seen && !eInv) { const g = Math.abs(wrap(Math.atan2(en.y - me.y, en.x - me.x) - me.angle)); if (g < 0.5 && gap < me.maxSpeed * (ab.maxSpeedMultiplier || 1) * (ab.duration || 1.5) * 0.6) return true; }
      if ((ab.thrustMultiplier || 1) > 1 || (ab.maxSpeedMultiplier || 1) > 1 || ab.zeroVelocity) {
        const s = { buffT: ab.duration || 1.5, bThr: ab.thrustMultiplier || 1, bMs: ab.maxSpeedMultiplier || 1, noG: !!ab.ignoreGravity, ram: ab.ramDamage || 0 }; if (ab.zeroVelocity) s.vx = s.vy = 0;
        return tryJump(c, s, ab.energyCost, 0.06);
      }
      return false;
    }
    case 'cloak': {
      if (!ready || !can || me.cloak > 0) return false;
      return me.energy >= w.cost + (o && o.cost || 0) * 2 && D > 250 && (full > 0.8 || plan.RH > 1);
    }
    case 'summon': {
      if (!ready || !can) return false;
      let n = 0; for (const d of view.drones) if (d.mine && d.type === (ab.drone || 'fighter')) n++;
      const mxA = ab.maxActive === undefined ? 4 : ab.maxActive;
      if (mxA && n > mxA - (ab.count || 1)) return false;
      if (ab.drone === 'decoy') { let h = 0; for (const s of view.shots) if (!s.mine && s.homing) h++; return h > 0 && n === 0 || full > 0.9 && D < 700 && n === 0; }
      if (ab.crewFromShip && me.crew <= (ab.droneCrew || 2) * (ab.count || 1) + 4) return false;
      if (ab.drone && ab.drone !== 'fighter' && (!c.seen || eInv || D > w.range)) return false;
      if (ab.drone === 'limpet') { let on = 0; for (const d of view.drones) if (d.mine && d.on === 'enemy') on++; if (on >= (ab.limpet && ab.limpet.most || 5)) return false; }
      return D < 1100 && (me.energy >= w.cost + (o && o.cost || 0) * (ab.drone === 'limpet' ? 2.5 : 1) || full > 0.9);
    }
    case 'improbability': return ready && can && (full > 0.85 || plan.RH >= 4) && (me.energy >= w.cost + (o && o.cost || 0));
  }
  return false;
}
function v_count(ab) { let n = 0; for (const s of view.shots) if (s.mine && (!ab || Math.abs(s.r - (ab.radius === undefined ? 3 : ab.radius)) < 0.8)) n++; return n; }
function nowThreat(T) { // crew the enemy's guns would take in T seconds, as it points now
  if (en === ghost) return 0;
  const dx = me.x - en.x, dy = me.y - en.y, D = Math.hypot(dx, dy), b = clamp(D / BW | 0, 0, NB - 1), dir = Math.atan2(dy, dx); let r = 0;
  for (let j = 0; j < 2; j++) { const w = enSet[j]; if (!w || !w.kind || w.kind === 'drone' || w.kind === 'bomb' || w.ab.chargeTime) continue; let er = w.auto ? 0 : 9; for (const s of w.sides) er = Math.min(er, Math.abs(wrap(dir - s - en.angle))); if (er < w.tol[b] + 0.08) r = Math.max(r, w.tab[b] * Math.min(w.rof * T, en.energy / Math.max(0.2, w.cost))); }
  return r;
}
let costMul = 1, lastT = 0, recover = false, jumps = 0, baited = 0;
function tryJump(c, o, cost, margin) { // would the search do much better from the changed state?
  if (jumps === view.time) return false; jumps = view.time;
  const base = c.plan, st = copySt(c.st, o);
  work = Math.min(work, 205000 - rollCost * 5);
  const u0 = myUses[0], u1 = myUses[1];
  for (let j = 0; j < 2; j++) myUses[j] = uses(st.set[j], Math.max(0, me.energy - (cost || 0)), S.energy.regenPerSecond);
  const p = search(st, 8, 0);
  myUses[0] = u0; myUses[1] = u1;
  if (p.s > base.s + margin + P.jE * (cost || 0) / S.energy.max) { c.plan = p; return true; }
  return false;
}
