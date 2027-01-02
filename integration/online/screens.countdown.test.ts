// The countdown of an online fight, on every screen (screens.test.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame } from '../support/bare-game.ts';
import { browser, meet, Room } from '../../unit/src/online/room.ts';
import { backAgain, addWatcher } from '../../unit/src/online/online-room.ts';
import type { FakeGame } from '../../unit/src/online/fakes/game.ts';
import type { Game } from '../../src/app/main.ts';
import type { TweakFiles } from '../../src/config/types.ts';
import { HOST, PLAYER_2, SPECTATOR } from '../../src/config/players.ts';

for (const [me, who] of [
  [HOST, 'the host'],
  [PLAYER_2, 'the guest'],
  [SPECTATOR, 'a spectator'],
] as const) {
  /** An online duel that has just been started, on this screen, with the host's countdown of 3 s. */
  const started = async () => {
    const host = { 'config/campaign.json': { countdown: 3 } };
    const p = await openGame(),
      { game } = p; // (with none of its own: the host's counts)
    if (me === HOST) game.config.campaign.countdown = 3;
    const r =
      me === HOST
        ? await meet(game, await browser())
        : await meet(await browser(host), me === PLAYER_2 ? game : await browser());
    if (me === SPECTATOR) {
      r.watch(game as Game & FakeGame);
      r.settle();
    }
    r.ready();
    const shown = () => (p.shows('countdown') ? p.text('countdown') : ''),
      times = () => r.all((g) => g.shown!.time);
    /** It counts down from here on: what it says, for how long the world stands still, and that the fight then goes on the same everywhere. */
    const assertCounted = () => {
      const before = Math.max(...times()),
        seen: string[] = [];
      let stood = 0;
      r.play(4.5, 60, 0.05, () => {
        const text = shown();
        if (text !== seen.at(-1)) seen.push(text);
        if (['3', '2', '1'].includes(text)) {
          stood++;
          assert.ok(game.shown!.time <= before + 0.2, `stands still at ${text}`);
        }
      });
      assert.deepEqual(
        seen.filter((text, i) => text || i > 0),
        ['3', '2', '1', 'Go!', ''],
      );
      assert.ok(Math.abs(stood / 60 - 3) < 0.25, `${stood / 60} s`); // (a guest begins a little later, and catches up)
      assert.ok(Math.min(...times()) > before + 0.5, 'then it goes on');
      assert.deepEqual(
        r.all((g) => g.online!.fight.hostTicks!.resyncs),
        r.all(() => 0),
      );
    };
    return { r, shown, assertCounted };
  };
  /** The same once the countdown is over, and the fight paused. */
  const paused = async () => {
    const m = await started();
    m.r.run(240);
    m.r.host.togglePause();
    m.r.run(20);
    return m;
  };

  // (The first count and the one after a pause in one: each is seconds of play on every screen.)
  test(`an online fight counts down at its start, and again after a pause, on the screen of ${who}`, async () => {
    const { r, shown, assertCounted } = await started();
    assertCounted();
    r.host.togglePause();
    r.run(20);
    assert.ok(r.all((g) => g.onlinePaused).every(Boolean));
    assert.equal(shown(), '', 'not over the pause screen');
    r.host.togglePause();
    assertCounted();
  });

  test(`a pause half way through an online countdown starts it again, on the screen of ${who}`, async () => {
    const { r, assertCounted } = await paused();
    r.host.togglePause();
    r.run(120);
    r.guest.togglePause();
    r.run(20);
    r.guest.togglePause();
    assertCounted();
  });
}

test('someone who comes to watch while an online fight counts down sees the rest of it', async () => {
  const r = await meet(await browser({ 'config/campaign.json': { countdown: 3 } }), await browser());
  r.ready();
  r.run(90);
  const p = await openGame(),
    { game } = p;
  r.watch(game as Game & FakeGame);
  r.settle();
  r.run(1);
  assert.equal(p.text('countdown'), '2');
  assert.equal(p.all('data-launch="0"').length, 0, "out of nobody's ship");
  r.run(100);
  assert.deepEqual([p.text('countdown'), game.world!.time > 0, r.host.world!.time > 0], ['Go!', true, true]);
});

/** A room whose fights count down for 3 seconds, or `countdown`, in a duel that has just begun. */
async function countingDown(countdown = 3, files: TweakFiles = {}) {
  const r = await meet(await browser({ ...files, 'config/campaign.json': { countdown } }), await browser());
  r.settleTo(() => r.guest.online!.sameGame.settled, 'the guest has the config');
  r.hostLink.token = r.guestLink.token = 'secret';
  r.ready();
  r.run(1);
  return r;
}

/** Seconds since the last countdown started, as the start rings go by. */
const ringAge = (g: Game | FakeGame) => g.waited + g.shown!.time;

/** Fail unless the start rings have been closing in for so many seconds on every screen. */
function assertRingAges(r: Room, over: number, under: number): void {
  for (const age of r.all(ringAge)) assert.ok(age > over && age < under, `${r.all(ringAge)}`);
}

test("a guest who is back, and someone who comes to watch, have the start rings close in with everyone else's", async () => {
  const r = await countingDown();
  r.run(600);
  r.guestLink.drop();
  await backAgain(r);
  r.run(30);
  r.host.togglePause();
  r.run(30);
  await addWatcher(r);
  r.run(10);
  assert.deepEqual(
    r.all((g) => g.countdown),
    ['3', '3', '3'],
  );
  assertRingAges(r, 0.5, 0.8);
  r.run(180);
  assertRingAges(r, 3.5, 3.8);
});

for (const [how, goes] of [
  ['who is lost', (r: Room) => r.guestLink.drop()],
  ['who goes silent', (r: Room) => r.guestLink.silence()],
] as const) {
  test(`no number of the countdown stays on screen while the match waits for a guest ${how}`, async () => {
    const r = await countingDown();
    r.run(70);
    assert.equal(r.host.countdown, '2');
    goes(r);
    r.runUntil(() => r.host.netWaiting(), 'the host waits');
    assert.equal(r.host.countdown, '');
  });
}

test('an online replay leaves the countdowns out, and it lasts no longer than the config says', async () => {
  const r = await countingDown(3, { 'config/game.json': { physics: { timestep: 0.016 } } }); // (not a whole number of steps)
  assert.deepEqual(
    r.all((g) => g.countdown),
    ['3', '3'],
  );
  r.run(250);
  r.host.togglePause();
  r.run(30);
  r.host.togglePause();
  r.run(250);
  for (const g of [r.host, r.guest]) {
    assert.ok(g.world!.time > 1);
    assert.equal(g.recording!.steps, Math.round(g.world!.time / g.world!.dt));
  }
});

/** Fail if any screen shows the fight gone on from `time`. */
function assertStandStill(r: Room, time: number, when: string): void {
  for (const g of r.all((x) => x)) assert.ok(g.shown!.time < time + 0.2, `${when}: ${g.shown!.time - time}`);
}

/** Play 1.6 s, for the first 0.6 of which the guest's page stalls. `seen` is told the number of each frame. */
function playAsTheGuestStalls(r: Room, seen: (frame: number) => void): void {
  let frame = 0;
  const stalls = (when: number, player: number) => player === PLAYER_2 && when < 0.6;
  r.play(1.6, 60, 0.05, () => seen(frame++), { stands: stalls });
}

test("a guest whose page stalls as the match goes on, and a spectator who takes the host's world anew, stand still through the countdown too", async () => {
  const r = await countingDown(),
    watcher = await addWatcher(r);
  r.run(240);
  r.host.togglePause();
  r.run(20);
  const { time } = r.host.world!;
  playAsTheGuestStalls(r, (frame) => {
    if (frame === 7) r.host.togglePause(); // (as the guest's page has just stopped)
    if (frame === 70) watcher.online!.fight.hostTicks!.askForSnapshot();
    assertStandStill(r, time, `at ${frame + 1}`);
  });
  assert.equal(watcher.online!.fight.hostTicks!.resyncs, 1);
  assert.deepEqual(
    r.all((g) => g.countdown),
    ['2', '2', '2'],
  );
});
