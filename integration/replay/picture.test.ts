// What a replay's picture shows after a jump along its timeline: the real scene, worked out but not drawn
// (integration/support/bare-game.ts). The timeline itself is in e2e/match/replay.spec.ts, and what a replay plays in unit/src/replay/replay.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame } from '../support/bare-game.ts';
import type { AsteroidView } from '../../src/render/views/asteroid.ts';

/** The replay of this fight against the computer, as it starts, with its scene kept. Player 1 holds the special key for `held` frames, 3 seconds in. */
async function replaying(match: { ships: string[]; seed: number }, held: number, hazards = 'normal') {
  const p = await openGame(),
    { game: k } = p;
  k.arena.hazards = hazards as typeof k.arena.hazards;
  k.startMatch({ ...match, humans: [true, false], skills: ['normal', 'hard'] });
  p.tick(180);
  p.down('KeyG');
  p.tick(held);
  p.up('KeyG');
  p.tickUntil(() => k.state === 'over', 60 * 300);
  k.rewatch.watch();
  p.tickUntil(() => !!k.rewatch.replay && k.world === k.rewatch.replay.world, 200);
  /** Go to `seconds` into the fight, and draw this many frames there, or until the picture has caught up. */
  const go = (seconds: number, frames = 1) => {
    k.rewatch.seek(seconds / k.rewatch.replay!.length);
    for (let i = 0; i < frames || k.rewatch.replay!.jumped; i++) p.tick();
  };
  return { p, k, go };
}

// (Each of these plays a fight to its end and its replay through, which takes 2 seconds: what there is to see is seen in one go.)
test('after a jump the picture is of that moment alone, even paused', async () => {
  // Player 1 raises a shield 3 s in, for a moment, and falls to the other in the end.
  const { p, k, go } = await replaying({ ships: ['tomb_scythe', 'bastion_carrier'], seed: 5 }, 10),
    { renderer: r } = k;
  p.press('Space');
  k.setRendering(true);
  /** What ship 1 looks like at a time: its shield, the parts of its model that show, how it rolls; and the shake, any blasts and glowing rocks. */
  const look = (seconds: number) => {
    go(seconds);
    const [ship] = k.world!.ships,
      view = r.shipView(ship.id)!,
      aura = r.abilityFx.auras.get(ship.id)!;
    let parts = 0;
    view.obj.traverseVisible(() => {
      parts++;
    });
    return {
      shield: !!ship.shield,
      lit: [...aura.layers].filter(([, l]) => l.obj.visible && l.level > 0.5).map(([key]) => key as string),
      parts,
      bank: Math.round(view.bank * 1000),
      shake: r.shake,
      blasts: r.explosions.sprites.length + r.explosions.debris.length,
      flash: view.hitFlash.glow.level,
      sees: r.view.x,
    };
  };
  const start = look(0),
    plain = look(1),
    shielded = look(3.4);
  assert.deepEqual([plain.shield, plain.lit], [false, []]);
  assert.deepEqual([shielded.shield, shielded.lit], [true, ['shield']], 'drawn at once, though time stands still');
  for (let i = 0; i < 3; i++) {
    assert.deepEqual(look(1), plain, 'nothing is left over from later');
    assert.deepEqual(look(3.4), shielded, 'and nothing piles up');
  }
  // At the very start nothing leads up to the moment that would hide what was left.
  assert.deepEqual(look(0), start);
  assert.ok(
    look(k.rewatch.replay!.length - k.config.game.match.endDelay + 0.2).blasts > 0,
    'a blast is in the picture',
  );
  const view = r.shipView(k.world!.ships[0].id)!;
  view.hit(10, false);
  view.bank = 1;
  assert.deepEqual(look(0), start);
});

test("after a jump, a ship has its shape and a broken rock's pieces the look they had", async () => {
  const { p, k, go } = await replaying({ ships: ['variable_kestrel', 'bastion_carrier'], seed: 16 }, 3, 'high'),
    { renderer: r } = k;
  k.setRendering(true);
  const rock = (id: number) => {
    const v = r.views.get(id) as AsteroidView;
    return `${id} ${v.kind} ${v.fullColor.getHexString()}`;
  };
  const pieces = () => k.world!.asteroids.filter((a) => k.rewatch.replay!.rockOrigins.has(a.id));
  const look = () => {
    const [ship] = k.world!.ships,
      turns = new Set<number>();
    r.shipView(ship.id)!.obj.traverse((o) => {
      turns.add(Math.round(o.rotation.y * 1000));
    });
    return {
      mode: !!ship.mode,
      shape: [...turns],
      rocks: k.world!.asteroids.map((a) => rock(a.id)),
      pieces: pieces().length,
    };
  };
  go(0, 2);
  const start = look();
  // Played through from the start, undisturbed, to late in the fight. On the way, note when the ship changes shape and
  // when each piece of a rock is first seen, and its look.
  const world = k.world!,
    seen = new Map<number, { time: number; look: string }>();
  let changed = 0;
  for (let i = Math.floor((k.rewatch.replay!.length - 0.3) * 60); i > 0; i--) {
    p.tick();
    if (!changed && world.ships[0].mode) changed = world.time;
    for (const { id } of pieces()) if (!seen.has(id)) seen.set(id, { time: world.time, look: rock(id) });
  }
  const played = look();
  assert.deepEqual([start.mode, played.mode], [false, true]);
  assert.notDeepEqual(played.shape, start.shape);
  assert.ok(played.pieces > 0, 'some rock broke');
  p.press('Space');
  go(k.world!.time, 2);
  assert.deepEqual(look().rocks, played.rocks);
  // A rock that breaks on the first steps a jump plays to the picture, and a ship halfway through its change.
  for (const [id, was] of seen) {
    go(was.time + 118 * world.dt, 2);
    if (k.world!.asteroids.some((a) => a.id === id)) assert.equal(rock(id), was.look);
  }
  go(changed + 0.1, 2);
  const halfway = look().shape.filter((turn) => turn < 0);
  assert.ok(halfway.length > 0);
  for (const turn of halfway) assert.ok(turn > -1100, `${turn}`);
  go(0, 2);
  assert.deepEqual(look(), start);
});

/** The computer plays a melee with a changing centre, which stands still halfway through a change. */
async function midChange() {
  const p = await openGame(),
    { game: k } = p;
  k.setMode('melee');
  while (k.seating.crowd.length > 2) k.seating.removeSeat(k.seating.crowd.length - 1);
  for (const c of k.seating.crowd) c.human = false;
  // (Teams left as drawn would make another fight in every run.)
  k.seating.crowd[0].team = ['talon_interceptor', 'bastion_carrier'];
  k.seating.crowd[1].team = ['bastion_carrier', 'talon_interceptor'];
  k.setArena({ changing: true });
  k.startMatch({ seed: 3 });
  k.setRendering(true);
  p.tickUntil(() => (k.world!.bodyChange?.since ?? 0) > 1, 60 * 300);
  return p;
}

test('a jump into the middle of a change of the central body shows it as far as it was', async () => {
  const p = await midChange(),
    { game: k } = p,
    at = k.world!.time;
  /** Each body in the scene: how big it is, which side of the line shows, and where that is. */
  const look = () =>
    k.renderer.bodies
      .map(({ body, obj, reveal }) => ({
        name: body.name,
        size: obj.scale.x.toFixed(3),
        side: reveal.side.value,
        line: reveal.line.value.toFixed(3),
      }))
      .sort((a, b) => (a.name < b.name ? -1 : 1));
  // A picture runs up to a step behind its fight (src/render/between-steps.ts). This replay is paused as it starts, so its jumps
  // are drawn a whole step behind. So is this picture, not by however much this frame has left over.
  k.renderer.render(k.world, 0, 0, 0);
  const live = look();
  assert.equal(live.length, 2);
  k.setRendering(false);
  p.tickUntil(() => k.state === 'over', 60 * 600);
  k.rewatch.watch();
  p.tickUntil(() => !!k.rewatch.replay && k.world === k.rewatch.replay.world, 400);
  k.setRendering(true);
  p.press('Space');
  const go = (seconds: number) => {
    k.rewatch.seek(seconds / k.rewatch.replay!.length);
    do p.tick();
    while (k.rewatch.replay!.jumped);
  };
  for (const elsewhere of [0, k.rewatch.replay!.length]) {
    go(elsewhere);
    assert.equal(look().length, 1);
    go(at);
    assert.deepEqual(look(), live, `from ${elsewhere} s`);
  }
});
