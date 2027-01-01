// A melee as one of its players sees it: the seats in the menu, the boxes in the fight, the result and what is said of the others.
// As in integration/online/screens.test.ts: the real Game at one end, FakeGames at the others. The rules are in unit/src/online/melee.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, words, type BareGame } from '../support/bare-game.ts';
import { browser, meet, type Room } from '../../unit/src/online/room.ts';
import type { NetLink } from '../../src/online/net.ts';
import { SPECTATOR } from '../../src/online/protocol.ts';
import type { FakeGame } from '../../unit/src/online/fakes/game.ts';

const NAMES = ['Ana', 'Bo', 'Cy', 'Di', 'Ed'];
type Seat = 0 | 1 | 2 | 4;

/** `people` in a room whose host has picked a melee. This browser has the seat `at` (or, from 4, watches). */
async function melee(people: number, at: Seat) {
  const p = await openGame(),
    everyone: (FakeGame | BareGame['game'])[] = [];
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
const ready = (r: Pick<Room, 'settle'>, who: { online: FakeGame['online'] }[]) => {
  for (const g of who) g.online!.setReady();
  r.settle();
};
const columns = (p: BareGame) =>
  p
    .all('data-player="')
    .filter((h) => h.startsWith('<section'))
    .map(words);
const boxes = (p: BareGame) => words(p.html('id="hud"'));

/** The host's menu of a melee that one guest has joined. */
const hostMenu = () => melee(2, 0);
/** The same once the host has added a computer. */
async function withComputer() {
  const m = await hostMenu();
  m.p.game.online!.melee!.addComputer();
  return m;
}
const assertStarts = (text: string, start: string) =>
  assert.ok(text.startsWith(start), `not "${start}..." but: ${text}`);

test("the host's menu has a column for each player", async () => {
  const { p } = await hostMenu();
  assert.equal(columns(p).length, 2);
  assertStarts(columns(p)[0], 'Player 1 (you)');
  assertStarts(columns(p)[1], 'BoChoosing');
});

test("the host's menu counts the open seats and gives the room code for them", async () => {
  const { p } = await hostMenu();
  p.assertSays('open-seats', '2 open seats', 'TEST');
});

test("the host's menu offers to add a computer to an open seat", async () => {
  const { p } = await hostMenu();
  assert.deepEqual(p.buttons('open-seats').slice(-1), ['Add computer']);
});

test('a computer that the host adds takes a column of its own and one of the open seats', async () => {
  const { p } = await withComputer();
  assertStarts(columns(p)[2], 'Computer 3EasyNormalHard✕');
  p.assertSays('open-seats', '1 open seat');
});

test('the host can change every budget', async () => {
  const { p } = await withComputer();
  assert.equal(p.all('title="Bigger budget"').length, 3);
});

test("the host can draw new teams for their own seat and the computer's, not for a guest's", async () => {
  const { p } = await withComputer();
  assert.equal(p.all('title="Draw ').length, 2);
});

test('a melee with every seat taken has no open seats to show', async () => {
  const { p } = await withComputer();
  p.game.online!.melee!.addComputer();
  assert.equal(p.shows('open-seats'), false);
});

/** The host's menu with two computers, the first of them set to hard. */
async function hardComputer() {
  const m = await withComputer();
  m.p.game.online!.melee!.addComputer();
  m.p.game.setSkill(2, 'hard');
  m.r.settle();
  return m;
}

test('the skill that the host gives a computer reaches the guest', async () => {
  const { r } = await hardComputer();
  assert.equal(r.guest.seating.crowd[2].skill, 'hard');
});

test('a screen reader hears how well a computer flies', async () => {
  const { p } = await hardComputer();
  p.assertSays('announcer', 'Computer 3: ', 'skill Hard');
});

/** The menu of the third player in a melee, a guest. */
const guestMenu = () => melee(3, 2);

test("a guest's own column is marked, and the host's says that they are choosing", async () => {
  const { p } = await guestMenu();
  assertStarts(columns(p)[2], 'Player 3 (you)');
  assertStarts(columns(p)[0], 'AnaHost, choosing');
});

test('a guest can change no budget, and draw only their own team', async () => {
  const { p } = await guestMenu();
  assert.equal(p.all('title="Bigger budget"').length, 0);
  assert.equal(p.all('title="Draw ').length, 1);
});

test("a guest can change the mode, but not the host's switches", async () => {
  const { p } = await guestMenu();
  assert.ok(!p.html('id="mode-tabs"').includes('disabled=""'), p.html('id="mode-tabs"'));
  p.game.showOptions(true);
  assert.match(p.html('id="hazard-level"'), /disabled=""[^>]*>High/);
});

test('a guest sees the open seat and the room code, with no button to fill it', async () => {
  const { p } = await guestMenu();
  p.assertSays('open-seats', '1 open seat', 'TEST');
  assert.deepEqual(p.buttons('open-seats'), []);
});

test('a screen reader hears who is ready and who is still choosing', async () => {
  const { p, r } = await guestMenu();
  ready(r, [r.guest]);
  p.assertSays('announcer', 'Bo: 60 points, ', 'ready.');
  p.assertSays('announcer', 'Ana: choosing.');
});

for (const [at, name] of [
  [0, 'the host'],
  [2, 'the third player'],
] as const)
  test(`in the fight ${name}'s own box is first, with their keys, and the others are beside it with their ships still to come`, async () => {
    const { p, r, everyone } = await melee(4, at);
    ready(r, everyone);
    r.run(20);
    assert.equal(p.game.state, 'playing');
    const hud = p.html('id="hud"');
    const order = [...hud.matchAll(/class="p(\d) /g)].map(([, i]) => Number(i));
    assert.deepEqual(order, [at, ...[0, 1, 2, 3].filter((i) => i !== at)]);
    assert.equal(p.all('data-slot="').length, 2);
    for (const i of order) if (i !== at) assert.match(boxes(p), new RegExp(NAMES[i]));
    assert.deepEqual(
      [...hud.matchAll(/data-left="(\d)"/g)].map(([, n]) => Number(n)),
      order.map((i) => p.game.seating.crowd[i].team.length - 1).filter((n) => n),
    );
  });

test('on the menu a spectator of a melee reads only in the status that they are one', async () => {
  const { p } = await melee(5, 4);
  p.assertSays('net-info', 'Spectator');
  p.assertNeverSays('menu', "You're watching this game");
});

test('a screen reader tells a spectator of a melee that they get the next free seat', async () => {
  const { p } = await melee(5, 4);
  p.assertSays('announcer', 'You play as soon as there is a free seat.');
});

test("a spectator of a melee sees everyone's box, two on each side", async () => {
  const { p, r, everyone } = await melee(5, 4);
  assert.equal(p.game.online!.me, SPECTATOR);
  ready(r, everyone.slice(0, 4));
  r.run(20);
  assert.match(boxes(p), /Ana.*Bo.*Cy.*Di/);
  assert.equal(p.all('data-slot="').length, 0);
});

test("a melee's start rings close in on everyone's ship but the computer's, whoever looks", async () => {
  for (const at of [0, 1] as const) {
    const {
      p: { game },
      r,
      everyone,
    } = await melee(2, at);
    everyone[0].online!.melee!.addComputer();
    r.settle();
    ready(r, everyone);
    game.setRendering(true);
    r.run(20);
    assert.deepEqual(
      game.world!.ships.map((s) => !!game.renderer.shipView(s.id)!.highlight),
      [true, true, false],
      `seat ${at}`,
    );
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

/** A melee that the second player has paused, as the third sees it. */
async function pausedByBo() {
  const { p, r, everyone } = await melee(3, 2);
  ready(r, everyone);
  r.run(20);
  r.guest.togglePause();
  r.run(20);
  return { p, r };
}

test('a melee paused by one of them says by whom, and that any of them can resume', async () => {
  const { p } = await pausedByBo();
  p.assertSays('pause', 'Bo paused the game. Any player can resume.');
});

test('a player can read How to play while a melee is paused', async () => {
  const { p } = await pausedByBo();
  p.game.openSidePage('howToPlay');
  assert.deepEqual([p.shows('how-to-play'), p.shows('pause')], [true, false]);
});

test('a fight that another player resumes goes on for who reads How to play, too', async () => {
  const { p, r } = await pausedByBo();
  p.game.openSidePage('howToPlay');
  r.guest.togglePause();
  r.run(20);
  assert.deepEqual([!!p.game.sidePage, p.shows('pause')], [false, false]);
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

/** A melee that the host, Ana, has just won, as the third player sees it. */
async function anaWon() {
  const { p, r, everyone } = await melee(3, 2);
  ready(r, everyone);
  r.run(20);
  lose(r, p, [1, 2]);
  return { p, r };
}

test('the result of a melee says who won, and with what left', async () => {
  const { p } = await anaWon(),
    over = p.text('over');
  assertStarts(over, 'Ana wins!');
  assert.ok(over.includes('left'), over);
});

test('the result of a melee lists every team, and marks those that are out', async () => {
  const { p } = await anaWon();
  assert.equal(p.html('id="over"').match(/class="[^"]*\bside\b/g)!.length, 3);
  assert.equal([...p.html('id="over"').matchAll(/<li[^>]*\blost\b/g)].length >= 2, true);
});

test('the result of a melee offers a rematch with the same teams, or to change them', async () => {
  const { p } = await anaWon();
  p.assertSays('over', 'Rematch with the same teams', 'Change teams');
});

/** The same once the host and the second player have asked for a rematch. */
async function twoWantRematch() {
  const m = await anaWon();
  ready(m.r, [m.r.host, m.r.guest]);
  return m;
}

test('the result of a melee tells who wants a rematch', async () => {
  const { p } = await twoWantRematch();
  p.assertSays('over', 'Ana and Bo want a rematch.');
});

test('the rematch of a melee starts once the last player wants it too', async () => {
  const { p, r } = await twoWantRematch();
  p.game.startMatch();
  r.settle();
  assert.equal(p.game.state, 'playing');
});

/** A melee that the host has won, and asked for a rematch of. */
async function hostWaits() {
  const { p, r, everyone } = await melee(3, 0);
  ready(r, everyone);
  r.run(20);
  lose(r, p, [1, 2]);
  assertStarts(p.text('over'), 'You win!');
  p.game.startMatch();
  r.settle();
  return { p, r };
}

test('who waits for a rematch is told for whom', async () => {
  const { p } = await hostWaits();
  p.assertSays('over', 'Waiting for Bo and Cy...');
});

test('who waits for a rematch is told that the teams have changed', async () => {
  const { p, r } = await hostWaits();
  const guest = r.guest,
    team = String(guest.seating.crowd[1].team);
  guest.showMenu();
  for (let i = 0; i < 20 && String(guest.seating.crowd[1].team) === team; i++) guest.seating.reroll(1); // (a draw may be the same ships again)
  r.settle();
  p.assertSays('over', 'have changed for the next match', 'To the picker');
});

test('a winner whose last ship goes down in the same moment, with more to come, wins with those', async () => {
  const { p, r, everyone } = await melee(2, 0);
  ready(r, everyone);
  r.run(20);
  const w = p.game.world!,
    more = w.fleets[0].length - 1;
  w.ships[0].alive = false;
  w.winner = 0;
  p.game.state = 'over';
  p.game.setOverlay('over');
  p.game.render();
  assert.match(p.text('over'), new RegExp(`You win!${more} ships? left`));
});

test('a host with someone watching a duel reads so in the status, and nowhere else on the menu', async () => {
  const { p, r } = await melee(3, 0);
  p.game.setMode('duel');
  r.settle();
  p.assertSays('net-info', '1 watching');
  p.assertNeverSays('menu-bar', 'watching');
});

test('a guest still reading the result sees it as it was, though the host has changed the room or gone back to duels', async () => {
  const { p, r, everyone } = await melee(3, 1);
  ready(r, everyone);
  r.run(20);
  (r.watchers[0] as FakeGame).hide();
  r.run(20);
  lose(r, p, [1, 2]);
  const read = () => [words(p.html('class="fleets')), p.text('over').split('left')[0], boxes(p)],
    before = read();
  assert.match(before[2], /Cy \(CPU\)/);
  const host = r.host as FakeGame;
  host.showMenu();
  host.online!.melee!.addComputer();
  r.settle();
  assert.equal(p.game.seating.crowd.length, 4);
  assert.deepEqual(read(), before);
  host.setMode('duel');
  r.settle();
  assert.deepEqual([p.game.state, p.game.mode, p.game.online!.me], ['over', 'duel', 1]);
  assert.deepEqual(read(), before);
});

test('the host, reading the result, is not told that the wrong player changed the next match', async () => {
  const { p, r, everyone } = await melee(3, 0),
    [, , third] = everyone;
  ready(r, everyone);
  r.run(20);
  lose(r, p, [1, 2]);
  third.showMenu();
  third.setMode('duel');
  r.settle();
  assert.deepEqual([p.game.state, p.game.mode], ['over', 'duel']);
  p.assertSays('over', 'Another player has changed the next match.');
  p.assertNeverSays('over', 'Bo is back in the picker');
  r.guest.showMenu();
  r.settle();
  p.assertSays('over', 'Bo is back in the picker, and has changed');
});

test('a fight that stands still says whom the host waits for', async () => {
  const { p, r, everyone } = await melee(3, 0);
  ready(r, everyone);
  r.run(20);
  r.guestLink.drop();
  r.watchers[0].tick = () => {};
  for (let i = 0; i < 600 && !p.game.online!.longStalled; i++) r.run(1);
  assert.equal(p.text('net-wait'), 'Waiting for Cy...');
});

test('by touch a guest can leave a fight that stands still', async () => {
  const { p, r, everyone } = await melee(3, 2);
  ready(r, everyone);
  r.run(20);
  (r.host as FakeGame).tick = () => {};
  r.run(200);
  p.game.touchUi = true;
  p.game.render();
  assertStarts(p.text('net-wait'), 'Waiting for Ana...');
  assert.ok(p.shows('btn-wait-leave'));
});

test("while the host looks elsewhere, a player is told so and can't resume", async () => {
  const { p, r, everyone } = await melee(3, 2);
  ready(r, everyone);
  r.run(20);
  (r.host as FakeGame).hide();
  r.run(20);
  p.assertSays('pause', 'Ana switched away. You can go on once they are back.');
  assert.match(p.html('id="btn-resume"'), /disabled=""/);
});

test("once the room code no longer works, the host's menu does not offer it", async () => {
  const { p, r } = await melee(3, 0);
  r.hostLink.broker = 'gone';
  p.game.render();
  p.assertSays('open-seats', 'Your room code has stopped working: host again to let others in');
  p.assertNeverSays('open-seats', 'TEST', 'Copy link');
  assert.doesNotMatch(p.text('net-info'), /TEST/);
  p.game.lobby.brokerChanged(r.hostLink as unknown as NetLink, 'gone');
  assert.match(p.text('toast'), /nobody else can join/);
});

test("in a free for all a player's ships say as much as a computer's: name, role and score", async () => {
  const p = await openGame();
  p.game.setMode('melee');
  for (const pick of p.game.picks) pick.team = ['iron_swarm'];
  p.game.setMode('melee');
  const [mine, theirs] = columns(p);
  assert.ok(theirs.endsWith('Iron Swarm Glass cannon14'), theirs);
  assert.ok(mine.endsWith('Iron Swarm Glass cannonKeep14'), mine);
});

for (const [how, goes] of [
  ['says goodbye', (g: FakeGame) => g.leaveOnline()],
  ['just drops', (g: FakeGame) => g.online!.link.close()],
] as const) {
  test(`the host's status line drops the ping of a player who ${how}`, async () => {
    const { p, r, everyone } = await melee(3, 0);
    p.game.online!.measured(300);
    p.game.render();
    p.assertSays('net-info', '300 ms ping');
    goes(everyone[1] as FakeGame);
    r.settle();
    assert.ok(!p.text('net-info').includes('ms ping'), p.text('net-info'));
  });
}

test('a screen reader hears who a player against a mission is, and not an empty line', async () => {
  const p = await openGame();
  p.game.setMode('melee');
  p.game.seating.setSides('pve');
  p.assertSays('announcer', 'Player 1: human.');
  p.assertNeverSays('announcer', 'Player 1: .');
});

/** A guest's screen in a melee of three, once they have lost their last ship and the others play on. */
async function guestOut() {
  const m = await melee(3, 1);
  ready(m.r, m.everyone);
  const { game } = m.p,
    w = game.world!;
  (w.fleets as unknown as unknown[][])[1].length = w.ships[1].nth + 1;
  m.p.strike(1);
  m.p.tick();
  return m;
}

test('a player who is out of an online melee is told so, and no more', async () => {
  const { p } = await guestOut();
  p.assertSays('out-note', "You're out");
  assert.deepEqual(p.buttons('out-note'), []);
});

test('the word that a player is out makes way for an online pause', async () => {
  const { p, r } = await guestOut();
  p.press('Escape');
  r.settle();
  assert.ok(p.shows('pause'));
  assert.equal(p.shows('out-note'), false);
});
