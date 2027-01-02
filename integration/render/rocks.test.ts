// What the real Renderer (src/render/render.ts) has in its scene, and how it moves: rocks, a claw's catch, decoys, limpets and power-ups.
// Nothing is drawn (integration/support/scene-game.ts), so how it looks, and that the shaders compile, is checked in e2e/.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { Box3, Mesh, Quaternion, Raycaster, Vector3 } from 'three';
import type { BufferAttribute, Object3D, ShaderMaterial } from 'three';
import { openGame } from '../support/bare-game.ts';
import { byId, put } from '../../unit/src/sim/arena.ts';
import { ability } from '../../unit/support/helpers.ts';
import { PARTS, PART_NAMES } from '../../src/sim/world/parts.ts';
import { summon } from '../../src/sim/abilities/summon.ts';
import { destroyLimpets } from '../../src/sim/ship/limpets.ts';
import { fizzleDrone } from '../../src/sim/drone/drone.ts';
import { spawnPowerUp } from '../../src/sim/hazards/power-up.ts';
import { radians } from '../../src/maths/angles.ts';
import type { Point } from '../../src/sim/space/motion.ts';
import type { Game } from '../../src/app/main.ts';
import type { AsteroidView } from '../../src/render/views/asteroid.ts';
import type { PowerUpView } from '../../src/render/views/power-up.ts';
import type { SolidMesh } from '../../src/render/views/view.ts';
import type { ShipModel } from '../../src/render/models/models.ts';
import type { Limpet, Ship } from '../../src/sim/world/entities.ts';
import type { SummonAbility } from '../../src/config/types.ts';
import {
  NO_KEYS,
  attackFlagship,
  fight,
  fighting,
  near,
  parts,
  play,
  playUntil,
  shared,
  use,
} from '../support/scene-game.ts';
import type { Renderer } from '../../src/render/render.ts';
import { OURS } from '../../src/sim/world/sides.ts';
import { shipNumber } from '../../src/sim/world/seats.ts';

const { LIMPET, EXHAUST } = await import('../../src/render/models/props.ts'); // (once bare-game.ts has made a page: some of what it needs looks for one as it loads)
type World = NonNullable<Game['world']>;

const rockOf = (k: Game, id: number) => k.renderer.views.get(id) as AsteroidView;

/** Use the ability of this type, whichever button it is on, on a full battery. */
function useOf(w: World, s: Ship, type: string): void {
  use(w, s, s.cfg.primary?.type === type ? 'primary' : 'secondary');
}

/** A Marlin's decoy, captured, among one rock. `load` has the renderer go over the world as after loadWorld. */
async function capturedDecoy() {
  const {
      k,
      w,
      r: { views },
    } = await fighting(['polite_disagreement', 'red_marlin'], 5),
    [captor, marlin] = w.ships;
  w.asteroids.length = 1; // one to keep, none in the way
  const [rock] = w.asteroids;
  const load = () => {
    w.loads++;
    k.tick(1 / 60);
  }; // as loadWorld does

  Object.assign(captor, { x: marlin.x + 150, y: marlin.y });
  useOf(w, marlin, 'summon');
  k.tick(1 / 60);
  const [decoy] = w.drones,
    launched = views.get(decoy.id),
    rockView = views.get(rock.id);
  const lookOf = (id: number) => parts(views.get(id)!.obj, (m) => m.geometry);
  const marlinShapes = lookOf(decoy.id);
  useOf(w, captor, 'area');
  k.tick(1 / 60);
  assert.equal(decoy.owner, captor);
  return { k, w, views, captor, marlin, rock, decoy, launched, rockView, lookOf, marlinShapes, load };
}

test('a captured decoy keeps its look when a world is loaded, and so does a rock', async () => {
  const { views, rock, decoy, launched, rockView, load } = await capturedDecoy();
  load();
  assert.ok(launched && rockView && views.get(decoy.id) === launched && views.get(rock.id) === rockView);
});

test('two decoys of different ships that swap ids are drawn afresh, and a rock is not', async () => {
  const captured = await capturedDecoy(),
    { views, rock, decoy, rockView, lookOf, marlinShapes, load } = captured;
  load();
  // Another decoy, made the captor's own by hand (it launches none), and the captured one swap ids.
  const other = secondDecoy(captured),
    before = [views.get(decoy.id), views.get(other.id)];
  [decoy.id, other.id] = [other.id, decoy.id];
  load();
  for (const d of [decoy, other]) assert.ok(!before.includes(views.get(d.id)), 'drawn afresh');
  assert.equal(views.get(rock.id), rockView);
  const now = lookOf(decoy.id);
  assert.ok(now.length === marlinShapes.length && now.every((g, i) => g === marlinShapes[i]), "still a Marlin's");
});

/** A second decoy, which the captor did not launch but is made to own. */
function secondDecoy({ k, w, captor, marlin }: Awaited<ReturnType<typeof capturedDecoy>>) {
  captor.x += 1000;
  useOf(w, marlin, 'summon');
  const other = w.drones.find((d) => d.owner === marlin)!;
  other.owner = captor;
  k.tick(1 / 60);
  return other;
}

/** A limpet of the first player's, that hit a hull here. */
const limpetOn = (id: number, x: number, y: number, r = 8): Limpet => ({
  id,
  does: ability(byId('mire_leech'), 'secondary', 'summon').limpet!,
  x,
  y,
  r,
  player: shipNumber(0),
  hull: '#ffffff',
});

/** The limpets drawn on a ship's hull. */
const limpetsOn = (r: Renderer, s: Ship): Object3D[] =>
  r.shipView(s.id)!.model.body.getObjectsByProperty('name', LIMPET);
/** Where in the arena this is drawn. */
const placeOf = (o: Object3D) => o.getWorldPosition(new Vector3());
/** The bursts that the renderer shows from now on, and no longer draws: where each is. */
function watchBursts(t: TestContext, r: Renderer) {
  const { mock } = t.mock.method(r, 'flash', (_at: Point) => {});
  return () => mock.calls.map((call) => call.arguments[0]);
}

/** Three limpets hold a ship, all of which came at it from one side. */
async function latched() {
  const { w, r } = await fighting(['mire_leech', 'kharr_raptor'], 5),
    [s, t] = w.ships;
  w.asteroids.length = 0;
  for (let i = 0; i < 3; i++) {
    use(w, s, 'secondary');
    Object.assign(w.drones.at(-1)!, { x: t.x + t.r / 2, y: t.y }); // all from one side
    w.step([NO_KEYS, NO_KEYS]);
  }
  assert.equal(t.limpets?.length, 3);
  r.render(w, 0);
  const { model } = r.shipView(t.id)!,
    on = limpetsOn(r, t);
  assert.equal(on.length, 3);
  return { w, r, t, model, on, at: on.map(placeOf) };
}
const threeLimpets = shared(latched);

test('limpets sit on the hull of the ship they hold, apart from each other, with their engines off', async () => {
  const { t, on, at } = await threeLimpets();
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
  const now = placeOf(on[0]);
  near(now.x - t.x, -(at[0].y - t.y), 3);
  near(now.y - t.y, at[0].x - t.x, 3);
});

test('limpets are hidden by the cloak of their ship, and gone from its hull once they are gone from the world', async () => {
  const { w, r, t, model } = await threeLimpets();
  t.cloak = 5;
  r.render(w, 0);
  assert.equal(model.body.visible, false);
  delete t.limpets; // as when a snapshot replaces the world
  r.render(w, 0);
  assert.equal(limpetsOn(r, t).length, 0);
});

/** One limpet holds a small ship. `hull`: the space that the ship's solid parts take up. */
const oneLimpet = shared(async () => {
  const { w, r } = await fighting(['mire_leech', 'kharr_raptor'], 5),
    [, t] = w.ships;
  r.render(w, 0);
  const { model } = r.shipView(t.id)!,
    hull = new Box3();
  model.root.updateWorldMatrix(true, true);
  model.body.traverse((o) => {
    if (o instanceof Mesh && o !== model.shield && !model.flames.includes(o)) hull.expandByObject(o);
  });
  t.limpets = [limpetOn(1, t.r / 2, 0)];
  r.render(w, 0);
  const [on] = limpetsOn(r, t);
  return { t, on, hull };
});

test('a limpet is small on a small ship', async () => {
  const { t, on } = await oneLimpet(),
    size = new Box3().setFromObject(on).getSize(new Vector3());
  assert.ok(size.x < t.r, `${size.x} on a ship of ${t.r}`);
});

test("a limpet sits on top of a small ship's hull", async () => {
  const { on, hull } = await oneLimpet(),
    { z } = placeOf(on);
  assert.ok(z > 0 && z < hull.max.z, `at ${z}, the hull from ${hull.min.z} to ${hull.max.z}`);
});

test('a limpet costs little to draw', async () => {
  const { on } = await oneLimpet();
  const meshes = parts(on, (m) => m instanceof Mesh).length;
  assert.ok(meshes <= 6, `${meshes} meshes`);
});

test('a limpet on the nose of a ship sits near its tip', async () => {
  const { w, r } = await fighting(['mire_leech', 'golden_improbability'], 5),
    [, t] = w.ships;
  t.limpets = [limpetOn(1, t.r * 0.8, 0)];
  r.render(w, 0);
  const [on] = limpetsOn(r, t),
    { x, y } = placeOf(on),
    out = Math.hypot(x - t.x, y - t.y);
  assert.ok(out > t.r * 0.9, `${out} from the middle of a ship of ${t.r}`);
});

test('a limpet keeps its seat from one frame to the next', async () => {
  const { w, r, where } = await onAPart(),
    seat = where().parent;
  r.render(w, 0);
  assert.ok(where().parent === seat);
});

/** A limpet that sits on a part of the hull which can move and be shot away. */
async function onAPart() {
  const { w, r } = await fighting(['mire_leech', 'variable_kestrel'], 5),
    [, t] = w.ships;
  t.limpets = [limpetOn(1, t.r, t.r * 0.5)];
  r.render(w, 0);
  const { model } = r.shipView(t.id)!,
    where = () => limpetsOn(r, t)[0],
    part = where().parent!.parent!; // (it is on its seat, which is on the part)
  assert.notEqual(part, model.body);
  return { w, r, t, where, part };
}

test('a limpet moves with the part of the hull it sits on, and goes to another when that is shot away', async () => {
  const { w, r, where, part } = await onAPart(),
    first = where();
  const before = placeOf(first);
  part.position.x += 1;
  assert.ok(placeOf(first).distanceTo(before) > 1, 'moves with it');
  part.position.x -= 1;
  part.visible = false;
  r.render(w, 0);
  assert.notEqual(where().parent!.parent, part);
});

test('a limpet stays put until it turns out to have landed elsewhere', async () => {
  const { w, r, t, where } = await onAPart(),
    [was, seat] = [where(), placeOf(where())];
  r.render(w, 0);
  assert.equal(where(), was, 'and stays put otherwise');
  t.limpets = [limpetOn(1, -t.r, -t.r * 0.5)];
  r.render(w, 0);
  assert.ok(placeOf(where()).distanceTo(seat) > t.r / 2);
});

/** The final fight has begun, and is drawn. */
async function flagshipFight() {
  const { game: k } = await openGame();
  attackFlagship(k, true);
  k.startsIn = 0;
  k.setRendering(true);
  play(k, 2);
  return { k, boss: k.world!.ships.find((s) => s.flagship)! };
}

for (const name of PART_NAMES)
  test(`a limpet on the flagship's ${name} is drawn near the edge of that`, async () => {
    const { k, boss } = await flagshipFight(),
      part = k.world!.parts.find((p) => p.name === name)!,
      { size } = boss.cfg.flagship!,
      { x, y, r } = PARTS[name];
    const far = Math.hypot(x, y),
      [outX, outY] = name === 'hangar' ? [0, 1] : [x / far, y / far]; // (on its side away from the middle of the ship; the nose is ahead of the hangar)
    boss.limpets = [limpetOn(1, (x + outX * r * 0.9) * size, (y + outY * r * 0.9) * size)];
    k.renderer.render(k.world!, 0);
    const at = placeOf(limpetsOn(k.renderer, boss)[0]);
    const off = k.world!.arena.distance(at, part);
    assert.ok(off > part.r * 0.6 && off < part.r * 1.1, `${off} from the middle of a part of ${part.r}`);
  });

/** Is this, on a ship's hull, there to be seen from above, not under something? */
function seenFromAbove(o: Object3D, { body, shield }: ShipModel): boolean {
  body.updateWorldMatrix(true, true);
  o.updateWorldMatrix(true, true);
  const at = o.getWorldPosition(new Vector3()),
    hits = new Raycaster(new Vector3(at.x + 1, at.y, at.z + 1000), new Vector3(0, 0, -1)).intersectObjects([body, o]);
  let first: Object3D | null = hits.find(
    ({ object }) =>
      object !== shield && !['MeshBasicMaterial', 'ShaderMaterial'].includes((object as SolidMesh).material.type),
  )!.object;
  while (first && first !== o) first = first.parent;
  return first === o;
}

test("a limpet sits on top of the flagship's wide decks, not under them", async () => {
  const { k, boss } = await flagshipFight();
  const { size } = boss.cfg.flagship!;
  boss.limpets = [limpetOn(1, 0.6 * size, 0.06 * size)]; // on the hangar, where a deck has no corners
  k.renderer.render(k.world!, 0);
  const [on] = limpetsOn(k.renderer, boss);
  assert.ok(seenFromAbove(on, k.renderer.shipView(boss.id)!.model));
});

/** An enemy's drone, launched and then latched on to the flagship where a deck of its hangar has no corners. */
function droneOnTheHangar(w: World, boss: Ship, ab: SummonAbility) {
  summon(w, w.ships.find((s) => s.side !== boss.side)!, ab);
  const d = w.drones.at(-1)!;
  Object.assign(d, {
    attached: boss,
    drain: 9,
    offX: 0.6 * boss.cfg.flagship!.size,
    offY: 0.06 * boss.cfg.flagship!.size,
  });
  return d;
}

for (const [what, from, slot] of [
  ['leech', 'shard_lattice', 'secondary'],
  ['boarder', 'ravager_hulk', 'secondary'],
] as const)
  test(`a ${what} sits on top of the flagship's wide decks, not under them`, async () => {
    const { k, boss } = await flagshipFight(),
      d = droneOnTheHangar(k.world!, boss, ability(byId(from), slot, 'summon'));
    k.tick(1 / 60);
    assert.ok(seenFromAbove(k.renderer.views.get(d.id)!.obj, k.renderer.shipView(boss.id)!.model));
  });

/** A drone of the first player's has latched on to the other's ship from this side of it (in arena units from its middle), and is drawn. */
async function latchedDrone(from: string, onto: string, x: number, y: number) {
  const { w, r } = await fighting([from, onto], 5),
    [s, t] = w.ships;
  w.asteroids.length = 0;
  use(w, s, s.cfg.primary?.type === 'summon' ? 'primary' : 'secondary');
  w.drones.length = 1;
  const [d] = w.drones;
  Object.assign(d, { x: t.x + x, y: t.y + y, returning: false });
  w.step([NO_KEYS, NO_KEYS]);
  assert.equal(d.attached, t);
  r.render(w, 0);
  return { w, r, t, d, at: r.views.get(d.id)!.obj.position, hull: r.shipView(t.id)!.model.body };
}
/** How far this place is from the nearest corner of a hull, seen from above. */
function besideHull(hull: Object3D, at: Vector3): number {
  const v = new Vector3();
  let nearest = Infinity;
  hull.updateWorldMatrix(true, true);
  hull.traverse((m) => {
    if (!(m instanceof Mesh)) return;
    const corners = m.geometry.attributes.position as BufferAttribute;
    for (let i = 0; i < corners.count; i++) {
      v.fromBufferAttribute(corners, i).applyMatrix4(m.matrixWorld);
      nearest = Math.min(nearest, Math.hypot(v.x - at.x, v.y - at.y));
    }
  });
  return nearest;
}

for (const [what, from] of [
  ['leech', 'shard_lattice'],
  ['boarder', 'ravager_hulk'],
])
  test(`a ${what} beside the thin hull of a small ship is drawn on top of it`, async () => {
    const { at, hull, d } = await latchedDrone(from, 'variable_kestrel', 0, 22),
      off = besideHull(hull, at);
    assert.ok(off < d.r / 2, `${off} from the hull`);
    assert.ok(at.z > 0);
  });

for (const [what, from] of [
  ['leech', 'shard_lattice'],
  ['boarder', 'ravager_hulk'],
])
  test(`a ${what} on a hull points to the middle of the ship`, async () => {
    const { r, t, d, at } = await latchedDrone(from, 'variable_kestrel', 15, 15),
      { rotation } = r.views.get(d.id)!.obj;
    near(rotation.z, Math.atan2(t.y - at.y, t.x - at.x), 0.01);
  });

test('a leech that a rock takes off a hull bursts where it was drawn', async (t) => {
  const { w, r, t: ship, d, at } = await latchedDrone('shard_lattice', 'dawnstar_battleship', 0, 50),
    was = at.clone(),
    bursts = watchBursts(t, r);
  w.spawnAsteroid({ x: ship.x, y: ship.y + ship.r + 19, r: 20, vx: 0, vy: -300 });
  w.step([NO_KEYS, NO_KEYS]);
  assert.equal(d.alive, false);
  r.render(w, 0);
  const off = Math.min(...bursts().map(({ x, y }) => Math.hypot(x - was.x, y - was.y)));
  assert.ok(off < 3, `${off} from where it was`);
});

test('a leech that is spent goes out where it was drawn', async (t) => {
  const { w, r, d, at } = await latchedDrone('shard_lattice', 'dawnstar_battleship', 0, 50),
    was = at.clone(),
    { mock } = t.mock.method(r, 'spawnParticles', (_at: Point) => {});
  fizzleDrone(w, d);
  r.render(w, 0);
  const sparks = mock.calls.map((call) => call.arguments[0]);
  assert.ok(
    sparks.some(({ x, y }) => Math.hypot(x - was.x, y - was.y) < 3),
    `at ${JSON.stringify(sparks)}, not ${was.x}, ${was.y}`,
  );
});

test('a limpet that is knocked off a hull bursts where it was drawn', async (t) => {
  const { w, r } = await fighting(['mire_leech', 'dawnstar_battleship'], 5),
    [, ship] = w.ships;
  ship.limpets = [limpetOn(1000, 0, ship.r * 0.8)];
  r.render(w, 0);
  const was = placeOf(limpetsOn(r, ship)[0]),
    bursts = watchBursts(t, r);
  destroyLimpets(w, ship, () => true);
  r.render(w, 0);
  assert.equal(bursts().length, 1);
  near(bursts()[0].x, was.x, 3);
  near(bursts()[0].y, was.y, 3);
});

test('a limpet keeps clear of a bigger leech that was there first', async () => {
  const { w, r, t, d, at } = await latchedDrone('shard_lattice', 'iron_swarm', 0, 10);
  t.limpets = [limpetOn(1000, d.offX!, d.offY!, 3)];
  r.render(w, 0);
  const limpet = placeOf(limpetsOn(r, t)[0]),
    apart = Math.hypot(limpet.x - at.x, limpet.y - at.y);
  assert.ok(apart > d.r, `${apart} apart`);
});

test('a leech turns with the ship it holds', async () => {
  const { w, r, t, at } = await latchedDrone('shard_lattice', 'variable_kestrel', 0, 22),
    was = at.clone();
  t.angle = radians(t.angle + Math.PI / 2);
  r.render(w, 0);
  near(at.x - t.x, -(was.y - t.y), 3);
  near(at.y - t.y, was.x - t.x, 3);
});

test('a leech that has let go is drawn where it is', async () => {
  const { w, r, t, d, at } = await latchedDrone('shard_lattice', 'variable_kestrel', 0, 22);
  Object.assign(d, { attached: null, x: t.x + 300, y: t.y });
  r.render(w, 0);
  assert.deepEqual([at.x, at.y, at.z], [d.x, d.y, 0]);
});

test('a leech that has let go leaves nothing on the hull', async () => {
  const { w, r, d, hull } = await latchedDrone('shard_lattice', 'variable_kestrel', 0, 22);
  const count = () => parts(hull, (o) => o).length,
    held = count();
  d.attached = null;
  r.render(w, 0);
  assert.equal(count(), held - 1);
});

for (const id of ['shard_lattice', 'paradox_box', 'golden_improbability'])
  test(`a limpet stays put on a ${id}, whose crystals or rings circle it`, async () => {
    const { w, r } = await fighting(['mire_leech', id], 5),
      [, t] = w.ships;
    t.limpets = [0, 1, 2, 3].map((n) => limpetOn(n, t.r * Math.cos(n * 1.6), t.r * Math.sin(n * 1.6)));
    const places = () => {
        r.render(w, 0);
        return limpetsOn(r, t).map(placeOf);
      },
      before = places();
    assert.equal(before.length, 4);
    w.time += 3;
    places().forEach((p, i) => assert.ok(p.distanceTo(before[i]) < t.r / 8, `${p.distanceTo(before[i])}`));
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
  const { k, w, r } = await fighting(['red_marlin', 'kharr_raptor'], 5),
    [, s] = w.ships;
  k.tick(1 / 60);
  const draw = (seconds: number) => {
    for (let t = 0; t < seconds; t += 0.05) r.render(w, 0.05);
  };
  const {
    boost: { mesh: ring },
    model,
  } = r.shipView(s.id)!;
  assert.equal(ring.visible, false);
  s.boost = { what: w.game.powerUps.kinds.find((x) => x.shieldSeconds)!, t: 5, duration: 5 };
  s.shield = 5;
  draw(1);
  /** How strongly the shield's bubble is drawn (src/render/fx/auras.ts). */
  const bubble = () => {
    let alpha = 0;
    model.root.traverse((o) => {
      const u = (o as Mesh<never, ShaderMaterial>).material?.uniforms;
      if (o.visible && u?.uHit) alpha = u.uAlpha.value;
    });
    return alpha;
  };
  return { s, ring, model, draw, bubble };
}

test("a ship that a power-up works for has its ring round it, and its shield's bubble", async () => {
  const { ring, bubble } = await boosted();
  assert.deepEqual([ring.visible, ring.material.uniforms.opacity.value], [true, 1]);
  assert.ok(bubble() > 0.9);
});

test("round a cloaked ship, a power-up's ring and bubble are faint", async () => {
  const { s, ring, model, draw, bubble } = await boosted();
  s.cloak = 5;
  draw(1);
  assert.ok(
    ring.material.uniforms.opacity.value * 1.4 /* (as bright as its colour is made) */ <=
      model.ring!.material.opacity + 0.01,
  );
  assert.ok(bubble() > 0 && bubble() < 0.3);
});

test('a rock is drawn at its presence: growing in and shrinking away', async () => {
  const { k, w } = await fighting(),
    [rock] = w.asteroids;
  k.tick(1 / 60);
  rock.presence = 0.25;
  k.tick(1 / 1000);
  assert.ok(rock.presence < 0.5);
  const health = Math.max(0, rock.hp / (rock.maxHp ?? rock.hp)),
    view = rockOf(k, rock.id);
  near(view.obj.scale.x / view.stretch.x, rock.r * (0.85 + 0.15 * health) * rock.presence, 5e-7);
});

test('a worn rock is drawn smaller', async () => {
  const { k, w } = await fighting(),
    [rock] = w.asteroids,
    size = () => rockOf(k, rock.id).obj.scale.x;
  k.tick(1 / 60);
  const fresh = size();
  rock.hp /= 2;
  k.tick(1 / 1000);
  assert.ok(size() < fresh, `${size()} after ${fresh}`);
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
  const {
      k,
      w,
      rocks: [worn],
    } = await amongRocks(),
    heat = () => rockOf(k, worn.id).obj.material.emissiveIntensity;
  assert.equal(heat(), 0);
  w.damageAsteroid(worn, worn.hp - 1);
  play(k, 30); // the flash of the hit dies away
  assert.ok(heat() > 0.3);
});

test('a rock breaks into pieces of its own kind and colour, with loose chunks that crumble away', async () => {
  const { k, w, r, rocks } = await amongRocks();
  for (const rock of rocks) {
    const { kind, color } = rockOf(k, rock.id),
      before = new Set(w.asteroids.map((a) => a.id));
    w.damageAsteroid(rock, rock.hp);
    const chunks = r.rockChunks.pool.live;
    k.tick(1 / 60);
    const pieces = w.asteroids.filter((a) => !before.has(a.id) && a.presence === 1).map((a) => rockOf(k, a.id));
    assert.deepEqual(
      pieces.map((p) => p.kind === kind && p.color.equals(color)),
      [true, true],
    );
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
  const lookOf = (id: number) => {
    const { kind, color } = rockOf(k, id);
    return `${kind} ${color.getHex()}`;
  };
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
  const { pool, batch } = r.rockChunks,
    chunks = pool.items.slice(0, pool.live);
  return { k, pieces, lookOf, looks, pool, batch, chunks };
});

test('pieces look like the rock they came from, however long the frame', async () => {
  const { pieces, lookOf, looks } = await brokenHeap();
  assert.deepEqual(
    pieces.map((of) => of.map((p) => lookOf(p.id))),
    looks.map((look, i) => (i ? [look, look] : [look])),
  );
});

test('a piece that is gone before it is drawn bursts into chunks all the same', async () => {
  const { chunks } = await brokenHeap();
  assert.equal(chunks.length / 14, 6);
});

test("chunks carry on the way the rock was going, the undrawn piece's too", async () => {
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

/** A claw ship facing right in a fight without rocks, with the other ship far away. */
async function clawAlone() {
  const { k, w, r } = await fighting(['scrap_krusha', 'zealot_lantern']);
  const [s, t] = w.ships;
  w.asteroids.length = 0;
  put(s, 300, 900, { angle: radians(0) });
  Object.assign(t, { x: -1500, y: -900 });
  return { k, w, r, s };
}
/** The same with its claw at home, a frame in. */
async function clawShip() {
  const { k, w, r, s } = await clawAlone();
  play(k, 1);
  const { chain, model } = r.shipView(s.id)!;
  const onCrane = () => model.moving.filter((o) => !o.visible).length;
  return { k, w, r, s, chain, onCrane };
}
/** The claw has been out for a quarter of a second, on its way to a rock. */
async function thrown(home?: Awaited<ReturnType<typeof clawShip>>) {
  const f = home ?? (await clawShip()),
    { k, w, r, s, chain } = f;
  const rock = w.spawnAsteroid({ x: s.x + 350, y: s.y, r: 14, vx: 0, vy: 0 });
  use(w, s, 'secondary');
  play(k, 15);
  const claw = w.projectiles[0],
    view = r.views.get(claw.id) as unknown as { open: number };
  const { obj } = rockOf(k, rock.id),
    gape = view.open,
    links = chain.mesh.count,
    tumbling = obj.quaternion.clone();
  return { ...f, rock, claw, view, obj, gape, links, tumbling };
}
/** The claw has begun to whirl the rock round the ship. `caught`: how the rock was turned as it was caught, and `pointed`: the claw. */
async function whirling() {
  const f = await thrown(),
    { k, r, rock, claw, obj } = f;
  playUntil(k, () => !!rock.carried, 'the rock is caught');
  k.tick(1 / 60);
  const clawView = r.views.get(claw.id)!.obj as SolidMesh,
    caught = obj.quaternion.clone(),
    pointed = clawView.rotation.z;
  play(k, 10);
  playUntil(k, () => !!claw.whirl, 'the catch is whirled');
  return { ...f, clawView, caught, pointed };
}

test('a claw goes out on its chain, which gets longer, and its jaws leave the crane', async () => {
  const home = await clawShip();
  assert.deepEqual([home.chain.mesh.visible, home.onCrane()], [false, 0]);
  const { k, rock, claw, chain, onCrane, links } = await thrown(home);
  assert.deepEqual([chain.mesh.visible, onCrane()], [true, 1]);
  playUntil(k, () => !!rock.carried, 'the rock is caught');
  assert.ok(chain.mesh.count > links, 'a longer chain');
  assert.equal(rock.carried!.by, claw.id);
});

test('a claw shuts its jaws on the rock it catches, which tumbled until then', async () => {
  const { k, rock, obj, view, gape, tumbling } = await thrown();
  playUntil(k, () => !!rock.carried, 'the rock is caught');
  assert.ok(obj.quaternion.angleTo(tumbling) > 0.02);
  play(k, 11);
  assert.ok(view.open < gape - 0.2, 'shut on the rock');
});

test('a claw whirls its catch round the ship, and the rock turns only as the claw does', async () => {
  const {
    k,
    claw,
    chain,
    onCrane,
    obj: { quaternion },
    clawView,
    caught,
    pointed,
  } = await whirling();
  assert.ok(quaternion.angleTo(caught) < 0.01, 'the rock no longer tumbles');
  play(k, 45);
  const turned = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), clawView.rotation.z - pointed);
  assert.ok(quaternion.angleTo(turned.multiply(caught)) < 0.01, 'and turns only as the claw does');
  assert.ok(quaternion.angleTo(caught) > 1);
  play(k, 45);
  assert.deepEqual([!!claw.whirl, chain.mesh.visible, onCrane()], [true, true, 1], 'whirling its catch round the ship');
});

test("a whirled rock's splinters stay at the ship, and at the end the claw is back on the crane", async () => {
  const { k, r, s, rock, claw, chain, onCrane } = await whirling();
  playUntil(k, () => !rock.alive, 'the rock breaks');
  const { pool } = r.rockChunks,
    chunks = pool.items.slice(0, pool.live),
    mean = (of: 'vx' | 'vy') => chunks.reduce((sum, c) => sum + c[of], 0) / chunks.length;
  assert.ok(
    chunks.length && Math.hypot(mean('vx') - s.vx, mean('vy') - s.vy) < 60,
    'and are not flung on round the circle',
  );
  play(k, 60);
  assert.deepEqual([claw.alive, chain.mesh.visible, onCrane()], [false, false, 0]);
});

test('a rock that is let go and caught again, by a claw that has turned meanwhile, does not snap round to it', async () => {
  const { k, w, r } = await fighting(['scrap_krusha', 'mire_leech']);
  use(w, w.ships[0], 'secondary');
  const claw = w.projectiles.find((p) => p.tether)! as { id: number; angle: number },
    rock = w.asteroids[0],
    held = { by: claw.id, side: OURS, x: 0, y: 0 };
  rock.carried = held;
  r.render(w, 0);
  delete rock.carried;
  r.render(w, 0);
  const { quaternion } = rockOf(k, rock.id).obj,
    was = quaternion.clone();
  claw.angle += 2;
  rock.carried = held;
  r.render(w, 0);
  assert.ok(quaternion.angleTo(was) < 1e-6);
});

test('a power-up is drawn as one that is still arriving until it is whole', async () => {
  const { k, w, r } = await fighting(),
    p = spawnPowerUp(w)!;
  p.presence = 0.25;
  k.tick(1 / 1000);
  const { here } = (r.views.get(p.id) as PowerUpView).medallion.mesh.material.uniforms;
  assert.ok(here.value < 0.5, `${here.value}`);
  p.presence = 1;
  k.tick(1 / 1000);
  assert.equal(here.value, 1);
});

test('a claw shuts its jaws on a power-up', async () => {
  const { k, w, r, s } = await clawAlone();
  const p = spawnPowerUp(w)!;
  put(p, s.x + 450, s.y, { presence: 1 });
  use(w, s, 'secondary');
  playUntil(k, () => !!p.carried, 'the power-up is caught');
  play(k, 12);
  assert.ok(p.carried);
  near((r.views.get(w.projectiles[0].id) as unknown as { open: number }).open, 0.12, 0.03); // not shut as far as when it comes home empty
});

test('pieces of a broken rock look the same after the player changes how finely to draw', async () => {
  const { game } = await openGame();
  game.setRendering(true);
  game.startMatch({ seed: 3 });
  game.tick(1 / 60);
  const w = game.world!,
    whole = new Set(w.asteroids.map((a) => a.id));
  for (const a of w.asteroids.slice(0, 4)) w.damageAsteroid(a, 9999);
  play(game, 5);
  const looks = () =>
    w.asteroids.map((a) => {
      const v = rockOf(game, a.id);
      return [a.id, v.kind, v.color.getHex()];
    });
  const before = looks();
  assert.ok(w.asteroids.filter((a) => !whole.has(a.id)).length >= 4);
  game.togglePause();
  for (const detail of ['low', 'high'] as const) {
    game.changeSetting('detail', detail);
    game.tick(1 / 60);
    assert.deepEqual(looks(), before);
  }
});
