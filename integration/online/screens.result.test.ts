// The result of an online match, on the screens (screens.test.ts): the score, asking for a rematch, a next match that the
// other player changed, the highlights and the replay.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, type BareGame } from '../support/bare-game.ts';
import { Fight } from '../../src/sim/fight.ts';
import type { Game } from '../../src/app/main.ts';
import {
  hosting,
  type Hosting,
  type Joined,
  dueling,
  SEATS,
  destroy,
  readyOnEach,
  hostWins,
  lostAsGuest,
} from './screens.set-up.ts';
import { HOST } from '../../src/config/players.ts';

test('both sides of an online duel keep the same score', async () => {
  const { p, r } = await lostAsGuest();
  assert.deepEqual(
    [r.host.tally.wins, p.game.tally.wins],
    [
      [1, 0],
      [1, 0],
    ],
  );
});

/** A guest reads the result while the host is back in the picker. */
async function hostBackInPicker() {
  const m = await lostAsGuest();
  m.r.host.showMenu();
  m.r.settle();
  return m;
}

/** The same once the host, while this player looked elsewhere, has picked the gauntlet and is ready. `seen`: the tab's title then. */
async function hostChangedMatch() {
  const m = await hostBackInPicker(),
    { document } = m.p.page,
    { title } = document;
  m.p.hide();
  m.r.settle();
  m.r.host.setMode('gauntlet');
  m.r.host.online!.setReady();
  m.r.settle();
  const seen = document.title;
  m.p.hide(false);
  return { ...m, title, seen };
}

test('a result says when the other player is back in the picker, and still offers a rematch', async () => {
  const { p } = await hostBackInPicker();
  p.assertSays('over', 'Your opponent is back in the picker.');
  assert.deepEqual(p.buttons('over'), ['Rematch (Enter)', 'Change ships (Esc)']);
});

test('the tab of a player who looks elsewhere says that the other is ready, until they look', async () => {
  const { p, title, seen } = await hostChangedMatch();
  assert.equal(seen, 'Your partner is ready');
  assert.equal(p.page.document.title, title);
});

test('once the other player has changed the next match, the result offers no rematch, only the picker', async () => {
  const { p } = await hostChangedMatch();
  p.assertSays('over', 'has changed the next match');
  assert.deepEqual(p.buttons('over'), ['To the picker (Enter)']);
});

test('Enter then goes to the picker of the new match, where only the other one is ready', async () => {
  const { p } = await hostChangedMatch();
  p.press('Enter');
  assert.equal(p.game.mode, 'gauntlet');
  assert.deepEqual(
    p.game.picks.map((x) => !!x.ready),
    [true, false],
  );
});

test('a host who watches a replay of the match still sends the guest its last ticks, so that it can play to the end', async () => {
  const { p, r, them } = await dueling(hosting),
    { game } = p;
  // The host's word on the last ticks is lost on the way: it has the ending, and the guest is held up short of it.
  r.hostLink.loses = (m) => m.type === 'ticks';
  destroy(game, 1, 6);
  r.runUntil(() => game.state === 'over', "the host's match is over");
  r.run(5);
  assert.equal(them.state, 'playing');
  p.press('KeyR');
  game.rewatch.pause();
  assert.ok(game.rewatch.replay);
  r.hostLink.loses = () => false;
  r.runUntil(() => them.state === 'over', "the guest's too");
  assert.deepEqual(
    them.world!.ships.map((s) => s.alive),
    [true, false],
  );
});

for (const [me, [seat, sit]] of SEATS.entries()) {
  const who = `the ${seat}`;
  /** A duel that the host has won. */
  const result = async () => {
    const m = await dueling<Hosting | Joined>(sit);
    hostWins(m.r);
    return m;
  };
  /** The same once this player has asked for a rematch. */
  const asked = async () => {
    const m = await result();
    m.p.press('Enter');
    m.r.settle();
    return m;
  };
  /** The same once the other one has. */
  const theyAsked = async () => {
    const m = await result();
    m.them.online!.setReady();
    m.r.settle();
    return m;
  };

  test(`${who} who asks for a rematch is told that the other one is waited for`, async () => {
    (await asked()).p.assertSays('over', 'Waiting for your opponent...');
  });

  test(`a "ready" of ${who} outlasts the other one going to look at the ships, and shows on both screens`, async () => {
    const { p, r, them } = await asked();
    them.showMenu();
    r.settle();
    assert.deepEqual(readyOnEach(r), [
      [me === HOST, me !== HOST],
      [me === HOST, me !== HOST],
    ]);
    them.online!.setReady();
    r.run(5);
    assert.equal(p.game.state, 'playing');
  });

  test(`${who} is told when the other one wants a rematch`, async () => {
    (await theyAsked()).p.assertSays('over', 'Your opponent wants a rematch.');
  });

  test(`a screen reader tells ${who} when the other one wants a rematch`, async () => {
    (await theyAsked()).p.assertSays('announcer', 'Your opponent wants a rematch.');
  });

  test(`a "ready" outlasts ${who} going back to the picker`, async () => {
    const { p, r, them } = await theyAsked();
    p.game.showMenu();
    r.settle();
    assert.deepEqual(readyOnEach(r), [
      [me !== HOST, me === HOST],
      [me !== HOST, me === HOST],
    ]);
    p.press('Enter');
    r.run(5);
    assert.deepEqual([p.game.state, them.state], ['playing', 'playing']);
  });
}

/** As for players: integration/support/bare-game.ts does without highlights. */
function showsHighlightsAsForPlayers(game: Game): void {
  delete (game as Partial<Game>).showHighlights;
}

/** From `after` seconds into the fight on, ship `i` of this copy of it flies into the planet. */
function fliesIntoPlanet(w: Fight, i: number, after: number): void {
  const step = w.step.bind(w),
    s = w.ships[i];
  w.step = (...keys) => {
    if (w.time > after && s.alive) {
      Object.assign(s, { shield: 0, invuln: 0 });
      w.damageShip(s, 999, { crash: { what: 'centralBody', speed: 9999 } });
    }
    step(...keys);
  };
}

function playUntilHighlights({ p, r }: Hosting | Joined): void {
  for (let i = 0; i < 600 && !p.shows('highlights'); i++) r.run(1);
  assert.ok(p.shows('highlights'));
}

for (const [who, sit] of SEATS) {
  /** The highlights of a duel online that player 2 has lost by flying into the planet are on this player's screen. */
  const highlights = async () => {
    const m = await dueling<Hosting | Joined>(sit),
      { r, p } = m;
    showsHighlightsAsForPlayers(p.game);
    // (On the same step of both, or they would not agree on how it ended.)
    for (const { world } of [r.host, r.guest]) fliesIntoPlanet(world!, 1, 1);
    playUntilHighlights(m);
    return m;
  };

  test(`${who} watching the highlights is told that the other one wants a rematch`, async () => {
    const { p, r, them } = await highlights();
    them.online!.setReady();
    r.settle();
    p.assertSays('highlights', 'Your opponent wants a rematch.');
  });

  test(`Enter takes ${who} from the highlights to the result, and only then to a rematch`, async () => {
    const { p, r, them } = await highlights();
    them.online!.setReady();
    r.settle();
    p.press('Enter');
    r.run(5);
    assert.deepEqual([p.shows('over'), p.game.state], [true, 'over']);
    p.press('Enter');
    r.run(5);
    assert.deepEqual([p.game.state, p.game.rewatch.reel, them.state], ['playing', null, 'playing']);
  });

  test(`the highlights of ${who} play on when the other one leaves, and the result follows`, async () => {
    const { p } = await highlights();
    p.game.goingOnline.stayBehind('They left.');
    p.assertSays('highlights', 'They left.');
    p.tickUntil(() => p.shows('over'), 900);
    p.assertSays('over', 'They left.');
  });
}

/** The match that this browser is in ends, and its replay is watched with the sound muted. */
function watchReplayMuted(p: BareGame): void {
  destroy(p.game, 1);
  p.tickUntil(() => p.game.state === 'over', 400);
  p.game.rewatch.watch();
  p.tickUntil(() => p.shows('replay'), 600);
  p.game.sound.muteKey();
  p.game.render();
}

/** Whether the speaker's word goes where there is no room for it. */
const wordGivesWay = (p: BareGame) => p.html('id="sound-toggle"').includes('min-[800px]:max-[1279px]:sr-only');

test('muted beside a replay, the speaker goes without the word where there is no room', async () => {
  const p = await openGame();
  p.game.startMatch({ seed: 1 });
  watchReplayMuted(p);
  assert.equal(p.text('sound-toggle'), 'Muted');
  assert.equal(wordGivesWay(p), true);
});

test('muted online, where the bar of a replay is above the speaker, it always says so', async () => {
  const { p } = await dueling(hosting);
  watchReplayMuted(p);
  assert.equal(p.text('sound-toggle'), 'Muted');
  assert.equal(wordGivesWay(p), false);
});
