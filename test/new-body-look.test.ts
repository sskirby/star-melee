// How a central body that changes into another looks (src/views/central-body.ts, src/fx/reveal.ts, src/fx/launch-flame.ts), in the
// real renderer. The rules: test/new-body.test.ts. That its shaders compile: e2e/effects.spec.ts.
import './fakes/no-pictures.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Mesh, ShaderMaterial, type MeshBasicMaterial } from 'three';
import { openGame } from './bare-game.ts';
import { BetweenSteps } from '../src/between-steps.ts';
import type { CentralBodyView } from '../src/views/central-body.ts';
import type { CentralBodyKind } from '../src/types.ts';

/** (The wreck of the lost ship makes a picture, which nothing here looks at.) */
Object.assign(globalThis, { ImageData: class {} });

/** A melee whose first body is of one kind and the next of another, a moment after a ship was lost. */
async function afterLoss({ from = 'star', to = 'planet', armed = false }: { from?: CentralBodyKind; to?: CentralBodyKind; armed?: boolean } = {}) {
  const { game: k } = await openGame(armed ? { tweaks: { 'config/game.json': { centralBody: { minefield: { share: 1 }, defensePlatforms: { perPlanet: 2 } } } } } : {});
  k.setMode('melee');
  k.setArena({ changing: true });
  for (let seed = 1; ; seed++) {
    k.startMatch({ seed });
    if (k.world!.theme.centralBody.kind !== from) continue;
    k.world!.damageShip(k.world!.ships[0], 9999);
    if (k.world!.bodyChange?.to.kind === to) break;
  }
  k.startsIn = 0;
  k.setRendering(true);
  /** (Nobody else is lost meanwhile.) */
  const play = (seconds: number) => { for (const s of k.world!.ships) s.invuln = 99; for (let i = 0; i < Math.round(seconds * 60); i++) k.tick(1 / 60); };
  return { k, w: k.world!, r: k.renderer, play };
}
const linesOf = (v: CentralBodyView) => v.reveal.line.value / v.obj.scale.x / v.body.radius;
const shadersOf = (v: CentralBodyView) => { const all: ShaderMaterial[] = []; v.obj.traverse((o) => { if (o instanceof Mesh && o.material instanceof ShaderMaterial) all.push(o.material); }); return all; };

test('halfway both bodies are there, on two sides of the same line', async () => {
  const { r, play } = await afterLoss();
  play(1.5);
  assert.deepEqual(r.bodies.map((v) => v.reveal.side.value).sort(), [-1, 1]);
  const [a, b] = r.bodies.map((v) => v.reveal.line.value);
  assert.ok(Math.abs(a - b) < 1e-6);
});

for (const [from, to] of [['star', 'planet'], ['planet', 'blackHole'], ['blackHole', 'star']] as const) test(`every part of both is cut off along the line (${from} to ${to})`, async () => {
  const { r, play } = await afterLoss({ from, to });
  play(1);
  for (const v of r.bodies) for (const m of shadersOf(v)) assert.equal(m.uniforms.revealLine, v.reveal.line);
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
  const { material } = r.bodies[0].gravityRings.children[0] as Mesh<never, MeshBasicMaterial>, whole = material.opacity;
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
  const between = new BetweenSteps(w), before = [w.centralBody.r, w.bodyChange!.since];
  w.step();
  const after = [w.centralBody.r, w.bodyChange!.since];
  between.draw(0.5, () => [w.centralBody.r, w.bodyChange!.since].forEach((x, i) => assert.ok(Math.abs(x - (before[i] + after[i]) / 2) < 1e-9)));
  assert.deepEqual([w.centralBody.r, w.bodyChange!.since], after);
});

for (const what of ['mines', 'platforms'] as const) test(`${what} are launched small, with a flame that goes out before they are in their orbits`, async () => {
  const { w, r, play } = await afterLoss({ armed: true });
  play(2.5);
  const { obj } = r.views.get(w[what][0].id)!, flame = obj.children.at(-1)!;
  assert.ok(flame.visible && obj.scale.x < 0.6, `${obj.scale.x}`);
  play(3);
  assert.deepEqual([flame.visible, obj.scale.x], [false, 1]);
});
