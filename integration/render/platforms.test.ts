// What the real Renderer (src/render/render.ts) has in its scene, and how it moves: the platforms that shoot, and mines.
// Nothing is drawn (integration/support/scene-game.ts), so how it looks, and that the shaders compile, is checked in e2e/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Mesh, MeshBasicMaterial } from 'three';
import type { BufferGeometry, Object3D, RingGeometry } from 'three';
import { openGame } from '../support/bare-game.ts';
import { seated } from '../../unit/src/sim/arena.ts';
import { radians } from '../../src/maths/angles.ts';
import { BEAM_HEIGHT } from '../../src/render/fx/beams.ts';
import { NO_SIDE, type Side, THEIRS } from '../../src/sim/world/sides.ts';
import type { Mine, Platform } from '../../src/sim/world/entities.ts';
import type { PlatformConfig } from '../../src/config/mission-types.ts';
import { drawnMatch, near, play, fighting, layMines, use } from '../support/scene-game.ts';

/** How far each ring round a platform of this side reaches. */
async function ringsOfAPlatform(side: Side, spec: PlatformConfig): Promise<number[]> {
  const { game: k } = await openGame();
  const w = drawnMatch(k, seated(k.config.ships.slice(0, 2), { humans: [true, true] }), {
    defenses: false,
    platforms: { side, count: 1, spec },
  });
  play(k, 1);
  const rings = (k.renderer.views.get(w.platforms[0].id)!.obj.children as Mesh<BufferGeometry>[]).filter(
    (m) => m.geometry?.type === 'RingGeometry',
  );
  return rings.map((m) => (m.geometry as RingGeometry).parameters.outerRadius);
}

test("a ring shows how far a platform shoots that is nobody's", async () => {
  const { defensePlatforms } = (await openGame()).game.config.game.centralBody;
  assert.deepEqual(await ringsOfAPlatform(NO_SIDE, defensePlatforms!), [defensePlatforms!.range]);
});

test('there is no ring round a platform of a side', async () => {
  const { platforms } = (await openGame()).game.config.campaign;
  assert.deepEqual(await ringsOfAPlatform(THEIRS, platforms), []);
});

/** A fight with two platforms of one side, which has been drawn. */
async function besidePlatforms() {
  const { game: k } = await openGame(),
    { ships, campaign } = k.config;
  const w = drawnMatch(k, seated(ships.slice(0, 2), { humans: [true, true] }), {
    platforms: { side: THEIRS, count: 2, spec: campaign.platforms },
  });
  play(k, 1);
  const draw = (p: Platform) => {
    const view = k.renderer.views.get(p.id)!;
    view.update(p, w, 0);
    return view.obj.children[0];
  };
  return { k, spec: campaign.platforms, platforms: w.platforms, draw };
}
/** How far each petal of a platform's gun is swung out. */
const petals = (model: Object3D) => model.children.filter((o) => o.type === 'Group').map((o) => Math.abs(o.rotation.z));

test('a beam with an absurd reach has an aiming line of no more than 400 dashes', async () => {
  const { AimingLine } = await import('../../src/render/fx/aiming-line.ts');
  const [dashes] = new AimingLine('#ffffff', 1e6).obj.children as Mesh<BufferGeometry>[];
  assert.equal(dashes.geometry.index!.count / 6, 400);
});

test('all of a platform turns to where it aims', async () => {
  const {
    platforms: [p],
    draw,
  } = await besidePlatforms();
  p.angle = radians(1.25);
  assert.equal(draw(p).rotation.z, 1.25);
});

test('the petals of a platform open while it charges, and fold again once it has fired', async () => {
  const {
    platforms: [p],
    spec,
    draw,
  } = await besidePlatforms();
  p.aim = 0;
  const folded = petals(draw(p));
  assert.equal(folded.length, 4);
  p.aim = spec.aimSeconds / 2;
  const open = petals(draw(p));
  assert.ok(
    open.every((angle, i) => angle > folded[i] + 0.5),
    `${folded} to ${open}`,
  );
  p.aim = 0;
  assert.deepEqual(petals(draw(p)), folded);
});

test('only the platform that aims lights up', async () => {
  const {
    platforms: [p, other],
    spec,
    draw,
  } = await besidePlatforms();
  p.aim = spec.aimSeconds / 2;
  other.aim = 0;
  const [aiming, resting] = [p, other].map(draw).map((model) => {
    // (both are drawn before either is looked at)
    let red = 0;
    model.traverse((o) => {
      if (o instanceof Mesh && o.material instanceof MeshBasicMaterial && o.material.userData.live)
        red = o.material.color.r;
    });
    return red;
  });
  assert.ok(aiming > resting * 1.4, `${aiming} and ${resting}`);
});

/** The shapes that a platform's model is made of. */
function shapesOf(model: Object3D) {
  const all: BufferGeometry[] = [];
  model.traverse((o) => {
    if (o instanceof Mesh) all.push(o.geometry);
  });
  assert.ok(all.length);
  return all;
}

test('platforms share their shapes', async () => {
  const {
      platforms: [p, other],
      draw,
    } = await besidePlatforms(),
    its = shapesOf(draw(other));
  assert.ok(shapesOf(draw(p)).every((shape, i) => shape === its[i]));
});

test('a platform that is shot down leaves the shapes to the others', async () => {
  const {
    k,
    platforms: [p],
    draw,
  } = await besidePlatforms();
  let freed = 0;
  for (const shape of shapesOf(draw(p))) shape.addEventListener('dispose', () => freed++);
  p.alive = false;
  play(k, 2);
  assert.equal(freed, 0);
});

test('a mine with another trigger needs another view, as its ring is as wide', async () => {
  const { builtFrom } = await import('../../src/render/views/index.ts'),
    spec = (await openGame()).game.config.campaign.mines;
  const mine = (trigger: number) => builtFrom({ kind: 'mine', r: spec.radius, spec: { ...spec, trigger } } as Mine);
  assert.notEqual(mine(200), mine(70));
});

for (const [what, change] of [
  ['range', { range: 300 }],
  ['color', { color: '#00ff00' }],
] as const) {
  test(`a platform with another ${what} needs another view`, async () => {
    const { builtFrom } = await import('../../src/render/views/index.ts'),
      {
        platforms: [p],
      } = await besidePlatforms();
    assert.notEqual(builtFrom({ ...p, spec: { ...p.spec, ...change } }), builtFrom(p));
  });
}

/** A platform that rests, a frame in. `line`: how many parts of its aiming line show. */
async function platform() {
  const { game: k } = await openGame(),
    { ships, campaign } = k.config;
  const w = drawnMatch(k, seated(ships.slice(0, 2), { humans: [true, true] }), {
      platforms: { side: THEIRS, count: 2, spec: campaign.platforms },
    }),
    [p] = w.platforms,
    before = k.renderer.scene.children.length;
  play(k, 1);
  const view = k.renderer.views.get(p.id)!,
    line = () => view.obj.children[1].children.filter((o) => o.visible).length;
  assert.ok(view);
  p.aim = 0;
  p.rest = 5;
  play(k, 2);
  return { k, w, p, view, line, before, spec: campaign.platforms };
}
/** The platform aims, and its line shows: the `dashes` and the `fill`. `long`: how far the dashes reach. */
async function aiming() {
  const f = await platform(),
    { k, w, p, view } = f;
  p.aim = 0.5;
  play(k, 2);
  const [dashes, fill] = view.obj.children[1].children as Mesh<BufferGeometry>[];
  const dash = 27,
    long = () => (dashes.geometry.drawRange.count / 6) * dash;
  /** Draw the platform as it now is. */
  const draw = () => k.renderer.views.get(p.id)!.update(p, w, 0);
  return { ...f, dashes, fill, dash, long, draw };
}

// The line is where the beam will be: as high, from the gun, and no further than the planet or the beam's reach.
test('a platform shows its aiming line only while it aims', async () => {
  assert.equal((await platform()).line(), 0);
  const { line } = await aiming();
  assert.equal(line(), 2, 'the dashes and what has filled up');
});

test("a platform's aiming line is as high as the beam will be, and over the ships", async () => {
  const { dashes, fill } = await aiming();
  dashes.geometry.computeBoundingBox();
  assert.equal(dashes.geometry.boundingBox!.max.z, BEAM_HEIGHT);
  assert.ok(
    [dashes, fill].every((m) => m.renderOrder > 0 && !(m.material as MeshBasicMaterial).depthTest),
    'over the ships',
  );
});

test("a platform's aiming line goes no further than the planet, or the beam's reach", async () => {
  const { p, spec, long, draw, dash } = await aiming();
  p.angle = radians(p.orbit + Math.PI);
  draw();
  near(long(), spec.height - spec.radius, dash, 'to the planet');
  p.angle = p.orbit;
  p.aim = spec.aimSeconds / 4;
  draw();
  near(long(), spec.range, dash, 'its whole reach');
});

test("a platform's aiming line fills as it aims", async () => {
  const { p, spec, fill, draw } = await aiming();
  p.angle = p.orbit;
  p.aim = spec.aimSeconds / 4;
  draw();
  near(fill.scale.x, spec.range * 0.75, 1, 'filled');
});

test("a platform's bar shows what is left of it", async () => {
  const { p, view, spec, draw } = await aiming(),
    bar = view.obj.children[3];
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

test('a mine turns slowly', async () => {
  const { w, r } = await fighting(['scrap_crusher', 'mire_leech']);
  layMines(w.ships[1]);
  use(w, w.ships[1], 'secondary');
  const [mine] = w.projectiles;
  r.render(w, 0);
  const { obj } = r.views.get(mine.id)!,
    before = obj.rotation.z;
  r.render(w, 0.1);
  near(obj.rotation.z - before, 0.2, 1e-9);
});
