// The computer wingman that flies for a lost guest in a gauntlet for two online (src/online/online-gauntlet.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../telemetry/fakes/reports.ts'; // (first: see there)
import { browser, room, wait, Room, type RoomLink } from './room.ts';
import { backAgain, resume, tickUntil, addWatcher, bothTakeFirst } from './online-room.ts';
import type { NetMessage } from '../../../src/online/protocol.ts';
import {
  run,
  win,
  same,
  inStep,
  aceBeaten,
  anyPressed,
  countedDown,
  finishAlone,
  odd,
  watchedRun,
} from './online-gauntlet.set-up.ts';
import { assertSays } from '../../support/says.ts';
import { PLAYER_1 } from '../../../src/config/players.ts';

const names = (r: Room) => [r.host.flyers.names[1], r.watchers[0].flyers.names[1]];

/** A run with a spectator, whose guest is lost. */
async function guestLost(): Promise<Room> {
  const r = await watchedRun();
  r.hostLink.drop();
  r.settle();
  return r;
}
/** ...and the host carried on. */
async function carriedOn(): Promise<Room> {
  const r = await guestLost();
  r.host.online!.gauntlet.carryOn();
  return r;
}
/** ...and won the fight, the computer's ship all but lost. */
async function wingmanBetween(): Promise<Room> {
  const r = await carriedOn();
  win(r, 9, 1);
  return r;
}
/** ...and picked, so the next fight is under way. */
async function wingmanNextFight(): Promise<Room> {
  const r = await wingmanBetween();
  r.host.coop.choose(PLAYER_1, 0);
  r.settle();
  r.run(60);
  return r;
}
/** ...and the guest returned. */
async function returned() {
  const r = await wingmanNextFight();
  const back = await backAgain(r);
  return { r, back };
}

test('a host is offered a computer wingman once its guest is lost, not before', async () => {
  const r = await watchedRun();
  assert.equal(r.host.online!.gauntlet.mayCarryOn, false);
  r.hostLink.drop();
  r.settle();
  assert.deepEqual(
    [r.host.online!.gauntlet.mayCarryOn, r.host.online!.mayStopWaiting, r.watchers[0].online!.guestLost],
    [true, true, true],
  );
});

test("the fight goes on with the computer flying the lost guest's ship, and nobody waited for", async () => {
  const r = await carriedOn(),
    session = r.host.online!,
    { tick } = session.fight.hostTicks!;
  r.run(120);
  assert.ok(session.fight.hostTicks!.tick > tick + 200);
  assert.ok(anyPressed(session.fight.hostTicks!.inputs[1]));
  assert.deepEqual([session.gauntlet.mayCarryOn, session.mayStopWaiting, r.host.netWaiting()], [false, false, false]);
});

test("every screen names the computer wingman in the lost guest's place", async () => {
  const r = await carriedOn();
  r.run(120);
  assert.deepEqual([...names(r), r.watchers[0].online!.guestLost], ['Computer wingman', 'Computer wingman', false]);
});

test('the computers that fly along keep their names when one flies for the lost guest', async () => {
  const r = await guestLost();
  r.host.flyers = { ...r.host.flyers, names: ['Ann', 'Bo', 'Computer 1', 'Computer 2'] };
  r.host.online!.gauntlet.carryOn();
  assert.deepEqual(r.host.flyers.names.slice(1), ['Computer wingman', 'Computer 1', 'Computer 2']);
});

test('the computer wingman picks for itself, and spectators see what it picked', async () => {
  const r = await wingmanBetween(),
    { picked } = r.host.coop.run!;
  assert.equal(typeof picked[1], 'number');
  assert.deepEqual(r.watchers[0].coop.run!.picked, picked);
});

test('a run flown with the computer goes into the next fight, the same for a spectator', async () => {
  const r = await wingmanNextFight();
  assert.deepEqual([r.host.state, r.watchers[0].flyers.names[1]], ['playing', 'Computer wingman']);
  same(
    [r.host, r.watchers[0]].map((g) => g.coop.run!.runs.map((o) => o.repairs)),
    'run',
  );
});

test('a computer wingman with next to no crew left has repairs', async () => {
  const r = await wingmanNextFight();
  assert.equal(r.host.coop.run!.runs[1].repairs, 1);
});

test('one person with a computer wingman is one person, so on Auto the ships have no markers', async () => {
  const r = await wingmanNextFight();
  assert.deepEqual(
    [r.host, r.watchers[0]].map((g) => g.severalFly),
    [false, false],
  );
});

test('two people fly again once the guest is back from the computer', async () => {
  const { r } = await returned();
  assert.equal(r.host.severalFly, true);
});

test('a guest who returns takes their ship back from the computer, with the match paused', async () => {
  const { r } = await returned(),
    session = r.host.online!;
  assert.deepEqual([session.gauntlet.covered, session.fight.hostTicks!.paused, ...names(r)], [false, true, '', '']);
});

/** ...and resumed, turning left, for a second. */
async function flyingAgain() {
  const match = await returned(),
    { r, back } = match;
  resume(back);
  back.held = { ...back.held, left: true };
  r.run(60);
  return match;
}
/** ...and was lost once more, and the computer flew on to the screen between two fights. */
async function backAfterSecondLoss() {
  const { r } = await flyingAgain();
  r.hostLink.drop();
  r.host.online!.gauntlet.carryOn();
  win(r, 9, 9);
  const again = await backAgain(r);
  return { r, again };
}

test("a returned guest's own keys fly their ship again", async () => {
  const { r } = await flyingAgain(),
    { hostTicks } = r.host.online!.fight;
  inStep(r);
  assert.equal(hostTicks!.inputs[1].get(hostTicks!.tick - 1), 2);
});

test('a guest lost once more can be flown for again', async () => {
  const { r } = await flyingAgain();
  r.hostLink.drop();
  assert.equal(r.host.online!.gauntlet.mayCarryOn, true);
});

test('a guest back between two fights picks for themselves, whatever the computer picked', async () => {
  const { r, again } = await backAfterSecondLoss();
  assert.deepEqual(
    [again.state, r.host.coop.run!.picked, again.coop.run!.picked],
    ['between', [null, null], [null, null]],
  );
});

test('a run that the computer flew twice goes on in step, with nothing out of turn', async () => {
  const { r } = await backAfterSecondLoss();
  bothTakeFirst(r);
  r.run(30);
  inStep(r);
  assert.deepEqual(odd(r), [[], [], []]);
});

test('a guest who is lost again on their way back leaves the computer flying', async () => {
  const r = await run(),
    session = r.host.online!;
  r.hostLink.drop();
  session.gauntlet.carryOn();
  r.rejoin(await browser());
  assert.equal(session.lostGuest, 'back');
  r.hostLink.drop();
  const { tick } = session.fight.hostTicks!;
  r.host.tick(1 / 60);
  assert.deepEqual(
    [session.lostGuest, session.gauntlet.covered, session.fight.hostTicks!.tick > tick],
    ['lost', true, true],
  );
  await backAgain(r);
  assert.equal(session.gauntlet.covered, false);
});

/** A run whose guest was lost between two fights, flown on with the computer into the next fight. */
async function flownOn() {
  const r = await run(),
    { host } = r;
  win(r, 9, 9);
  r.hostLink.drop();
  host.online!.gauntlet.carryOn();
  host.coop.choose(PLAYER_1, 0);
  return r;
}

test('a run flown on with the computer ends as any other', async () => {
  const { host } = await flownOn();
  assert.equal(host.state, 'playing');
  finishAlone(host, 0, 0);
  assert.deepEqual(
    [host.state, host.goingOnline.stranded?.reason, host.online!.waiting, host.online!.gauntlet.mayCarryOn],
    ['over', 'Your partner lost the connection and did not come back.', true, false],
  );
  assert.deepEqual(
    host.coop.bestRuns.map((x) => x.won),
    [1],
  );
});

test('once a run flown on with the computer is over, the room is open again', async () => {
  const r = await flownOn();
  finishAlone(r.host, 0, 0);
  const next = await browser();
  r.join(next);
  r.settle();
  assert.equal(next.state, 'menu');
});

test('whoever watches a run lost with the computer wingman stays in the room', async () => {
  const r = await carriedOn(),
    [watcher] = r.watchers;
  win(r, 0, 0);
  assert.deepEqual([watcher.state, watcher.goingOnline.stranded], ['over', null]);
});

test('a guest who is just on their way back as the computer loses the run for them joins again, as a newcomer', async () => {
  const r = await run(),
    { host } = r;
  r.hostLink.drop();
  host.online!.gauntlet.carryOn();
  const half = await browser();
  r.rejoin(half);
  finishAlone(host, 0, 0);
  assert.deepEqual([host.state, host.online!.waiting, host.online!.lostGuest], ['over', true, null]);
  wait(1000);
  assert.equal(half.joining, 'TEST');
  r.join(half);
  r.settleTo(() => host.online!.sameGame.otherHasOurRules, "the guest has the host's config");
  r.ready();
  r.run(20);
  inStep(r);
});

for (const [when, between] of [
  ['in the middle of a fight', false],
  ['between two fights', true],
] as const) {
  /** A run whose guest left at this point. */
  const guestLeft = async () => {
    const r = await run();
    if (between) win(r, 9, 9);
    r.guest.goingOnline.leave();
    r.settle();
    return r;
  };

  test(`a guest who leaves a run ${when} leaves the host the choice too`, async () => {
    const { host } = await guestLeft();
    assert.deepEqual(
      [host.online!.guestSeat.kept!.whyQuit, host.online!.gauntlet.mayCarryOn, host.goingOnline.stranded],
      ['Your partner left the game.', true, null],
    );
  });

  test(`a host whose guest left a run ${when} can end it, and the room is open again`, async () => {
    const { host } = await guestLeft();
    host.online!.stopWaiting();
    assert.deepEqual([host.online!.waiting, host.state], [true, 'menu']);
  });
}

test('the host can carry on when nobody can join with the room code any more', async () => {
  const r = await run();
  r.hostLink.broker = 'gone';
  r.hostLink.drop();
  assertSays(r.host.online!.guestSeat.noWayBack, 'nobody can join');
  r.host.online!.gauntlet.carryOn();
  r.host.tick(1 / 60);
  assert.deepEqual([r.host.state, r.host.online!.gauntlet.covered], ['playing', true]);
});

test('the host can carry on when the guest had only gone quiet', async () => {
  const r = await run(),
    { host } = r;
  r.guestLink.loses = () => true;
  tickUntil(
    host,
    () => host.online!.gauntlet.mayCarryOn,
    'the host may carry on',
    () => r.settle(),
  );
  host.online!.gauntlet.carryOn();
  const { tick } = host.online!.fight.hostTicks!;
  host.tick(0.1);
  assert.deepEqual([host.online!.lostGuest, host.online!.fight.hostTicks!.tick > tick], ['lost', true]);
});

test('someone who comes to watch while the computer flies for the guest sees that', async () => {
  const r = await run();
  r.hostLink.drop();
  r.host.online!.gauntlet.carryOn();
  r.guest = r.host; // (nobody is there)
  const fan = await addWatcher(r);
  assert.deepEqual([fan.state, fan.online!.guestLost, fan.flyers.names[1]], ['playing', false, 'Computer wingman']);
});

test('the computer wingman picks twice after an ace', async () => {
  const r = await aceBeaten();
  r.hostLink.drop();
  r.host.online!.gauntlet.carryOn();
  r.host.coop.choose(PLAYER_1, 0);
  r.settle();
  assert.equal(r.host.coop.run!.picksLeft, 1);
  r.host.coop.choose(PLAYER_1, 0);
  r.settle();
  assert.deepEqual([r.host.state, r.host.coop.run!.runs.map((o) => o.picks.length)], ['playing', [3 + 1, 3 + 1]]);
});

test('nobody is offered a computer wingman in a duel', async () => {
  const r = await room();
  r.hostLink.token = r.guestLink.token = 'secret';
  r.ready();
  r.run(20);
  r.hostLink.drop();
  assert.equal(r.host.online!.gauntlet.mayCarryOn, false);
});

/** The types of the messages that this end sends from now on. */
function sentBy(link: RoomLink): NetMessage['type'][] {
  const said: NetMessage['type'][] = [];
  link.loses = (m) => {
    said.push(m.type);
    return false;
  };
  return said;
}

test('nobody is offered a computer wingman while the other player only takes a moment', async () => {
  const r = await run();
  assert.deepEqual(
    r.all((g) => g.online!.gauntlet.mayCarryOn),
    [false, false],
  );
  wait(1);
  const said = sentBy(r.hostLink);
  r.host.online!.gauntlet.carryOn();
  assert.deepEqual([r.host.online!.gauntlet.covered, said], [false, []]);
});

test('a host who carries on alone gets the countdown they had set, and so do those who watch', async () => {
  const r = await countedDown();
  await addWatcher(r);
  r.run(30);
  r.guestLink.drop();
  r.run(30);
  const { time } = r.host.world!;
  assert.ok(time > 0);
  r.host.online!.gauntlet.carryOn();
  r.run(80);
  assert.deepEqual(
    [r.host, r.watchers[0]].map((g) => [g.countdown, g.world!.time]),
    [
      ['1', time],
      ['1', time],
    ],
  );
  r.run(70);
  assert.ok(r.host.world!.time > time && r.watchers[0].world!.time > time);
});
