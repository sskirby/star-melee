// An online match that stands still, as the screens show it (screens.test.ts): waiting for the other player, stopping
// the wait, the box to leave from, and the Leave in the status line.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { BareGame } from '../support/bare-game.ts';
import { pressBack } from '../../unit/support/fakes/page.ts';
import {
  hosting,
  joined,
  type Hosting,
  type Joined,
  dueling,
  SEATS,
  justPaused,
  alone,
  filled,
  byTouch,
} from './screens.set-up.ts';

/** A host who reads How to play in a pause. */
async function readingInPause() {
  const m = await dueling(hosting);
  m.p.press('Escape');
  m.r.run(20);
  m.p.game.openSidePage('howToPlay');
  return m;
}

/** The same once the guest has not been heard from for a while. */
async function guestSilentInPause() {
  const m = await readingInPause();
  alone(m.p, 3.5);
  silentFor(m.p, 5);
  return m;
}

test('a pause with both there shows no wait over How to play', async () => {
  assert.equal((await readingInPause()).p.shows('net-wait'), false);
});

test('who reads How to play in a pause is told that the other has gone silent, and how long is left', async () => {
  const { p } = await guestSilentInPause(),
    waiting = p.text('net-wait');
  assert.equal(p.shows('how-to-play'), true);
  assert.ok(waiting.startsWith('Waiting for opponent'), waiting);
  assert.match(p.text('net-wait-left'), /^Ending in \d/);
});

/** Hold the status line's Leave for so many seconds. */
function holdingLeave(p: BareGame, seconds: number): void {
  p.game.holdButton('hangUp');
  p.game.holdOn(seconds);
  p.tick();
}

for (const [who, sit] of SEATS) {
  test(`in a fight, the ${who}'s Leave in the status line has to be held`, async () => {
    const { p } = await dueling<Hosting | Joined>(sit);
    assert.equal(p.text('btn-leave'), 'Leave (hold)');
  });
}

test("holding the status line's Leave through a fight ends the match", async () => {
  const { p } = await dueling(hosting);
  holdingLeave(p, 1.1);
  assert.equal(p.game.online, null);
});

test("letting go of the status line's Leave early stays in the match", async () => {
  const { p } = await dueling(hosting);
  holdingLeave(p, 0.4);
  p.game.releaseButton('hangUp');
  p.game.holdOn(1.1);
  assert.ok(p.game.online);
});

test("in a paused fight, holding the status line's Leave ends the match too", async () => {
  const { p } = await justPaused();
  holdingLeave(p, 1.1);
  assert.equal(p.game.online, null);
});

test('before the fight, Leave in the status line takes only a click', async () => {
  const { p } = await hosting();
  assert.equal(p.text('btn-leave'), 'Leave');
});

test('over How to play, stopping the wait is by the mouse, as Esc goes back, and by Esc once it is closed', async () => {
  const { p } = await guestSilentInPause();
  assert.equal(p.text('btn-stop-waiting'), 'Stop waiting (hold)');
  p.press('Escape');
  assert.equal(p.text('btn-stop-waiting'), 'Stop waiting (hold Esc)');
});

/** A host's duel that has stood still for this long. The guest is still heard from. */
async function stalled(seconds: number) {
  const m = await dueling(hosting);
  alone(m.p, seconds);
  return m;
}

/** The guest was last heard from this long ago. */
function silentFor(p: BareGame, seconds: number): void {
  p.game.online!.other.heard = performance.now() - seconds * 1000;
  p.tick();
}

/** A host who has not heard from the guest for five seconds: the end is being counted down. */
async function endingSoon() {
  const m = await stalled(3.5);
  silentFor(m.p, 5);
  return m;
}

/** The same with Esc held for a moment. */
async function holdingEsc() {
  const m = await endingSoon();
  m.p.down('Escape');
  alone(m.p, 0.4);
  return m;
}

/** The same once Esc has been held long enough to stop the wait. */
async function stoppedWaiting() {
  const m = await endingSoon();
  m.p.down('Escape');
  alone(m.p, 1.1);
  return m;
}

test('a match whose guest has gone silent says that it waits, but a hiccup is not read out', async () => {
  const { p } = await stalled(1.5);
  assert.equal(p.text('net-wait'), 'Waiting for opponent...');
  p.assertNeverSays('announcer', 'Waiting');
});

// (A guest who switched tab, say.)
test('a stall that lasts, with the guest still heard from, offers to stop waiting but counts nothing down', async () => {
  const { p } = await stalled(3.5);
  assert.equal(p.shows('btn-stop-waiting'), true);
  assert.equal(p.shows('net-wait-left'), false);
});

test('a stall that lasts is read out', async () => {
  assert.equal((await stalled(3.5)).p.text('announcer'), 'Waiting for opponent...');
});

test("a guest who is not heard from is counted down on the host's screen", async () => {
  const { p } = await stalled(3.5);
  silentFor(p, 4.5);
  assert.equal(p.text('net-wait-left'), 'Ending the match in 6');
  silentFor(p, 7.5);
  assert.equal(p.text('net-wait-left'), 'Ending the match in 3');
});

test('a screen reader hears that the match ends if the silence lasts', async () => {
  const { p } = await stalled(3.5);
  silentFor(p, 4.5);
  assert.equal(p.text('announcer'), 'Waiting for opponent...The match ends if this takes too long.');
});

test('while the end is counted down, the button says that holding Esc stops the wait', async () => {
  assert.equal((await endingSoon()).p.text('btn-stop-waiting'), 'Stop waiting (hold Esc)');
});

test('Esc held fills the button, and is not taken for a tap yet', async () => {
  const { p } = await holdingEsc();
  assert.ok(filled(p, 'btn-stop-waiting'));
  assert.equal(p.game.waitMenu, false);
});

test('a tap of Esc opens the box to leave from, and another closes it, without stopping the wait', async () => {
  const { p } = await holdingEsc();
  p.up('Escape');
  alone(p, 0.1);
  assert.equal(p.game.waitMenu, true);
  p.press('Escape');
  alone(p, 0.1);
  assert.equal(p.game.waitMenu, false);
});

/** The guest is heard from again, for one frame, and then the match stands still once more. */
function flickerBack(p: BareGame): void {
  const { pace } = p.game.online!.fight;
  pace.stalled = 0;
  p.tick();
  pace.stalled = 5;
}

test("a hold of Esc that the guest's return cuts short does nothing", async () => {
  const { p } = await holdingEsc();
  flickerBack(p);
  alone(p, 1.5);
  p.up('Escape');
  alone(p, 0.1);
  assert.deepEqual([p.game.waitMenu, p.game.state], [false, 'playing']);
});

test("holding Esc stops the wait, and the host's room stays open", async () => {
  const { p } = await stoppedWaiting(),
    status = p.text('online-status');
  assert.ok(status.startsWith('You stopped waiting for your opponent. Your room is still open'), status);
});

test('Esc still held after the wait was stopped leaves the room as it is', async () => {
  const { p } = await stoppedWaiting();
  alone(p, 1.5);
  p.up('Escape');
  p.tick();
  assert.equal(p.shows('room-code'), true);
  assert.equal(p.shows('net-wait'), false);
});

test('the guest is told that the host stopped waiting for them', async () => {
  const { r } = await stoppedWaiting();
  r.settle();
  const { reason } = r.guest.goingOnline.stranded!;
  assert.ok(reason.includes('The host stopped waiting for you.'), reason);
});

/** A guest's duel that has stood still for a moment. */
async function waitingAsGuest() {
  const m = await dueling(joined);
  alone(m.p, 1.5);
  return m;
}

/** The same with the box to leave from open. */
async function leaveBox() {
  const m = await waitingAsGuest();
  m.p.press('Escape');
  return m;
}

test('a match that stands still says that it waits', async () => {
  assert.equal((await waitingAsGuest()).p.text('net-wait'), 'Waiting for opponent...');
});

test('Esc opens a box to leave from while the match stands still', async () => {
  const { p } = await leaveBox();
  assert.deepEqual(p.buttons('net-wait'), ['Keep waiting (Esc)', 'Leave online game']);
  p.assertSays('announcer', 'Keep waiting, or leave the online game?');
});

test('Esc closes that box, and opens it again', async () => {
  const { p } = await leaveBox();
  p.press('Escape');
  assert.equal(p.shows('btn-wait-leave'), false);
  p.press('Escape');
  assert.equal(p.shows('btn-wait-leave'), true);
});

test('the box closes by itself once the match goes on, and Esc has paused nothing', async () => {
  const { p, r } = await leaveBox();
  r.runUntil(() => !p.shows('btn-wait-leave'), 'the match goes on');
  assert.deepEqual([p.game.onlinePaused, p.game.online!.fight.hostTicks!.request], [false, null]);
});

test('after the box has closed by itself, Esc opens it again the next time the match stands still', async () => {
  const { p, r } = await leaveBox();
  r.runUntil(() => !p.shows('btn-wait-leave'), 'the match goes on');
  alone(p, 1.5);
  p.press('Escape');
  assert.equal(p.shows('btn-wait-leave'), true);
});

test('the keys pick "Leave online game" in that box, which goes to the menu', async () => {
  const { p } = await leaveBox();
  p.press('KeyS');
  p.press('Enter');
  assert.equal(p.shows('menu'), true);
  assert.equal(p.game.online, null);
});

test("Android's Back opens the box to leave from while the match stands still, and closes it again", async () => {
  const { p } = await waitingAsGuest();
  byTouch(p);
  for (const open of [true, false]) {
    assert.ok(pressBack());
    p.tick();
    assert.equal(p.game.waitMenu, open);
  }
});

test("Android's Back opens that box too for a host who may stop waiting, which takes a held Esc", async () => {
  const { p } = await dueling(hosting);
  alone(p, 20);
  byTouch(p);
  assert.equal(p.game.online!.mayStopWaiting, true);
  assert.ok(pressBack());
  p.tick();
  assert.equal(p.game.waitMenu, true);
});
