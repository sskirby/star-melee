// Names of looks come from the config, so any text at all can turn up in one. (Drones need a page to be built in: test/scene.test.ts.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { buildProjectile } from '../src/props.ts';
import { HeldBeam, instantBeam, type FxHost } from '../src/fx/beams.ts';
import { loadConfig } from '../src/config.ts';
import { readJson } from './helpers.ts';
import { World } from '../src/sim.ts';
import { BEAM_GLOW } from '../src/beam-shape.ts';
import { radians } from '../src/angles.ts';
import type { ChannelAbility } from '../src/types.ts';

/** Nothing has a hull here. */
const toHull: FxHost['toHull'] = (_on, _x, _y, _angle, length) => length;

test('a look named like something every object has is drawn as any other unknown one', async () => {
  const { game, ships } = await loadConfig(readJson);
  const { arena } = new World(game, [ships[0], ships[1]], { seed: 1 });
  const host: FxHost = { root: new THREE.Object3D(), sprite: new THREE.Texture(), rng: () => 0.5, particles: () => {}, arena, toHull };
  const color = '#ff0000';
  const held = (look: string) => { const b = new HeldBeam(host); b.setLook({ type: 'channel', color, damagePerSecond: 0, look } as ChannelAbility); return b.mat.uniforms.uGlow.value; };
  const beamTime = (look: string) => instantBeam(host, { x: 0, y: 0, angle: 0, length: 9, color, width: 2, duration: 1, look }).duration;
  for (const name of ['constructor', 'toString', '__proto__']) {
    assert.equal(buildProjectile(name, color), null, name);
    assert.equal(held(name), held('nonsense'), name);
    assert.equal(beamTime(name), beamTime('nonsense'), name);
  }
});

test('a beam flashes where a gun fires it, a ship\'s or not, but not where it only arcs on', () => {
  const host: FxHost = { root: new THREE.Object3D(), sprite: new THREE.Texture(), rng: () => 0.5, particles: () => {}, arena: null as never, toHull };
  const flares = (more: object) => { host.root.clear(); instantBeam(host, { x: 0, y: 0, angle: 0, length: 9, color: '#ff0000', width: 2, duration: 1, look: 'ion', ...more }); let n = 0; host.root.traverse((o) => { if (o instanceof THREE.Sprite) n++; }); return n; };
  assert.deepEqual([flares({}), flares({ arc: true }), flares({ arc: true, flash: true })], [2, 1, 2]);
});

test('a held beam is drawn where it burns: out of the hull along its aim, and as wide as its look', async () => {
  const { game, ships } = await loadConfig(readJson);
  const w = new World(game, [ships.find((s) => s.id === 'concord_explorer')!, ships[0]], { seed: 1 }), [s] = w.ships;
  let further = 0;
  let sparks = { x: 0, y: 0 };
  const beam = new HeldBeam({ root: new THREE.Object3D(), sprite: new THREE.Texture(), rng: () => 0.5, particles: (x, y) => { sparks = { x, y }; }, arena: w.arena, toHull: (on, _x, _y, _angle, length) => length + (on === 5 ? 30 : on === 6 ? further : 0) });
  const ab = s.cfg.primary as ChannelAbility;
  Object.assign(s, { x: 100, y: 50, angle: radians(1), channel: ab, channelAim: radians(0.15), channelLength: 200 });
  beam.update(s, 1, 1 / 60);
  assert.ok(Math.abs(beam.group.rotation.z - 1.15) < 1e-9);
  assert.ok(Math.abs(beam.group.position.x - (100 + Math.cos(1.15) * s.r)) < 1e-9);
  beam.geo.computeBoundingBox();
  assert.ok(Math.abs(beam.geo.boundingBox!.max.y - ab.width * BEAM_GLOW.phaser) < 1e-3);
  // One that bounced goes on from there, up and back.
  s.channelBounce = { angle: radians(1.15 + 2), length: 90, on: null };
  beam.update(s, 1, 1 / 60);
  assert.equal(beam.corner.visible, true);
  assert.deepEqual([beam.corner.position.x, beam.corner.scale.x, beam.corner.material.color.r], [200, beam.muzzle.scale.x, beam.muzzle.material.color.r]);
  const tip = beam.group.localToWorld(beam.tip.position.clone());
  assert.ok(Math.hypot(sparks.x - tip.x, sparks.y - tip.y) < 1e-6, 'it sparks where it ends');
  assert.ok(beam.tip.position.distanceTo(new THREE.Vector3(200 + 90 * Math.cos(2), 90 * Math.sin(2), 0)) < 1e-9);
  assert.equal(beam.mat.uniforms.uLen.value, 290);
  const at = beam.geo.attributes.position, middle = (i: number) => [(at.getX(2 * i) + at.getX(2 * i + 1)) / 2, (at.getY(2 * i) + at.getY(2 * i + 1)) / 2];
  assert.ok(Math.hypot(middle(15)[0] - 200, middle(15)[1]) < 1e-3 && Math.hypot(middle(16)[0] - 200, middle(16)[1]) < 1e-3);
  assert.ok(Math.abs(Math.hypot(at.getX(33) - at.getX(32), at.getY(33) - at.getY(32)) - 2 * ab.width * BEAM_GLOW.phaser) < 1e-3, 'as wide after the corner');
  // A tractor beam in the other slot has none, whatever the last beam left.
  s.channel = { ...ab, damagePerSecond: 0 };
  beam.update(s, 1, 1 / 60);
  assert.equal(beam.corner.visible, false);
  s.channel = ab;
  // It goes on to the hull of what it ends on, but turns where the simulation has it bounce.
  s.channelBounce = { angle: radians(1.15 + 2), length: 90, on: 5 }; s.channelOn = 5;
  beam.update(s, 1, 1 / 60);
  assert.deepEqual([beam.corner.position.x, beam.mat.uniforms.uLen.value], [200, 320]);
  s.channelBounce = null;
  beam.update(s, 1, 1 / 60);
  assert.equal(beam.tip.position.x, 230);
  // Its end glides after a hull that changes shape, but is on another one at once.
  s.channelOn = 6;
  beam.update(s, 1, 1 / 60);
  assert.equal(beam.tip.position.x, 200);
  further = 10;
  beam.update(s, 1, 1 / 60);
  assert.ok(beam.tip.position.x > 200 && beam.tip.position.x < 205);
  beam.update(s, 1, 1);
  assert.ok(Math.abs(beam.tip.position.x - 210) < 0.01);
  s.channelOn = null;
  beam.update(s, 1, 1 / 60);
  assert.equal(beam.corner.visible, false);
  const knobs = (look: string) => { beam.setLook({ ...ab, look }); return beam.mat.uniforms.uCore.value; };
  assert.notEqual(knobs('phaser'), knobs('tractor'));
});
