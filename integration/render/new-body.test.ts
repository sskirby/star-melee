// How a central body that changes into another looks (src/render/views/central-body.ts, src/render/fx/reveal.ts, src/render/fx/launch-flame.ts, src/render/fx/bend-ring.ts), in the
// real renderer. The rules: unit/src/sim/hazards/new-body.test.ts. That its shaders compile: e2e/render/effects.spec.ts.
import '../../unit/support/fakes/no-pictures.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Mesh, RingGeometry, ShaderMaterial, type MeshBasicMaterial } from 'three';
import { openGame } from '../support/bare-game.ts';
import { parts } from '../support/scene-game.ts';
import type { Game } from '../../src/app/main.ts';
import { unhurt } from '../../unit/src/sim/arena.ts';
import { BetweenSteps } from '../../src/render/between-steps.ts';
import { waveReach } from '../../src/sim/asteroid/bend.ts';
import { speedOf } from '../../src/sim/space/motion.ts';
import type { Moving, Point } from '../../src/sim/space/motion.ts';
import type { CentralBodyView } from '../../src/render/views/central-body.ts';
import type { CentralBodyKind } from '../../src/config/types.ts';

/** (The wreck of the lost ship makes a picture, which nothing here looks at.) */
Object.assign(globalThis, { ImageData: class {} });

/** Lose a ship in the first match (after `skip` such ones) in which that turns a `from` in the middle into a `to`. */
function loseAShipAsTheBodyChanges(
  k: Game,
  { from, to, skip }: { from: CentralBodyKind; to: CentralBodyKind; skip: number },
): void {
  for (let seed = 1; ; seed++) {
    k.startMatch({ seed });
    if (k.world!.theme.centralBody.kind !== from) continue;
    k.world!.damageShip(k.world!.ships[0], 9999);
    if (k.world!.bodyChange?.to.kind === to && skip-- <= 0) break;
  }
}

/** A melee whose first body is of one kind and the next of another, a moment after a ship was lost: the first such fight, after `skip` others. */
async function afterLoss({
  from = 'star',
  to = 'planet',
  armed = false,
  skip = 0,
}: {
  from?: CentralBodyKind;
  to?: CentralBodyKind;
  armed?: boolean;
  skip?: number;
} = {}) {
  const { game: k } = await openGame(
    armed
      ? {
          tweaks: {
            'config/game.json': { centralBody: { minefield: { share: 1 }, defensePlatforms: { perPlanet: 2 } } },
          },
        }
      : {},
  );
  k.setMode('melee');
  k.setArena({ changing: true });
  loseAShipAsTheBodyChanges(k, { from, to, skip });
  k.startsIn = 0;
  k.setRendering(true);
  /** (Nobody else is lost meanwhile: made safe on every tick, as an ability that does so for a moment ends it.) */
  const play = (seconds: number) => {
    for (let i = 0; i < Math.round(seconds * 60); i++) {
      unhurt(k.world!.ships);
      for (const s of k.world!.ships) s.crew = Math.max(s.crew, 1);
      k.tick(1 / 60);
    }
  };
  return { k, w: k.world!, r: k.renderer, play };
}
const linesOf = (v: CentralBodyView) => v.reveal.line.value / v.obj.scale.x / v.body.radius;
const shadersOf = (v: CentralBodyView) =>
  parts(v.obj, (m) => (m instanceof Mesh && m.material instanceof ShaderMaterial ? m.material : undefined));

test('halfway both bodies are there, on two sides of the same line', async () => {
  const { r, play } = await afterLoss();
  play(1.5);
  assert.deepEqual(r.bodies.map((v) => v.reveal.side.value).sort(), [-1, 1]);
  const [a, b] = r.bodies.map((v) => v.reveal.line.value);
  assert.ok(Math.abs(a - b) < 1e-6);
});

for (const [from, to] of [
  ['star', 'planet'],
  ['planet', 'blackHole'],
  ['blackHole', 'star'],
] as const)
  test(`every part of both is cut off along the line (${from} to ${to})`, async () => {
    const { r, play } = await afterLoss({ from, to });
    play(1);
    for (const v of r.bodies) for (const m of shadersOf(v)) assert.equal(m.uniforms.revealLine, v.reveal.line);
  });

test('halfway through the change, the line is at the middle of the body', async () => {
  const { k, w, r, play } = await afterLoss();
  play(k.config.game.centralBody.change.delaySeconds);
  while (w.bodyChange!.since < k.config.game.centralBody.change.seconds / 2) play(1 / 60);
  assert.ok(Math.abs(linesOf(r.bodies[0])) < 0.1, `${linesOf(r.bodies[0])} radii`);
});

test('nothing of the new body shows before the old one starts to go', async () => {
  const { r, play } = await afterLoss({ from: 'planet', to: 'blackHole' });
  play(0.2);
  assert.ok(linesOf(r.bodies.at(-1)!) < -3.5, `${linesOf(r.bodies.at(-1)!)} radii`);
});

test('the old body is freed once it is gone', async () => {
  const { r, play } = await afterLoss();
  play(0.1);
  const [old] = r.bodies;
  let freed = 0;
  shadersOf(old)[0].addEventListener('dispose', () => freed++);
  play(4);
  assert.deepEqual([r.bodies.length, freed, old.obj.parent], [1, 1, null]);
});

test('the rings of its pull fade as it goes', async () => {
  const { r, play } = await afterLoss();
  play(0.1);
  const { material } = r.bodies[0].gravityRings.children[0] as Mesh<never, MeshBasicMaterial>,
    whole = material.opacity;
  play(1.4);
  assert.ok(material.opacity < whole * 0.7);
});

test('sparks bounce off the body as big as it is at that moment', async () => {
  const { w, r, play } = await afterLoss();
  play(1.5);
  assert.ok(Math.abs(r.ground.r - w.centralBody.r) < 1.5);
  play(2);
  assert.equal(r.ground.r, w.centralBody.r);
});

test('it grows and its line moves between two steps too', async () => {
  const { w, play } = await afterLoss();
  play(1);
  const between = new BetweenSteps(w),
    sizeAndAge = () => [w.centralBody.r, w.bodyChange!.since],
    before = sizeAndAge();
  w.step();
  const after = sizeAndAge();
  between.withWorldAt(0.5, () =>
    sizeAndAge().forEach((x, i) => assert.ok(Math.abs(x - (before[i] + after[i]) / 2) < 1e-9)),
  );
  assert.deepEqual(sizeAndAge(), after);
});

/** How squarely a place beside the middle of `e` is behind it, as it flies: 1 right behind, -1 in front. */
const behind = (e: Moving, at: Point) => -(at.x * e.vx + at.y * e.vy) / (Math.hypot(at.x, at.y) * speedOf(e));

for (const what of ['mines', 'platforms'] as const) {
  /** One of a new planet's, `seconds` after the loss, and what it is drawn with. */
  const launched = async (seconds: number) => {
    const { w, r, play } = await afterLoss({ armed: true });
    play(seconds);
    const [e] = w[what],
      { obj } = r.views.get(e.id)!,
      rings = parts(obj, (m) =>
        m instanceof Mesh && m.geometry instanceof RingGeometry
          ? (m as Mesh<RingGeometry, MeshBasicMaterial>)
          : undefined,
      );
    return { e, r, obj, flame: obj.children.at(-1)!, ring: rings[0].material.opacity, play };
  };

  test(`${what} are launched small, and are full grown in their orbits`, async () => {
    const { obj, play } = await launched(2.5);
    assert.ok(obj.scale.x < 0.6, `${obj.scale.x}`);
    play(3);
    assert.equal(obj.scale.x, 1);
  });

  test(`the engines of ${what} burn, and go out just before they are in their orbits`, async () => {
    assert.equal((await launched(2.5)).flame.visible, true);
    const { e, flame } = await launched(4.35);
    assert.ok(e.presence < 1);
    assert.equal(flame.visible, false);
  });

  test(`${what} dive without a flame`, async () => {
    const { w, r, play } = await afterLoss({ from: 'planet', to: 'star', armed: true });
    play(1.2);
    const [e] = w[what];
    assert.equal(e.leaving, 'dive');
    assert.equal(r.views.get(e.id)!.obj.children.at(-1)!.visible, false);
  });

  test(`the flame of ${what} is at the end that they fly away from`, async () => {
    const { e, flame } = await launched(2.5);
    assert.ok(behind(e, flame.position) > 0.99, `${behind(e, flame.position)}`);
    assert.ok(Math.abs(flame.position.length() - e.r) < 1e-6, `${flame.position.length()} from the middle`);
  });

  test(`the sparks of ${what} come from the flame`, async () => {
    const { e, r, obj, flame, play } = await launched(2.5),
      sparks: { x: number; y: number }[] = [];
    r.spawnParticles = ({ x, y }) => {
      sparks.push({ x: x - e.x, y: y - e.y });
    };
    play(1 / 60);
    const { x, y } = flame.position,
      size = obj.scale.x;
    assert.ok(
      sparks.some((s) => Math.hypot(s.x - x * size, s.y - y * size) < 0.5),
      JSON.stringify(sparks),
    );
  });

  test(`the ring round ${what} is faint until they are armed`, async () => {
    const [low, nearly, there] = [(await launched(2.5)).ring, (await launched(4.35)).ring, (await launched(5.5)).ring];
    assert.equal(low, 0);
    assert.ok(nearly > 0 && nearly < there / 2, `${nearly} of ${there}`);
  });
}

/** ...and the asteroids of the new body are laid out another way, or as before. */
async function rocks(bend: boolean) {
  for (let skip = 0; ; skip++) {
    const p = await afterLoss({ skip });
    p.play(1);
    if ((p.w.bendingSince !== null) === bend) return p;
  }
}

test('a ring spreads as far as the asteroids have begun to bend', async () => {
  const { w, r, play } = await rocks(true),
    ring = r.bendRing.obj;
  play(0.5);
  assert.equal(ring.visible, true);
  assert.ok(Math.abs(ring.scale.x - waveReach(w)!) < 10, `${ring.scale.x}`);
});

test('it is faint, and fades as it goes', async () => {
  const { r, play } = await rocks(true),
    { material } = r.bendRing.obj,
    near = material.opacity;
  play(1);
  assert.ok(near < 0.25 && material.opacity < near * 0.8, `${near}, then ${material.opacity}`);
});

test('it goes on until it has reached every corner of the arena', async () => {
  const { w, r, play } = await rocks(true),
    ring = r.bendRing.obj,
    all = w.arena.farthest / w.game.asteroids.bend.waveSpeed;
  play(all - 1);
  assert.equal(ring.visible, true);
  play(1);
  assert.equal(ring.visible, false);
});

test('there is no ring if the asteroids stay as they are', async () => {
  const { r } = await rocks(false);
  assert.equal(r.bendRing.obj.visible, false);
});
