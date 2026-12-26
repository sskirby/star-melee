// A melee as one of its players sees it: the seats in the menu, the boxes in the fight, the result and what is said of the others.
// As in test/online-screens.test.ts: the real Game at one end, FakeGames at the others. The rules are in test/melee.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, words, type BareGame } from './bare-game.ts';
import { browser, meet, type Room } from './room.ts';
import { SPECTATOR, type NetLink } from '../src/net.ts';
import type { FakeGame } from './fakes/game.ts';

const NAMES = ['Ana', 'Bo', 'Cy', 'Di', 'Ed'];
type Seat = 0 | 1 | 2 | 4;

/** `people` in a room whose host has picked a melee. This browser has the seat `at` (or, from 4, watches). */
async function melee(people: number, at: Seat) {
  const p = await openGame(), everyone: (FakeGame | BareGame['game'])[] = [];
  for (let i = 0; i < people; i++) {
    everyone.push(i === at ? p.game : await browser());
    everyone[i].myName = NAMES[i];
  }
  const [host, guest, ...more] = everyone;
  const r = await meet<typeof host, typeof guest, typeof host>(host, guest);
  for (const g of more) r.watch(g);
  r.settle();
  host.online!.sayName();
  guest.online!.sayName();
  host.setMode('melee');
  r.settle();
  return { p, r, everyone };
}
const ready = (r: Pick<Room, 'settle'>, who: { online: FakeGame['online'] }[]) => { for (const g of who) g.online!.setReady(); r.settle(); };
const columns = (p: BareGame) => p.all('data-player="').filter((h) => h.startsWith('<section')).map(words);
const boxes = (p: BareGame) => words(p.html('id="hud"'));

test('the host\'s menu has a column for each player, budgets for all, and buttons for the seats that are open', async () => {
  const { p, r } = await melee(2, 0), { game } = p;
  assert.equal(columns(p).length, 2);
  assert.match(columns(p)[0], /^Player 1 \(you\)/);
  assert.match(columns(p)[1], /^BoChoosing/);
  assert.match(p.text('open-seats'), /2 open seats.*TEST/);
  assert.deepEqual(p.buttons('open-seats').slice(-1), ['Add computer']);
  game.online!.melee!.addComputer();
  assert.match(columns(p)[2], /^Computer 3EasyNormalHard✕/);
  assert.match(p.text('open-seats'), /1 open seat/);
  assert.equal(p.all('title="Bigger budget"').length, 3);
  assert.equal(p.all('title="Draw ').length, 2, 'new teams for the host and the computer only');
  game.online!.melee!.addComputer();
  assert.equal(p.shows('open-seats'), false);
  game.setSkill(2, 'hard');
  r.settle();
  assert.equal(r.guest.crowd[2].skill, 'hard');
  assert.match(p.text('announcer'), /Computer 3: .*skill Hard/);
});

test('a guest\'s menu: their own team and the mode are theirs to change, and the host\'s switches are off', async () => {
  const { p, r } = await melee(3, 2);
  assert.match(columns(p)[2], /^Player 3 \(you\)/);
  assert.match(columns(p)[0], /^AnaHost, choosing/);
  assert.equal(p.all('title="Bigger budget"').length, 0);
  assert.equal(p.all('title="Draw ').length, 1);
  assert.doesNotMatch(p.html('id="mode-tabs"'), /disabled=""/);
  assert.match(p.html('id="hazard-level"'), /disabled=""[^>]*>High/);
  assert.match(p.text('open-seats'), /1 open seat.*TEST/);
  assert.deepEqual(p.buttons('open-seats'), []);
  ready(r, [r.guest]);
  assert.match(p.text('announcer'), /Bo: 60 points, .*ready\./);
  assert.match(p.text('announcer'), /Ana: choosing\./);
});

for (const [at, name] of [[0, 'the host'], [2, 'the third player']] as const) test(`in the fight ${name}'s own box is first, with their keys, and the others are beside it with their ships still to come`, async () => {
  const { p, r, everyone } = await melee(4, at);
  ready(r, everyone);
  r.run(20);
  assert.equal(p.game.state, 'playing');
  const hud = p.html('id="hud"');
  const order = [...hud.matchAll(/class="p(\d) /g)].map(([, i]) => Number(i));
  assert.deepEqual(order, [at, ...[0, 1, 2, 3].filter((i) => i !== at)]);
  assert.equal(p.all('data-slot="').length, 2);
  for (const i of order) if (i !== at) assert.match(boxes(p), new RegExp(NAMES[i]));
  assert.deepEqual([...hud.matchAll(/data-left="(\d)"/g)].map(([, n]) => Number(n)), order.map((i) => p.game.crowd[i].team.length - 1).filter((n) => n));
});

test('a spectator of a melee sees everyone\'s box, two on each side, and that they get the next free seat', async () => {
  const { p, r, everyone } = await melee(5, 4);
  assert.equal(p.game.online!.me, SPECTATOR);
  assert.match(p.text('menu'), /You're watching this game\. You play as soon as there is a free seat\./);
  ready(r, everyone.slice(0, 4));
  r.run(20);
  assert.match(boxes(p), /Ana.*Bo.*Cy.*Di/);
  assert.equal(p.all('data-slot="').length, 0);
});

test('a melee\'s start rings close in on everyone\'s ship but the computer\'s, whoever looks', async () => {
  for (const at of [0, 1] as const) {
    const { p: { game }, r, everyone } = await melee(2, at);
    everyone[0].online!.melee!.addComputer();
    r.settle();
    ready(r, everyone);
    game.setRendering(true);
    r.run(20);
    assert.deepEqual(game.world!.ships.map((s) => !!game.renderer.shipView(s.id)!.highlight), [true, true, false], `seat ${at}`);
  }
});

test('everyone sees for whom the computer flies, until they are back', async () => {
  const { p, r, everyone } = await melee(3, 2);
  ready(r, everyone);
  r.run(20);
  const guest = r.guest as FakeGame;
  guest.hide();
  r.run(20);
  assert.match(boxes(p), /Bo \(CPU\)/);
  assert.doesNotMatch(boxes(p), /Ana \(CPU\)/);
  guest.hide(false);
  r.run(20);
  assert.doesNotMatch(boxes(p), /\(CPU\)/);
});

test('a melee paused by one of them says by whom, and that any of them can resume', async () => {
  const { p, r, everyone } = await melee(3, 2);
  ready(r, everyone);
  r.run(20);
  r.guest.togglePause();
  r.run(20);
  assert.match(p.text('pause'), /Bo paused the game\. Any player can resume\./);
  p.game.openSidePage('howToPlay');
  assert.deepEqual([p.shows('how-to-play'), p.shows('pause')], [true, false]);
  r.guest.togglePause();
  r.run(20);
  assert.deepEqual([!!p.game.sidePage, p.shows('pause')], [false, false], 'the fight goes on for those who read, too');
});

/** Everything of these players is lost, and the melee ends. */
function lose(r: { host: { world: FakeGame['world'] }; run(n: number): void }, p: BareGame, players: number[]) {
  const w = r.host.world!;
  for (const i of players) {
    (w.fleets as unknown as unknown[][])[i].length = w.ships[i].nth + 1;
    w.ships[i].crew = 0;
    w.ships[i].alive = false;
  }
  for (let i = 0; i < 2000 && p.game.state !== 'over'; i++) r.run(1);
}

test('the result says who won with what, lists every team, and tells who wants a rematch', async () => {
  const { p, r, everyone } = await melee(3, 2);
  ready(r, everyone);
  r.run(20);
  lose(r, p, [1, 2]);
  const over = p.text('over');
  assert.match(over, /^Ana wins!/);
  assert.match(over, /left/);
  assert.equal(p.html('id="over"').match(/class="[^"]*\bside\b/g)!.length, 3);
  assert.equal([...p.html('id="over"').matchAll(/<li[^>]*\blost\b/g)].length >= 2, true);
  assert.match(over, /Rematch with the same teams.*Change teams/);
  ready(r, [r.host, r.guest]);
  assert.match(p.text('over'), /Ana and Bo want a rematch\./);
  p.game.startMatch();
  r.settle();
  assert.equal(p.game.state, 'playing');
});

test('who waits for a rematch is told for whom, and that the teams have changed', async () => {
  const { p, r, everyone } = await melee(3, 0);
  ready(r, everyone);
  r.run(20);
  lose(r, p, [1, 2]);
  assert.match(p.text('over'), /^You win!/);
  p.game.startMatch();
  r.settle();
  assert.match(p.text('over'), /Waiting for Bo and Cy\.\.\./);
  const guest = r.guest, team = String(guest.crowd[1].team);
  guest.showMenu();
  for (let i = 0; i < 20 && String(guest.crowd[1].team) === team; i++) guest.reroll(1); // (a draw may be the same ships again)
  r.settle();
  assert.match(p.text('over'), /have changed for the next match.*To the picker/);
});

test('a winner whose last ship goes down in the same moment, with more to come, wins with those', async () => {
  const { p, r, everyone } = await melee(2, 0);
  ready(r, everyone);
  r.run(20);
  const w = p.game.world!, more = w.fleets[0].length - 1;
  w.ships[0].alive = false;
  w.winner = 0;
  p.game.state = 'over';
  p.game.setOverlay('over');
  p.game.render();
  assert.match(p.text('over'), new RegExp(`You win!${more} ships? left`));
});

test('a host with someone watching a duel hears of the melee, until they pick it', async () => {
  const { p, r } = await melee(3, 0);
  assert.doesNotMatch(p.text('menu-bar'), /Someone is watching/);
  p.game.setMode('duel');
  r.settle();
  assert.match(p.text('menu-bar'), /Someone is watching\. In a Melee, up to four can play at once\./);
});

test('a guest still reading the result sees it as it was, though the host has changed the room or gone back to duels', async () => {
  const { p, r, everyone } = await melee(3, 1);
  ready(r, everyone);
  r.run(20);
  (r.watchers[0] as FakeGame).hide();
  r.run(20);
  lose(r, p, [1, 2]);
  const read = () => [words(p.html('class="fleets')), p.text('over').split('left')[0], boxes(p)], before = read();
  assert.match(before[2], /Cy \(CPU\)/);
  const host = r.host as FakeGame;
  host.showMenu();
  host.online!.melee!.addComputer();
  r.settle();
  assert.equal(p.game.crowd.length, 4);
  assert.deepEqual(read(), before);
  host.setMode('duel');
  r.settle();
  assert.deepEqual([p.game.state, p.game.mode, p.game.online!.me], ['over', 'duel', 1]);
  assert.deepEqual(read(), before);
});

test('the host, reading the result, is not told that the wrong player changed the next match', async () => {
  const { p, r, everyone } = await melee(3, 0), [, , third] = everyone;
  ready(r, everyone);
  r.run(20);
  lose(r, p, [1, 2]);
  third.showMenu();
  third.setMode('duel');
  r.settle();
  assert.deepEqual([p.game.state, p.game.mode], ['over', 'duel']);
  assert.match(p.text('over'), /Another player has changed the next match\./);
  assert.doesNotMatch(p.text('over'), /Bo is back in the picker/);
  r.guest.showMenu();
  r.settle();
  assert.match(p.text('over'), /Bo is back in the picker, and has changed/);
});

test('a fight that stands still says whom the host waits for, and by touch a guest can leave it', async () => {
  const { p, r, everyone } = await melee(3, 0);
  ready(r, everyone);
  r.run(20);
  r.guestLink.drop();
  r.watchers[0].tick = () => {};
  for (let i = 0; i < 600 && !p.game.online!.longStalled; i++) r.run(1);
  assert.match(p.text('net-wait'), /^Waiting for Cy\.\.\.$/);

  const q = await melee(3, 2);
  ready(q.r, q.everyone);
  q.r.run(20);
  (q.r.host as FakeGame).tick = () => {};
  q.r.run(200);
  q.p.game.touchUi = true;
  q.p.game.render();
  assert.match(q.p.text('net-wait'), /^Waiting for Ana\.\.\./);
  assert.ok(q.p.shows('btn-wait-leave'));
});

test('while the host looks elsewhere, a player is told so and can\'t resume', async () => {
  const { p, r, everyone } = await melee(3, 2);
  ready(r, everyone);
  r.run(20);
  (r.host as FakeGame).hide();
  r.run(20);
  assert.match(p.text('pause'), /Ana switched away\. You can go on once they are back\./);
  assert.match(p.html('id="btn-resume"'), /disabled=""/);
});

test('once the room code no longer works, the host\'s menu does not offer it', async () => {
  const { p, r } = await melee(3, 0);
  r.hostLink.broker = 'gone';
  p.game.render();
  assert.match(p.text('open-seats'), /Your room code has stopped working: host again to let others in/);
  assert.doesNotMatch(p.text('open-seats'), /TEST|Copy link/);
  assert.doesNotMatch(p.text('net-info'), /TEST/);
  p.game.lobby.brokerChanged(r.hostLink as unknown as NetLink, 'gone');
  assert.match(p.text('toast'), /nobody else can join/);
});
