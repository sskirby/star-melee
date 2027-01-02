// The marks that ships carry (src/render/ship-marks.ts): under them in the arena, and beside their players' names in the HUD.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { RingGeometry } from 'three';
import { MARK_SIZE } from '../../src/render/fx/ship-mark.ts';
import { openGame, words, type BareGame } from '../support/bare-game.ts';
import { fighting, near, play } from '../support/scene-game.ts';
import { put } from '../../unit/src/sim/arena.ts';
import { markPath, SHIP_MARKS, shipMark } from '../../src/render/ship-marks.ts';
import { radians } from '../../src/maths/angles.ts';
import { duelUnderway } from '../../unit/src/online/online-room.ts';
import { missionFight, missionRules } from '../../src/fight-setup/missions.ts';
import { PLAYER_1, PLAYER_2 } from '../../src/config/players.ts';
import { shipNumber } from '../../src/sim/world/seats.ts';

/** A duel with its scene drawn, and each ship's mark as it is after a frame. */
async function duelling() {
  const { k, w, r } = await fighting(['red_marlin', 'bastion_carrier'], 5);
  const views = () => w.ships.map((s) => r.shipView(s.id)!);
  const marks = () => {
    k.tick(1 / 60);
    return views().map((v) => v.mark);
  };
  return { k, w, r, views, marks };
}

test('no two marks share a name', () => {
  assert.equal(new Set(SHIP_MARKS.map((m) => m.name)).size, SHIP_MARKS.length);
});

for (const { name, parts } of SHIP_MARKS) {
  test(`the ${name} has an outline that fits the room for a mark`, () => {
    assert.ok(parts.length > 0 && parts.every((part) => part.length >= 3));
    assert.ok(parts.flat().every(([x, y]) => Math.abs(x) <= 1.1 && Math.abs(y) <= 1.1));
  });
}

test('no two marks have the same outline', () => {
  assert.equal(new Set(SHIP_MARKS.map(markPath)).size, SHIP_MARKS.length);
});

test('a mark is drawn the same way up in the HUD as under the ship', () => {
  assert.equal(
    markPath({
      name: 'apex up',
      parts: [
        [
          [-1, -1],
          [1, -1],
          [0, 1],
        ],
      ],
    }),
    'M-1 1L1 1L0 -1Z',
  );
});

test('there is a mark for everyone in the fullest mission, so none is used twice', async () => {
  const {
      game: { config },
    } = await openGame(),
    { ships, missions } = config,
    players = 4;
  const ours = Array<(typeof ships)[0]>(players).fill(ships[0]);
  for (const { id } of missions.list) {
    for (const level of ['easy', 'normal', 'hard'] as const) {
      const { seats } = missionFight(missionRules(config), ships, { id, level }, ours, players, 1);
      assert.ok(seats.length <= SHIP_MARKS.length, `${id}, ${level}: ${seats.length} seats`);
    }
  }
});

test('each ship carries the mark of its player, in their colour', async () => {
  const { r, marks } = await duelling();
  assert.deepEqual(
    marks().map((m) => [m.mark.name, `#${m.mesh.material.color.getHexString()}`]),
    [
      [shipMark(shipNumber(PLAYER_1)).name, r.colors[0]],
      [shipMark(shipNumber(PLAYER_2)).name, r.colors[1]],
    ],
  );
});

test('a mark stays upright under its ship, whichever way the ship points', async () => {
  const { w, views, marks } = await duelling();
  w.ships[0].angle = radians(2);
  const [{ mesh }] = marks(),
    { obj, reach } = views()[0];
  obj.updateMatrixWorld(true);
  const at = mesh.getWorldPosition(obj.position.clone());
  near(at.x, obj.position.x, 1e-6, 'under it');
  assert.ok(at.y < obj.position.y - reach, 'and clear of its ring');
  near(mesh.rotation.z + obj.rotation.z, 0, 1e-9, 'upright');
});

/** How far below its ship's ring the first ship's mark is, and how big it is, both in CSS pixels. */
function onScreen({ r, views, marks }: Awaited<ReturnType<typeof duelling>>) {
  const [{ mesh, down }] = marks(),
    { reach, model } = views()[0],
    pixel = r.view.h / window.innerHeight;
  mesh.geometry.computeBoundingBox();
  const { min, max } = mesh.geometry.boundingBox!;
  return { below: (down - reach) / pixel, across: ((max.x - min.x) * mesh.scale.x * model.root.scale.x) / pixel };
}

test('a mark is small, and just below its ship', async () => {
  const { below, across } = onScreen(await duelling());
  assert.ok(across > 10 && across < 18, `${across} across`);
  assert.ok(below > 5 && below < 12, `${below} below`);
});

test('a mark is as big on the screen however far the camera is', async () => {
  const fight = await duelling(),
    { k, w, r } = fight;
  const apart = (dx: number) => w.ships.forEach((ship, i) => put(ship, 500 + i * dx, 600));
  apart(200);
  play(k, 240);
  const near0 = onScreen(fight),
    height = r.view.h;
  apart(2000);
  play(k, 120);
  assert.ok(r.view.h > height * 1.2, 'the camera has pulled back');
  near(onScreen(fight).across, near0.across, 0.2);
});

test("a mark is its player's colour over a black edge", async () => {
  const { r, marks } = await duelling(),
    [{ mesh }] = marks(),
    light = mesh.geometry.getAttribute('color').array;
  const fill = light.length / 9; // (8 copies make the edge, and the fill is drawn over them)
  assert.ok(light.slice(0, -fill).every((c) => c === 0) && light.slice(-fill).every((c) => c === 1));
  assert.equal(`#${mesh.material.color.getHexString()}`, r.colors[0]);
});

test("a power-up's ring pushes the mark out clear of it", async () => {
  const { w, r, views, marks } = await duelling();
  w.ships[0].boost = { t: 5, duration: 10, what: { color: '#ffffff' } } as NonNullable<(typeof w.ships)[0]['boost']>;
  const [{ down }] = marks(),
    { boost, model } = views()[0];
  const ring = (boost.mesh.geometry as RingGeometry).parameters.outerRadius * model.root.scale.x;
  assert.ok(down - MARK_SIZE * r.pixel > ring, `${down}, and the ring reaches ${ring}`);
});

test('a cloaked ship has no mark, which would give it away', async () => {
  const { w, marks } = await duelling();
  w.ships[0].cloak = 5;
  assert.deepEqual(
    marks().map((m) => m.mesh.visible),
    [false, true],
  );
});

test('the pause screen leaves the marks clear, along with their ships', async () => {
  const { w, r, marks } = await duelling();
  marks();
  const spots = r.shipSpots(w),
    [ship, , mark] = spots;
  assert.equal(spots.length, 4);
  near(mark.x, ship.x, 1e-6);
  assert.ok(mark.y > ship.y + ship.r, 'below it on the screen');
});

/** Who flies the two ships of a duel, and when the marks are there. */
const WHO = [
  ['two people', [true, true], true],
  ['one person and the computer', [true, false], false],
  ['two computers', [false, false], false],
] as const;
const TWO_MARKS = [shipMark(shipNumber(PLAYER_1)).name, shipMark(shipNumber(PLAYER_2)).name];

/** The marks that the HUD's boxes name, in order. */
const boxed = (p: BareGame) => [...p.html('id="hud"').matchAll(/aria-label="([^"]*)"><path/g)].map((m) => words(m[1]));
/** The marks under the ships, in order. */
function under({ game }: BareGame): string[] {
  game.tick(1 / 60);
  return game
    .world!.ships.map((s) => game.renderer.shipView(s.id)!.mark)
    .filter((m) => m.mesh.visible)
    .map((m) => m.mark.name);
}
/** Where a duel between these shows marks: under the ships, and in the HUD's boxes. */
async function inADuel(humans: readonly [boolean, boolean], shown?: 'auto' | 'on' | 'off') {
  const p = await openGame();
  if (shown) p.game.changeSetting('shipMarks', shown);
  p.game.startMatch({ seed: 1, ships: ['red_marlin', 'bastion_carrier'], humans: [...humans] });
  p.game.setRendering(true);
  return { ships: under(p), boxes: boxed(p) };
}

for (const [who, humans, marked] of WHO) {
  const marks = marked ? TWO_MARKS : [];
  test(`unless the player says otherwise, a duel of ${who} has ${marked ? 'marks' : 'none'}`, async () => {
    assert.deepEqual(await inADuel(humans), { ships: marks, boxes: marks });
  });

  test(`a duel of ${who} has marks for a player who has them on`, async () => {
    assert.deepEqual(await inADuel(humans, 'on'), { ships: TWO_MARKS, boxes: TWO_MARKS });
  });

  test(`a duel of ${who} has none for a player who has them off`, async () => {
    assert.deepEqual(await inADuel(humans, 'off'), { ships: [], boxes: [] });
  });
}

test('marks come and go in a fight as the setting changes', async () => {
  const p = await openGame();
  p.game.startMatch({ seed: 1, ships: ['red_marlin', 'bastion_carrier'], humans: [true, false] });
  p.game.setRendering(true);
  assert.deepEqual(under(p), []);
  p.game.changeSetting('shipMarks', 'on');
  assert.deepEqual([under(p), boxed(p)], [TWO_MARKS, TWO_MARKS]);
  p.game.changeSetting('shipMarks', 'auto');
  assert.deepEqual([under(p), boxed(p)], [[], []]);
});

test('a box is wider by its mark, and only while it has one', async () => {
  const p = await openGame(),
    width = () => [274, 260].filter((w) => p.html('id="hud"').includes(`w-[${w}px]`));
  p.game.startMatch({ seed: 1, ships: ['red_marlin', 'bastion_carrier'], humans: [true, false] });
  assert.deepEqual(width(), [260]);
  p.game.changeSetting('shipMarks', 'on');
  assert.deepEqual(width(), [274]);
});

/** A melee of two people, or one, with two computers, all in the HUD's boxes. */
async function melee(second: 'player 2' | 'computer') {
  const p = await openGame(),
    { game } = p;
  game.setMode('melee');
  for (const who of [second, 'computer', 'computer'] as const) game.seating.addSeat(who);
  game.startMatch({ seed: 1 });
  assert.ok(game.world!.ships.length > 2);
  return p;
}

test('each box of a melee of two people and computers shows the mark of its own player', async () => {
  const p = await melee('player 2'),
    { ships } = p.game.world!;
  assert.equal(boxed(p).length, ships.length, 'one mark a box');
  for (const { player } of ships)
    assert.ok(p.all(`class="p${player} `)[0].includes(`aria-label="${shipMark(player).name}"`), `box ${player}`);
});

test('a melee of one person against computers has no marks', async () => {
  assert.deepEqual(boxed(await melee('computer')), []);
});

test('an online duel is one of two people, for both of them', async () => {
  assert.deepEqual(
    (await duelUnderway()).all((g) => g.severalFly),
    [true, true],
  );
});
