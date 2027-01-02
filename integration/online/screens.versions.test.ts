// When the two copies of the game differ, as the screens show it (screens.test.ts): the host's tweaks on a guest, and
// players whose releases differ.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame } from '../support/bare-game.ts';
import { browser, meet, Room } from '../../unit/src/online/room.ts';
import { readJson } from '../../unit/support/helpers.ts';
import { releaseTag } from '../../src/browser/release.ts';
import { TALON } from '../../unit/src/online/online-room.ts';
import { hosting, joined, type Hosting, type Joined, dueling, SEATS, hostWins, alone } from './screens.set-up.ts';

for (const [who, sit] of SEATS) {
  test(`the ${who}'s tab never reloads for a newer release while it is in a room, on the menu too`, async (t) => {
    const { p } = await sit(),
      later = Date.now() + 60 * 60_000;
    p.game.release = { id: 'ours', at: 1 };
    const asked = t.mock.method(globalThis, 'fetch', async () => new Response(releaseTag({ id: 'newer', at: 2 })));
    t.mock.method(Date, 'now', () => later);
    p.tick(5);
    assert.deepEqual([p.game.overlay, asked.mock.callCount()], ['menu', 0]);
  });
}

/** This browser, with a saved tweak of its own, has joined a host who has other tweaks, among them a ship of their own. */
async function guestOfTweakedHost() {
  const [talon, index] = [readJson(TALON), readJson('config/ships/index.json')] as [object, { ships: string[] }];
  const mine = { [TALON]: { crew: 1 } },
    p = await openGame({ tweaks: mine }),
    { game } = p,
    { gl } = game.renderer;
  const r = await meet(
    await browser({
      'config/game.json': { arena: { width: 3000 } },
      'config/teams.json': { maxBudget: 60, defaultBudget: 60 },
      'config/ships/index.json': { ships: [...index.ships, 'host_ship'] },
      'config/ships/host_ship.json': { ...talon, id: 'host_ship', name: 'Host Ship' },
    }),
    game,
  );
  return { p, game, r, mine, gl };
}

/** The same in a duel where the host flies their own ship. */
async function duelWithHostShip() {
  const m = await guestOfTweakedHost();
  m.r.host.pick({ ship: 'host_ship' });
  m.r.settle();
  m.r.ready();
  m.r.run(30);
  return m;
}

test("a guest plays by the host's tweaks, not their own", async () => {
  const { game } = await guestOfTweakedHost();
  assert.deepEqual(
    [
      game.config.game.arena.width,
      game.config.teams.maxBudget,
      game.ship('talon_interceptor').crew,
      game.ship('host_ship').name,
    ],
    [3000, 60, 12, 'Host Ship'],
  );
});

test("the renderer for the host's tweaks keeps the GPU context: no slow shader compiles again", async () => {
  const { game, gl } = await guestOfTweakedHost();
  assert.equal(game.renderer.gl, gl);
});

test("a guest is told that these are the host's tweaks, and keeps their own saved", async () => {
  const { p, game, mine } = await guestOfTweakedHost();
  game.openSidePage('settings');
  p.assertSays('tweaks-note', "You are playing with the host's tweaks.");
  assert.deepEqual(game.tweaks.files, mine);
});

test('a guest sees a duel with a ship that only the host has', async () => {
  const { game } = await duelWithHostShip();
  assert.equal(game.world!.ships[0].cfg.id, 'host_ship');
});

test('a guest sees a melee with a ship that only the host has, after a duel', async () => {
  const { game, r } = await duelWithHostShip();
  r.host.showMenu();
  game.showMenu();
  r.host.setMode('melee');
  r.settle();
  r.host.pick({ team: ['host_ship', 'talon_interceptor'] });
  r.settle();
  r.ready();
  r.run(30);
  assert.deepEqual(
    [game.mode, game.state, game.world!.ships[0].cfg.id, game.online!.fight.hostTicks!.resyncs],
    ['melee', 'playing', 'host_ship', 0],
  );
});

test('a guest who leaves gets their own tweaks back', async () => {
  const { game } = await duelWithHostShip();
  game.goingOnline.leave();
  assert.deepEqual(
    [game.config.game.arena.width, game.shipById('host_ship'), game.ship('talon_interceptor').crew],
    [4800, undefined, 1],
  );
});

const HOSTS_IS_OLDER = "The host's copy of the game is older than yours. Ask them to reload";

/** A guest whose host turns out to have an older copy of the game. */
async function hostIsOlder() {
  const m = await joined();
  m.p.game.online!.receive({ type: 'hello', v: 1, config: 'x' }); // (protocol versions only go up)
  return m;
}

/** This browser has followed an invite with an older release than the host has. */
async function olderRelease() {
  const p = await openGame();
  p.page.history.replaceState(null, '', '/?join=ABCDEF');
  p.game.release = { id: 'built at 1', at: 1 };
  const host = await browser();
  host.release = { id: 'built at 2', at: 2 };
  new Room(host, p.game).settle();
  return { p, host };
}

test('a guest whose host has an older copy is told to ask them to reload, with no button for it', async () => {
  const { p } = await hostIsOlder();
  p.assertSays('toast', HOSTS_IS_OLDER);
  assert.equal(p.shows('btn-toast-action'), false);
  assert.equal(p.game.online, null);
});

test('who has the newer copy is told nothing else as the other side hangs up', async () => {
  const { p, r } = await hostIsOlder();
  r.guestLink.onClose();
  p.assertSays('toast', HOSTS_IS_OLDER);
});

test('a player whose copy of the game is older is offered a reload', async () => {
  const { p } = await olderRelease();
  p.assertSays('toast', "Your copy of the game is older than your opponent's. Reload the page");
});

test("the reload that they are offered joins the host's room again", async () => {
  const { p } = await olderRelease();
  p.game.toastAction!.run();
  assert.equal(p.page.location.reloads, 1);
  assert.equal(p.page.location.search, '?join=ABCDEF');
});

test('a host whose opponent has the older copy says that they should reload', async () => {
  const { host } = await olderRelease(),
    { reason } = host.awaiting!;
  assert.ok(reason.includes("Your opponent's copy of the game is older than yours. Ask them to reload"), reason);
});

/** A result, after which the guest turns out to have come back with another release: they can't play another match. The host's is the older one. */
async function mixedReleases(sit: () => Promise<Hosting | Joined>) {
  const m = await dueling<Hosting | Joined>(sit);
  hostWins(m.r);
  for (const [at, g] of [m.r.host, m.r.guest].entries()) {
    g.release = { id: `built at ${at}`, at };
    g.online!.sameGame.mixed = { id: 'other', at: 1 - at };
  }
  return m;
}

/** The guest's screen once they have asked for a rematch. */
async function newerGuest() {
  const m = await mixedReleases(joined);
  m.p.press('Enter');
  m.r.settle();
  return m;
}

test('a host whose release turns out to be the older one keeps the result, and is offered a reload', async () => {
  const { p, r } = await mixedReleases(hosting);
  r.guest.online!.setReady();
  r.settle();
  p.assertSays('over', "Your copy of the game is older than your opponent's.");
  assert.deepEqual(p.buttons('over'), ['Reload', 'Back to menu (Enter)', 'Watch replay (R)']);
});

test('a guest on the newer release keeps the result, and is offered to join again', async () => {
  const { p } = await newerGuest();
  p.assertSays('over', "The host's copy of the game is older than yours.");
  p.assertNeverSays('over', 'automatically');
  assert.deepEqual(p.buttons('over'), ['Join again (Enter)', 'Back to menu (Esc)']);
});

test('a guest who joins again then is told that it will happen by itself', async () => {
  const { p } = await newerGuest();
  alone(p, 1.1);
  p.press('Enter');
  p.assertSays('online-status', 'You will rejoin automatically');
});
