// Names of looks come from the config, so any text at all can turn up in one. (Drones need a page to be built in: integration/render/scene.test.ts.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { buildProjectile } from '../../../../src/render/models/props.ts';
import { HeldBeam, instantBeam, type FxHost } from '../../../../src/render/fx/beams.ts';
import { loadConfig } from '../../../../src/config/config.ts';
import { readJson } from '../../../support/helpers.ts';
import { World } from '../../../../src/sim/sim.ts';
import { BEAM_GLOW } from '../../../../src/sim/beam-shape.ts';
import { radians } from '../../../../src/maths/angles.ts';
import type { ChannelAbility } from '../../../../src/config/types.ts';

/** Nothing has a hull here. */
const toHull: FxHost['toHull'] = (_on, _x, _y, _angle, length) => length;

test('a look named like something every object has is drawn as any other unknown one', () => {
  const { game, ships } = loadConfig(readJson);
  const { arena } = new World(game, [ships[0], ships[1]], { seed: 1 });
  const host: FxHost = {
    root: new THREE.Object3D(),
    sprite: new THREE.Texture(),
    rng: () => 0.5,
    particles: () => {},
    arena,
    toHull,
  };
  const color = '#ff0000';
  const held = (look: string) => {
    const b = new HeldBeam(host);
    b.setLook({ type: 'channel', color, damagePerSecond: 0, look } as ChannelAbility);
    return b.mat.uniforms.uGlow.value;
  };
  const beamTime = (look: string) =>
    instantBeam(host, { x: 0, y: 0, angle: 0, length: 9, color, width: 2, duration: 1, look }).duration;
  for (const name of ['constructor', 'toString', '__proto__']) {
    assert.equal(buildProjectile(name, color), null, name);
    assert.equal(held(name), held('nonsense'), name);
    assert.equal(beamTime(name), beamTime('nonsense'), name);
  }
});

test("a beam flashes where a gun fires it, a ship's or not, but not where it only arcs on", () => {
  const host: FxHost = {
    root: new THREE.Object3D(),
    sprite: new THREE.Texture(),
    rng: () => 0.5,
    particles: () => {},
    arena: null as never,
    toHull,
  };
  const flares = (more: object) => {
    host.root.clear();
    instantBeam(host, {
      x: 0,
      y: 0,
      angle: 0,
      length: 9,
      color: '#ff0000',
      width: 2,
      duration: 1,
      look: 'ion',
      ...more,
    });
    let n = 0;
    host.root.traverse((o) => {
      if (o instanceof THREE.Sprite) n++;
    });
    return n;
  };
  assert.deepEqual([flares({}), flares({ arc: true }), flares({ arc: true, flash: true })], [2, 1, 2]);
});

const loaded = loadConfig(readJson);

/** A phaser held 200 long, just drawn: its ship, its parts, where it last sparked, and a hull that can grow under its end. */
function heldPhaser() {
  const { game, ships } = loaded;
  const w = new World(game, [ships.find((s) => s.id === 'concord_explorer')!, ships[0]], { seed: 1 }),
    [s] = w.ships;
  const at = { sparks: { x: 0, y: 0 }, further: 0 };
  const beam = new HeldBeam({
    root: new THREE.Object3D(),
    sprite: new THREE.Texture(),
    rng: () => 0.5,
    particles: (x, y) => {
      at.sparks = { x, y };
    },
    arena: w.arena,
    toHull: (on, _x, _y, _angle, length) => length + (on === 5 ? 30 : on === 6 ? at.further : 0),
  });
  const ab = s.cfg.primary as ChannelAbility;
  Object.assign(s, { x: 100, y: 50, angle: radians(1), channel: ab, channelAim: radians(0.15), channelLength: 200 });
  const draw = (seconds = 1 / 60) => beam.update(s, 1, seconds);
  draw();
  return { s, ab, beam, at, draw };
}
const bounce = (on: number | null) => ({ angle: radians(1.15 + 2), length: 90, on });
/** The same bounced, to go on from there, up and back. */
function bouncedPhaser() {
  const one = heldPhaser();
  one.s.channelBounce = bounce(null);
  one.draw();
  return one;
}

test('a held beam is drawn out of the hull along its aim', () => {
  const { s, beam } = heldPhaser();
  assert.ok(Math.abs(beam.group.rotation.z - 1.15) < 1e-9);
  assert.ok(Math.abs(beam.group.position.x - (100 + Math.cos(1.15) * s.r)) < 1e-9);
});

test('a held beam is drawn as wide as its look', () => {
  const { ab, beam } = heldPhaser();
  beam.geo.computeBoundingBox();
  assert.ok(Math.abs(beam.geo.boundingBox!.max.y - ab.width * BEAM_GLOW.phaser) < 1e-3);
});

test('a bounced beam goes on from its corner', () => {
  const { beam } = bouncedPhaser();
  assert.equal(beam.corner.visible, true);
  assert.deepEqual(
    [beam.corner.position.x, beam.corner.scale.x, beam.corner.material.color.r],
    [200, beam.muzzle.scale.x, beam.muzzle.material.color.r],
  );
  assert.ok(beam.tip.position.distanceTo(new THREE.Vector3(200 + 90 * Math.cos(2), 90 * Math.sin(2), 0)) < 1e-9);
  assert.equal(beam.mat.uniforms.uLen.value, 290);
});

test('a bounced beam sparks where it ends', () => {
  const { beam, at } = bouncedPhaser(),
    tip = beam.group.localToWorld(beam.tip.position.clone());
  assert.ok(Math.hypot(at.sparks.x - tip.x, at.sparks.y - tip.y) < 1e-6);
});

test('a bounced beam turns sharply at its corner, and is as wide after it', () => {
  const { ab, beam } = bouncedPhaser(),
    at = beam.geo.attributes.position;
  const middle = (i: number) => [(at.getX(2 * i) + at.getX(2 * i + 1)) / 2, (at.getY(2 * i) + at.getY(2 * i + 1)) / 2];
  assert.ok(
    Math.hypot(middle(15)[0] - 200, middle(15)[1]) < 1e-3 && Math.hypot(middle(16)[0] - 200, middle(16)[1]) < 1e-3,
  );
  assert.ok(
    Math.abs(Math.hypot(at.getX(33) - at.getX(32), at.getY(33) - at.getY(32)) - 2 * ab.width * BEAM_GLOW.phaser) < 1e-3,
  );
});

test('a beam that does no damage has no corner, whatever the last beam left', () => {
  const { s, ab, beam, draw } = bouncedPhaser();
  s.channel = { ...ab, damagePerSecond: 0 };
  draw();
  assert.equal(beam.corner.visible, false);
});

/** The bounced beam ending on a hull 30 beyond where it would. */
function onAHull() {
  const one = bouncedPhaser(),
    { s, draw } = one;
  s.channelBounce = bounce(5);
  s.channelOn = 5;
  draw();
  return one;
}

test('a bounced beam goes on to the hull of what it ends on, but turns where the simulation has it bounce', () => {
  const { beam } = onAHull();
  assert.deepEqual([beam.corner.position.x, beam.mat.uniforms.uLen.value], [200, 320]);
});

/** The same with the bounce gone, the beam straight again. */
function straightOnAHull() {
  const one = onAHull(),
    { s, draw } = one;
  s.channelBounce = null;
  draw();
  return one;
}

test('a straight beam goes on to the hull of what it ends on', () =>
  assert.equal(straightOnAHull().beam.tip.position.x, 230));

test("a beam's end is on another hull at once", () => {
  const { s, beam, draw } = straightOnAHull();
  s.channelOn = 6;
  draw();
  assert.equal(beam.tip.position.x, 200);
});

test("a beam's end glides after a hull that changes shape", () => {
  const { s, beam, at, draw } = straightOnAHull();
  s.channelOn = 6;
  draw();
  at.further = 10;
  draw();
  assert.ok(beam.tip.position.x > 200 && beam.tip.position.x < 205, `${beam.tip.position.x}`);
  draw(1);
  assert.ok(Math.abs(beam.tip.position.x - 210) < 0.01);
});

test('a beam that no longer bounces has no corner', () => {
  const { s, beam, draw } = straightOnAHull();
  s.channelOn = null;
  draw();
  assert.equal(beam.corner.visible, false);
});

test('a phaser and a tractor beam are drawn each in its own way', () => {
  const { ab, beam } = heldPhaser();
  const knobs = (look: string) => {
    beam.setLook({ ...ab, look });
    return beam.mat.uniforms.uCore.value;
  };
  assert.notEqual(knobs('phaser'), knobs('tractor'));
});
