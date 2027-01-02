// Names of looks come from the config, so any text at all can turn up in one. (Drones need a page to be built in: integration/render/scene.test.ts.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { buildProjectile } from '../../../../src/render/models/props.ts';
import { HeldBeam, instantBeam } from '../../../../src/render/fx/beams.ts';
import { standInHost } from './fakes/host.ts';
import { loadConfig } from '../../../../src/config/config.ts';
import { near, readJson } from '../../../support/helpers.ts';
import { Fight } from '../../../../src/sim/fight.ts';
import { BEAM_GLOW } from '../../../../src/sim/space/beam-shape.ts';
import { radians } from '../../../../src/maths/angles.ts';
import type { ChannelAbility } from '../../../../src/config/types.ts';

test('a look named like something every object has is drawn as any other unknown one', () => {
  const { game, ships } = loadConfig(readJson);
  const { arena } = new Fight(game, [ships[0], ships[1]], { seed: 1 });
  const host = standInHost({ arena });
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
  const host = standInHost();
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

/** A sheathed beam held 200 long, just drawn: its ship, its parts, where it last sparked, and a hull that can grow under its end. */
function heldSheathed() {
  const { game, ships } = loaded;
  const w = new Fight(game, [ships.find((s) => s.id === 'concord_explorer')!, ships[0]], { seed: 1 }),
    [s] = w.ships;
  const at = { sparks: { x: 0, y: 0 }, further: 0 };
  const beam = new HeldBeam(
    standInHost({
      particles: ({ x, y }) => {
        at.sparks = { x, y };
      },
      arena: w.arena,
      toHull: (on, _x, _y, _angle, length) =>
        length +
        (new Map([
          [5, 30],
          [6, at.further],
        ]).get(on!) ?? 0),
    }),
  );
  const ab = s.cfg.primary as ChannelAbility;
  Object.assign(s, { x: 100, y: 50, angle: radians(1), channel: ab, channelAim: radians(0.15), channelLength: 200 });
  const draw = (seconds = 1 / 60) => beam.update(s, 1, seconds);
  draw();
  return { s, ab, beam, at, draw };
}
const bounce = (on: number | null) => ({ angle: radians(1.15 + 2), length: 90, on });
/** The same bounced, to go on from there, up and back. */
function bouncedSheathed() {
  const one = heldSheathed();
  one.s.channelBounce = bounce(null);
  one.draw();
  return one;
}

test('a held beam is drawn out of the hull along its aim', () => {
  const { s, beam } = heldSheathed();
  near(beam.group.rotation.z, 1.15, 1e-9);
  near(beam.group.position.x, 100 + Math.cos(1.15) * s.r, 1e-9);
});

test('a held beam is drawn as wide as its look', () => {
  const { ab, beam } = heldSheathed();
  beam.geo.computeBoundingBox();
  near(beam.geo.boundingBox!.max.y, ab.width * BEAM_GLOW.sheathed, 1e-3);
});

test('a bounced beam goes on from its corner', () => {
  const { beam } = bouncedSheathed();
  assert.equal(beam.corner.visible, true);
  assert.deepEqual(
    [beam.corner.position.x, beam.corner.scale.x, beam.corner.material.color.r],
    [200, beam.muzzle.scale.x, beam.muzzle.material.color.r],
  );
  assert.ok(beam.tip.position.distanceTo(new THREE.Vector3(200 + 90 * Math.cos(2), 90 * Math.sin(2), 0)) < 1e-9);
  assert.equal(beam.mat.uniforms.uLen.value, 290);
});

test('a bounced beam sparks where it ends', () => {
  const { beam, at } = bouncedSheathed(),
    tip = beam.group.localToWorld(beam.tip.position.clone());
  assert.ok(Math.hypot(at.sparks.x - tip.x, at.sparks.y - tip.y) < 1e-6);
});

/** The drawn beam is a strip of pairs of corners. This is how far the middle of pair `i` is from its corner, 200 along. */
function fromTheCorner(at: Corners, i: number) {
  return Math.hypot((at.getX(2 * i) + at.getX(2 * i + 1)) / 2 - 200, (at.getY(2 * i) + at.getY(2 * i + 1)) / 2);
}
/** How wide the strip is at pair `i`. */
const widthAt = (at: Corners, i: number) =>
  Math.hypot(at.getX(2 * i + 1) - at.getX(2 * i), at.getY(2 * i + 1) - at.getY(2 * i));
type Corners = THREE.BufferGeometry['attributes'][string];

test('a bounced beam turns sharply at its corner', () => {
  const at = bouncedSheathed().beam.geo.attributes.position;
  assert.ok(fromTheCorner(at, 15) < 1e-3 && fromTheCorner(at, 16) < 1e-3);
});

test('a bounced beam is as wide after its corner', () => {
  const { ab, beam } = bouncedSheathed();
  near(widthAt(beam.geo.attributes.position, 16), 2 * ab.width * BEAM_GLOW.sheathed, 1e-3, 'wide');
});

test('a beam that does no damage has no corner, whatever the last beam left', () => {
  const { s, ab, beam, draw } = bouncedSheathed();
  s.channel = { ...ab, damagePerSecond: 0 };
  draw();
  assert.equal(beam.corner.visible, false);
});

/** The bounced beam ending on a hull 30 beyond where it would. */
function onAHull() {
  const one = bouncedSheathed(),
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
  near(beam.tip.position.x, 210, 0.01);
});

test('a beam that no longer bounces has no corner', () => {
  const { s, beam, draw } = straightOnAHull();
  s.channelOn = null;
  draw();
  assert.equal(beam.corner.visible, false);
});

test('a sheathed and a tractor beam are drawn each in its own way', () => {
  const { ab, beam } = heldSheathed();
  const knobs = (look: string) => {
    beam.setLook({ ...ab, look });
    return beam.mat.uniforms.uCore.value;
  };
  assert.notEqual(knobs('sheathed'), knobs('tractor'));
});
