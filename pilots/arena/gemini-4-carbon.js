// Star Melee Pilot - Final Version (Round 5)
const TWO_PI = Math.PI * 2;
const DEG2RAD = Math.PI / 180;

const STEPS = 12;
const EN_STEPS = 25;
const MAX_ROCKS = 14;
const MAX_SHOTS = 22;
const MAX_DRONES = 10;
const MAX_OBS = 40;
const HIST_N = 120;

let cfg = null;
let W = 4800, H = 2700, invW = 1 / 4800, invH = 1 / 2700;
let dtDec = 0.1, dtSub = 0.008333;
let soft2 = 400, absMax = 900;
let slingR = 4.6, slingThrust = 6, slingSpd = 6, slingFall = 2;

let myShip = null, enShip = null;
let myPri = null, mySec = null, enPri = null, enSec = null;
let enCanCloak = false, enHasSubvert = false, enSplashPad = 0;

const coastX = new Float64Array(STEPS + 1);
const coastY = new Float64Array(STEPS + 1);
const reachR = new Float64Array(STEPS + 1);

const enX = new Float64Array(EN_STEPS + 1);
const enY = new Float64Array(EN_STEPS + 1);
const enVx = new Float64Array(EN_STEPS + 1);
const enVy = new Float64Array(EN_STEPS + 1);

const pdX = new Float64Array(EN_STEPS + 1);
const pdY = new Float64Array(EN_STEPS + 1);

const obsCnt = new Int32Array(STEPS + 1);
const obsX0 = new Float64Array((STEPS + 1) * MAX_OBS);
const obsY0 = new Float64Array((STEPS + 1) * MAX_OBS);
const obsX1 = new Float64Array((STEPS + 1) * MAX_OBS);
const obsY1 = new Float64Array((STEPS + 1) * MAX_OBS);
const obsR = new Float64Array((STEPS + 1) * MAX_OBS);
const obsSoft = new Float64Array((STEPS + 1) * MAX_OBS);
const obsPen = new Float64Array((STEPS + 1) * MAX_OBS);

const hT = new Float64Array(HIST_N);
const hX = new Float64Array(HIST_N);
const hY = new Float64Array(HIST_N);
const hVx = new Float64Array(HIST_N);
const hVy = new Float64Array(HIST_N);
let hHead = 0, hCount = 0;

let prevPri = false, prevSec = false;
let burstIdPri = -1, burstIdSec = -1;
let myShotIds = [];
let muzIdxPri = 0, muzIdxSec = 0;
let chanOnPri = true, chanOnSec = true;
let lastSweepEnd = -1;
let salvoStartPri = -10, salvoEndPri = -10;
let salvoStartSec = -10, salvoEndSec = -10;
let lastTransT = -10, lastManT = -10, lastTelT = -10;
let preTelSafe = false;
let lastHitMeT = -10;

let lastEn = null;
let prevEnVx = 0, prevEnVy = 0, prevEnT = -1;
let estEnAx = 0, estEnAy = 0;

let strafeDir = 1, nextFlipT = 2.2;
let prevCrew = -1, prevEnergy = -1;
let errLogged = false;

function wx(dx) { return dx - Math.round(dx * invW) * W; }
function wy(dy) { return dy - Math.round(dy * invH) * H; }

function normA(a) {
  a = a % TWO_PI;
  if (a > Math.PI) a -= TWO_PI;
  else if (a < -Math.PI) a += TWO_PI;
  return a;
}

function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

function parseAb(ab, slot) {
  if (!ab || !ab.type) return { type: 'none', slot, cost: 999, off: false, effR: 0, dmg: 0, pd: false, pdDrone: false };
  const t = ab.type;
  const defCost = t === 'projectile' ? 1 : t === 'beam' ? 2 : t === 'channel' ? 0 :
    t === 'maneuver' ? 2 : t === 'transform' ? 4 : t === 'buff' ? 5 :
    (t === 'shield' || t === 'blink' || t === 'cloak') ? 6 : t === 'area' ? 8 : 10;
  const o = {
    raw: ab, type: t, slot, name: ab.name || t,
    cost: ab.energyCost !== undefined ? ab.energyCost : defCost,
    off: false, effR: 350, dmg: 0, pd: false, pdDrone: false
  };

  if (t === 'projectile') {
    o.damage = ab.damage !== undefined ? ab.damage : 1;
    o.speed = ab.speed !== undefined ? ab.speed : 500;
    o.life = ab.lifetime !== undefined ? ab.lifetime : 1;
    o.grav = !!ab.gravity;
    o.inh = ab.inheritVelocity !== false;
    o.inhF = ab.inheritFraction !== undefined ? ab.inheritFraction : 1;
    o.r = ab.radius !== undefined ? ab.radius : 3;
    o.count = ab.count || 1;
    o.spread = (ab.spread || 0) * DEG2RAD;
    o.sides = ab.sides || null;
    o.muzzles = ab.muzzles || null;
    o.altMuz = !!ab.alternateMuzzles;
    o.aims = !!ab.aimsItself;
    o.spawnAt = ab.spawnAt || null;
    o.flakHome = ab.flakAtHome || 0;
    o.range = ab.range || 400;
    o.homing = ab.homing || null;
    o.drift = ab.drift || null;
    o.burst = ab.burst || null;
    o.well = ab.well || null;
    o.zone = ab.zone || null;
    o.flak = ab.flak || null;
    o.explode = ab.explode || null;
    o.corrode = ab.corrode || null;
    o.status = ab.status || null;
    o.orbit = ab.orbit || null;
    o.returns = ab.returns || null;
    o.tether = ab.tether || null;
    o.salvo = ab.salvo || null;
    o.trigR = ab.triggerRadius || 0;
    o.hold = ab.holdCharge || null;
    o.burstRel = !!ab.burstOnRelease;
    o.maxAct = ab.maxActive || 0;
    o.shootable = !!(ab.shootable || ab.stoppedByShots);
    o.pierces = !!ab.pierces;
    o.piercesRocks = !!(ab.pierces || ab.piercesRocks);
    o.hurtsSelf = !!(ab.explode && ab.explode.hurtsOwner);
    o.isMine = o.speed < 85 && (o.trigR > 0 || !!(o.explode && o.explode.proximity));

    let d = o.damage * o.count;
    if (o.salvo && o.salvo.count > 1) d *= Math.min(3, o.salvo.count);
    if (o.explode) d = Math.max(d, o.explode.damage || 0);
    if (o.flak) d += o.flak.damage || 0;
    if (o.corrode) d += (o.corrode.damage || 0) * (o.corrode.ticks || 1);
    if (o.burst) d = Math.max(d, o.damage + (o.burst.damage || 1) * 2.5);
    o.dmg = d;

    const lf = o.life > 0 ? o.life : 3.0;
    if (o.spawnAt === 'enemy') o.effR = o.range;
    else if (o.orbit) o.effR = (o.orbit.strikeRange || 260) + (o.orbit.radius || 40);
    else if (o.isMine) o.effR = Math.max(240, (o.trigR || 90) * 3.2);
    else {
      let ext = 0;
      if (o.burst) ext = (o.burst.speed || 260) * (o.burst.lifetime || 0.45) * 0.55;
      if (o.explode) ext = Math.max(ext, (o.explode.radius || 40) * 0.6);
      const sp = o.homing ? Math.max(o.speed, (o.homing.maxSpeed || o.speed) * 0.85) : o.speed;
      o.effR = Math.min(1300, sp * lf + ext);
    }
    o.off = true;
    const fwdOk = !o.sides || o.sides.indexOf(0) >= 0;
    o.pd = !o.burstRel && !o.hold && !o.orbit && !o.spawnAt && !o.isMine && o.cost <= 4 && o.speed >= 420 && fwdOk;
    o.pdDrone = !o.hold && !o.orbit && !o.spawnAt && !o.isMine && o.cost <= 7 && o.speed >= 400 && fwdOk;
  } else if (t === 'beam') {
    o.damage = ab.damage !== undefined ? ab.damage : 1;
    o.range = ab.range !== undefined ? ab.range : 250;
    o.chargeT = ab.chargeTime || 0;
    o.fireRel = !!ab.firesOnRelease;
    o.sweep = (ab.sweepArc || 0) * DEG2RAD;
    o.sweepT = ab.sweepTime !== undefined ? ab.sweepTime : 0.5;
    o.pierces = !!ab.pierces;
    o.steal = ab.crewStolen || 0;
    o.drain = ab.energyDrain || 0;
    o.auto = !!ab.autoAim;
    o.everyShot = !!ab.everyShot;
    o.status = ab.status || null;
    o.chain = ab.chain || null;
    o.scales = !!ab.scalesWithEnergy;
    o.dmg = o.damage + o.steal + o.drain * 0.35 + (o.status ? 2 : 0);
    o.effR = o.range;
    o.off = true;
    o.pd = o.chargeT === 0 && o.cost <= 7;
    o.pdDrone = o.pd;
  } else if (t === 'channel') {
    o.drainPs = ab.drainPerSecond !== undefined ? ab.drainPerSecond : 5;
    o.range = ab.range !== undefined ? ab.range : 350;
    o.dps = ab.damagePerSecond || 0;
    o.track = (ab.trackArc || 0) * DEG2RAD;
    o.trail = ab.trail || null;
    o.pull = ab.pullForce !== undefined ? ab.pullForce : (o.dps > 0 || o.trail ? 0 : 8000);
    o.drag = ab.drag || 0;
    o.effR = o.trail ? 260 : o.range;
    o.dmg = o.dps > 0 ? o.dps * 0.5 : 1;
    o.off = o.dps > 0;
    o.pd = o.dps > 0;
    o.pdDrone = o.pd;
  } else if (t === 'shield') {
    o.dur = ab.duration !== undefined ? ab.duration : 1.5;
  } else if (t === 'blink') {
    o.dist = ab.distance !== undefined ? ab.distance : 300;
    o.invT = ab.invulnerableTime || 0;
    o.pathDmg = ab.pathDamage || 0;
  } else if (t === 'teleport') {
    o.spool = ab.spoolTime !== undefined ? ab.spoolTime : 0.5;
    o.dest = ab.destination || 'random';
    o.wayBack = ab.wayBack || 0;
    o.behind = ab.behindDistance !== undefined ? ab.behindDistance : 220;
  } else if (t === 'rewind') {
    o.secs = ab.seconds !== undefined ? ab.seconds : 3;
  } else if (t === 'summon') {
    o.drone = ab.drone || 'fighter';
    o.count = ab.count !== undefined ? ab.count : 1;
    o.maxAct = ab.maxActive !== undefined ? ab.maxActive : 4;
    o.dCrew = ab.droneCrew !== undefined ? ab.droneCrew : 2;
    o.dLife = ab.droneLifetime !== undefined ? ab.droneLifetime : 15;
    o.fromShip = !!ab.crewFromShip;
    o.recall = !!ab.recall;
    o.speed = ab.speed !== undefined ? ab.speed : 260;
    o.effR = Math.min(760, o.speed * o.dLife * 0.42);
    o.off = o.drone !== 'decoy';
  } else if (t === 'buff') {
    o.dur = ab.duration !== undefined ? ab.duration : 1.5;
    o.thrM = ab.thrustMultiplier !== undefined ? ab.thrustMultiplier : 1;
    o.spdM = ab.maxSpeedMultiplier !== undefined ? ab.maxSpeedMultiplier : 1;
    o.dmgM = ab.damageMultiplier !== undefined ? ab.damageMultiplier : 1;
    o.ram = ab.ramDamage || 0;
    o.evade = ab.evadeChance || 0;
    o.noGrav = !!ab.ignoreGravity;
    o.zeroV = !!ab.zeroVelocity;
  } else if (t === 'area') {
    o.r = ab.radius !== undefined ? ab.radius : 160;
    o.push = ab.push !== undefined ? ab.push : 300;
    o.killProj = !!ab.destroysEnergyProjectiles;
    o.subvert = !!ab.subvert;
    o.knives = !!ab.throwsKnives;
    o.status = ab.status || null;
  } else if (t === 'cloak') {
    o.dur = ab.duration !== undefined ? ab.duration : 6;
    o.mult = ab.firstShotMultiplier !== undefined ? ab.firstShotMultiplier : 1;
    o.beamsPass = !!ab.beamsPass;
  } else if (t === 'maneuver') {
    o.rot = (ab.rotate !== undefined ? ab.rotate : 180) * DEG2RAD;
    o.vel = ab.velocity || 'keep';
    o.tear = ab.tear || null;
  } else if (t === 'transform') {
    o.thrM = ab.thrustMultiplier !== undefined ? ab.thrustMultiplier : 1;
    o.spdM = ab.maxSpeedMultiplier !== undefined ? ab.maxSpeedMultiplier : 1;
    o.dmgM = ab.damageMultiplier !== undefined ? ab.damageMultiplier : 1;
    o.lifeM = ab.lifetimeMultiplier !== undefined ? ab.lifetimeMultiplier : 1;
    o.sideSh = ab.sideShield || null;
  } else if (t === 'improbability') {
    o.effects = ab.effects || [{ kind: 'swap', weight: 1 }, { kind: 'tea', weight: 1 }];
  }
  return o;
}

function shotSplashPad(ab) {
  if (!ab || ab.type !== 'projectile') return 0;
  let pad = 0;
  if (ab.burst && ab.burstRel) pad = Math.max(pad, 42);
  if (ab.explode) pad = Math.max(pad, (ab.explode.radius || 50) * 0.58);
  if (ab.flak) pad = Math.max(pad, (ab.flak.radius || 50) * 0.52);
  return pad;
}

function start(match) {
  try {
    cfg = match;
    W = (match.arena && match.arena.width) || 4800;
    H = (match.arena && match.arena.height) || 2700;
    invW = 1 / W; invH = 1 / H;
    dtSub = match.step || 0.00833333;
    dtDec = dtSub * (match.stepsPerDecision || 12);
    const gs = match.gravitySoftening !== undefined ? match.gravitySoftening : 20;
    soft2 = gs * gs;
    absMax = match.absoluteMaxSpeed || 900;

    const sl = match.slingshot || {};
    slingR = sl.radiusMultiplier || 4.6;
    slingThrust = sl.thrustMultiplier || 6;
    slingSpd = sl.maxSpeedMultiplier || 6;
    slingFall = sl.fallMultiplier || 2;

    myShip = match.ship || {};
    enShip = match.enemyShip || myShip;
    myPri = parseAb(myShip.primary, 'primary');
    mySec = parseAb(myShip.secondary, 'secondary');
    enPri = parseAb(enShip.primary, 'primary');
    enSec = parseAb(enShip.secondary, 'secondary');

    enCanCloak = enPri.type === 'cloak' || enSec.type === 'cloak';
    enHasSubvert = (enPri.type === 'area' && enPri.subvert) || (enSec.type === 'area' && enSec.subvert);
    enSplashPad = Math.max(shotSplashPad(enPri), shotSplashPad(enSec));

    hHead = 0; hCount = 0;
    prevPri = false; prevSec = false;
    burstIdPri = -1; burstIdSec = -1;
    myShotIds = [];
    muzIdxPri = 0; muzIdxSec = 0;
    chanOnPri = true; chanOnSec = true;
    lastSweepEnd = -1;
    salvoStartPri = -10; salvoEndPri = -10;
    salvoStartSec = -10; salvoEndSec = -10;
    lastTransT = -10; lastManT = -10; lastTelT = -10;
    preTelSafe = false; lastHitMeT = -10;

    lastEn = null; prevEnVx = 0; prevEnVy = 0; prevEnT = -1;
    estEnAx = 0; estEnAy = 0;
    strafeDir = 1; nextFlipT = 2.0;
    prevCrew = -1; prevEnergy = -1;
    errLogged = false;
  } catch (e) {
    if (!errLogged) { errLogged = true; log('START_ERR ' + String(e)); }
  }
}

const gOut = { ax: 0, ay: 0 };
function gravAt(x, y, vx, vy, isShip, noBodyG, body, wells) {
  let ax = 0, ay = 0;
  if (body && body.gm > 0 && !noBodyG) {
    const dx = wx(body.x - x), dy = wy(body.y - y);
    const d2 = dx * dx + dy * dy;
    const den = d2 + soft2;
    let f = body.gm / (den * Math.sqrt(den));
    if (isShip) {
      const rs = body.r * slingR;
      if (d2 < rs * rs) {
        const d = Math.sqrt(d2);
        if (vx * dx + vy * dy > 0 && d > body.r) {
          f *= 1 + ((rs - d) / (rs - body.r)) * (slingFall - 1);
        }
      }
    }
    ax += dx * f; ay += dy * f;
  }
  if (wells && wells.length > 0) {
    for (let i = 0; i < wells.length; i++) {
      const w = wells[i];
      if (!w.gm) continue;
      const dx = wx(w.x - x), dy = wy(w.y - y);
      const d2 = dx * dx + dy * dy;
      const rch = w.reach || 400;
      if (d2 < rch * rch) {
        const den = d2 + soft2;
        const f = w.gm / (den * Math.sqrt(den));
        ax += dx * f; ay += dy * f;
      }
    }
  }
  gOut.ax = ax; gOut.ay = ay;
}

function addObs(k, x0, y0, x1, y1, r, soft, pen) {
  const c = obsCnt[k];
  if (c >= MAX_OBS) return;
  const idx = k * MAX_OBS + c;
  obsX0[idx] = x0; obsY0[idx] = y0;
  obsX1[idx] = x1; obsY1[idx] = y1;
  obsR[idx] = r; obsSoft[idx] = soft; obsPen[idx] = pen;
  obsCnt[k] = c + 1;
}

function ptSegD2(px, py, ax, ay, bx, by) {
  const abx = wx(bx - ax), aby = wy(by - ay);
  const apx = wx(px - ax), apy = wy(py - ay);
  const ab2 = abx * abx + aby * aby;
  if (ab2 < 1e-6) return apx * apx + apy * apy;
  let t = (apx * abx + apy * aby) / ab2;
  if (t < 0) t = 0; else if (t > 1) t = 1;
  const ex = apx - abx * t, ey = apy - aby * t;
  return ex * ex + ey * ey;
}

function sweptD2(mx0, my0, mx1, my1, ox0, oy0, ox1, oy1) {
  const rx0 = wx(mx0 - ox0), ry0 = wy(my0 - oy0);
  const rx1 = wx(mx1 - ox1), ry1 = wy(my1 - oy1);
  const drx = wx(rx1 - rx0), dry = wy(ry1 - ry0);
  const d2 = drx * drx + dry * dry;
  if (d2 < 1e-6) return rx0 * rx0 + ry0 * ry0;
  let t = -(rx0 * drx + ry0 * dry) / d2;
  if (t < 0) t = 0; else if (t > 1) t = 1;
  const cx = rx0 + drx * t, cy = ry0 + dry * t;
  return cx * cx + cy * cy;
}

function rayHitCircle(ox, oy, ux, uy, L, cx, cy, cr) {
  const dx = wx(cx - ox), dy = wy(cy - oy);
  const proj = dx * ux + dy * uy;
  if (proj < -cr || proj > L + cr) return -1;
  const perp = dx * uy - dy * ux;
  const cr2 = cr * cr, p2 = perp * perp;
  if (p2 > cr2) return -1;
  const hc = Math.sqrt(cr2 - p2);
  const t0 = proj - hc, t1 = proj + hc;
  if (t1 < 0 || t0 > L) return -1;
  return t0 > 0 ? t0 : 0;
}

function spotSafe(px, py, pvx, pvy, me, view) {
  const body = view.body;
  if (body) {
    const dx = wx(px - body.x), dy = wy(py - body.y);
    const d = Math.hypot(dx, dy);
    const vIn = d > 1 ? -(pvx * dx + pvy * dy) / d : 0;
    if (d < body.r + me.r + 60 + Math.max(0, vIn * 0.55)) return false;
  }
  if (view.enemy) {
    const en = view.enemy;
    const edx = wx(en.x - px), edy = wy(en.y - py), ed = Math.hypot(edx, edy);
    const vToEn = ed > 1 ? ((pvx - en.vx) * edx + (pvy - en.vy) * edy) / ed : 0;
    if (ed < me.r + en.r + 22 + Math.max(0, vToEn * 0.16)) return false;
  }
  for (let i = 0; i < view.drones.length; i++) {
    const dr = view.drones[i];
    if (!dr.mine && Math.hypot(wx(px - dr.x), wy(py - dr.y)) < me.r + dr.r + 22) return false;
  }
  for (let i = 0; i < view.wells.length; i++) {
    const w = view.wells[i];
    const dr = w.r > 0 ? w.r + me.r + 35 : (w.mine ? 0 : (w.reach || 220) * 0.45);
    if (dr > 0 && Math.hypot(wx(px - w.x), wy(py - w.y)) < dr) return false;
  }
  for (let i = 0; i < view.zones.length; i++) {
    const z = view.zones[i];
    if (!z.mine && Math.hypot(wx(px - z.x), wy(py - z.y)) < z.r + me.r + 16) return false;
  }
  for (let i = 0; i < view.rocks.length; i++) {
    const rk = view.rocks[i];
    const rr = rk.r + me.r + 22;
    if (Math.hypot(wx(px - rk.x), wy(py - rk.y)) < rr) return false;
    if (Math.hypot(wx((px + pvx * 0.25) - (rk.x + rk.vx * 0.25)), wy((py + pvy * 0.25) - (rk.y + rk.vy * 0.25))) < rr) return false;
  }
  for (let i = 0; i < view.shots.length; i++) {
    const s = view.shots[i];
    if (!s.mine && Math.hypot(wx(px - s.x), wy(py - s.y)) < s.r + me.r + 28) return false;
  }
  if (body && view.hazards && view.hazards.length > 0) {
    const bx = wx(px - body.x), by = wy(py - body.y);
    const bd = Math.hypot(bx, by), ba = Math.atan2(by, bx);
    for (let i = 0; i < view.hazards.length; i++) {
      const hz = view.hazards[i];
      if (hz.type === 'flare' && cfg.flares && bd < cfg.flares.reach + me.r + 30) {
        if (Math.abs(normA(ba - hz.angle)) < (cfg.flares.spreadDegrees || 40) * 0.5 * DEG2RAD + 0.14) return false;
      } else if (hz.type === 'jets' && cfg.jets && bd < cfg.jets.reach + me.r + 20) {
        if (Math.abs(bx * Math.sin(hz.angle) - by * Math.cos(hz.angle)) < (cfg.jets.width || 140) * 0.5 + me.r + 20) return false;
      }
    }
  }
  return true;
}

const rayRes = { minD: 1e9, tHit: 0, err: 0, blocked: false };
function simProjRay(ab, dir, me, view, pathX, pathY, tgtR, lifeM, muzX, muzY) {
  const maxLife = (ab.life > 0 ? ab.life : 2.5) * lifeM;
  const nSteps = Math.min(EN_STEPS, Math.max(1, Math.ceil(maxLife / dtDec)));

  const cd = Math.cos(dir), sd = Math.sin(dir);
  let sx = me.x + cd * muzX - sd * muzY;
  let sy = me.y + sd * muzX + cd * muzY;

  let svx = (ab.inh ? me.vx * ab.inhF : 0) + ab.speed * cd;
  let svy = (ab.inh ? me.vy * ab.inhF : 0) + ab.speed * sd;
  const sMag = Math.hypot(svx, svy);
  if (sMag > absMax) { svx = (svx / sMag) * absMax; svy = (svy / sMag) * absMax; }

  let bestD = 1e9, bestT = 0, bestErr = 0, blocked = false;
  const hitR = tgtR + ab.r;
  const body = view.body, rocks = view.rocks;
  let ptx = pathX[0], pty = pathY[0];
  const ox = sx, oy = sy;

  for (let k = 1; k <= nSteps; k++) {
    const sdt = Math.min(dtDec, maxLife - (k - 1) * dtDec);
    if (sdt <= 0.001) break;
    if (ab.grav) {
      gravAt(sx, sy, svx, svy, false, false, body, view.wells);
      svx += gOut.ax * sdt; svy += gOut.ay * sdt;
    }
    const tx = pathX[k], ty = pathY[k];

    if (ab.homing) {
      const wantA = Math.atan2(wy(ty - sy), wx(tx - sx));
      const curA = Math.atan2(svy, svx);
      const mt = (ab.homing.turnRate || 90) * DEG2RAD * sdt;
      const na = curA + clamp(normA(wantA - curA), -mt, mt);
      const ns = Math.min(ab.homing.maxSpeed || absMax, Math.hypot(svx, svy) + (ab.homing.acceleration || 0) * sdt);
      svx = Math.cos(na) * ns; svy = Math.sin(na) * ns;
    } else if (ab.drift) {
      const dx = wx(tx - sx), dy = wy(ty - sy), td = Math.hypot(dx, dy) || 1;
      const push = (ab.drift.acceleration || 150) * sdt;
      svx += (dx / td) * push; svy += (dy / td) * push;
      const dm = ab.drift.maxSpeed || absMax, sp = Math.hypot(svx, svy);
      if (sp > dm && sp > sMag) { svx = (svx / sp) * dm; svy = (svy / sp) * dm; }
    }
    const sp = Math.hypot(svx, svy);
    if (sp > absMax) { svx = (svx / sp) * absMax; svy = (svy / sp) * absMax; }

    const nsx = sx + svx * sdt, nsy = sy + svy * sdt;
    if (!ab.pierces && body && ptSegD2(body.x, body.y, sx, sy, nsx, nsy) <= (body.r + ab.r) * (body.r + ab.r)) {
      blocked = true; break;
    }
    if (!ab.piercesRocks && k <= 9 && rocks.length > 0) {
      let hr = false;
      const tMid = (k - 0.5) * dtDec;
      for (let r = 0; r < rocks.length; r++) {
        const rk = rocks[r];
        const dx = wx(nsx - (rk.x + rk.vx * tMid)), dy = wy(nsy - (rk.y + rk.vy * tMid));
        const rr = rk.r + ab.r;
        if (dx * dx + dy * dy < rr * rr) { hr = true; break; }
      }
      if (hr) { blocked = true; break; }
    }

    const d = Math.sqrt(sweptD2(sx, sy, nsx, nsy, ptx, pty, tx, ty));
    if (d < bestD) {
      bestD = d; bestT = (k - 0.5) * dtDec;
      bestErr = normA(Math.atan2(wy(ty - oy), wx(tx - ox)) - Math.atan2(wy(nsy - oy), wx(nsx - ox)));
    }
    if (d <= hitR * 0.80) break;
    sx = nsx; sy = nsy; ptx = tx; pty = ty;
  }
  rayRes.minD = bestD; rayRes.tHit = bestT; rayRes.err = bestErr; rayRes.blocked = blocked;
}

function solveAim(ab, me, view, pathX, pathY, tgtVx, tgtVy, tgtR, lifeM, muzIdx) {
  if (!ab) return null;
  const dx = wx(pathX[0] - me.x), dy = wy(pathY[0] - me.y);
  const dist = Math.hypot(dx, dy);
  const dirAng = Math.atan2(dy, dx);

  if (ab.type === 'projectile' && (ab.spawnAt === 'enemy' || ab.aims || ab.orbit || ab.isMine)) {
    if (ab.spawnAt === 'enemy') return dist <= ab.range ? { hit: true, ang: me.angle, tol: Math.PI, tHit: 0.04 } : null;
    if (ab.orbit) return { hit: true, ang: me.angle, tol: Math.PI, tHit: 0.2 };
    if (ab.isMine) return dist <= ab.effR ? { hit: true, ang: me.angle, tol: Math.PI, tHit: 0.5 } : null;
    return dist <= ab.effR * lifeM ? { hit: true, ang: me.angle, tol: Math.PI, tHit: dist / Math.max(200, ab.speed) } : null;
  }

  if (ab.type === 'beam' || ab.type === 'channel') {
    if (ab.type === 'channel' && ab.dps <= 0) {
      if (ab.trail) return { hit: dist < 420, ang: me.angle, tol: Math.PI, tHit: 0 };
      if ((ab.pull > 0 || ab.drag > 0) && dist - tgtR <= ab.range - 5) return { hit: true, ang: dirAng, tol: 0.35, tHit: 0 };
      return null;
    }
    if (dist - tgtR > ab.range - 2) {
      return dist - tgtR <= ab.range + 130 ? { hit: false, align: true, ang: dirAng, tol: 0.15, tHit: 0 } : null;
    }
    if (ab.auto) return { hit: true, ang: dirAng, tol: Math.PI, tHit: 0 };

    const ux = Math.cos(dirAng), uy = Math.sin(dirAng);
    const tTgt = Math.max(0, dist - tgtR);
    let blk = false;
    if (!ab.pierces) {
      if (view.body && rayHitCircle(me.x, me.y, ux, uy, tTgt, view.body.x, view.body.y, view.body.r) >= 0) blk = true;
      if (!blk) {
        for (let i = 0; i < view.rocks.length; i++) {
          const rk = view.rocks[i];
          const tr = rayHitCircle(me.x, me.y, ux, uy, tTgt, rk.x, rk.y, rk.r);
          if (tr >= 0 && tr < tTgt) {
            if (ab.chain && ab.chain.jumps >= 1 && Math.hypot(wx(pathX[0] - rk.x), wy(pathY[0] - rk.y)) - rk.r - tgtR <= (ab.chain.range || 150)) continue;
            blk = true; break;
          }
        }
      }
    }
    const hullA = Math.atan2(Math.max(4, tgtR * 0.82), Math.max(20, dist));
    let tol = hullA;
    if (ab.type === 'beam' && ab.sweep > 0) tol = Math.max(tol, ab.sweep * 0.38);
    else if (ab.type === 'channel' && ab.track > 0) tol = Math.max(tol, ab.track * 0.49 + hullA * 0.7);
    return { hit: !blk, align: !blk, ang: dirAng, tol, tHit: 0.02 };
  }

  if (ab.type === 'projectile') {
    const maxR = ab.effR * lifeM * 1.18 + tgtR;
    if (dist > maxR) return null;

    let muzX = 0, muzY = 0;
    if (ab.muzzles && ab.muzzles.length > 0) {
      if (ab.muzzles.length === 1) {
        muzX = ab.muzzles[0].x || 0; muzY = ab.muzzles[0].y || 0;
      } else if (ab.altMuz) {
        const m = ab.muzzles[muzIdx % ab.muzzles.length];
        muzX = m.x || 0;
        if (Math.abs(m.y || 0) > (tgtR + ab.r) * 0.65) muzY = m.y || 0;
      }
    }

    const rvx = tgtVx - (ab.inh ? me.vx * ab.inhF : 0);
    const rvy = tgtVy - (ab.inh ? me.vy * ab.inhF : 0);
    const spd = Math.min(absMax, ab.speed);
    const aQ = rvx * rvx + rvy * rvy - spd * spd;
    const bQ = 2 * (dx * rvx + dy * rvy);
    const cQ = dx * dx + dy * dy;
    let tEst = dist / Math.max(150, spd);
    if (Math.abs(aQ) > 1e-4) {
      const disc = bQ * bQ - 4 * aQ * cQ;
      if (disc >= 0) {
        const sq = Math.sqrt(disc);
        const t1 = (-bQ - sq) / (2 * aQ), t2 = (-bQ + sq) / (2 * aQ);
        if (t1 > 0.02 && (t2 <= 0.02 || t1 < t2)) tEst = t1;
        else if (t2 > 0.02) tEst = t2;
      }
    }
    tEst = clamp(tEst, 0.04, (ab.life > 0 ? ab.life : 2.5) * lifeM);

    const ki = clamp(Math.round(tEst / dtDec), 1, EN_STEPS);
    const px = wx(pathX[ki] - me.x) - (ab.inh ? me.vx * ab.inhF * (ki * dtDec) : 0);
    const py = wy(pathY[ki] - me.y) - (ab.inh ? me.vy * ab.inhF * (ki * dtDec) : 0);
    const pDist = Math.hypot(px, py) || 1;
    const latCorr = Math.abs(muzY) > 0.1 && pDist > Math.abs(muzY) * 1.3 ? Math.asin(clamp(muzY / pDist, -0.7, 0.7)) : 0;
    let dir0 = normA(Math.atan2(py, px) - latCorr);

    simProjRay(ab, dir0, me, view, pathX, pathY, tgtR, lifeM, muzX, muzY);
    let bDir = dir0, bDist = rayRes.minD, bT = rayRes.tHit, bBlk = rayRes.blocked;
    const e0 = rayRes.err;

    if (bDist > (tgtR + ab.r) * 0.45 && Math.abs(e0) > 0.004 && Math.abs(e0) < 1.1) {
      const dir1 = normA(dir0 + e0 * 0.95);
      simProjRay(ab, dir1, me, view, pathX, pathY, tgtR, lifeM, muzX, muzY);
      if (!rayRes.blocked && (rayRes.minD < bDist || bBlk)) {
        bDist = rayRes.minD; bDir = dir1; bT = rayRes.tHit; bBlk = false;
      }
      const e1 = rayRes.err;
      if (bDist > (tgtR + ab.r) * 0.4 && Math.abs(e1 - e0) > 1e-4 && Math.abs(e1) < 0.9) {
        const dir2 = normA(dir1 + clamp(-e1 * normA(dir1 - dir0) / (e1 - e0), -0.45, 0.45));
        simProjRay(ab, dir2, me, view, pathX, pathY, tgtR, lifeM, muzX, muzY);
        if (!rayRes.blocked && rayRes.minD < bDist) {
          bDist = rayRes.minD; bDir = dir2; bT = rayRes.tHit; bBlk = false;
        }
      }
    }

    let nose = bDir;
    if (ab.sides && ab.sides.length > 0) {
      let bd = 1e9;
      for (let i = 0; i < ab.sides.length; i++) {
        const cn = normA(bDir - ab.sides[i] * DEG2RAD);
        const da = Math.abs(normA(cn - me.angle));
        if (da < bd) { bd = da; nose = cn; }
      }
    }

    const hitR = (tgtR + ab.r) * 0.95 + (ab.burstRel && ab.burst ? 110 : 0) +
                 (ab.homing ? 90 : 0) + (ab.explode && ab.explode.proximity ? ab.explode.proximity * 0.75 : 0);
    const tol = clamp(Math.atan2(Math.max(4.8, tgtR * 0.84 + ab.r), Math.max(35, dist)) +
      (ab.spread > 0 ? ab.spread * 0.25 : 0) + (ab.homing ? 0.35 : 0) + (ab.burstRel ? 0.13 : 0), 0.04, 0.65);

    return { hit: !bBlk && bDist <= hitR, align: !bBlk && bDist <= hitR + 90, ang: nose, tol, tHit: bT };
  }
  return null;
}

function updateBurstRel(ab, slot, me, enemy, view) {
  const prev = slot === 'primary' ? prevPri : prevSec;
  let id = slot === 'primary' ? burstIdPri : burstIdSec;
  let shot = null;
  for (let i = 0; i < view.shots.length; i++) {
    const s = view.shots[i];
    if (s.mine && s.id === id) { shot = s; break; }
  }
  if (!shot && prev) {
    for (let i = 0; i < view.shots.length; i++) {
      const s = view.shots[i];
      if (s.mine && Math.abs(s.r - ab.r) < 0.8 && myShotIds.indexOf(s.id) < 0) {
        shot = s; id = s.id;
        if (slot === 'primary') burstIdPri = id; else burstIdSec = id;
        break;
      }
    }
  }
  if (!shot) {
    if (slot === 'primary') burstIdPri = -1; else burstIdSec = -1;
    return prev ? { active: false, handled: true, hold: false, tClose: 99 } : { active: false, handled: false, hold: false, tClose: 99 };
  }

  const dMe = Math.hypot(wx(shot.x - me.x), wy(shot.y - me.y));
  const selfSafe = me.r + (ab.well && ab.well.coreRadius ? ab.well.coreRadius + 55 : 70);
  let tClose = 1.0;

  // Detonate on high-threat parasitic enemy drones (leech / boarder / limpet) right next to our crystal!
  if (dMe > selfSafe) {
    for (let i = 0; i < view.drones.length; i++) {
      const d = view.drones[i];
      if (!d.mine && !d.on && (d.type === 'leech' || d.type === 'boarder' || d.type === 'limpet' || !enemy) &&
          Math.hypot(wx(d.x - shot.x), wy(d.y - shot.y)) < 58) {
        return { active: true, handled: true, hold: false, tClose: 0 };
      }
    }
  }

  if (enemy) {
    const rx = wx(enemy.x - shot.x), ry = wy(enemy.y - shot.y);
    const dNow = Math.hypot(rx, ry);
    const rvx = shot.vx - enemy.vx, rvy = shot.vy - enemy.vy;
    const rv2 = rvx * rvx + rvy * rvy;
    tClose = rv2 > 1 ? (rx * rvx + ry * rvy) / rv2 : -1;

    let reach = 140;
    if (ab.burst) reach = (ab.burst.speed || 300) * (ab.burst.lifetime || 0.5) * 0.90 + enemy.r;
    else if (ab.zone) reach = (ab.zone.radius || 100) * 0.85 + enemy.r;
    else if (ab.well) reach = (ab.well.radius || 180) * 0.65 + enemy.r;

    if (ab.damage <= 1 && (ab.zone || ab.well) && dMe > selfSafe && dNow <= enemy.r + 30) {
      return { active: true, handled: true, hold: false, tClose: 0 };
    }
    if (dMe > selfSafe && dNow <= reach && tClose <= 0.015 && enemy.shield <= 0.15) {
      return { active: true, handled: true, hold: false, tClose: 0 };
    }
    if (tClose < -0.05 && dNow > reach + 40) {
      return { active: true, handled: true, hold: false, tClose: 0 };
    }
  }
  return { active: true, handled: true, hold: true, tClose };
}

function fallback(view) {
  const me = view.me, b = view.body;
  let ang = me.angle, thr = false;
  if (b && Math.hypot(wx(me.x - b.x), wy(me.y - b.y)) < b.r * 3.2) {
    ang = Math.atan2(wy(me.y - b.y), wx(me.x - b.x)); thr = true;
  } else if (view.enemy) {
    ang = Math.atan2(wy(view.enemy.y - me.y), wx(view.enemy.x - me.x));
  }
  let turn = normA(ang - me.angle);
  if (me.inverted > dtDec * 0.5) turn = -turn;
  return { turn, thrust: thr, primary: false, secondary: false };
}

function think(view) {
  try {
    const me = view.me, enemy = view.enemy, body = view.body, time = view.time;

    hT[hHead] = time; hX[hHead] = me.x; hY[hHead] = me.y; hVx[hHead] = me.vx; hVy[hHead] = me.vy;
    hHead = (hHead + 1) % HIST_N;
    if (hCount < HIST_N) hCount++;

    if (prevCrew > 0 && me.crew < prevCrew && me.shield <= 0.01 && me.invulnerable <= 0.01) {
      lastHitMeT = time;
    } else if (prevEnergy > 0 && me.energy < prevEnergy - 1.5 && !prevPri && !prevSec && me.shield <= 0.01) {
      lastHitMeT = time;
    }
    prevCrew = me.crew;
    prevEnergy = me.energy;

    if (time >= nextFlipT) {
      strafeDir = -strafeDir;
      nextFlipT = time + 1.6 + Math.random() * 1.4;
    }

    let enDead = false;
    if (enemy) {
      if (prevEnT >= 0 && time - prevEnT > 0.02 && time - prevEnT < 0.35) {
        const edt = time - prevEnT;
        gravAt(enemy.x, enemy.y, enemy.vx, enemy.vy, true, false, body, view.wells);
        estEnAx = estEnAx * 0.45 + clamp((enemy.vx - prevEnVx) / edt - gOut.ax, -600, 600) * 0.55;
        estEnAy = estEnAy * 0.45 + clamp((enemy.vy - prevEnVy) / edt - gOut.ay, -600, 600) * 0.55;
      } else { estEnAx = 0; estEnAy = 0; }
      prevEnVx = enemy.vx; prevEnVy = enemy.vy; prevEnT = time;
      lastEn = { x: enemy.x, y: enemy.y, vx: enemy.vx, vy: enemy.vy, r: enemy.r, angle: enemy.angle, crew: enemy.crew, time };

      enX[0] = enemy.x; enY[0] = enemy.y; enVx[0] = enemy.vx; enVy[0] = enemy.vy;
      let ex = enemy.x, ey = enemy.y, evx = enemy.vx, evy = enemy.vy, eax = estEnAx, eay = estEnAy;
      for (let k = 1; k <= EN_STEPS; k++) {
        gravAt(ex, ey, evx, evy, true, false, body, view.wells);
        eax *= 0.78; eay *= 0.78;
        evx += (gOut.ax + eax) * dtDec; evy += (gOut.ay + eay) * dtDec;
        const sp = Math.hypot(evx, evy);
        if (sp > absMax) { evx = (evx / sp) * absMax; evy = (evy / sp) * absMax; }
        ex += evx * dtDec; ey += evy * dtDec;
        enX[k] = ex; enY[k] = ey; enVx[k] = evx; enVy[k] = evy;
      }
    } else {
      const gone = lastEn ? time - lastEn.time : 99;
      if (!enCanCloak && gone < (cfg.endDelay || 2.5) + 0.3) enDead = true;
    }

    // 1. Coast path & obstacle sweep setup
    const noMyG = me.buff > 0 && ((myPri.type === 'buff' && myPri.noGrav) || (mySec.type === 'buff' && mySec.noGrav));
    coastX[0] = me.x; coastY[0] = me.y; reachR[0] = 30;
    let cx = me.x, cy = me.y, cvx = me.vx, cvy = me.vy;
    for (let k = 1; k <= STEPS; k++) {
      gravAt(cx, cy, cvx, cvy, true, noMyG, body, view.wells);
      cvx += gOut.ax * dtDec; cvy += gOut.ay * dtDec;
      cx += cvx * dtDec; cy += cvy * dtDec;
      coastX[k] = cx; coastY[k] = cy;
      const tk = k * dtDec;
      reachR[k] = Math.min(absMax * tk, me.thrust * 1.2 * tk * tk + 90);
      obsCnt[k] = 0;
    }

    const shots = view.shots, rocks = view.rocks, drones = view.drones;
    const myArea = myPri.type === 'area' ? myPri : (mySec.type === 'area' ? mySec : null);
    const areaR = myArea ? myArea.r : 0;
    let inAreaShotDmg = 0, subvertVal = 0, simSCnt = 0;
    let closeHomingShot = null, catchBoomerang = null;

    for (let i = 0; i < shots.length; i++) {
      const s = shots[i];
      const dx0 = wx(s.x - me.x), dy0 = wy(s.y - me.y), d0 = Math.hypot(dx0, dy0);
      if (!s.mine && myArea && d0 <= areaR - 6) {
        if (myArea.subvert) subvertVal += Math.max(1, s.damage || 1);
        if (myArea.killProj && (-(dx0 * (s.vx - me.vx) + dy0 * (s.vy - me.vy)) > 0 || d0 < me.r + s.r + 45)) {
          inAreaShotDmg += Math.max(1, s.damage || 1);
        }
      }
      if (!s.mine && s.homing && d0 < 300 && (!closeHomingShot || d0 < closeHomingShot.d)) {
        closeHomingShot = { vx: s.vx, vy: s.vy, d: d0 };
      }
      if (d0 > 1350) continue;
      let threat = !s.mine;
      if (s.mine) {
        const closing = -(dx0 * (s.vx - me.vx) + dy0 * (s.vy - me.vy));
        const isRet = (myPri.returns && Math.abs(s.r - myPri.r) < 0.8) || (mySec.returns && Math.abs(s.r - mySec.r) < 0.8);
        const isOrb = (myPri.orbit && d0 < (myPri.orbit.radius || 50) + 25) || (mySec.orbit && d0 < (mySec.orbit.radius || 50) + 25);
        if (isRet && closing > 20 && d0 < 260 && !myPri.hurtsSelf && !mySec.hurtsSelf) {
          catchBoomerang = s;
        } else if (!isRet && !isOrb && (closing > 30 || myPri.hurtsSelf || mySec.hurtsSelf) && d0 > me.r + s.r + 4) {
          threat = true;
        }
      }
      if (!threat || simSCnt >= MAX_SHOTS) continue;
      simSCnt++;

      let sx = s.x, sy = s.y, svx = s.vx, svy = s.vy;
      const dmg = Math.max(1.5, s.damage || 2);
      const pen = 205 * dmg;
      const splash = (!s.mine && enSplashPad > 0 && dmg >= 2) ? enSplashPad : 0;
      const hr = me.r + s.r + 7;
      const sr = hr + 35 + splash;

      for (let k = 1; k <= STEPS; k++) {
        const te = (k - 1) * dtDec;
        if (s.left !== null && te >= s.left) break;
        const sdt = s.left !== null ? Math.min(dtDec, s.left - te) : dtDec;
        if (s.gravity) {
          gravAt(sx, sy, svx, svy, false, false, body, view.wells);
          svx += gOut.ax * sdt; svy += gOut.ay * sdt;
        }
        if (s.homing && !s.mine) {
          const wa = Math.atan2(wy(coastY[k] - sy), wx(coastX[k] - sx));
          const ca = Math.atan2(svy, svx);
          const na = ca + clamp(normA(wa - ca), -1.65 * sdt, 1.65 * sdt);
          const ns = Math.min(520, Math.hypot(svx, svy) + 150 * sdt);
          svx = Math.cos(na) * ns; svy = Math.sin(na) * ns;
        }
        const nsx = sx + svx * sdt, nsy = sy + svy * sdt;
        if (body && ptSegD2(body.x, body.y, sx, sy, nsx, nsy) < body.r * body.r) break;
        if (Math.hypot(wx(nsx - coastX[k]), wy(nsy - coastY[k])) <= reachR[k] + sr + Math.hypot(svx, svy) * sdt) {
          addObs(k, sx, sy, nsx, nsy, hr, sr, pen * (1.35 - 0.06 * k));
        }
        sx = nsx; sy = nsy;
      }
    }

    let simRCnt = 0;
    for (let i = 0; i < rocks.length; i++) {
      const rk = rocks[i];
      if (Math.hypot(wx(rk.x - me.x), wy(rk.y - me.y)) > 860 || simRCnt >= MAX_ROCKS) continue;
      simRCnt++;
      let rx = rk.x, ry = rk.y, rvx = rk.vx, rvy = rk.vy;
      const hr = me.r + rk.r + 9, sr = hr + 32;
      for (let k = 1; k <= STEPS; k++) {
        gravAt(rx, ry, rvx, rvy, false, false, body, view.wells);
        rvx += gOut.ax * dtDec; rvy += gOut.ay * dtDec;
        const nrx = rx + rvx * dtDec, nry = ry + rvy * dtDec;
        if (Math.hypot(wx(nrx - coastX[k]), wy(nry - coastY[k])) <= reachR[k] + sr + 40) {
          addObs(k, rx, ry, nrx, nry, hr, sr, 540 * (1.35 - 0.055 * k));
        }
        rx = nrx; ry = nry;
      }
    }

    let myDrPri = 0, myDrSec = 0, myRetFighters = 0, enDrActive = false, simDCnt = 0;
    for (let i = 0; i < drones.length; i++) {
      const d = drones[i];
      if (d.mine) {
        if (myPri.type === 'summon') myDrPri++;
        if (mySec.type === 'summon') myDrSec++;
        if (d.returning && d.type === 'fighter') myRetFighters++;
        continue;
      }
      enDrActive = true;
      const d0 = Math.hypot(wx(d.x - me.x), wy(d.y - me.y));
      if (myArea && myArea.subvert && d0 <= areaR - 6 && !d.on) subvertVal += 3;
      if (d.on === 'me' || d0 > 820 || simDCnt >= MAX_DRONES) continue;
      simDCnt++;
      let dxp = d.x, dyp = d.y, dvx = d.vx, dvy = d.vy;
      const dSpd = Math.max(195, Math.hypot(dvx, dvy));
      const hr = me.r + d.r + 12, sr = hr + 42;
      const pen = (d.type === 'leech' || d.type === 'boarder' || d.type === 'limpet' || d.type === 'swarmer') ? 400 : 185;
      for (let k = 1; k <= STEPS; k++) {
        const tx = wx(coastX[k] - dxp), ty = wy(coastY[k] - dyp), td = Math.hypot(tx, ty) || 1;
        dvx = dvx * 0.65 + (tx / td) * dSpd * 0.35;
        dvy = dvy * 0.65 + (ty / td) * dSpd * 0.35;
        const ndx = dxp + dvx * dtDec, ndy = dyp + dvy * dtDec;
        if (Math.hypot(wx(ndx - coastX[k]), wy(ndy - coastY[k])) <= reachR[k] + sr + 35) {
          addObs(k, dxp, dyp, ndx, ndy, hr, sr, pen * (1.3 - 0.05 * k));
        }
        dxp = ndx; dyp = ndy;
      }
    }

    let coastHitSoon = 0, bodyCrashSoon = false;
    for (let k = 1; k <= 3; k++) {
      const x0 = coastX[k - 1], y0 = coastY[k - 1], x1 = coastX[k], y1 = coastY[k];
      if (body && Math.hypot(wx(x1 - body.x), wy(y1 - body.y)) < body.r + me.r + 22) bodyCrashSoon = true;
      const c = obsCnt[k], base = k * MAX_OBS;
      for (let j = 0; j < c; j++) {
        const idx = base + j;
        if (sweptD2(x0, y0, x1, y1, obsX0[idx], obsY0[idx], obsX1[idx], obsY1[idx]) <= obsR[idx] * obsR[idx]) {
          coastHitSoon += obsPen[idx] / 205;
        }
      }
    }

    let inHeavyBeamThreat = false, inActiveNoDrainBeam = false;
    let distEn = 9999, angToEn = me.angle, angEnToMe = 0, vClosingNow = 0;
    if (enemy) {
      const edx = wx(enemy.x - me.x), edy = wy(enemy.y - me.y);
      distEn = Math.hypot(edx, edy);
      angToEn = Math.atan2(edy, edx);
      angEnToMe = Math.atan2(-edy, -edx);
      if (distEn > 1) vClosingNow = ((me.vx - enemy.vx) * edx + (me.vy - enemy.vy) * edy) / distEn;

      if (enemy.shutdown <= 0.05 && enemy.cloak <= 0.1) {
        const chkBeam = (eab, eRdy) => {
          if (!eab) return;
          if (eab.type === 'beam') {
            const chRdy = enemy.charging !== null && enemy.charging <= 0.16;
            if (!chRdy && (eab.chargeT > 0.12 || !eRdy || enemy.energy < eab.cost)) return;
            if (distEn - me.r > eab.range + 4) return;
            const hullAng = Math.atan2(me.r + 5, Math.max(30, distEn));
            if (!eab.auto && Math.abs(normA(angEnToMe - enemy.angle)) > eab.sweep * 0.5 + hullAng + 0.05) return;
            if (chRdy || eab.damage >= 3 || (enemy.boost && enemy.boost.name === 'Double damage')) inHeavyBeamThreat = true;
            else if (eab.drain === 0 && time - lastHitMeT <= 0.25 && enemy.energy >= eab.cost * 2) inActiveNoDrainBeam = true;
          } else if (eab.type === 'channel' && eab.dps > 0) {
            if (enemy.energy < 2.5 || distEn - me.r > eab.range + 4) return;
            const hullAng = Math.atan2(me.r + 5, Math.max(30, distEn));
            if (Math.abs(normA(angEnToMe - enemy.angle)) <= eab.track * 0.5 + hullAng + 0.04 && time - lastHitMeT <= 0.25) {
              inActiveNoDrainBeam = true;
            }
          } else if (eab.type === 'projectile' && eab.spawnAt === 'enemy') {
            if (eRdy && enemy.energy >= eab.cost && distEn <= eab.range + 10) inHeavyBeamThreat = true;
          }
        };
        chkBeam(enPri, enemy.ready.primary);
        chkBeam(enSec, enemy.ready.secondary);
      }
    }

    let flareSoon = false;
    if (body && view.hazards && view.hazards.length > 0 && cfg.flares) {
      const bx = wx(me.x - body.x), by = wy(me.y - body.y), bd = Math.hypot(bx, by), ba = Math.atan2(by, bx);
      for (let i = 0; i < view.hazards.length; i++) {
        const hz = view.hazards[i];
        if (hz.type === 'flare' && bd < cfg.flares.reach + me.r + 15) {
          if (Math.abs(normA(ba - hz.angle)) < (cfg.flares.spreadDegrees || 40) * 0.5 * DEG2RAD + 0.08) {
            if (hz.phase === 'warning' && hz.left <= 0.22) flareSoon = true;
            else if (hz.phase === 'firing') {
              const fn = hz.front + (cfg.flares.speed || 1500) * 0.22;
              if (bd >= hz.front - (cfg.flares.thickness || 180) && bd <= fn + me.r + 20) flareSoon = true;
            }
          }
        }
      }
    }

    const brPri = (myPri.type === 'projectile' && myPri.burstRel) ? updateBurstRel(myPri, 'primary', me, enemy, view) : null;
    const brSec = (mySec.type === 'projectile' && mySec.burstRel) ? updateBurstRel(mySec, 'secondary', me, enemy, view) : null;

    const lifeM = (me.mode === 1 && myPri.type === 'transform') ? myPri.lifeM :
                  (me.mode === 1 && mySec.type === 'transform') ? mySec.lifeM : 1;

    // Curved Point-Defense Target Selection (Missiles + High-Priority Parasitic Drones!)
    let pdTgt = null, pdScore = 0;
    const canShotPD = (myPri.pd && me.energy >= myPri.cost + 0.2) || (mySec.pd && me.energy >= mySec.cost + 0.2);
    const canDronePD = (myPri.pdDrone && me.energy >= myPri.cost + 0.2) || (mySec.pdDrone && me.energy >= mySec.cost + 0.2);
    const finishingEnemy = enemy && enemy.crew <= Math.max(3, myPri.dmg);

    if ((canShotPD || canDronePD) && !finishingEnemy) {
      const hasBeamPD = (myPri.type === 'beam' && myPri.pd) || (mySec.type === 'beam' && mySec.pd);
      if (canShotPD) {
        for (let i = 0; i < shots.length; i++) {
          const s = shots[i];
          if (s.mine || (!s.shootable && !hasBeamPD)) continue;
          if ((s.damage || 1) < 2 && !s.homing) continue;
          const dx = wx(s.x - me.x), dy = wy(s.y - me.y), d = Math.hypot(dx, dy);
          if (d > 680 || d < me.r + s.r + 4) continue;
          const cl = -(dx * (s.vx - me.vx) + dy * (s.vy - me.vy)) / d;
          if (cl < 20 && !s.homing) continue;
          const sc = (s.damage || 3) * 45 + (700 - d) * 0.26;
          if (sc > pdScore) {
            pdScore = sc;
            pdTgt = { x: s.x, y: s.y, vx: s.vx, vy: s.vy, r: s.r, grav: !!s.gravity, homing: !!s.homing, isDrone: false, shootable: !!s.shootable };
          }
        }
      }
      if (canDronePD) {
        const onlyExpensiveDronePD = !canShotPD;
        for (let i = 0; i < drones.length; i++) {
          const d = drones[i];
          if (d.mine || d.on === 'me') continue;
          const parasitic = d.type === 'leech' || d.type === 'boarder' || d.type === 'limpet';
          if (onlyExpensiveDronePD && !parasitic && (d.type !== 'swarmer' || me.crew > 6)) continue;
          const dx = wx(d.x - me.x), dy = wy(d.y - me.y), dist = Math.hypot(dx, dy);
          const maxD = onlyExpensiveDronePD ? 330 : 500;
          if (dist > maxD) continue;
          const sc = (parasitic ? 165 : 85) + (500 - dist) * 0.24;
          if (sc > pdScore) {
            pdScore = sc;
            pdTgt = { x: d.x, y: d.y, vx: d.vx, vy: d.vy, r: d.r, grav: false, homing: true, isDrone: true, shootable: true };
          }
        }
      }
    }

    if (pdTgt) {
      pdX[0] = pdTgt.x; pdY[0] = pdTgt.y;
      let px = pdTgt.x, py = pdTgt.y, pvx = pdTgt.vx, pvy = pdTgt.vy;
      for (let k = 1; k <= EN_STEPS; k++) {
        if (pdTgt.grav) {
          gravAt(px, py, pvx, pvy, false, false, body, view.wells);
          pvx += gOut.ax * dtDec; pvy += gOut.ay * dtDec;
        }
        if (pdTgt.homing) {
          const mk = Math.min(STEPS, k);
          const wa = Math.atan2(wy(coastY[mk] - py), wx(coastX[mk] - px));
          const ca = Math.atan2(pvy, pvx);
          const tr = pdTgt.isDrone ? 2.2 : 1.57;
          const na = ca + clamp(normA(wa - ca), -tr * dtDec, tr * dtDec);
          const ns = pdTgt.isDrone ? Math.hypot(pvx, pvy) : Math.min(495, Math.hypot(pvx, pvy) + 150 * dtDec);
          pvx = Math.cos(na) * ns; pvy = Math.sin(na) * ns;
        }
        px += pvx * dtDec; py += pvy * dtDec;
        pdX[k] = px; pdY[k] = py;
      }
    }

    const priAimEn = (enemy && myPri.off) ? solveAim(myPri, me, view, enX, enY, enemy.vx, enemy.vy, enemy.r, lifeM, muzIdxPri) : null;
    const secAimEn = (enemy && mySec.off) ? solveAim(mySec, me, view, enX, enY, enemy.vx, enemy.vy, enemy.r, lifeM, muzIdxSec) : null;
    const priOkPD = pdTgt && ((pdTgt.isDrone ? myPri.pdDrone : myPri.pd) && (pdTgt.shootable || myPri.type !== 'projectile'));
    const secOkPD = pdTgt && ((pdTgt.isDrone ? mySec.pdDrone : mySec.pd) && (pdTgt.shootable || mySec.type !== 'projectile'));
    const priAimPD = priOkPD ? solveAim(myPri, me, view, pdX, pdY, pdTgt.vx, pdTgt.vy, pdTgt.r, lifeM, muzIdxPri) : null;
    const secAimPD = secOkPD ? solveAim(mySec, me, view, pdX, pdY, pdTgt.vx, pdTgt.vy, pdTgt.r, lifeM, muzIdxSec) : null;

    // Strict check for firing (never waste energy into enemy shield!) vs Pre-Turn lookahead for aiming!
    const enProtNow = enemy ? Math.max(enemy.shield || 0, enemy.invulnerable || 0) : 0;
    const tToTurnOntoEn = enemy ? Math.abs(normA(angToEn - me.angle)) / Math.max(0.6, me.turnRate) : 0;
    const vulnToFire = (tH) => !!enemy && tH >= enProtNow - 0.01;
    const vulnToPreAim = (tH) => !!enemy && enProtNow <= tH + tToTurnOntoEn + 0.16;

    if (myPri.type === 'channel') {
      const stopE = Math.max(1.20, myPri.drainPs * dtDec * 1.12);
      if (me.energy <= stopE) chanOnPri = false;
      else if (me.energy >= stopE + 1.05 || (enemy && enemy.crew <= 1)) chanOnPri = true;
    }
    if (mySec.type === 'channel') {
      const stopE = Math.max(1.20, mySec.drainPs * dtDec * 1.12);
      if (me.energy <= stopE) chanOnSec = false;
      else if (me.energy >= stopE + 1.05) chanOnSec = true;
    }

    const inSalvoPri = time < salvoEndPri && myPri.salvo;
    const inSalvoSec = time < salvoEndSec && mySec.salvo;
    const inAnySalvo = inSalvoPri || inSalvoSec;

    let wantAim = null, wantTol = 0.1, aimVal = 0;
    const priBusyBurst = brPri && brPri.active && brPri.tClose > 0.24;
    const secBusyBurst = brSec && brSec.active && brSec.tClose > 0.24;

    if (inSalvoPri && priAimEn) {
      const vIdx = Math.floor((time - salvoStartPri) / Math.max(0.03, myPri.salvo.interval || 0.1));
      const swiv = vIdx * (myPri.salvo.turn || 0) * DEG2RAD;
      wantAim = normA(priAimEn.ang - swiv); wantTol = priAimEn.tol; aimVal = 175;
    } else if (inSalvoSec && secAimEn) {
      const vIdx = Math.floor((time - salvoStartSec) / Math.max(0.03, mySec.salvo.interval || 0.1));
      const swiv = vIdx * (mySec.salvo.turn || 0) * DEG2RAD;
      wantAim = normA(secAimEn.ang - swiv); wantTol = secAimEn.tol; aimVal = 175;
    } else if (!priBusyBurst && priAimPD && priAimPD.hit && pdScore >= 145) {
      wantAim = priAimPD.ang; wantTol = priAimPD.tol; aimVal = 182;
    } else if (!secBusyBurst && secAimPD && secAimPD.hit && pdScore >= 155) {
      wantAim = secAimPD.ang; wantTol = secAimPD.tol; aimVal = 178;
    } else if (time < lastSweepEnd && enemy) {
      wantAim = angToEn; wantTol = 0.22; aimVal = 160;
    } else if (me.charging !== null) {
      const ba = myPri.type === 'beam' ? priAimEn : secAimEn;
      wantAim = ba ? ba.ang : angToEn; wantTol = ba ? ba.tol : 0.09; aimVal = 200;
    } else if (me.charged !== null) {
      const ca = myPri.hold ? priAimEn : secAimEn;
      if (ca) { wantAim = ca.ang; wantTol = ca.tol; aimVal = 175; }
    } else {
      const priCanSoon = !priBusyBurst && (myPri.type === 'channel' ? chanOnPri : (me.energy >= myPri.cost - 0.35));
      const secCanSoon = !secBusyBurst && me.ready.secondary && me.energy >= mySec.cost + 0.4 && mySec.type !== 'summon';
      const isChanBurn = myPri.type === 'channel' && myPri.dps > 0;

      if (secAimEn && (secAimEn.hit || secAimEn.align) && secCanSoon && mySec.dmg >= myPri.dmg * 1.8 && vulnToPreAim(secAimEn.tHit)) {
        wantAim = secAimEn.ang; wantTol = secAimEn.tol; aimVal = secAimEn.hit ? 158 : 75;
      } else if (priAimEn && (priAimEn.hit || priAimEn.align) && priCanSoon && vulnToPreAim(priAimEn.tHit)) {
        wantAim = priAimEn.ang; wantTol = priAimEn.tol; aimVal = priAimEn.hit ? (isChanBurn ? 174 : 154) : 74;
      } else if (!priBusyBurst && priAimPD && priAimPD.hit) {
        wantAim = priAimPD.ang; wantTol = priAimPD.tol; aimVal = 128;
      }
    }

    // Tactical Desired Range (Critically-damped PD + Asymmetric Invulnerability Window Play!)
    const mainR = (myPri.off ? myPri.effR : (mySec.off ? mySec.effR : 360)) * lifeM;
    const ramOn = me.buff > 0.15 && ((myPri.type === 'buff' && myPri.ram > 0) || (mySec.type === 'buff' && mySec.ram > 0));
    const myInv = Math.max(me.shield || 0, me.invulnerable || 0);
    let rDes = clamp(mainR * 0.68, 185, 610);
    if (myPri.type === 'beam' || myPri.type === 'channel') rDes = clamp(mainR * 0.78, 215, 385);
    let kite = false;

    if (enemy) {
      const enInstR = Math.max(enPri.type === 'beam' || enPri.type === 'channel' ? enPri.range : 0,
                               enSec.type === 'beam' || enSec.type === 'channel' ? enSec.range : 0);
      const canOutrun = me.maxSpeed > (enemy.maxSpeed || 300) * 1.05 || distEn > enInstR - 20;
      const lowEDis = canOutrun && me.energy < Math.max(1.6, myPri.cost * 0.8) && enemy.energy > me.energy + 4.5;

      if (ramOn && enProtNow <= 0.1) {
        rDes = 0;
      } else if (enProtNow > 0.22 && myInv <= 0.15) {
        rDes = Math.max(enPri.effR, enSec.effR, 420) + 105; kite = true;
      } else if (myInv > 0.35 && enProtNow <= 0.1) {
        rDes = clamp(mainR * 0.56, 155, 300); kite = false;
      } else if (lowEDis || me.shutdown > 0) {
        rDes = Math.max(enPri.effR, enSec.effR, 420) + 95; kite = true;
      } else if (me.crew >= enemy.crew + 1 && enemy.crew <= 2 && mainR >= 240) {
        rDes = Math.max(rDes, Math.min(mainR * 0.82, 235)); kite = true;
      } else if (myPri.type === 'projectile' && myPri.speed >= 550) {
        kite = true;
      }
    }

    let bestPU = null, bestPUSc = 0;
    if (view.powerUps) {
      for (let i = 0; i < view.powerUps.length; i++) {
        const pu = view.powerUps[i];
        const d = Math.hypot(wx(pu.x - me.x), wy(pu.y - me.y));
        const tr = d / Math.max(180, me.maxSpeed);
        if (pu.left < tr + 0.35 || pu.arriving > tr + 1.0) continue;
        if (body && Math.hypot(wx(pu.x - body.x), wy(pu.y - body.y)) < body.r + me.r + 50) continue;
        const ed = enemy ? Math.hypot(wx(pu.x - enemy.x), wy(pu.y - enemy.y)) : 9999;
        if (ed < d * 0.72 && d > 260) continue;
        const sc = 400 / (1 + d * 0.0022);
        if (sc > bestPUSc) { bestPUSc = sc; bestPU = pu; }
      }
    }

    // Two-Stage Bellman Rollout (0..16 Evasion/Position -> 17..20 Aim-Then-Evade)
    const maxTurnDec = me.frozen > dtDec * 0.5 ? 0 : me.turnRate * dtDec;
    const baseTarget = wantAim !== null ? wantAim : (enemy ? angToEn : me.angle);
    let bestScore = -1e12, bestTurn = 0, bestThrust = false;
    let bestEvadeH = baseTarget, bestEvadeBaseScore = -1e12;

    for (let p = 0; p < 21; p++) {
      if (p >= 17 && wantAim === null) break;

      let px = me.x, py = me.y, pvx = me.vx, pvy = me.vy, pang = me.angle;
      let t1 = 0, thr1 = false, score = 0, pickedPU = false;

      let moveH = baseTarget;
      if (p < 16) {
        moveH = (p * TWO_PI) / 16 - Math.PI;
      } else if (p === 16) {
        const sp = Math.hypot(me.vx, me.vy);
        moveH = sp > 15 ? Math.atan2(-me.vy, -me.vx) : baseTarget;
      } else {
        moveH = bestEvadeH;
      }

      for (let k = 1; k <= STEPS; k++) {
        const mx0 = px, my0 = py;
        const aimSteps = (p === 17 || p === 18) ? 1 : ((p === 19 || p === 20) ? 3 : 0);
        const inAimPhase = k <= aimSteps;
        const th = inAimPhase ? wantAim : moveH;

        const da = normA(th - pang);
        const nxtAng = normA(pang + clamp(da, -maxTurnDec, maxTurnDec));
        const remDa = Math.abs(normA(th - nxtAng));

        let doThr = false;
        if (inAimPhase) {
          doThr = (p === 18 || p === 20) && remDa < 0.75;
        } else if (p === 16) {
          doThr = Math.hypot(pvx, pvy) > 25 && remDa < 0.85 && k <= 9;
        } else {
          doThr = remDa < 0.90;
        }
        if (k === 1) { t1 = da; thr1 = doThr; }

        let effThr = me.thrust, effMax = me.maxSpeed;
        if (body) {
          const bd = Math.hypot(wx(px - body.x), wy(py - body.y));
          const rs = body.r * slingR;
          if (bd < rs && bd > body.r) {
            const ts = (rs - bd) / (rs - body.r);
            effThr *= 1 + ts * (slingThrust - 1);
            effMax = Math.min(absMax, effMax * (1 + ts * (slingSpd - 1)));
          }
        }

        if (doThr) {
          const preSpd = Math.hypot(pvx, pvy);
          const cap = Math.max(preSpd, effMax);
          pvx += Math.cos(nxtAng) * effThr * dtDec;
          pvy += Math.sin(nxtAng) * effThr * dtDec;
          const postSpd = Math.hypot(pvx, pvy);
          if (postSpd > cap) { pvx = (pvx / postSpd) * cap; pvy = (pvy / postSpd) * cap; }
        }

        gravAt(px, py, pvx, pvy, true, noMyG, body, view.wells);
        pvx += gOut.ax * dtDec; pvy += gOut.ay * dtDec;
        const sp = Math.hypot(pvx, pvy);
        if (sp > absMax) { pvx = (pvx / sp) * absMax; pvy = (pvy / sp) * absMax; }
        px += pvx * dtDec; py += pvy * dtDec; pang = nxtAng;

        const protK = me.shield > k * dtDec || me.invulnerable > k * dtDec;

        if (body) {
          const bdx = wx(px - body.x), bdy = wy(py - body.y), bd = Math.hypot(bdx, bdy);
          const surf = bd - body.r - me.r;
          const vIn = bd > 1 ? -(pvx * bdx + pvy * bdy) / bd : 0;
          const stopD = vIn > 0 ? (vIn * vIn) / (2 * Math.max(80, effThr * 0.75)) : 0;
          if (surf <= 12) score -= 15000 * (1.4 - 0.06 * k);
          else if (surf < 68 + stopD) { const d = 68 + stopD - surf; score -= d * d * 0.45; }
        }

        const c = obsCnt[k], base = k * MAX_OBS;
        for (let j = 0; j < c; j++) {
          const idx = base + j, sr = obsSoft[idx];
          const d2 = sweptD2(mx0, my0, px, py, obsX0[idx], obsY0[idx], obsX1[idx], obsY1[idx]);
          if (d2 < sr * sr) {
            const hr = obsR[idx];
            if (d2 <= hr * hr) score -= protK ? obsPen[idx] * 0.08 : obsPen[idx];
            else if (!protK) { const f = (sr - Math.sqrt(d2)) / (sr - hr); score -= obsPen[idx] * 0.18 * f * f; }
          }
        }

        if (k === 1 || (k & 1) === 0) {
          for (let w = 0; w < view.wells.length; w++) {
            const wl = view.wells[w], wd = Math.hypot(wx(px - wl.x), wy(py - wl.y));
            if (wl.r > 0 && wd < wl.r + me.r + 28) score -= 9500;
            else if (!wl.mine && wd < (wl.reach || 260) * 0.65) score -= 35;
          }
          for (let z = 0; z < view.zones.length; z++) {
            const zn = view.zones[z];
            if (!zn.mine && !protK && Math.hypot(wx(px - zn.x), wy(py - zn.y)) < zn.r + me.r + 14) score -= 140;
          }
          for (let wl = 0; wl < view.walls.length; wl++) {
            const sg = view.walls[wl];
            if (!protK && ptSegD2(px, py, sg.x, sg.y, sg.x + sg.dx, sg.y + sg.dy) < (me.r + 10) * (me.r + 10)) {
              score -= sg.mine ? 45 : 240;
            }
          }
          if (body && view.hazards && view.hazards.length > 0) {
            const bx = wx(px - body.x), by = wy(py - body.y), bd = Math.hypot(bx, by), ba = Math.atan2(by, bx), tk = k * dtDec;
            for (let h = 0; h < view.hazards.length; h++) {
              const hz = view.hazards[h];
              if (hz.type === 'flare' && cfg.flares && bd < cfg.flares.reach + me.r + 25 && !protK) {
                const hs = (cfg.flares.spreadDegrees || 40) * 0.5 * DEG2RAD + 0.12;
                const ae = Math.abs(normA(ba - hz.angle));
                if (ae < hs) score -= (hz.phase === 'firing' || hz.left < tk + 0.8 ? 330 : 95) * (hs - ae + 0.2);
              } else if (hz.type === 'jets' && cfg.jets && bd < cfg.jets.reach + me.r + 20) {
                const ja = hz.angle + (cfg.jets.precessionDegreesPerSecond || 0) * DEG2RAD * tk;
                const pp = Math.abs(bx * Math.sin(ja) - by * Math.cos(ja));
                const hw = (cfg.jets.width || 140) * 0.5 + me.r + 18;
                if (pp < hw) score -= (hz.phase === 'firing' ? 140 : 45) * ((hw - pp) / hw);
              }
            }
          }
        }

        if (enemy) {
          const ed2 = sweptD2(mx0, my0, px, py, enX[k - 1], enY[k - 1], enX[k], enY[k]);
          const hardCol = me.r + enemy.r + 15;
          const softCol = hardCol + 42;
          if (ramOn && enProtNow <= 0.1) {
            const ed = Math.sqrt(ed2);
            score += (600 - Math.min(600, ed)) * 0.08 + (ed <= me.r + enemy.r + 4 ? 280 : 0);
          } else if (ed2 <= hardCol * hardCol) {
            score -= (protK ? 450 : 3800) * (1.35 - 0.05 * k);
          } else if (ed2 < softCol * softCol && !protK) {
            const f = (softCol - Math.sqrt(ed2)) / (softCol - hardCol);
            score -= 130 * f * f;
          }
        }

        if (bestPU && !pickedPU) {
          const pd2 = sweptD2(mx0, my0, px, py,
            bestPU.x + bestPU.vx * ((k - 1) * dtDec), bestPU.y + bestPU.vy * ((k - 1) * dtDec),
            bestPU.x + bestPU.vx * (k * dtDec), bestPU.y + bestPU.vy * (k * dtDec));
          const pr = me.r + bestPU.r + 4;
          if (pd2 <= pr * pr && bestPU.arriving <= k * dtDec + 0.1) {
            pickedPU = true;
            score += bestPUSc * 1.15;
          }
        }
      }

      if (closeHomingShot) {
        const hs = Math.hypot(closeHomingShot.vx, closeHomingShot.vy) || 1;
        const mSp = Math.hypot(pvx, pvy) || 1;
        const alignDot = (pvx * closeHomingShot.vx + pvy * closeHomingShot.vy) / (hs * mSp);
        if (alignDot > 0.55) score -= (alignDot - 0.55) * 140;
      }

      if (catchBoomerang) {
        const bdx = wx((catchBoomerang.x + catchBoomerang.vx * 0.6) - px);
        const bdy = wy((catchBoomerang.y + catchBoomerang.vy * 0.6) - py);
        score += Math.max(0, 180 - Math.hypot(bdx, bdy)) * 0.18;
      }

      if (bestPU && !pickedPU) {
        const pud = Math.hypot(wx((bestPU.x + bestPU.vx * (STEPS * dtDec)) - px), wy((bestPU.y + bestPU.vy * (STEPS * dtDec)) - py));
        score -= pud * 0.28;
      } else if (enemy && !enDead) {
        const edx = wx(enX[STEPS] - px), edy = wy(enY[STEPS] - py), ed = Math.hypot(edx, edy) || 1;
        const ux = edx / ed, uy = edy / ed;
        const vCl = (pvx - enVx[STEPS]) * ux + (pvy - enVy[STEPS]) * uy;

        if (ed > rDes + 210) {
          score -= (ed - rDes) * 0.22;
          score += clamp(pvx * ux + pvy * uy, -200, me.maxSpeed) * 0.18;
        } else {
          // Critically-damped PD range control (position + projected radial velocity!)
          const projEd = Math.max(20, ed - vCl * 1.05);
          score -= (Math.abs(ed - rDes) * 0.09 + Math.abs(projEd - rDes) * 0.12);
          const vTg = pvx * (-uy * strafeDir) + pvy * (ux * strafeDir);
          score -= Math.abs(vTg - me.maxSpeed * 0.44) * 0.052;
          if (kite && ed < rDes + 80) {
            if (vCl > 25) score -= (vCl - 25) * 0.10;
            else if (vCl < -20 && vCl > -220) score += 16;
          }
          score += Math.abs(normA(Math.atan2(-edy, -edx) - enemy.angle)) * 11;
        }
      } else if (enDead && body) {
        score -= Math.abs(Math.hypot(wx(px - body.x), wy(py - body.y)) - Math.max(body.r * 5.2, 560)) * 0.08;
      }

      if (p <= 16 && score > bestEvadeBaseScore) {
        bestEvadeBaseScore = score;
        bestEvadeH = moveH;
      }

      if (wantAim !== null) {
        const nxt1 = normA(me.angle + clamp(t1, -maxTurnDec, maxTurnDec));
        const err1 = Math.abs(normA(wantAim - nxt1));
        if (err1 <= wantTol) score += aimVal * (1 - 0.20 * (err1 / Math.max(0.02, wantTol)));
        else if (maxTurnDec > 0.001) {
          score += aimVal * 0.60 * ((Math.abs(normA(wantAim - me.angle)) - err1) / maxTurnDec);
        }
      }

      if (score > bestScore) { bestScore = score; bestTurn = t1; bestThrust = thr1; }
    }

    const maxSubTurn = me.frozen > dtDec * 0.5 ? 0 : me.turnRate * dtSub;
    const sub1Ang = normA(me.angle + clamp(bestTurn, -maxSubTurn, maxSubTurn));
    const midAng = normA(me.angle + clamp(bestTurn, -maxTurnDec, maxTurnDec) * 0.5);
    const endAng = normA(me.angle + clamp(bestTurn, -maxTurnDec, maxTurnDec));

    const evalFire = (ab, slot, isRdy, aimEn, aimPD, brState) => {
      if (!ab || ab.type === 'none') return false;
      const prev = slot === 'primary' ? prevPri : prevSec;
      const cloakHold = me.cloak > 0.45 && ab.off && (!enemy || (ab.dmg < enemy.crew && distEn > ab.effR * 0.72));

      if (ab.type === 'projectile') {
        if (ab.burstRel && brState && brState.handled) return brState.hold;
        if (ab.hold) {
          const drn = (ab.hold.drainPerSecond || 0) * dtDec;
          if (me.charged !== null) {
            const full = me.charged >= (ab.hold.maxTime || 1.2) * 0.78;
            const aligned = aimEn && aimEn.hit && Math.abs(normA(aimEn.ang - sub1Ang)) <= aimEn.tol && vulnToFire(aimEn.tHit);
            if ((aligned && (full || (enemy && enemy.crew <= ab.dmg * 1.5))) || me.energy <= drn + 0.55) return false;
            return true;
          }
          if (prev || !isRdy || cloakHold || me.energy < ab.cost + (ab.hold.drainPerSecond || 0) * 0.4) return false;
          return !!(enemy && distEn <= ab.effR * lifeM * 1.2);
        }

        if (!isRdy || me.energy < ab.cost) return false;
        if (ab.maxAct > 0) {
          let mc = 0;
          for (let i = 0; i < shots.length; i++) if (shots[i].mine && Math.abs(shots[i].r - ab.r) < 0.8) mc++;
          if (mc >= ab.maxAct) return false;
        }
        if (ab.orbit) return !cloakHold && (me.energy >= ab.cost + 3 || (enemy && distEn < ab.effR + 120));
        if (ab.isMine) return !cloakHold && !!(enemy && (distEn < ab.effR || vClosingNow > 30));
        if (ab.spawnAt === 'enemy') {
          if (!cloakHold && enemy && distEn <= ab.range && vulnToFire(0.04)) return true;
          if (ab.flakHome > 0) {
            for (let i = 0; i < shots.length; i++) if (!shots[i].mine && Math.hypot(wx(shots[i].x - me.x), wy(shots[i].y - me.y)) <= ab.flakHome + me.r) return true;
            for (let i = 0; i < drones.length; i++) if (!drones[i].mine && Math.hypot(wx(drones[i].x - me.x), wy(drones[i].y - me.y)) <= ab.flakHome + me.r) return true;
          }
          return false;
        }
        if (ab.hurtsSelf && ab.explode && enemy && distEn < (ab.explode.radius || 70) + me.r + 35) return false;

        if (aimPD && aimPD.hit && Math.abs(normA(aimPD.ang - sub1Ang)) <= aimPD.tol * 1.15) return true;
        if (cloakHold) return false;

        if (ab.shootable && ab.cost >= 6 && enemy) {
          if (pdTgt && pdScore >= 145) return false;
          const nearCap = me.energy >= (myShip.energy ? myShip.energy.max - 2.0 : 14);
          if (Math.abs(normA(angEnToMe - enemy.angle)) < 0.22 && enemy.energy >= 2 && !nearCap && distEn > 250) return false;
          if (slot === 'secondary' && myPri.off && me.energy < ab.cost + Math.min(2, myPri.cost * 2) && enemy.crew > ab.dmg) return false;
        }

        if (aimEn && aimEn.hit && vulnToFire(aimEn.tHit) && Math.abs(normA(aimEn.ang - sub1Ang)) <= aimEn.tol) {
          if (ab.salvo && ab.salvo.count > 1) {
            const dur = ab.salvo.count * (ab.salvo.interval || 0.1);
            if (slot === 'primary') { salvoStartPri = time; salvoEndPri = time + dur; }
            else { salvoStartSec = time; salvoEndSec = time + dur; }
          }
          return true;
        }
        return false;
      }

      if (ab.type === 'beam') {
        if (ab.fireRel) {
          if (me.charging !== null) {
            if (me.charging > 0.001) return me.energy > 0.3;
            if (aimEn && aimEn.hit && vulnToFire(0.02) && Math.abs(normA(aimEn.ang - sub1Ang)) <= aimEn.tol) return false;
            return true;
          }
          if (prev || !isRdy || cloakHold || inAnySalvo) return false;
          return !!(me.energy >= ab.cost + 1.0 && enemy && distEn < ab.range + 220);
        }
        if (!isRdy || me.energy < ab.cost || (ab.chargeT > 0 && inAnySalvo)) return false;
        if (ab.scales && enemy && enemy.crew > ab.damage * 2 && me.energy < (myShip.energy ? myShip.energy.max * 0.65 : 12)) return false;

        if (ab.auto && ab.everyShot) {
          for (let i = 0; i < shots.length; i++) if (!shots[i].mine && Math.hypot(wx(shots[i].x - me.x), wy(shots[i].y - me.y)) <= ab.range) return true;
        }
        if (aimPD && aimPD.hit && (ab.auto || Math.abs(normA(aimPD.ang - sub1Ang)) <= aimPD.tol)) return true;
        if (cloakHold) return false;
        if (aimEn && aimEn.hit && vulnToFire(ab.chargeT + 0.02)) {
          const checkAng = ab.chargeT > 0.08 ? endAng : sub1Ang;
          if (ab.auto || Math.abs(normA(aimEn.ang - checkAng)) <= aimEn.tol) {
            if (ab.sweep > 0) lastSweepEnd = time + ab.sweepT * 0.75;
            return true;
          }
        }
        return false;
      }

      if (ab.type === 'channel') {
        const latched = slot === 'primary' ? chanOnPri : chanOnSec;
        if (!latched || cloakHold) return false;
        if (ab.trail) return !!(enemy && distEn < 420 && me.energy > (myShip.energy ? myShip.energy.max * 0.35 : 8));
        if (ab.dps > 0) {
          if (aimPD && aimPD.hit && Math.abs(normA(aimPD.ang - midAng)) <= aimPD.tol) return true;
          if (aimEn && aimEn.hit && vulnToFire(0.02) && Math.abs(normA(aimEn.ang - midAng)) <= aimEn.tol) return true;
          return false;
        }
        if (ab.pull > 0 || ab.drag > 0) {
          if (!enemy || distEn - enemy.r > ab.range - 5) return false;
          const oth = slot === 'primary' ? mySec : myPri;
          return oth.effR < 420 || !!(body && Math.hypot(wx(enemy.x - body.x), wy(enemy.y - body.y)) < body.r * 2.8);
        }
        return false;
      }

      if (ab.type === 'shield') {
        if (!isRdy || me.shield > 0.05 || me.invulnerable > 0.1 || me.energy < ab.cost) return false;
        const maxE = myShip.energy ? myShip.energy.max : 20;
        if (flareSoon || bodyCrashSoon || coastHitSoon >= 2 || inHeavyBeamThreat) return true;
        if (coastHitSoon >= 1 && (me.crew <= 4 || me.energy >= maxE * 0.86)) return true;
        if (inActiveNoDrainBeam && (me.crew <= 3 || me.energy >= maxE * 0.88)) return true;
        if (me.crew <= 2 && time - lastHitMeT <= 0.22) return true;
        return false;
      }

      if (ab.type === 'area') {
        if (!isRdy || me.energy < ab.cost) return false;
        if (ab.subvert && subvertVal >= 2) return true;
        if (ab.killProj && (inAreaShotDmg >= 2 || (inAreaShotDmg >= 1 && me.crew <= 5))) return true;
        if (ab.knives && enemy && vulnToFire(0.25)) {
          let oc = 0;
          for (let i = 0; i < shots.length; i++) if (shots[i].mine) oc++;
          if (oc >= 2 || (oc >= 1 && enemy.crew <= 2)) return true;
        }
        if (ab.status && enemy && distEn - enemy.r <= ab.r - 8 && vulnToFire(0.02)) return true;
        if (ab.push > 0) {
          if (coastHitSoon >= 2 && inAreaShotDmg === 0) {
            for (let i = 0; i < rocks.length; i++) {
              if (Math.hypot(wx(rocks[i].x - me.x), wy(rocks[i].y - me.y)) < ab.r) return true;
            }
          }
          for (let i = 0; i < drones.length; i++) {
            const dr = drones[i];
            if (!dr.mine && !dr.on && Math.hypot(wx(dr.x - me.x), wy(dr.y - me.y)) < Math.min(ab.r, me.r + dr.r + 36)) return true;
          }
          if (enemy && distEn - enemy.r <= ab.r - 6) {
            if (body) {
              const ebx = wx(body.x - enemy.x), eby = wy(body.y - enemy.y);
              if (Math.hypot(ebx, eby) < body.r + enemy.r + 220 && (wx(enemy.x - me.x) * ebx + wy(enemy.y - me.y) * eby) > 0) return true;
            }
            if (!ramOn && distEn < me.r + enemy.r + 22 && vClosingNow > 40) return true;
            if (Math.abs(normA(angToEn - me.angle)) > 1.05 && Math.abs(normA(angEnToMe - enemy.angle)) < 0.35 && me.energy >= ab.cost + 6) return true;
          }
        }
        return false;
      }

      if (ab.type === 'blink') {
        if (!isRdy || prev || me.energy < ab.cost) return false;
        const lx = me.x + Math.cos(sub1Ang) * ab.dist, ly = me.y + Math.sin(sub1Ang) * ab.dist;
        if (!spotSafe(lx, ly, me.vx, me.vy, me, view)) return false;

        if (ab.pathDmg > 0 && enemy && vulnToFire(0.01) && ptSegD2(enemy.x, enemy.y, me.x, me.y, lx, ly) <= (me.r + enemy.r) * (me.r + enemy.r)) return true;
        if (flareSoon || bodyCrashSoon || coastHitSoon >= 2.5) return true;
        if (inAnySalvo) return false;

        const oth = slot === 'primary' ? mySec : myPri;
        if (enemy && vulnToFire(0.1)) {
          const ld = Math.hypot(wx(enemy.x - lx), wy(enemy.y - ly));
          const landAngFromEn = Math.atan2(wy(ly - enemy.y), wx(lx - enemy.x));
          const behindEnemy = Math.abs(normA(landAngFromEn - enemy.angle)) > 1.25;
          if (inHeavyBeamThreat && behindEnemy && ld <= oth.effR * 0.92 && me.energy >= ab.cost + oth.cost) return true;
          const maxE = myShip.energy ? myShip.energy.max : 24;
          if (vClosingNow < 80 && me.energy >= Math.max(maxE * 0.84, ab.cost + oth.cost + 4) && distEn > oth.effR + 65 && ld <= oth.effR * 0.85) return true;
        }
        return false;
      }

      if (ab.type === 'summon') {
        if (prev || !isRdy) return false;
        const act = slot === 'primary' ? myDrPri : myDrSec;
        if (ab.recall && ab.drone === 'fighter' && ab.maxAct > 0 && act >= ab.maxAct) {
          return !!(myRetFighters > act * 0.5 && enemy);
        }
        if ((ab.maxAct > 0 && act >= ab.maxAct) || me.energy < ab.cost) return false;
        if (ab.fromShip && (enHasSubvert || me.crew <= ab.count * ab.dCrew + Math.max(4, Math.floor((myShip.crew || 12) * 0.35)))) return false;
        if (ab.drone === 'decoy') return enDrActive || !!(enemy && distEn < 580 && (enPri.auto || enSec.auto || enPri.homing || enSec.homing));
        if (!enemy || (ab.drone === 'limpet' && enemy.shield > 0.2)) return false;
        if (ab.drone === 'fighter') return distEn < 1300;

        // High-cost slow drones (e.g. Leech Drone): keep primary funded unless near full battery or close-in!
        const oth = slot === 'primary' ? mySec : myPri;
        const maxE = myShip.energy ? myShip.energy.max : 26;
        if (ab.cost >= 12 && oth.off) {
          return (me.energy >= maxE - 2.0 && distEn <= ab.effR * 0.85) ||
                 (distEn <= 360 && me.energy >= ab.cost + oth.cost);
        }
        return distEn <= ab.effR;
      }

      if (ab.type === 'buff') {
        if (!isRdy || me.buff > 0.05 || me.energy < ab.cost) return false;
        if (ab.zeroV) return bodyCrashSoon || (coastHitSoon >= 3 && Math.hypot(me.vx, me.vy) > 180);
        if (ab.ram > 0) return !!(enemy && vulnToFire(0.2) && distEn < me.maxSpeed * ab.spdM * ab.dur * 0.72);
        if (ab.dmgM > 1.05) {
          const oth = slot === 'primary' ? mySec : myPri;
          return !!(enemy && vulnToFire(0.1) && distEn <= oth.effR && me.energy >= ab.cost + oth.cost * 2);
        }
        if (ab.evade > 0.1) return coastHitSoon >= 1 || inHeavyBeamThreat || inActiveNoDrainBeam || !!(enemy && distEn < 360);
        if (bodyCrashSoon || flareSoon || coastHitSoon >= 2.5) return true;
        const maxE = myShip.energy ? myShip.energy.max : 14;
        if (bestPU && me.energy >= maxE * 0.75) return true;
        return !!(enemy && vClosingNow < 90 && distEn > mainR + 110 && distEn < mainR + 540 && me.energy >= maxE * 0.86);
      }

      if (ab.type === 'cloak') {
        if (!isRdy || me.cloak > 0.05 || prev || me.energy < ab.cost || inAnySalvo) return false;
        if (((inHeavyBeamThreat || inActiveNoDrainBeam) && ab.beamsPass) || coastHitSoon >= 2 || enDrActive) return true;
        const oth = slot === 'primary' ? mySec : myPri;
        return !!(ab.mult > 1.15 && enemy && distEn < 720 && me.energy >= ab.cost + oth.cost + 1);
      }

      if (ab.type === 'rewind') {
        if (!isRdy || prev || me.energy < ab.cost || time < ab.secs + 0.3) return false;
        let bIdx = -1, bDf = 1e9;
        for (let i = 0; i < hCount; i++) {
          const idx = (hHead - 1 - i + HIST_N) % HIST_N;
          const df = Math.abs(hT[idx] - (time - ab.secs));
          if (df < bDf) { bDf = df; bIdx = idx; }
        }
        if (bIdx < 0 || bDf > 0.6) return false;
        const rx = me.x + wx(hX[bIdx] - me.x), ry = me.y + wy(hY[bIdx] - me.y);
        if (!spotSafe(rx, ry, hVx[bIdx], hVy[bIdx], me, view)) return false;
        return bodyCrashSoon || flareSoon || coastHitSoon >= 3;
      }

      if (ab.type === 'teleport') {
        if (!isRdy || prev) return false;
        if (ab.wayBack > 0 && time - lastTelT < ab.wayBack - 0.15) {
          if ((bodyCrashSoon || coastHitSoon >= 4) && preTelSafe) { lastTelT = -10; return true; }
          return false;
        }
        if (me.energy < ab.cost || (inAnySalvo && !bodyCrashSoon && coastHitSoon < 3)) return false;
        if (ab.dest === 'behindEnemy' && enemy && vulnToFire(ab.spool + 0.1) && distEn > 340) {
          const oth = slot === 'primary' ? mySec : myPri;
          if (me.energy >= ab.cost + oth.cost + 2) {
            const bx = enemy.x - Math.cos(enemy.angle) * ab.behind, by = enemy.y - Math.sin(enemy.angle) * ab.behind;
            if (spotSafe(bx, by, me.vx, me.vy, me, view)) {
              lastTelT = time + ab.spool; preTelSafe = !bodyCrashSoon && coastHitSoon < 1; return true;
            }
          }
        }
        if (bodyCrashSoon || coastHitSoon >= 3.5 || (kite && enemy && distEn < 200)) {
          lastTelT = time + ab.spool; preTelSafe = false; return true;
        }
        return false;
      }

      if (ab.type === 'maneuver') {
        if (!isRdy || prev || me.energy < ab.cost || time - lastManT < 1.1) return false;
        if (ab.vel === 'keep' && Math.abs(Math.abs(ab.rot) - Math.PI) < 0.5 && enemy && distEn < mainR * 1.05 && Math.abs(normA(angToEn - me.angle)) > 2.35) {
          lastManT = time; return true;
        }
        if ((ab.vel === 'reverse' || ab.vel === 'stop') && (bodyCrashSoon || coastHitSoon >= 3)) { lastManT = time; return true; }
        if (ab.tear && enemy && distEn < (ab.tear.radius || 140) + 30) { lastManT = time; return true; }
        return false;
      }

      if (ab.type === 'transform') {
        if (prev || !isRdy || me.energy < ab.cost + 2 || time - lastTransT < 1.3) return false;
        const cM1 = ab.dmgM * ab.lifeM + (ab.sideSh ? 0.35 : 0), sM1 = ab.thrM * ab.spdM;
        const wantM = (bodyCrashSoon || (!enemy && sM1 < 0.9)) ? (sM1 > 1.05 ? 1 : 0) :
          (enemy && distEn < mainR * Math.max(1, ab.lifeM) + 120) ? (cM1 >= 1.05 ? 1 : 0) : (sM1 > 1.05 ? 1 : 0);
        if (me.mode !== wantM) { lastTransT = time; return true; }
        return false;
      }

      if (ab.type === 'improbability') {
        if (!isRdy || prev || me.energy < ab.cost) return false;
        let sw = 0;
        for (let i = 0; i < ab.effects.length; i++) if (ab.effects[i].kind === 'swap') sw += ab.effects[i].weight || 1;
        if (sw > 0 && !bodyCrashSoon && enemy && body && Math.hypot(wx(enemy.x - body.x), wy(enemy.y - body.y)) < body.r + me.r + 45) return false;
        return bodyCrashSoon || coastHitSoon >= 2.5 || me.energy >= (myShip.energy ? myShip.energy.max * 0.85 : 16);
      }
      return false;
    };

    let fPri = false, fSec = false;
    const scramTrans = me.scrambled > 0 && me.scrambled <= dtDec * 0.5;
    if (!scramTrans && me.shutdown <= dtDec * 0.8) {
      fPri = evalFire(myPri, 'primary', me.ready.primary, priAimEn, priAimPD, brPri);
      fSec = evalFire(mySec, 'secondary', me.ready.secondary, secAimEn, secAimPD, brSec);
      if (fPri && myPri.altMuz && me.ready.primary) muzIdxPri++;
      if (fSec && mySec.altMuz && me.ready.secondary) muzIdxSec++;
    }

    prevPri = fPri; prevSec = fSec;
    myShotIds.length = 0;
    for (let i = 0; i < shots.length; i++) if (shots[i].mine) myShotIds.push(shots[i].id);

    let outTurn = me.inverted > dtDec * 0.5 ? -bestTurn : bestTurn;
    let outPri = fPri, outSec = fSec;
    if (me.scrambled > dtDec * 0.5) { outPri = fSec; outSec = fPri; }

    return { turn: outTurn, thrust: bestThrust, primary: outPri, secondary: outSec };
  } catch (e) {
    if (!errLogged) { errLogged = true; log('THINK_ERR ' + String(e)); }
    return fallback(view);
  }
}