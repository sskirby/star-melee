// What the real Renderer (src/render/render.ts) has in its scene, and how it moves: convoys, wrecks, gates that lead out of a fight and the flagship.
// Nothing is drawn (integration/support/scene-game.ts), so how it looks, and that the shaders compile, is checked in e2e/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Box3, Mesh, Raycaster, Vector3 } from 'three';
import type { BufferGeometry, Object3D } from 'three';
import { setOut } from '../support/campaign-game.ts';
import { openGame } from '../support/bare-game.ts';
import { destroy, put, seated, unhurt } from '../../unit/src/sim/arena.ts';
import { radians } from '../../src/maths/angles.ts';
import type { Game } from '../../src/app/main.ts';
import type { Ship } from '../../src/sim/world/entities.ts';
import { damage } from '../../src/sim/encounters/damage.ts';
import { callWayOut, wayOutOf } from '../../src/sim/gates/way-out.ts';
import { framed } from '../../src/sim/world/framing.ts';
import type { GateView } from '../../src/render/views/gate.ts';
import type { WreckView } from '../../src/render/views/wreck.ts';
import { damageTransport } from '../../src/sim/tasks/convoy.ts';
import { attackFlagship, drawnMatch, near, play, shared } from '../support/scene-game.ts';
import { OURS, THEIRS } from '../../src/sim/world/sides.ts';

type World = NonNullable<Game['world']>;

/** A convoy of one transport, a second after its way opened. `before`: how much was in the scene before that. */
async function convoy() {
  const { game: k } = await openGame(),
    {
      ships,
      missions: { convoys: spec },
    } = k.config;
  const w = drawnMatch(k, seated(ships.slice(0, 2), { humans: [true, true], sides: [OURS, THEIRS] }), {
      convoy: { side: THEIRS, count: 1, spec: { ...spec, first: 0 } },
    }),
    [c] = w.convoys,
    before = k.renderer.scene.children.length;
  unhurt(w.ships);
  play(k, 60);
  const [t] = w.transports,
    way = k.renderer.views.get(c.id)!,
    ship = k.renderer.views.get(t.id)!;
  assert.ok(way && ship);
  return { k, w, c, t, way, ship, bar: ship.obj.children.at(-1)!, before };
}

// (No wider than those: the arena's other copies are only drawn where it is.)
test("a convoy's way is drawn from gate to gate, and once no more come only its arrows and the far gate show", async () => {
  const { c, way } = await convoy();
  const box = new Box3().setFromObject(way.obj),
    long = box.max.x - box.min.x;
  assert.ok(long > c.length && long < c.length + 1000, `${long}`);
  assert.ok(box.max.y - box.min.y < 600);
  assert.equal(way.obj.children[0].children.filter((o) => o.visible).length, 2);
});

test('a transport is drawn as large as it is', async () => {
  const { t, ship } = await convoy();
  const [hull] = ship.obj.children;
  assert.equal(hull.scale.x, t.r);
});

test("a transport's bar shows what is left of it", async () => {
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
  assert.ok(w.decided);
  assert.ok(k.renderer.scene.children.length <= before + 3);
});

/** A wreck to tow, a frame in. `pointed`: what the screen points to, of the wreck and your gate. */
async function wreck() {
  const { game: k } = await openGame(),
    { ships, missions } = k.config;
  const w = drawnMatch(k, seated(ships.slice(0, 2), { humans: [true, false], sides: [OURS, THEIRS] }), {
      tug: { side: OURS, spec: missions.tugs },
    }),
    [h] = w.wrecks,
    [me, other] = w.ships,
    pointed = () =>
      k.renderer
        .outOfView(w)
        .flatMap((p) => [...(p.wreck ? ['wreck'] : []), ...(p.goal === undefined ? [] : [`gate ${p.goal}`])]);
  unhurt(w.ships);
  play(k, 1);
  const view = k.renderer.views.get(h.id) as WreckView,
    look = () => k.renderer.updateCamera(w, 'at once'),
    gates = w.gates.map((g) => (k.renderer.views.get(g.id) as GateView).portal.mesh);
  return { k, w, h, me, other, pointed, view, look, gates };
}
/** Ship `by` has taken the wreck in tow, and the other one is further off. */
async function towed(by: 0 | 1) {
  const f = await wreck(),
    { k, w, h, look } = f,
    s = w.ships[by];
  for (const one of w.ships) Object.assign(one, { x: h.x + (one === s ? 90 : 300), y: h.y, vx: h.vx, vy: h.vy });
  play(k, 1);
  look();
  assert.equal(h.by, s.id);
  return { ...f, s };
}

test('a wreck is drawn as large as it is', async () => {
  const { h, view } = await wreck();
  assert.equal(view.hull.scale.x, h.r);
  assert.ok(view.obj.children.includes(view.hull));
});

test('a wreck that nobody tows has no cable, and is pointed to when it is out of view', async () => {
  const { w, h, view, gates, look, pointed } = await wreck();
  assert.deepEqual([view.cable.visible, gates.map((g) => g.visible)], [false, [true, true]]);
  for (const s of w.ships) put(s, h.x, h.y + 1000 * -Math.sign(h.y)); // (far from it, above or below)
  look();
  assert.deepEqual(pointed(), ['wreck']);
  w.endTimer = 1;
  assert.deepEqual(pointed(), [], 'nor once it is decided');
});

for (const [who, by, at] of [
  ['your ship', 0, ['gate 0']],
  ["the other side's ship", 1, []],
] as const) {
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
  w.leaving = OURS;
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
  view.cable.addEventListener('dispose', () => {
    freed++;
  });
  view.dispose();
  assert.equal(freed, 1);
});

/**
 * A fight with two transports on their way, and nobody looking yet. `look` puts both ships and the camera at a place;
 * `pointed`: what the screen points to of the convoy.
 */
async function twoTransports() {
  const { game: k } = await openGame(),
    { ships, missions } = k.config;
  const w = drawnMatch(k, seated(ships.slice(0, 2), { humans: [true, false], sides: [OURS, THEIRS] }), {
      convoy: { side: THEIRS, count: 2, spec: { ...missions.convoys, first: 0, every: 2 } },
    }),
    pointed = () => k.renderer.outOfView(w).filter((p) => p.transport);
  unhurt(w.ships);
  play(k, 300);
  assert.equal(w.transports.length, 2);
  const look = (x: number, y: number) => {
    for (const s of w.ships) put(s, x, y);
    k.renderer.updateCamera(w, 'at once');
  };
  return { w, look, pointed, color: missions.convoys.color };
}

test('the transport in front is pointed to while none is in view', async () => {
  const { w, look, pointed, color } = await twoTransports(),
    { arena } = w,
    [me] = w.ships,
    [first, second] = w.transports,
    away = arena.pointAt(0.5, first.y > 0 ? 0.02 : 0.98);
  look(away.x, away.y);
  const [p, ...others] = pointed();
  assert.deepEqual([p.transport, others.length], [color, 0]);
  assert.equal(Math.sign(p.way.x), Math.sign(arena.dx(me, first)), 'the way to it');
  second.x = away.x;
  second.y = away.y;
  assert.equal(pointed().length, 0, 'one behind it is in view');
  look(first.x, first.y);
  assert.equal(pointed().length, 0);
});

/** The way out has been called for in a fight. `look` puts the camera somewhere else. */
async function wayOutCalled() {
  const { game: k } = await openGame(),
    { ships, campaign } = k.config;
  const w = drawnMatch(k, seated(ships.slice(0, 3), { humans: [true, false, false], sides: [OURS, OURS, THEIRS] }), {
      wayOut: { ...campaign.retreat, away: 2000 },
    }),
    pointed = () => k.renderer.outOfView(w).filter((p) => p.wayOut !== undefined);
  unhurt(w.ships);
  callWayOut(w, OURS);
  const gate = wayOutOf(w, OURS)!,
    portal = () => (k.renderer.views.get(gate.id) as GateView).portal.mesh.material.uniforms;
  // (The camera of a player in a crowd, which stays with their ship while others are far from it, may lose it.)
  const look = (x: number, y: number) => Object.assign(k.renderer.view, { x, y, h: 900 });
  const open = () => play(k, 60 * campaign.retreat.openSeconds + 30);
  return { w, gate, portal, look, open, pointed };
}

test('the way out of a fight is in view as it opens', async () => {
  const { w, gate } = await wayOutCalled();
  assert.ok(framed(w).some((f) => f.id === gate.id));
});

test('the way out of a fight then stands open and in view', async () => {
  const { w, gate, portal, open } = await wayOutCalled();
  open();
  assert.deepEqual([gate.t, portal().uOpen.value, portal().uFlare.value < 0.5], [0, 1, true]);
  assert.ok(
    framed(w).some((f) => f.id === gate.id),
    'also once it is open',
  );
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

const shownMeshes = (o: Object3D): number => {
  let n = 0;
  o.traverseVisible((x) => {
    if ((x as Mesh).isMesh) n++;
  });
  return n;
};
/** The fight with the flagship, which is behind its shield. `guarded`: how much of its port part shows. */
async function flagship() {
  const p = await openGame(),
    { game: k } = p;
  attackFlagship(k, true);
  k.startsIn = 0;
  k.setRendering(true);
  play(k, 2);
  const w = k.world!,
    boss = w.ships.find((s) => s.flagship)!,
    part = (name: string) => w.parts.find((o) => o.name === name)!;
  const viewOf = (id: number) => k.renderer.views.get(id)!,
    hull = () => shownMeshes(k.renderer.shipView(boss.id)!.hull);
  const flames = () => k.renderer.shipView(boss.id)!.model.flames.filter((f) => f.visible).length;
  const shootOff = (name: string) => damage(w, part(name), 1000, { at: boss });
  return { p, k, w, boss, part, viewOf, hull, flames, shootOff, guarded: shownMeshes(viewOf(part('port').id).obj) };
}
const shieldUp = shared(flagship);
/** Shoot down every ship of the flagship's side but it, with none of their fleet to come after. */
function beatTheEscorts(w: World, boss: Ship): void {
  w.fleets[boss.player] = [boss.cfg];
  destroy(w, ...w.ships.filter((s) => s !== boss && s.side === boss.side));
}
/** The flagship's escorts are beaten, so its shield is down. */
const shieldDown = shared(async () => {
  const f = await shieldUp(),
    { k, w, boss } = f;
  beatTheEscorts(w, boss);
  boss.invuln = boss.arriving = 0;
  play(k, 2);
  assert.equal(boss.flagship!.phase, 2);
  k.render();
  return f;
});

test("while the flagship's shield is up, the HUD says to beat its escorts, and a hit on the shield does not blind anyone", async () => {
  const { p, k, w, boss, part } = await shieldUp(),
    port = part('port');
  p.assertStarts('hold-clock', 'Shielded: beat its');
  damage(w, port, 1);
  k.renderer.abilityFx.handleEvents(w.events, w);
  const flare = k.renderer.abilityFx.auras.get(boss.id)!.layers.get('shield')!.mats[0].uniforms.uHit.value as number;
  assert.ok(flare > 0 && flare < 0.5, `${flare}`);
});

test('a part of the flagship shows its dashes, what has filled up and the glow in its barrel only while it aims', async () => {
  const { k, part, viewOf } = await shieldUp(),
    nose = part('nose');
  nose.aim = 0.5;
  play(k, 1);
  const aiming = shownMeshes(viewOf(nose.id).obj);
  nose.aim = 0;
  nose.rest = 5;
  play(k, 1);
  assert.equal(aiming - shownMeshes(viewOf(nose.id).obj), 3);
});

for (const name of ['nose', 'port', 'starboard'])
  test(`the ${name} gun of the flagship stands on its hull`, async () => {
    const { k, boss, part, viewOf } = await shieldUp(),
      view = viewOf(part(name).id).obj,
      { x, y } = view.getWorldPosition(new Vector3());
    k.renderer.scene.updateMatrixWorld(true);
    const [ring] = (view.children[0] as Object3D).children,
      foot = new Box3().setFromObject(ring).min.z;
    const down = new Raycaster(new Vector3(x, y, foot + 1), new Vector3(0, 0, -1)),
      [under] = down.intersectObject(k.renderer.shipView(boss.id)!.hull);
    assert.ok(foot - under.point.z < 2, `${foot - under.point.z} above it`);
  });

test("once the flagship's shield is down, the HUD says to shoot it apart, and its parts get their bars", async () => {
  const { p, part, viewOf, guarded } = await shieldDown();
  assert.equal(p.text('hold-clock'), 'Shield down: shoot it apart');
  assert.equal(shownMeshes(viewOf(part('port').id).obj) - guarded, 2, 'the bar');
});

// (The last to look at this flagship: it shoots it apart.)
test('a part of the flagship that is shot off is gone from its hull, with its flames, and so are the girders of its nose', async () => {
  const { k, w, boss, part, hull, flames, shootOff } = await shieldDown(),
    port = part('port'),
    whole = hull();
  const girders = () => k.renderer.shipView(boss.id)!.hull.getObjectByName('girders')!.visible;
  assert.equal(flames(), 3);
  damage(w, port, 1000);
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

test('the flagship has a picture of its own, not that of the ship it is made from', async (t) => {
  const { game: k } = await openGame();
  k.setMode('campaign');
  setOut(k);
  const wedge = k.shipById(k.campaign.run!.rules.flagship.ship)!,
    { mock } = t.mock.method(k.portraits as any, 'get', () => null);
  k.portraits.ship(wedge);
  k.portraits.ship(k.campaign.run!.flagship);
  const [itsShips, flagships] = mock.calls.map((call: { arguments: unknown[] }) => call.arguments[0]);
  assert.notEqual(itsShips, flagships);
});
