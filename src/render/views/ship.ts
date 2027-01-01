// A ship: its hull model, plus the overlays every ship gets (player ring,
// crew and energy gauges, charge glow, fallback buff halo, held beam, klaw chain).

import * as THREE from 'three';
import type { ShipModel } from '../models/models.ts';
import { HeldBeam, KlawChain } from '../fx/beams.ts';
import { chargedShare, GLOW_AT, glowReach } from '../../sim/beam/beam.ts';
import { StartHighlight } from '../fx/start-highlight.ts';
import { BOOST_GLOW, BoostRing } from '../fx/power-up.ts';
import { OWN_RING_WIDTH, OwnRing } from '../fx/own-ring.ts';
import { RING_INSET, ringShape, shapedRing, type RingShape } from '../fx/ring-shape.ts';
import { RamWave } from '../fx/ram.ts';
import { ChargeGlow } from '../fx/charge-glow.ts';
import { STERN } from '../../sim/turn/flagship.ts';
import { SLOTS } from '../../config/abilities/index.ts';
import { WayOutArrow } from '../fx/way-out.ts';
import { ShipMarkMesh } from '../fx/ship-mark.ts';
import { shipMark } from '../ship-marks.ts';
import { onTheWayOut, wayOut, type LastWay } from '../way-out.ts';
import { HitFlash, HitGlow } from '../fx/hit-flash.ts';
import { clamp } from '../../maths/util.ts';
import { normAngle, toRadians } from '../../maths/angles.ts';
import { approach, clamp01, drain, flicker, wave } from '../../maths/curves.ts';
import { speedOf } from '../../sim/space/motion.ts';
import { Emission } from '../emission.ts';
import { freeTree } from '../dispose.ts';
import { DIAMONDS } from '../../sim/world/sides.ts';
import { marksShown, settings } from '../../settings/settings.ts';
import type { Ship, World } from '../../sim/world/world.ts';
import { HullLimpets } from './limpets.ts';
import { HullSeats } from './hull-seats.ts';
import { hot, STATUS_COLORS, type EntityView, type GlowMesh, type ViewHost } from './view.ts';

/** A ship's model plus the overlays added to it here. */
type ShipParts = ShipModel & { ring?: GlowMesh; gauges?: Gauges; charge: GlowMesh; halo: GlowMesh };

/** How much roll a steady turn builds up, per radian a second of turning. */
const BANK_PER_TURN_RATE = 4 / 9;
/** How quickly the roll catches up with the turning and dies away after it. */
const BANK_RATE = 9.75;
/** How far the hull rolls into a turn, at most (radians). */
const MAX_BANK = 0.6;

/** How many puffs of exhaust a thrusting ship leaves, and sparks a shut-down one spits, per second. */
const EXHAUST_RATE = 30;
const SHUTDOWN_SPARK_RATE = 18;

/** How bright the player ring is, and how bright a cloaked ship's is (which flickers up by `CLOAKED_RING_FLICKER`). */
const RING_OPACITY = 0.55;
const CLOAKED_RING_OPACITY = 0.18;
const CLOAKED_RING_FLICKER = 0.08;
/** How thick the player ring is, in arena units (the same at any ship size). It is RING_INSET out. */
const RING_WIDTH = 2.5;

/** The crew and energy gauges: the same colours as the HUD bars' bright ends (HudBar in src/ui/hud-ui.tsx). */
const GAUGE_COLORS = { crew: '#5fd68a', energy: '#5fa8ff' };
/** The gauges' gap outside the player ring and their thickness (half the ring's), in arena units. */
const GAUGE_GAP = 3;
const GAUGE_WIDTH = RING_WIDTH / 2;
/** The ring that shows how long a power-up still works, outside the gauges: its gap and thickness. */
const BOOST_GAP = 4;
const BOOST_WIDTH = 4;
/** The gap between that and the bright ring of a ship that is pointed out. */
const OWN_GAP = 2;
/** While a ship that is pointed out flies: how bright the others' player rings are at most, and their gauges and power-ups' rings next to usual. */
const OTHERS_RING_OPACITY = 0.22;
const OTHERS_DIMMED = 0.4;
/** The gap left between the two gauges at the top and at the bottom of the circle, each side of the middle (radians). */
const GAUGE_END_GAP = 0.32;
/** How bright a gauge's filled part and its empty track are. */
const GAUGE_OPACITY = 0.9;
const GAUGE_TRACK_OPACITY = 0.05;
/** An ability refused for want of energy: the whole energy arc lights up in this colour and fades back over this long, in seconds. */
const REFUSED_COLOR = '#ff3b30';
const REFUSED_SECONDS = 0.5;

/**
 * Crew and energy as two arcs just outside the player ring, in its shape: crew round the
 * left side, energy round the right, each filling from the bottom up. They
 * stay put on screen however the ship turns. One ring-shaped mesh draws both
 * (one draw call), its shader picking the side and how much of it is lit.
 */
class Gauges {
  mesh: THREE.Mesh<THREE.RingGeometry, THREE.ShaderMaterial>;
  u: Record<'crew' | 'energy' | 'opacity' | 'refused', THREE.IUniform<number>>;

  /** `from` and `width` are in arena units, as the shape takes them. */
  constructor(shape: RingShape, from: number, width: number) {
    this.u = { crew: { value: 1 }, energy: { value: 1 }, opacity: { value: 1 }, refused: { value: 0 } };
    this.mesh = new THREE.Mesh(
      shapedRing(shape, from, width),
      new THREE.ShaderMaterial({
        uniforms: {
          ...this.u,
          crewColor: { value: new THREE.Color(GAUGE_COLORS.crew) },
          energyColor: { value: new THREE.Color(GAUGE_COLORS.energy) },
          refusedColor: { value: new THREE.Color(REFUSED_COLOR) },
          endGap: { value: GAUGE_END_GAP },
          fillOpacity: { value: GAUGE_OPACITY },
          trackOpacity: { value: GAUGE_TRACK_OPACITY },
        },
        vertexShader: GAUGE_VERTEX,
        fragmentShader: GAUGE_FRAGMENT,
        transparent: true,
        depthWrite: false,
      }),
    );
    this.mesh.position.z = -0.5;
  }

  /** An ability was pressed that the ship hasn't the energy for: blink the energy arc. */
  refuse(): void {
    this.u.refused.value = 1;
  }

  /** Show this much crew and energy (0 to 1 each), this bright, on a ship turned `angle` radians, `dt` seconds after the last time. */
  update(crew: number, energy: number, opacity: number, angle: number, dt: number): void {
    this.u.refused.value = drain(this.u.refused.value, dt / REFUSED_SECONDS);
    this.mesh.rotation.z = -angle; // undo the ship's turn, so crew stays on the left of the screen
    this.u.crew.value = clamp01(crew);
    this.u.energy.value = clamp01(energy);
    this.u.opacity.value = opacity;
  }
}

const GAUGE_VERTEX = /* glsl */ `
varying vec2 vAt;
void main() {
  vAt = position.xy;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

/**
 * Each half of the ring (crew on the left, energy on the right) runs from just
 * off the bottom to just off the top, leaving `endGap` radians clear each side
 * of both. It is lit up to its share and a faint track after that. `refused`
 * (1 fading to 0) lights the whole energy side in its own colour.
 */
const GAUGE_FRAGMENT = /* glsl */ `
uniform vec3 crewColor, energyColor, refusedColor;
uniform float crew, energy, refused, opacity, endGap, fillOpacity, trackOpacity;
varying vec2 vAt;
const float HALF_PI = 1.5707963;
void main() {
  bool left = vAt.x < 0.0;
  // Angle up from the bottom of the ring, round this side: 0 at the bottom, pi at the top.
  float up = atan(vAt.y, abs(vAt.x)) + HALF_PI;
  float along = (up - endGap) / (2.0 * HALF_PI - 2.0 * endGap);
  if (along < 0.0 || along > 1.0) discard;
  float full = left ? crew : energy;
  bool lit = along <= full && full > 0.0;
  gl_FragColor = lit ? vec4(left ? crewColor : energyColor, fillOpacity * opacity) : vec4(vec3(1.0), trackOpacity * opacity);
  if (!left) gl_FragColor = mix(gl_FragColor, vec4(refusedColor, fillOpacity * opacity), refused);
}`;

export class ShipView implements EntityView<Ship> {
  host: ViewHost;
  obj: THREE.Object3D;
  model: ShipParts;
  hull: THREE.Object3D;
  /** A held beam (tractor, web, projector) and the klaw's chain: src/render/fx/beams.ts. */
  held: HeldBeam;
  chain: KlawChain;
  hitFlash: HitFlash;
  boost: BoostRing;
  limpets: HullLimpets;
  /** Where what has latched on to the ship sits: its limpets, and the leeches and boarders that `PropView` draws. */
  readonly seats: HullSeats;
  /** A built-in ram (src/sim/ship/gear.ts), and what it covers. */
  ram?: RamWave;
  /** The glow of a charging beam that destroys what touches it, for a ship with one. */
  bubble?: ChargeGlow;
  exhaustPuffs = new Emission();
  sparks = new Emission();
  /** The player ring closing in from wide at the start of a duel, so players can find their ships. Not on the computer's. */
  highlight?: StartHighlight;
  private readonly shape: RingShape;
  /** The bright ring that keeps a ship that is pointed out easy to find all through the fight. */
  ownRing?: OwnRing;
  /** The player's mark under it (src/render/ship-marks.ts). */
  readonly mark: ShipMarkMesh;
  /** Shows a player stuck in the central body's well how to burn out of it, and which way round it last pointed. */
  arrow?: WayOutArrow;
  lastWay: LastWay = { shown: false };
  /** How far out from the ship's centre its hull, player ring and gauges reach, and its bright ring, if it has one, in arena units. */
  reach: number;
  /** The same for the ring of a power-up that works for it. */
  private readonly boostReach: number;
  /** How hard the ship has been turning lately, which the hull rolls with. */
  bank = 0;
  lastAngle?: number;

  constructor(host: ViewHost, e: Ship) {
    this.host = host;
    const model = host.shipYard.take(e.cfg) as ShipParts;
    const r = host.game.render,
      shape = ringShape(e.cfg.flagship?.size ?? e.r, host.teamed && e.side === DIAMONDS);
    if (r.showPlayerRings) {
      // A faint ring in the player's color, so mirror matches stay readable.
      const color = host.colors[e.player] ?? '#ffffff';
      const ring = new THREE.Mesh(
        shapedRing(shape, RING_INSET, RING_WIDTH),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: RING_OPACITY, depthWrite: false }),
      );
      ring.position.z = -0.5;
      model.root.add(ring);
      model.ring = ring;
    }
    model.gauges = new Gauges(shape, RING_INSET + RING_WIDTH + GAUGE_GAP, GAUGE_WIDTH);
    model.root.add(model.gauges.mesh);
    // The model is scaled up to the ship's size; the hull stays inside the ring.
    const gaugesEnd = RING_INSET + RING_WIDTH + GAUGE_GAP + GAUGE_WIDTH;
    this.reach = model.root.scale.x * shape.out(gaugesEnd);
    this.boostReach = model.root.scale.x * shape.out(gaugesEnd + BOOST_GAP + BOOST_WIDTH);
    this.mark = new ShipMarkMesh(shipMark(e.player), host.colors[e.player] ?? '#ffffff');
    model.root.add(this.mark.mesh);
    this.boost = new BoostRing(shape, gaugesEnd + BOOST_GAP, BOOST_WIDTH);
    model.root.add(this.boost.mesh);
    const { ram } = e.cfg.gear ?? {};
    if (ram) {
      this.ram = new RamWave(toRadians(ram.arc));
      model.root.add(this.ram.mesh);
    }
    model.charge = new THREE.Mesh(
      host.geo.flash,
      new THREE.MeshBasicMaterial({
        color: '#ffffff',
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    model.charge.position.set(GLOW_AT, 0, 0.3);
    model.charge.visible = false;
    model.root.add(model.charge);
    const burning = SLOTS.map((slot) => e.cfg[slot]).find((ab) => ab?.type === 'beam' && ab.glowRadius > 0);
    if (burning) {
      this.bubble = new ChargeGlow(burning.color);
      model.root.add(this.bubble.mesh);
    }
    model.halo = new THREE.Mesh(
      new THREE.RingGeometry(1.7, 1.95, 40),
      new THREE.MeshBasicMaterial({
        color: '#ffffff',
        transparent: true,
        opacity: 0.6,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    model.halo.visible = false;
    model.root.add(model.halo);
    host.root.add(model.root);
    this.model = model;
    this.shape = shape;
    this.showOwn(e);
    this.obj = model.root;
    this.hull = model.body;
    this.hitFlash = new HitFlash(model);
    this.seats = new HullSeats(model);
    this.limpets = new HullLimpets(host, this.seats);
    this.held = new HeldBeam(host.fxHost);
    this.chain = new KlawChain(host.fxHost);
  }

  /** What only a ship that a person flies has: the ring that closes in, and here also its bright ring, and the arrow out of the central body's well. In a campaign's battle they may take one over (src/match/modes/campaign.ts). */
  private showOwn(e: Ship): void {
    const {
        host,
        model: { root },
        shape,
      } = this,
      { showPlayerRings, startHighlightSeconds: seconds } = host.game.render;
    if (!this.highlight && showPlayerRings && seconds > 0 && host.people.has(e.player)) {
      // The model is scaled up to the ship's size: the player ring is this many of those units out to its middle, and this thick.
      const size = root.scale.x,
        inner = shape.out(RING_INSET),
        outer = shape.out(RING_INSET + RING_WIDTH);
      this.highlight = new StartHighlight(
        host.colors[e.player] ?? '#ffffff',
        seconds,
        (size * (inner + outer)) / 2,
        size * (outer - inner),
        size,
        shape.diamond,
      );
      root.add(this.highlight.mesh);
    }
    if (!this.ownRing && showPlayerRings && host.pointedOut?.has(e.player)) {
      const from = RING_INSET + RING_WIDTH + GAUGE_GAP + GAUGE_WIDTH + BOOST_GAP + BOOST_WIDTH + OWN_GAP;
      this.reach = root.scale.x * shape.out(from + OWN_RING_WIDTH);
      this.ownRing = new OwnRing(shape, from, host.colors[e.player] ?? '#ffffff');
      root.add(this.ownRing.mesh);
    }
    if (!this.arrow && host.ownSeats.has(e.player)) {
      this.arrow = new WayOutArrow(this.reach, root.scale.x);
      root.add(this.arrow.mesh);
    }
  }

  /** The ship lost `damage` crew to a hit, by a beam or something else. */
  hit(damage: number, byBeam: boolean): void {
    this.hitFlash.hit(damage, byBeam);
  }

  /** An ability was pressed that the ship hasn't the energy for. */
  refuse(): void {
    this.model.gauges?.refuse();
  }

  cut(): void {
    this.bank = 0;
    this.lastAngle = undefined;
    this.lastWay = { shown: false };
    this.arrow?.hide();
    this.hitFlash.glow = new HitGlow();
  }

  update(e: Ship, world: World, frameDt: number): void {
    const m = this.model;
    this.showOwn(e);
    this.obj.visible = e.alive;
    this.obj.rotation.set(0, 0, e.angle);
    if (!e.flagship) this.bankIntoTurn(e, frameDt); // (one that big lies flat, and its guns, which the parts' views draw, stay on it)
    const engines = !e.flagship?.lost.includes('engines');
    for (const flame of m.flames) {
      flame.visible = engines;
      flame.scale.set(1, e.thrusting ? 0.7 + 0.5 * flicker(world.time, e.id) : 0.12, 1);
    }
    const claw = world.projectiles.find((p) => p.alive && p.tether && p.owner === e);
    m.update(world.time, e, !!claw);

    const cloaked = e.cloak > 0 && !this.host.revealCloaked.has(e.id);
    // A holo-field makes the ship shimmer in and out of view.
    const phasing = (e.buff?.ab.evadeChance ?? 0) > 0 && wave(world.time, 53, e.id) > 0.55;
    m.body.visible = !cloaked && !phasing;
    this.seats.keep(
      (id) =>
        !!e.limpets?.some((l) => l.id === id) || world.drones.some((d) => d.id === id && d.alive && d.attached === e),
    );
    this.limpets.update(e, world.time, frameDt);
    const { pointedOut } = this.host;
    const others =
      this.host.game.render.showPlayerRings &&
      !!pointedOut &&
      !pointedOut.has(e.player) &&
      world.ships.some((s) => s.alive && pointedOut.has(s.player));
    const fullRing = cloaked ? CLOAKED_RING_OPACITY + CLOAKED_RING_FLICKER * wave(world.time, 12) : RING_OPACITY;
    const ringOpacity = others ? Math.min(fullRing, OTHERS_RING_OPACITY) : fullRing;
    if (m.ring) {
      m.ring.material.opacity = ringOpacity;
      m.ring.rotation.z = -e.angle; // undo the ship's turn, so a diamond stands on its corner
    }
    // A cloaked ship's gauges fade to no brighter than its ring, and so does a power-up's ring.
    if (m.gauges) m.gauges.mesh.visible = settings().shipGauges;
    m.gauges?.update(
      e.crew / e.cfg.crew,
      e.energy / e.cfg.energy.max,
      cloaked ? ringOpacity / GAUGE_OPACITY : others ? OTHERS_DIMMED : 1,
      e.angle,
      frameDt,
    );
    this.boost.update(
      e.boost && e.boost.t / e.boost.duration,
      e.boost?.what.color ?? '#ffffff',
      cloaked ? ringOpacity / BOOST_GLOW : others ? OTHERS_DIMMED : 1,
      e.angle,
    );
    // A cloaked ship has none, since it would give the ship away more than its ring does. Unlike the rings, others' marks
    // are not dimmed while a ship is pointed out: they are for calling those out.
    this.mark.mesh.visible = this.host.marks && marksShown(this.host.severalFly) && !cloaked;
    // (Outside a power-up's ring while there is one.)
    this.mark.update(
      e.angle,
      e.boost ? Math.max(this.reach, this.boostReach) : this.reach,
      m.root.scale.x,
      this.host.pixel,
    );
    this.ram?.update(world.time, speedOf(e), cloaked ? ringOpacity : null);
    const onScreen = this.host.waited + world.time;
    // (In a replay, neither ring of a ship that a player took over shows before they did.)
    if (this.ownRing) this.ownRing.mesh.visible = !!pointedOut?.has(e.player);
    this.ownRing?.update(onScreen, cloaked ? ringOpacity / RING_OPACITY : 1, e.angle);
    this.highlight?.update(
      onScreen,
      !cloaked && this.host.people.has(e.player) && this.host.wingman !== e.player,
      e.angle,
    );
    this.showCharge(e, world.time, cloaked);
    this.showWayOut(e, world, cloaked, frameDt);

    // Buffs, spool-ups, shields, cloaks and status effects have their own looks
    // (src/render/fx/auras.ts); only a buff those don't cover gets a pulsing halo.
    const drawn = this.host.abilityFx.ship(m, e, world, frameDt, e.cloak > 0 && !cloaked);
    this.hitFlash.update(
      frameDt,
      Math.max(0, ...world.ships.map((s) => (s === e ? 0 : (s.channel?.damagePerSecond ?? 0)))),
    );
    const halo = e.buff && !drawn ? e.buff.ab : null;
    if (e.alive && !cloaked) this.shutdownSparks(e, frameDt); // (on a cloaked ship they would give it away)
    m.halo.visible = !!halo;
    if (halo) {
      m.halo.material.color.set(halo.color ?? '#ffffff');
      m.halo.scale.setScalar(1.04 + 0.04 * wave(world.time, 10));
    }
    this.held.update(e, world.time, frameDt);
    this.chain.update(e, claw, world.time);
    if (e.thrusting && e.alive && !cloaked && engines) this.exhaust(e, frameDt);
  }

  /**
   * Roll the hull into turns a little, for a bit of 3D life. The roll follows
   * how fast the ship is turning (radians a second), by the time that has
   * passed and not by the frame, so it looks the same on any display.
   */
  bankIntoTurn(e: Ship, frameDt: number): void {
    const turned = normAngle((this.lastAngle ?? e.angle) - e.angle);
    this.lastAngle = e.angle;
    if (frameDt > 0) this.bank = approach(this.bank, (turned / frameDt) * BANK_PER_TURN_RATE, BANK_RATE, frameDt);
    this.model.root.children[0].rotation.x = clamp(this.bank * 4, -MAX_BANK, MAX_BANK);
  }

  /** The arrow out of the central body's well. A cloaked ship has none, since it would give the ship away, nor one nobody steers. */
  showWayOut(e: Ship, world: World, cloaked: boolean, frameDt: number): void {
    if (!this.arrow) return;
    const never = cloaked || !settings().wayOut || !this.host.steered.has(e.player);
    const way = never ? null : wayOut(world, e, this.lastWay);
    this.lastWay = { side: way?.side ?? this.lastWay.side, shown: !!way };
    if (never) this.arrow.hide(); // (a stopped match's time stands still, so it couldn't fade)
    this.arrow.update(way?.heading ?? null, !!way && onTheWayOut(e, way), e.angle, world.time, frameDt);
  }

  /** A charging beam or a held charge shot: a glow at the nose that grows until it fires. A cloaked ship has none, since it would give the ship away. */
  showCharge(e: Ship, time: number, cloaked: boolean): void {
    const glow = this.model.charge;
    glow.visible = !cloaked && !!(e.charging || e.holdCharge);
    const size = this.model.root.scale.x,
      ahead = (GLOW_AT * e.r) / size;
    this.bubble?.update(time, cloaked ? 0 : glowReach(e) / size, ahead, e.charging ? chargedShare(e.charging) : 0);
    if (e.charging) {
      const charged = chargedShare(e.charging);
      glow.material.color.copy(hot(e.charging.ab.color, 3));
      // One that is held throbs once it is ready.
      glow.scale.setScalar(
        (0.15 + charged * (e.charging.ab.glowRadius ? 0.2 : 0.45)) * (charged >= 1 ? 1 + 0.12 * wave(time, 40) : 1),
      );
    } else if (e.holdCharge) {
      const charged = e.holdCharge.t / e.holdCharge.ab.holdCharge!.maxTime;
      glow.material.color.copy(hot(e.holdCharge.ab.color, 3));
      // Fully charged, it throbs.
      glow.scale.setScalar((0.15 + charged * 0.4) * (charged >= 1 ? 1 + 0.12 * wave(time, 40) : 1));
    }
  }

  /** A shut-down ship spits the odd spark from somewhere on its hull. */
  shutdownSparks(e: Ship, dt: number): void {
    if ((e.status?.shutdown ?? 0) <= 0) return;
    const { rng } = this.host;
    for (let n = this.sparks.due(SHUTDOWN_SPARK_RATE, dt); n > 0; n--)
      this.host.spawnParticles(
        e.x + (rng() - 0.5) * e.r,
        e.y + (rng() - 0.5) * e.r,
        1,
        STATUS_COLORS.shutdown,
        120,
        0.2,
      );
  }

  /** Puffs of exhaust from the tail, thrown backwards. */
  exhaust(e: Ship, dt: number): void {
    const puffs = this.exhaustPuffs.due(EXHAUST_RATE, dt);
    if (!puffs) return;
    const noseX = Math.cos(e.angle),
      noseY = Math.sin(e.angle);
    const back = e.cfg.flagship ? e.cfg.flagship.size * STERN : e.r * 1.1,
      tailX = e.x - noseX * back,
      tailY = e.y - noseY * back;
    this.host.spawnParticles(tailX, tailY, puffs, e.cfg.model.engine, 30, 0.35, -noseX * 80 + e.vx, -noseY * 80 + e.vy);
  }

  dispose(): void {
    freeTree(this.obj);
    this.held.dispose();
    this.chain.dispose();
  }
}
