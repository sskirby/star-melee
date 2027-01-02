// What the real Renderer (src/render/render.ts) has in its scene, and how it moves: beams, shots, what they carry and where they end.
// Nothing is drawn (integration/support/scene-game.ts), so how it looks, and that the shaders compile, is checked in e2e/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Color, Mesh, MeshBasicMaterial, NormalBlending, Raycaster, Vector3 } from 'three';
import type { Object3D } from 'three';
import { openGame } from '../support/bare-game.ts';
import { radians } from '../../src/maths/angles.ts';
import type { Prop } from '../../src/render/models/props.ts';
import type { AsteroidView } from '../../src/render/views/asteroid.ts';
import type { Projectile, Ship, Zone } from '../../src/sim/world/entities.ts';
import type { Game } from '../../src/app/main.ts';
import {
  fight,
  fighting,
  layMines,
  near,
  parts,
  play,
  player1Holds,
  playUntil,
  shared,
  use,
} from '../support/scene-game.ts';
import { decoyAt, put } from '../../unit/src/sim/arena.ts';

test('a beam moves with the ship that fired it', async () => {
  const { k, w, r } = await fighting(['mire_leech', 'formic_breaker'], 1),
    [s, foe] = w.ships;
  // Park the enemy far away and fly sideways to where we point, fast.
  put(foe, s.x + 1500, s.y + 900);
  Object.assign(s, { angle: 0, vx: 0, vy: 400 });
  k.tick(1 / 60);
  w.useAbility(s, 'primary');
  k.tick(1 / 60);
  const fx = r.effects.at(-1)!,
    from = () => {
      const { x, y } = r.shipView(s.id)!.obj.position;
      return [fx.obj.position.x - x, fx.obj.position.y - y];
    };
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
  const { k, w } = await fighting(['veiled_crescent', 'dawnstar_battleship']),
    [s, other] = w.ships;
  play(k, 1);
  const { bubble, model } = k.renderer.shipView(s.id)!;
  /** How far the bubble reaches, in world units. */
  const drawn = () => bubble!.mesh.scale.x * model.root.scale.x;
  const hold = (on: boolean) => player1Holds(k, { primary: on });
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

test("a charging lance's bubble grows to where it destroys shots, ahead of the ship", async () => {
  const { k, s, bubble, model, drawn, hold } = await lance(),
    ab = s.cfg.primary!,
    reach = ab.type === 'beam' ? ab.glowRadius : 0;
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
  const { game: k } = await openGame(),
    r = k.renderer;
  const w = fight(k, [ship, 'formic_breaker'], 1),
    [s, foe] = w.ships;
  Object.assign(foe, { x: s.x + 250, y: s.y });
  s.vx = s.vy = 0;
  s.angle = radians(0);
  s.energy = s.cfg.energy.max;
  player1Holds(k, { [slot]: true });
  k.setRendering(false);
  for (let i = 0; i < frames - 1; i++) {
    foe.vx = foe.vy = 0;
    k.tick(1 / 60);
  }
  k.setRendering(true);
  const before = r.effects.length;
  k.tick(1 / 60);
  const view = r.shipView(s.id)!,
    effects = r.effects.length - before;
  r.updateEffects(5);
  return {
    effects: effects > 0 && r.effects.length === 0,
    held: view.held.group.visible,
    chain: view.chain.mesh.visible,
  };
}

// One ship per kind of path: straight laser, lightning, tendril, sweep.
for (const ship of ['ragnarok_ark', 'psion_arbiter', 'mire_leech', 'umbral_weaver']) {
  test(`a ${ship}'s beam is drawn as it fires, and cleared later`, async () =>
    assert.equal((await fire(ship, 'primary', 3)).effects, true));
}
for (const [ship, slot] of [
  ['dominion_wedge', 'secondary'],
  ['stasis_warden', 'secondary'],
  ['zealot_lantern', 'secondary'],
  ['concord_explorer', 'primary'],
] as const) {
  test(`a ${ship}'s held beam is drawn while it is held`, async () =>
    assert.equal((await fire(ship, slot, 10)).held, true));
}
test("a scrap_krusha's cable is drawn", async () =>
  assert.equal((await fire('scrap_krusha', 'secondary', 40)).chain, true));

/** A Bastion Carrier's ring of flak shells has just burst. */
async function flakRingBurst() {
  const { k, w, r } = await fighting(['bastion_carrier', 'red_marlin']),
    [s, foe] = w.ships;
  play(k, 300); // (well into the match)
  Object.assign(foe, { x: s.x + 1500, y: s.y }); // so every shell lasts its whole life
  use(w, s, 'primary');
  playUntil(k, () => w.zones.length > 0, 'the shells burst', 40);
  k.tick(1 / 60);
  return { k, w, r, clouds: [...w.zones] };
}
/** How old a cloud is as it is drawn, which is between the last two steps. */
const ageAsDrawn = (k: Game, z: Zone) => z.duration - z.t - (1 - k.stepShare) * k.world!.dt;

test('a flak shell bursts into a cloud of smoke and fire, each posed by its own age', async () => {
  const { k, r, clouds } = await flakRingBurst();
  assert.equal(clouds.length, 6, 'the whole ring burst');
  const { smoke, flash } = r.clouds;
  assert.deepEqual([smoke.live, flash.live], [6, 6], 'smoke and fire');
  clouds.forEach((z, i) => {
    assert.equal(z.look, 'flak');
    for (const { mesh } of [smoke, flash])
      near(
        mesh!.geometry.attributes.moment.getX(i),
        ageAsDrawn(k, z),
        1e-5,
        'posed by its own age, not the match clock',
      );
  });
  assert.ok(
    smoke.mesh!.renderOrder < r.particles.renderOrder,
    'the smoke goes down before the sparks, so it never dims them',
  );
});

test('the cloud of a flak shell is there while it hangs, and goes when it goes', async () => {
  const { k, w, r, clouds } = await flakRingBurst(),
    { smoke, flash } = r.clouds;
  play(k, Math.ceil((clouds[0].duration + 0.3) * 60));
  assert.deepEqual(
    [w.zones.length, clouds.filter((z) => r.views.has(z.id)).length, smoke.live, flash.live],
    [0, 0, 0, 0],
  );
});

/** A Bastion Carrier has just fired its ring of flak shells, with this look in place of their own if given. */
async function flakFired(look?: string) {
  const { game: k } = await openGame(),
    r = k.renderer;
  const w = fight(k, ['bastion_carrier', 'red_marlin']);
  if (look) Object.assign(w.ships[0].cfg.primary!, { look });
  w.useAbility(w.ships[0], 'primary');
  k.tick(1 / 60);
  return { w, r, size: (id: number) => r.views.get(id)!.obj.scale.x };
}

test('a flak shell is drawn at half the size it hits at', async () => {
  const { w, size } = await flakFired();
  assert.deepEqual(
    w.projectiles.map((p) => [p.r, size(p.id)]),
    Array.from({ length: 6 }, () => [14, 7]),
  );
});

// A mine throbs by 15% around its size: 7 for the shell, 14 for the full shot.
test('a flak shell that a mod makes look like a mine is drawn at half its size too', async () => {
  const { w, size } = await flakFired('mine');
  near(size(w.projectiles[0].id), 7, 1.1);
});

test('a full-size shot that takes the id of a flak shell gets a view of its own, at its full size', async () => {
  const { w, r, size } = await flakFired('mine'),
    [shell] = w.projectiles,
    before = r.views.get(shell.id);
  // As after an online resync: the same id is now a shot that isn't a flak shell.
  shell.flak = null;
  w.loads++;
  r.render(w, 0);
  near(size(shell.id), 14, 2.2);
  assert.notEqual(r.views.get(shell.id), before); // a mine resizes itself, so ask for the new view too
});

// A plain bolt, a missile with a model, and a fighter.
/** What this ship launched has just been turned by an effector. */
async function turned(ship: string, slot: 'primary' | 'secondary') {
  const { k, w, r } = await fighting(['polite_disagreement', ship], 5),
    { views, root } = r,
    [captor, maker] = w.ships;
  w.asteroids.length = 0;
  use(w, maker, slot);
  const thing = [...w.projectiles, ...w.drones].find((e) => e.owner === maker)!;
  k.tick(1 / 60);
  const look = () => parts(views.get(thing.id)!.obj, (m) => m.material);
  const launched = look(),
    drawn = root.children.length;
  Object.assign(captor, { x: thing.x + 60, y: thing.y });
  use(w, captor, 'secondary');
  assert.equal(thing.owner, captor);
  r.sync(w, 0);
  return { w, r, views, root, captor, maker, thing, look, launched, drawn };
}

for (const [ship, slot] of [
  ['talon_interceptor', 'primary'],
  ['talon_interceptor', 'secondary'],
  ['bastion_carrier', 'secondary'],
] as const) {
  const justTurned = shared(() => turned(ship, slot));
  test(`what a ${ship}'s ${slot} launches is recoloured in place when an effector turns it`, async () => {
    const { views, root, thing, look, launched, drawn } = await justTurned();
    const after = look(),
      view = views.get(thing.id)!;
    assert.equal(after.length, launched.length);
    assert.ok(
      after.some((m, i) => m !== launched[i]),
      'recoloured',
    );
    assert.deepEqual([view.obj.position.x, view.obj.position.y], [thing.x, thing.y]);
    assert.ok(root.children.includes(view.obj) && root.children.length === drawn, 'in the place of the one before');
  });

  test(`a resync leaves what a ${ship}'s ${slot} launched be, once it is turned`, async () => {
    const { w, r, views, thing } = await justTurned(),
      view = views.get(thing.id)!;
    w.loads++; // as loadWorld does
    r.sync(w, 0);
    assert.equal(views.get(thing.id), view);
  });

  // (The last of the three: it draws the thing anew.)
  test(`what a ${ship}'s ${slot} launches, once turned, takes the colour it would have been fired in`, async () => {
    const { w, r, views, captor, maker, thing, look } = await justTurned(),
      after = look();
    // Drawn anew, as if the ship that launched it had fired it in this colour.
    r.dropView(thing.id, views.get(thing.id)!);
    thing.owner = maker;
    delete thing.launcher;
    maker.player = captor.player; // its exhaust is in its player's colour
    r.sync(w, 0);
    assert.ok(look().every((m, i) => m === after[i]));
  });
}

/** The hue of a colour, however bright it is. */
const hueOf = (color: Color | undefined) => color?.getHSL({ h: 0, s: 0, l: 0 }).h.toFixed(3);

/** Both players fly this ship and have used this ability. `hues`: those of each part of a thing's view; `hue`: a player's. */
async function bothFire(ship: string, slot: 'primary' | 'secondary') {
  const { k, w, r } = await fighting([ship, ship], 5),
    [a, b] = w.ships,
    { playerColors } = k.config.game.render;
  w.asteroids.length = 0;
  use(w, a, slot);
  use(w, b, slot);
  r.sync(w, 0);
  const things = [...w.projectiles, ...w.drones],
    of = (s: Ship) => things.find((e) => e.owner === s)!;
  const hues = (id: number) =>
    parts(r.views.get(id)!.obj, (m) => hueOf((m.material as MeshBasicMaterial | undefined)?.color));
  const hue = (player: number) => hueOf(new Color(playerColors[player]))!;
  return { w, r, b, mine: of(a), theirs: of(b), hues, hue };
}

// Drones, homing shots with an exhaust of their own and without, and a mine, which has a ring instead.
for (const [ship, slot] of [
  ['bastion_carrier', 'secondary'],
  ['ravager_hulk', 'secondary'],
  ['hive_kraken', 'secondary'],
  ['shard_lattice', 'secondary'],
  ['stasis_warden', 'primary'],
  ['hex_bloom', 'primary'],
  ['zealot_lantern', 'primary'],
  ['polite_disagreement', 'primary'],
  ['mire_leech', 'secondary'],
] as const) {
  const bothFired = shared(() => bothFire(ship, slot));
  test(`when both fly a ${ship}, what its ${slot} launches shows whose it is`, async () => {
    const { mine, theirs, hues, hue } = await bothFired();
    assert.ok(hues(mine.id).includes(hue(0)) && !hues(mine.id).includes(hue(1)), "player 1's");
    assert.ok(hues(theirs.id).includes(hue(1)) && !hues(theirs.id).includes(hue(0)), "player 2's");
  });

  // (The last of the two: it hands the thing over.)
  test(`what a ${ship}'s ${slot} launches changes its look with its owner`, async () => {
    const { w, r, b, mine, theirs, hues } = await bothFired();
    mine.owner = b; // and not its colour, which is its weapon's: the same here
    r.sync(w, 0);
    assert.deepEqual(hues(mine.id), hues(theirs.id));
  });
}

/** How many parts of a model are in its owner's colour. Fails if any of them would be lost against a bright background. */
function lights(build: (owner: string) => Prop): number {
  const of = (owner: string) => parts(build(owner).obj, (m) => m.material as MeshBasicMaterial);
  const other = of('#00ff00'),
    owned = of('#ff0000').filter((m, i) => !m.color.equals(other[i].color));
  assert.ok(
    owned.every((m) => m.blending === NormalBlending),
    'not added to what is behind it',
  );
  return owned.length;
}

test("every light of a drone takes its player's colour, whatever is behind it", async () => {
  const { buildDrone, DRONE_TYPES } = await import('../../src/render/models/props.ts'); // not at the top: it needs the page that bare-game.ts stands in for
  const drones = { fighter: 4, leech: 4, swarmer: 2, boarder: 1, limpet: 2 };
  assert.deepEqual(
    Object.fromEntries(DRONE_TYPES.map((type) => [type, lights((owner) => buildDrone(type, owner))])),
    drones,
  );
});

test("the exhaust of every shot that has one takes its player's colour, whatever is behind it", async () => {
  const { buildProjectile } = await import('../../src/render/models/props.ts');
  const shots = {
    missile: 2,
    slug: 1,
    shell: 1,
    spit: 1,
    plasma: 1,
    knife: 1,
    needle: 1,
    caustic: 1,
    flame: 1,
    mine: 1,
    crystal: 0,
  };
  assert.deepEqual(
    Object.fromEntries(
      Object.keys(shots).map((look) => [look, lights((owner) => buildProjectile(look, '#0000ff', undefined, owner)!)]),
    ),
    shots,
  );
});

test('a mine of a player the config has no colour for has a white ring, like their ship', async () => {
  const { k, w, r } = await fighting(['mire_leech', 'mire_leech'], 5);
  k.config.game.render.playerColors.length = 1;
  for (const s of w.ships) {
    layMines(s);
    use(w, s, 'secondary');
  }
  r.sync(w, 0);
  const [first, second] = w.projectiles.map((p) =>
    parts(r.views.get(p.id)!.obj, (m) => (m.material as MeshBasicMaterial | undefined)?.color),
  );
  assert.equal(second.length, first.length, 'a ring too');
  assert.equal(second.at(-1)!.getHexString(), 'ffffff');
});

test("a quick shot keeps its weapon's colour whoever fires it, and shows no owner", async () => {
  const { w, r } = await fighting(['torch_corvette', 'torch_corvette'], 5);
  for (const s of w.ships) use(w, s, 'primary');
  r.sync(w, 0);
  const [mine, theirs] = w.ships.map((s) =>
    parts(r.views.get(w.projectiles.find((p) => p.owner === s)!.id)!.obj, (m) => m.material),
  );
  assert.ok(mine.length > 0 && mine.length === theirs.length && mine.every((m, i) => m === theirs[i]));
});

/** Whether something solid of this hull is drawn at (x, y), seen from above. */
function covers(hull: Object3D, x: number, y: number): boolean {
  hull.updateWorldMatrix(true, true);
  return new Raycaster(new Vector3(x, y, 1000), new Vector3(0, 0, -1))
    .intersectObject(hull)
    .some(({ object }) => ((object as Mesh).material as MeshBasicMaterial).blending === NormalBlending);
}

/** A Concord Explorer holds its beam on the flank of a Dominion Wedge. `end`: where the beam is drawn to end, with this much shield up. */
async function beamOnAWedge() {
  const { w, r } = await fighting(['concord_explorer', 'dominion_wedge']),
    [s, t] = w.ships;
  const end = (shield = 0) => {
    put(s, 700, 540, { angle: radians(0), energy: 25 });
    put(t, 940, 540, { angle: radians(Math.PI / 2), shield });
    w.step([{ primary: true }]);
    for (let i = 0; i < 60; i++) r.runOn(w, 1 / 60); // (the hull turns to where it is now, and the beam's end follows)
    const beam = r.shipView(s.id)!.held;
    return beam.group.localToWorld(beam.tip.position.clone());
  };
  return { r, t, end };
}

test('a held beam is drawn up to the hull it burns, not to the edge of the circle it counts as', async () => {
  const { r, t, end } = await beamOnAWedge(),
    tip = end(),
    { hull } = r.shipView(t.id)!;
  assert.ok(t.x - tip.x < t.r * 0.7, `${t.x - tip.x} short of the middle`);
  assert.ok(covers(hull, tip.x + 1, tip.y) && !covers(hull, tip.x - 1, tip.y));
});

test('a held beam is stopped by a shield at its bubble', async () => {
  const { t, end } = await beamOnAWedge();
  near(end(3).x, t.x - t.r, 1, 'a shield stops it at its bubble');
});

/** Make these hits those on a decoy, which is struck with an 'impact' that carries the same. */
function asStruckDecoy(events: { type: string }[]): void {
  for (const e of events) if (e.type === 'hit') Object.assign(e, { type: 'impact', color: '#ffffff' });
}

for (const what of ['hit', 'deflect', 'impact'] as const)
  test(`an instant beam and its sparks reach the hull it strikes: ${what}`, async (context) => {
    const { w, r } = await fighting(['ragnarok_ark', 'dominion_wedge']),
      [s, t] = w.ships;
    put(s, 700, 540, { angle: radians(0) });
    put(t, 940, 540, { angle: radians(Math.PI / 2) });
    r.runOn(w, 1 / 60);
    const { mock } = context.mock.method(r, 'spawnParticles');
    if (what === 'deflect') t.invuln = 9;
    use(w, s, 'primary');
    const events = w.drainEvents().filter((e) => e.type === 'beam' || e.type === 'hit' || e.type === 'deflect');
    if (what === 'impact') asStruckDecoy(events);
    assert.deepEqual(events.map((e) => e.type).sort(), ['beam', what].sort());
    r.handleEvents(events, w);
    const { obj } = r.effects.at(-1)!,
      tip = obj.localToWorld(obj.children.at(-1)!.position.clone()),
      { hull } = r.shipView(t.id)!;
    assert.ok(covers(hull, tip.x + 1, tip.y) && !covers(hull, tip.x - 1, tip.y), `ends at ${tip.x}`);
    const sparks = mock.calls.map((call) => call.arguments[0].x);
    assert.equal(sparks.filter((x) => Math.abs(x - tip.x) < 0.1).length, 2, `${sparks}`);
  });

test('a beam is drawn to where its target was when it fired, though that has teleported away since', async () => {
  const { w, r } = await fighting(['ragnarok_ark', 'chrome_raider']),
    [s, t] = w.ships;
  put(s, 500, 540, { angle: radians(0) });
  put(t, 740, 540);
  r.runOn(w, 1 / 60);
  use(w, s, 'primary');
  const events = w.drainEvents(),
    beam = events.find((e) => e.type === 'beam')!,
    hit = events.find((e) => e.type === 'hit')!;
  const before = r.beamLength(beam);
  t.x = 2000;
  assert.equal(r.beamLength(beam), before);
  assert.equal(r.beamLength(hit.by!.beam!), before, 'and its sparks are there too');
  assert.ok(before < 240);
});

test('a decoy is met at its hull', async () => {
  const { w, r } = await fighting(['ragnarok_ark', 'dominion_wedge']),
    [, t] = w.ships;
  const decoy = decoyAt(w, t, { x: 900, y: 900 });
  Object.assign(decoy, { r: t.r, angle: Math.PI / 2, color: '#ffffff' });
  r.sync(w, 0);
  const reach = r.toHull(decoy.id, 700, 900, 0, 200 - t.r);
  assert.ok(reach > 200 - t.r * 0.7 && reach < 200, `${reach}`);
});

/** A mine of this ship's, 10 units in radius. */
const mineAt = (x: number, y: number, owner: Ship): Projectile =>
  ({
    id: 5002,
    kind: 'projectile',
    look: 'mine',
    x,
    y,
    r: 10,
    angle: 0,
    owner,
    alive: true,
    vx: 0,
    vy: 0,
    color: '#ffffff',
  }) as unknown as Projectile;

test('a mine, whose ring is no hull, is met at its edge', async () => {
  const { w, r } = await fighting(['ragnarok_ark', 'dominion_wedge']),
    [, t] = w.ships;
  const mine = mineAt(900, 1100, t);
  w.projectiles.push(mine);
  r.sync(w, 0);
  assert.equal(r.toHull(mine.id, 700, 1100, 0, 190), 190);
});

/** A rock ahead of where a beam starts, and how far the beam gets (`reach`). */
async function rockInTheWay() {
  const { w, r } = await fighting(['ragnarok_ark', 'dominion_wedge']),
    [s] = w.ships;
  const rock = w.spawnAsteroid({ x: 900, y: 900, vx: 0, vy: 0, r: 40 });
  r.runOn(w, 1 / 60);
  return { w, r, s, rock, reach: r.toHull(rock.id, 700, 900, 0, 160) };
}

test('a beam is drawn up to the hull of a rock', async () => {
  const { r, rock, reach } = await rockInTheWay(),
    { hull } = r.views.get(rock.id) as AsteroidView;
  assert.ok(reach > 150 && reach < 200, `${reach}`);
  assert.ok(covers(hull, 700 + reach + 1, 900) && !covers(hull, 700 + reach - 1, 900));
});

test('a beam reaches a rock across the edge of the arena', async () => {
  const { w, r, rock, reach } = await rockInTheWay(),
    { width } = w.arena;
  rock.x = -width / 2 + 100;
  r.runOn(w, 0);
  near(r.toHull(rock.id, width / 2 - 100, 900, 0, 160), reach, 0.01, 'across the edge');
});

test('a beam on something that is gone, or on nothing, ends where it did', async () => {
  const { r, s } = await rockInTheWay();
  assert.equal(r.toHull(987654, s.x, s.y, 0, 123), 123);
  assert.equal(r.toHull(null, s.x, s.y, 0, 123), 123);
});
