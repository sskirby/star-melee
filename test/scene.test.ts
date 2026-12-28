// What the real Renderer (src/render.ts) has in its scene, and how it moves: ships, rocks, shots, effects and hazards.
// Nothing is drawn (test/bare-game.ts), so how it looks, and that the shaders compile, is checked in e2e/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Box3, Color, Mesh, MeshBasicMaterial, NormalBlending, Quaternion, Raycaster, Vector3 } from 'three';
import type { BufferGeometry, Object3D, RingGeometry, ShaderMaterial } from 'three';
import { openGame } from './bare-game.ts';
import { byId, duel, seated } from './arena.ts';
import { ability, shipById, wellEquipped } from './helpers.ts';
import { spawnPowerUp } from '../src/sim/power-ups.ts';
import { fromDegrees, radians, toRadians } from '../src/angles.ts';
import type { Game } from '../src/main.ts';
import { withUpgrade } from '../src/upgrades.ts';
import { withChange } from '../src/improvements.ts';
import type { Prop } from '../src/props.ts';
import { BEAM_HEIGHT } from '../src/fx/beams.ts';
import { damage } from '../src/sim/damage.ts';
import { callWayOut, wayOutOf } from '../src/sim/way-out.ts';
import { framed } from '../src/framing.ts';
import type { GateView } from '../src/views/gate.ts';
import type { PropView } from '../src/views/props.ts';
import type { HulkView } from '../src/views/hulk.ts';
import { damageTransport } from '../src/sim/convoy.ts';
import { NOBODY } from '../src/sim/common.ts';
import { TEAR_CLOSES } from '../src/sim/fields.ts';
import { FireView, FoldView, TearView } from '../src/views/fields.ts';
import type { AsteroidView } from '../src/views/asteroid.ts';
import type { SolidMesh } from '../src/views/view.ts';
import type { Drone, Limpet, Mine, Platform, PowerUp, Projectile, Ship } from '../src/entities.ts';
import type { PlatformConfig, PowerUpKind, TweakFiles } from '../src/types.ts';

const NO_KEYS = { thrust: false, left: false, right: false, primary: false, secondary: false };

/** A fight between two players who press nothing, with its scene kept. */
function fight(k: Game, ships: [string, string], seed = 2): NonNullable<Game['world']> {
  k.startMatch({ ships, humans: [true, true], seed });
  k.startsIn = 0; // (past the countdown)
  k.setRendering(true);
  return k.world!;
}
async function fighting(ships?: [string, string], seed?: number) {
  const { game: k } = await openGame();
  const w = fight(k, ships ?? [k.config.ships[0].id, k.config.ships[1].id], seed);
  return { k, w, r: k.renderer };
}
function play(k: Game, frames: number, fps = 60): void { for (let i = 0; i < frames; i++) k.tick(1 / fps); }
/** Have a ship lay mines, as none of the game's does. */
function layMines(s: Ship): void { s.cfg = { ...s.cfg, secondary: byId('mine_layer').secondary }; }
/** Use an ability on a full battery. */
function use(w: NonNullable<Game['world']>, s: Ship, slot: 'primary' | 'secondary'): void {
  s.energy = s.cfg.energy.max;
  s.cd.primary = s.cd.secondary = 0;
  w.useAbility(s, slot);
}
const near = (a: number, b: number, off: number, what?: string) => assert.ok(Math.abs(a - b) <= off, `${what ?? 'a number'}: ${a}, not ${b}`);
const rockOf = (k: Game, id: number) => k.renderer.views.get(id) as AsteroidView;
/** The one situation that `shared` holds: the last that was asked for, so that the games before it can be let go. */
let held: { make: () => Promise<unknown>; made: Promise<unknown> } | undefined;
/**
 * Sets a slow situation up once, for tests next to each other that look at it: building the hulls for a first frame takes
 * about 100 ms, and those of a campaign's battle half a second.
 */
function shared<T>(make: () => Promise<T>): () => Promise<T> {
  return () => {
    if (held?.make !== make) held = { make, made: make() };
    return held.made as Promise<T>;
  };
}

/** Ability name -> what should show on or around the ship shortly after it fires (a layer of its aura, or a passing effect). */
const LOOKS: Record<string, string> = {
  'Ramming Prow': 'ram', Afterburner: 'burn', 'Holo-field': 'holo', 'Gravitic Halt': 'halt', 'Jump Drive': 'jump', 'Fold Space': 'fold',
  'Quantum Shielding': 'shield', Cloak: 'cloak and an effect', Rewind: 'an effect', 'Phase Shift': 'an effect', 'Strong-Interaction Dive': 'an effect',
  'Vector Pivot': 'an effect', 'Variable Transform': 'an effect', 'Improbability Drive': 'an effect',
};
for (const [name, look] of Object.entries(LOOKS)) test(`${name} draws its own look, and cleans up`, async () => {
  const { game: k } = await openGame();
  const cfg = k.config.ships.find((s) => s.primary?.name === name || s.secondary?.name === name)!;
  const w = fight(k, [cfg.id, k.config.ships.find((s) => s.id !== cfg.id)!.id]), [s] = w.ships, fx = k.renderer.abilityFx;
  play(k, 4, 10); // a little history for a rewind
  use(w, s, cfg.primary?.name === name ? 'primary' : 'secondary');
  play(k, 3, 20);
  const layers = [...(fx.auras.get(s.id)?.layers ?? [])].filter(([, l]) => l.obj.visible).map(([key]) => key as string);
  if (look.endsWith('an effect')) assert.ok(fx.transients.length > 0);
  if (look !== 'an effect') assert.ok(layers.includes(look.split(' ')[0]), `${layers}`);
  assert.equal(k.renderer.shipView(s.id)!.model.halo.visible, false, 'falls back to the plain halo ring');
  play(k, 4, 2);
  assert.equal(fx.transients.length, 0);
});

// Reversed controls (Point-of-View Gun), freeze (Flash Rifle), shutdown (Shutdown Field).
for (const kind of ['invert', 'scramble', 'freeze', 'shutdown'] as const) test(`${kind} status draws its own look, not the plain halo ring`, async () => {
  const { k, w, r } = await fighting(), [, s] = w.ships;
  const look = () => [!!r.abilityFx.auras.get(s.id)?.layers.get(kind === 'scramble' ? 'invert' : kind)?.obj.visible, r.shipView(s.id)!.model.halo.visible];
  s.status[kind] = 2.5;
  k.tick(1 / 20);
  assert.deepEqual(look(), [true, false]);
  play(k, 70, 20); // runs out, then the look fades
  assert.deepEqual(look(), [false, false]);
});

/** Notes whether each blink was drawn in its own look (not the plain flash), and how many effects it left. */
function watchBlinks(k: Game) {
  const fx = k.renderer.abilityFx, blink = fx.blink.bind(fx), seen: { drawn: boolean; by: string; effects: number }[] = [];
  fx.blink = (e, world) => {
    const before = fx.transients.length, drawn = blink(e, world);
    seen.push({ drawn, by: e.by.type, effects: fx.transients.length - before });
    return drawn;
  };
  return seen;
}

test('a jump draws its burst even when the ship is firing as it lands', async () => {
  const { k, w, r } = await fighting(['chrome_raider', 'bastion_carrier']), [s] = w.ships, blinks = watchBlinks(k);
  k.keys.player = (h: number) => (h === 0 ? { ...NO_KEYS, primary: true } : NO_KEYS);
  k.tick(1 / 60);
  s.energy = s.cfg.energy.max;
  w.useAbility(s, 'secondary');
  s.cd.primary = s.spool!.t; // (the held trigger's next shot falls on the step the jump lands)
  k.setRendering(false);
  // Frames up to the landing, which is the one drawn.
  while (s.spool && s.spool.t > 1.5 / 60) k.tick(1 / 60);
  k.setRendering(true);
  let shots = 0;
  w.onEvent = (e) => { if (e.type === 'ability' && e.slot === 'primary' && e.id === s.id) shots++; };
  for (let i = 0; i < 3 && s.spool; i++) k.tick(1 / 60);
  assert.equal(shots, 1, 'it fired in the frame it landed');
  assert.equal(r.abilityFx.auras.get(s.id)?.shell?.look, 'shell', 'and its hull flashed');
  assert.deepEqual(blinks, [{ drawn: true, by: 'teleport', effects: 2 }]);
});

test('an improbable swap draws a rainbow burst where each ship was and is', async () => {
  const { game: k } = await openGame();
  Object.assign(k.ship('golden_improbability').secondary!, { effects: [{ kind: 'swap', weight: 1 }] });
  const w = fight(k, ['golden_improbability', 'bastion_carrier']), blinks = watchBlinks(k);
  k.tick(1 / 60);
  use(w, w.ships[0], 'secondary');
  k.tick(1 / 60);
  assert.deepEqual(blinks, [1, 2].map(() => ({ drawn: true, by: 'improbability', effects: 2 })));
});

test('a drone named like something every object has is drawn as a fighter', async () => {
  const { k, w, r } = await fighting(['bastion_carrier', 'talon_interceptor']), [s] = w.ships;
  Object.assign(s.cfg.secondary!, { drone: 'constructor' });
  w.useAbility(s, 'secondary');
  k.tick(1 / 60);
  assert.deepEqual(w.drones.map((d) => [d.type, r.views.has(d.id)]), [['constructor', true], ['constructor', true]]);
});

test('a beam moves with the ship that fired it', async () => {
  const { k, w, r } = await fighting(['mire_leech', 'formic_breaker'], 1), [s, foe] = w.ships;
  // Park the enemy far away and fly sideways to where we point, fast.
  Object.assign(foe, { x: s.x + 1500, y: s.y + 900, vx: 0, vy: 0 });
  Object.assign(s, { angle: 0, vx: 0, vy: 400 });
  k.tick(1 / 60);
  w.useAbility(s, 'primary');
  k.tick(1 / 60);
  const fx = r.effects.at(-1)!, from = () => { const { x, y } = r.shipView(s.id)!.obj.position; return [fx.obj.position.x - x, fx.obj.position.y - y]; };
  const [x, y] = from();
  play(k, 8);
  assert.ok(r.effects.includes(fx));
  // The beam's root is still at the nose, not left behind where it was fired.
  const now = from();
  near(now[0], x, 0.05);
  near(now[1], y, 0.05);
  assert.ok(Math.hypot(...now) < s.r * 1.5);
});

/** A fight between a ship with a charging lance and one whose weapon only charges, one frame in, and the first one's bubble. */
async function lance() {
  const { k, w } = await fighting(['veiled_crescent', 'dawnstar_battleship']), [s, other] = w.ships;
  play(k, 1);
  const { bubble, model } = k.renderer.shipView(s.id)!;
  /** How far the bubble reaches, in world units. */
  const drawn = () => bubble!.mesh.scale.x * model.root.scale.x;
  const hold = (on: boolean) => { k.keys.player = (i) => ({ ...NO_KEYS, primary: on && i === 0 }); };
  return { k, s, other, bubble: bubble!, model, drawn, hold };
}
/** The lance has been charging for a second. */
async function charged() {
  const l = await lance();
  l.hold(true);
  play(l.k, 66);
  return l;
}

test('only a ship whose lance can destroy shots has a bubble, which is hidden until it charges', async () => {
  const { k, other, bubble } = await lance();
  assert.equal(k.renderer.shipView(other.id)!.bubble, undefined, 'one that only charges has none');
  assert.equal(bubble.mesh.visible, false);
});

test('a charging lance\'s bubble grows to where it destroys shots, ahead of the ship', async () => {
  const { k, s, bubble, model, drawn, hold } = await lance(), ab = s.cfg.primary!, reach = ab.type === 'beam' ? ab.glowRadius : 0;
  hold(true);
  play(k, 6);
  const early = drawn();
  play(k, 60);
  assert.equal(bubble.mesh.visible, true);
  assert.ok(drawn() > early);
  // (The plane it is drawn on reaches a little further than the bubble.)
  near(drawn(), reach * 1.16, reach * 0.02);
  near(bubble.mesh.position.x * model.root.scale.x, s.r * 1.1, 0.01);
});

test('a cloaked ship is not given away by its charging lance, which shows again once the cloak is off', async () => {
  const { k, s, bubble, model } = await charged();
  s.cloak = 5;
  play(k, 1);
  assert.deepEqual([bubble.mesh.visible, model.charge.visible], [false, false], 'nothing gives a cloaked ship away');
  s.cloak = 0;
  play(k, 1);
  assert.equal(bubble.mesh.visible, true);
});

test('the bubble goes when the lance is let go', async () => {
  const { k, bubble, hold } = await charged();
  assert.equal(bubble.mesh.visible, true);
  hold(false);
  play(k, 2);
  assert.equal(bubble.mesh.visible, false);
});

/** Holds this ability of this ship for so many frames, with another ship ahead of it, and tells what the last one drew. */
async function fire(ship: string, slot: 'primary' | 'secondary', frames: number) {
  const { game: k } = await openGame(), r = k.renderer;
  const w = fight(k, [ship, 'formic_breaker'], 1), [s, foe] = w.ships, input = { ...NO_KEYS, [slot]: true };
  Object.assign(foe, { x: s.x + 250, y: s.y });
  s.vx = s.vy = 0;
  s.angle = radians(0);
  s.energy = s.cfg.energy.max;
  k.keys.player = (h: number) => (h === 0 ? input : NO_KEYS);
  k.setRendering(false);
  for (let i = 0; i < frames - 1; i++) { foe.vx = foe.vy = 0; k.tick(1 / 60); }
  k.setRendering(true);
  const before = r.effects.length;
  k.tick(1 / 60);
  const view = r.shipView(s.id)!, effects = r.effects.length - before;
  r.updateEffects(5);
  return { effects: effects > 0 && r.effects.length === 0, held: view.held.group.visible, chain: view.chain.mesh.visible };
}

// One ship per kind of path: straight laser, lightning, tendril, sweep.
for (const ship of ['ragnarok_ark', 'psion_arbiter', 'mire_leech', 'umbral_weaver']) {
  test(`a ${ship}'s beam is drawn as it fires, and cleared later`, async () => assert.equal((await fire(ship, 'primary', 3)).effects, true));
}
for (const [ship, slot] of [['dominion_wedge', 'secondary'], ['stasis_warden', 'secondary'], ['zealot_lantern', 'secondary'], ['concord_explorer', 'primary']] as const) {
  test(`a ${ship}'s held beam is drawn while it is held`, async () => assert.equal((await fire(ship, slot, 10)).held, true));
}
test('a scrap_krusha\'s cable is drawn', async () => assert.equal((await fire('scrap_krusha', 'secondary', 40)).chain, true));

test('the light wall that a ship lays as it flies is drawn', async () => {
  const { k, w, r } = await fighting(['grid_lightjet', 'formic_breaker'], 1);
  k.keys.player = (h: number) => (h === 0 ? { ...NO_KEYS, secondary: true, thrust: true } : NO_KEYS);
  play(k, 41);
  assert.ok(w.walls.length > 0 && w.walls.every((wall) => r.views.has(wall.id)), 'the light wall');
});

/** A fight about a central body of this kind, drawn for a frame. */
async function about(kind: 'planet' | 'star' | 'blackHole') {
  const { game: k } = await openGame();
  // The first match seed that rolls this kind of central body.
  let seed = 1;
  do k.startMatch({ ships: ['red_marlin', 'tomb_scythe'], humans: [true, true], seed }); while (k.world!.theme.centralBody.kind !== kind && seed++ < 500);
  const w = k.world!;
  assert.equal(w.theme.centralBody.kind, kind);
  k.setRendering(true);
  k.tick(1 / 60);
  return { w, r: k.renderer };
}

for (const [kind, look, hazards] of [['planet', 'no look of its own, and no hazard', []], ['star', 'a look of its own, and flares', ['flare']], ['blackHole', 'a look of its own, and jets', ['jets']]] as const) {
  const fought = shared(() => about(kind));
  test(`a ${kind} has ${look}`, async () => {
    const { w, r } = await fought();
    assert.equal(!!r.centralBody!.look, kind !== 'planet');
    assert.deepEqual(w.hazards.map((h) => h.type), hazards);
  });

  if (hazards.length) test(`the ${hazards[0]} of a ${kind} is drawn calm, as a warning and firing, and points where it will go`, async () => {
    const { w, r } = await fought(), [h] = w.hazards, { u } = r.views.get(h.id) as unknown as { u: ShaderMaterial['uniforms'] };
    for (const [i, phase] of (['calm', 'warning', 'firing'] as const).entries()) {
      Object.assign(h, { phase, t: 2, duration: 2, front: w.centralBody.r + 100, angle: i });
      r.render(w, 1 / 60);
      assert.equal(u.phase.value, i, phase);
      assert.equal(r.views.get(h.id)!.obj.rotation.z, i, 'it points where the hazard will go');
    }
  });
}

test('a flak shell bursts into a cloud that is there while it hangs, and goes when it goes', async () => {
  const { k, w, r } = await fighting(['bastion_carrier', 'red_marlin']), [s, foe] = w.ships;
  play(k, 300); // (well into the match)
  Object.assign(foe, { x: s.x + 1500, y: s.y }); // so every shell lasts its whole life
  use(w, s, 'primary');
  for (let i = 0; i < 40 && !w.zones.length; i++) k.tick(1 / 60);
  k.tick(1 / 60);
  const clouds = [...w.zones];
  assert.equal(clouds.length, 6, 'the whole ring burst');
  for (const z of clouds) {
    const parts = (r.views.get(z.id) as unknown as { obj: Object3D }).obj.children as Mesh<never, ShaderMaterial>[];
    assert.equal(z.look, 'flak');
    assert.deepEqual(parts.map((p) => p.material.type), ['ShaderMaterial', 'ShaderMaterial'], 'smoke and fire');
    const age = z.duration - z.t - (1 - k.stepShare) * w.dt; // (as drawn, between the last two steps)
    for (const p of parts) near(p.material.uniforms.time.value, age, 1e-5, 'posed by its own age, not the match clock');
    assert.ok(Math.min(...parts.map((p) => p.renderOrder)) < r.particles.renderOrder, 'the smoke goes down before the sparks, so it never dims them');
  }
  play(k, Math.ceil((clouds[0].duration + 0.3) * 60));
  assert.deepEqual([w.zones.length, clouds.filter((z) => r.views.has(z.id)).length], [0, 0]);
});

/** A Bastion Carrier has just fired its ring of flak shells, with this look in place of their own if given. */
async function flakFired(look?: string) {
  const { game: k } = await openGame(), r = k.renderer;
  const w = fight(k, ['bastion_carrier', 'red_marlin']);
  if (look) Object.assign(w.ships[0].cfg.primary!, { look });
  w.useAbility(w.ships[0], 'primary');
  k.tick(1 / 60);
  return { w, r, size: (id: number) => r.views.get(id)!.obj.scale.x };
}

test('a flak shell is drawn at half the size it hits at', async () => {
  const { w, size } = await flakFired();
  assert.deepEqual(w.projectiles.map((p) => [p.r, size(p.id)]), Array.from({ length: 6 }, () => [14, 7]));
});

// A mine throbs by 15% around its size: 7 for the shell, 14 for the full shot.
test('a flak shell that a mod makes look like a mine is drawn at half its size too', async () => {
  const { w, size } = await flakFired('mine');
  near(size(w.projectiles[0].id), 7, 1.1);
});

test('a full-size shot that takes the id of a flak shell gets a view of its own, at its full size', async () => {
  const { w, r, size } = await flakFired('mine'), [shell] = w.projectiles, before = r.views.get(shell.id);
  // As after an online resync: the same id is now a shot that isn't a flak shell.
  shell.flak = null;
  w.loads++;
  r.render(w, 0);
  near(size(shell.id), 14, 2.2);
  assert.notEqual(r.views.get(shell.id), before); // a mine resizes itself, so ask for the new view too
});

/** Each ship's start ring after `seconds` of a fresh duel: whether it shows, how far through it is, and the plain ring it ends on. */
function startRings(k: Game, seconds: number, setup: () => void = () => {}, humans = [true, true]) {
  k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans, seed: 5 });
  k.setRendering(true);
  setup();
  play(k, Math.round(seconds * 60));
  return k.world!.ships.map((s) => {
    const { highlight, model } = k.renderer.shipView(s.id)!;
    if (!highlight) return null;
    const { mesh } = highlight, u = mesh.material.uniforms, size = model.root.scale.x, quad = mesh.scale.x * size; // world units per quad unit
    const { innerRadius, outerRadius } = (model.ring!.geometry as RingGeometry).parameters;
    return { visible: mesh.visible, through: u.uK.value as number, alpha: u.uAlpha.value as number, end: u.uEnd.value * quad, width: u.uW.value * 2 * quad, inner: innerRadius * size, outer: outerRadius * size };
  });
}
const shown = (rings: ReturnType<typeof startRings>) => rings.map((ring) => ring && ring.visible);

const barelyBegun = shared(async () => startRings((await openGame()).game, 0.1));

test('both ships show a start ring as a duel starts, at full strength and barely closed in', async () => {
  const early = await barelyBegun();
  assert.deepEqual(shown(early), [true, true], 'both ships show it as the duel starts');
  for (const ring of early) {
    assert.ok(ring!.through > 0 && ring!.through < 0.2);
    assert.equal(ring!.alpha, 1, 'at full strength');
  }
});

test('a start ring closes in to end on the plain player ring, as thick as it', async () => {
  for (const ring of await barelyBegun()) {
    near(ring!.end, (ring!.inner + ring!.outer) / 2, 5e-4, 'it ends on the middle of the plain player ring');
    near(ring!.width, ring!.outer - ring!.inner, 5e-4, 'as thick as the plain ring');
  }
});

test('the start ring fades into the plain ring near the end, and then is gone', async () => {
  const { game: k } = await openGame(), fading = startRings(k, 1.5);
  assert.deepEqual(shown(fading), [true, true]);
  for (const ring of fading) assert.ok(ring!.alpha < 0.5, 'fading into the plain ring near the end');
  assert.deepEqual(shown(startRings(k, 2)), [false, false], 'gone once it is over');
});

test('a longer start ring setting keeps the ring up longer', async () => {
  const { game: k } = await openGame(), { render } = k.config.game;
  const longer = startRings(k, 1.5, () => { render.startHighlightSeconds = 3; });
  assert.deepEqual(shown(longer), [true, true]);
  near(longer[0]!.through, 0.5, 0.05);
});

test('a start ring setting of 0 turns it off', async () => {
  const { game: k } = await openGame(), { render } = k.config.game;
  assert.deepEqual(startRings(k, 0.1, () => { render.startHighlightSeconds = 0; }), [null, null]);
});

test('without player rings there is no start ring', async () => {
  const { game: k } = await openGame(), { render } = k.config.game;
  assert.deepEqual(startRings(k, 0.1, () => { render.startHighlightSeconds = 1.6; render.showPlayerRings = false; }), [null, null]);
});

test('a cloaked ship is not given away by a start ring', async () => {
  const { game: k } = await openGame();
  assert.deepEqual(shown(startRings(k, 0.1, () => { k.world!.ships[0].cloak = 5; })), [false, true]);
});

/** Which ships have a start ring at all, a few frames on. */
function ringed(k: Game): boolean[] {
  k.setRendering(true);
  play(k, 6);
  return k.world!.ships.map((s) => !!k.renderer.shipView(s.id)!.highlight);
}

test('the menu\'s demo has no start rings', async () => {
  const { game: k } = await openGame();
  assert.deepEqual(ringed(k), [false, false]);
});

test('the start ring is on the ships that people fly, not on the computer\'s', async () => {
  const { game: k } = await openGame(), of = (...humans: boolean[]) => shown(startRings(k, 0.1, undefined, humans));
  assert.deepEqual([of(true, false), of(false, true), of(false, false)], [[true, null], [null, true], [null, null]]);
});

test('a target to practise on has no start ring', async () => {
  const { game: k } = await openGame();
  k.setHuman(0, true);
  k.setTarget();
  k.startMatch();
  assert.ok(k.practice.on);
  assert.deepEqual(ringed(k), [true, false]);
});

/** The battle of the flagship, in a new campaign with a well-equipped fleet, flown by the player or by the crew. `escorts`: how many come along. */
function attackFlagship(k: Game, crewFlies = false, escorts?: number): void {
  k.setMode('campaign');
  k.campaign.startNew(7);
  wellEquipped(k.campaign.run!);
  k.campaign.run!.state.ark = { ...k.campaign.run!.state.flagship };
  if (escorts !== undefined) k.campaign.run!.state.escorts.length = escorts;
  k.campaign.onMap((c) => c.attackFlagship(), crewFlies);
}
/** Which ships of the flagship's battle have a start ring to be seen. */
function pointedOut(k: Game, crewFlies: boolean): boolean[] {
  attackFlagship(k, crewFlies);
  k.setRendering(true);
  play(k, 6);
  return k.world!.ships.map((s) => !!k.renderer.shipView(s.id)!.highlight?.mesh.visible);
}

test('in a battle of a campaign only the ship that the player flies has a start ring, with a new renderer too', async () => {
  const { game: k } = await openGame(), first = [true, false, false, false, false, false];
  assert.deepEqual(pointedOut(k, false), first);
  k.changeSetting('detail', 'low'); // (a new renderer)
  play(k, 1);
  assert.deepEqual(k.world!.ships.map((s) => !!k.renderer.shipView(s.id)!.highlight), first);
});

/** A battle that the crew flies, just begun, in which only the player's own strike can destroy a ship. */
async function watching() {
  const p = await openGame({ countdown: true }), { game: k } = p;
  attackFlagship(k);
  k.setRendering(true);
  k.startsIn = 0;
  const { ships } = k.world!, view = (i: number) => k.renderer.shipView(ships[i].id)!;
  for (const s of ships) s.invuln = 999;
  play(k, 2);
  return { p, k, view };
}
/**
 * The player has lost their ship in that battle and taken over another from the crew (`mine`), and its countdown has
 * begun. `before`: what the crew's ships had to point them out until then.
 */
const takenOver = shared(async () => {
  const battle = await watching(), { p, k, view } = battle;
  const before = [1, 2].flatMap((i) => [view(i).highlight, view(i).ownRing, view(i).arrow]);
  p.strike(0);
  for (let i = 0; i < 600 && !(k.startsIn > 0); i++) play(k, 1);
  play(k, 6);
  const [mine] = k.playersHere();
  assert.ok(mine > 0 && k.world!.ships[mine].side === 0);
  return { ...battle, mine, before };
});

test('the crew\'s ships have no rings, until the player takes one over: that one gets their rings, its arrow and a ring that closes in', async () => {
  const { view, mine, before } = await takenOver();
  assert.deepEqual(before, Array(6).fill(undefined));
  assert.ok(view(mine).highlight!.mesh.visible && view(mine).ownRing && view(mine).arrow);
  assert.ok(!view(3 - mine).ownRing, 'and the other of the crew\'s has none');
});

// (The last of the two: it winds the battle back.)
test('in a replay, a ship that was taken over has the player\'s ring only from when it was', async () => {
  const { k, view, mine } = await takenOver();
  k.showHands(0);
  play(k, 1);
  assert.deepEqual([[...k.renderer.ownSeats], view(mine).ownRing!.mesh.visible, view(mine).highlight!.mesh.visible], [[0], false, false]);
  k.showHands(Infinity);
  play(k, 1);
  assert.deepEqual([[...k.renderer.ownSeats], view(mine).ownRing!.mesh.visible], [[mine], true]);
});

/** Whether a number of the countdown, on the screen, is a 3 as it comes out of a ship. */
const launches3 = (html: string) => / launched [^"]*">3</.test(html);

/** A battle of a campaign, 48 frames into its countdown. `pulses`: how bright the player's bright ring was in each. */
async function countingDown() {
  const p = await openGame({ countdown: true }), { game: k } = p;
  attackFlagship(k, false, 2); // (both escorts in the fight from the start)
  k.setRendering(true);
  const ring = () => { const { mesh } = k.renderer.shipView(k.world!.ships[0].id)!.highlight!; return { shown: mesh.visible, through: mesh.material.uniforms.uK.value as number }; };
  const pulse = () => k.renderer.shipView(k.world!.ships[0].id)!.ownRing!.mesh.material.uniforms.opacity.value as number, pulses: number[] = [];
  for (let i = 0; i < 48; i++) { play(k, 1); pulses.push(pulse()); }
  return { p, k, ring, pulse, pulses };
}
const battleCountingDown = shared(countingDown);

test('while a battle of a campaign counts down, the bright ring pulses and the numbers come out of the player\'s ship', async () => {
  const { p, k, pulses } = await battleCountingDown();
  assert.ok(Math.max(...pulses) - Math.min(...pulses) > 0.2, 'the bright ring pulses meanwhile');
  assert.deepEqual(k.launchSpot(0), k.renderer.shipSpots(k.world!)[0]);
  assert.ok(launches3(p.html('id="countdown"')));
});

// (The last to look at this countdown: it goes on to the fight.)
test('the start ring closes in as a battle counts down, waits in a pause, starts again after it, and is gone before the battle', async () => {
  const { k, ring } = await battleCountingDown();
  assert.ok(ring().shown);
  near(ring().through, 0.5, 0.02);
  k.togglePause();
  play(k, 60);
  near(ring().through, 0.5, 0.02);
  k.togglePause();
  play(k, 24);
  near(ring().through, 0.25, 0.02);
  play(k, 100);
  assert.deepEqual([ring().shown, k.countdown, k.world!.time], [false, '1', 0], 'gone before the fight begins');
  play(k, 90);
  assert.ok(k.world!.time > 0 && !ring().shown, 'and it does not come again');
});

// (Fighting a battle to its end takes a second, so what is seen there is looked at in one go.)
test('after a battle the bright ring does not jump as the result comes up, and the start ring shows in the replay and in a duel', async (t) => {
  const { k, ring, pulse } = await countingDown();
  play(k, 190);
  k.world!.ships.forEach((s, i) => { if (i > 2) { s.shield = 0; k.world!.damageShip(s, 999); } });
  for (let i = 0, last = pulse(); i < 400 && k.state !== 'over'; i++, last = pulse()) {
    play(k, 1);
    near(pulse(), last, 0.02);
  }
  assert.equal(k.state, 'over');
  // A slow device: on this clock a replay of the fight's end takes more than a frame to get ready.
  let clock = performance.now();
  t.mock.method(performance, 'now', () => clock += 1000);
  const before = pulse(), { match } = k.config.game, { replaySeconds } = match;
  match.replaySeconds = -match.endDelay; // (from the very end)
  k.watchReplay();
  play(k, 1);
  assert.notEqual(k.overlay, 'replay');
  near(pulse(), before, 0.02, 'while the replay gets ready');
  t.mock.restoreAll();
  k.endReplay();
  match.replaySeconds = replaySeconds;
  k.watchReplay();
  for (let i = 0; i < 400 && k.overlay !== 'replay'; i++) { play(k, 1); await new Promise((done) => { setImmediate(done); }); }
  play(k, 6);
  assert.ok(ring().shown, 'a replay has no countdown');
  k.endReplay();
  assert.deepEqual(shown(startRings(k, 0.1)), [true, true], 'nor has a duel after it');
});

/** A duel against the computer, paused halfway through its start ring, and then 48 frames into the countdown that follows. */
async function countingDownAfterPause() {
  const p = await openGame({ countdown: true }), { game: k } = p;
  k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [true, false], seed: 5 });
  k.setRendering(true);
  p.down('KeyW');
  play(k, 360); // half of it counted down
  const world = k.world!, { time } = world, ring = () => k.renderer.shipView(world.ships[0].id)!.highlight!.mesh;
  assert.ok(time > 2 && world.ships[0].thrusting && !ring().visible);
  /** What the sound and the picture are told from here on. */
  const seen = { steps: 0, held: false };
  k.sound.hold = (on) => { seen.held = on; };
  const rendered = k.renderer.render.bind(k.renderer);
  k.renderer.render = (w, passed, ...rest) => { seen.steps += passed; rendered(w, passed, ...rest); };
  k.togglePause();
  play(k, 30);
  k.togglePause();
  play(k, 48);
  return { p, k, world, time, ring, seen };
}
const pausedCountdown = shared(countingDownAfterPause);

test('after a pause the world, its picture and its sound stand still while it counts down', async () => {
  const { p, world, time, seen } = await pausedCountdown();
  assert.equal(p.text('countdown'), '3');
  assert.deepEqual([world.time, seen.steps, seen.held], [time, 0, true]);
});

test('after a pause the start rings close in again', async () => {
  const { ring } = await pausedCountdown();
  assert.equal(ring().visible, true);
  near(ring().material.uniforms.uK.value as number, 0.5, 0.02);
});

// (The last to look at this countdown: it goes on to the fight.)
test('once the countdown after a pause is over, the fight, its sound and its picture go on, and the ring is gone', async () => {
  const { k, world, time, ring, seen } = await pausedCountdown();
  play(k, 140);
  assert.ok(world.time > time && seen.steps > 0);
  assert.deepEqual([seen.held, ring().visible], [false, false]);
  world.damageShip(world.ships[0], 999);
  assert.equal(k.launchSpot(0), null, 'no numbers come out of a ship that is lost');
});

test('without a countdown the rings don\'t come again after a pause: the fight goes on at once', async () => {
  const { game: k } = await openGame({ countdown: true });
  k.config.campaign.countdown = 0;
  k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [true, false], seed: 5 });
  k.setRendering(true);
  play(k, 200);
  k.togglePause();
  play(k, 5);
  k.togglePause();
  play(k, 5);
  assert.deepEqual([k.countdown, k.renderer.shipView(k.world!.ships[0].id)!.highlight!.mesh.visible], ['', false]);
});

/** A duel of two people, half a second into its countdown. `sides`: whose number is on the left and whose on the right, if each is in the colour of its player. */
async function countdownForTwo() {
  const p = await openGame({ countdown: true }), { game: k } = p;
  k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [true, true], seed: 5 });
  k.setRendering(true);
  play(k, 30);
  const sides = () => [35, 65].map((left) => [0, 1].filter((i) => { const html = p.html(`data-launch="${i}"`); return html.includes(`left-[${left}%]`) && html.includes(`--pc:${k.colors[i]}`) && launches3(html); }));
  return { k, sides };
}
const twoCountingDown = shared(countdownForTwo);

test('the numbers of a countdown for two come out of both ships', async () => {
  const { k } = await twoCountingDown(), [one, two] = k.renderer.shipSpots(k.world!);
  assert.deepEqual([k.launchSpot(0), k.launchSpot(1)], [one, two]);
  assert.ok(Math.hypot(one.x - two.x, one.y - two.y) > 100);
});

test('each number of a countdown for two is in its player\'s colour, on the side of their ship', async () => {
  const { sides } = await twoCountingDown();
  assert.deepEqual(sides(), [[0], [1]]);
});

test('both start rings close in while the numbers of a countdown count', async () => {
  const { k } = await twoCountingDown();
  assert.equal(k.world!.time, 0);
  assert.deepEqual(k.world!.ships.map((s) => k.renderer.shipView(s.id)!.highlight!.mesh.visible), [true, true]);
});

test('with player 1 on the orange team, which starts on the right, their number is on the right in every shape of window', async () => {
  const { k, sides } = await countdownForTwo();
  k.showMenu();
  k.setMode('melee');
  k.setSides('teams');
  k.addSeat('player 2');
  k.crowd.forEach((s, i) => { s.side = i ? 0 : 1; });
  for (const [width, height] of [[1400, 900], [3840, 1080], [500, 900]]) {
    Object.assign(window, { innerWidth: width, innerHeight: height });
    k.renderer.resize();
    k.showMenu();
    play(k, 1);
    k.startMatch({ seed: 5 });
    play(k, 2);
    assert.ok(k.launchSpot(0)!.x > k.launchSpot(1)!.x);
    assert.deepEqual(sides(), [[1], [0]], `each on the side of their ship at ${width} x ${height}`);
  }
});

/** A battle of a campaign, a frame after its countdown, flown by the player or by the crew. */
function battle(k: Game, crewFlies = false): void {
  attackFlagship(k, crewFlies);
  k.startsIn = 0; // (past the countdown)
  k.setRendering(true);
  play(k, 1);
}
const viewsOf = (k: Game) => k.world!.ships.map((s) => k.renderer.shipView(s.id)!);
/** How each ship's rings and gauges are drawn. */
const lookOfRings = (k: Game) => viewsOf(k).map(({ ownRing, model }) => ({ bright: !!ownRing, ring: model.ring?.material.opacity, gauges: model.gauges!.u.opacity.value }));
const PLAIN = { bright: false, ring: 0.55, gauges: 1 }, DIM = { bright: false, ring: 0.22, gauges: 0.4 };
/** The player's battle of a campaign, in which their ship and an enemy's have a power-up. */
async function inBattle() {
  const { game: k } = await openGame();
  battle(k);
  const [own, , , enemy] = viewsOf(k), [me, , , foe] = k.world!.ships;
  me.boost = { t: 9, duration: 10, what: k.config.game.powerUps.kinds[1] };
  foe.boost = { ...me.boost };
  play(k, 1);
  /** How bright the player's bright ring is. */
  const strength = () => own.ownRing!.mesh.material.uniforms.opacity.value as number;
  return { k, own, enemy, me, foe, strength };
}
const atStartOfBattle = shared(inBattle);
const radii = (mesh: { geometry: unknown }) => (mesh.geometry as RingGeometry).parameters;

test('in a battle of a campaign only the player\'s ship has a bright ring, and the others\' rings and gauges are dim', async () => {
  const { k } = await atStartOfBattle();
  assert.deepEqual(lookOfRings(k), [{ ...PLAIN, bright: true }, DIM, DIM, DIM, DIM, DIM]);
});

test('the bright ring is drawn in the player\'s colour, outside the gauges and a power-up\'s ring', async () => {
  const { k, own } = await atStartOfBattle(), glow = own.ownRing!.mesh;
  assert.ok(radii(glow).innerRadius > radii(own.boost.mesh).outerRadius, 'outside the gauges and a power-up\'s ring');
  assert.ok(glow.parent === own.obj && glow.visible, 'it is drawn');
  assert.equal(`#${glow.material.uniforms.color.value.getHexString()}`, k.colors[0]);
});

test('the player\'s ship reaches as far as its bright ring, so that a pause leaves all of it clear', async () => {
  const { own } = await atStartOfBattle();
  near(own.reach, radii(own.ownRing!.mesh).outerRadius * own.obj.scale.x, 1e-6);
});

test('the power-ups of the others are dim too', async () => {
  const { own, enemy } = await atStartOfBattle(), boosted = (view: typeof own) => view.boost.mesh.material.uniforms.opacity.value as number;
  assert.deepEqual([boosted(own), boosted(enemy)], [1, 0.4]);
});

// (From here on they play the same battle on, each in a way that the next can use.)
test('the bright ring pulses, and never goes', async () => {
  const { k, strength } = await atStartOfBattle(), seen: number[] = [];
  for (let i = 0; i < 90; i++) { play(k, 1); seen.push(strength()); }
  assert.ok(Math.min(...seen) > 0.65 && Math.max(...seen) - Math.min(...seen) > 0.2);
});

test('a cloak only makes rings and gauges fainter: the player\'s bright ring, and an enemy\'s, which flicker as ever', async () => {
  const { k, enemy, me, foe, strength } = await atStartOfBattle();
  me.cloak = foe.cloak = 5;
  const faintest = { ring: 1, gauges: 1 };
  for (let i = 0; i < 40; i++) {
    play(k, 1);
    assert.ok(strength() < 0.5, 'fainter while cloaked');
    faintest.ring = Math.min(faintest.ring, enemy.model.ring!.material.opacity);
    faintest.gauges = Math.min(faintest.gauges, enemy.model.gauges!.u.opacity.value);
    assert.ok(enemy.model.ring!.material.opacity <= 0.22 && enemy.model.gauges!.u.opacity.value < 0.3, 'a cloaked enemy is no easier to see than on any other day');
  }
  assert.ok(faintest.ring < 0.13 && faintest.gauges < 0.15, 'and flickers as it always does');
});

test('nobody is dim once the player has no ship to find', async () => {
  const { k, me, foe } = await atStartOfBattle();
  me.cloak = foe.cloak = 0;
  me.alive = false;
  play(k, 1);
  assert.deepEqual(lookOfRings(k).slice(1), Array(5).fill(PLAIN));
});

test('a battle that the crew flies points out no ship: no start ring, no bright ring, nothing dim, and nor does a duel after it', async () => {
  const { game: k } = await openGame();
  battle(k, true);
  play(k, 5);
  assert.deepEqual(viewsOf(k).map((v) => !!v.highlight?.mesh.visible), Array(6).fill(false), 'no start ring');
  assert.deepEqual(lookOfRings(k), Array(6).fill(PLAIN));
  k.quitMatch();
  assert.deepEqual(shown(startRings(k, 0.1, undefined, [true, false])), [true, null]);
  assert.deepEqual(lookOfRings(k), [PLAIN, PLAIN], 'nor in a duel');
  assert.deepEqual(shown(startRings(k, 0.1)), [true, true], 'a duel of two people has both start rings');
});

test('without player rings no ship in a battle has a ring, and none has dim gauges', async () => {
  const { game: k } = await openGame();
  k.config.game.render.showPlayerRings = false;
  battle(k);
  assert.deepEqual(lookOfRings(k), Array(6).fill({ ...PLAIN, ring: undefined }));
});

/** Everything a view is made of. */
function parts<T>(o: Object3D, of: (m: Mesh) => T): T[] {
  const found: T[] = [];
  o.traverse((x) => { const part = of(x as Mesh); if (part) found.push(part); });
  return found;
}

/** A Marlin's decoy, captured, among one rock. `load` has the renderer go over the world as after loadWorld. */
async function capturedDecoy() {
  const { k, w, r: { views } } = await fighting(['polite_disagreement', 'red_marlin'], 5), [captor, marlin] = w.ships;
  w.asteroids.length = 1; // one to keep, none in the way
  const [rock] = w.asteroids, useOf = (s: Ship, type: string) => use(w, s, s.cfg.primary?.type === type ? 'primary' : 'secondary');
  const load = () => { w.loads++; k.tick(1 / 60); }; // as loadWorld does

  Object.assign(captor, { x: marlin.x + 150, y: marlin.y });
  useOf(marlin, 'summon');
  k.tick(1 / 60);
  const [decoy] = w.drones, launched = views.get(decoy.id), rockView = views.get(rock.id);
  const lookOf = (id: number) => parts(views.get(id)!.obj, (m) => m.geometry);
  const marlinShapes = lookOf(decoy.id);
  useOf(captor, 'area');
  k.tick(1 / 60);
  assert.equal(decoy.owner, captor);
  return { k, w, views, captor, marlin, rock, decoy, launched, rockView, lookOf, marlinShapes, useOf, load };
}

test('a captured decoy keeps its look when a world is loaded, and so does a rock', async () => {
  const { views, rock, decoy, launched, rockView, load } = await capturedDecoy();
  load();
  assert.ok(launched && rockView && views.get(decoy.id) === launched && views.get(rock.id) === rockView);
});

test('two decoys of different ships that swap ids are drawn afresh, and a rock is not', async () => {
  const { k, w, views, captor, marlin, rock, decoy, rockView, lookOf, marlinShapes, useOf, load } = await capturedDecoy();
  load();
  // Another decoy, made the captor's own by hand (it launches none), and the captured one swap ids.
  captor.x += 1000;
  useOf(marlin, 'summon');
  const other = w.drones.find((d) => d.owner === marlin)!;
  other.owner = captor;
  k.tick(1 / 60);
  const before = [views.get(decoy.id), views.get(other.id)];
  [decoy.id, other.id] = [other.id, decoy.id];
  load();
  for (const d of [decoy, other]) assert.ok(!before.includes(views.get(d.id)), 'drawn afresh');
  assert.equal(views.get(rock.id), rockView);
  const now = lookOf(decoy.id);
  assert.ok(now.length === marlinShapes.length && now.every((g, i) => g === marlinShapes[i]), 'still a Marlin\'s');
});

// A plain bolt, a missile with a model, and a fighter.
/** What this ship launched has just been turned by an effector. */
async function turned(ship: string, slot: 'primary' | 'secondary') {
  const { k, w, r } = await fighting(['polite_disagreement', ship], 5), { views, root } = r, [captor, maker] = w.ships;
  w.asteroids.length = 0;
  use(w, maker, slot);
  const thing = [...w.projectiles, ...w.drones].find((e) => e.owner === maker)!;
  k.tick(1 / 60);
  const look = () => parts(views.get(thing.id)!.obj, (m) => m.material);
  const launched = look(), drawn = root.children.length;
  Object.assign(captor, { x: thing.x + 60, y: thing.y });
  use(w, captor, 'secondary');
  assert.equal(thing.owner, captor);
  r.sync(w, 0);
  return { w, r, views, root, captor, maker, thing, look, launched, drawn };
}

for (const [ship, slot] of [['talon_interceptor', 'primary'], ['talon_interceptor', 'secondary'], ['bastion_carrier', 'secondary']] as const) {
  const justTurned = shared(() => turned(ship, slot));
  test(`what a ${ship}'s ${slot} launches is recoloured in place when an effector turns it, and a resync leaves it be`, async () => {
    const { w, r, views, root, thing, look, launched, drawn } = await justTurned();
    const after = look(), view = views.get(thing.id)!;
    assert.equal(after.length, launched.length);
    assert.ok(after.some((m, i) => m !== launched[i]), 'recoloured');
    assert.deepEqual([view.obj.position.x, view.obj.position.y], [thing.x, thing.y]);
    assert.ok(root.children.includes(view.obj) && root.children.length === drawn, 'in the place of the one before');
    w.loads++; // as loadWorld does
    r.sync(w, 0);
    assert.equal(views.get(thing.id), view);
  });

  // (The last of the two: it draws the thing anew.)
  test(`what a ${ship}'s ${slot} launches, once turned, takes the colour it would have been fired in`, async () => {
    const { w, r, views, captor, maker, thing, look } = await justTurned(), after = look();
    // Drawn anew, as if the ship that launched it had fired it in this colour.
    r.dropView(thing.id, views.get(thing.id)!);
    thing.owner = maker;
    delete thing.launcher;
    maker.player = captor.player; // its exhaust is in its player's colour
    r.sync(w, 0);
    assert.ok(look().every((m, i) => m === after[i]));
  });
}

// Drones, homing shots with an exhaust of their own and without, and a mine, which has a ring instead.
for (const [ship, slot] of [['bastion_carrier', 'secondary'], ['ravager_hulk', 'secondary'], ['hive_kraken', 'secondary'], ['shard_lattice', 'secondary'],
  ['stasis_warden', 'primary'], ['hex_bloom', 'primary'], ['zealot_lantern', 'primary'], ['polite_disagreement', 'primary'], ['mire_leech', 'secondary']] as const) {
  test(`when both fly a ${ship}, what its ${slot} launches shows whose it is, and changes with its owner`, async () => {
    const { k, w, r } = await fighting([ship, ship], 5), [a, b] = w.ships, { playerColors } = k.config.game.render;
    w.asteroids.length = 0;
    use(w, a, slot);
    use(w, b, slot);
    r.sync(w, 0);
    const things = [...w.projectiles, ...w.drones], of = (s: Ship) => things.find((e) => e.owner === s)!;
    /** The hue of each part, however bright it is. */
    const hues = (id: number) => parts(r.views.get(id)!.obj, (m) => (m.material as MeshBasicMaterial | undefined)?.color.getHSL({ h: 0, s: 0, l: 0 }).h.toFixed(3));
    const hue = (player: number) => new Color(playerColors[player]).getHSL({ h: 0, s: 0, l: 0 }).h.toFixed(3);
    const mine = of(a), theirs = of(b);
    assert.ok(hues(mine.id).includes(hue(0)) && !hues(mine.id).includes(hue(1)), 'player 1\'s');
    assert.ok(hues(theirs.id).includes(hue(1)) && !hues(theirs.id).includes(hue(0)), 'player 2\'s');
    mine.owner = b; // and not its colour, which is its weapon's: the same here
    r.sync(w, 0);
    assert.deepEqual(hues(mine.id), hues(theirs.id));
  });
}

test('every light of a drone, and the exhaust of every shot that has one, takes its player\'s colour, whatever is behind it', async () => {
  const { buildDrone, buildProjectile, DRONE_TYPES } = await import('../src/props.ts'); // not at the top: it needs the page that bare-game.ts stands in for
  const lights = (build: (owner: string) => Prop) => {
    const of = (owner: string) => parts(build(owner).obj, (m) => m.material as MeshBasicMaterial);
    const other = of('#00ff00'), owned = of('#ff0000').filter((m, i) => !m.color.equals(other[i].color));
    assert.ok(owned.every((m) => m.blending === NormalBlending), 'not added to what is behind it');
    return owned.length;
  };
  const drones = { fighter: 4, leech: 4, swarmer: 2, boarder: 1, limpet: 2 };
  assert.deepEqual(Object.fromEntries(DRONE_TYPES.map((type) => [type, lights((owner) => buildDrone(type, owner))])), drones);
  const shots = { missile: 2, slug: 1, shell: 1, spit: 1, plasma: 1, knife: 1, needle: 1, caustic: 1, flame: 1, mine: 1, crystal: 0 };
  assert.deepEqual(Object.fromEntries(Object.keys(shots).map((look) => [look, lights((owner) => buildProjectile(look, '#0000ff', undefined, owner)!)])), shots);
});

test('a mine of a player the config has no colour for has a white ring, like their ship', async () => {
  const { k, w, r } = await fighting(['mire_leech', 'mire_leech'], 5);
  k.config.game.render.playerColors.length = 1;
  for (const s of w.ships) { layMines(s); use(w, s, 'secondary'); }
  r.sync(w, 0);
  const [first, second] = w.projectiles.map((p) => parts(r.views.get(p.id)!.obj, (m) => (m.material as MeshBasicMaterial | undefined)?.color));
  assert.equal(second.length, first.length, 'a ring too');
  assert.equal(second.at(-1)!.getHexString(), 'ffffff');
});

/** A limpet of the first player's, that hit a hull here. */
const limpetOn = (id: number, x: number, y: number, r = 8): Limpet => ({ id, does: ability(byId('mire_leech'), 'secondary', 'summon').limpet!, x, y, r, player: 0, hull: '#ffffff' });

/** Three limpets hold a ship, all of which came at it from one side. */
async function latched() {
  const { w, r } = await fighting(['mire_leech', 'kharr_raptor'], 5), { LIMPET, EXHAUST } = await import('../src/props.ts'), [s, t] = w.ships;
  w.asteroids.length = 0;
  for (let i = 0; i < 3; i++) {
    use(w, s, 'secondary');
    Object.assign(w.drones.at(-1)!, { x: t.x + t.r / 2, y: t.y }); // all from one side
    w.step([NO_KEYS, NO_KEYS]);
  }
  assert.equal(t.limpets?.length, 3);
  r.render(w, 0);
  const { model } = r.shipView(t.id)!, on = model.body.getObjectsByProperty('name', LIMPET);
  assert.equal(on.length, 3);
  const at = on.map((o) => o.getWorldPosition(new Vector3()));
  return { w, r, t, model, on, at, LIMPET, EXHAUST };
}
const threeLimpets = shared(latched);

test('limpets sit on the hull of the ship they hold, apart from each other, with their engines off', async () => {
  const { t, on, at, EXHAUST } = await threeLimpets();
  at.forEach((a, i) => {
    assert.ok(Math.hypot(a.x - t.x, a.y - t.y) < t.r * 2, 'on the ship');
    for (const b of at.slice(0, i)) assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > 3, 'not in a heap');
  });
  assert.ok(!on.some((o) => o.getObjectByName(EXHAUST)), 'its engine is off');
});

test('limpets turn with the ship they hold', async () => {
  const { w, r, t, on, at } = await threeLimpets();
  t.angle = radians(t.angle + Math.PI / 2);
  r.render(w, 0);
  const now = on[0].getWorldPosition(new Vector3());
  near(now.x - t.x, -(at[0].y - t.y), 3);
  near(now.y - t.y, at[0].x - t.x, 3);
});

test('limpets are hidden by the cloak of their ship, and gone from its hull once they are gone from the world', async () => {
  const { w, r, t, model, LIMPET } = await threeLimpets();
  t.cloak = 5;
  r.render(w, 0);
  assert.equal(model.body.visible, false);
  delete t.limpets; // as when a snapshot replaces the world
  r.render(w, 0);
  assert.equal(model.body.getObjectsByProperty('name', LIMPET).length, 0);
});

/** One limpet holds a small ship. `hull`: the space that the ship's solid parts take up. */
const oneLimpet = shared(async () => {
  const { w, r } = await fighting(['mire_leech', 'kharr_raptor'], 5), { LIMPET } = await import('../src/props.ts'), [, t] = w.ships;
  r.render(w, 0);
  const { model } = r.shipView(t.id)!, hull = new Box3();
  model.root.updateWorldMatrix(true, true);
  model.body.traverse((o) => { if (o instanceof Mesh && o !== model.shield && !model.flames.includes(o)) hull.expandByObject(o); });
  t.limpets = [limpetOn(1, t.r / 2, 0)];
  r.render(w, 0);
  const [on] = model.body.getObjectsByProperty('name', LIMPET);
  return { t, on, hull };
});

test('a limpet is small on a small ship', async () => {
  const { t, on } = await oneLimpet(), size = new Box3().setFromObject(on).getSize(new Vector3());
  assert.ok(size.x < t.r, `${size.x} on a ship of ${t.r}`);
});

test('a limpet sits on top of a small ship\'s hull', async () => {
  const { on, hull } = await oneLimpet(), { z } = on.getWorldPosition(new Vector3());
  assert.ok(z > 0 && z < hull.max.z, `at ${z}, the hull from ${hull.min.z} to ${hull.max.z}`);
});

test('a limpet costs little to draw', async () => {
  const { on } = await oneLimpet();
  let meshes = 0;
  on.traverse((o) => { if (o instanceof Mesh) meshes++; });
  assert.ok(meshes <= 6, `${meshes} meshes`);
});

/** A limpet that sits on a part of the hull which can move and be shot away. */
async function onAPart() {
  const { w, r } = await fighting(['mire_leech', 'variable_kestrel'], 5), { LIMPET } = await import('../src/props.ts'), [, t] = w.ships;
  t.limpets = [limpetOn(1, t.r, t.r * 0.5)];
  r.render(w, 0);
  const { model } = r.shipView(t.id)!, where = () => model.body.getObjectsByProperty('name', LIMPET)[0], part = where().parent!;
  assert.notEqual(part, model.body);
  return { w, r, t, where, part };
}

test('a limpet moves with the part of the hull it sits on, and goes to another when that is shot away', async () => {
  const { w, r, where, part } = await onAPart(), first = where();
  const before = first.getWorldPosition(new Vector3());
  part.position.x += 1;
  assert.ok(first.getWorldPosition(new Vector3()).distanceTo(before) > 1, 'moves with it');
  part.position.x -= 1;
  part.visible = false;
  r.render(w, 0);
  assert.notEqual(where().parent, part);
});

test('a limpet stays put until it turns out to have landed elsewhere', async () => {
  const { w, r, t, where } = await onAPart(), [was, seat] = [where(), where().getWorldPosition(new Vector3())];
  r.render(w, 0);
  assert.equal(where(), was, 'and stays put otherwise');
  t.limpets = [limpetOn(1, -t.r, -t.r * 0.5)];
  r.render(w, 0);
  assert.ok(where().getWorldPosition(new Vector3()).distanceTo(seat) > t.r / 2);
});

test('a limpet sits on top of the flagship\'s wide decks, not under them', async () => {
  const { game: k } = await openGame(), { LIMPET } = await import('../src/props.ts');
  attackFlagship(k, true);
  k.startsIn = 0;
  k.setRendering(true);
  play(k, 2);
  const boss = k.world!.ships.find((s) => s.flagship)!;
  boss.limpets = [limpetOn(1, -boss.r, 0)]; // from right behind it
  k.renderer.render(k.world!, 0);
  const { body, shield } = k.renderer.shipView(boss.id)!.model, [on] = body.getObjectsByProperty('name', LIMPET);
  body.updateWorldMatrix(true, true);
  const at = on.getWorldPosition(new Vector3()), hits = new Raycaster(new Vector3(at.x + 3, at.y, at.z + 1000), new Vector3(0, 0, -1)).intersectObject(body);
  const first = hits.find(({ object }) => object !== shield && !['MeshBasicMaterial', 'ShaderMaterial'].includes((object as SolidMesh).material.type))!;
  let up: Object3D | null = first.object;
  while (up && up !== on) up = up.parent;
  assert.ok(up === on, `seen from above, not under something at ${first.point.z}, it is at ${at.z}`);
});

for (const id of ['shard_lattice', 'paradox_box', 'golden_improbability']) test(`a limpet stays put on a ${id}, whose crystals or rings circle it`, async () => {
  const { LIMPET } = await import('../src/props.ts'), { w, r } = await fighting(['mire_leech', id], 5), [, t] = w.ships;
  t.limpets = [0, 1, 2, 3].map((n) => limpetOn(n, t.r * Math.cos(n * 1.6), t.r * Math.sin(n * 1.6)));
  const places = () => { r.render(w, 0); return r.shipView(t.id)!.model.body.getObjectsByProperty('name', LIMPET).map((o) => o.getWorldPosition(new Vector3())); }, before = places();
  assert.equal(before.length, 4);
  w.time += 3;
  places().forEach((p, i) => assert.ok(p.distanceTo(before[i]) < t.r / 8, `${p.distanceTo(before[i])}`));
});

test('a quick shot keeps its weapon\'s colour whoever fires it, and shows no owner', async () => {
  const { w, r } = await fighting(['torch_corvette', 'torch_corvette'], 5);
  for (const s of w.ships) use(w, s, 'primary');
  r.sync(w, 0);
  const [mine, theirs] = w.ships.map((s) => parts(r.views.get(w.projectiles.find((p) => p.owner === s)!.id)!.obj, (m) => m.material));
  assert.ok(mine.length > 0 && mine.length === theirs.length && mine.every((m, i) => m === theirs[i]));
});

test('a power-up is drawn', async () => {
  const { k, w, r } = await fighting(['red_marlin', 'kharr_raptor'], 5);
  w.powerUpTimer = 0;
  k.tick(1 / 60);
  for (let t = 0; t < 0.1; t += 0.05) r.render(w, 0.05);
  assert.ok(r.views.has(w.powerUps[0].id));
});

/** A power-up that shields has worked for a second for a ship, which had no ring round it before. */
async function boosted() {
  const { k, w, r } = await fighting(['red_marlin', 'kharr_raptor'], 5), [, s] = w.ships;
  k.tick(1 / 60);
  const draw = (seconds: number) => { for (let t = 0; t < seconds; t += 0.05) r.render(w, 0.05); };
  const { boost: { mesh: ring }, model } = r.shipView(s.id)!;
  assert.equal(ring.visible, false);
  s.boost = { what: w.game.powerUps.kinds.find((x) => x.shieldSeconds)!, t: 5, duration: 5 };
  s.shield = 5;
  draw(1);
  /** How strongly the shield's bubble is drawn (src/fx/auras.ts). */
  const bubble = () => {
    let alpha = 0;
    model.root.traverse((o) => { const u = (o as Mesh<never, ShaderMaterial>).material?.uniforms; if (o.visible && u?.uHit) alpha = u.uAlpha.value; });
    return alpha;
  };
  return { s, ring, model, draw, bubble };
}

test('a ship that a power-up works for has its ring round it, and its shield\'s bubble', async () => {
  const { ring, bubble } = await boosted();
  assert.deepEqual([ring.visible, ring.material.uniforms.opacity.value], [true, 1]);
  assert.ok(bubble() > 0.9);
});

test('round a cloaked ship, a power-up\'s ring and bubble are faint', async () => {
  const { s, ring, model, draw, bubble } = await boosted();
  s.cloak = 5;
  draw(1);
  assert.ok(ring.material.uniforms.opacity.value * 1.4 /* (as bright as its colour is made) */ <= model.ring!.material.opacity + 0.01);
  assert.ok(bubble() > 0 && bubble() < 0.3);
});

test('a rock is drawn at its presence: growing in and shrinking away', async () => {
  const { k, w } = await fighting(), [rock] = w.asteroids;
  k.tick(1 / 60);
  rock.presence = 0.25;
  k.tick(1 / 1000);
  assert.ok((rock.presence ?? 1) < 0.5);
  const health = Math.max(0, rock.hp / (rock.maxHp ?? rock.hp)), view = rockOf(k, rock.id);
  near(view.obj.scale.x / view.stretch.x, rock.r * (0.85 + 0.15 * health) * (rock.presence ?? 1), 5e-7);
});

const bigRocks = (w: NonNullable<Game['world']>) => w.asteroids.filter((a) => a.r >= w.game.asteroids.splitMinRadius);
/** A fight a frame in, with several rocks big enough to break into pieces. */
async function amongRocks() {
  const f = await fighting();
  f.k.tick(1 / 60);
  const rocks = bigRocks(f.w);
  assert.ok(rocks.length > 3);
  return { ...f, rocks };
}

test('a rock glows as it is worn down', async () => {
  const { k, w, rocks: [worn] } = await amongRocks(), heat = () => rockOf(k, worn.id).obj.material.emissiveIntensity;
  assert.equal(heat(), 0);
  w.damageAsteroid(worn, worn.hp - 1);
  play(k, 30); // the flash of the hit dies away
  assert.ok(heat() > 0.3);
});

test('a rock breaks into pieces of its own kind and colour, with loose chunks that crumble away', async () => {
  const { k, w, r, rocks } = await amongRocks();
  for (const rock of rocks) {
    const { kind, color } = rockOf(k, rock.id), before = new Set(w.asteroids.map((a) => a.id));
    w.damageAsteroid(rock, rock.hp);
    const chunks = r.rockChunks.pool.live;
    k.tick(1 / 60);
    const pieces = w.asteroids.filter((a) => !before.has(a.id) && a.presence === undefined).map((a) => rockOf(k, a.id));
    assert.deepEqual(pieces.map((p) => p.kind === kind && p.color.equals(color)), [true, true]);
    assert.ok(r.rockChunks.pool.live > chunks && r.rockChunks.batch!.visible);
  }
  play(k, 180);
  assert.equal(r.rockChunks.batch!.visible, false, 'the loose chunks crumble away');
  assert.equal(r.rockPieces.size, 0);
});

/** Five rocks, in a heap and flying fast, broken together, and one piece broken again before any frame showed it. Then the frame. */
const brokenHeap = shared(async () => {
  const { k, w, r } = await fighting();
  k.tick(1 / 60);
  const rocks = bigRocks(w).slice(0, 5);
  rocks.forEach((a, i) => Object.assign(a, { x: -1500 + i * 20, y: 700, vx: 900, vy: 0 }));
  r.render(w, 0);
  const lookOf = (id: number) => { const { kind, color } = rockOf(k, id); return `${kind} ${color.getHex()}`; };
  const looks = rocks.map((a) => lookOf(a.id));
  assert.ok(new Set(looks.map((look) => look.split(' ')[0])).size > 1, 'the rocks were of different kinds');
  const pieces = rocks.map((rock) => {
    const next = w.nextId;
    w.damageAsteroid(rock, 99);
    return w.asteroids.filter((a) => a.id >= next);
  });
  const [gone] = pieces[0].splice(0, 1);
  w.damageAsteroid(gone, 99);
  for (const p of pieces.flat()) p.x += 400; // a long time without a frame
  r.render(w, 0);
  const { pool, batch } = r.rockChunks, chunks = pool.items.slice(0, pool.live);
  return { k, pieces, lookOf, looks, pool, batch, chunks };
});

test('pieces look like the rock they came from, however long the frame', async () => {
  const { pieces, lookOf, looks } = await brokenHeap();
  assert.deepEqual(pieces.map((of) => of.map((p) => lookOf(p.id))), looks.map((look, i) => (i ? [look, look] : [look])));
});

test('a piece that is gone before it is drawn bursts into chunks all the same', async () => {
  const { chunks } = await brokenHeap();
  assert.equal(chunks.length / 14, 6);
});

test('chunks carry on the way the rock was going, the undrawn piece\'s too', async () => {
  const { chunks } = await brokenHeap();
  assert.ok(chunks.reduce((sum, c) => sum + c.vx, 0) / chunks.length > 850);
});

// (three.js lights a batch with such a map as if none of its copies were turned.)
test('chunks have no object-space normal map', async () => {
  const { batch } = await brokenHeap();
  assert.ok(!(batch!.material as SolidMesh['material']).normalMap);
});

// (The last of these: it ends the fight that they look at.)
test('a new match starts with no loose chunks', async () => {
  const { k, chunks, pool } = await brokenHeap();
  assert.ok(chunks.length > 0);
  fight(k, [k.config.ships[0].id, k.config.ships[1].id]);
  assert.equal(pool.live, 0);
});

test('only rocks burst into rock: a drone does not', async () => {
  const { k, w, r } = await fighting(['bastion_carrier', 'red_marlin']);
  k.tick(1 / 60);
  const sparks = r.pool.live;
  w.emit({ type: 'explosion', x: 0, y: 700, size: 20, color: '#88aaff', debris: true, what: 'drone' });
  r.render(w, 0);
  assert.equal(r.rockChunks.pool.live, 0);
  assert.ok(r.pool.live - sparks > 20);
});

test('the scene is still worked out after a change of rules, which makes another renderer', async () => {
  const { game: k } = await openGame(), before = k.renderer;
  k.rulesChanged();
  k.startMatch({ humans: [true, true], seed: 1 });
  k.setRendering(true);
  k.tick(1 / 60);
  assert.notEqual(k.renderer, before);
  assert.ok(k.renderer.shipView(k.world!.ships[0].id));
});

/** The arrows out of the well (src/fx/way-out.ts) of two ships at rest just above the central body that point straight out, the second flown by the computer. */
async function sinking(tweaks?: TweakFiles) {
  const { game: k } = await openGame({ tweaks });
  k.startMatch({ ships: ['dominion_wedge', 'dominion_wedge'], humans: [true, false], seed: 5 });
  k.setRendering(true);
  k.tick(1 / 60);
  const { ships } = k.world!;
  ships.forEach((s, i) => Object.assign(s, { x: (i ? -1.4 : 1.4) * k.world!.centralBody.r, y: 0, vx: 0, vy: 0, angle: i ? Math.PI : 0 }));
  /** The colour of each ship's arrow, if it shows. */
  const now = () => ships.map(({ id }) => {
    const mesh = (k.renderer.views.get(id) as unknown as { arrow?: { mesh: Mesh<never, ShaderMaterial> } }).arrow?.mesh;
    return mesh?.visible ? mesh.material.uniforms.uColor.value.getHexString() as string : null;
  });
  /** The same after a second of drawing, without time passing in the world. */
  const later = () => { for (let i = 0; i < 60; i++) k.renderer.render(k.world, 1 / 60); return now(); };
  return { k, s: ships[0], now, later };
}

const GREEN_ARROW = '4dff88';

test('a player\'s ship stuck in the well gets an arrow, and the computer\'s does not', async () => {
  const { later } = await sinking(), [turn, computer] = later();
  assert.ok(turn);
  assert.equal(computer, null, 'only for people');
});

test('the arrow turns green once the ship points the way it shows, and keeps the colour while it fades', async () => {
  const { k, s, now, later } = await sinking();
  assert.notEqual(later()[0], GREEN_ARROW);
  s.angle = fromDegrees(75);
  assert.equal(later()[0], GREEN_ARROW);
  // Climbing out fast.
  const { vx } = s;
  s.vx = 900;
  k.renderer.render(k.world, 1 / 60);
  s.vx = vx;
  assert.equal(now()[0], GREEN_ARROW);
});

test('there is no arrow while the ship is cloaked, or once it is out of the well', async () => {
  const { s, later } = await sinking();
  assert.ok(later()[0]);
  s.cloak = 1;
  assert.equal(later()[0], null, 'it would give a cloaked ship away');
  s.cloak = 0;
  assert.ok(later()[0]);
  s.x = 1200;
  assert.equal(later()[0], null);
});

test('the arrow goes at once when the picture jumps, and comes again', async () => {
  const { k, s, now, later } = await sinking();
  assert.ok(later()[0]);
  k.renderer.views.get(s.id)!.cut!();
  assert.equal(now()[0], null);
  assert.ok(later()[0]);
});

test('the arrow goes when nobody steers the ship any more', async () => {
  const { k, now, later } = await sinking();
  assert.ok(later()[0]);
  // At once, since time stands still on some screens. (A replay, too, plays while the match is over.)
  k.state = 'over';
  k.tick(0);
  assert.equal(now()[0], null);
});

test('the arrow can be turned off', async () => {
  const { k, later } = await sinking();
  assert.ok(later()[0]);
  k.changeSetting('wayOut', false);
  assert.deepEqual(later(), [null, null]);
  k.changeSetting('wayOut', true);
  assert.ok(later()[0]);
});

/** A duel a frame in, and the first ship's gauges. */
async function gauged() {
  const { k, w, r } = await fighting(['red_marlin', 'bastion_carrier'], 5), [s] = w.ships;
  k.tick(1 / 60);
  const { model } = r.shipView(s.id)!;
  return { w, r, s, model, u: model.gauges!.mesh.material.uniforms };
}

test('the gauges show each ship\'s crew and energy', async () => {
  const { w, r, s, u } = await gauged();
  const read = () => ({ crew: u.crew.value, energy: u.energy.value, opacity: u.opacity.value });
  assert.deepEqual(read(), { crew: 1, energy: 1, opacity: 1 });
  s.crew = s.cfg.crew / 2;
  s.energy = s.cfg.energy.max / 4;
  r.render(w, 1 / 60);
  assert.deepEqual(read(), { crew: 0.5, energy: 0.25, opacity: 1 });
});

test('a cloaked ship\'s gauges are no brighter than its ring', async () => {
  const { w, r, s, model, u } = await gauged();
  s.cloak = 1;
  for (let i = 0; i < 20; i++) {
    r.render(w, 1 / 60);
    const gauge = u.fillOpacity.value * u.opacity.value, ring = (model.ring!.material as MeshBasicMaterial).opacity;
    assert.ok(gauge <= ring + 1e-6, `${gauge}, and the ring ${ring}`);
  }
});

test('the gauges are half as thick as the player ring, the same for every ship', async () => {
  const { k, w, r } = await fighting(['red_marlin', 'bastion_carrier'], 5);
  k.tick(1 / 60);
  const [a, b] = w.ships.map((s) => {
    const { model } = r.shipView(s.id)!, width = (m: { geometry: unknown }) => { const { innerRadius, outerRadius } = (m.geometry as RingGeometry).parameters; return (outerRadius - innerRadius) * s.r; };
    near(width(model.gauges!.mesh), width(model.ring!) / 2, 1e-6);
    return width(model.gauges!.mesh);
  });
  near(a, b, 1e-6);
});

test('the gauges are there only if the player wants them', async () => {
  const { k, w, r } = await fighting(['red_marlin', 'bastion_carrier'], 5);
  const seen = () => { k.tick(1 / 60); return w.ships.map((s) => r.shipView(s.id)!.model.gauges!.mesh.visible); };
  assert.deepEqual(seen(), [true, true]);
  k.changeSetting('shipGauges', false);
  assert.deepEqual(seen(), [false, false]);
});

test('the rings that hint at gravity show at once, or not, as the player wants', async () => {
  const { k, r } = await fighting(['red_marlin', 'bastion_carrier'], 5);
  k.tick(1 / 60);
  const { gravityRings } = r.centralBody!;
  assert.ok(gravityRings.children.length > 0);
  assert.equal(gravityRings.visible, true);
  k.changeSetting('gravityRings', false);
  k.tick(1 / 60);
  assert.equal(gravityRings.visible, false);
  assert.equal(r.centralBody!.slingRing!.visible, true, 'the slingshot zone is a rule: its ring stays');
});

/** The player has asked for less detail in the middle of a paused fight. `before`: the renderer until then, and what it had. */
async function lessDetail() {
  const { k, w, r } = await fighting(['red_marlin', 'bastion_carrier'], 5);
  play(k, 5);
  k.togglePause();
  k.tick(1 / 60);
  assert.equal(r.lowPower, false);
  const before = { r, gl: r.gl, seats: [...r.ownSeats], theme: r.theme };
  k.changeSetting('detail', 'low');
  return { k, w, before };
}
const atLessDetail = shared(lessDetail);

test('another detail in a paused fight makes a new renderer at once, on the same GPU, with the same seats and theme', async () => {
  const { k, w, before } = await atLessDetail();
  assert.notEqual(k.renderer, before.r);
  assert.deepEqual([k.renderer.lowPower, k.renderer.gl === before.gl, [...k.renderer.ownSeats], k.renderer.theme === before.theme], [true, true, before.seats, true]);
  k.tick(1 / 60);
  assert.ok(w.ships.every((s) => k.renderer.shipView(s.id)!.obj.visible), 'every ship is drawn');
});

test('after a change of detail nothing else needs a new renderer, and the fight goes on as it was', async () => {
  const { k, w } = await atLessDetail(), now = k.renderer;
  k.changeSetting('detail', 'low');
  k.changeSetting('wayOut', false);
  assert.equal(k.renderer, now, 'nothing else needs a new one');
  k.togglePause();
  const { time } = w;
  play(k, 5);
  assert.deepEqual([k.world === w, w.time > time], [true, true]);
});

test('pressing an ability without the energy blinks the energy arc of a ship flown here, not the computer\'s', async () => {
  const { game: k } = await openGame(), r = k.renderer;
  k.startMatch({ ships: ['bastion_carrier', 'bastion_carrier'], humans: [true, false], seed: 5 });
  k.setRendering(true);
  k.tick(1 / 60);
  const w = k.world!, refused = () => w.ships.map((s) => r.shipView(s.id)!.model.gauges!.mesh.material.uniforms.refused.value as number);
  assert.deepEqual(refused(), [0, 0]);
  for (const s of w.ships) { s.energy = 0; w.emit({ type: 'refused', id: s.id, slot: 'primary' }); }
  r.render(w, 1 / 60);
  const [mine, computers] = refused();
  assert.ok(mine > 0.9, `${mine}`);
  assert.equal(computers, 0);
  for (let i = 0; i < 40; i++) r.render(w, 1 / 60);
  assert.deepEqual(refused(), [0, 0]);
});

test('a ship under a held beam glows until the beam is let go, then goes dark at once', async () => {
  const { k, w, r } = await fighting(['bastion_carrier', 'zealot_lantern'], 5), [a, b] = w.ships, key = k.config.controls.players[1].secondary;
  Object.assign(a, { x: -200, y: 700, vx: 0, vy: 0, angle: 0 });
  Object.assign(b, { x: 150, y: 700, vx: 0, vy: 0, angle: Math.PI });
  const level = () => r.shipView(a.id)!.hitFlash.glow.level;
  k.keys.down.add(key);
  for (let i = 0; i < 60; i++) { k.tick(1 / 60); if (i >= 30) assert.ok(level() > 0.3, `frame ${i}: ${level()}`); }
  // Let go just after a hit, when the glow would otherwise wait for the next one.
  for (let i = 0, { crew } = a; i < 30 && a.crew === crew; i++) k.tick(1 / 60);
  k.keys.down.delete(key);
  play(k, 9);
  assert.equal(level(), 0);
});

test('a local pause shows only the players\' own ships when cloaked, not the computer\'s', async () => {
  const { game: k } = await openGame();
  k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [true, false], seed: 5 });
  assert.deepEqual([...k.playersShips()], [k.world!.ships[0].id]);
});

/** A duel, a frame in, in which only the first ship has a battering ram, standing still. */
async function rammer() {
  const { game: k } = await openGame();
  const upgrade = k.config.gauntlet.upgrades.find((u) => u.fit?.ram)!, [a, b] = k.config.ships;
  k.newWorld(seated([withUpgrade(a, upgrade), b], { humans: [true, true] }), 2);
  k.setRendering(true);
  k.tick(1 / 60);
  const [s, t] = k.world!.ships, { ram } = k.renderer.shipView(s.id)!, { uHalf, uK, uAlpha } = ram!.mesh.material.uniforms;
  /** How long its flames are, a frame on. */
  const heat = () => { k.tick(1 / 60); return uK.value; };
  s.vx = s.vy = 0;
  return { k, s, t, ram: ram!, upgrade, uHalf, uK, uAlpha, heat };
}

test('a ship with a battering ram shows what it covers, round the nose of its hull, and one without shows none', async () => {
  const { k, s, t, ram, upgrade, uHalf } = await rammer();
  assert.equal(k.renderer.shipView(t.id)!.ram, undefined);
  near(uHalf.value, toRadians(upgrade.fit!.ram!.arc) / 2, 1e-9);
  assert.ok(ram.mesh.visible && ram.mesh.parent === k.renderer.shipView(s.id)!.obj, 'it is on the ship');
  assert.ok(ram.mesh.scale.x > 1.3 && ram.mesh.scale.x === ram.mesh.scale.y, 'and reaches round the hull');
});

test('the flames of a battering ram are longer the faster its ship goes, and there are none at rest', async () => {
  const { s, uAlpha, heat } = await rammer();
  assert.equal(heat(), 0);
  s.vx = 200;
  const warm = heat();
  s.vx = 400;
  assert.ok(warm > 0 && heat() > warm, 'longer flames the faster it goes');
  assert.equal(uAlpha.value, 1);
});

test('a cloaked ship is not given away by its battering ram', async () => {
  const { k, s, t, uK, uAlpha } = await rammer();
  s.vx = 400;
  k.tick(1 / 60);
  s.cloak = t.cloak = 9;
  play(k, 60);
  assert.ok(uK.value === 0 && uAlpha.value < 0.5);
});

test('a ship that is gone leaves no exhaust or sparks behind, though its engine was on or it was shut down', async () => {
  const { k, w, r } = await fighting(), [s] = w.ships;
  play(k, 1);
  const view = r.shipView(s.id)!;
  let puffs = 0;
  view.exhaust = view.shutdownSparks = () => { puffs++; };
  s.thrusting = true;
  view.update(s, w, 1 / 60);
  assert.equal(puffs, 2);
  s.alive = false;
  view.update(s, w, 1 / 60);
  assert.equal(puffs, 2);
  k.setRendering(false);
});

test('a hot exhaust is drawn as fire, which goes out', async () => {
  const { game: k } = await openGame();
  const upgrade = k.config.gauntlet.upgrades.find((u) => u.fit?.hotExhaust)!, [a, b] = k.config.ships;
  k.newWorld(seated([withUpgrade(a, upgrade), b], { humans: [true, true] }), 2);
  k.setRendering(true);
  const w = k.world!;
  for (let i = 0; i < 20; i++) w.step([{ thrust: true }]);
  k.tick(1 / 60);
  const [z] = w.zones, view = k.renderer.views.get(z.id)!;
  assert.ok(view instanceof FireView);
  const { fade } = (view.obj as Mesh<never, ShaderMaterial>).material.uniforms, lit = fade.value;
  assert.ok(lit > 0.5);
  z.t = z.duration * 0.1;
  k.tick(1 / 60);
  assert.ok(fade.value < lit / 2);
  z.t = 0;
  play(k, 3);
  assert.ok(!k.renderer.views.has(z.id));
});

test('a tear in spacetime is drawn where a pivot left it, rips open and closes', async () => {
  const { game: k } = await openGame(), plain = shipById(k.config.ships, 'starwing_brawler'), brawler = withChange(plain, plain.signature!.change);
  k.newWorld(seated([brawler, k.config.ships[0]], { humans: [true, true] }), 2);
  k.setRendering(true);
  const w = k.world!;
  w.useAbility(w.ships[0], 'secondary');
  k.tick(1 / 60);
  const [z] = w.zones, view = k.renderer.views.get(z.id)!;
  assert.ok(view instanceof TearView);
  const { open } = (view.obj as Mesh<never, ShaderMaterial>).material.uniforms, first = open.value;
  play(k, 30);
  assert.ok(first < 0.2 && open.value > 0.99, `${first}, ${open.value}`);
  z.t = TEAR_CLOSES; // as when another takes its place
  k.tick(1 / 60);
  assert.ok(open.value > 0.9, 'it starts to close from wide open');
  z.t = 0.1;
  k.tick(1 / 60);
  assert.ok(open.value < 0.4);
  play(k, 10);
  assert.ok(!k.renderer.views.has(z.id));
});

test('the way back from a fold is drawn where the ship was, its ring runs out, and it goes once it is used', async () => {
  const { game: k } = await openGame(), plain = shipById(k.config.ships, 'fold_navigator'), fold = withChange(plain, plain.signature!.change);
  k.newWorld(seated([fold, k.config.ships[0]], { humans: [true, true] }), 2);
  k.setRendering(true);
  const w = k.world!, [s] = w.ships;
  w.useAbility(s, 'secondary');
  while (s.spool) k.tick(1 / 60);
  const [z] = w.zones, view = k.renderer.views.get(z.id)!;
  assert.ok(view instanceof FoldView);
  const { left } = (view.obj as Mesh<never, ShaderMaterial>).material.uniforms, first = left.value;
  play(k, 60);
  assert.ok(first > 0.95 && Math.abs(first - left.value - 1 / 3) < 0.03, `${first}, ${left.value}`);
  s.prev = {};
  w.useAbility(s, 'secondary');
  play(k, 60);
  assert.ok(!k.renderer.views.has(z.id));
});

test('a boarding drone tows a pod for each captive, also in the colours of whoever turns it', async () => {
  const { game: k } = await openGame(), hulk = k.config.ships.find((s) => s.id === 'ravager_hulk')!;
  k.newWorld(seated([hulk, k.config.ships[0]], { humans: [true, true] }), 2);
  k.setRendering(true);
  const w = k.world!;
  w.useAbility(w.ships[0], 'secondary');
  k.tick(1 / 60);
  const [d] = w.drones, view = k.renderer.views.get(d.id) as PropView, plain = view.obj.children.length, pods = () => view.obj.children.length - plain;
  d.captives = 2;
  k.tick(1 / 60);
  assert.equal(pods(), 2);
  d.captives = 3; d.owner = w.ships[1];
  k.tick(1 / 60);
  assert.equal(pods(), 3);
  d.captives = 1; // as a snapshot may have it
  k.tick(1 / 60);
  assert.equal(pods(), 1);
});

/** A ship with a shield on both sides has raised it. `layer`: what draws it, if anything does. */
async function sideShielded() {
  const { game: k } = await openGame(), plain = shipById(k.config.ships, 'variable_kestrel'), kestrel = withChange(plain, plain.signature!.change);
  k.newWorld(seated([kestrel, k.config.ships[0]], { humans: [true, true] }), 2);
  k.setRendering(true);
  const w = k.world!, [s] = w.ships, layer = () => k.renderer.abilityFx.auras.get(s.id)?.layers.get('sideShield');
  k.tick(1 / 60);
  assert.equal(layer(), undefined);
  s.angle = 0 as typeof s.angle;
  w.useAbility(s, 'secondary');
  play(k, 30);
  const { obj, mats: [{ uniforms }] } = layer()!;
  /** Take damage, and draw a frame. */
  const hit = (damage: number) => { w.damageShip(s, damage, s.x + 5, s.y + 10); k.tick(1 / 60); };
  return { k, s, layer, obj, uniforms, hit, whole: uniforms.uAlpha.value as number };
}

test('a shield on both sides is drawn once it is raised, one half to the ship\'s left and one to its right', async () => {
  const { k, s, obj, whole } = await sideShielded();
  assert.ok(obj.visible && whole > 1);
  // The middle of each half's shape, seen from the ship: straight to its left and right.
  const ship = k.renderer.shipView(s.id)!.model.root, sides = obj.children.map((turn) => {
    const mesh = turn.children[0] as Mesh, at = new Vector3(), middle = new Vector3(), { position } = mesh.geometry.attributes;
    mesh.updateWorldMatrix(true, false);
    for (let i = 0; i < position.count; i++) middle.add(at.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld));
    ship.worldToLocal(middle.divideScalar(position.count));
    return Math.atan2(middle.y, middle.x) / Math.PI;
  });
  assert.ok(Math.abs(sides[0] - 0.5) < 0.02 && Math.abs(sides[1] + 0.5) < 0.02, sides.join());
});

test('a shield on both sides flares when it is hit, and gets fainter, as fast at any frame rate', async () => {
  const { layer, uniforms, hit, whole } = await sideShielded();
  hit(2);
  assert.ok(uniforms.uHit.value > 0.5 && uniforms.uAlpha.value < whole);
  hit(1);
  // It is as strong as it last was, times how much of it is left.
  const [now, { level }] = [uniforms.uAlpha.value, layer()!];
  assert.ok(level < 1 && now > 0 && Math.abs(now / level - uniforms.uK.value) < 1e-9);
});

test('a shield on both sides goes when it is used up', async () => {
  const { k, s, obj, hit } = await sideShielded();
  hit(2);
  hit(1);
  play(k, 60);
  assert.deepEqual([s.crew, obj.visible], [s.cfg.crew, false]);
});

/** Player 1 has lost a ship and has more to come, and the gate for the next one has just begun to open. `lost`: the ship that went. */
async function gateOpening() {
  const { game: k } = await openGame(), { ships, game: { match: { gate }, render } } = k.config;
  k.startMatch({ ships: [ships[0].id, ships[1].id], humans: [true, true], seed: 2 });
  k.startsIn = 0; // (past the countdown)
  k.newWorld(seated([ships[0], ships[1]], { humans: [true, true], reserves: [[ships[2], ships[3]], []] }), 2);
  k.setRendering(true);
  const w = k.world!, r = k.renderer;
  play(k, 1);
  const lost = w.ships[0].id;
  w.damageShip(w.ships[0], 1000);
  play(k, Math.ceil((gate.waitSeconds - gate.openSeconds + 0.1) * 60));
  const [g] = w.gates, portal = r.views.get(g.id)!.obj as Mesh<never, ShaderMaterial>;
  return { k, w, r, g, portal, uniforms: portal.material.uniforms, lost, next: ships[2], colour: render.playerColors[0] };
}

test('a player\'s next ship gets a gate in their colour, which opens', async () => {
  const { k, g, portal, uniforms, colour } = await gateOpening();
  assert.equal(`#${uniforms.uColor.value.getHexString()}`, colour);
  near(portal.position.x, g.x, 1);
  const early = uniforms.uOpen.value;
  play(k, 60);
  assert.ok(early < uniforms.uOpen.value && uniforms.uOpen.value > 0.8, `${early}, then ${uniforms.uOpen.value}`);
});

test('a next ship comes out in place of the lost one, with the player\'s arrow and no start ring, and the gate closes', async () => {
  const { k, w, r, g, next, lost } = await gateOpening();
  play(k, 90);
  const [s] = w.ships, view = r.shipView(s.id)!;
  assert.equal(s.cfg, next);
  assert.ok(view.obj.visible && view.arrow, 'drawn, and with the arrow that the player\'s ships have');
  assert.equal(r.shipView(lost), undefined);
  assert.equal(view.highlight?.mesh.visible, false);
  play(k, 60);
  assert.equal(r.views.has(g.id), false);
});

for (const kind of ['comet', 'constructor']) {
  test(`a ${kind}, which this game doesn't know, in another browser's world is refused by name`, async () => {
    const { makeView } = await import('../src/views/index.ts');
    assert.throws(() => makeView({} as never, { kind, id: 1 } as never), { message: `nothing draws a ${kind}` });
  });
}

/** What the view of each kind is built from, where it is no more than plain values: another of any of these needs another view. */
const BUILT_FROM: Record<string, object> = {
  asteroid: { r: 1 },
  well: { color: '#111111', radius: 1, r: 1 },
  zone: { look: 'fire', color: '#111111', radius: 1 },
  wall: { color: '#111111', dx: 1, dy: 1 },
  hazard: { type: 'one' },
  powerUp: { r: 1, what: { type: 'one' } },
  convoy: { x: 1, y: 1, angle: 1, length: 1 },
  transport: { r: 1, spec: { color: '#111111' } },
  part: { name: 'one', r: 1 },
  hulk: { r: 1 },
  ward: { r: 1, look: { id: 'one' } },
};
const OTHER: Record<string, unknown> = { color: '#222222', look: 'storm', type: 'two', name: 'two', what: { type: 'two' }, spec: { color: '#222222' } };
for (const [kind, of] of Object.entries(BUILT_FROM)) {
  for (const field of Object.keys(of)) {
    test(`a ${kind} with another ${field} needs another view`, async () => {
      const { builtFrom } = await import('../src/views/index.ts'), thing = { ...of, kind };
      const other = kind === 'ward' && field === 'look' ? { id: 'two' } : OTHER[field] ?? 2;
      assert.notEqual(builtFrom({ ...thing, [field]: other } as never), builtFrom(thing as never));
    });
  }
}

test('a view of a ship or a gate fits no other player\'s, nor their next ship', async () => {
  const { builtFrom } = await import('../src/views/index.ts'); // (at the top, it would be loaded before there is a page, and paint pictures after all)
  const w = duel('talon_interceptor', 'talon_interceptor').w, [s, t] = w.ships;
  assert.notEqual(builtFrom(s), builtFrom(t));
  assert.notEqual(builtFrom(s), builtFrom({ ...s, nth: 1 }));
  const gate = { id: 9, kind: 'gate', x: 0, y: 0, r: 40, t: 1 } as const;
  assert.notEqual(builtFrom({ ...gate, player: 0 }), builtFrom({ ...gate, player: 1 }));
});

/** A fight in which player 1 has two more of the third ship to come, with the first two ships' models ordered before it began (`built`). */
async function withReserves() {
  const p = await openGame(), k = p.game, { ships } = k.config, { shipYard } = k.renderer;
  /** The ships whose models are built or ordered. */
  const have = () => [...shipYard.ready, ...shipYard.waiting].map((m) => (JSON.parse(m.key) as [string])[0]).sort(), ids = (...of: number[]) => of.map((i) => ships[i].id).sort();
  k.startMatch({ ships: [ships[0].id, ships[1].id], humans: [true, true], seed: 2 });
  k.setRendering(true);
  shipYard.order([ships[0], ships[1]]);
  while (shipYard.buildNext());
  const built = shipYard.ready.map((m) => m.model);
  k.manual = false;
  k.newWorld(seated([ships[0], ships[1]], { humans: [true, true], reserves: [[ships[2], ships[2]], []] }), 2);
  k.beginPlaying();
  k.startsIn = 0; // (past the countdown)
  return { p, k, ships, shipYard, built, have, ids };
}
/** The first of the reserves has come, its model built ahead (`second`). */
async function reserveCame() {
  const f = await withReserves(), { k, ships, shipYard } = f, w = k.world!;
  play(k, 1);
  while (shipYard.buildNext());
  const second = shipYard.ready.find((m) => m.key.includes(ships[2].id))!.model;
  w.damageShip(w.ships[0], 1000);
  play(k, 60 * 3 + 10);
  return { ...f, w, second };
}

test('in a fight with more ships to come, the next one is ordered ahead, and the first ones\' models are kept', async () => {
  const { shipYard, have, ids } = await withReserves();
  assert.deepEqual(have(), ids(0, 1, 2));
  shipYard.stop();
});

test('the first ships of a fight are drawn with the models built for them ahead', async () => {
  const { k, shipYard, built } = await withReserves();
  play(k, 1);
  assert.ok(k.world!.ships.every((s) => built.includes(k.renderer.shipView(s.id)!.model)));
  shipYard.stop();
});

test('a next ship is drawn with the model built ahead for it, and the one after it is ordered, though it is the same', async () => {
  const { k, w, shipYard, second, have, ids } = await reserveCame();
  assert.equal(k.renderer.shipView(w.ships[0].id)!.model, second);
  assert.deepEqual(have(), ids(2));
  shipYard.stop();
});

test('the HUD names the next ship when it has come', async () => {
  const { p, ships, shipYard } = await reserveCame();
  assert.ok(p.text('hud').includes(ships[2].name));
  shipYard.stop();
});

/** A fight of this many ships of which some are far out of the view of the first player's camera. `pointed`: whose ships it points to. */
async function scattered(n: number, maxViewHeight?: number) {
  const { game: k } = await openGame(), { ships, game: { render: { camera } } } = k.config;
  k.startMatch({ ships: [ships[0].id, ships[1].id], humans: [true, true], seed: 2 });
  if (maxViewHeight !== undefined) camera.maxViewHeight = maxViewHeight;
  k.newWorld(seated(ships.slice(0, n), { humans: Array(n).fill(true) }), 2);
  const w = k.world!, r = k.renderer;
  r.followed = 0;
  [[-200, -850], [200, 850], [0, 50], [-500, 840]].slice(0, n).forEach(([x, y], i) => Object.assign(w.ships[i], { x, y }));
  r.updateCamera(w, 0, true);
  return { w, r, maxViewHeight: camera.maxViewHeight, pointed: () => r.outOfView(w).map((p) => p.player) };
}
/** Two kinds of power-up, both out of view: one that nobody sent, and one that somebody did. */
async function twoPowerUps() {
  const f = await scattered(4), [own, sent] = [{ name: 'own' }, { name: 'sent' }] as PowerUpKind[];
  f.w.powerUps = [{ what: own, x: 0, y: 900, r: 10 }, { what: sent, sent: true, x: 0, y: 900, r: 10 }] as PowerUp[];
  return { ...f, own, sent, shown: () => f.r.outOfView(f.w).flatMap((p) => p.what ?? []) };
}

test('the ships out of the player\'s view are pointed to', async () => {
  const { r, maxViewHeight, pointed } = await scattered(4);
  assert.equal(r.view.h, maxViewHeight);
  assert.deepEqual(pointed(), [1, 3]);
});

test('a cloaked ship out of view is not pointed to', async () => {
  const { w, pointed } = await scattered(4);
  w.ships[1].cloak = 1;
  assert.deepEqual(pointed(), [3]);
});

test('a cloaked ship that is drawn in full is pointed to', async () => {
  const { w, r, pointed } = await scattered(4);
  w.ships[1].cloak = 1;
  r.revealCloaked = new Set([w.ships[1].id]);
  assert.deepEqual(pointed(), [1, 3]);
});

test('a power-up out of view is pointed to, before the ships', async () => {
  const { w, pointed } = await scattered(4);
  w.ships[1].cloak = 1;
  w.powerUps.push({ x: 0, y: 900, r: 10 } as PowerUp);
  assert.deepEqual(pointed(), [undefined, 3]);
});

test('of two power-ups out of view, the one that somebody sent is pointed to', async () => {
  const { sent, shown } = await twoPowerUps();
  assert.deepEqual(shown(), [sent]);
});

test('with the sent power-up in view, the other one is pointed to', async () => {
  const { w, own, shown } = await twoPowerUps();
  w.powerUps[1].y = 50;
  assert.deepEqual(shown(), [own]);
});

test('a lost ship is not pointed to', async () => {
  const { w, pointed } = await scattered(4);
  w.ships[3].alive = false;
  assert.deepEqual(pointed(), [1]);
});

// Two people at one screen see everyone, and so do the players of a duel, as far as the window allows.
test('two people at one screen see everyone, however far apart', async () => {
  const { w, r, maxViewHeight } = await scattered(4);
  r.followed = null;
  r.updateCamera(w, 0, true);
  assert.ok(r.view.h > maxViewHeight);
});

test('in a duel the view grows past the limit of a crowd', async () => {
  const { r } = await scattered(2, 900);
  assert.ok(r.view.h > 1200, `${r.view.h}`);
});

test('in a duel too the way to a ship out of view is shown', async () => {
  const { r, pointed } = await scattered(2, 900);
  r.view.h = 300;
  assert.deepEqual(pointed(), [0, 1]);
});

test('a ship out of view is called by its player\'s name, or You, or its number', async () => {
  const { game: k } = await openGame(), { ships } = k.config;
  k.startMatch({ ships: [ships[0].id, ships[1].id], humans: [true, false], seed: 2 });
  k.fightNames = ['Ann', 'Bo'];
  assert.deepEqual([0, 1, 2].map((i) => k.hud.pointerName(i)), ['You', 'Bo', 'P3']);
});

/** A klaw ship with its claw at home, a frame into a fight without rocks. */
async function klawShip() {
  const { k, w, r } = await fighting(['scrap_krusha', 'zealot_lantern']);
  const [s, t] = w.ships;
  w.asteroids.length = 0;
  Object.assign(s, { x: 300, y: 900, vx: 0, vy: 0, angle: 0 });
  Object.assign(t, { x: -1500, y: -900 });
  play(k, 1);
  const { chain, model } = r.shipView(s.id)!;
  const onCrane = () => model.moving.filter((o) => !o.visible).length;
  return { k, w, r, s, chain, onCrane };
}
/** The claw has been out for a quarter of a second, on its way to a rock. */
async function thrown(home?: Awaited<ReturnType<typeof klawShip>>) {
  const f = home ?? await klawShip(), { k, w, r, s, chain } = f;
  const rock = w.spawnAsteroid({ x: s.x + 350, y: s.y, r: 14, vx: 0, vy: 0 });
  use(w, s, 'secondary');
  play(k, 15);
  const claw = w.projectiles[0], view = r.views.get(claw.id) as unknown as { open: number };
  const { obj } = rockOf(k, rock.id), gape = view.open, links = chain.mesh.count, tumbling = obj.quaternion.clone();
  return { ...f, rock, claw, view, obj, gape, links, tumbling };
}
/** The claw has begun to whirl the rock round the ship. `caught`: how the rock was turned as it was caught, and `pointed`: the claw. */
async function whirling() {
  const f = await thrown(), { k, r, rock, claw, obj } = f;
  while (!rock.held) k.tick(1 / 60);
  k.tick(1 / 60);
  const clawView = r.views.get(claw.id)!.obj as SolidMesh, caught = obj.quaternion.clone(), pointed = clawView.rotation.z;
  play(k, 10);
  while (!claw.whirl) k.tick(1 / 60);
  return { ...f, clawView, caught, pointed };
}

test('a klaw goes out on its chain, which gets longer, and its jaws leave the crane', async () => {
  const home = await klawShip();
  assert.deepEqual([home.chain.mesh.visible, home.onCrane()], [false, 0]);
  const { k, rock, claw, chain, onCrane, links } = await thrown(home);
  assert.deepEqual([chain.mesh.visible, onCrane()], [true, 1]);
  while (!rock.held) k.tick(1 / 60);
  assert.ok(chain.mesh.count > links, 'a longer chain');
  assert.equal(rock.held.by, claw.id);
});

test('a klaw shuts its jaws on the rock it catches, which tumbled until then', async () => {
  const { k, rock, obj, view, gape, tumbling } = await thrown();
  while (!rock.held) k.tick(1 / 60);
  assert.ok(obj.quaternion.angleTo(tumbling) > 0.02);
  play(k, 11);
  assert.ok(view.open < gape - 0.2, 'shut on the rock');
});

test('a klaw whirls its catch round the ship, and the rock turns only as the claw does', async () => {
  const { k, claw, chain, onCrane, obj: { quaternion }, clawView, caught, pointed } = await whirling();
  assert.ok(quaternion.angleTo(caught) < 0.01, 'the rock no longer tumbles');
  play(k, 45);
  const turned = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), clawView.rotation.z - pointed);
  assert.ok(quaternion.angleTo(turned.multiply(caught)) < 0.01, 'and turns only as the claw does');
  assert.ok(quaternion.angleTo(caught) > 1);
  play(k, 45);
  assert.deepEqual([!!claw.whirl, chain.mesh.visible, onCrane()], [true, true, 1], 'whirling its catch round the ship');
});

test('a whirled rock\'s splinters stay at the ship, and at the end the klaw is back on the crane', async () => {
  const { k, r, s, rock, claw, chain, onCrane } = await whirling();
  while (rock.alive) k.tick(1 / 60);
  const { pool } = r.rockChunks, chunks = pool.items.slice(0, pool.live), mean = (of: 'vx' | 'vy') => chunks.reduce((sum, c) => sum + c[of], 0) / chunks.length;
  assert.ok(chunks.length && Math.hypot(mean('vx') - s.vx, mean('vy') - s.vy) < 60, 'and are not flung on round the circle');
  play(k, 60);
  assert.deepEqual([claw.alive, chain.mesh.visible, onCrane()], [false, false, 0]);
});

test('a mine turns slowly', async () => {
  const { w, r } = await fighting(['scrap_krusha', 'mire_leech']);
  layMines(w.ships[1]);
  use(w, w.ships[1], 'secondary');
  const [mine] = w.projectiles;
  r.render(w, 0);
  const { obj } = r.views.get(mine.id)!, before = obj.rotation.z;
  r.render(w, 0.1);
  near(obj.rotation.z - before, 0.2, 1e-9);
});

test('a rock that is let go and caught again, by a claw that has turned meanwhile, does not snap round to it', async () => {
  const { k, w, r } = await fighting(['scrap_krusha', 'mire_leech']);
  use(w, w.ships[0], 'secondary');
  const claw = w.projectiles.find((p) => p.tether)! as { id: number; angle: number }, rock = w.asteroids[0], held = { by: claw.id, side: 0, x: 0, y: 0 };
  rock.held = held;
  r.render(w, 0);
  delete rock.held;
  r.render(w, 0);
  const { quaternion } = rockOf(k, rock.id).obj, was = quaternion.clone();
  claw.angle += 2;
  rock.held = held;
  r.render(w, 0);
  assert.ok(quaternion.angleTo(was) < 1e-6);
});

test('a klaw shuts its jaws on a power-up', async () => {
  const { k, w, r } = await fighting(['scrap_krusha', 'zealot_lantern']), [s, t] = w.ships;
  w.asteroids.length = 0;
  Object.assign(s, { x: 300, y: 900, vx: 0, vy: 0, angle: 0 });
  Object.assign(t, { x: -1500, y: -900 });
  const p = spawnPowerUp(w)!;
  Object.assign(p, { presence: undefined, x: s.x + 450, y: s.y, vx: 0, vy: 0 });
  use(w, s, 'secondary');
  while (!p.held) k.tick(1 / 60);
  play(k, 12);
  assert.ok(p.held);
  near((r.views.get(w.projectiles[0].id) as unknown as { open: number }).open, 0.12, 0.03); // not shut as far as when it comes home empty
});

/** Whether something solid of this hull is drawn at (x, y), seen from above. */
function covers(hull: Object3D, x: number, y: number): boolean {
  hull.updateWorldMatrix(true, true);
  return new Raycaster(new Vector3(x, y, 1000), new Vector3(0, 0, -1)).intersectObject(hull).some(({ object }) => ((object as Mesh).material as MeshBasicMaterial).blending === NormalBlending);
}

test('a held beam is drawn up to the hull it burns, not to the edge of the circle it counts as', async () => {
  const { w, r } = await fighting(['concord_explorer', 'dominion_wedge']), [s, t] = w.ships;
  /** Where the beam is drawn to end, fired at the Wedge's flank. */
  const end = (shield = 0) => {
    Object.assign(s, { x: 700, y: 540, vx: 0, vy: 0, angle: 0, energy: 25 });
    Object.assign(t, { x: 940, y: 540, vx: 0, vy: 0, angle: Math.PI / 2, shield });
    w.step([{ primary: true }]);
    for (let i = 0; i < 60; i++) r.runOn(w, 1 / 60); // (the hull turns to where it is now, and the beam's end follows)
    const beam = r.shipView(s.id)!.held;
    return beam.group.localToWorld(beam.tip.position.clone());
  };
  const tip = end(), { hull } = r.shipView(t.id)!;
  assert.ok(t.x - tip.x < t.r * 0.7, `${t.x - tip.x} short of the middle`);
  assert.ok(covers(hull, tip.x + 1, tip.y) && !covers(hull, tip.x - 1, tip.y));
  near(end(3).x, t.x - t.r, 1, 'a shield stops it at its bubble');
});

for (const what of ['hit', 'deflect', 'impact'] as const) test(`an instant beam and its sparks reach the hull it strikes: ${what}`, async () => {
  const { w, r } = await fighting(['ragnarok_ark', 'dominion_wedge']), [s, t] = w.ships;
  Object.assign(s, { x: 700, y: 540, vx: 0, vy: 0, angle: 0 });
  Object.assign(t, { x: 940, y: 540, vx: 0, vy: 0, angle: Math.PI / 2 });
  r.runOn(w, 1 / 60);
  const sparks: number[] = [], spawn = r.spawnParticles.bind(r);
  r.spawnParticles = (x, ...rest) => { sparks.push(x); spawn(x, ...rest); };
  if (what === 'deflect') t.invuln = 9;
  use(w, s, 'primary');
  const events = w.drainEvents().filter((e) => e.type === 'beam' || e.type === 'hit' || e.type === 'deflect');
  // (A decoy is struck with an 'impact', which carries the same.)
  if (what === 'impact') for (const e of events) if (e.type === 'hit') Object.assign(e, { type: 'impact', color: '#ffffff' });
  assert.deepEqual(events.map((e) => e.type).sort(), ['beam', what].sort());
  r.handleEvents(events, w);
  const { obj } = r.effects.at(-1)!, tip = obj.localToWorld(obj.children.at(-1)!.position.clone()), { hull } = r.shipView(t.id)!;
  assert.ok(covers(hull, tip.x + 1, tip.y) && !covers(hull, tip.x - 1, tip.y), `ends at ${tip.x}`);
  assert.equal(sparks.filter((x) => Math.abs(x - tip.x) < 0.1).length, 2, `${sparks}`);
});

test('a beam is drawn to where its target was when it fired, though that has jumped away since', async () => {
  const { w, r } = await fighting(['ragnarok_ark', 'chrome_raider']), [s, t] = w.ships;
  Object.assign(s, { x: 500, y: 540, vx: 0, vy: 0, angle: 0 });
  Object.assign(t, { x: 740, y: 540, vx: 0, vy: 0 });
  r.runOn(w, 1 / 60);
  use(w, s, 'primary');
  const events = w.drainEvents(), beam = events.find((e) => e.type === 'beam')!, hit = events.find((e) => e.type === 'hit')!;
  const before = r.beamLength(beam);
  t.x = 2000;
  assert.equal(r.beamLength(beam), before);
  assert.equal(r.beamLength(hit.by!.beam!), before, 'and its sparks are there too');
  assert.ok(before < 240);
});

test('a decoy is met at its hull, and a mine, whose ring is no hull, at its edge', async () => {
  const { w, r } = await fighting(['ragnarok_ark', 'dominion_wedge']), [, t] = w.ships;
  const decoy = { ...w.drones[0], id: 5001, kind: 'drone', type: 'decoy', x: 900, y: 900, r: t.r, angle: Math.PI / 2, owner: t, alive: true, vx: 0, vy: 0, color: '#ffffff' } as unknown as Drone;
  const mine = { id: 5002, kind: 'projectile', look: 'mine', x: 900, y: 1100, r: 10, angle: 0, owner: t, alive: true, vx: 0, vy: 0, color: '#ffffff' } as unknown as Projectile;
  w.drones.push(decoy); w.projectiles.push(mine);
  r.sync(w, 0);
  const reach = r.toHull(5001, 700, 900, 0, 200 - t.r);
  assert.ok(reach > 200 - t.r * 0.7 && reach < 200, `${reach}`);
  assert.equal(r.toHull(5002, 700, 1100, 0, 190), 190);
});

/** A rock ahead of where a beam starts, and how far the beam gets (`reach`). */
async function rockInTheWay() {
  const { w, r } = await fighting(['ragnarok_ark', 'dominion_wedge']), [s] = w.ships;
  const rock = w.spawnAsteroid({ x: 900, y: 900, vx: 0, vy: 0, r: 40 });
  r.runOn(w, 1 / 60);
  return { w, r, s, rock, reach: r.toHull(rock.id, 700, 900, 0, 160) };
}

test('a beam is drawn up to the hull of a rock', async () => {
  const { r, rock, reach } = await rockInTheWay(), { hull } = r.views.get(rock.id) as AsteroidView;
  assert.ok(reach > 150 && reach < 200, `${reach}`);
  assert.ok(covers(hull, 700 + reach + 1, 900) && !covers(hull, 700 + reach - 1, 900));
});

test('a beam reaches a rock across the edge of the arena', async () => {
  const { w, r, rock, reach } = await rockInTheWay(), { width } = w.arena;
  rock.x = -width / 2 + 100;
  r.runOn(w, 0);
  near(r.toHull(rock.id, width / 2 - 100, 900, 0, 160), reach, 0.01, 'across the edge');
});

test('a beam on something that is gone, or on nothing, ends where it did', async () => {
  const { r, s } = await rockInTheWay();
  assert.equal(r.toHull(987654, s.x, s.y, 0, 123), 123);
  assert.equal(r.toHull(null, s.x, s.y, 0, 123), 123);
});

test('pieces of a broken rock look the same after the player changes how finely to draw', async () => {
  const { game } = await openGame();
  game.setRendering(true);
  game.startMatch({ seed: 3 });
  game.tick(1 / 60);
  const w = game.world!, whole = new Set(w.asteroids.map((a) => a.id));
  for (const a of w.asteroids.slice(0, 4)) w.damageAsteroid(a, 9999);
  for (let i = 0; i < 5; i++) game.tick(1 / 60);
  const looks = () => w.asteroids.map((a) => { const v = game.renderer.views.get(a.id) as AsteroidView; return [a.id, v.kind, v.color.getHex()]; });
  const before = looks();
  assert.ok(w.asteroids.filter((a) => !whole.has(a.id)).length >= 4);
  game.togglePause();
  for (const detail of ['low', 'high'] as const) {
    game.changeSetting('detail', detail);
    game.tick(1 / 60);
    assert.deepEqual(looks(), before);
  }
});

/** A convoy of one transport, a second after its way opened. `before`: how much was in the scene before that. */
async function convoy() {
  const { game: k } = await openGame(), { ships, missions: { convoys: spec } } = k.config;
  k.newWorld(seated(ships.slice(0, 2), { humans: [true, true], sides: [0, 1] }), 2, { convoy: { side: 1, count: 1, spec: { ...spec, first: 0 } } });
  k.state = 'playing';
  k.setRendering(true);
  const w = k.world!, [c] = w.convoys, before = k.renderer.scene.children.length;
  for (const s of w.ships) s.invuln = 999;
  play(k, 60);
  const [t] = w.transports, way = k.renderer.views.get(c.id)!, ship = k.renderer.views.get(t.id)!;
  assert.ok(way && ship);
  return { k, w, c, t, way, ship, bar: ship.obj.children.at(-1)!, before };
}

// (No wider than those: the arena's other copies are only drawn where it is.)
test('a convoy\'s way is drawn from gate to gate, and once no more come only its arrows and the far gate show', async () => {
  const { c, way } = await convoy();
  const box = new Box3().setFromObject(way.obj), long = box.max.x - box.min.x;
  assert.ok(long > c.length && long < c.length + 1000, `${long}`);
  assert.ok(box.max.y - box.min.y < 600);
  assert.equal(way.obj.children[0].children.filter((o) => o.visible).length, 2);
});

test('a transport\'s bar shows what is left of it', async () => {
  const { w, t, ship, bar } = await convoy();
  t.hp = t.maxHp / 2;
  ship.update(t, w, 0);
  near(bar.scale.x, 0.5, 0.01, 'the bar');
});

test('a destroyed transport is gone from the scene, its bar is freed, and nothing piles up', async () => {
  const { k, w, t, bar, before } = await convoy();
  let freed = 0;
  (bar as Mesh<BufferGeometry>).geometry.addEventListener('dispose', () => freed++);
  damageTransport(w, t, 999);
  play(k, 3);
  assert.deepEqual([k.renderer.views.has(t.id), freed], [false, 1]);
  assert.ok(w.held);
  assert.ok(k.renderer.scene.children.length <= before + 3);
});

/** A wreck to tow, a frame in. `pointed`: what the screen points to, of the wreck and your gate. */
async function wreck() {
  const { game: k } = await openGame(), { ships, missions } = k.config;
  k.newWorld(seated(ships.slice(0, 2), { humans: [true, false], sides: [0, 1] }), 2, { tug: { side: 0, spec: missions.tugs } });
  k.state = 'playing';
  k.setRendering(true);
  const w = k.world!, [h] = w.hulks, [me, other] = w.ships, pointed = () => k.renderer.outOfView(w).flatMap((p) => (p.wreck ? ['wreck'] : p.goal !== undefined ? [`gate ${p.goal}`] : []));
  for (const s of w.ships) s.invuln = 999;
  play(k, 1);
  const view = k.renderer.views.get(h.id) as HulkView, look = () => k.renderer.updateCamera(w, 1, true), gates = w.gates.map((g) => (k.renderer.views.get(g.id) as GateView).portal.mesh);
  return { k, w, h, me, other, pointed, view, look, gates };
}
/** Ship `by` has taken the wreck in tow, and the other one is further off. */
async function towed(by: 0 | 1) {
  const f = await wreck(), { k, w, h, look } = f, s = w.ships[by];
  for (const one of w.ships) Object.assign(one, { x: h.x + (one === s ? 90 : 300), y: h.y, vx: h.vx, vy: h.vy });
  play(k, 1);
  look();
  assert.equal(h.by, s.id);
  return { ...f, s };
}

test('a wreck that nobody tows has no cable, and is pointed to when it is out of view', async () => {
  const { w, h, view, gates, look, pointed } = await wreck();
  assert.deepEqual([view.cable.visible, gates.map((g) => g.visible)], [false, [true, true]]);
  for (const s of w.ships) Object.assign(s, { x: h.x, y: h.y + 1000 * -Math.sign(h.y), vx: 0, vy: 0 });
  look();
  assert.deepEqual(pointed(), ['wreck']);
  w.endTimer = 1;
  assert.deepEqual(pointed(), [], 'nor once it is decided');
});

for (const [who, by, at] of [['your ship', 0, ['gate 0']], ['the other side\'s ship', 1, []]] as const) {
  test(`when ${who} tows the wreck there is a cable between them, and ${at.length ? 'your gate is pointed to' : 'nothing is pointed to'}`, async () => {
    const { k, w, h, s, view, pointed } = await towed(by);
    assert.ok(view.cable.visible);
    assert.deepEqual(pointed(), at);
    // From the bow to the stern of the ship: no piece of it lies further out than either.
    const box = new Box3().setFromObject(view.cable);
    assert.ok(box.max.x - box.min.x < w.arena.distance(h, s) + h.r + s.r + 20);
    s.cloak = 9;
    play(k, 1);
    assert.ok(!view.cable.visible, 'it would show where a cloaked ship is');
  });
}

test('on the way out of the fight, your gate is no longer pointed to for the wreck you tow', async () => {
  const { w, h, me, pointed } = await towed(0);
  h.by = me.id;
  assert.deepEqual(pointed(), ['gate 0']);
  w.leaving = 0;
  assert.deepEqual(pointed(), []);
});

test('a wreck that is let go is pointed to only once it is out of view', async () => {
  const { h, pointed } = await towed(1);
  h.by = null;
  assert.deepEqual(pointed(), []);
  Object.assign(h, { x: h.x + 2000 });
  assert.deepEqual(pointed(), ['wreck']);
});

test('the cable of a wreck is freed with its view', async () => {
  const { view } = await towed(0);
  let freed = 0;
  view.cable.addEventListener('dispose', () => { freed++; });
  view.dispose();
  assert.equal(freed, 1);
});

test('the transport in front is pointed to while none is in view', async () => {
  const { game: k } = await openGame(), { ships, missions } = k.config;
  k.newWorld(seated(ships.slice(0, 2), { humans: [true, false], sides: [0, 1] }), 2, { convoy: { side: 1, count: 2, spec: { ...missions.convoys, first: 0, every: 2 } } });
  k.state = 'playing';
  k.setRendering(true);
  const w = k.world!, { arena } = w, [me] = w.ships, pointed = () => k.renderer.outOfView(w).filter((p) => p.transport);
  for (const s of w.ships) s.invuln = 999;
  play(k, 300);
  assert.equal(w.transports.length, 2);
  const look = (x: number, y: number) => { for (const s of w.ships) Object.assign(s, { x, y, vx: 0, vy: 0 }); k.renderer.updateCamera(w, 1, true); };
  const [first] = w.transports, away = arena.pointAt(0.5, first.y > 0 ? 0.02 : 0.98);
  look(away.x, away.y);
  const [p, ...others] = pointed();
  assert.deepEqual([p.transport, others.length], [missions.convoys.color, 0]);
  assert.equal(Math.sign(p.way.x), Math.sign(arena.dx(me, first)), 'the way to it');
  const second = w.transports[1];
  second.x = away.x; second.y = away.y;
  assert.equal(pointed().length, 0, 'one behind it is in view');
  look(first.x, first.y);
  assert.equal(pointed().length, 0);
});

/** The way out has been called for in a fight. `look` puts the camera somewhere else. */
async function wayOutCalled() {
  const { game: k } = await openGame(), { ships, campaign } = k.config;
  k.newWorld(seated(ships.slice(0, 3), { humans: [true, false, false], sides: [0, 0, 1] }), 2, { wayOut: { ...campaign.retreat, away: 2000 } });
  k.state = 'playing';
  k.setRendering(true);
  const w = k.world!, pointed = () => k.renderer.outOfView(w).filter((p) => p.wayOut !== undefined);
  for (const s of w.ships) s.invuln = 999;
  callWayOut(w, 0);
  const gate = wayOutOf(w, 0)!, portal = () => (k.renderer.views.get(gate.id) as GateView).portal.mesh.material.uniforms;
  // (The camera of a player in a crowd, which stays with their ship while others are far from it, may lose it.)
  const look = (x: number, y: number) => Object.assign(k.renderer.view, { x, y, h: 900 });
  const open = () => play(k, 60 * campaign.retreat.openSeconds + 30);
  return { w, gate, portal, look, open, pointed };
}

test('the way out of a fight is in view as it opens, and then stands open and in view', async () => {
  const { w, gate, portal, open } = await wayOutCalled();
  assert.ok(framed(w).some((f) => f.id === gate.id));
  open();
  assert.deepEqual([gate.t, portal().uOpen.value, portal().uFlare.value < 0.5], [0, 1, true]);
  assert.ok(framed(w).some((f) => f.id === gate.id), 'also once it is open');
});

test('the way out of a fight is pointed to when it is out of view, and not while it is in view', async () => {
  const { w, gate, look, open, pointed } = await wayOutCalled();
  open();
  const { x, y } = w.arena.pointFrom(gate, radians(0), 2000);
  look(x, y);
  const [p] = pointed();
  assert.ok(p.wayOut === 0 && p.way.x < 0);
  look(gate.x + 300, gate.y);
  assert.equal(pointed().length, 0);
});

const shownMeshes = (o: Object3D): number => { let n = 0; o.traverseVisible((x) => { if ((x as Mesh).isMesh) n++; }); return n; };
/** The fight with the flagship, which is behind its shield. `guarded`: how much of its port part shows. */
async function flagship() {
  const p = await openGame(), { game: k } = p;
  attackFlagship(k, true);
  k.startsIn = 0;
  k.setRendering(true);
  play(k, 2);
  const w = k.world!, boss = w.ships.find((s) => s.flagship)!, part = (name: string) => w.parts.find((o) => o.name === name)!;
  const viewOf = (id: number) => k.renderer.views.get(id)!, hull = () => shownMeshes(k.renderer.shipView(boss.id)!.hull);
  const flames = () => k.renderer.shipView(boss.id)!.model.flames.filter((f) => f.visible).length;
  const shootOff = (name: string) => damage(w, part(name), 1000, boss.x, boss.y);
  return { p, k, w, boss, part, viewOf, hull, flames, shootOff, guarded: shownMeshes(viewOf(part('port').id).obj) };
}
const shieldUp = shared(flagship);
/** The flagship's escorts are beaten, so its shield is down. */
const shieldDown = shared(async () => {
  const f = await shieldUp(), { k, w, boss } = f;
  for (const s of w.ships) if (s !== boss && s.side === boss.side) { s.shield = s.invuln = s.arriving = 0; w.fleets[boss.player] = [boss.cfg]; w.damageShip(s, 999); }
  boss.invuln = boss.arriving = 0;
  play(k, 2);
  assert.equal(boss.flagship!.phase, 2);
  k.render();
  return f;
});

test('while the flagship\'s shield is up, the HUD says to beat its escorts, and a hit on the shield does not blind anyone', async () => {
  const { p, k, w, boss, part } = await shieldUp(), port = part('port');
  assert.ok(p.text('hold-clock').startsWith('Shielded: beat its'), p.text('hold-clock'));
  damage(w, port, 1, port.x, port.y);
  k.renderer.abilityFx.handleEvents(w.events, w);
  const flare = k.renderer.abilityFx.auras.get(boss.id)!.layers.get('shield')!.mats[0].uniforms.uHit.value as number;
  assert.ok(flare > 0 && flare < 0.5, `${flare}`);
});

test('a part of the flagship shows its dashes, what has filled up and the glow in its barrel only while it aims', async () => {
  const { k, part, viewOf } = await shieldUp(), nose = part('nose');
  nose.aim = 0.5;
  play(k, 1);
  const aiming = shownMeshes(viewOf(nose.id).obj);
  nose.aim = 0; nose.rest = 5;
  play(k, 1);
  assert.equal(aiming - shownMeshes(viewOf(nose.id).obj), 3);
});

test('once the flagship\'s shield is down, the HUD says to shoot it apart, and its parts get their bars', async () => {
  const { p, part, viewOf, guarded } = await shieldDown();
  assert.equal(p.text('hold-clock'), 'Shield down: shoot it apart');
  assert.equal(shownMeshes(viewOf(part('port').id).obj) - guarded, 2, 'the bar');
});

// (The last to look at this flagship: it shoots it apart.)
test('a part of the flagship that is shot off is gone from its hull, with its flames, and so are the girders of its nose', async () => {
  const { k, w, boss, part, hull, flames, shootOff } = await shieldDown(), port = part('port'), whole = hull();
  const girders = () => k.renderer.shipView(boss.id)!.hull.getObjectByName('girders')!.visible;
  assert.equal(flames(), 3);
  damage(w, port, 1000, port.x, port.y);
  shootOff('engines');
  play(k, 2);
  assert.notEqual(hull(), whole);
  assert.ok(!k.renderer.views.has(port.id), 'with its guns and its bar');
  assert.equal(flames(), 0);
  // The girders show where the nose would float ahead of the rest, once the hangar between them is gone.
  assert.ok(!girders());
  shootOff('hangar');
  play(k, 0.1);
  assert.ok(girders(), 'the nose does not float ahead of the rest');
  shootOff('nose');
  play(k, 0.1);
  assert.ok(!girders(), 'and they go with the nose');
});

test('the flagship has a picture of its own, not that of the ship it is made from', async () => {
  const { game: k } = await openGame();
  k.setMode('campaign');
  k.campaign.startNew(7);
  const wedge = k.shipById(k.campaign.run!.rules.flagship.ship)!, asked: string[] = [], get = (k.portraits as any).get;
  (k.portraits as any).get = (key: string) => { asked.push(key); return null; };
  k.portraits.ship(wedge); k.portraits.ship(k.campaign.run!.flagship);
  (k.portraits as any).get = get;
  assert.notEqual(asked[0], asked[1]);
});

test('a ring shows how far a platform shoots that is nobody\'s, and there is none round one of a side', async () => {
  const { game: k } = await openGame(), { ships, campaign, game } = k.config, { defensePlatforms } = game.centralBody;
  const outermost = (side: number, spec: PlatformConfig) => {
    k.newWorld(seated(ships.slice(0, 2), { humans: [true, true] }), 2, { defenses: false, platforms: { side, count: 1, spec } });
    k.state = 'playing';
    k.setRendering(true);
    play(k, 1);
    const rings = (k.renderer.views.get(k.world!.platforms[0].id)!.obj.children as Mesh<BufferGeometry>[]).filter((m) => m.geometry?.type === 'RingGeometry');
    return rings.map((m) => (m.geometry as RingGeometry).parameters.outerRadius);
  };
  assert.deepEqual(outermost(NOBODY, defensePlatforms!), [defensePlatforms!.range]);
  assert.deepEqual(outermost(1, campaign.platforms), []);
});

/** A fight with two platforms of one side, which has been drawn. */
async function besidePlatforms() {
  const { game: k } = await openGame(), { ships, campaign } = k.config;
  k.newWorld(seated(ships.slice(0, 2), { humans: [true, true] }), 2, { platforms: { side: 1, count: 2, spec: campaign.platforms } });
  k.state = 'playing';
  k.setRendering(true);
  play(k, 1);
  const w = k.world!, draw = (p: Platform) => { const view = k.renderer.views.get(p.id)!; view.update(p, w, 0); return view.obj.children[0]; };
  return { k, spec: campaign.platforms, platforms: w.platforms, draw };
}
/** How far each petal of a platform's gun is swung out. */
const petals = (model: Object3D) => model.children.filter((o) => o.type === 'Group').map((o) => Math.abs(o.rotation.z));

test('a beam with an absurd reach has an aiming line of no more than 400 dashes', async () => {
  const { AimingLine } = await import('../src/fx/aiming-line.ts');
  const [dashes] = new AimingLine('#ffffff', 1e6).obj.children as Mesh<BufferGeometry>[];
  assert.equal(dashes.geometry.index!.count / 6, 400);
});

test('all of a platform turns to where it aims', async () => {
  const { platforms: [p], draw } = await besidePlatforms();
  p.angle = radians(1.25);
  assert.equal(draw(p).rotation.z, 1.25);
});

test('the petals of a platform open while it charges, and fold again once it has fired', async () => {
  const { platforms: [p], spec, draw } = await besidePlatforms();
  p.aim = 0;
  const folded = petals(draw(p));
  assert.equal(folded.length, 4);
  p.aim = spec.aimSeconds / 2;
  const open = petals(draw(p));
  assert.ok(open.every((angle, i) => angle > folded[i] + 0.5), `${folded} to ${open}`);
  p.aim = 0;
  assert.deepEqual(petals(draw(p)), folded);
});

test('only the platform that aims lights up', async () => {
  const { platforms: [p, other], spec, draw } = await besidePlatforms();
  p.aim = spec.aimSeconds / 2;
  other.aim = 0;
  const [aiming, resting] = [p, other].map(draw).map((model) => { // (both are drawn before either is looked at)
    let red = 0;
    model.traverse((o) => { if (o instanceof Mesh && o.material instanceof MeshBasicMaterial && o.material.userData.live) red = o.material.color.r; });
    return red;
  });
  assert.ok(aiming > resting * 1.4, `${aiming} and ${resting}`);
});

/** The shapes that a platform's model is made of. */
function shapesOf(model: Object3D) {
  const all: BufferGeometry[] = [];
  model.traverse((o) => { if (o instanceof Mesh) all.push(o.geometry); });
  assert.ok(all.length);
  return all;
}

test('platforms share their shapes', async () => {
  const { platforms: [p, other], draw } = await besidePlatforms(), its = shapesOf(draw(other));
  assert.ok(shapesOf(draw(p)).every((shape, i) => shape === its[i]));
});

test('a platform that is shot down leaves the shapes to the others', async () => {
  const { k, platforms: [p], draw } = await besidePlatforms();
  let freed = 0;
  for (const shape of shapesOf(draw(p))) shape.addEventListener('dispose', () => freed++);
  p.alive = false;
  play(k, 2);
  assert.equal(freed, 0);
});

test('a mine with another trigger needs another view, as its ring is as wide', async () => {
  const { builtFrom } = await import('../src/views/index.ts'), spec = (await openGame()).game.config.campaign.mines;
  const mine = (trigger: number) => builtFrom({ kind: 'mine', r: spec.radius, spec: { ...spec, trigger } } as Mine);
  assert.notEqual(mine(200), mine(70));
});

for (const [what, change] of [['range', { range: 300 }], ['color', { color: '#00ff00' }]] as const) {
  test(`a platform with another ${what} needs another view`, async () => {
    const { builtFrom } = await import('../src/views/index.ts'), { platforms: [p] } = await besidePlatforms();
    assert.notEqual(builtFrom({ ...p, spec: { ...p.spec, ...change } }), builtFrom(p));
  });
}

/** A platform that rests, a frame in. `line`: how many parts of its aiming line show. */
async function platform() {
  const { game: k } = await openGame(), { ships, campaign } = k.config;
  k.newWorld(seated(ships.slice(0, 2), { humans: [true, true] }), 2, { platforms: { side: 1, count: 2, spec: campaign.platforms } });
  k.state = 'playing';
  k.setRendering(true);
  const w = k.world!, [p] = w.platforms, before = k.renderer.scene.children.length;
  play(k, 1);
  const view = k.renderer.views.get(p.id)!, line = () => view.obj.children[1].children.filter((o) => o.visible).length;
  assert.ok(view);
  p.aim = 0; p.rest = 5;
  play(k, 2);
  return { k, w, p, view, line, before, spec: campaign.platforms };
}
/** The platform aims, and its line shows: the `dashes` and the `fill`. `long`: how far the dashes reach. */
async function aiming() {
  const f = await platform(), { k, w, p, view } = f;
  p.aim = 0.5;
  play(k, 2);
  const [dashes, fill] = view.obj.children[1].children as Mesh<BufferGeometry>[];
  const dash = 27, long = () => (dashes.geometry.drawRange.count / 6) * dash;
  /** Draw the platform as it now is. */
  const draw = () => k.renderer.views.get(p.id)!.update(p, w, 0);
  return { ...f, dashes, fill, dash, long, draw };
}

// The line is where the beam will be: as high, from the gun, and no further than the planet or the beam's reach.
test('a platform shows its aiming line only while it aims, as high as the beam will be and over the ships', async () => {
  assert.equal((await platform()).line(), 0);
  const { line, dashes, fill } = await aiming();
  assert.equal(line(), 2, 'the dashes and what has filled up');
  dashes.geometry.computeBoundingBox();
  assert.equal(dashes.geometry.boundingBox!.max.z, BEAM_HEIGHT);
  assert.ok([dashes, fill].every((m) => m.renderOrder > 0 && !(m.material as MeshBasicMaterial).depthTest), 'over the ships');
});

test('a platform\'s aiming line goes no further than the planet, or the beam\'s reach, and fills as it aims', async () => {
  const { p, spec, fill, long, draw, dash } = await aiming();
  p.angle = radians(p.orbit + Math.PI);
  draw();
  near(long(), spec.height - spec.radius, dash, 'to the planet');
  p.angle = p.orbit;
  p.aim = spec.aimSeconds / 4;
  draw();
  near(long(), spec.range, dash, 'its whole reach');
  near(fill.scale.x, spec.range * 0.75, 1, 'filled');
});

test('a platform\'s bar shows what is left of it', async () => {
  const { p, view, spec, draw } = await aiming(), bar = view.obj.children[3];
  p.hp = spec.hp / 2;
  draw();
  near(bar.scale.x, 0.5, 0.01, 'the bar');
});

test('a platform that is shot down goes from the scene, and its line is freed', async () => {
  const { k, p, dashes, before } = await aiming();
  let freed = 0;
  dashes.geometry.addEventListener('dispose', () => freed++);
  p.alive = false;
  play(k, 2);
  assert.equal(k.renderer.views.has(p.id), false);
  assert.equal(freed, 1);
  assert.ok(k.renderer.scene.children.length <= before + 1);
});
