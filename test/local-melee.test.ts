// A melee at one keyboard: the seats and their keys in the menu, the fight, its result, and what is remembered. (Online: test/melee.test.ts.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, words, type BareGame } from './bare-game.ts';
import { parseLocalChoices } from '../src/choices.ts';
import type { NetLink } from '../src/net.ts';

/** The game with the menu on a melee. */
async function melee(options?: Parameters<typeof openGame>[0]) {
  const p = await openGame(options), { game } = p;
  game.setMode('melee');
  return { p, game };
}
const goOnline = (p: BareGame, me = 0) => p.game.connectOnline({ send() {}, close() {} } as unknown as NetLink, me, 'TEST');
const columns = (p: BareGame) => p.all('data-player="').filter((h) => h.startsWith('<section')).map(words);
/** Who has each seat. */
const seats = ({ game }: BareGame) => game.crowd.map(({ human, skill }) => (human ? 'person' : skill));
/** Everything of these players is lost, and the melee ends. */
function lose({ game }: BareGame, ...who: number[]) {
  const w = game.world!;
  for (const i of who) { w.ships[i].nth = w.fleets[i].length - 1; w.damageShip(w.ships[i], 1000); }
  for (let i = 0; i < 60 * 10 && game.state === 'playing'; i++) game.tick(1 / 60);
  assert.equal(game.state, 'over');
}

test('a melee starts with two computers, and an open seat for another or for player 2', async () => {
  const { p, game } = await melee();
  assert.deepEqual(seats(p), ['person', 'normal', 'normal']);
  assert.match(columns(p)[0], /^Player 1.*new team/);
  assert.match(columns(p)[1], /^Computer 2EasyNormalHard✕/);
  assert.match(p.text('open-seats'), /1 open seat/);
  assert.deepEqual(p.buttons('open-seats'), ['Add player 2', 'Add computer']);
  game.addSeat('player 2');
  assert.match(columns(p)[1], /^Player 2.*✕/, 'before the computers, which move up');
  assert.match(columns(p)[3], /^Computer 4/);
  assert.equal(p.shows('open-seats'), false);
  assert.equal(p.all('title="Bigger budget"').length, 4);
  game.addSeat('computer');
  assert.equal(game.crowd.length, 4, 'and no more');
  game.removeSeat(3);
  assert.deepEqual(p.buttons('open-seats'), ['Add computer'], 'one more person at most');
  game.addSeat('player 2');
  assert.deepEqual(seats(p), ['person', 'person', 'normal']);
});

test('any seat but player 1\'s can be emptied, down to two', async () => {
  const { p, game } = await melee();
  assert.doesNotMatch(columns(p)[0], /✕/);
  game.removeSeat(0);
  assert.equal(game.crowd.length, 3);
  game.removeSeat(1);
  assert.deepEqual(seats(p), ['person', 'normal']);
  assert.doesNotMatch(p.text('players'), /✕/);
  game.removeSeat(1);
  assert.equal(game.crowd.length, 2);
});

test('by touch alone nobody can join: a remembered player 2 is a computer, and there is no button for one', async () => {
  const saved = { 'kirbyMelee.picks': JSON.stringify({ mode: 'melee', players: [], crowd: [{ human: true }, { human: true, skill: 'hard' }] }) };
  assert.deepEqual(seats(await openGame({ saved })), ['person', 'person']);
  const p = await openGame({ saved, touch: true });
  assert.deepEqual(seats(p), ['person', 'hard']);
  assert.deepEqual(p.buttons('open-seats'), ['Add computer']);
  p.game.addSeat('player 2');
  assert.deepEqual(seats(p), ['person', 'hard']);
  // Nor when the menu was on something else.
  const duel = await openGame({ saved: { 'kirbyMelee.picks': JSON.stringify({ mode: 'duel', players: [], crowd: [{}, { human: true }] }) }, touch: true });
  duel.game.setMode('melee');
  assert.deepEqual(seats(duel), ['person', 'normal']);
});

test('each of the two has their own keys for their team, and none change a computer\'s or who flies', async () => {
  const { p, game } = await melee();
  const teams = () => game.crowd.map((s) => [s.team.join(), s.budget, s.human, game.keptOf(s).length].join(' '));
  const before = teams();
  for (const key of ['Semicolon', 'Quote', 'KeyG', 'KeyI', 'KeyL']) p.press(key);
  assert.deepEqual(teams(), before);
  p.press('KeyF');
  assert.deepEqual(game.keptOf(game.crowd[0]), [0]);
  game.toggleKeep(1, 0);
  assert.deepEqual(game.keptOf(game.crowd[1]), [], 'nobody keeps a computer\'s ships');
  game.addSeat('player 2');
  p.press('Semicolon');
  assert.deepEqual(game.keptOf(game.crowd[1]), [0]);
  for (const key of ['KeyI', 'KeyL']) p.press(key);
  assert.ok(game.crowd[1].budget > game.crowd[0].budget);
  assert.match(columns(p)[1], /budget/, 'and it says what they do there');
  assert.doesNotMatch(p.text('players'), /human\/CPU/, 'the special key does nothing there');
  const news = p.all('id="announcer"')[0];
  assert.match(words(news), /Player 1: .*Player 2: .*Computer 3: .*Computer 4: /);
});

test('the seats are remembered: who flies, how well, and a budget that was changed', async () => {
  const { p, game } = await melee();
  game.addSeat('player 2');
  game.setSkill(2, 'hard');
  game.stepBudget(3, 1);
  game.setMode('duel');
  game.choose(0, game.config.ships[5].id); // (the duel's picks are others)
  game.setMode('melee');
  const q = await openGame({ saved: p.page.localStorage.all() }), { budget } = game.crowd[3];
  assert.equal(q.game.mode, 'melee');
  assert.deepEqual(seats(q), ['person', 'person', 'hard', 'normal']);
  assert.deepEqual(q.game.crowd.map((s) => s.budget), [game.crowd[0].budget, game.crowd[0].budget, game.crowd[0].budget, budget]);
  q.game.setMode('duel');
  assert.equal(q.game.picks[0].ship, game.config.ships[5].id);
  assert.deepEqual(parseLocalChoices('{"players":[],"crowd":[null,{"human":1,"skill":"godlike","budget":"x"},{"human":true}]}').crowd, [{}, {}, { human: true }]);
  const odd = await openGame({ saved: { 'kirbyMelee.picks': '{"mode":"melee","players":[],"crowd":[{},{},{},{"human":true},{},{}]}' } });
  assert.deepEqual(seats(odd), ['person', 'normal', 'normal', 'normal']);
  const none = await openGame({ saved: { 'kirbyMelee.picks': '{"mode":"melee","players":[],"crowd":[]}' } });
  assert.deepEqual(seats(none), ['person', 'normal'], 'never fewer than two');
});

/** The seats as this browser remembers them. */
const remembered = (p: BareGame) => parseLocalChoices(p.page.localStorage.all()['kirbyMelee.picks']).crowd;

test('a budget nobody changed is not remembered, and the seats are kept by a visit that never looks at them', async () => {
  const { p, game } = await melee();
  game.addSeat('player 2');
  game.setSkill(3, 'hard');
  assert.deepEqual(remembered(p)!.map((s) => s.budget), [undefined, undefined, undefined, undefined], 'so that a tweak of the usual one counts');
  game.setMode('duel');
  const saved = p.page.localStorage.all(), q = await openGame({ saved });
  assert.equal(q.game.crowd.length, 0);
  q.game.setHuman(1, true);
  assert.deepEqual(remembered(q), remembered(p));
});

test('the teams of the seats stay as they are through other modes', async () => {
  const { game } = await melee(), teams = game.crowd.map((s) => s.team.join());
  game.setMode('duel');
  game.setMode('melee');
  assert.deepEqual(game.crowd.map((s) => s.team.join()), teams);
});

test('a target in the duel is no matter to the seats of a melee', async () => {
  const p = await openGame(), { game } = p;
  game.setTarget();
  game.setMode('melee');
  game.addSeat('player 2');
  const q = await openGame({ saved: p.page.localStorage.all() });
  assert.deepEqual(seats(q), ['person', 'person', 'normal', 'normal']);
  goOnline(q);
  q.game.leaveOnline();
  assert.deepEqual(seats(q), ['person', 'person', 'normal', 'normal']);
  q.game.setMode('duel');
  assert.deepEqual(q.game.picks.map((s) => [s.human, !!s.target]), [[true, false], [false, true]]);
});

test('the fight: every whole team at once, flown by the people with their own keys and by computers of the skill they were given', async () => {
  const { p, game } = await melee();
  game.addSeat('player 2');
  game.setSkill(3, 'easy');
  const teams = game.crowd.map((s) => s.team);
  game.startMatch({ seed: 3 });
  game.startsIn = 0; // (past the countdown)
  const w = game.world!;
  assert.deepEqual(w.fleets.map((f) => f.map((s) => s.id)), teams);
  assert.deepEqual(game.controllers.map((c) => ('human' in c ? c.human : 'ai' in c ? c.ai.skill : '')), [0, 1, 'normal', 'easy']);
  p.down('KeyI');
  game.tick(1 / 60);
  assert.deepEqual([w.ships[0].thrusting, w.ships[1].thrusting], [false, true]);
  p.up('KeyI');
  const hud = words(p.html('id="hud"'));
  assert.match(hud, /P1.*P2.*Computer 3.*Computer 4 \(Easy\)/);
  assert.equal(p.all('class="ability').length || p.html('id="hud"').match(/data-slot=/g)!.length, 4, 'both have their keys in their box');
  // Player 2's box is as big as player 1's, and mirrored to the last line.
  const box = (i: number) => p.all(`class="p${i} `)[0];
  assert.deepEqual([0, 1, 2, 3].map((i) => box(i).includes('w-[260px]')), [true, true, false, false]);
  const label = (i: number) => /<[^>]*data-slot="primary"[^>]*>/.exec(box(i))![0].includes('flex-row-reverse');
  assert.deepEqual([label(0), label(1)], [false, true]);
});

test('the result of a melee has no score of the duels before it', async () => {
  const p = await openGame(), { game } = p;
  game.startMatch({ seed: 3 });
  p.destroy(1);
  assert.equal(p.shows('tally'), true);
  assert.match(words(p.all('id="announcer"')[0]), /Score:/);
  game.showMenu();
  game.setMode('melee');
  game.startMatch({ seed: 3 });
  lose(p, 1, 2);
  assert.equal(p.shows('tally'), false);
  assert.doesNotMatch(words(p.all('id="announcer"')[0]), /Score:/);
});

test('its result, a rematch with the same teams, and a duel after it without the computers\' names', async () => {
  const { p, game } = await melee();
  const teams = game.crowd.map((s) => s.team.join());
  game.startMatch({ seed: 3 });
  lose(p, 1, 2);
  assert.match(p.text('over'), /You win!.*Computer 2.*Computer 3/);
  assert.equal(p.shows('tally'), false);
  game.startMatch();
  assert.deepEqual(game.world!.fleets.map((f) => f.map((s) => s.id).join()), teams);
  lose(p, 0, 1);
  assert.match(p.text('over'), /Computer 3 wins!/);
  game.showMenu();
  game.addSeat('player 2');
  game.startMatch({ seed: 3 });
  lose(p, 0, 2, 3);
  assert.match(p.text('over'), /Player 2 wins!/);
  game.showMenu();
  game.removeSeat(1);
  game.startMatch({ seed: 3 });
  lose(p, 0, 2);
  assert.match(p.text('over'), /Computer 2 wins!/);
  game.showMenu();
  game.setMode('duel');
  game.startMatch({ seed: 3 });
  assert.equal(game.fightCrowd, null);
  assert.doesNotMatch(p.text('hud'), /Computer/);
  p.destroy(0);
  assert.doesNotMatch(p.text('over'), /Computer 2/);
});

test('looking for others online, or playing with them, leaves the teams of the seats as they were', async () => {
  const { p, game } = await melee();
  game.addSeat('player 2');
  game.toggleKeep(0, 0);
  const now = () => game.crowd.map((s) => [s.team.join(), s.human, game.keptOf(s).length].join(' ')), before = now();
  game.leaveOnline(); // (Cancel in the dialog, before anyone came)
  assert.deepEqual(now(), before);
  for (const me of [0, 1]) {
    goOnline(p, me);
    game.leaveOnline();
    assert.deepEqual([game.mode, ...now()], ['melee', ...before]);
  }
});

test('the seats follow a tweak of the usual budget at once, but for a budget that was chosen', async () => {
  const { p, game } = await melee();
  game.stepBudget(1, 1);
  const chosen = game.crowd[1].budget;
  const { game: rules, ships, teams } = game.config;
  game.useGameConfig({ game: rules, ships, teams: { ...teams, meleeBudget: 120 } });
  assert.deepEqual(game.crowd.map((s) => s.budget), [120, chosen, 120]);
  game.addSeat('computer');
  assert.deepEqual(remembered(p)!.map((s) => s.budget), [undefined, chosen, undefined, undefined]);
});

test('back from online play the seats follow tweaks made there, but for a budget that was chosen', async () => {
  const { p, game } = await melee();
  game.stepBudget(1, 1);
  const chosen = game.crowd[1].budget;
  goOnline(p);
  const { teams } = game.ownConfig;
  teams.meleeBudget = 120;
  game.leaveOnline();
  assert.deepEqual(game.crowd.map((s) => s.budget), [120, chosen, 120]);
  assert.ok(game.crowd[0].team.reduce((sum, id) => sum + game.ship(id).score, 0) > chosen, 'with teams to match');
  teams.maxBudget = 50;
  goOnline(p);
  game.leaveOnline();
  assert.deepEqual(game.crowd.map((s) => s.budget), [50, 50, 50]);
});

test('only a host brings it: a guest whose menu was on it asks for nothing', async () => {
  const { game } = await melee(), sent: string[] = [];
  game.connectOnline({ send: (m: { type: string }) => sent.push(m.type), close() {} } as unknown as NetLink, 1, 'TEST');
  assert.ok(!sent.includes('ask-mode'), sent.join());
});

test('a host brings the melee online, without the seats of this keyboard, which are back on leaving', async () => {
  const { p, game } = await melee();
  game.addSeat('player 2');
  goOnline(p);
  assert.equal(game.mode, 'melee');
  assert.deepEqual(seats(p), ['person']);
  assert.ok(game.online!.melee);
  game.leaveOnline();
  assert.equal(game.mode, 'melee');
  assert.deepEqual(seats(p), ['person', 'person', 'normal', 'normal']);
  goOnline(p, 1);
  assert.deepEqual([game.mode, game.crowd.length], ['duel', 0], 'a guest plays what the host has picked');
  game.leaveOnline({ quiet: true });
  game.setMode('melee');
  assert.equal(game.crowd.length, 4);
});
