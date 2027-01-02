// A guest who plays a gauntlet for two on alone as the host is gone (src/online/online-gauntlet.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../telemetry/fakes/reports.ts'; // (first: see there)
import { browser, Room } from './room.ts';
import { goesOnAlone, tickUntil, bothTakeFirst } from './online-room.ts';
import { packInput } from '../../../src/replay/packed-input.ts';
import type { FakeGame } from './fakes/game.ts';
import { PROTOCOL_VERSION } from '../../../src/online/protocol.ts';
import { run, win, countedDown, finishAlone, tell } from './online-gauntlet.set-up.ts';
import { PLAYER_1, PLAYER_2 } from '../../../src/config/players.ts';

const HOST_GONE = {
  lost: (r: Room) => r.guestLink.drop(),
  left: (r: Room) => {
    r.host.goingOnline.leave();
    r.settle();
  },
  stopped: (r: Room) => {
    r.guestLink.loses = () => true;
    tickUntil(r.host, () => r.host.online!.mayStopWaiting, 'the host may stop waiting');
    r.host.online!.stopWaiting();
    r.settle();
  },
};

/** The keys that the recording of `g`'s fight took down for each step of what `play` does: [player 1's, player 2's]. */
function keysRecordedWhile(g: FakeGame, play: () => void): number[][] {
  const { recording } = g,
    { steps } = recording!;
  play();
  return Array.from({ length: recording!.steps - steps }, (_, i) =>
    [0, 1].map((ship) => packInput(recording!.at(steps + i, ship))),
  );
}
/** The keys of one who holds down thrust and nothing else, as a recording has them. */
const ONLY_THRUST = 1;

for (const [how, what, joining, returns] of [
  ['lost', 'is lost', 'TEST', true],
  ['left', 'left', null, undefined],
  ['stopped', 'stopped waiting', null, undefined],
] as const) {
  /** The guest of a run in its second fight, whose host is gone this way. `time`: how far the fight had got. */
  const hostGone = async () => {
    const r = await run(),
      { guest } = r;
    win(r, 9, 9);
    bothTakeFirst(r);
    r.run(30);
    const { time } = guest.world!;
    HOST_GONE[how](r);
    return { guest, session: guest.online!, time };
  };
  /** ...and who carried on alone. */
  const alone = async () => {
    const gone = await hostGone();
    gone.session.gauntlet.carryOn();
    return gone;
  };
  test(`a guest whose host ${what} is offered to play the run on alone`, async () => {
    const { guest, session } = await hostGone();
    assert.deepEqual(
      [guest.state, session.gauntlet.mayCarryOn, guest.joining, guest.goingOnline.stranded!.returns],
      ['stopped', true, joining, returns],
    );
  });

  test(`a guest whose host ${what} carries on with the fight from where it stood`, async () => {
    const { guest, time } = await alone();
    assert.deepEqual([guest.state, guest.goingOnline.stranded, guest.world!.time >= time], ['playing', null, true]);
  });

  test(`a guest whose host ${what} flies on alone, with the computer in the host's ship`, async () => {
    const { guest } = await alone();
    const { x } = guest.world!.ships[1];
    guest.held = { ...guest.held, thrust: true };
    const flown = keysRecordedWhile(guest, () => goesOnAlone(guest, 60));
    assert.notEqual(guest.world!.ships[1].x, x);
    assert.ok(
      flown.length > 100 && flown.some(([theirs]) => theirs) && flown.every(([, own]) => own === ONLY_THRUST),
      "the computer flies the host's ship, and the guest their own",
    );
    assert.deepEqual([guest.flyers.names[0], guest.playersHere()], ['Computer wingman', [1]]);
  });

  test(`a guest whose host ${what} can pause the run that they play alone`, async () => {
    const { guest } = await alone();
    guest.togglePause();
    assert.equal(guest.state, 'paused');
    guest.togglePause();
    assert.equal(guest.state, 'playing');
  });

  /** ...and who won the fight, with the computer still in the host's ship. */
  const wonAlone = async () => {
    const gone = await alone();
    goesOnAlone(gone.guest, 60);
    finishAlone(gone.guest, 9, 9);
    return gone;
  };

  test(`a guest whose host ${what} goes on to the next fight once they have picked`, async () => {
    const { guest } = await wonAlone();
    assert.deepEqual([guest.state, guest.coop.run!.won, typeof guest.coop.run!.picked[0]], ['between', 2, 'number']);
    guest.coop.choose(PLAYER_2, 0);
    assert.equal(guest.state, 'playing');
  });

  test(`a guest whose host ${what} has the computers fly the ships of the next fight too`, async () => {
    const { guest } = await wonAlone();
    guest.coop.choose(PLAYER_2, 0);
    const { world, online } = guest;
    assert.deepEqual(
      online!.gauntlet['pilots'].map((p) => p.world === world && p.ship),
      world!.ships,
    );
  });

  test(`a guest whose host ${what} reads that again at the end of the run played alone`, async () => {
    const { guest, session } = await hostGone(),
      { reason } = guest.goingOnline.stranded!;
    session.gauntlet.carryOn();
    finishAlone(guest, 0, 0);
    assert.equal(guest.goingOnline.stranded!.reason, reason);
  });

  test(`a guest whose host ${what} keeps the run they lose alone, and can leave`, async () => {
    const { guest, session } = await wonAlone();
    guest.coop.choose(PLAYER_2, 0);
    finishAlone(guest, 0, 0);
    assert.deepEqual(
      [guest.state, !!guest.goingOnline.stranded, session.gauntlet.mayCarryOn, guest.coop.bestRuns.map((x) => x.won)],
      ['over', true, false, [2]],
    );
    guest.goingOnline.leaveStranded();
    assert.deepEqual([guest.state, guest.online], ['menu', null]);
  });
}

test('a guest whose host is gone between two fights can play on alone too', async () => {
  const r = await run();
  win(r, 9, 9);
  r.guest.coop.choose(PLAYER_2, 0);
  r.settle();
  r.guestLink.drop();
  assert.deepEqual([r.guest.state, !!r.guest.goingOnline.stranded], ['between', true]);
  r.guest.online!.gauntlet.carryOn();
  assert.equal(r.guest.state, 'playing', 'both have settled');
});

/** Nothing more of the host's arrives, and the guest plays on until they may carry on alone. */
function hostGoesQuiet(r: Room): void {
  r.hostLink.loses = () => true;
  tickUntil(r.guest, () => r.guest.online!.gauntlet.mayCarryOn, 'the guest may carry on');
}

test('a guest whose host has only gone quiet can play on alone too', async () => {
  const r = await run(),
    { guest } = r;
  hostGoesQuiet(r);
  guest.online!.gauntlet.carryOn();
  r.settle();
  assert.deepEqual(
    [guest.state, guest.online!.gauntlet.alone, r.host.online!.guestSeat.kept!.whyQuit],
    ['playing', true, 'Your partner left the game.'],
  );
});

/** The guest of a run whose host has only gone quiet, for long enough that the guest carried on alone. `before`: what the host does first. */
async function quietHostLeft(before: (host: FakeGame) => void = () => {}) {
  const r = await run(),
    { guest } = r;
  before(r.host);
  r.settle();
  hostGoesQuiet(r);
  guest.online!.gauntlet.carryOn();
  return guest;
}

test('a guest who played on without a host gone quiet reads that the connection was lost', async () => {
  const guest = await quietHostLeft();
  finishAlone(guest, 0, 0);
  assert.ok(
    guest.goingOnline.stranded!.reason.startsWith('Lost the connection to '),
    guest.goingOnline.stranded!.reason,
  );
});

test("a guest who plays on alone no longer waits for the host's page to answer", async () => {
  const guest = await quietHostLeft();
  assert.equal(guest.netWaiting(), false);
});

test('a guest who plays on alone no longer hears that the host looks elsewhere', async () => {
  const guest = await quietHostLeft((host) => host.hide());
  assert.equal(guest.online!.theirAway, false);
});

const ROBBERS: [string, (host: FakeGame) => void][] = [
  ['is back with a newer game', (host) => tell(host, { type: 'hello', v: PROTOCOL_VERSION + 1, config: '' })],
  [
    'sends far too much',
    (host) => {
      for (let i = 0; i < 1000 && !host.goingOnline.stranded; i++) tell(host, { type: 'name', who: 1, name: `${i}` });
    },
  ],
];
for (const [what, says] of ROBBERS) {
  test(`a host the computer flies for is not robbed of the run by a guest who ${what}`, async () => {
    const r = await run(),
      { host } = r;
    win(r, 9, 9);
    r.hostLink.drop();
    host.online!.gauntlet.carryOn();
    r.rejoin(await browser());
    says(host);
    assert.deepEqual([host.state, host.online!.closed, host.online!.gauntlet.mayCarryOn], ['between', true, true]);
    host.online!.gauntlet.carryOn();
    host.coop.choose(PLAYER_1, 0);
    const { time } = host.world!;
    host.tick(0.1);
    assert.deepEqual(
      [host.state, host.flyers.names[1], host.world!.time > time],
      ['playing', 'Computer wingman', true],
    );
  });
}

test('a guest who carries on alone gets the countdown that the host had set, not their own', async () => {
  const r = await countedDown(),
    { guest } = r;
  r.hostLink.drop();
  guest.online!.gauntlet.carryOn();
  assert.equal(guest.countdown, '2', 'not its own');
});
