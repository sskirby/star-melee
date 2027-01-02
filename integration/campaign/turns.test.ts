// The turns of a campaign on its map: the keys that move the ark and end a turn.
// In the real game (integration/support/campaign-game.ts). Its rules: unit/src/campaign/. Drawing, layout and clicks: e2e/campaign/campaign.*.spec.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, type BareGame } from '../support/bare-game.ts';
import { hexDistance, hexesOf } from '../../src/maths/hex.ts';
import { arkAt as arkOn } from '../../unit/src/campaign/ark.set-up.ts';
import { arkAt, campaign, haveMoved, holdEnter, seeAll } from '../support/campaign-game.ts';
import { placeOf } from '../../unit/src/campaign/state.set-up.ts';

test('the keys and the arrows move over the map', async () => {
  const { p, c } = await campaign(),
    { row, col } = c.state.ark;
  p.press('KeyD');
  assert.deepEqual(p.game.campaign.cursor, { row, col: col + 1 });
  assert.equal(p.buttons('map-panel')[0], 'Move here (Space)');
  p.press('KeyS');
  p.press('KeyW');
  p.press('ArrowLeft');
  assert.deepEqual(p.game.campaign.cursor, { row, col }, 'as do the arrows');
});

test('Space takes the ark to the hex under the cursor', async () => {
  const { p, c } = await campaign(),
    { row, col } = c.state.ark;
  p.press('ArrowRight');
  p.press('Space');
  assert.deepEqual(c.state.ark, { row, col: col + 1 });
  assert.equal(p.game.campaign.mapCursor, null, 'on to where the ark is');
});

test('Space does nothing to a hex that the cursor leaves in the same frame', async () => {
  const { p, c } = await campaign(),
    { row, col } = c.state.ark;
  p.press('KeyD');
  p.down('KeyD');
  p.down('Space');
  p.tick();
  assert.deepEqual(c.state.ark, { row, col });
  assert.deepEqual(p.game.campaign.cursor, { row, col: col + 2 });
});

test('Enter pressed in the same frame as Space does not end the turn too', async () => {
  const { p } = await campaign();
  p.press('KeyD');
  p.down('Space');
  p.down('Enter');
  p.tick();
  assert.equal(p.game.hold, null);
});

test('the cursor stops at the edge of the map', async () => {
  const { p } = await campaign();
  for (let i = 0; i < 30; i++) p.press('KeyA');
  assert.equal(p.game.campaign.cursor.col, 0);
});

test('while the ark can still move, the turn asks for Enter to be held', async () => {
  const { p, c } = await campaign();
  assert.equal(p.text('map-end'), 'End turn (hold Enter)');
  p.press('Enter');
  assert.equal(c.state.turn, 1);
});

test('an ark that is kept where it is has no moves to hold Enter for', async () => {
  const { p, c } = await campaign();
  c.state.stuck = true;
  p.game.render();
  assert.equal(p.text('map-end'), 'End turn (Enter)');
});

test('a second press of Enter ends no other turn, as the ark can move again', async () => {
  const { p, c } = await campaign();
  haveMoved(p, c);
  p.press('Enter');
  p.press('Enter');
  assert.equal(c.state.turn, 2);
});

test('Enter ends the turn once the ark has moved and there is nothing to do', async () => {
  const { p, c } = await campaign();
  haveMoved(p, c);
  assert.equal(p.text('map-end'), 'End turn (Enter)');
  p.press('Enter');
  assert.equal(c.state.turn, 2);
  p.assertSays('campaign', 'Turn 2');
});

test('Space does not end a turn in which there is nothing to do', async () => {
  const { p, c } = await campaign();
  haveMoved(p, c);
  p.press('Space');
  assert.equal(c.state.turn, 1);
});

test('holding Enter ends the turn also when the ark could move to the cursor, and leaves it where it is', async () => {
  const { p, c } = await campaign(),
    ark = { ...c.state.ark };
  p.press('KeyD');
  assert.deepEqual([p.buttons('map-panel')[0], p.text('map-end')], ['Move here (Space)', 'End turn (hold Enter)']);
  holdEnter(p);
  assert.deepEqual([c.state.turn, c.state.ark], [2, ark]);
});

test('however often Space is pressed it moves the ark, and ends no turn', async () => {
  const { p, c } = await campaign(),
    { col } = c.state.ark;
  p.press('KeyD');
  holdEnter(p);
  c.state.places = [];
  p.press('KeyD');
  p.press('Space');
  p.press('Space');
  p.press('Space');
  assert.deepEqual([c.state.turn, c.state.ark.col], [2, col + 2]);
});

/** At a planet with guards, which the ark could still fight, and nobody to come by. */
async function atAPlanet() {
  const { p, c } = await campaign(),
    planet = arkAt(p, c, 'planet');
  c.state.places = [planet]; // (nobody comes by)
  haveMoved(p, c); // (so that only its work is left)
  return { p, c };
}
/** Does "End turn" show a hold filling up? */
const isFilling = (p: BareGame) => p.html('id="map-end"').includes('linear-gradient');
/** Hold Enter for half a second, and look at another window. */
function holdAndLookAway(p: BareGame): void {
  p.down('Enter');
  p.tick(30);
  p.blur();
  p.tick(60);
}
/** Hold Enter for half a second, and have the ships to build listed. */
function holdAndListShips(p: BareGame): void {
  p.down('NumpadEnter');
  p.tick(30);
  p.game.campaign.showList('ships');
  p.tick(60);
  p.up('NumpadEnter');
  p.game.campaign.showList(null);
}

test('where the ark could still do something, the turn asks for Enter to be held', async () => {
  const { p } = await atAPlanet();
  assert.equal(p.text('map-end'), 'End turn (hold Enter)');
});

test('a tap on Enter shows the start of the bar, and ends no turn', async () => {
  const { p, c } = await atAPlanet();
  p.press('Enter');
  assert.ok(isFilling(p), 'the bar has started');
  p.tick(90);
  assert.deepEqual([c.state.turn, p.game.hold], [1, null]);
});

test('the turn asks for a hold wherever the cursor is', async () => {
  const { p } = await atAPlanet();
  p.press('Enter');
  p.tick(90);
  p.press('KeyA');
  assert.equal(p.text('map-end'), 'End turn (hold Enter)');
});

test('holding Enter ends one turn, however long it is held', async () => {
  const { p, c } = await atAPlanet();
  p.down('Enter');
  p.tick(50);
  p.down('Enter'); // (the system repeats it)
  assert.equal(c.state.turn, 1);
  p.tick(15);
  assert.equal(c.state.turn, 2);
  p.tick(120);
  assert.equal(c.state.turn, 2);
});

test('a hold ends no turn once the player looks at another window', async () => {
  const { p, c } = await atAPlanet();
  holdAndLookAway(p);
  assert.equal(c.state.turn, 1);
});

test('a hold ends no turn once the ships to build are listed', async () => {
  const { p, c } = await atAPlanet();
  holdAndListShips(p);
  assert.equal(c.state.turn, 1);
});

test('holding the End turn button ends the turn too, also after holds that were broken off', async () => {
  const { p, c } = await atAPlanet();
  holdAndLookAway(p);
  p.up('Enter');
  holdAndListShips(p);
  assert.ok(p.game.holdButton('endTurn'));
  p.tick(70);
  assert.equal(c.state.turn, 2);
});

test('once the work of the turn is done, a tap on Enter ends it', async () => {
  const { p, c } = await atAPlanet();
  c.state.acted = true;
  p.game.render();
  assert.equal(p.text('map-end'), 'End turn (Enter)');
  p.press('Enter');
  assert.equal(c.state.turn, 2);
});

test('a new turn has work again, and asks for a hold', async () => {
  const { p, c } = await atAPlanet();
  c.state.acted = true;
  p.game.render();
  p.press('Enter');
  haveMoved(p, c); // (so that only its work counts)
  assert.equal(p.game.holdButton('endTurn'), true);
});

/** At a planet with work left, and a mine beside it with work of its own. `hold` presses a key, does `then` half way, and returns how many turns went by. */
async function byAPlanetAndAMine() {
  const { p, c } = await campaign(),
    planet = arkAt(p, c, 'planet');
  const mine = {
    ...placeOf(c, 'mine'),
    row: planet.row,
    col: planet.col + (planet.col ? -1 : 1),
  };
  c.state.places = [planet, mine];
  const hold = (key: string, then: () => void = () => {}) => {
    const { turn } = c.state;
    p.down(key);
    p.tick(30);
    then();
    p.tick(60);
    p.up(key);
    p.tick(30);
    return c.state.turn - turn;
  };
  return { p, c, mine, hold };
}

test('Enter let go half way ends no turn', async () => {
  const { p, hold } = await byAPlanetAndAMine();
  assert.equal(
    hold('Enter', () => p.up('Enter')),
    0,
  );
});

test("holding the numpad's Enter ends the turn too, also after one that was let go", async () => {
  const { p, hold } = await byAPlanetAndAMine();
  hold('Enter', () => p.up('Enter'));
  assert.equal(hold('NumpadEnter'), 1);
});

for (const [what, open] of [
  ['the settings are opened', ({ game }: BareGame) => game.openSidePage('settings')],
  ['a probe is aimed', ({ game }: BareGame) => game.campaign.aimProbe(true)],
  [
    'the improvements are shown',
    ({ game }: BareGame) => {
      game.campaign.run!.state.offers = [['engine']];
      game.campaign.showImprovements('');
    },
  ],
] as const) {
  test(`a hold ends no turn once ${what}`, async () => {
    const { p, hold } = await byAPlanetAndAMine();
    assert.equal(
      hold('Enter', () => open(p)),
      0,
    );
  });
}

test('an Enter whose release the game never saw is not held by a tap on the other Enter', async () => {
  const { p, c } = await byAPlanetAndAMine();
  p.down('Enter');
  p.tick(20);
  p.blur();
  p.held.clear(); // let go where the game doesn't see it
  p.press('NumpadEnter');
  p.tick(90);
  assert.equal(c.state.turn, 1);
});

test('Enter let go under Cmd, as on a Mac, ends no turn', async () => {
  const { p, c } = await byAPlanetAndAMine();
  p.down('Enter');
  p.tick(10);
  p.down('MetaLeft');
  p.held.delete('Enter'); // (as on a Mac)
  p.tick(90);
  p.up('MetaLeft');
  assert.equal(c.state.turn, 1);
});

test('a hold ends no turn once the ark has gone on to a place with work of its own', async () => {
  const { p, c, mine } = await byAPlanetAndAMine();
  p.game.campaign.pointAt(mine);
  p.down('Enter');
  p.tick(40);
  p.press('Space');
  p.tick(60);
  assert.deepEqual([c.state.ark.col, c.state.turn], [mine.col, 1]);
  p.up('Enter');
});

/** A fight at a planet that was begun and left, so that it waits. */
async function fightLeftWaiting() {
  const { p, c } = await campaign(),
    planet = arkAt(p, c, 'planet');
  p.press('Space');
  p.press('Escape');
  p.game.quitMatch();
  return { p, c, planet };
}

test('End turn can be held soon after coming to the map', async () => {
  const { p, c } = await campaign();
  arkAt(p, c, 'planet');
  p.game.goingOnline.dialogGrace = 0.5;
  p.tick(40);
  assert.ok(p.game.holdButton('endTurn'));
});

/** "End turn" is in its place, and greyed out. */
function assertNoTurnToEnd(p: BareGame): void {
  assert.equal(p.text('map-end'), 'End turn');
  assert.ok(p.disabled('id="map-end"'));
}

test('while a fight waits there is no turn to end, held or not', async () => {
  const { p, c } = await fightLeftWaiting();
  p.press('Enter');
  p.tick(60);
  assert.ok(p.game.choosing && c.state.fight);
  assertNoTurnToEnd(p);
  assert.equal(p.game.holdButton('endTurn'), false);
});

for (const [what, open] of [
  ['the ships to build are listed', (g) => g.campaign.showList('ships')],
  ['the parts for the ark are listed', (g) => g.campaign.showList('ark')],
  ['the improvements are open', (g) => g.campaign.showImprovements('')],
  ['a probe is aimed', (g) => g.campaign.aimProbe(true)],
] as [string, (g: BareGame['game']) => void][]) {
  test(`while ${what} "End turn" is there, but can't be pressed`, async () => {
    const { p } = await campaign();
    open(p.game);
    assertNoTurnToEnd(p);
  });
}

/** Is "End turn" lit up as the thing to do? */
const isLit = (p: BareGame) => p.html('id="map-end"').includes('bg-accent');
/** Does its tip say that the ark has something left to do? */
const saysWorkIsLeft = (p: BareGame) =>
  p.html('id="map-end"').includes('title="The ark can still move or do something here this turn"');

test('"End turn" is lit up once there is nothing left to do', async () => {
  const { p, c } = await campaign();
  c.state.places = [];
  haveMoved(p, c);
  assert.ok(isLit(p));
});

test('"End turn" is not lit up while the ark can still move, and says that it can', async () => {
  const { p } = await campaign();
  assert.deepEqual([isLit(p), saysWorkIsLeft(p)], [false, true]);
});

test('"End turn" can be pressed again once a list is closed', async () => {
  const { p } = await campaign();
  p.game.campaign.showList('ships');
  p.game.campaign.showList(null);
  assert.ok(!p.disabled('id="map-end"'));
});

test('the map has neither the gear nor the sound button', async () => {
  const { p } = await campaign();
  assert.deepEqual([p.shows('map-end'), p.shows('btn-settings'), p.shows('sound-toggle')], [true, false, false]);
});

test('the menu, reached from the map, has the gear and the sound button', async () => {
  const { p } = await campaign();
  p.press('Escape');
  assert.deepEqual([p.shows('menu'), p.shows('btn-settings'), p.shows('sound-toggle')], [true, true, true]);
});

test('F10 opens and closes the settings over the map all the same', async () => {
  const { p } = await campaign();
  p.press('F10');
  assert.deepEqual([p.shows('settings'), p.shows('btn-settings')], [true, true]);
  p.press('F10');
  assert.ok(p.shows('map-end'));
});

/** The ark is at a way through a black hole, with stars all round it, so that it can go nowhere else. */
async function walledInByStars() {
  const { p, c } = await campaign(),
    hole = c.terrain.find((t) => c.terrainOf(t).leads)!,
    [here] = hole.hexes;
  arkOn(c, here);
  c.state.places = [];
  c.state.terrain!.push({ kind: 'star', hexes: hexesOf(c.rules.map).filter((h) => hexDistance(h, here) === 1) });
  seeAll(c);
  p.game.campaign.mapCursor = null;
  p.game.render();
  return p;
}

test('a way through a black hole is a move that is left to make', async () => {
  const p = await walledInByStars();
  p.assertStarts('map-through', 'Go back through');
  assert.equal(p.text('map-end'), 'End turn (hold Enter)');
});

/** A campaign with these controls changed. */
const withControls = (controls: object) => campaign({ tweaks: { 'config/controls.json': controls } });
/** The two players' own keys. */
const ownKeys = async () => (await openGame()).game.config.controls.players;
/** Player 1 thrusts with Space, and the cursor has been moved and gone to with it. */
async function flyingWithSpace() {
  const [one, two] = await ownKeys(),
    { p, c } = await withControls({ players: [{ ...one, thrust: 'Space' }, two] }),
    { row, col } = c.state.ark;
  p.press('KeyD');
  p.press('Space');
  return { p, c, row, col };
}

test('where a player flies with Space, it still takes the ark to the cursor', async () => {
  const { p, c, row, col } = await flyingWithSpace();
  assert.deepEqual(
    [p.game.campaign.cursor, c.state.ark],
    [
      { row, col: col + 1 },
      { row, col: col + 1 },
    ],
    'the ark has moved, not the cursor',
  );
});

test('where a player flies with Space, the arrow moves the cursor instead', async () => {
  const { p, row } = await flyingWithSpace();
  p.assertSays('map-panel', 'A D ↑ S move over the map');
  p.press('ArrowUp');
  assert.equal(p.game.campaign.cursor.row, row - 1);
});

test("where the arrow has other work too, player 2's key moves over the map", async () => {
  const [one, two] = await ownKeys(),
    { p } = await withControls({ players: [{ ...one, thrust: 'Space', secondary: 'ArrowUp' }, two] });
  p.assertSays('map-panel', 'A D I S move over the map');
});

test('where Space pauses, it still takes the ark to the cursor, and Esc leaves the map', async () => {
  const { p, c } = await withControls({ pause: 'Space' }),
    { row, col } = c.state.ark;
  p.press('KeyD');
  p.press('Space');
  assert.deepEqual([p.game.state, c.state.ark], ['between', { row, col: col + 1 }]);
  p.press('Escape');
  assert.equal(p.game.state, 'menu');
});

test('a Space held since the map fires nothing in the fight', async () => {
  const [one, two] = await ownKeys(),
    { p, c } = await withControls({ players: [{ ...one, primary: 'Space' }, two] });
  arkAt(p, c, 'planet');
  p.down('Space');
  p.tick(5);
  assert.equal(p.game.state, 'playing');
  assert.equal(p.game.keys.player(0).primary, false);
});

test('Enter never begins a fight that waits', async () => {
  const { p, c } = await fightLeftWaiting();
  p.press('Enter');
  assert.equal(p.game.state, 'between');
  p.tick(60);
  p.press('Enter');
  assert.deepEqual([p.game.state, c.state.turn], ['between', 1]);
});
