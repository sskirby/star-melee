// The name a player gives themselves (src/player-name.ts): what is kept of one, and where the others see it. How it
// travels between browsers is in online-session.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanName, MAX_NAME, typedName } from '../src/player-name.ts';
import { openGame, type BareGame } from './bare-game.ts';
import { SPECTATOR, type NetLink } from '../src/net.ts';
import { PROTOCOL_VERSION, type Received, type StartInfo } from '../src/protocol.ts';

test('a name keeps its letters, in any script, and loses what would not show or would spoil the line it stands in', () => {
  for (const name of ['Sean', 'Zoë K.', '李小龍', 'שלום', 'สมชาย', 'ကျော်', 'སྒྲོལ་མ', 'पढ़ूँ', 'ශ්\u200dරී', 'علی\u200cرضا', 'خانهٔ\u200cها', '👨\u200d👩\u200d👧 ❤\ufe0f', '1\ufe0f\u20e3', '👍🏽', '🇨🇦', 'Youssef', 'Player One', '🚀 Ace', '<b>&amp;', '7']) assert.equal(cleanName(name), name);
  for (const [sent, name] of [
    ['  Sean \t\n Kirby ', 'Sean Kirby'], // spaces of every kind are one
    ['Se\u200ban\u0000\u0007', 'Sean'], // zero width, control
    ['\u202eevil\u2066', 'evil'], // turns the text around
    ['Zoe\u0308', 'Zoë'], // composed as one letter
    ['a\u0301\u0302\u0303\u0304\u0305\u0306b', 'á\u0302\u0303\u0304\u0305b'], // accents piled up
    ['Se\u200dan \u200c', 'Sean'], ['1\ufe0f', '1'], // joiners that join nothing
    ['\ud83d Ace', 'Ace'], // half a character
    ['\u3164\u2800\u200d\u{1d159}', ''], ['   ', ''], ['', ''], // nothing to see
    ['x'.repeat(1e6), 'x'.repeat(MAX_NAME)],
    ['🚀'.repeat(20), '🚀'.repeat(MAX_NAME)], // counted as people do, and never cut in half
    ['fifteen letters🇨🇦', 'fifteen letters'], ['fifteen letters👍🏽', 'fifteen letters'], ['fifteen letterये', 'fifteen letterये'], ['fifteen lettersये', 'fifteen letters'],
    ['You', ''], [' player 2', ''], ['P1', ''], // the game's own words for players
    ['fifteen letters more', 'fifteen letters'], // no space left at the cut
  ]) assert.equal(cleanName(sent), name, JSON.stringify(sent.slice(0, 40)));
  for (const junk of [undefined, null, 7, true, {}, ['Sean'], { toString: () => 'Sean' }]) assert.equal(cleanName(junk), '');
});

test('a name being typed may end in a space, and grows no longer than a name may be', () => {
  assert.deepEqual(typedName('Sean '), { before: 'Sean ', after: '' });
  assert.deepEqual(typedName('🚀🚀34567890123456789'), { before: '🚀🚀34567890123456', after: '' });
  assert.deepEqual(typedName('x', 'fifteen letters!'), { before: '', after: 'fifteen letters!' }, 'full');
  assert.deepEqual(typedName('fifteen letters🚀'), { before: 'fifteen letters🚀', after: '' }, 'an emoji is one');
  assert.deepEqual(typedName('fifteen letters🇨🇦'), { before: 'fifteen letters', after: '' }, 'a flag is two, and stays whole');
});

/** Online with someone who only says what the test does: as host (0), guest (1) or SPECTATOR. */
function goOnline(p: BareGame, me: number) {
  const sent: { type: string; name?: string }[] = [];
  p.game.connectOnline({ send: (m: { type: string }) => { sent.push(m); }, close() {} } as unknown as NetLink, me, 'TEST');
  const o = p.game.online!;
  const { game: { config } } = p;
  const start = { seed: 1, mode: 'duel', ships: config.ships.slice(0, 2).map((s) => s.id), teams: null, hazards: 'normal', delayTicks: 3, tune: config.net, hashEvery: 60, countdown: 0 } as StartInfo;
  return {
    o, sent,
    hears: (msg: object) => o.receive(msg as Received),
    fight: (teams: string[][] | null = null) => o.beginMatch({ ...start, ...(teams && { mode: 'team', teams, ships: teams.map((t) => t[0]) }) }),
  };
}
/** Player `loser`'s ship is destroyed, and the match is over. */
function lose(p: BareGame, loser: number): void {
  const world = p.game.world!;
  world.damageShip(world.ships[loser], 9999);
  while (!world.over) world.step([]);
  p.game.showResult();
}
const LONGEST = 'W'.repeat(MAX_NAME);

test('the opponent\'s name stands for them in the menu, the fight and the result, and "You" for this player', async () => {
  const p = await openGame({ saved: { 'kirbyMelee.name': 'Ann' } }), { game } = p;
  const { hears, fight, o } = goOnline(p, 0);
  assert.match(p.text('players'), /Player 1 \(you\).*Player 2 \(online\)/);
  hears({ type: 'name', who: 1, name: 'Sean' });
  assert.match(p.text('players'), /Player 1 \(you\).*Sean \(online\)/);
  assert.match(p.text('announcer'), /Sean: choosing\./);
  hears({ type: 'away', who: 1, away: true });
  assert.match(p.text('players'), /Sean \(online, switched away\)/);
  hears({ type: 'away', who: 1, away: false });

  fight();
  assert.match(p.text('hud'), /^P1 .*\(you\).*Sean /);
  o.lock!.paused = true;
  o.lock!.pausedBy = 1;
  game.render();
  assert.match(p.text('pause'), /Sean paused the game\. Either of you can resume\./);
  assert.match(p.text('pause'), /Player 1 \(you\).*Sean \(online\)/);
  o.lock!.paused = false;

  lose(p, 0);
  assert.match(p.text('over'), /^Sean wins!/);
  assert.equal(p.text('tally'), 'You 0 – 1 Sean');
  hears({ type: 'hello', v: PROTOCOL_VERSION, release: game.release, config: o.configHash, n: 0 });
  hears({ type: 'pick', ship: game.picks[1].ship, ready: true, budget: 100, team: [], round: 1, mode: 'duel', hazards: 'normal', menu: false });
  assert.match(p.text('over'), /Sean wants a rematch\./);
  fight();
  lose(p, 1);
  assert.match(p.text('over'), /^You win!/);
  hears({ type: 'bye' });
  assert.match(p.text('over'), /^You win!.*Sean left the game\./);
  assert.equal(p.text('tally'), 'You 1 – 1 Sean', 'the result keeps the name of whoever played');
});

test('without a name, or with one that is none, they are the opponent as ever', async () => {
  for (const name of [null, '', '\u200b', 7]) {
    const p = await openGame(), { hears, fight } = goOnline(p, 1);
    if (name !== null) hears({ type: 'name', who: 0, name });
    assert.match(p.text('players'), /Player 1 \(online\).*Player 2 \(you\)/);
    fight();
    assert.match(p.text('hud'), /^P1 /);
    lose(p, 1);
    assert.match(p.text('over'), /^You lose/);
    assert.equal(p.text('tally'), 'Your opponent 1 – 0 You');
  }
});

test('a spectator sees both names, and "Player 2" for a player who gave none', async () => {
  const p = await openGame(), { hears, fight, o } = goOnline(p, SPECTATOR);
  hears({ type: 'name', who: 0, name: LONGEST });
  assert.match(p.text('players'), new RegExp(`${LONGEST}.*Player 2`));
  hears({ type: 'name', who: 1, name: 'Sean' });
  fight();
  assert.match(p.text('hud'), new RegExp(`^${LONGEST} .*Sean `));
  hears({ type: 'absent', absent: true });
  o.pace.waitShown = 1;
  p.game.render();
  assert.match(p.text('net-wait'), /^Sean lost connection\./);
  hears({ type: 'absent', absent: false });
  lose(p, 1);
  assert.match(p.text('over'), new RegExp(`^${LONGEST} wins!`));
  assert.equal(p.text('tally'), `${LONGEST} 1 – 0 Sean`);
});

test('a team battle\'s screens name the teams', async () => {
  const p = await openGame(), { hears, fight } = goOnline(p, 0);
  hears({ type: 'name', who: 1, name: 'Sean' });
  const [a, b] = p.game.config.ships.map((s) => s.id);
  fight([[a, b], [a, b]]);
  p.game.teamBattle.fightOver({ winner: 1, crew: [0, 5], energy: [null, 5] } as never);
  assert.match(p.text('between'), /^Sean won the duel.*Your team · 1 left.*Sean's team · 2 left/);
  p.game.teamBattle.fightOver({ winner: 1, crew: [0, 5], energy: [null, 5] } as never);
  assert.match(p.text('over'), /^Sean's team wins!/);
});

test('two at one keyboard, and one against the computer, are named as ever', async () => {
  const p = await openGame({ saved: { 'kirbyMelee.name': 'Ann' } }), { game } = p;
  assert.match(p.text('players'), /Player 1.*Player 2/);
  assert.equal(p.all('id="picker-name"').length, 0);
  game.startMatch({ ships: game.config.ships.slice(0, 2).map((s) => s.id), humans: [true, true], seed: 1 });
  p.destroy(0);
  assert.match(p.text('over'), /^Player 2 wins!/);
  assert.doesNotMatch(p.text('over'), /Ann/);
});

test('a name from the last online game is gone from the fights here after it', async () => {
  const p = await openGame(), { game } = p, { hears, fight } = goOnline(p, 0);
  hears({ type: 'name', who: 1, name: 'Sean' });
  fight();
  game.leaveOnline();
  game.startMatch({ ships: game.config.ships.slice(0, 2).map((s) => s.id), humans: [true, false], seed: 1 });
  assert.match(p.text('hud'), /P1 .*P2 /);
  p.destroy(0);
  assert.match(p.text('over'), /^You lose/);
});

test('the browser remembers the name, as far as it is one, and forgets it once the box is emptied', async () => {
  let p = await openGame();
  assert.equal(p.game.myName, '');
  p.game.setMyName(' Sean\u200b ');
  p = await openGame({ saved: p.page.localStorage.all() });
  assert.equal(p.game.myName, 'Sean');
  p.game.lobby.open();
  assert.match(p.html('id="lobby-name"'), /value="Sean"/);
  p.game.setMyName('');
  p = await openGame({ saved: p.page.localStorage.all() });
  assert.equal(p.game.myName, '');
  assert.equal((await openGame({ saved: { 'kirbyMelee.name': '\u202e' + LONGEST + 'more' } })).game.myName, LONGEST);
});

test('a name changed in the picker is told once the box is left, and only if it is another', async () => {
  const p = await openGame(), { o, sent } = goOnline(p, 0);
  const told = () => sent.flatMap((m) => (m.type === 'name' ? [m.name] : []));
  p.game.setMyName('S');
  p.game.setMyName('Sean');
  assert.deepEqual(told(), [''], 'not letter by letter');
  o.sayName();
  o.sayName();
  assert.deepEqual(told(), ['', 'Sean']);
});

test('every message about the other player names them', async () => {
  const p = await openGame(), { game } = p, { hears, fight, o } = goOnline(p, 0);
  hears({ type: 'name', who: 1, name: 'Sean' });
  const says = (id: string, text: RegExp) => { game.render(); assert.match(p.text(id), text); };
  fight();
  o.pace.waitShown = 1;
  says('net-wait', /^Waiting for Sean\.\.\./);
  o.absence = 'back';
  says('net-wait', /^Sean is coming back\.\.\./);
  o.absence = null;
  hears({ type: 'away', who: 1, away: true });
  says('net-wait', /^Sean switched away/);
  o.pace.waitShown = 0;
  o.lock!.paused = true;
  says('pause', /Sean switched away\. You can go on once they are back\./);
  hears({ type: 'away', who: 1, away: false });
  o.resumed = true;
  says('pause', /Sean is back\. Either of you can resume\./);
  o.resumed = o.lock!.paused = false;
  lose(p, 1);
  assert.match(p.html('id="tally"'), /<bdi[^>]*>Sean<\/bdi>/, 'a name that runs the other way swaps no numbers');
  game.picks[0].ready = true;
  says('over', /Waiting for Sean\.\.\./);
  hears({ type: 'away', who: 1, away: true });
  says('over', /Waiting for Sean, who switched away\.\.\./);
  game.picks[0].ready = false;
  o.matches = 0;
  says('over', /Sean has joined, and is in the picker\./);

  const [a] = game.config.ships.map((s) => s.id);
  hears({ type: 'away', who: 1, away: false });
  fight([[a, a], [a, a]]);
  game.teamBattle.fightOver({ winner: 1, crew: [0, 5], energy: [null, 5] } as never);
  hears({ type: 'next', k: 1 });
  says('between', /Sean is ready\./);
});

test('a spectator is told by name who switched away, paused or is back', async () => {
  const p = await openGame(), { game } = p, { hears, fight, o } = goOnline(p, SPECTATOR);
  hears({ type: 'name', who: 0, name: 'Ann' });
  hears({ type: 'name', who: 1, name: 'Sean' });
  fight();
  o.lock!.paused = true;
  o.lock!.pausedBy = 0;
  game.render();
  assert.match(p.text('pause'), /Ann paused the game\./);
  o.resumed = true;
  game.render();
  assert.match(p.text('pause'), /Sean is back\. The game goes on/);
  o.lock!.paused = false;
  o.pace.waitShown = 1;
  hears({ type: 'away', who: 0, away: true });
  assert.match(p.text('net-wait'), /^Ann switched away/);
});
