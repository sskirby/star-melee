// A gauntlet for two in the real game (test/bare-game.ts): the menu, the keys of both, the choices between fights, the result
// and the best runs. (Its rules: test/coop.test.ts. Layout: e2e/gauntlet.spec.ts.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clearReports, counted } from './fakes/reports.ts'; // (first: see there)
import { openGame, words, type BareGame } from './bare-game.ts';
import type { NetLink } from '../src/net.ts';

const CONCORD = 'concord_explorer', TALON = 'talon_interceptor';

/** Open the menu with two in the gauntlet and their ships picked. */
async function coop(options?: Parameters<typeof openGame>[0]): Promise<BareGame> {
  const p = await openGame(options);
  p.game.setMode('gauntlet');
  p.game.coop.setTogether(true);
  p.game.choose(0, CONCORD);
  p.game.choose(1, TALON);
  return p;
}
/** Win the fight with this much crew left on each ship; 0 loses it. */
function win(p: BareGame, ...crew: number[]): void {
  const { ships } = p.game.world!;
  crew.forEach((c, i) => { if (c) Object.assign(ships[i], { crew: c, invuln: 99 }); });
  p.destroy(2, 3, ...crew.flatMap((c, i) => (c ? [] : [i])));
}
/** Wait until the fire keys count on the screen between two fights. */
const settle = (p: BareGame) => p.tick(70);
const offers = (p: BareGame, i: number) => [0, 1, 2].flatMap((k) => p.all(`data-offer="${i}.${k}"`)).map(words);
const highlighted = (p: BareGame) => [0, 1].map((i) => [0, 1, 2].findIndex((k) => /class="[^"]*\bsel\b/.test(p.all(`data-offer="${i}.${k}"`)[0] ?? '')));
const states = (p: BareGame) => p.all('class="state').map(words);

test('the menu has a column for each of two, who pick with their own keys, and player 2\'s special key brings them in and sends them off', async () => {
  const p = await openGame(), { game } = p;
  game.setMode('gauntlet');
  assert.equal(p.all('data-player').length, 1);
  assert.ok(p.shows('gauntlet'));
  p.press('Quote');
  assert.ok(game.coop.isPicked);
  assert.deepEqual(p.all('data-player').map((html) => words(html).slice(0, 8)), ['Player 1', 'Player 2']);
  assert.ok(!p.shows('gauntlet'), 'no best runs of one');
  assert.match(p.html('id="menu"'), /Two players side by side against 8 ever stronger pairs/);
  for (const html of p.all('data-player')) assert.doesNotMatch(words(html), /Today's run|Human|Computer|Skill/);
  assert.match(p.text('announcer'), /Player 1: .*, human\. ?.*Player 2: .*, human\./);
  const before = game.pair.map((q) => q.ship);
  p.press('KeyS');
  p.press('KeyK');
  game.pair.forEach((q, i) => assert.notEqual(q.ship, before[i]));
  const { human } = game.pair[1];
  p.press('KeyG');
  assert.ok(game.coop.isPicked && !game.gauntlet.today, 'player 1\'s has nothing to switch');
  p.press('Quote');
  assert.deepEqual([game.coop.isPicked, game.pair[1].human], [false, human]);
  assert.equal(p.all('data-player').length, 1);
});

test('today\'s run is for one: it is back when player 2 goes', async () => {
  const { game } = await openGame();
  game.setMode('gauntlet');
  game.gauntlet.setToday(true);
  game.coop.setTogether(true);
  assert.equal(game.gauntlet.today, false);
  game.coop.setTogether(false);
  assert.equal(game.gauntlet.today, true);
});

test('that two play is remembered, and that player 1 picked today\'s run before', async () => {
  const p = await coop();
  p.game.gauntlet.setToday(true);
  const again = await openGame({ saved: p.page.localStorage.all() });
  assert.deepEqual([again.game.coop.isPicked, again.game.gauntlet.today], [true, false]);
  assert.deepEqual(again.game.pair.map((q) => q.ship), [CONCORD, TALON]);
  again.game.coop.setTogether(false);
  assert.equal(again.game.gauntlet.today, true);
});

test('by touch alone the gauntlet is for one, and a key press doesn\'t change what the menu says', async () => {
  const saved = (await coop()).page.localStorage.all(), open = async () => { const p = await openGame({ saved, touch: true }); p.game.render(); return p; };
  const p = await open(), { game } = p;
  assert.ok(!game.coop.isPicked && !p.shows('players-switch'));
  game.coop.setTogether(true);
  assert.ok(!game.coop.isPicked);
  p.press('Enter');
  assert.ok(game.gauntlet.run && !game.coop.run);
  assert.equal(game.colors[1], game.config.game.render.playerColors[1]);
  // There is a keyboard, so a second player can join.
  const other = await open();
  other.press('Quote');
  assert.ok(other.game.coop.isPicked && other.shows('players-switch'));
});

test('what waits to be sent to the leaderboard is no matter to two: nothing is said of it, and it goes as they start', async () => {
  const p = await openGame(), { game } = p;
  game.setMode('gauntlet');
  game.startMatch({ seed: 5 });
  Object.assign(game.world!.ships[0], { invuln: 99 });
  p.destroy(1);
  game.gauntlet.choose(0);
  p.destroy(0);
  game.gauntlet.toSend = {} as typeof game.gauntlet.toSend; // (as on the live site)
  game.gauntlet.runOf = { day: 1, attempt: 1 };
  game.showMenu();
  Object.assign(game.gauntlet.leaderboard, { deleting: 'deleted' });
  game.render();
  assert.match(p.text('announcer'), /Your runs are deleted/);
  game.coop.setTogether(true);
  assert.doesNotMatch(p.text('announcer'), /Your runs are deleted/);
  let sent = 0;
  game.gauntlet.nameGiven = () => { sent++; };
  game.startMatch({ seed: 5 });
  assert.equal(sent, 1);
  win(p, 9, 9);
  game.coop.choose(0, 0);
  game.coop.choose(1, 0);
  p.destroy(0, 1);
  assert.ok(!p.shows('send-run'));
  assert.match(p.text('over'), /Your best run yet!/);
});

test('player 2 has a colour of player 1\'s side, and the ships to come are built ahead', async () => {
  const p = await coop(), { game } = p, { blue } = game.config.game.render.teamColors;
  assert.deepEqual(game.colors.slice(0, 2), blue.slice(0, 2));
  assert.deepEqual(game.nextShips().map((s) => s.id), [CONCORD, TALON]);
  game.startMatch({ seed: 5 });
  for (const s of game.world!.ships.slice(0, 2)) s.invuln = 99;
  p.strike(2, 3);
  while (game.state === 'playing') game.tick(1 / 60);
  assert.deepEqual(game.nextShips(), game.coop.run!.start.seats.map((s) => s.ship));
});

test('a run for two: both fly and choose with their own keys, one is lost and comes back, both are lost and it is over', async () => {
  const p = await coop({ countdown: true }), { game } = p;
  clearReports();
  p.press('Enter');
  const run = game.coop.run!;
  assert.deepEqual([game.state, game.gauntlet.run, game.playersHere()], ['playing', null, [0, 1]]);
  game.startsIn = 0; // (past the countdown)
  const { world } = game;
  assert.deepEqual([world!.sides, world!.ships.slice(0, 2).map((s) => s.cfg.id)], [[0, 0, 1, 1], [CONCORD, TALON]]);
  assert.match(p.text('hud'), /P1 Concord Explorer.*P2 Talon Interceptor.*Computer 1 \(Easy\).*Computer 2 \(Easy\).*Fight 1 of 8 · 0 points/);
  const angles = world!.ships.map((s) => s.angle);
  p.down('KeyA');
  p.down('KeyL');
  p.tick(10);
  p.up('KeyA');
  p.up('KeyL');
  assert.ok(world!.ships[0].angle !== angles[0] && world!.ships[1].angle !== angles[1]);

  // One lost: the fight goes on, and is won all the same.
  world!.damageShip(world!.ships[1], 999);
  p.tick(30);
  assert.equal(game.state, 'playing');
  win(p, 9);
  assert.match(p.text('gauntlet-between'), /^Fight 1 of 8 won/);
  assert.match(p.text('gauntlet-between'), /Concord Explorer: 13 of 20 crew, 4 of them just back\..*Talon Interceptor: 4 of 12 crew.*Player 2 was lost in this fight and has been towed home\./);
  assert.match(p.text('announcer'), /Fight 1 of 8 won\..*Player 1: Concord Explorer: 13 of 20.*Pick one: Repair.*Player 2: Player 2 was lost in this fight and has been towed home\. Talon.*Next: .* and .*, Easy pilots\./);

  // Each has their own highlight. A fire key still hammered from the fight does nothing yet, nor does Enter.
  assert.deepEqual(highlighted(p), [0, 0]);
  p.press('KeyF');
  p.press('Semicolon');
  assert.deepEqual(run.picked, [null, null]);
  settle(p);
  p.press('Enter');
  p.press('KeyS');
  p.press('KeyK');
  p.press('KeyK');
  p.press('KeyK');
  assert.deepEqual(highlighted(p), [1, 2]);
  p.press('KeyI');
  p.press('KeyJ');
  assert.deepEqual(highlighted(p), [1, 0]);
  p.press('KeyF');
  assert.deepEqual([game.state, run.picked, states(p)[0]], ['between', [1, null], 'Ready']);
  assert.match(p.text('announcer'), /Player 1 picked /);
  p.press('KeyW');
  assert.deepEqual(highlighted(p), [1, 0], 'a pick that is made stays');
  p.press('KeyF');
  assert.deepEqual(run.picked, [null, null], 'but can be taken back');
  p.press('KeyF');
  assert.match(offers(p, 1)[0], /^Repair/);
  p.down('Semicolon');
  p.tick();
  assert.equal(p.text('countdown'), '33', 'one each, in every fight of the run');
  game.startsIn = 0;
  p.tick(20);
  assert.equal(game.state, 'playing');
  const fired = () => game.world!.projectiles.filter((s) => s.owner === game.world!.ships[1]).length; // (the enemy may have by now)
  assert.equal(fired(), 0, 'the key that settled it doesn\'t fire');
  p.up('Semicolon');
  p.down('Semicolon');
  p.tick(2);
  assert.ok(fired(), 'until it is pressed again');
  p.up('Semicolon');
  assert.equal(p.text('run-line'), `Fight 2 of 8 · ${run.points} points`);
  assert.deepEqual([run.runs[0].upgrades.length, run.runs[1].repairs], [1, 1]);
  assert.deepEqual(game.world!.ships.map((s) => s.cfg), run.start.seats.map((s) => s.ship));
  assert.equal(game.world!.ships[1].crew, run.runs[1].crew);

  const { points } = run;
  p.destroy(0, 1);
  assert.deepEqual(counted.filter((c) => /^(match|gauntlet)\//.test(c)), ['match/gauntlet/two-players', 'gauntlet/coop-won-1']);
  assert.match(p.text('over'), /^Run over/);
  assert.match(p.text('over'), /.* and .* \(Easy\) won fight 2 of 8/);
  assert.equal(p.text('run-points'), `${points} points`);
  assert.match(p.text('over'), /Your best run yet!.*Concord Explorer & Talon Interceptor1 of 8.*Player 1: .*Player 2: 1 repair/);
  assert.match(p.text('announcer'), new RegExp(`Run over\\..*${points} points\\. Your best run yet!`));
  assert.deepEqual([p.text('btn-rematch'), p.text('btn-menu'), p.text('btn-replay')], ['New run (Enter)', 'Change ships (Esc)', 'Watch replay of the last fight (R)']);
  assert.ok(!p.shows('send-run') && !p.shows('tally'));
  assert.doesNotMatch(p.html('id="over"'), /class="fleets/);
  assert.deepEqual(game.gauntlet.bestRuns, [], 'not among the runs of one');

  // The list is there on the next visit, and a run without a win isn't in it.
  const again = await openGame({ saved: p.page.localStorage.all() });
  assert.deepEqual(again.game.coop.bestRuns.map((r) => [r.ship, r.partner.ship, r.points]), [[CONCORD, TALON, points]]);
  p.press('Enter');
  assert.deepEqual([game.state, game.coop.run!.won], ['playing', 0]);
  assert.notEqual(game.coop.run, run);
  p.destroy(0, 1);
  assert.equal(game.coop.bestRuns.length, 1);
  p.press('Escape');
  assert.deepEqual([game.state, game.coop.run, game.coop.isPicked], ['menu', null, true]);
});

test('a cleared run says who came home and who was towed, and everyone lost at once says so', async () => {
  const p = await coop(), { game } = p;
  game.startMatch({ seed: 5 });
  while (game.coop.run!.won < 7) { win(p, 9, 9); game.coop.choose(0, 0); game.coop.choose(1, 0); }
  const cues: string[] = [];
  game.playResult = (cue) => cues.push(cue);
  win(p, 9, 0);
  assert.match(p.text('over'), /^Gauntlet cleared!Concord Explorer \(9 crew left\) and Talon Interceptor \(towed home\) beat all 8 pairs/);
  game.startMatch({ seed: 5 });
  p.destroy(0, 1, 2, 3);
  assert.match(p.text('over'), /All four ships were lost in fight 1 of 8/);
  assert.deepEqual(cues, ['over', 'over.loss']);
});

test('it can be paused and ended, and what comes after it is as it was', async () => {
  const p = await coop(), { game } = p;
  game.startMatch({ seed: 5 });
  p.press('Escape');
  assert.equal(game.state, 'paused');
  assert.equal(p.text('btn-quit'), 'End the run');
  p.press('Escape');
  win(p, 9, 9);
  settle(p);
  p.press('KeyS');
  p.press('KeyF');
  game.coop.choose(1, 0);
  assert.equal(game.coop.bestRuns[0].upgrades.length + game.coop.bestRuns[0].repairs, 1, 'what was just picked is saved');
  win(p, 9, 9);
  assert.deepEqual(highlighted(p), [0, 0], 'from the top again');
  p.down('Escape');
  p.tick(80);
  p.up('Escape');
  assert.deepEqual([game.state, game.coop.run], ['menu', null]);
  assert.equal(game.coop.bestRuns.length, 1, 'what was won counts');
  game.coop.setTogether(false);
  game.startMatch({ seed: 5 });
  assert.ok(game.gauntlet.run && !game.coop.run && !game.fightCrowd);
  game.showMenu();
  game.setMode('duel');
  assert.deepEqual([game.pair[1].ship, game.colors[1]], [TALON, game.config.game.render.playerColors[1]]);
});

test('runs with tweaked rules are not kept', async () => {
  const p = await coop({ tweaks: { 'config/gauntlet.json': { towedCrew: 1 } } });
  p.game.startMatch({ seed: 5 });
  win(p, 9, 0);
  assert.equal(p.game.coop.run!.runs[1].crew, 12, 'the tweak is in use');
  p.game.coop.choose(0, 0);
  p.game.coop.choose(1, 0);
  p.destroy(0, 1);
  assert.deepEqual(p.game.coop.bestRuns, []);
  assert.match(p.text('over'), /Runs with tweaked ships or rules are not kept/);
});

test('a gauntlet for two goes on into an online room, and one for a single player doesn\'t; both are back on leaving', async () => {
  const { game } = await coop(), link = () => ({ send() {}, close() {} }) as unknown as NetLink;
  game.connectOnline(link(), 0, 'TEST');
  assert.deepEqual([game.mode, game.coop.isPicked], ['gauntlet', true]);
  game.leaveOnline();
  assert.ok(game.coop.isPicked);
  game.coop.setTogether(false);
  game.connectOnline(link(), 0, 'TEST');
  assert.equal(game.mode, 'duel');
  game.leaveOnline();
  assert.deepEqual([game.mode, game.coop.isPicked], ['gauntlet', false]);
});
