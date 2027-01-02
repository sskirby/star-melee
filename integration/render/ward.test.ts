// How the ship to protect and the rocks on their way to it are marked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Mesh, RingGeometry } from 'three';
import { campaignRules } from '../../src/config/campaign-rules.ts';
import { crewLeft } from '../../src/campaign/fight-result.ts';
import { LOOK_AHEAD } from '../../src/sim/asteroid/forecast.ts';
import type { WardView } from '../../src/render/views/ward.ts';
import { setOut, tickUnhurt } from '../support/campaign-game.ts';
import { openGame } from '../support/bare-game.ts';
import { destroy } from '../../unit/src/sim/arena.ts';
import { wellEquipped } from '../../unit/src/campaign/equipped.ts';
import { rampUp } from '../../src/maths/curves.ts';
import { atIt } from '../../unit/src/campaign/ward.set-up.ts';
import { THEIRS } from '../../src/sim/world/sides.ts';
import { questsOf } from '../../src/campaign/quest-state.ts';

/** The quest's fight in the real game, drawn, 4 seconds in. */
async function inGame() {
  const p = await openGame(),
    { game: g } = p;
  g.setMode('campaign');
  setOut(g, 3);
  const c = g.campaign.run!;
  Object.assign(c.state, atIt(campaignRules(g.config)).state);
  wellEquipped(c);
  g.campaign.onMap((one) => one.fightFor(questsOf(one)[0]), true);
  g.startsIn = 0;
  g.setRendering(true);
  const w = g.world!,
    [e] = w.wards;
  p.tick(60 * 4);
  const view = g.renderer.views.get(e.id) as WardView;
  return { p, g, w, e, view };
}
type InGame = Awaited<ReturnType<typeof inGame>>;
/** How far round each ring about the ship is drawn, from 0 to 1. */
function rings({ view }: InGame): number[] {
  const meshes = view.obj.children.filter(
    (m): m is Mesh<RingGeometry> => m instanceof Mesh && m.geometry instanceof RingGeometry,
  );
  return meshes.map((m) => rampUp(m.geometry.drawRange.count, m.geometry.index!.count));
}

test('in the game, a rock on its way is marked, and has a lane', async () => {
  const { g, w, view } = await inGame(),
    marks = g.renderer.rockMarks(w, () => []);
  assert.ok(view.rocks.length && marks.length, 'one is on its way');
  assert.ok(view.lanes.mesh.visible);
  assert.ok(marks.every((m) => m.seconds > 0 && m.seconds < LOOK_AHEAD));
});

/** The first lane: how wide it is where it ends, and how far from the middle of the ship that is. */
function laneEnd(view: WardView): { width: number; fromShip: number } {
  const at = view.lanes.mesh.geometry.getAttribute('position');
  return {
    width: Math.hypot(at.getX(0) - at.getX(1), at.getY(0) - at.getY(1)),
    fromShip: Math.hypot(at.getX(0), at.getY(0)),
  };
}

test('the lane of a rock is as wide as the rock, and ends at the ship', async () => {
  const { e, view } = await inGame();
  assert.ok(view.rocks.length);
  const { asteroid: rock } = view.rocks[0],
    { width, fromShip } = laneEnd(view);
  assert.ok(Math.abs(width - 2 * rock.r) < 0.01);
  assert.ok(fromShip < e.r + 2 * rock.r + 5);
});

test('a ring about the ship is as far round as the time that has passed', async () => {
  const game = await inGame(),
    drawn = rings(game);
  assert.ok(Math.abs(drawn[1] - game.w.time / 60) < 0.02 && drawn[0] === 1, `${drawn}`);
});

test('once the ship is out of view, an arrow shows the way to it', async () => {
  const { g, w, e } = await inGame(),
    wards = () => g.renderer.outOfView(w).filter((one) => one.ward).length;
  assert.equal(wards(), 0);
  const { view: camera } = g.renderer;
  g.renderer.view = { ...camera, x: e.x + 2000, h: 500 };
  assert.equal(wards(), 1);
});

/** Skip about in the replay, as it were: the picture is cut, and drawn again. */
function cut({ g, w }: InGame): void {
  g.renderer.cut(w, new Map());
  g.tick(0.001);
}

test('a jump in a replay keeps the ship, which is slow to build, and forecasts afresh', async () => {
  const game = await inGame(),
    { g, e, view } = game,
    before = view.rocks;
  cut(game);
  assert.equal(g.renderer.views.get(e.id), view);
  assert.notEqual(view.rocks, before);
});

/** Whether this shape has been freed since. */
function watchDisposal(geometry: { addEventListener(type: 'dispose', told: () => void): void }): () => boolean {
  let freed = false;
  geometry.addEventListener('dispose', () => {
    freed = true;
  });
  return () => freed;
}

// (One test for each ending, as playing it out takes seconds.)
for (const [how, ending, says] of [
  ['saved', 'the ship got away', /^It got away safely ?3 ships left\./],
  ['destroyed', 'the ship was destroyed', /^The ship was destroyed ?3 ships left\. The ark falls back\./],
  ['alone', 'your ships are all lost', /^Fight lost ?The ark falls back, without a ship left/],
] as const) {
  test(`in the game, the result says that ${ending}`, async () => {
    const saved = how === 'saved',
      game = await inGame(),
      { p, g, w, e, view } = game;
    cut(game);
    const freed = watchDisposal(view.lanes.mesh.geometry);
    if (how === 'destroyed') e.hp = 0.01;
    if (how === 'alone') destroy(w, ...w.ships);
    if (saved) w.time = 59.9;
    const over = () => g.state === 'over';
    if (how === 'alone') p.tickUntil(over, 60 * 40);
    else tickUnhurt(p, over, 60 * 40);
    assert.equal(g.state, 'over');
    assert.equal(!!g.campaign.news && 'won' in g.campaign.news, saved);
    assert.deepEqual(g.campaign.winners(), saved ? [0, 1, 2] : [-1]);
    assert.equal(crewLeft(w, THEIRS).length, 0);
    assert.equal(freed(), how !== 'alone', 'its shapes go with it');
    assert.match(p.text('over'), says);
  });
}
