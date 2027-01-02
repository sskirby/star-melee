// A gauntlet with a computer as wingman in the real game: taking one along on the menu, picking for both ships, and how the run is listed.
// (The way on: ways.test.ts. Its rules: unit/src/gauntlet/coop.test.ts. That it can be played again: integration/leaderboard/coop-replay.test.ts.)
import { clearReports, counted } from '../../unit/src/telemetry/fakes/reports.ts'; // (first: see there)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, words, type BareGame } from '../support/bare-game.ts';
import { inALine } from '../../unit/support/helpers.ts';
import { htmlOf } from '../support/react.ts';
import type { NetLink } from '../../src/online/net.ts';
import { OURS, THEIRS } from '../../src/sim/world/sides.ts';
import { PLAYER_1, PLAYER_2 } from '../../src/config/players.ts';

const { RunList } = await import('../../src/gauntlet/ui/run-lists.tsx'); // (which only bare-game.ts makes Node able to read)

const CONCORD = 'concord_explorer',
  TALON = 'talon_interceptor';

// ---------------------------------------------------------------- situations

/** The menu, with a wingman in the second seat and both ships picked. */
async function menu(options?: Parameters<typeof openGame>[0]): Promise<BareGame> {
  const p = await openGame(options);
  inALine(p.game.config);
  p.game.setMode('gauntlet');
  p.game.coop.addWingman();
  p.game.choose(PLAYER_1, CONCORD);
  p.game.choose(PLAYER_2, TALON);
  return p;
}
/** The first fight of a run. */
async function firstFight(): Promise<BareGame> {
  const p = await menu();
  p.game.startMatch({ seed: 5 });
  p.game.startsIn = 0; // (past the countdown, if there is one)
  return p;
}
/** Both ships win the fight, with 9 crew left. */
function winWithBoth(p: BareGame): void {
  for (const ship of p.game.world!.ships.slice(0, 2)) Object.assign(ship, { crew: 9, invuln: 99 });
  p.destroy(2, 3);
}
const pressAll = (p: BareGame, ...codes: string[]) => codes.forEach((code) => p.press(code));
/** The first fight is won, and both ships are offered something. The keys count already. */
async function choosing(): Promise<BareGame> {
  const p = await firstFight();
  winWithBoth(p);
  p.tick(70);
  return p;
}
/** What was counted of fights and runs. */
const ofRuns = () => counted.filter((c) => c.startsWith('match/') || c.startsWith('gauntlet/'));
const columns = (p: BareGame) => p.all('data-player').map(words);
/** What the screen between fights says of each ship. */
const panels = (p: BareGame) => columns(p).slice(-2); // (after the boxes over the fight)
/** What the button that empties the second seat is called. */
const removeLabel = (p: BareGame) => /aria-label="([^"]*)"/.exec(p.html('id="btn-remove-player"'))?.[1];
const PLACES = [0, 1, 2, 3];
/** Which offer of which ship is highlighted, such as "1.2". */
const highlighted = (p: BareGame) =>
  [0, 1]
    .flatMap((i) => PLACES.map((k) => `${i}.${k}`))
    .filter((at) => /class="[^"]*\bsel\b/.test(p.all(`data-offer="${at}"`)[0] ?? ''));

// ---------------------------------------------------------------- the menu

test('the open seat takes a computer', async () => {
  const p = await openGame();
  p.game.setMode('gauntlet');
  p.assertSays('open-seats', '1 open seat', 'Add player 2', 'Add computer');
});

test("the wingman's column says what it is, and how well it may fly", async () => {
  const [, theirs] = columns(await menu());
  assert.ok(theirs.startsWith('Computer wingman'), theirs);
  assert.ok(theirs.includes('SkillEasyNormalHard'), theirs);
});

test("player 1's column has no such choice", async () => {
  const [own] = columns(await menu());
  assert.ok(!own.includes('Skill'), own);
});

test('a wingman has no box for a name', async () => {
  const p = await menu();
  assert.ok(p.shows('seat-name-0'));
  assert.ok(!p.shows('seat-name-1'));
});

test('a screen reader hears who flies beside player 1', async () => {
  const p = await menu();
  p.assertSays('announcer', 'Player 2: Talon Interceptor, computer wingman (Normal).');
});

test('a wingman can be sent off again', async () => {
  const { game } = await menu();
  game.coop.setTogether(false);
  assert.ok(!game.coop.isPicked);
});

test('whoever takes the seat after a wingman is a person', async () => {
  const { game } = await menu();
  game.coop.setTogether(false);
  game.coop.setTogether(true);
  assert.equal(game.coop.wingmanPicked, undefined);
});

test('the button that sends a wingman off says so', async () => {
  assert.equal(removeLabel(await menu()), 'Remove the wingman');
});

test('the menu says that one player picks the upgrades of both', async () => {
  const p = await menu();
  p.assertSays('menu', 'You and a computer wingman side by side', 'You pick the upgrades of both');
});

test("player 2's unfit name of another time is no matter with a wingman", async () => {
  const p = await menu();
  p.game.coop.setPartnerName('fuck');
  p.assertNeverSays('menu', "can't go on the leaderboard");
});

test('there is no wingman online', async () => {
  const p = await menu();
  p.game.goingOnline.connect(
    { send() {}, close() {}, onMessage() {}, onClose() {} } as unknown as NetLink,
    PLAYER_1,
    'ABCDE',
  );
  p.game.setMode('gauntlet');
  assert.equal(p.game.coop.wingmanPicked, undefined);
});

test('a wingman is remembered, with how well it flies', async () => {
  const p = await menu();
  p.game.setSkill(PLAYER_2, 'hard');
  const { game } = await openGame({ saved: p.page.localStorage.all() });
  assert.equal(game.coop.wingmanPicked, 'hard');
});

test('a wingman remembered without a second player is none', async () => {
  const saved = JSON.stringify({ mode: 'gauntlet', wingman: true, players: [] });
  const { game } = await openGame({ saved: { 'starMelee.picks': saved } });
  assert.deepEqual([game.mode, game.coop.secondSeat], ['gauntlet', 'empty']);
});

test("a new player's wingman can be as easy as their first opponent in a duel", async () => {
  const { game } = await menu();
  game.setSkill(PLAYER_2, 'easy');
  assert.equal(game.coop.wingmanPicked, 'easy');
});

/** The next visit of somebody whose browser remembers a wingman from before it had a level of its own. */
async function wingmanOfAnOlderRelease() {
  const players = [{ ship: CONCORD }, { ship: TALON, human: false, skill: 'hard' }],
    picks = JSON.stringify({ mode: 'gauntlet', together: true, wingman: true, players });
  return openGame({ saved: { 'starMelee.picks': picks } });
}

test('a wingman remembered by an older release flies as well as before', async () => {
  const { game } = await wingmanOfAnOlderRelease();
  assert.equal(game.coop.wingmanPicked, 'hard');
});

test("how well the wingman flies changes nothing about a duel's opponent", async () => {
  const { game } = await menu();
  game.setSkill(PLAYER_2, 'hard');
  game.setMode('duel');
  assert.equal(game.skillOf(PLAYER_2), 'easy');
});

test("how well a duel's opponent flies changes nothing about the wingman", async () => {
  const { game } = await menu();
  game.setMode('duel');
  game.setSkill(PLAYER_2, 'hard');
  game.setMode('gauntlet');
  assert.equal(game.coop.wingmanPicked, 'normal');
});

test('the menu shows how well the wingman flies', async () => {
  const p = await menu();
  p.game.setSkill(PLAYER_2, 'hard');
  p.assertSays('announcer', 'computer wingman (Hard)');
  assert.ok(p.all('data-skill="hard"').at(-1)!.includes('aria-pressed="true"'));
});

test('by touch alone there can be a wingman too', async () => {
  const { game } = await menu({ touch: true });
  assert.equal(game.coop.wingmanPicked, 'normal');
});

test('by touch alone the wingman is remembered', async () => {
  const p = await menu({ touch: true });
  const { game } = await openGame({ saved: p.page.localStorage.all(), touch: true });
  assert.equal(game.coop.wingmanPicked, 'normal');
});

// ---------------------------------------------------------------- a fight

test('only player 1 flies, and the computer flies beside them', async () => {
  const p = await firstFight();
  assert.deepEqual(p.game.playersHere(), [0]);
  assert.deepEqual(p.game.world!.sides, [OURS, OURS, THEIRS, THEIRS]);
  p.assertSays('hud', 'Concord Explorer', 'Wingman', 'Talon Interceptor');
});

test('the wingman flies as well as was picked', async () => {
  const { game } = await menu();
  game.setSkill(PLAYER_2, 'hard');
  game.startMatch({ seed: 5 });
  const [, wingman] = game.flyers.controllers;
  assert.ok('ai' in wingman);
  assert.equal(wingman.ai.skill, 'hard');
});

test('the boxes over the fight say how well the wingman flies', async () => {
  const p = await menu();
  p.game.setSkill(PLAYER_2, 'hard');
  p.game.startMatch({ seed: 5 });
  p.assertSays('hud', 'Wingman (Hard)', 'Talon Interceptor');
});

test('a fight with a wingman counts as one against the computer', async () => {
  const p = await menu();
  clearReports();
  p.game.startMatch({ seed: 5 });
  assert.deepEqual(ofRuns(), ['match/gauntlet/vs-ai']);
});

test('a finished run with a wingman is counted apart from those of two people', async () => {
  const p = await choosing();
  pressAll(p, 'KeyF', 'KeyF');
  clearReports();
  p.destroy(0, 1);
  assert.deepEqual(ofRuns(), ['gauntlet/wingman-won-1']);
});

// ---------------------------------------------------------------- picking for both

test('the highlight starts on the offers of their own ship', async () => {
  assert.deepEqual(highlighted(await choosing()), ['0.0']);
});

test("right goes to the wingman's offers, and left back", async () => {
  const p = await choosing();
  p.press('KeyD');
  assert.deepEqual(highlighted(p), ['1.0']);
  p.press('KeyA');
  assert.deepEqual(highlighted(p), ['0.0']);
});

test("down goes through the wingman's offers once the highlight is there", async () => {
  const p = await choosing();
  p.press('KeyD');
  p.press('KeyS');
  assert.deepEqual(highlighted(p), ['1.1']);
});

test("once their own is picked, the highlight goes on to the wingman's", async () => {
  const p = await choosing();
  p.press('KeyF');
  assert.deepEqual(p.game.coop.run!.picked, [0, null]);
  assert.deepEqual(highlighted(p), ['1.0']);
});

test('the same pick again takes it back', async () => {
  const p = await choosing();
  pressAll(p, 'KeyF', 'KeyA', 'KeyF');
  assert.deepEqual(p.game.coop.run!.picked, [null, null]);
  assert.deepEqual(highlighted(p), ['0.0']);
});

test('up goes back through the offers', async () => {
  const p = await choosing();
  pressAll(p, 'KeyS', 'KeyS', 'KeyW');
  assert.deepEqual(highlighted(p), ['0.1']);
});

test('the highlight stops at the first offer', async () => {
  const p = await choosing();
  pressAll(p, 'KeyW', 'KeyS');
  assert.deepEqual(highlighted(p), ['0.1']);
});

test('the highlight stops at the last offer', async () => {
  const p = await choosing(),
    last = p.game.coop.run!.choices(PLAYER_1) - 1;
  for (let i = 0; i < last + 2; i++) p.press('KeyS');
  assert.deepEqual(highlighted(p), [`0.${last}`]);
});

test('the arrows move the highlight too', async () => {
  const p = await choosing();
  pressAll(p, 'ArrowRight', 'ArrowDown');
  assert.deepEqual(highlighted(p), ['1.1']);
});

test("player 2's fire key picks too", async () => {
  const p = await choosing();
  p.press(p.game.config.controls.players[1].primary);
  assert.deepEqual(p.game.coop.run!.picked, [0, null]);
});

test('a fire key pressed just as the fight ends picks nothing yet', async () => {
  const p = await choosing();
  p.game.goingOnline.dialogGrace = 0.5; // (as when the fight has just ended)
  p.press('KeyF');
  assert.deepEqual(p.game.coop.run!.picked, [null, null]);
});

test('Enter and the fire key in one go pick for one ship only', async () => {
  const p = await choosing();
  p.down('KeyF');
  p.down('Enter');
  p.tick(1);
  assert.deepEqual(p.game.coop.run!.picked, [0, null]);
});

/** Player 1 has no key for down, and both ships are offered something. */
async function withoutDown(): Promise<BareGame> {
  const p = await choosing(),
    { controls } = p.game.config;
  delete controls.players[0].down;
  p.game.keys.use(controls);
  p.game.render();
  return p;
}

test('without a key for down, right goes through the offers of both ships', async () => {
  const p = await withoutDown(),
    own = p.game.coop.run!.choices(PLAYER_1);
  p.press('KeyD');
  assert.deepEqual(highlighted(p), ['0.1']);
  for (let i = 1; i < own; i++) p.press('KeyD');
  assert.deepEqual(highlighted(p), ['1.0']);
});

test("without a key for down, left goes back to the last offer of player 1's ship", async () => {
  const p = await withoutDown();
  p.game.coop.chooseFor(PLAYER_2);
  p.press('KeyA');
  assert.deepEqual(highlighted(p), [`0.${p.game.coop.run!.choices(PLAYER_1) - 1}`]);
});

test('without a key for down, the screen says what right does', async () => {
  const p = await withoutDown();
  p.assertSays('gauntlet-between', 'Pick for both ships. D goes on from one to the other.');
});

test('the next choice starts on their own ship again', async () => {
  const p = await choosing();
  pressAll(p, 'KeyD', 'KeyF', 'KeyF'); // (the wingman's first, so that theirs is the last)
  p.game.coop.chooseFor(PLAYER_2);
  winWithBoth(p);
  assert.deepEqual(highlighted(p), ['0.0']);
});

test('Enter picks too', async () => {
  const p = await choosing();
  p.press('Enter');
  assert.deepEqual(p.game.coop.run!.picked, [0, null]);
});

test('each ship gets what was picked for it', async () => {
  const p = await choosing(),
    { runs } = p.game.coop.run!,
    offered = runs.map((r) => r.offers);
  pressAll(p, 'KeyS', 'KeyF', 'KeyS', 'KeyS', 'KeyF');
  assert.deepEqual(
    runs.map((r) => r.upgrades[0]),
    [1, 2].map((k, i) => (offered[i][k] as { upgrade: unknown }).upgrade),
  );
});

test("a phone's button goes to the offers of the other ship", async () => {
  const p = await choosing();
  p.game.coop.chooseFor(PLAYER_2);
  assert.deepEqual(highlighted(p), ['1.0']);
  assert.equal(p.all('data-offers-of="0"').length, 1);
});

test('the screen says that one player picks for both', async () => {
  const p = await choosing();
  p.assertSays('gauntlet-between', 'Computer wingman', 'Pick for both ships. A and D go from one to the other.');
});

test("the keys are said on player 1's offers alone", async () => {
  const [own, theirs] = panels(await choosing());
  assert.ok(own.includes('W and S, then F'), own);
  assert.ok(!theirs.includes('then'), theirs);
});

test('once something is picked, the screen says how to take it back', async () => {
  const p = await choosing();
  p.assertNeverSays('gauntlet-between', 'Pick the same again');
  p.press('KeyF');
  p.assertSays('gauntlet-between', 'Pick the same again to change your mind.');
});

test('by touch the screen names no keys', async () => {
  const p = await menu({ touch: true });
  p.game.startMatch({ seed: 5 });
  p.game.startsIn = 0;
  winWithBoth(p);
  p.assertSays('gauntlet-between', 'Pick for both ships.');
  p.assertNeverSays('gauntlet-between', 'go from one to the other');
});

test("a phone's button ticks off the ship that has its pick", async () => {
  const p = await choosing();
  p.press('KeyF');
  assert.equal(words(p.all('data-offers-of="0"')[0]), '‹ Player 1 ✓');
});

test("a phone says beside the wingman's crew that it was towed home", async () => {
  const p = await firstFight();
  Object.assign(p.game.world!.ships[0], { crew: 9, invuln: 99 });
  p.destroy(1, 2, 3);
  const [, theirs] = panels(p);
  assert.ok(/Talon Interceptor: \d+ of \d+ crew, towed home\./.test(theirs), theirs);
});

test('a screen reader hears that the wingman gets what was picked for it', async () => {
  const p = await choosing();
  pressAll(p, 'KeyD', 'KeyF');
  p.assertSays('announcer', 'Computer wingman gets ');
});

// ---------------------------------------------------------------- the leaderboard

/** A run for two as a list has it: player 1's Concord and a computer's Talon, both with these picks. */
function runBesideComputer(computer: 'easy' | 'hard', picks = { upgrades: [] as string[], repairs: 0 }) {
  const partner = { ship: TALON, ...picks, computer };
  return { id: 1, at: 1, ship: CONCORD, points: 300, won: 2, of: 8, ...picks, partner };
}
/** What a list of these runs says. `first`: the place of the run that is opened. */
const listSays = (g: BareGame['game'], runs: object[], first?: number) =>
  words(htmlOf(RunList, { g, className: '', first, runs: runs as never, marked: () => false }));

test('a list says how well the computer beside a player flew', async () => {
  const { game } = await menu();
  const listed = (computer: 'easy' | 'hard') => listSays(game, [{ ...runBesideComputer(computer), name: 'Ann' }]);
  assert.ok(listed('easy').includes('Ann + Easy AI'), listed('easy'));
  assert.ok(listed('hard').includes('Ann + Hard AI'), listed('hard'));
});

/** One of this browser's own runs in a list, opened, which has no name on it. */
async function ownRunOpened(): Promise<string> {
  const { game } = await menu();
  return listSays(game, [runBesideComputer('hard', { upgrades: ['battery'], repairs: 0 })], 1);
}

test('a best run of this browser says how well the computer flew', async () => {
  const text = await ownRunOpened();
  assert.ok(text.includes('Concord Explorer & Talon Interceptor + Hard AI'), text);
});

test("a best run tells the wingman's upgrades from player 1's", async () => {
  const text = await ownRunOpened();
  assert.ok(text.includes('Player 1:') && text.includes('Computer wingman:'), text);
});

test("a finished run leaves player 2's name of another time out", async () => {
  const p = await menu();
  p.game.coop.setPartnerName('Ben');
  p.game.startMatch({ seed: 5 });
  p.game.myName = 'Ann';
  assert.equal(p.game.coop.listedName, 'Ann');
});
