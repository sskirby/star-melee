// The marks that ships carry (src/ship-marks.ts): under them in the arena, and beside their players' names in the HUD.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, words, type BareGame } from './bare-game.ts';
import { fighting, near, play } from './scene-game.ts';
import { SHIP_MARKS, shipMark } from '../src/ship-marks.ts';
import { radians } from '../src/angles.ts';
import { missionFight, missionRules } from '../src/missions.ts';

/** A duel with its scene drawn, and each ship's mark as it is after a frame. */
async function duelling() {
  const { k, w, r } = await fighting(['red_marlin', 'bastion_carrier'], 5);
  const views = () => w.ships.map((s) => r.shipView(s.id)!);
  const marks = () => { k.tick(1 / 60); return views().map((v) => v.mark); };
  return { k, w, r, views, marks };
}

test('no two marks share a name', () => {
  assert.equal(new Set(SHIP_MARKS.map((m) => m.name)).size, SHIP_MARKS.length);
});

test('there is a mark for everyone in the fullest mission, so none is used twice', async () => {
  const { game: { config } } = await openGame(), { ships, missions } = config, players = 4;
  const ours = Array<typeof ships[0]>(players).fill(ships[0]);
  for (const { id } of missions.list) {
    for (const level of ['easy', 'normal', 'hard'] as const) {
      const { seats } = missionFight(missionRules(config), ships, { id, level }, ours, players, 1);
      assert.ok(seats.length <= SHIP_MARKS.length, `${id}, ${level}: ${seats.length} seats`);
    }
  }
});

test('each ship carries the mark of its player, in their colour', async () => {
  const { r, marks } = await duelling();
  assert.deepEqual(marks().map((m) => [m.mark.name, `#${m.mesh.material.color.getHexString()}`]), [[shipMark(0).name, r.colors[0]], [shipMark(1).name, r.colors[1]]]);
});

test('a mark stays upright under its ship, whichever way the ship points', async () => {
  const { w, views, marks } = await duelling();
  w.ships[0].angle = radians(2);
  const [{ mesh }] = marks(), { obj, reach } = views()[0];
  obj.updateMatrixWorld(true);
  const at = mesh.getWorldPosition(obj.position.clone());
  near(at.x, obj.position.x, 1e-6, 'under it');
  assert.ok(at.y < obj.position.y - reach, 'and clear of its ring');
  near(mesh.rotation.z + obj.rotation.z, 0, 1e-9, 'upright');
});

test('a mark is as big on the screen however far the camera is', async () => {
  const { k, w, r, views, marks } = await duelling();
  const pixels = () => { const [{ mesh }] = marks(); return (mesh.scale.x * views()[0].model.root.scale.x) / r.pixel; };
  const apart = (dx: number) => w.ships.forEach((ship, i) => Object.assign(ship, { x: 500 + i * dx, y: 600, vx: 0, vy: 0 }));
  apart(200);
  play(k, 240);
  near(pixels(), 1, 0.02);
  const before = r.view.h;
  apart(2000);
  play(k, 120);
  assert.ok(r.view.h > before * 1.2, 'the camera has pulled back');
  near(pixels(), 1, 0.02);
});

test('a cloaked ship\'s mark is as faint as its ring', async () => {
  const { w, views, marks } = await duelling();
  w.ships[0].cloak = 5;
  const [{ mesh }] = marks();
  assert.equal(mesh.material.opacity, views()[0].model.ring!.material.opacity);
});

test('the marks are there only if the player wants them', async () => {
  const { k, marks } = await duelling();
  const seen = () => marks().map((m) => m.mesh.visible);
  assert.deepEqual(seen(), [true, true]);
  k.changeSetting('shipMarks', false);
  assert.deepEqual(seen(), [false, false]);
});

/** The marks that the HUD's boxes name, in order. */
const boxed = (p: BareGame) => [...p.html('id="hud"').matchAll(/aria-label="([^"]*)"><path/g)].map((m) => words(m[1]));

test('each HUD box shows the mark of its player\'s ship', async () => {
  const p = await openGame();
  p.game.startMatch({ seed: 1 });
  assert.deepEqual(boxed(p), [shipMark(0).name, shipMark(1).name]);
});

test('the HUD boxes show no mark for a player who has them off', async () => {
  const p = await openGame();
  p.game.changeSetting('shipMarks', false);
  p.game.startMatch({ seed: 1 });
  assert.deepEqual(boxed(p), []);
});
