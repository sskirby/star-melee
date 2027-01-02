// The host's ticks (src/online/host-ticks.ts) with more than two players: the host among several guests.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Foresight } from '../../../src/online/foresight.ts';
import { HostTicks } from '../../../src/online/host-ticks.ts';
import { packInput } from '../../../src/replay/packed-input.ts';
import { hashWorld, loadWorld, saveWorld } from '../../../src/sim/netstate.ts';
import { Fight } from '../../../src/sim/fight.ts';
import type { NetMessage } from '../../../src/online/protocol.ts';
import { calm, ships } from '../sim/arena.ts';
import { keys, THRUST, LEFT, FIRE, PAUSE, RESUME, untilItWaits } from './host-ticks.set-up.ts';
import { wire } from '../../support/helpers.ts';
import { HOST, PLAYER_1, PLAYER_2, playerNumber, type PlayerNumber, SPECTATOR } from '../../../src/config/players.ts';
const fight = (players: number) =>
  new Fight(
    calm,
    [2, 5, 7, 11].slice(0, players).map((i) => ships[i]),
    { seed: 7 },
  );

/** The host and its guests, with nothing lost and `way` frames on the way to or from each. A frame plays two ticks. */
function company(players: number, way: (guest: number) => number = () => 2) {
  let frame = 0;
  const mail = Array.from({ length: players }, () => [] as { at: number; from: number; m: NetMessage }[]);
  /** What the host sent to each guest, by kind. */
  const sent = mail.map(() => [] as string[]);
  const held = mail.map(() => keys());
  /** Players whose page stands still: they neither play nor say a word. */
  const still = new Set<number>();
  const sides = mail.map(
    (_, me) =>
      new HostTicks({
        world: fight(players),
        me: playerNumber(me),
        delayTicks: 8,
        hashEvery: 60,
        send: (m, to) => {
          const guests = to === undefined ? mail.keys() : [to];
          for (const p of me === HOST ? guests : [HOST])
            if (p !== me) {
              mail[p].push({ at: frame + way(me === HOST ? p : me), from: me, m: wire(m) });
              if (me === HOST) sent[p].push(m.type);
            }
        },
      }),
  );
  const play = (seconds: number) => {
    for (let f = 0; f < seconds * 60; f++, frame++)
      sides.forEach((side, me) => {
        if (still.has(me)) return;
        const due = mail[me].filter((letter) => letter.at <= frame);
        mail[me] = mail[me].filter((letter) => letter.at > frame);
        for (const { m, from } of due) side.receive(m, playerNumber(from));
        for (let i = 0; i < 2; i++) side.advance(held[me]);
        while (me !== HOST && side.backlog > 16) side.advance(held[me]); // it catches up, as in OnlineSession.step
        side.flush();
      });
  };
  /** Every tick's keys, as the host played them. */
  const played: number[][] = [];
  sides[0].onTick = (_t, ...all) => played.push(all);
  return { host: sides[0], sides, held, still, play, played, sent, mail };
}
/** Whether a guest's fight has gone as the host's, up to where the guest is. */
function sameAsHost(host: HostTicks, guest: HostTicks) {
  const behind = guest.tick;
  while (guest.tick < host.tick) {
    // (all it lacks is on the way)
    host.guests[guest.me - 1].owesAck = true;
    const send = host.send;
    host.send = (m, to) => {
      if (to === guest.me) guest.receive(wire(m));
    };
    host.flush();
    host.send = send;
    while (guest.backlog) assert.ok(guest.advance(keys()));
  }
  assert.ok(guest.tick > behind || guest.tick === host.tick);
  assert.equal(hashWorld(guest.world), hashWorld(host.world));
}

for (const players of [2, 3, 4])
  test(`a match of ${players}: everybody's keys steer their own ship, on every screen`, () => {
    const { host, sides, held, play, played } = company(players);
    sides.forEach((_, p) => {
      held[p] = keys(p % 2 ? { left: true } : { thrust: true, right: p > 1 });
    });
    play(3);
    assert.deepEqual(played.at(-1), held.map(packInput));
    for (const guest of sides.slice(1)) {
      assert.ok(host.tick - guest.tick < 20, `player ${guest.me + 1} is ${host.tick - guest.tick} ticks behind`);
      assert.equal(guest.resyncs, 0);
      sameAsHost(host, guest);
    }
  });

test('the match begins once every guest is in it', () => {
  const { host, still, play } = company(3);
  still.add(2);
  play(1);
  assert.equal(host.tick, 0);
  still.clear();
  play(1);
  assert.ok(host.tick > 80);
});

test('the match does not wait for a guest who gives up before it begins', () => {
  const { host, still, play } = company(3);
  still.add(2);
  play(1);
  host.cover(playerNumber(2));
  play(1);
  assert.ok(host.tick > 80);
});

test('the others play on while a guest is silent, and its ship lets go of its keys after a second', () => {
  const { host, sides, held, still, play, played } = company(3);
  held[2] = keys({ thrust: true, left: true });
  play(2);
  still.add(2);
  const from = host.tick;
  play(3);
  assert.ok(host.tick - from > 350, `${host.tick - from} ticks in 3 seconds`);
  assert.ok(host.tick - sides[1].tick < 20, 'the other guest keeps up');
  const [soon, later] = [from + 60, from + 200].map((t) => played[t][2]);
  assert.deepEqual([soon, later], [THRUST | LEFT, 0]);
  // It is back: it catches up on what it missed, and its keys count again.
  still.clear();
  play(4);
  assert.equal(played.at(-1)![2], THRUST | LEFT);
  sameAsHost(host, sides[2]);
});

test('with every guest silent, the host waits', () => {
  const { host, still, play } = company(3);
  play(2);
  still.add(1).add(2);
  const from = host.tick;
  play(5);
  assert.ok(host.tick - from < 200, `${host.tick - from} ticks`);
  still.delete(1);
  play(1);
  assert.ok(host.tick - from > 200, 'one of them is enough');
});

/** A match of three, one of whose guests, thrusting, fell silent 9.5 seconds ago. `left`: who the host has left behind. */
function silentGuest() {
  const match = company(3),
    { host, held, still, play } = match;
  held[2] = keys({ thrust: true });
  play(1);
  const left: number[] = [];
  host.onLeftBehind = (p) => left.push(p);
  still.add(2);
  play(9.5);
  return { ...match, left };
}
/** ...until the host left it behind. `sent[2]` has what it was sent since. */
function leftBehind() {
  const match = silentGuest(),
    { sent, play } = match;
  play(1);
  sent[2].length = 0;
  play(1);
  return match;
}
/** ...and then it was heard from after all. */
function heardFromAgain() {
  const match = leftBehind(),
    { host, play } = match;
  const { tick } = host;
  host.receive(
    {
      type: 'in',
      w: host.seed,
      t: host.guests[1].theirsTo,
      b: Array(host.tick - host.guests[1].theirsTo + 100).fill(THRUST),
      at: tick,
      ack: tick,
    },
    playerNumber(2),
  );
  host.receive({ type: 'resync' }, playerNumber(2));
  host.guestLooksAway(2);
  play(0.5);
  return { ...match, tick };
}
/** ...and joined again, with the world as it was by then, and played for two seconds. `from`: the host's tick as it joined. */
function joinedAgain() {
  const match = heardFromAgain(),
    { host, sides, still, play, mail } = match;
  const back = (sides[2] = new HostTicks({
    world: fight(3),
    me: playerNumber(2),
    delayTicks: 8,
    hashEvery: 60,
    send: sides[2].send,
  }));
  mail[2].length = 0;
  loadWorld(back.world, wire(saveWorld(host.world)));
  back.startAt(host.tick, host.paused, host.pausedBy, host.goesAt);
  host.rejoin(playerNumber(2));
  still.clear();
  const from = host.tick;
  play(2);
  return { ...match, back, from };
}

test('a guest is left behind once it is ten seconds behind, and not before', () => {
  const { left, play } = silentGuest();
  assert.deepEqual(left, []);
  play(1);
  assert.deepEqual(left, [2]);
});

test('a guest left behind is sent no more ticks', () => {
  const { sent } = leftBehind();
  assert.deepEqual([...new Set(sent[2])], ['hash']); // (those go to everybody)
});

test('a guest left behind is not listened to', () => {
  const { host, played, sent, tick } = heardFromAgain();
  assert.deepEqual(
    [host.guests[1].theirsTo < tick, host.paused, played.at(-1)![2], sent[2].includes('snap')],
    [true, false, 0, false],
  );
});

test('a guest left behind who joins again plays on with the others, in step, and nobody waits for it', () => {
  const { host, played, back, from } = joinedAgain();
  assert.ok(host.tick - from > 230, `${host.tick - from} ticks`);
  assert.equal(played.at(-1)![2], THRUST);
  assert.equal(back.resyncs, 0);
  sameAsHost(host, back);
});

/** Every side has the match paused or not, and says that `by` was the last to press. */
const assertAllKnow = (sides: HostTicks[], paused: boolean, by: number) =>
  assert.deepEqual(
    sides.map((s) => [s.paused, s.pausedBy]),
    sides.map(() => [paused, by]),
  );

test('any player can pause for all, and everybody knows who it was', () => {
  const { host, sides, play } = company(4);
  play(1);
  sides[3].request = 'pause';
  play(0.5);
  assertAllKnow(sides, true, 3);
  sides[1].request = 'resume';
  play(0.5);
  assertAllKnow(sides, false, 1);
  host.guestLooksAway(2);
  play(0.5);
  assertAllKnow(sides, true, 2);
});

test("a guest whose fight has gone another way gets the host's world, and nobody else does", () => {
  const { host, sides, play, sent } = company(3);
  play(1);
  sides[2].world.ships[0].x += 0.001;
  play(2);
  assert.deepEqual(
    sides.map((s) => s.resyncs),
    [0, 0, 1],
  );
  assert.deepEqual([sent[1].includes('snap'), sent[2].filter((t) => t === 'snap').length], [false, 1]);
  sameAsHost(host, sides[2]);
});

test('a spectator is fed the keys of all four', () => {
  const { host, held, play } = company(4);
  held[3] = keys({ thrust: true });
  const watcher = new HostTicks({
    world: fight(4),
    me: SPECTATOR,
    delayTicks: 8,
    hashEvery: 60,
    send: () => assert.fail('it asked for something'),
  });
  watcher.startAt(0, false, -1, 0);
  host.onTick = (t, ...b) => watcher.receive({ type: 'feed', t, b });
  play(1);
  watcher.receive({ type: 'feed', t: host.tick, b: [0, 0, 0] }); // not whole ticks
  assert.equal(watcher.backlog, host.tick);
  while (watcher.backlog) assert.ok(watcher.advance(keys()));
  assert.equal(hashWorld(watcher.world), hashWorld(host.world));
});

/**
 * What this guest sees ahead of the host's word. `seen`: play on, frame by frame. Each tick that the host then says was
 * played is checked against what was guessed of it: `compared` counts them, until the guest's `onTick` is taken away.
 */
function foreseeing(me: HostTicks, play: (seconds: number) => void) {
  const ahead = new Foresight(me, fight(4), () => {});
  const places = (w: Fight) => w.ships.map((s) => [s.x, s.y, s.angle, s.energy]);
  const guesses = new Map<number, number[][]>();
  let compared = 0;
  me.onTick = (t) => {
    const guess = guesses.get(t);
    if (guess) {
      compared++;
      assert.deepEqual(places(me.world), guess, `tick ${t}`);
    }
  };
  const seen = (seconds: number) => {
    for (let f = 0; f < seconds * 60; f++) {
      ahead.check();
      play(1 / 60);
      ahead.step(1 / 60);
      guesses.set(ahead.tick, places(ahead.world));
    }
  };
  return { ahead, seen, compared: () => compared };
}

test("what a guest sees ahead of the host's word goes by the keys of all the others", () => {
  const { sides, held, play } = company(4, () => 5);
  held[1] = keys({ left: true });
  held[3] = keys({ thrust: true, right: true });
  play(1);
  const me = sides[2];
  const { ahead, seen, compared } = foreseeing(me, play);
  seen(0.2); // (it finds its pace)
  const { revisions } = ahead;
  seen(1);
  assert.ok(compared() > 40, `compared ${compared()}`);
  assert.ok(ahead.tick > me.tick, 'it is ahead');
  assert.equal(ahead.revisions, revisions);
  // Another guest does something else: seen once the host says so.
  me.onTick = undefined;
  held[3] = keys();
  seen(1);
  assert.ok(ahead.revisions > revisions);
});

/** The host of `players`, with guests who say what the test has them say: by default, each frame, that they are with it and hold these keys. */
function hosting(players: number) {
  const sent: { m: NetMessage; to?: number }[] = [],
    played: number[][] = [],
    ticks: number[] = [];
  const h = new HostTicks({
    world: fight(players),
    me: PLAYER_1,
    delayTicks: 4,
    hashEvery: 1e6,
    send: (m, to) => {
      sent.push({ m, to });
    },
  });
  h.onTick = (t, ...all) => {
    ticks.push(t);
    played.push(all);
  };
  const hear = (from: PlayerNumber, b: number[], at = h.tick) =>
    h.receive({ type: 'in', w: h.seed, t: h.guests[from - 1].theirsTo, b, at, ack: h.tick }, from);
  /** A guest's keys, all the same, for every tick up to the one the host plays next. */
  const upToNow = (from: PlayerNumber, bits: number) =>
    hear(from, Array(Math.max(0, h.tick + 1 - h.guests[from - 1].theirsTo)).fill(bits));
  const play = (ticks: number, each: () => void = () => upToNow(PLAYER_2, 0)) => {
    for (let i = 0; i < ticks; i++) {
      each();
      assert.ok(h.advance(keys()), `stuck at ${h.tick}`);
    }
  };
  for (let p = 1; p < players; p++) hear(playerNumber(p), [0]);
  return { h, sent, played, ticks, hear, upToNow, play };
}

for (const [how, pause] of [
  ['pauseNow', (h: HostTicks) => h.pauseNow()],
  ['pauseFor', (h: HostTicks) => h.pauseFor(playerNumber(2))],
] as const) {
  test(`the match can be paused (${how}) at the moment a guest is left behind, and no tick is played twice`, () => {
    const { h, ticks, play } = hosting(3);
    h.onLeftBehind = () => pause(h);
    play(1300);
    assert.equal(h.guests[1].covered, true);
    assert.equal(h.paused, true);
    assert.deepEqual(
      ticks,
      ticks.map((_, i) => i),
    );
  });
}

test('a guest whose page is out of sight is left behind in the end, and the match stays paused', () => {
  const { host, sides, still, play } = company(3);
  play(1);
  sides[2].pauseNow();
  still.add(2);
  let left = 0;
  host.onLeftBehind = () => left++;
  play(11);
  assert.deepEqual([left, host.paused, host.pausedBy, sides[1].paused], [1, true, 2, true]);
});

/** This guest's keys, all the same, come `late` ticks after the ticks they are for. */
function hearLate({ h, hear }: ReturnType<typeof hosting>, from: PlayerNumber, late: number, bits: number): void {
  const due = h.tick - late - h.guests[from - 1].theirsTo;
  if (due > 0) hear(from, Array(due).fill(bits), h.tick - 200);
}

test('a guest who is slow but does send its keys goes on holding them', () => {
  const match = hosting(3),
    { played, upToNow, play } = match;
  play(1000, () => {
    upToNow(PLAYER_2, 0);
    hearLate(match, playerNumber(2), 130, THRUST | FIRE);
  });
  assert.deepEqual([...new Set(played.slice(300).map((all) => all[2]))], [THRUST | FIRE]);
});

test('what a guest pressed or asked for over a second ago counts no more, but what it holds does', () => {
  const { h, played, hear, play } = hosting(3);
  play(500);
  hear(playerNumber(2), [FIRE, 0]); // (it all comes at once, in several messages)
  hear(playerNumber(2), [PAUSE, FIRE, 0]);
  hear(playerNumber(2), Array(h.tick - h.guests[1].theirsTo).fill(LEFT));
  play(3);
  assert.deepEqual(
    played.slice(-3).map((all) => all[2]),
    [LEFT, LEFT, LEFT],
  );
  assert.equal(h.paused, false);
  play(60);
  hear(playerNumber(2), [LEFT | FIRE, LEFT | PAUSE]);
  play(1);
  assert.deepEqual([played.at(-1)![2], h.paused], [LEFT | FIRE | PAUSE, true], 'half a second is not too long');
  // An old wish to go on doesn't undo a newer pause.
  play(300);
  hear(playerNumber(2), [RESUME, ...Array(h.tick - h.guests[1].theirsTo - 1).fill(0)]);
  play(2);
  assert.equal(h.paused, true);
});

test('a guest on a very slow link can still pause, and is never left behind for that', () => {
  // Only the third player's messages take 1.2 seconds each way, with nothing lost.
  const { host, sides, held, play, played } = company(3, (p) => (p === 2 ? 72 : 2));
  host.onLeftBehind = () => assert.fail('left behind');
  held[2] = keys({ thrust: true });
  play(60);
  assert.ok(host.tick > 6900, `only ${host.tick} ticks`);
  assert.ok(host.tick - sides[2].tick < 200, `${host.tick - sides[2].tick} ticks behind`);
  assert.deepEqual([...new Set(played.slice(-600).map((all) => all[2]))], [THRUST]);
  sides[2].request = 'pause';
  play(4);
  assert.deepEqual([host.paused, host.pausedBy], [true, 2]);
});

/**
 * This guest is back: it says each time how far it has got, until it has all the ticks, or has been ten times round.
 * Returns the tick it has got to.
 */
function takeItAll(h: HostTicks, guest: PlayerNumber, sent: { m: NetMessage; to?: number }[]): number {
  let fed = 0,
    rounds = 0;
  while (fed < h.tick && ++rounds < 10) {
    sent.length = 0;
    h.receive({ type: 'in', w: h.seed, t: h.guests[guest - 1].theirsTo, b: [0], at: fed, ack: fed }, guest);
    h.flush();
    const { m } = sent.find(({ m, to }) => m.type === 'ticks' && to === guest)!;
    if (m.type === 'ticks' && m.t <= fed) fed = m.t + m.b.length / h.world.ships.length;
  }
  return fed;
}

test('a guest far behind is sent little at a time, seldom while it is silent, and gets it all once it is back', () => {
  const { h, sent, upToNow, play } = hosting(4);
  play(1100, () => {
    upToNow(PLAYER_2, 0);
    upToNow(playerNumber(3), 0);
    h.flush();
  });
  const mine = () => sent.filter(({ m, to }) => m.type === 'ticks' && to === 2);
  sent.length = 0;
  for (let i = 0; i < 60; i++) h.flush(); // the match is over, say: nobody plays any more
  assert.ok(mine().length >= 2 && mine().length <= 6, `sent ${mine().length} times in a second`);
  assert.ok(Math.max(...sent.map(({ m }) => JSON.stringify(m).length)) < 6000);
  const fed = takeItAll(h, playerNumber(2), sent);
  assert.equal(fed, h.tick);
});

test("the host's pause as its page is back comes after the keys of every guest, but does not wait for one who leaves", () => {
  for (const leaves of [false, true]) {
    const { h, hear, upToNow, play } = hosting(3);
    play(10);
    upToNow(playerNumber(2), 0);
    hear(playerNumber(2), Array(50).fill(0));
    h.pauseAgain();
    if (leaves) h.cover(playerNumber(2));
    const from = h.tick;
    while (!h.paused) play(1);
    assert.equal(h.tick - from, leaves ? 1 : 52);
  }
});

test('the match can be paused for a guest who has left, or leaves with that very tick', () => {
  const late = hosting(3);
  late.play(1199);
  assert.equal(late.h.guests[1].covered, false);
  late.h.pauseFor(playerNumber(2));
  assert.deepEqual([late.h.guests[1].covered, late.h.paused, late.h.pausedBy], [true, true, 2]);
  const { h, play } = hosting(3);
  play(10);
  h.cover(playerNumber(2));
  h.pauseFor(playerNumber(2));
  assert.deepEqual([h.paused, h.pausedBy], [true, 2]);
});

test('nobody waits for the first word of a guest who is back, nor plays what it had scheduled before', () => {
  const { h, played, hear, play } = hosting(3);
  play(10);
  hear(playerNumber(2), Array(100).fill(THRUST));
  h.rejoin(playerNumber(2));
  play(20);
  assert.equal(played.at(-1)![2], 0);
});

test('a host that waits asks every guest for a word', () => {
  const { h, sent, hear, play } = hosting(3);
  play(100);
  hear(PLAYER_2, []);
  hear(playerNumber(2), []); // they have it all...
  untilItWaits(h); // ...and go silent
  for (const g of h.guests) g.acked = h.tick;
  sent.length = 0;
  assert.equal(h.advance(keys()), false);
  h.flush();
  assert.deepEqual(
    sent.map(({ to }) => to),
    [1, 2],
  );
});

test('ticks without keys are counted for the guest who fares worst', () => {
  const { h, upToNow, play } = hosting(3);
  play(100, () => upToNow(PLAYER_2, 0));
  assert.deepEqual(
    h.guests.map((g) => g.lateTicks),
    [0, 99],
  );
  assert.equal(h.lateTicks, 99);
});

test('in a duel the guest holds its keys however long nothing new comes, and is never left behind', () => {
  const { h, played, hear, play } = hosting(2);
  play(1);
  hear(PLAYER_2, [THRUST]);
  play(300, () => hear(PLAYER_2, []));
  assert.equal(played.at(-1)![1], THRUST);
  h.onLeftBehind = () => assert.fail('left behind');
  const from = h.tick;
  hear(PLAYER_2, Array(2000).fill(0), from); // far ahead, and then silence
  untilItWaits(h);
  assert.equal(h.tick - from, 1199);
  assert.equal(h.guests[0].covered, false);
});
