// What the real Renderer (src/render/render.ts) has in its scene, and how it moves: the looks of abilities and of ships, their gauges and fires, the central bodies,
// the arrows out of a gravity well, what is built ahead or kept by a new renderer, and what is pointed to out of view. The rest of it: the files beside it.
// Nothing is drawn (integration/support/scene-game.ts), so how it looks, and that the shaders compile, is checked in e2e/.
import * as THREE from 'three';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Mesh, MeshBasicMaterial, Vector3 } from 'three';
import type { RingGeometry, ShaderMaterial } from 'three';
import { openGame } from '../support/bare-game.ts';
import { duel, put, run, seated, until, useAgain } from '../../unit/src/sim/arena.ts';
import { shipById } from '../../unit/support/helpers.ts';
import { fromDegrees, radians, toRadians } from '../../src/maths/angles.ts';
import type { Game } from '../../src/app/main.ts';
import { withUpgrade } from '../../src/fight-setup/upgrades.ts';
import type { PropView } from '../../src/render/views/props.ts';
import { TEAR_CLOSES } from '../../src/sim/field/tear.ts';
import { FireView, WayBackView, TearView } from '../../src/render/views/fields.ts';
import { STATUS_COLORS } from '../../src/render/views/view.ts';
import type { PowerUp } from '../../src/sim/world/entities.ts';
import type { PowerUpKind, TweakFiles } from '../../src/config/types.ts';
import {
  drawnWorld,
  fight,
  fighting,
  near,
  parts,
  play,
  player1Holds,
  playUntil,
  shared,
  use,
} from '../support/scene-game.ts';
import type { Ship } from '../../src/sim/world/entities.ts';
import { withChange } from '../../src/config/config.ts';
import { shipNumber } from '../../src/sim/world/seats.ts';

/** Ability name -> what should show on or around the ship shortly after it fires (a layer of its aura, or a passing effect). */
const LOOKS: Record<string, string> = {
  'Ramming Prow': 'ram',
  Afterburner: 'burn',
  'Mirage Field': 'holo',
  'Gravitic Halt': 'halt',
  'Jump Drive': 'streaks',
  'Fold Space': 'spiral',
  'Quantum Shielding': 'shield',
  Cloak: 'cloak and an effect',
  Rewind: 'an effect',
  'Phase Shift': 'an effect',
  'Piercing Dive': 'an effect',
  'Vector Pivot': 'an effect',
  'Variable Transform': 'an effect',
  'Chance Engine': 'an effect',
};
/** The layers of a ship's aura that show. */
const shownLayers = (fx: Game['renderer']['abilityFx'], id: number): string[] =>
  [...(fx.auras.get(id)?.layers ?? [])].filter(([, l]) => l.obj.visible).map(([key]) => key);

for (const [name, look] of Object.entries(LOOKS))
  test(`${name} draws its own look, and cleans up`, async () => {
    const { game: k } = await openGame();
    const cfg = k.config.ships.find((s) => s.primary?.name === name || s.secondary?.name === name)!;
    const w = fight(k, [cfg.id, k.config.ships.find((s) => s.id !== cfg.id)!.id]),
      [s] = w.ships,
      fx = k.renderer.abilityFx;
    play(k, 4, 10); // a little history for a rewind
    use(w, s, cfg.primary?.name === name ? 'primary' : 'secondary');
    play(k, 3, 20);
    const layers = shownLayers(fx, s.id);
    if (look.endsWith('an effect')) assert.ok(fx.transients.length > 0);
    if (look !== 'an effect') assert.ok(layers.includes(look.split(' ')[0]), `${layers}`);
    assert.equal(k.renderer.shipView(s.id)!.model.halo.visible, false, 'falls back to the plain halo ring');
    play(k, 4, 2);
    assert.equal(fx.transients.length, 0);
  });

// Reversed controls and scrambled ones (Perspective Ray), freeze (Flash Rifle), shutdown (Shutdown Field).
const STATUSES = ['invert', 'scramble', 'freeze', 'shutdown'] as const;

/** What is drawn on a ship for this layer of its aura, if anything is. */
const layerOf = (r: Game['renderer'], s: Ship, layer: string) => r.abilityFx.auras.get(s.id)?.layers.get(layer);

/** A fight, with the second ship to put a status on, and which status looks it shows. */
async function ailing(ships?: [string, string]) {
  const { k, w, r } = await fighting(ships),
    [, s] = w.ships;
  const shown = () => STATUSES.filter((kind) => layerOf(r, s, kind)?.obj.visible);
  return { k, w, r, s, shown };
}

for (const kind of STATUSES)
  test(`${kind} status draws its own look and no other, not the plain halo ring`, async () => {
    const { k, r, s, shown } = await ailing();
    const look = () => [shown(), r.shipView(s.id)!.model.halo.visible];
    s.status[kind] = 2.5;
    k.tick(1 / 20);
    assert.deepEqual(look(), [[kind], false]);
    play(k, 70, 20); // runs out, then the look fades
    assert.deepEqual(look(), [[], false]);
  });

test('a ship both scrambled and reversed shows only the scramble, which reverses the helm too', async () => {
  const { k, s, shown } = await ailing();
  Object.assign(s.status, { invert: 2, scramble: 2 });
  k.tick(1 / 20);
  assert.deepEqual(shown(), ['scramble']);
});

test('the dark paint over a shut-down hull comes off as the shutdown ends', async () => {
  const { k, r, s } = await ailing();
  k.tick(1 / 20);
  const meshes = () => parts(r.shipView(s.id)!.model.body, (o) => o instanceof THREE.Mesh).length;
  const bare = meshes();
  s.status.shutdown = 1;
  k.tick(1 / 20);
  assert.ok(meshes() > bare);
  play(k, 60, 20);
  assert.equal(meshes(), bare);
});

test('a shut-down ship has arcs on it, and dark paint that covers its hull', async () => {
  const { k, r, s } = await ailing();
  s.status.shutdown = 2;
  k.tick(1 / 20);
  const aura = r.abilityFx.auras.get(s.id)!;
  assert.equal(layerOf(r, s, 'shutdown')!.obj.parent, r.shipView(s.id)!.model.root);
  assert.equal((aura.blackout![0].material as THREE.Material).blending, THREE.NormalBlending);
});

// (The Shard Lattice's crystals are drawn late.)
test('the dark paint is drawn over each part it covers, under the arcs and under the flash of a hit', async () => {
  const { k, r, s } = await ailing(['bastion_carrier', 'shard_lattice']);
  s.status.shutdown = 2;
  k.tick(1 / 20);
  r.shipView(s.id)!.hit(6, false);
  k.tick(1 / 20);
  const paint = r.abilityFx.auras.get(s.id)!.blackout!;
  assert.ok(paint.some((m) => m.parent!.renderOrder > 0));
  for (const m of paint) {
    const flash = m.parent!.children.find((c) => c !== m && c.userData.fxSkip)!;
    assert.equal(m.renderOrder, m.parent!.renderOrder);
    assert.ok(m.renderOrder < flash.renderOrder);
    assert.ok(m.renderOrder < layerOf(r, s, 'shutdown')!.obj.renderOrder);
  }
});

test('a cloaked ship that is shut down throws no sparks', async (t) => {
  const { k, r, s } = await ailing();
  const { mock } = t.mock.method(r, 'spawnParticles');
  /** Whether the sparks of a shutdown fly in the next second, for which it stays shut down. */
  const shudder = () => {
    mock.resetCalls();
    for (let i = 0; i < 20; i++) {
      s.status.shutdown = 2;
      k.tick(1 / 20);
    }
    return mock.calls.some((call) => call.arguments[2] === STATUS_COLORS.shutdown);
  };
  assert.equal(shudder(), true);
  s.cloak = 99;
  assert.equal(shudder(), false);
});

test('the ghost of a reversed ship rolls over', async () => {
  const { k, r, s } = await ailing();
  s.status.invert = 2;
  const roll = () => {
    k.tick(1 / 20);
    return layerOf(r, s, 'invert')!.obj.children[0].scale.y;
  };
  assert.notEqual(roll(), roll());
});

test('the torn copies of a scrambled ship jump about', async () => {
  const { k, r, s } = await ailing();
  s.status.scramble = 2;
  const place = () => {
    play(k, 4, 20);
    return layerOf(r, s, 'scramble')!.obj.children[0].position.x;
  };
  assert.notEqual(place(), place());
});

for (const kind of STATUSES)
  test(`a cloaked ship does not give itself away by its ${kind} status`, async () => {
    const { k, s, shown } = await ailing();
    s.status[kind] = 2;
    s.cloak = 5;
    k.tick(1 / 20);
    assert.deepEqual(shown(), []);
  });

test('a status that starts while the hull is out of sight still has its copy of the hull', async () => {
  const { k, r, w, s } = await ailing();
  k.tick(1 / 20);
  const { model } = r.shipView(s.id)!;
  model.body.visible = false;
  s.status.scramble = 2;
  r.abilityFx.ship(model, s, w, 1 / 20);
  const [copy] = layerOf(r, s, 'scramble')!.obj.children;
  assert.equal(copy.visible, true);
});

/** Notes whether each teleport was drawn in its own look (not the plain flash), and how many effects it left. */
function watchTeleports(k: Game) {
  const fx = k.renderer.abilityFx,
    draw = fx.teleport.bind(fx),
    seen: { drawn: boolean; by: string; effects: number }[] = [];
  fx.teleport = (e, world) => {
    const before = fx.transients.length,
      drawn = draw(e, world);
    seen.push({ drawn, by: e.by.type, effects: fx.transients.length - before });
    return drawn;
  };
  return seen;
}

/** How often the ship's primary fires from now on. */
function countShots(w: NonNullable<Game['world']>, s: Ship): () => number {
  let shots = 0;
  w.onEvent = (e) => {
    if (e.type === 'ability' && e.slot === 'primary' && e.id === s.id) shots++;
  };
  return () => shots;
}

test('a teleport draws its burst even when the ship is firing as it lands', async () => {
  const { k, w, r } = await fighting(['chrome_raider', 'bastion_carrier']),
    [s] = w.ships,
    blinks = watchTeleports(k);
  player1Holds(k, { primary: true });
  k.tick(1 / 60);
  useAgain(w, s, 'secondary');
  s.cd.primary = s.spool!.t; // (the held trigger's next shot falls on the step the teleport lands)
  k.setRendering(false);
  // Frames up to the landing, which is the one drawn.
  playUntil(k, () => !s.spool || s.spool.t <= 1.5 / 60, 'a frame before it lands');
  k.setRendering(true);
  const shots = countShots(w, s);
  playUntil(k, () => !s.spool, 'the teleport lands', 3);
  assert.equal(shots(), 1, 'it fired in the frame it landed');
  assert.equal(r.abilityFx.auras.get(s.id)?.shell?.look, 'shell', 'and its hull flashed');
  assert.deepEqual(blinks, [{ drawn: true, by: 'teleport', effects: 2 }]);
});

test('sparks fly where a ship gambles', async (t) => {
  const { w, r, s } = await ailing();
  const { mock } = t.mock.method(r, 'spawnParticles');
  r.handleEvents([{ type: 'gamble', x: 300, y: 200, kind: 'refill', color: '#ffffff', id: s.id }], w);
  assert.deepEqual(
    mock.calls.map(({ arguments: [at] }) => [at.x, at.y]),
    [[300, 200]],
  );
});

test('a gambled swap draws a rainbow burst where each ship was and is', async () => {
  const { game: k } = await openGame();
  Object.assign(k.ship('golden_longshot').secondary!, { effects: [{ kind: 'swap', weight: 1 }] });
  const w = fight(k, ['golden_longshot', 'bastion_carrier']),
    blinks = watchTeleports(k);
  k.tick(1 / 60);
  use(w, w.ships[0], 'secondary');
  k.tick(1 / 60);
  assert.deepEqual(
    blinks,
    [1, 2].map(() => ({ drawn: true, by: 'gamble', effects: 2 })),
  );
});

test('a drone named like something every object has is drawn as a fighter', async () => {
  const { k, w, r } = await fighting(['bastion_carrier', 'talon_interceptor']),
    [s] = w.ships;
  Object.assign(s.cfg.secondary!, { drone: 'constructor' });
  w.useAbility(s, 'secondary');
  k.tick(1 / 60);
  assert.deepEqual(
    w.drones.map((d) => [d.type, r.views.has(d.id)]),
    [
      ['constructor', true],
      ['constructor', true],
    ],
  );
});

test('the light wall that a ship lays as it flies is drawn', async () => {
  const { k, w, r } = await fighting(['grid_racer', 'chain_breaker'], 1);
  player1Holds(k, { secondary: true, thrust: true });
  play(k, 41);
  assert.ok(w.walls.length > 0 && w.walls.every((wall) => r.views.has(wall.id)), 'the light wall');
});

/** A fight about a central body of this kind, drawn for a frame. */
async function about(kind: 'planet' | 'star' | 'blackHole') {
  const { game: k } = await openGame();
  // The first match seed that rolls this kind of central body.
  let seed = 1;
  do k.startMatch({ ships: ['red_marlin', 'tomb_scythe'], humans: [true, true], seed });
  while (k.world!.theme.centralBody.kind !== kind && seed++ < 500);
  const w = k.world!;
  assert.equal(w.theme.centralBody.kind, kind);
  k.setRendering(true);
  k.tick(1 / 60);
  return { w, r: k.renderer };
}

for (const [kind, look, hazards] of [
  ['planet', 'no look of its own, and no hazard', []],
  ['star', 'a look of its own, and flares', ['flare']],
  ['blackHole', 'a look of its own, and jets', ['jets']],
] as const) {
  const fought = shared(() => about(kind));
  test(`a ${kind} has ${look}`, async () => {
    const { w, r } = await fought();
    assert.equal(!!r.centralBody!.look, kind !== 'planet');
    assert.deepEqual(
      w.hazards.map((h) => h.type),
      hazards,
    );
  });

  if (hazards.length)
    test(`the ${hazards[0]} of a ${kind} is drawn calm, as a warning and firing, and points where it will go`, async () => {
      const { w, r } = await fought(),
        [h] = w.hazards,
        { u } = r.views.get(h.id) as unknown as { u: ShaderMaterial['uniforms'] };
      for (const [i, phase] of (['calm', 'warning', 'firing'] as const).entries()) {
        Object.assign(h, { phase, t: 2, duration: 2, front: w.centralBody.r + 100, angle: i });
        r.render(w, 1 / 60);
        assert.equal(u.phase.value, i, phase);
        assert.equal(r.views.get(h.id)!.obj.rotation.z, i, 'it points where the hazard will go');
      }
    });
}

test('the scene is still worked out after a change of rules, which makes another renderer', async () => {
  const { game: k } = await openGame(),
    before = k.renderer;
  k.rulesChanged();
  k.startMatch({ humans: [true, true], seed: 1 });
  k.setRendering(true);
  k.tick(1 / 60);
  assert.notEqual(k.renderer, before);
  assert.ok(k.renderer.shipView(k.world!.ships[0].id));
});

/** The colour of the arrow out of a gravity well that shows at this ship, or null. */
function arrowColour(k: Game, id: number): string | null {
  const view = k.renderer.views.get(id) as unknown as { arrow?: { mesh: Mesh<never, ShaderMaterial> } };
  const mesh = view.arrow?.mesh;
  return mesh?.visible ? (mesh.material.uniforms.uColor.value.getHexString() as string) : null;
}

/** The arrows out of the well (src/render/fx/way-out.ts) of two ships at rest just above the central body that point straight out, the second flown by the computer. */
async function sinking(tweaks?: TweakFiles) {
  const { game: k } = await openGame({ tweaks });
  k.startMatch({ ships: ['dominion_wedge', 'dominion_wedge'], humans: [true, false], seed: 5 });
  k.setRendering(true);
  k.tick(1 / 60);
  const { ships } = k.world!;
  ships.forEach((s, i) => put(s, (i ? -1.4 : 1.4) * k.world!.centralBody.r, 0, { angle: radians(i ? Math.PI : 0) }));
  /** The colour of each ship's arrow, if it shows. */
  const now = () => ships.map(({ id }) => arrowColour(k, id));
  /** The same after a second of drawing, without time passing in the world. */
  const later = () => {
    for (let i = 0; i < 60; i++) k.renderer.render(k.world, 1 / 60);
    return now();
  };
  return { k, s: ships[0], now, later };
}

const GREEN_ARROW = '4dff88';

test("a player's ship stuck in the well gets an arrow, and the computer's does not", async () => {
  const { later } = await sinking(),
    [turn, computer] = later();
  assert.ok(turn);
  assert.equal(computer, null, 'only for people');
});

/** One frame is drawn while this ship is climbing out fast: the arrow starts to fade. */
function drawClimbingOutFast(k: Game, s: Ship): void {
  const { vx } = s;
  s.vx = 900;
  k.renderer.render(k.world, 1 / 60);
  s.vx = vx;
}

test('the arrow turns green once the ship points the way it shows, and keeps the colour while it fades', async () => {
  const { k, s, now, later } = await sinking();
  assert.notEqual(later()[0], GREEN_ARROW);
  s.angle = fromDegrees(75);
  assert.equal(later()[0], GREEN_ARROW);
  drawClimbingOutFast(k, s);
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
  const { k, w, r } = await fighting(['red_marlin', 'bastion_carrier'], 5),
    [s] = w.ships;
  k.tick(1 / 60);
  const { model } = r.shipView(s.id)!;
  return { w, r, s, model, u: model.gauges!.mesh.material.uniforms };
}

test("the gauges show each ship's crew and energy", async () => {
  const { w, r, s, u } = await gauged();
  const read = () => ({ crew: u.crew.value, energy: u.energy.value, opacity: u.opacity.value });
  assert.deepEqual(read(), { crew: 1, energy: 1, opacity: 1 });
  s.crew = s.cfg.crew / 2;
  s.energy = s.cfg.energy.max / 4;
  r.render(w, 1 / 60);
  assert.deepEqual(read(), { crew: 0.5, energy: 0.25, opacity: 1 });
});

test("a cloaked ship's gauges are no brighter than its ring", async () => {
  const { w, r, s, model, u } = await gauged();
  s.cloak = 1;
  for (let i = 0; i < 20; i++) {
    r.render(w, 1 / 60);
    const gauge = u.fillOpacity.value * u.opacity.value,
      ring = (model.ring!.material as MeshBasicMaterial).opacity;
    assert.ok(gauge <= ring + 1e-6, `${gauge}, and the ring ${ring}`);
  }
});

test('the gauges are half as thick as the player ring, the same for every ship', async () => {
  const { k, w, r } = await fighting(['red_marlin', 'bastion_carrier'], 5);
  k.tick(1 / 60);
  const [a, b] = w.ships.map((s) => {
    const { model } = r.shipView(s.id)!,
      width = (m: { geometry: unknown }) => {
        const { innerRadius, outerRadius } = (m.geometry as RingGeometry).parameters;
        return (outerRadius - innerRadius) * s.r;
      };
    near(width(model.gauges!.mesh), width(model.ring!) / 2, 1e-6);
    return width(model.gauges!.mesh);
  });
  near(a, b, 1e-6);
});

test('the gauges are there only if the player wants them', async () => {
  const { k, w, r } = await fighting(['red_marlin', 'bastion_carrier'], 5);
  const seen = () => {
    k.tick(1 / 60);
    return w.ships.map((s) => r.shipView(s.id)!.model.gauges!.mesh.visible);
  };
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
  assert.deepEqual(
    [k.renderer.lowPower, k.renderer.gl === before.gl, [...k.renderer.ownSeats], k.renderer.theme === before.theme],
    [true, true, before.seats, true],
  );
  k.tick(1 / 60);
  assert.ok(
    w.ships.every((s) => k.renderer.shipView(s.id)!.obj.visible),
    'every ship is drawn',
  );
});

test('after a change of detail nothing else needs a new renderer, and the fight goes on as it was', async () => {
  const { k, w } = await atLessDetail(),
    now = k.renderer;
  k.changeSetting('detail', 'low');
  k.changeSetting('wayOut', false);
  assert.equal(k.renderer, now, 'nothing else needs a new one');
  k.togglePause();
  const { time } = w;
  play(k, 5);
  assert.deepEqual([k.world === w, w.time > time], [true, true]);
});

/** A ship has no energy left, and its primary ability is pressed. */
function pressWithoutTheEnergy(w: NonNullable<Game['world']>, s: Ship): void {
  s.energy = 0;
  w.emit({ type: 'refused', id: s.id, slot: 'primary' });
}

test("pressing an ability without the energy blinks the energy arc of a ship flown here, not the computer's", async () => {
  const { game: k } = await openGame(),
    r = k.renderer;
  k.startMatch({ ships: ['bastion_carrier', 'bastion_carrier'], humans: [true, false], seed: 5 });
  k.setRendering(true);
  k.tick(1 / 60);
  const w = k.world!,
    refused = () => w.ships.map((s) => r.shipView(s.id)!.model.gauges!.mesh.material.uniforms.refused.value as number);
  assert.deepEqual(refused(), [0, 0]);
  for (const s of w.ships) pressWithoutTheEnergy(w, s);
  r.render(w, 1 / 60);
  const [mine, computers] = refused();
  assert.ok(mine > 0.9, `${mine}`);
  assert.equal(computers, 0);
  for (let i = 0; i < 40; i++) r.render(w, 1 / 60);
  assert.deepEqual(refused(), [0, 0]);
});

/** The second ship of two that face each other holds its beam on the first, with its key still up. `level`: how much the first glows. */
async function facingABeam() {
  const { k, w, r } = await fighting(['bastion_carrier', 'zealot_lantern'], 5),
    [a, b] = w.ships,
    key = k.config.controls.players[1].secondary;
  put(a, -200, 700, { angle: radians(0) });
  put(b, 150, 700, { angle: radians(Math.PI) });
  const level = () => r.shipView(a.id)!.hitFlash.glow.level;
  return { k, a, key, level };
}

test('a ship under a held beam glows until the beam is let go, then goes dark at once', async () => {
  const { k, a, key, level } = await facingABeam();
  k.keys.down.add(key);
  for (let i = 0; i < 60; i++) {
    k.tick(1 / 60);
    if (i >= 30) assert.ok(level() > 0.3, `frame ${i}: ${level()}`);
  }
  // Let go just after a hit, when the glow would otherwise wait for the next one.
  const { crew } = a;
  playUntil(k, () => a.crew !== crew, 'the beam hits again', 30);
  k.keys.down.delete(key);
  play(k, 9);
  assert.equal(level(), 0);
});

test("a local pause shows only the players' own ships when cloaked, not the computer's", async () => {
  const { game: k } = await openGame();
  k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [true, false], seed: 5 });
  assert.deepEqual([...k.playersShips()], [k.world!.ships[0].id]);
});

/** A duel, a frame in, in which only the first ship has a battering ram, standing still. */
async function rammer() {
  const { game: k } = await openGame();
  const upgrade = k.config.gauntlet.upgrades.find((u) => u.fit?.ram)!,
    [a, b] = k.config.ships;
  const w = drawnWorld(k, seated([withUpgrade(a, upgrade), b], { humans: [true, true] }));
  k.tick(1 / 60);
  const [s, t] = w.ships,
    { ram } = k.renderer.shipView(s.id)!,
    { uHalf, uK, uAlpha } = ram!.mesh.material.uniforms;
  /** How long its flames are, a frame on. */
  const heat = () => {
    k.tick(1 / 60);
    return uK.value;
  };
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
  const { k, w, r } = await fighting(),
    [s] = w.ships;
  play(k, 1);
  const view = r.shipView(s.id)!;
  let puffs = 0;
  view.exhaust = view.shutdownSparks = () => {
    puffs++;
  };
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
  const upgrade = k.config.gauntlet.upgrades.find((u) => u.fit?.hotExhaust)!,
    [a, b] = k.config.ships;
  const w = drawnWorld(k, seated([withUpgrade(a, upgrade), b], { humans: [true, true] }));
  run(w, 20 * w.dt, [{ thrust: true }]);
  k.tick(1 / 60);
  const [z] = w.zones,
    view = k.renderer.views.get(z.id)!;
  assert.ok(view instanceof FireView);
  const fade = () => k.renderer.clouds.flames.mesh!.geometry.attributes.moment.getY(0),
    lit = fade();
  assert.ok(lit > 0.5);
  z.t = z.duration * 0.1;
  k.tick(1 / 60);
  assert.ok(fade() < lit / 2);
  z.t = 0;
  play(k, 3);
  assert.ok(!k.renderer.views.has(z.id));
});

/** A Bastion Carrier's first flak has burst, and is drawn. */
async function flakBurst() {
  const { game: k } = await openGame(),
    { ships } = k.config;
  const w = drawnWorld(k, seated([shipById(ships, 'bastion_carrier'), ships[0]], { humans: [true, true] }));
  until(w, () => w.zones.length > 0, 300 * w.dt, [{ primary: true }]);
  k.tick(1 / 60);
  return { k, zones: w.zones, clouds: k.renderer.clouds };
}

test('flak bursts are drawn where they hang', async () => {
  const {
      zones,
      clouds: { smoke, flash },
    } = await flakBurst(),
    { place } = smoke.mesh!.geometry.attributes;
  near(place.getX(0), zones[0].x, 5);
  near(place.getY(0), zones[0].y, 5);
  assert.deepEqual([smoke.live, flash.live], [zones.length, zones.length]);
});

test('flak is gone when the renderer is made ready for the next fight', async () => {
  const {
    k,
    clouds: { smoke, flash },
  } = await flakBurst();
  k.renderer.reset();
  assert.deepEqual([smoke.mesh!.visible, flash.mesh!.visible], [false, false]);
});

/** A fight of a ship as it is with its signature, which this adds, against another, drawn. */
async function signatureFight(id: string) {
  const { game: k } = await openGame(),
    plain = shipById(k.config.ships, id),
    signed = withChange(plain, plain.signature!.change);
  const w = drawnWorld(k, seated([signed, k.config.ships[0]], { humans: [true, true] }));
  return { k, w };
}

/** A pivot has left a tear in spacetime, which has just begun to open. `open`: how far it is drawn open. */
async function tearFromAPivot() {
  const { k, w } = await signatureFight('starwing_brawler');
  w.useAbility(w.ships[0], 'secondary');
  k.tick(1 / 60);
  const [z] = w.zones,
    view = k.renderer.views.get(z.id)!;
  assert.ok(view instanceof TearView);
  const { open } = (view.obj as Mesh<never, ShaderMaterial>).material.uniforms;
  return { k, z, open };
}

test('a tear in spacetime is drawn where a pivot left it, and rips open', async () => {
  const { k, open } = await tearFromAPivot(),
    first = open.value;
  play(k, 30);
  assert.ok(first < 0.2 && open.value > 0.99, `${first}, ${open.value}`);
});

test('a tear in spacetime closes, and goes', async () => {
  const { k, z, open } = await tearFromAPivot();
  play(k, 30);
  z.t = TEAR_CLOSES; // as when another takes its place
  k.tick(1 / 60);
  assert.ok(open.value > 0.9, 'it starts to close from wide open');
  z.t = 0.1;
  k.tick(1 / 60);
  assert.ok(open.value < 0.4);
  play(k, 10);
  assert.ok(!k.renderer.views.has(z.id));
});

/** A ship has teleported, which leaves the way back. `left`: how much of its ring is left, as drawn. */
async function teleported() {
  const { k, w } = await signatureFight('fold_navigator'),
    [s] = w.ships;
  w.useAbility(s, 'secondary');
  playUntil(k, () => !s.spool, 'it has teleported');
  const [z] = w.zones,
    view = k.renderer.views.get(z.id)!;
  assert.ok(view instanceof WayBackView);
  const { left } = (view.obj as Mesh<never, ShaderMaterial>).material.uniforms;
  return { k, w, s, z, left };
}

test('the way back from a teleport is drawn where the ship was, and its ring runs out', async () => {
  const { k, left } = await teleported(),
    first = left.value;
  play(k, 60);
  assert.ok(first > 0.95 && Math.abs(first - left.value - 1 / 3) < 0.03, `${first}, ${left.value}`);
});

test('the way back from a teleport goes once it is used', async () => {
  const { k, w, s, z } = await teleported();
  play(k, 60);
  s.prev = {};
  w.useAbility(s, 'secondary');
  play(k, 60);
  assert.ok(!k.renderer.views.has(z.id));
});

test('a boarding drone tows a pod for each captive, also in the colours of whoever turns it', async () => {
  const { game: k } = await openGame(),
    hulk = k.config.ships.find((s) => s.id === 'ravager_hulk')!;
  const w = drawnWorld(k, seated([hulk, k.config.ships[0]], { humans: [true, true] }));
  w.useAbility(w.ships[0], 'secondary');
  k.tick(1 / 60);
  const [d] = w.drones,
    view = k.renderer.views.get(d.id) as PropView,
    plain = view.obj.children.length,
    podsWith = (captives: number) => {
      d.captives = captives;
      k.tick(1 / 60);
      return view.obj.children.length - plain;
    };
  assert.equal(podsWith(2), 2);
  d.owner = w.ships[1];
  assert.equal(podsWith(3), 3);
  assert.equal(podsWith(1), 1); // (fewer, as a snapshot may have it)
});

/** A ship with a shield on both sides has raised it. `layer`: what draws it, if anything does. */
async function sideShielded() {
  const { k, w } = await signatureFight('variable_kestrel'),
    [s] = w.ships,
    layer = () => layerOf(k.renderer, s, 'sideShield');
  k.tick(1 / 60);
  assert.equal(layer(), undefined);
  s.angle = 0 as typeof s.angle;
  w.useAbility(s, 'secondary');
  play(k, 30);
  const {
    obj,
    mats: [{ uniforms }],
  } = layer()!;
  /** Take damage, and draw a frame. */
  const hit = (damage: number) => {
    w.damageShip(s, damage, { at: { x: s.x + 5, y: s.y + 10 } });
    k.tick(1 / 60);
  };
  return { k, s, layer, obj, uniforms, hit, whole: uniforms.uAlpha.value as number };
}

/** To which side of its ship the middle of each half's shape is: the angle from straight ahead, in half turns. */
function sidesOfTheHalves(ship: THREE.Object3D, shield: THREE.Object3D): number[] {
  return shield.children.map((turn) => {
    const mesh = turn.children[0] as Mesh,
      at = new Vector3(),
      middle = new Vector3(),
      { position } = mesh.geometry.attributes;
    mesh.updateWorldMatrix(true, false);
    for (let i = 0; i < position.count; i++)
      middle.add(at.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld));
    ship.worldToLocal(middle.divideScalar(position.count));
    return Math.atan2(middle.y, middle.x) / Math.PI;
  });
}

test("a shield on both sides is drawn once it is raised, one half to the ship's left and one to its right", async () => {
  const { k, s, obj, whole } = await sideShielded();
  assert.ok(obj.visible && whole > 1);
  const sides = sidesOfTheHalves(k.renderer.shipView(s.id)!.model.root, obj);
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
  const { game: k } = await openGame(),
    {
      ships,
      game: {
        match: { gate },
        render,
      },
    } = k.config;
  k.startMatch({ ships: [ships[0].id, ships[1].id], humans: [true, true], seed: 2 });
  k.startsIn = 0; // (past the countdown)
  const w = drawnWorld(k, seated([ships[0], ships[1]], { humans: [true, true], reserves: [[ships[2], ships[3]], []] })),
    r = k.renderer;
  play(k, 1);
  const lost = w.ships[0].id;
  w.damageShip(w.ships[0], 1000);
  play(k, Math.ceil((gate.waitSeconds - gate.openSeconds + 0.1) * 60));
  const [g] = w.gates,
    portal = r.views.get(g.id)!.obj as Mesh<never, ShaderMaterial>;
  return {
    k,
    w,
    r,
    g,
    portal,
    uniforms: portal.material.uniforms,
    lost,
    next: ships[2],
    colour: render.playerColors[0],
  };
}

test("a player's next ship gets a gate in their colour, which opens", async () => {
  const { k, g, portal, uniforms, colour } = await gateOpening();
  assert.equal(`#${uniforms.uColor.value.getHexString()}`, colour);
  near(portal.position.x, g.x, 1);
  const early = uniforms.uOpen.value;
  play(k, 60);
  assert.ok(early < uniforms.uOpen.value && uniforms.uOpen.value > 0.8, `${early}, then ${uniforms.uOpen.value}`);
});

test("a next ship comes out in place of the lost one, with the player's arrow and no start ring", async () => {
  const { k, w, r, next, lost } = await gateOpening();
  play(k, 90);
  const [s] = w.ships,
    view = r.shipView(s.id)!;
  assert.equal(s.cfg, next);
  assert.ok(view.obj.visible && view.arrow, "drawn, and with the arrow that the player's ships have");
  assert.equal(r.shipView(lost), undefined);
  assert.equal(view.highlight?.mesh.visible, false);
});

test('the gate of a next ship closes once it has come out', async () => {
  const { k, r, g } = await gateOpening();
  play(k, 150);
  assert.equal(r.views.has(g.id), false);
});

for (const kind of ['comet', 'constructor']) {
  test(`a ${kind}, which this game doesn't know, in another browser's world is refused by name`, async () => {
    const { makeView } = await import('../../src/render/views/index.ts');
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
  wreck: { r: 1 },
  ward: { r: 1, look: { id: 'one' } },
};
const OTHER: Record<string, unknown> = {
  color: '#222222',
  look: 'storm',
  type: 'two',
  name: 'two',
  what: { type: 'two' },
  spec: { color: '#222222' },
};
for (const [kind, of] of Object.entries(BUILT_FROM)) {
  for (const field of Object.keys(of)) {
    test(`a ${kind} with another ${field} needs another view`, async () => {
      const { builtFrom } = await import('../../src/render/views/index.ts'),
        thing = { ...of, kind };
      const other = kind === 'ward' && field === 'look' ? { id: 'two' } : (OTHER[field] ?? 2);
      assert.notEqual(builtFrom({ ...thing, [field]: other } as never), builtFrom(thing as never));
    });
  }
}

test("a view of a ship or a gate fits no other player's, nor their next ship", async () => {
  const { builtFrom } = await import('../../src/render/views/index.ts'); // (at the top, it would be loaded before there is a page, and paint pictures after all)
  const w = duel('talon_interceptor', 'talon_interceptor').w,
    [s, t] = w.ships;
  assert.notEqual(builtFrom(s), builtFrom(t));
  assert.notEqual(builtFrom(s), builtFrom({ ...s, nth: 1 }));
  const gate = { id: 9, kind: 'gate', x: 0, y: 0, r: 40, t: 1 } as const;
  assert.notEqual(builtFrom({ ...gate, player: shipNumber(0) }), builtFrom({ ...gate, player: shipNumber(1) }));
});

/** A fight in which player 1 has two more of the third ship to come, with the first two ships' models ordered before it began (`built`). */
async function withReserves() {
  const p = await openGame(),
    k = p.game,
    { ships } = k.config,
    { shipYard } = k.renderer;
  /** The ships whose models are built or ordered. */
  const have = () => [...shipYard.ready, ...shipYard.waiting].map((m) => (JSON.parse(m.key) as [string])[0]).sort(),
    ids = (...of: number[]) => of.map((i) => ships[i].id).sort();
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
  const f = await withReserves(),
    { k, ships, shipYard } = f,
    w = k.world!;
  play(k, 1);
  while (shipYard.buildNext());
  const second = shipYard.ready.find((m) => m.key.includes(ships[2].id))!.model;
  w.damageShip(w.ships[0], 1000);
  play(k, 60 * 3 + 10);
  return { ...f, w, second };
}

test("in a fight with more ships to come, the next one is ordered ahead, and the first ones' models are kept", async () => {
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

/** Where the ships of `scattered` are: the second and fourth too far from the first to be in its view. */
const SCATTERED = [
  [-200, -850],
  [200, 850],
  [0, 50],
  [-500, 840],
];
/** A fight of this many ships of which some are far out of the view of the first player's camera. `pointed`: whose ships it points to. */
async function scattered(n: number, maxViewHeight?: number) {
  const { game: k } = await openGame(),
    {
      ships,
      game: {
        render: { camera },
      },
    } = k.config;
  k.startMatch({ ships: [ships[0].id, ships[1].id], humans: [true, true], seed: 2 });
  if (maxViewHeight !== undefined) camera.maxViewHeight = maxViewHeight;
  k.newWorld(seated(ships.slice(0, n), { humans: Array(n).fill(true) }), 2);
  const w = k.world!,
    r = k.renderer;
  r.followed = shipNumber(0);
  SCATTERED.slice(0, n).forEach(([x, y], i) => Object.assign(w.ships[i], { x, y }));
  r.updateCamera(w, 'at once');
  return { w, r, maxViewHeight: camera.maxViewHeight, pointed: () => r.outOfView(w).map((p) => p.player) };
}
/** Two kinds of power-up, both out of view: one that nobody sent, and one that somebody did. */
async function twoPowerUps() {
  const f = await scattered(4),
    [own, sent] = [{ name: 'own' }, { name: 'sent' }] as PowerUpKind[];
  f.w.powerUps = [
    { what: own, x: 0, y: 900, r: 10 },
    { what: sent, sent: true, x: 0, y: 900, r: 10 },
  ] as PowerUp[];
  return { ...f, own, sent, shown: () => f.r.outOfView(f.w).flatMap((p) => p.what ?? []) };
}

test("the ships out of the player's view are pointed to", async () => {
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
  r.updateCamera(w, 'at once');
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
