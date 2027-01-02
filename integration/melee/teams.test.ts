// A melee between two teams as players see it: the menu's two panels at one keyboard, the boxes in the fight, the result, what is
// remembered, and the same online. The fight itself: unit/src/sim/fight.teams.test.ts; sides and budgets: unit/src/melee/fleets.test.ts.
import { destroy, seated, unhurt, until } from '../../unit/src/sim/arena.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, words, type BareGame } from '../support/bare-game.ts';
import { allPaused, pause, addWatcher, roomOf } from '../../unit/src/online/online-room.ts';
import { browser, meet, type Room } from '../../unit/src/online/room.ts';
import { parseLocalChoices } from '../../src/match/choices.ts';
import { hashWorld } from '../../src/sim/netstate.ts';
import { type Mesh, type MeshBasicMaterial, type Object3D, type ShaderMaterial, Color } from 'three';
import type { Fight } from '../../src/sim/fight.ts';
import type { Ship } from '../../src/sim/world/entities.ts';
import type { ShipConfig } from '../../src/config/types.ts';
import type { FakeGame } from '../../unit/src/online/fakes/game.ts';
import type { NetMessage, Received } from '../../src/online/protocol.ts';
import { checkStart } from '../../src/online/received-checks.ts';
import type { MatchFlow } from '../../src/match/match-flow.ts';
import { assertSays, assertStarts } from '../../unit/support/says.ts';
import { all, ready } from '../../unit/src/online/melee.set-up.ts';
import { teams } from '../support/melee-game.ts';
import { sides } from '../../unit/src/melee/seats.set-up.ts';
import { BLUE_TEAM, ORANGE_TEAM, type Side } from '../../src/sim/world/sides.ts';
import { PLAYER_1, PLAYER_2, playerNumber, SPECTATOR } from '../../src/config/players.ts';
import { rulesetOf } from '../../src/match/ruleset.ts';

const panels = (p: BareGame) => p.all('data-side="').map(words);
const pilots = (p: BareGame) => p.all('data-player="').map(words);
const shipsOf = ({ seating }: MatchFlow) => seating.fleets.map((f) => f.team.join());
const budgetsOf = ({ seating }: MatchFlow) => seating.fleets.map((f) => f.budget);

test('the menu of a melee offers a duel, one side each, two teams or a mission', async () => {
  const { p } = await teams();
  p.game.showOptions(true);
  p.assertSays('mode-options', 'SidesDuelFree for allTwo teamsPvE');
});

test('the menu of two teams has a panel for each, and still shows the open seat', async () => {
  const { p } = await teams();
  assert.equal(panels(p).length, 2);
  p.assertSays('open-seats', '1 open seat');
});

test("the blue team's panel has its pilots, their keys, its budget and who starts", async () => {
  const { p } = await teams(),
    [blue] = panels(p);
  assertStarts(blue, 'Blue team');
  assertSays(
    blue,
    'Player 1',
    'Computer 3',
    'move',
    'keep',
    'new team',
    'other team',
    '120',
    'Player 1 starts in',
    'Computer 3 starts in',
    'Next 1',
  );
});

test("the orange team's panel has its pilot, its budget and who starts", async () => {
  const { p } = await teams(),
    [, orange] = panels(p);
  assertStarts(orange, 'Orange team');
  assertSays(orange, 'Computer 2', '120', 'Computer 2 starts in', 'Next 1');
});

test('going back to free for all gives everyone the team they had on their own', async () => {
  const p = await openGame(),
    { game } = p;
  game.setMode('melee');
  const own = game.seating.crowd.map((c) => c.team);
  game.seating.setSides('teams');
  game.seating.setSides('free');
  assert.equal(panels(p).length, 0);
  assert.deepEqual(
    game.seating.crowd.map((c) => c.team),
    own,
  );
});

test('only a melee offers two teams', async () => {
  const { p, game } = await teams();
  game.seating.setSides('free');
  game.setMode('duel');
  p.assertNeverSays('menu', 'Two teams');
});

/** Player 1 and player 2 in a melee of two teams, both on the blue one. */
async function partners() {
  const m = await teams();
  m.game.seating.addSeat('player 2');
  return m;
}
/** The same once player 2 has gone over to the orange team, which leaves player 1 alone in theirs. */
async function apart() {
  const m = await partners();
  m.p.press('Quote');
  return m;
}

test('two people start as partners', async () => {
  const { game } = await partners();
  assert.deepEqual(sides(game), [BLUE_TEAM, BLUE_TEAM, ORANGE_TEAM, ORANGE_TEAM]);
});

test("player 2's special key takes them over to the other team", async () => {
  const { p, game } = await apart();
  assert.deepEqual(sides(game), [BLUE_TEAM, ORANGE_TEAM, ORANGE_TEAM, ORANGE_TEAM]);
  assertSays(panels(p)[1], 'Player 2', 'other team');
});

test('the last of a team cannot leave it with their key', async () => {
  const { p, game } = await apart();
  p.press('KeyG');
  assert.deepEqual(sides(game), [BLUE_TEAM, ORANGE_TEAM, ORANGE_TEAM, ORANGE_TEAM]);
});

test('the button that would take the last of a team away is off', async () => {
  const { p } = await apart();
  assert.ok(p.disabled('aria-label="Move Player 1 to the orange team"'));
});

test('a computer goes over to the other team with its button, which leaves two against two', async () => {
  const { game } = await apart();
  game.seating.switchSide(playerNumber(2));
  assert.deepEqual(sides(game), [BLUE_TEAM, ORANGE_TEAM, BLUE_TEAM, ORANGE_TEAM]);
  assert.deepEqual(budgetsOf(game), [120, 120]);
});

/** A melee of two teams where the orange team has been given a step more by hand. */
async function handicap() {
  const m = await teams();
  m.game.seating.stepSideBudget(ORANGE_TEAM, 1);
  return { ...m, step: m.game.config.teams.budgetStep };
}

test('a team can be given more points by hand', async () => {
  const { game, step } = await handicap();
  assert.deepEqual(budgetsOf(game), [120, 120 + step]);
});

test('points given by hand stay as a computer comes', async () => {
  const { game, step } = await handicap();
  game.seating.addSeat('computer');
  assert.deepEqual(budgetsOf(game), [120, 120 + step]);
});

test('three against one have as many points, with those given by hand on top', async () => {
  const { game, step } = await handicap();
  game.seating.addSeat('computer');
  game.seating.switchSide(PLAYER_2);
  assert.deepEqual(budgetsOf(game), [180, 180 + step]);
  assert.ok(game.seating.fleets[0].team.length >= 3);
});

/** Whether the mark beside a team's name on the menu is a diamond, as the rings of its ships are. */
const hasDiamond = (p: BareGame, side: Side) => p.html(`data-side="${side}"`).includes('rotate-45');

test('on the menu only the orange team is marked with a diamond', async () => {
  const { p } = await teams();
  assert.deepEqual([hasDiamond(p, BLUE_TEAM), hasDiamond(p, ORANGE_TEAM)], [false, true]);
});

/** Whether something in this team's panel is pressed in, as a ship that is kept is. */
const marksAShip = (p: BareGame, side: Side) => p.html(`data-side="${side}"`).includes('aria-pressed="true"');

test('either player of a team draws its ships again around those that are kept, with their keys too', async () => {
  const { p, game } = await teams();
  game.seating.addSeat('player 2');
  const [first] = game.seating.fleets[0].team,
    before = shipsOf(game);
  p.press('KeyF');
  assert.ok(marksAShip(p, BLUE_TEAM), 'as kept');
  for (let i = 0; i < 5; i++) p.press('KeyL');
  assert.equal(game.seating.fleets[0].team[0], first);
  assert.notEqual(shipsOf(game)[0], before[0]);
  assert.equal(shipsOf(game)[1], before[1]);
});

test('two teams, their sides and a handicap are remembered', async () => {
  const { p, game } = await teams();
  game.seating.switchSide(playerNumber(2));
  game.seating.stepSideBudget(BLUE_TEAM, 1);
  const again = (await p.nextVisit()).game;
  assert.deepEqual([again.mode, again.seating.sides === 'teams', sides(again)], ['melee', true, sides(game)]);
  assert.deepEqual(
    again.seating.fleets.map((f) => f.budget),
    game.seating.fleets.map((f) => f.budget),
  );
});

test('a handicap is still remembered after a visit without a melee', async () => {
  const { p, game } = await teams();
  game.seating.stepSideBudget(BLUE_TEAM, 1);
  const [{ extra }] = game.seating.fleets;
  game.setMode('duel');
  const next = await p.nextVisit();
  next.game.setSkill(PLAYER_2, 'hard');
  const { game: again } = await next.nextVisit();
  again.setMode('melee');
  assert.deepEqual(
    again.seating.fleets.map((f) => f.extra),
    [extra, 0],
  );
});

test('two teams remembered from a visit that ended in another mode are there as soon as the melee is', async () => {
  const { p, game } = await teams();
  game.setMode('duel');
  const { game: again } = await p.nextVisit();
  assert.equal(again.mode, 'duel');
  again.setMode('melee');
  assert.equal(again.seating.fleets.length, 2);
  again.startMatch();
  assert.deepEqual([again.state, again.world!.teamed], ['playing', true]);
});

test("sides and handicaps saved as they can't be are left out", () => {
  const read = parseLocalChoices(
    '{"twoTeams":true,"extras":[5,"x"],"players":[],"crowd":[{"side":1},{"side":2},{"side":"0"}]}',
  );
  assert.deepEqual(read.crowd, [{ side: 1 }, {}, {}]);
  assert.ok(!read.extras || read.extras.every(Number.isFinite), `${read.extras}`);
});

test('what is kept in a team is let go once only computers are left in it', async () => {
  const { game } = await teams();
  game.seating.toggleKeepIn(BLUE_TEAM, 0);
  assert.deepEqual(game.seating.keptOf(game.seating.fleets[0]), [0]);
  game.seating.switchSide(PLAYER_1);
  assert.deepEqual(game.seating.keptOf(game.seating.fleets[0]), []);
  game.seating.toggleKeepIn(BLUE_TEAM, 0);
  assert.deepEqual(game.seating.keptOf(game.seating.fleets[0]), [], "and can't be kept from here");
  const before = shipsOf(game);
  for (let i = 0; i < 5; i++) game.seating.rerollSide(BLUE_TEAM);
  assert.notEqual(shipsOf(game)[0], before[0], 'but it can be drawn again');
});

test('a step of the budget is a step, also from one that is as high as it may be', async () => {
  const { game } = await teams({ tweaks: { 'config/teams.json': { defaultBudget: 120 } } }),
    { maxBudget, budgetStep } = game.config.teams;
  game.seating.addSeat('computer');
  game.seating.switchSide(PLAYER_2);
  assert.deepEqual(
    game.seating.fleets.map((f) => f.budget),
    [maxBudget, maxBudget],
  );
  game.seating.stepSideBudget(BLUE_TEAM, -1);
  game.seating.switchSide(PLAYER_2);
  assert.deepEqual(
    game.seating.fleets.map((f) => f.budget),
    [240 - budgetStep, 240],
  );
});

test('new tweaks leave both teams with ships that are there, within the new budget', async () => {
  const { game } = await teams(),
    { config } = game,
    few = config.ships.slice(0, 6);
  game.useRuleset(rulesetOf({ ...config, ships: few, teams: { ...config.teams, defaultBudget: 80 } }));
  assert.deepEqual(
    game.seating.fleets.map((f) => f.budget),
    [160, 160],
  );
  for (const f of game.seating.fleets) assert.ok(f.team.every((id) => few.some((s) => s.id === id)));
});

test('the ships that both teams start in are the ones built ahead', async () => {
  const { game } = await teams(),
    ahead = game.nextShips().map((s) => s.id);
  game.startMatch();
  assert.deepEqual(
    ahead,
    game.world!.ships.map((s) => s.cfg.id),
  );
});

/** The colour of each player's keys in How to play. */
const keyColours = (p: BareGame) =>
  [...p.html('id="how-to-play"').matchAll(/<tr[^>]*--pc:([^";]+)[^>]*>(?=<th[^>]*>Player)/g)].map(([, c]) => c);

/** How to play on its basics, which have the keys: from a melee's menu it opens on the modes. */
function openHowToPlayBasics(game: BareGame['game']): void {
  game.openSidePage('howToPlay');
  game.howTab = 'basics';
  game.render();
}

test("How to play shows player 2's keys in a colour of their own, though a computer has their seat", async () => {
  const { p, game } = await teams(),
    { playerColors, teamColors } = game.config.game.render;
  game.seating.addSeat('computer');
  game.seating.switchSide(PLAYER_2);
  openHowToPlayBasics(game);
  assert.deepEqual(keyColours(p), [teamColors.blue[0], playerColors[1]]);
  game.seating.switchSide(PLAYER_1);
  assert.deepEqual(keyColours(p), [teamColors.orange[0], playerColors[0]], 'player 1 is there, and orange');
  game.seating.switchSide(PLAYER_1);
  game.openSidePage(null);
  game.seating.addSeat('player 2');
  game.seating.removeSeat(playerNumber(3));
  game.seating.addSeat('player 2');
  openHowToPlayBasics(game);
  assert.ok(p.html('id="how-to-play"').includes(teamColors.blue[1]), "their team's, once they are there");
});

/** A fight between two teams of two: two people against two computers. */
async function fightOfFour() {
  const m = await partners();
  m.game.startMatch();
  m.p.tick(2);
  return m;
}
/** The ships that each team still has to come. */
const stillToCome = (game: BareGame['game']) => game.seating.fleets.map((f) => f.team.length - 2);

test("in the fight partners' boxes are under one another", async () => {
  const { p } = await fightOfFour();
  assert.deepEqual(p.hudOrder(), [0, 1, 2, 3]);
});

/** Fail unless each team's box shows the ships to come as dots, or as a number if they are too many. */
function assertDotsOrNumber(p: BareGame, left: number[]): void {
  p.all('data-left="').forEach((h, side) =>
    left[side] > 4
      ? assert.equal(words(h), `${left[side]}`, 'too many for dots')
      : assert.equal(h.split('<i ').length - 1, left[side]),
  );
}

test('the ships still to come are shown once for each team', async () => {
  const { p, game } = await fightOfFour(),
    left = stillToCome(game);
  assert.deepEqual(p.hudShipsLeft(), left);
  assertDotsOrNumber(p, left);
});

test("in the fight each pilot has a shade of their team's colour", async () => {
  const { game } = await fightOfFour(),
    { blue, orange } = game.config.game.render.teamColors;
  assert.deepEqual(game.colors, [blue[0], blue[1], orange[0], orange[1]]);
});

test('two people against each other head a side each', async () => {
  const { p, game } = await fightOfFour();
  game.showMenu();
  game.seating.switchSide(PLAYER_2);
  game.startMatch();
  p.tick(2);
  assert.deepEqual(p.hudOrder(), [0, 1, 2, 3]);
  assert.deepEqual(sides(game), [BLUE_TEAM, ORANGE_TEAM, ORANGE_TEAM, ORANGE_TEAM]);
});

test('people on the orange team have their boxes on the left', async () => {
  const { p, game } = await fightOfFour();
  game.showMenu();
  for (const i of [0, 2, 1, 3]) game.seating.switchSide(playerNumber(i)); // (a team always keeps somebody)
  game.startMatch();
  p.tick(2);
  assert.deepEqual(sides(game), [ORANGE_TEAM, ORANGE_TEAM, BLUE_TEAM, BLUE_TEAM]);
  assert.deepEqual(p.hudOrder(), [0, 1, 2, 3]);
});

/** Two teams, of which the blue one has just won, with one of its ships lost. `names`: those of a team's ships. */
async function blueWins() {
  const { p, game } = await teams();
  game.seating.addSeat('computer');
  game.startMatch();
  const w = game.world!,
    names = (side: Side) => game.seating.fleets[side].team.map((id) => game.ship(id).name);
  p.tick(2);
  unhurt(w.ships); // (nobody dies of anything else)
  p.strike(2);
  (w.fleets[1] as ShipConfig[]).length = 2; // (the orange team has no more than the two that fly)
  p.strike(1, 3);
  p.tickUntil(() => game.state === 'over', 60 * 20);
  return { p, game, names };
}

/** Of each ship that the result lists, whether it is struck out. */
const struckOut = (p: BareGame) =>
  [...p.html('id="over"').matchAll(/<li[^>]*class="([^"]*)"/gs)].map(([, c]) => c.split(' ').includes('lost'));

test('the result of two teams names the one that won, with the ships that it has left', async () => {
  const { p, names } = await blueWins();
  assert.match(p.text('over'), /Your team wins!/);
  assert.match(p.text('over'), new RegExp(`${names(BLUE_TEAM).length - 1} ships? left`));
});

test('the result of two teams keeps the colours of the fight, whatever the menu has by now', async () => {
  const { game } = await blueWins(),
    { blue, orange } = game.config.game.render.teamColors;
  game.seating.crowd[0].side = ORANGE_TEAM;
  assert.deepEqual(game.colors, [blue[0], orange[0], blue[1], orange[1]]);
});

test('the result of two teams strikes out the ships that were lost, in the order that they flew', async () => {
  const { p, names } = await blueWins();
  assert.deepEqual(struckOut(p), [...names(BLUE_TEAM).map((_, k) => k === 1), true, true]);
});

test('a ship of the winners that is destroyed behind the result still counts as left', async () => {
  const { p, game } = await blueWins(),
    before = p.text('over'),
    struck = struckOut(p);
  p.strike(0);
  p.tick(60);
  game.render();
  assert.equal(game.world!.ships[0].alive, false);
  assert.deepEqual([p.text('over'), struckOut(p)], [before, struck]);
});

test('after the result of two teams the next match is of two teams again', async () => {
  const { game } = await blueWins();
  game.startMatch();
  assert.deepEqual([game.state, game.world!.teamed, game.world!.winner], ['playing', true, null]);
});

/** Whether a ring is a diamond on its corner, rather than round: how far it reaches to the upper right, next to the right. */
function isDiamond(ring: Mesh): boolean {
  ring.updateWorldMatrix(true, false);
  const at = ring.geometry.getAttribute('position'),
    v = ring.position.clone(),
    o = ring.getWorldPosition(ring.position.clone()),
    far = { side: 0, corner: 0 };
  for (let i = 0; i < at.count; i++) {
    v.fromBufferAttribute(at, i).applyMatrix4(ring.matrixWorld).sub(o);
    far.side = Math.max(far.side, v.x);
    far.corner = Math.max(far.corner, (v.x + v.y) * Math.SQRT1_2);
  }
  return far.corner / far.side < 0.8;
}

/** Of each ship, whether its marks are diamonds: its ring, its gauges, a power-up's ring and the one that closes in at the start. */
function diamonds(game: BareGame['game']): boolean[] {
  return game.world!.ships.map((s) => {
    const view = game.renderer.shipView(s.id)!,
      rings = [isDiamond(view.model.ring!), isDiamond(view.model.gauges!.mesh), isDiamond(view.boost.mesh)],
      start = view.highlight?.mesh;
    assert.equal(!!start?.visible, s.player < 2, `${s.player}: a start ring on people's ships only`); // (a hidden one keeps the turn it last had)
    if (start) {
      start.updateWorldMatrix(true, false);
      const turned = Math.atan2(start.matrixWorld.elements[1], start.matrixWorld.elements[0]);
      assert.ok(Math.abs(turned) < 1e-6, `the start ring is turned by ${turned}`);
      rings.push(!!start.material.uniforms.uDiamond.value);
    }
    assert.equal(new Set(rings).size, 1, `${s.player}: ${rings}`);
    return rings[0];
  });
}
/** Every ship has a power-up's ring round it. */
function boostAll(game: BareGame['game']): void {
  for (const s of game.world!.ships) s.boost = { what: game.config.game.powerUps.kinds[0], t: 5, duration: 5 };
}
function turnAll(game: BareGame['game'], angle: number): void {
  for (const s of game.world!.ships) (s as { angle: number }).angle = angle;
}
/** A fight of two teams with its scene kept, with a person on each side, and so a start ring on each. */
async function drawnTeamFight() {
  const { p, game } = await teams();
  game.seating.crowd[1].human = true;
  game.startMatch();
  game.setRendering(true);
  return { p, game };
}

test("the orange team's ships have diamonds that stay upright, and the others round rings", async () => {
  const { p, game } = await drawnTeamFight();
  for (const angle of [0, 1, 2.5]) {
    turnAll(game, angle);
    boostAll(game);
    p.tick();
    assert.deepEqual(diamonds(game), [false, true, false], `facing ${angle}`);
  }
});

test('without teams every ship has round rings, also after a fight with teams', async () => {
  const { p, game } = await drawnTeamFight();
  boostAll(game);
  p.tick();
  game.setRendering(false);
  game.showMenu();
  game.seating.setSides('free');
  game.startMatch();
  game.setRendering(true);
  boostAll(game);
  p.tick();
  assert.deepEqual(diamonds(game), [false, false, false]);
});

/** A fight of three carriers, two of them blue and the middle one orange, which have all used their specials. */
async function carriers() {
  const { game } = await teams(),
    {
      teamColors: { blue, orange },
    } = game.config.game.render;
  const carrier = game.config.ships.find((s) => s.id === 'bastion_carrier')!;
  game.newWorld(
    seated([carrier, carrier, carrier], { humans: [true, true, true], sides: [BLUE_TEAM, ORANGE_TEAM, BLUE_TEAM] }),
    5,
    {
      teamFleets: [
        [carrier, carrier, carrier],
        [carrier, carrier],
      ],
    },
  );
  game.state = 'playing';
  game.setRendering(true);
  const w = game.world!,
    r = game.renderer;
  for (const s of w.ships) {
    s.energy = s.cfg.energy.max;
    w.useAbility(s, 'secondary');
  }
  r.sync(w, 0);
  return { w, r, colours: [blue[0], orange[0], blue[1]], blue };
}
const hue = (c: Color) => c.getHSL({ h: 0, s: 0, l: 0 }).h.toFixed(3);
/** The hues of everything that this view is made of. */
function huesOf(obj: Object3D): Set<string> {
  const hues = new Set<string>();
  obj.traverse((o) => {
    const c = (o as Mesh<never, MeshBasicMaterial>).material?.color;
    if (c) hues.add(hue(c));
  });
  return hues;
}
/** The third ship is shot down, and the world goes on until a gate opens for the next. */
function untilItsGate(w: Fight): void {
  destroy(w, w.ships[2]);
  until(w, () => w.gates.length > 0, 8, []);
}

const ringColour = (r: BareGame['game']['renderer'], s: Ship) =>
  `#${r.shipView(s.id)!.model.ring!.material.color.getHexString()}`;
/** The colour of the first gate that is open. */
const gateColour = (r: BareGame['game']['renderer'], w: Fight) =>
  `#${(r.views.get(w.gates[0].id)!.obj as Mesh<never, ShaderMaterial>).material.uniforms.uColor.value.getHexString()}`;

test("ships are in their team's colours", async () => {
  const { w, r, colours } = await carriers();
  w.ships.forEach((s, i) => {
    assert.equal(ringColour(r, s), colours[i]);
  });
});

test("drones are in their team's colours", async () => {
  const { w, r, colours } = await carriers();
  w.ships.forEach((s, i) => {
    const hues = huesOf(r.views.get(w.drones.find((d) => d.owner === s)!.id)!.obj);
    assert.ok(hues.has(hue(new Color(colours[i]))), `${i}: ${[...hues]}`);
  });
});

test("gates are in their team's colours", async () => {
  const { w, r, blue } = await carriers();
  untilItsGate(w);
  r.sync(w, 0);
  assert.equal(gateColour(r, w), blue[1]);
});

// ---------------------------------------------------------------- online

/** A room of this many, where the host has picked a melee of two teams. */
async function online(people: number): Promise<Room> {
  const r = await roomOf(people);
  r.host.setMode('melee');
  r.host.seating.setSides('teams');
  r.settle();
  return r;
}
const menu = (g: FakeGame) => [
  g.mode,
  g.seating.sides,
  ...(g.seating.inTeams ? [sides(g), shipsOf(g), g.seating.fleets.map((f) => f.budget)] : []),
];
const alike = (r: Room) => {
  for (const g of all(r)) assert.deepEqual(menu(g), menu(r.host));
};
/** What the host has of who is ready. */
const said = (r: Room) => r.host.seating.crowd.map((p) => !!p.ready);

test('online whoever comes joins the smaller team, and all see the same two', async () => {
  const r = await online(5);
  assert.deepEqual(sides(r.host), [BLUE_TEAM, ORANGE_TEAM, BLUE_TEAM, ORANGE_TEAM]);
  assert.equal(r.watchers[2].online!.me, SPECTATOR);
  alike(r);
});

/** An online room of three: the third to come is on the blue team with the host, and is not the guest. */
async function thirdPlayer() {
  const r = await online(3),
    [third] = r.watchers;
  return { r, third };
}

test('any player can turn two teams off, and on again', async () => {
  const { r, third } = await thirdPlayer();
  third.seating.setSides('free');
  r.settle();
  assert.equal(r.host.seating.sides, 'free');
  alike(r);
  third.seating.setSides('teams');
  r.settle();
  assert.equal(r.host.seating.sides, 'teams');
  alike(r);
});

test("a player cannot move another, nor change a budget or the other team's ships", async () => {
  const { r, third } = await thirdPlayer(),
    before = shipsOf(r.host);
  third.seating.switchSide(PLAYER_1);
  third.seating.stepSideBudget(BLUE_TEAM, 1);
  third.seating.rerollSide(ORANGE_TEAM);
  r.settle();
  assert.deepEqual(sides(r.host), [BLUE_TEAM, ORANGE_TEAM, BLUE_TEAM]);
  assert.deepEqual(budgetsOf(r.host), [120, 120]);
  assert.deepEqual(shipsOf(r.host), before);
});

test("any player draws their team's ships again, around those that they keep", async () => {
  const { r, third } = await thirdPlayer(),
    before = shipsOf(r.host);
  third.seating.toggleKeepIn(BLUE_TEAM, 0);
  r.settle();
  third.seating.rerollSide(BLUE_TEAM);
  r.settle();
  assert.equal(shipsOf(r.host)[0].split(',')[0], before[0].split(',')[0]);
  assert.notEqual(shipsOf(r.host)[0], before[0]);
  assert.equal(shipsOf(r.host)[1], before[1]);
  alike(r);
});

test('any player changes their own side', async () => {
  const { r, third } = await thirdPlayer();
  third.seating.switchSide(playerNumber(2));
  r.settle();
  assert.deepEqual(sides(r.host), [BLUE_TEAM, ORANGE_TEAM, ORANGE_TEAM]);
  alike(r);
});

test('new ships for a team ask its players again whether they are ready', async () => {
  const r = await online(4),
    [third] = r.watchers;
  ready(r, [r.guest, third]);
  assert.deepEqual(said(r), [false, true, true, false]);
  r.host.seating.rerollSide(BLUE_TEAM);
  r.settle();
  assert.deepEqual(said(r), [false, true, false, false]);
});

test('a change of sides asks everyone again whether they are ready', async () => {
  const r = await online(4),
    [third] = r.watchers;
  ready(r, [r.guest, third]);
  r.watchers[1].seating.switchSide(playerNumber(3));
  r.settle();
  assert.deepEqual(said(r), [false, false, false, false]);
});

test('a ready, or a wish for other ships, that crosses new ones for the team counts for nothing', async () => {
  const r = await online(3),
    [third] = r.watchers;
  r.host.seating.rerollSide(BLUE_TEAM);
  const drawn = shipsOf(r.host)[0];
  third.online!.setReady();
  third.seating.rerollSide(BLUE_TEAM);
  third.seating.switchSide(playerNumber(2));
  r.settle();
  assert.equal(shipsOf(r.host)[0], drawn);
  assert.deepEqual([sides(r.host), !!r.host.seating.crowd[2].ready], [[BLUE_TEAM, ORANGE_TEAM, BLUE_TEAM], false]);
  alike(r);
});

/** The guest says ready just as the host makes this change, which it has yet to hear of: fail if that counts. */
function assertCrossedReadyIsVoid(r: Room, change: () => void, what: string): void {
  ready(r, [r.guest]);
  assert.equal(said(r)[1], true, `ready before ${what}`);
  r.guest.pick({ ready: false });
  r.settle();
  change();
  r.guest.online!.setReady();
  r.settle();
  assert.equal(said(r)[1], false, what);
  assert.equal(!!r.guest.seating.crowd[1].ready, false, `${what}, as the guest sees it`);
}

test('nor does a ready that crosses a change of the other team, of the hazards, or of the whole melee', async () => {
  const r = await online(2);
  r.host.online!.melee!.addComputer();
  r.settle();
  assertCrossedReadyIsVoid(r, () => r.host.seating.switchSide(playerNumber(2)), 'the computer goes over');
  assertCrossedReadyIsVoid(r, () => r.host.seating.stepSideBudget(BLUE_TEAM, 1), 'more for the other team');
  assertCrossedReadyIsVoid(r, () => r.host.setArena({ hazards: 'high' }), 'the hazards');
  assertCrossedReadyIsVoid(r, () => r.host.seating.setSides('free'), 'no teams');
  assertCrossedReadyIsVoid(r, () => r.host.seating.setSides('teams'), 'teams');
});

test('a change of either budget, or of teams or none, takes back who was ready', async () => {
  const r = await online(3);
  for (const change of [
    () => r.host.seating.stepSideBudget(BLUE_TEAM, 1),
    () => r.host.seating.setSides('free'),
    () => r.host.seating.setSides('teams'),
  ]) {
    ready(r, [r.guest, r.watchers[0]]);
    assert.deepEqual(said(r), [false, true, true]);
    change();
    r.settle();
    assert.deepEqual(said(r), [false, false, false], `${change}`);
  }
});

test('when a player leaves two teams the others are asked again, and nothing starts by itself', async () => {
  const r = await online(4);
  ready(r, [r.host, ...r.watchers]);
  assert.deepEqual(said(r), [true, false, true, true]);
  r.guest.goingOnline.leave();
  r.settle();
  assert.deepEqual(
    [r.host.state, sides(r.host), said(r)],
    ['menu', [BLUE_TEAM, BLUE_TEAM, ORANGE_TEAM], [false, false, false]],
  );
  for (const g of r.watchers) assert.deepEqual(menu(g), menu(r.host));
});

test('two partners who keep the same ship at once keep it, and one who lets go of it lets go', async () => {
  const r = await online(3),
    [third] = r.watchers;
  r.host.seating.toggleKeepIn(BLUE_TEAM, 0);
  third.seating.toggleKeepIn(BLUE_TEAM, 0);
  r.settle();
  for (const g of all(r)) assert.deepEqual(g.seating.keptOf(g.seating.fleets[0]), [0]);
  third.seating.toggleKeepIn(BLUE_TEAM, 0);
  r.settle();
  for (const g of all(r)) assert.deepEqual(g.seating.keptOf(g.seating.fleets[0]), []);
});

test('during a match nobody changes the teams, whatever they ask', async () => {
  const r = await online(3),
    before = shipsOf(r.host);
  ready(r);
  r.run(10);
  assert.equal(r.host.state, 'playing');
  for (const what of ['draw', 'switch', 'keep'] as const)
    r.guestLink.send({ type: 'ask-fleet', what, team: r.host.seating.fleets[1].team, at: 0, on: true });
  r.guestLink.send({ type: 'ask-mode', mode: 'melee', sides: 'free' });
  r.settle();
  assert.deepEqual(
    [shipsOf(r.host), sides(r.host), r.host.seating.sides, r.host.seating.keptOf(r.host.seating.fleets[1])],
    [before, [BLUE_TEAM, ORANGE_TEAM, BLUE_TEAM], 'teams', []],
  );
});

/** Everyone is ready, and the start that the host sends for the match is this. */
function startOfTheMatch(r: Room) {
  let start: Extract<NetMessage, { type: 'match' }>['start'] | undefined;
  r.hostLink.loses = (m) => {
    if (m.type === 'match') start ??= m.start;
    return false;
  };
  ready(r);
  return start!;
}

test('a start for two teams that makes no sense is refused', async () => {
  const r = await online(3),
    start = startOfTheMatch(r);
  const [blue, orange] = start.teams!,
    checked = (change: object) =>
      checkStart(r.guest, { type: 'start', config: '', ...start, ...change } as Extract<Received, { type: 'start' }>);
  assert.deepEqual(checked({})!.ships, [blue[0], orange[0], blue[1]]);
  for (const bad of [
    { sides: [0, 1] },
    { sides: [0, 1, 0, 1] },
    { sides: [0, 0, 0] },
    { sides: [0, 1, 2] },
    { sides: null },
    { teams: [blue.slice(0, 1), orange] },
    { teams: [blue] },
  ])
    assert.equal(checked(bad), null, JSON.stringify(bad));
});

/** From here on the host's menu reaches nobody. */
function loseTheMenus(r: Room): void {
  for (const l of r.links) l.loses = (m) => m.type === 'view';
}

test('whoever watches has the teams of the match that starts, though the menu they saw had none', async () => {
  const r = await online(5),
    late = r.watchers[2];
  Object.assign(late.seating, { sides: 'free', fleets: [] });
  loseTheMenus(r);
  ready(r, all(r).slice(0, 4));
  r.run(10);
  assert.deepEqual(
    [late.state, late.seating.sides, shipsOf(late), late.world!.sides],
    ['playing', 'teams', shipsOf(r.host), [BLUE_TEAM, ORANGE_TEAM, BLUE_TEAM, ORANGE_TEAM]],
  );
});

test('back from online play the teams of this keyboard are as they were', async () => {
  const { game } = await teams(),
    before = [sides(game), shipsOf(game)],
    guest = await browser(),
    r = await meet<BareGame['game'], FakeGame>(game, guest);
  game.setMode('melee');
  r.settle();
  game.seating.setSides('teams');
  game.seating.rerollSide(BLUE_TEAM);
  r.settle();
  game.goingOnline.leave();
  game.setMode('melee');
  assert.deepEqual([sides(game), shipsOf(game)], before);
});

for (const [when, sides] of [
  ['whose menu is on two teams', 'teams'],
  ['who went back to free for all', 'free'],
] as const) {
  test(`the handicap of this keyboard is not for the room of a host ${when}`, async () => {
    const { game } = await teams();
    game.seating.stepSideBudget(BLUE_TEAM, 1);
    game.seating.setSides(sides);
    await meet<BareGame['game'], FakeGame>(game, await browser());
    game.setMode('melee');
    game.seating.setSides('teams');
    assert.deepEqual(
      game.seating.fleets.map((f) => f.extra),
      [0, 0],
    );
  });
}

test('back from online play the two teams from before a look at PvE are as they were', async () => {
  const { game } = await teams(),
    before = shipsOf(game);
  game.seating.setSides('pve');
  await meet<BareGame['game'], FakeGame>(game, await browser());
  game.goingOnline.leave();
  game.setMode('melee');
  game.seating.setSides('teams');
  assert.deepEqual(shipsOf(game), before);
});

test("a guest shows no fleet with a ship that the host's new rules lack", async () => {
  const r = await online(2),
    { ships } = r.guest.config,
    [[lost]] = r.guest.seating.fleets.map((f) => f.team);
  r.guest.useRuleset(rulesetOf({ ...r.guest.config, ships: ships.filter((s) => s.id !== lost) }, {}, 'host'));
  assert.deepEqual(r.guest.seating.fleets[0].team, []);
});

/** These ships are shot down, as the last of their team's fleet. */
function loseFromTheirLastShips(w: Fight, ...ships: number[]): void {
  for (const i of ships) {
    w.ships[i].nth = w.fleets[i].length - 1;
    destroy(w, w.ships[i]);
  }
}
/** Two against two in a fight online, with a fifth who watches. */
async function fourInAFight() {
  const r = await online(5);
  ready(r, all(r).slice(0, 4));
  r.run(30);
  return r;
}
/** The same once the orange team has lost all its ships. */
async function blueHasWon() {
  const r = await fourInAFight();
  loseFromTheirLastShips(r.host.world!, 1, 3);
  r.runUntil(() => all(r).every((g) => g.state === 'over'), 'the match is over');
  return r;
}

test('all four of two teams fly in the same fight, on every screen', async () => {
  const r = await fourInAFight();
  for (const g of all(r)) {
    assert.equal(g.state, 'playing');
    assert.deepEqual(g.world!.sides, [BLUE_TEAM, ORANGE_TEAM, BLUE_TEAM, ORANGE_TEAM]);
    assert.equal(g.world!.teamed, true);
  }
});

test('partners take turns with one fleet, and when it is lost the whole other team has won, for everyone', async () => {
  const r = await blueHasWon();
  for (const g of all(r)) {
    assert.equal(g.state, 'over');
    assert.deepEqual(g.world!.winners(), [0, 2]);
  }
});

test('a match of two teams has a rematch once all four are ready', async () => {
  const r = await blueHasWon();
  ready(r, all(r).slice(0, 4));
  assert.equal(r.host.state, 'playing');
});

test('a match of two teams can be had again as it was until a team is redrawn', async () => {
  const r = await fourInAFight();
  r.host.togglePause();
  r.host.showMenu();
  r.settle();
  assert.equal(r.host.online!.sameAgain, true);
  r.host.seating.rerollSide(BLUE_TEAM);
  assert.equal(r.host.online!.sameAgain, false, 'the teams have changed');
  assert.deepEqual(sides(r.host), [BLUE_TEAM, ORANGE_TEAM, BLUE_TEAM, ORANGE_TEAM]);
});

test('whoever comes into a match of two teams watches the same fight', async () => {
  const r = await online(3);
  ready(r);
  r.run(30);
  const late = await browser();
  r.watch(late);
  r.settle();
  r.run(60);
  assert.deepEqual(
    [late.state, late.world!.teamed, late.world!.sides],
    ['playing', true, [BLUE_TEAM, ORANGE_TEAM, BLUE_TEAM]],
  );
  assert.ok(Math.abs(late.world!.time - r.host.world!.time) < 1);
  pause(r.host);
  r.runUntil(() => allPaused(r), 'all stand still at the same step');
  assert.equal(hashWorld(late.world!), hashWorld(r.host.world!));
});

/** A host and a guest with two computers, one of them in the orange team, and then a third person. */
async function joinedInPlaceOfAComputer() {
  const r = await online(2);
  r.host.online!.melee!.addComputer();
  r.host.online!.melee!.addComputer();
  r.host.seating.changeSide(playerNumber(3));
  r.settle();
  assert.deepEqual(sides(r.host), [BLUE_TEAM, ORANGE_TEAM, BLUE_TEAM, BLUE_TEAM]);
  await addWatcher(r);
  return r;
}

test('a person who comes in place of a computer joins its team', async () => {
  const r = await joinedInPlaceOfAComputer();
  assert.deepEqual(
    [sides(r.host), r.host.seating.crowd.map((p) => p.human)],
    [
      [BLUE_TEAM, ORANGE_TEAM, BLUE_TEAM, BLUE_TEAM],
      [true, true, false, true],
    ],
  );
});

test('when a person goes no team is left empty', async () => {
  const r = await joinedInPlaceOfAComputer();
  r.guest.goingOnline.leave();
  r.settle();
  assert.deepEqual(r.host.seating.crowd.map((p) => p.side).toSorted(), [BLUE_TEAM, BLUE_TEAM, ORANGE_TEAM]);
});

/** The teams and sides as this browser has them. */
const teamsAndSides = (g: FakeGame) => JSON.stringify([sides(g), shipsOf(g)]);

test('teams or sides from the host that make no sense change nothing', async () => {
  const r = await online(3),
    seen = teamsAndSides(r.guest),
    send = (m: unknown) => {
      r.hostLink.send(m as NetMessage);
      r.settle();
    };
  const view = r.host.online!.spectators.view(r.hostLink) as Extract<NetMessage, { type: 'view' }>;
  for (const fleets of [
    null,
    3,
    [],
    [view.fleets![0]],
    [null, null],
    [{ ...view.fleets![0], team: ['nothing'] }, view.fleets![1]],
    [{ ...view.fleets![0], kept: [99] }, view.fleets![1]],
    [{ ...view.fleets![0], budget: 'x' }, view.fleets![1]],
  ])
    send({ ...view, fleets });
  for (const side of [2, '1', undefined, 0]) send({ ...view, picks: view.picks.map((p) => ({ ...p, side })) });
  assert.equal(teamsAndSides(r.guest), seen);
});

test("a guest's wish for a team that makes no sense changes nothing", async () => {
  const r = await online(3),
    seen = teamsAndSides(r.guest);
  for (const ask of [
    { what: 'keep', at: 99 },
    { what: 'keep', at: 'length' },
    { what: 'keep' },
    { what: 'explode' },
    { what: 'draw', team: 5 },
  ])
    r.guestLink.send({
      type: 'ask-fleet',
      team: r.guest.seating.fleetOf(PLAYER_2).team,
      ...ask,
    } as unknown as NetMessage);
  r.settle();
  assert.equal(teamsAndSides(r.host), seen);
  assert.deepEqual(r.host.seating.keptOf(r.host.seating.fleets[1]), []);
});

/** This browser as the guest of Ana, who has picked a melee of two teams. */
async function guestOfAna() {
  const p = await openGame(),
    host = await browser(),
    r = await meet<FakeGame, BareGame['game']>(host, p.game);
  host.myName = 'Ana';
  host.online!.sayName();
  host.setMode('melee');
  host.seating.setSides('teams');
  r.settle();
  return { p, host, r };
}

test('a guest sees the panels of both teams, their own as theirs', async () => {
  const { p } = await guestOfAna();
  assertStarts(panels(p)[0], 'Blue teamAna');
  assertSays(panels(p)[0], 'Ana starts in');
  assertStarts(panels(p)[1], 'Orange teamyou');
  assertSays(panels(p)[1], 'You start in');
});

test('a guest of two teams can change no budget, and draw only their own team', async () => {
  const { p } = await guestOfAna();
  assert.equal(p.all('title="Bigger budget"').length, 0);
  assert.equal(p.all('title="Draw ').length, 1);
});

test('a screen reader tells a guest the points of their team', async () => {
  const { p } = await guestOfAna();
  p.assertSays('announcer', 'Orange team: 60 points');
});

/** The same once the host has added a computer and put it in the orange team, with the guest. */
async function withComputer() {
  const m = await guestOfAna();
  m.host.online!.melee!.addComputer();
  m.host.seating.changeSide(playerNumber(2));
  m.r.settle();
  return m;
}

test('a guest goes over to the other team with their key', async () => {
  const { p, host, r } = await withComputer();
  assert.deepEqual(sides(p.game), [BLUE_TEAM, ORANGE_TEAM, ORANGE_TEAM]);
  p.press('KeyG');
  r.settle();
  assert.deepEqual(sides(host), [BLUE_TEAM, BLUE_TEAM, ORANGE_TEAM]);
  assert.equal(pilots(p).length, 3);
});

test('a guest is told that their team wins, when it is the blue one that they went over to', async () => {
  const { p, host, r } = await withComputer();
  p.press('KeyG');
  r.settle();
  host.online!.setReady();
  p.game.online!.setReady();
  r.settle();
  r.run(30);
  loseFromTheirLastShips(host.world!, 2);
  r.runUntil(() => p.game.state === 'over', 'the match is over');
  p.assertSays('over', 'Your team wins!');
});
