// The name a player gives themselves (src/settings/player-name.ts): what is kept of one, and where the others see it. How it
// travels between browsers is in unit/src/online/online.names.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanName, MAX_NAME, typedName } from '../../src/settings/player-name.ts';
import { assertBegins, openGame, type BareGame } from '../support/bare-game.ts';
import { until } from '../../unit/src/sim/arena.ts';
import { seatHeld } from '../../unit/src/online/seat-held.ts';
import { PROTOCOL_VERSION, type Received, type StartInfo, SPECTATOR } from '../../src/online/protocol.ts';

test('a name keeps its letters, in any script', () => {
  for (const name of [
    'Sean',
    'Zoë K.',
    '李小龍',
    'שלום',
    'สมชาย',
    'ကျော်',
    'སྒྲོལ་མ',
    'पढ़ूँ',
    'ශ්\u200dරී',
    'علی\u200cرضا',
    'خانهٔ\u200cها',
    '👨\u200d👩\u200d👧 ❤\ufe0f',
    '1\ufe0f\u20e3',
    '👍🏽',
    '🇨🇦',
    'Youssef',
    'Player One',
    '🚀 Ace',
    '<b>&amp;',
    '7',
  ])
    assert.equal(cleanName(name), name);
});

test('a name loses what would not show, or would spoil the line it stands in', () => {
  for (const [sent, name] of [
    ['  Sean \t\n Kirby ', 'Sean Kirby'], // spaces of every kind are one
    ['Se\u200ban\u0000\u0007', 'Sean'], // zero width, control
    ['\u202eevil\u2066', 'evil'], // turns the text around
    ['Zoe\u0308', 'Zoë'], // composed as one letter
    ['a\u0301\u0302\u0303\u0304\u0305\u0306b', 'á\u0302\u0303\u0304\u0305b'], // accents piled up
    // joiners that join nothing
    ['Se\u200dan \u200c', 'Sean'],
    ['1\ufe0f', '1'],
    ['\ud83d Ace', 'Ace'], // half a character
    // nothing to see
    ['\u3164\u2800\u200d\u{1d159}', ''],
    ['   ', ''],
    ['', ''],
    ['x'.repeat(1e6), 'x'.repeat(MAX_NAME)],
    ['🚀'.repeat(20), '🚀'.repeat(MAX_NAME)], // counted as people do, and never cut in half
    ['fifteen letters🇨🇦', 'fifteen letters'],
    ['fifteen letters👍🏽', 'fifteen letters'],
    ['fifteen letterये', 'fifteen letterये'],
    ['fifteen lettersये', 'fifteen letters'],
    // the game's own words for players
    ['You', ''],
    [' player 2', ''],
    ['P1', ''],
    ['fifteen letters more', 'fifteen letters'], // no space left at the cut
  ])
    assert.equal(cleanName(sent), name, JSON.stringify(sent.slice(0, 40)));
});

test('what is not a string is no name', () => {
  for (const junk of [undefined, null, 7, true, {}, ['Sean'], { toString: () => 'Sean' }])
    assert.equal(cleanName(junk), '');
});

test('a name being typed may end in a space, and grows no longer than a name may be', () => {
  assert.deepEqual(typedName('Sean '), { before: 'Sean ', after: '' });
  assert.deepEqual(typedName('🚀🚀34567890123456789'), { before: '🚀🚀34567890123456', after: '' });
  assert.deepEqual(typedName('x', 'fifteen letters!'), { before: '', after: 'fifteen letters!' }, 'full');
  assert.deepEqual(typedName('fifteen letters🚀'), { before: 'fifteen letters🚀', after: '' }, 'an emoji is one');
  assert.deepEqual(
    typedName('fifteen letters🇨🇦'),
    { before: 'fifteen letters', after: '' },
    'a flag is two, and stays whole',
  );
});

/** Online with someone who only says what the test does: as host (0), guest (1) or SPECTATOR. */
function goOnline(p: BareGame, me: number) {
  const sent: { type: string; name?: string }[] = [];
  p.goOnline(me, (m) => sent.push(m));
  const o = p.game.online!;
  const {
    game: { config },
  } = p;
  const start = {
    seed: 1,
    mode: 'duel',
    ships: config.ships.slice(0, 2).map((s) => s.id),
    teams: null,
    arena: { hazards: 'normal', rule: null },
    delayTicks: 3,
    tune: config.net,
    hashEvery: 60,
    countdown: 0,
  } as StartInfo;
  return {
    o,
    sent,
    hears: (msg: object) => o.receive(msg as Received),
    fight: () => o.beginMatch(start),
  };
}
/** Player `loser`'s ship is destroyed, and the match is over. */
function lose(p: BareGame, loser: number): void {
  const world = p.game.world!;
  world.damageShip(world.ships[loser], 9999);
  until(world, () => world.over, 8, []);
  p.game.showResult();
}
const LONGEST = 'W'.repeat(MAX_NAME);

/** The words with this id start with `first`, and go on to say the rest, in this order. */
function assertStarts(p: BareGame, id: string, first: string, ...later: string[]): void {
  assertBegins(p.text(id), first);
  p.assertSays(id, first, ...later);
}
/** Hosting, with a name of one's own and an opponent who has given none. */
async function hosting() {
  const p = await openGame({ saved: { 'starMelee.name': 'Ann' } });
  return { p, game: p.game, ...goOnline(p, 0) };
}
/** The same once the opponent has said that they are Sean. */
async function withSean() {
  const here = await hosting();
  here.hears({ type: 'name', who: 1, name: 'Sean' });
  return here;
}
/** A fight against Sean is on. */
async function fighting() {
  const here = await withSean();
  here.fight();
  return here;
}
/** The fight stands paused, by this player. */
function pauseBy({ o, game }: { o: ReturnType<typeof goOnline>['o']; game: BareGame['game'] }, who: number): void {
  o.hostTicks!.paused = true;
  o.hostTicks!.pausedBy = who;
  game.render();
}
/** Sean has won the first fight. */
async function seanWon() {
  const here = await fighting();
  lose(here.p, 0);
  return here;
}
/** Sean asks for another match, as their page does: it says hello again, then that they are ready. */
function seanIsReady({ game, hears, o }: Awaited<ReturnType<typeof hosting>>): void {
  hears({ type: 'hello', v: PROTOCOL_VERSION, release: game.release, config: o.configHash, n: 0 });
  hears({
    type: 'pick',
    ship: game.picks[1].ship,
    ready: true,
    budget: 100,
    team: [],
    round: 1,
    mode: 'duel',
    arena: { hazards: 'normal', rule: null },
    menu: false,
  });
}
/** Sean won the first fight and lost the rematch. */
async function oneEach() {
  const here = await seanWon();
  seanIsReady(here);
  here.fight();
  lose(here.p, 1);
  return here;
}

test('until the opponent gives a name, they are "Player 2" and this player "Player 1 (you)"', async () => {
  const { p } = await hosting();
  p.assertSays('players', 'Player 1 (you)', 'Player 2 (online)');
});

test("the opponent's name stands for them in the menu", async () => {
  const { p } = await withSean();
  p.assertSays('players', 'Player 1 (you)', 'Sean (online)');
  p.assertSays('announcer', 'Sean: choosing.');
});

test('an opponent who switched away is still named', async () => {
  const { p, hears } = await withSean();
  hears({ type: 'away', who: 1, away: true });
  p.assertSays('players', 'Sean (online, switched away)');
});

test('the opponent\'s name stands for them over the fight, and this player is "(you)"', async () => {
  const { p } = await fighting();
  assertStarts(p, 'hud', 'P1 ', '(you)', 'Sean ');
});

test('the pause screen names the opponent who paused', async () => {
  const here = await fighting(),
    { p } = here;
  pauseBy(here, 1);
  p.assertSays('pause', 'Sean paused the game. Either of you can resume.');
  p.assertSays('pause', 'Player 1 (you)', 'Sean (online)');
});

test('the result names the winner, and the tally has "You" for this player', async () => {
  const { p } = await seanWon();
  assertStarts(p, 'over', 'Sean wins!');
  assert.equal(p.text('tally'), 'You 0 – 1 Sean');
});

test('the opponent is named when they want a rematch', async () => {
  const here = await seanWon();
  seanIsReady(here);
  here.p.assertSays('over', 'Sean wants a rematch.');
});

test('the winner reads "You win!"', async () => {
  const { p } = await oneEach();
  assertStarts(p, 'over', 'You win!');
});

test('the result says who left, and the tally keeps their name', async () => {
  const { p, hears } = await oneEach();
  hears({ type: 'bye' });
  assertStarts(p, 'over', 'You win!', 'Sean left the game.');
  assert.equal(p.text('tally'), 'You 1 – 1 Sean');
});

for (const [what, name] of [
  ['no name', null],
  ['an empty name', ''],
  ['a name with nothing to see', '\u200b'],
  ['a number for a name', 7],
] as const) {
  test(`an opponent with ${what} is the opponent as ever`, async () => {
    const p = await openGame(),
      { hears, fight } = goOnline(p, 1);
    if (name !== null) hears({ type: 'name', who: 0, name });
    p.assertSays('players', 'Player 1 (online)', 'Player 2 (you)');
    fight();
    assertStarts(p, 'hud', 'P1 ');
    lose(p, 1);
    assertStarts(p, 'over', 'You lose');
    assert.equal(p.text('tally'), 'Your opponent 1 – 0 You');
  });
}

/** Watching a room where player 1 has given the longest name there can be, and player 2 none. */
async function watchingOneName() {
  const p = await openGame(),
    watching = goOnline(p, SPECTATOR);
  watching.hears({ type: 'name', who: 0, name: LONGEST });
  return { p, ...watching };
}
/** Watching them fight, once the other has given a name too. */
async function watchingBothNamed() {
  const here = await watchingOneName();
  here.hears({ type: 'name', who: 1, name: 'Sean' });
  here.fight();
  return here;
}

test('a spectator reads "Player 2" for a player who gave no name', async () => {
  const { p } = await watchingOneName();
  p.assertSays('players', LONGEST, 'Player 2');
});

test('a spectator sees both names over the fight', async () => {
  const { p } = await watchingBothNamed();
  assertStarts(p, 'hud', `${LONGEST} `, 'Sean ');
});

/** The fight holds, as player 2 has lost connection. */
function loseTheOther({ p, hears, o }: Awaited<ReturnType<typeof watchingBothNamed>>): void {
  hears({ type: 'absent', absent: true });
  o.pace.waitShown = 1;
  p.game.render();
}

test('a spectator is told by name who lost connection', async () => {
  const here = await watchingBothNamed();
  loseTheOther(here);
  assertStarts(here.p, 'net-wait', 'Sean lost connection.');
});

test("a spectator's result and tally have both names, after a lost connection too", async () => {
  const here = await watchingBothNamed(),
    { p } = here;
  loseTheOther(here);
  here.hears({ type: 'absent', absent: false });
  lose(p, 1);
  assertStarts(p, 'over', `${LONGEST} wins!`);
  assert.equal(p.text('tally'), `${LONGEST} 1 – 0 Sean`);
});

test('two at one keyboard, and one against the computer, are named as ever', async () => {
  const p = await openGame({ saved: { 'starMelee.name': 'Ann' } }),
    { game } = p;
  p.assertSays('players', 'Player 1', 'Player 2');
  assert.equal(p.all('id="picker-name"').length, 0);
  game.startMatch({ ships: game.config.ships.slice(0, 2).map((s) => s.id), humans: [true, true], seed: 1 });
  p.destroy(0);
  assertStarts(p, 'over', 'Player 2 wins!');
  p.assertNeverSays('over', 'Ann');
});

test('a name from the last online game is gone from the fights here after it', async () => {
  const p = await openGame(),
    { game } = p,
    { hears, fight } = goOnline(p, 0);
  hears({ type: 'name', who: 1, name: 'Sean' });
  fight();
  game.leaveOnline();
  game.startMatch({ ships: game.config.ships.slice(0, 2).map((s) => s.id), humans: [true, false], seed: 1 });
  p.assertSays('hud', 'P1 ', 'P2 ');
  p.destroy(0);
  assertStarts(p, 'over', 'You lose');
});

test('the browser remembers the name, as far as it is one', async () => {
  let p = await openGame();
  assert.equal(p.game.myName, '');
  p.game.setMyName(' Sean\u200b ');
  p = await p.nextVisit();
  assert.equal(p.game.myName, 'Sean');
  p.game.lobby.open();
  assert.ok(p.html('id="lobby-name"').includes('value="Sean"'), p.html('id="lobby-name"'));
});

test('the browser forgets the name once the box is emptied', async () => {
  let p = await openGame({ saved: { 'starMelee.name': 'Sean' } });
  p.game.setMyName('');
  p = await p.nextVisit();
  assert.equal(p.game.myName, '');
});

test('a saved name is cleaned as a typed one is', async () => {
  assert.equal((await openGame({ saved: { 'starMelee.name': '\u202e' + LONGEST + 'more' } })).game.myName, LONGEST);
});

test('a name changed in the picker is told once the box is left, and only if it is another', async () => {
  const p = await openGame(),
    { o, sent } = goOnline(p, 0);
  const told = () => sent.flatMap((m) => (m.type === 'name' ? [m.name] : []));
  p.game.setMyName('S');
  p.game.setMyName('Sean');
  assert.deepEqual(told(), [''], 'not letter by letter');
  o.sayName();
  o.sayName();
  assert.deepEqual(told(), ['', 'Sean']);
});

type Here = Awaited<ReturnType<typeof fighting>>;
/** The fight holds for Sean, as `change` makes it. */
function waiting({ o, game }: Here, change: () => void = () => {}): void {
  o.pace.waitShown = 1;
  change();
  game.render();
}
/** The fight is paused while Sean is switched away. */
function pausedAway({ o, game, hears }: Here): void {
  o.hostTicks!.paused = true;
  hears({ type: 'away', who: 1, away: true });
  game.render();
}
/** The fight is won, this player is ready for another, and Sean is switched away or not. */
function readyAgain({ p, game, hears }: Here, away = false): void {
  lose(p, 1);
  game.picks[0].ready = true;
  if (away) hears({ type: 'away', who: 1, away: true });
  game.render();
}
for (const [when, happens, id, message] of [
  ['while the fight waits for them', (h) => waiting(h), 'net-wait', 'Waiting for Sean...'],
  [
    'while they come back',
    (h) =>
      waiting(h, () => {
        h.o.seat = seatHeld('back');
      }),
    'net-wait',
    'Sean is coming back...',
  ],
  [
    'while the fight waits because they switched away',
    (h) => waiting(h, () => h.hears({ type: 'away', who: 1, away: true })),
    'net-wait',
    'Sean switched away',
  ],
  [
    'on the pause screen while they are switched away',
    pausedAway,
    'pause',
    'Sean switched away. You can go on once they are back.',
  ],
  [
    'on the pause screen once they are back',
    (h) => {
      pausedAway(h);
      h.hears({ type: 'away', who: 1, away: false });
      h.o.resumed = true;
      h.game.render();
    },
    'pause',
    'Sean is back. Either of you can resume.',
  ],
  ['on the result while a rematch waits for them', (h) => readyAgain(h), 'over', 'Waiting for Sean...'],
  [
    'on the result while a rematch waits because they switched away',
    (h) => readyAgain(h, true),
    'over',
    'Waiting for Sean, who switched away...',
  ],
  [
    'on the result once they are back in the picker',
    ({ p, game, hears, o }) => {
      lose(p, 1);
      hears({ type: 'away', who: 1, away: true });
      o.matches = 0;
      game.render();
    },
    'over',
    'Sean has joined, and is in the picker.',
  ],
] as [string, (h: Here) => void, string, string][]) {
  test(`the opponent is named ${when}`, async () => {
    const here = await fighting();
    happens(here);
    const text = here.p.text(id);
    assert.ok(id === 'net-wait' ? text.startsWith(message) : text.includes(message), text);
  });
}

test('a name that runs the other way cannot swap the numbers of the tally', async () => {
  const { p } = await fighting();
  lose(p, 1);
  assert.match(p.html('id="tally"'), /<bdi[^>]*>Sean<\/bdi>/);
});

/** Watching Ann, who has paused the fight, against Sean. */
async function watchingPause() {
  const p = await openGame(),
    { game } = p,
    { hears, fight, o } = goOnline(p, SPECTATOR);
  hears({ type: 'name', who: 0, name: 'Ann' });
  hears({ type: 'name', who: 1, name: 'Sean' });
  fight();
  pauseBy({ o, game }, 0);
  return { p, game, hears, o };
}

test('a spectator is told by name who paused', async () => {
  const { p } = await watchingPause();
  p.assertSays('pause', 'Ann paused the game.');
});

test('a spectator is told that the game goes on once a player is back', async () => {
  const { p, game, o } = await watchingPause();
  o.resumed = true;
  game.render();
  p.assertSays('pause', 'Sean is back. The game goes on');
});

test('a spectator is told by name who switched away', async () => {
  const { p, game, hears, o } = await watchingPause();
  o.hostTicks!.paused = false;
  o.pace.waitShown = 1;
  game.render(); // (the wait shows: from here on only the message draws the page)
  hears({ type: 'away', who: 0, away: true });
  assertStarts(p, 'net-wait', 'Ann switched away');
});
