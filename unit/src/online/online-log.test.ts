// What the browsers in an online room tell the usage service of how it goes (src/online/online-log.ts), and that a game that is stuck is reported.
// How it is sent: unit/src/app/usage-sender.test.ts. That the service keeps it: unit/services/usage/cloudflare/worker.test.ts.
import '../../support/chance.ts';
import { clearReports, counted, errors } from '../telemetry/fakes/reports.ts'; // (first: see there)
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG_VERSION } from '../../../src/config/migrations.ts';
import { type NetMessage } from '../../../src/online/protocol.ts';
import { MOST_STEPS_AN_HOUR, OnlineLog, roleOf, type NotedStep } from '../../../src/online/online-log.ts';
import { ONLINE_STEP } from '../../../src/telemetry/usage-rows.ts';
import type { FakeGame } from './fakes/game.ts';
import { browser, meet, Room, room, wait, type RoomLink } from './room.ts';
import { newId } from '../../../src/maths/util.ts';
import { addWatcher } from './online-room.ts';
import { HOST, PLAYER_2, SPECTATOR } from '../../../src/config/players.ts';

beforeEach(clearReports);

/** Seconds that a fight stands still before it counts as stuck. */
const STUCK = 15;
const ROOM = newId();
const inShort = (steps: readonly NotedStep[]) =>
  steps.map((s) => (s.step_reason === 'not-applicable' ? s.step_name : `${s.step_name} (${s.step_reason})`));
const steps = (g: FakeGame) => inShort(g.steps);

/** A host whose room has an id, and a guest who has joined. */
async function joined(): Promise<Room> {
  const host = await browser();
  host.onlineLog.opens(ROOM);
  return meet(host, await browser());
}
/** What has been told so far is of no interest. */
const forgetSteps = (r: Room) =>
  r.all((g) => {
    g.steps = [];
  });
/** ...in the middle of a duel, and what was told before is forgotten. */
async function dueling(): Promise<Room> {
  const r = await joined();
  r.ready();
  r.run(10);
  forgetSteps(r);
  return r;
}
/** Seconds of play go by, with the pings. */
function play(r: Room, seconds: number): void {
  for (let i = 0; i < seconds; i++) {
    wait(1000);
    r.run(60);
  }
}
const onlyPings = (m: NetMessage) => m.type !== 'ping' && m.type !== 'pong';
/** The fight stands still for long enough to count as stuck, as nothing of it from the host arrives, and then goes on. */
function standStill(r: Room): void {
  r.hostLink.loses = onlyPings;
  play(r, STUCK + 2);
  r.hostLink.loses = () => false;
  play(r, 3);
}
/** The guest has a token, by which the host can keep their seat and know them again. */
function withToken(r: Room): void {
  r.guestLink.token = r.hostLink.token = 'token';
}
/** This end of a connection sends far more than any game would. */
function floods(link: RoomLink): void {
  for (let i = 0; i < 20_000; i++) link.send({ type: 'ping', ts: i });
}

/** A log on its own, and what it has told. */
function log() {
  const told: NotedStep[] = [];
  return { log: new OnlineLog((step) => told.push(step)), told };
}

test('a guest tells of the room by the id that the host gave it', async () => {
  const r = await joined();
  assert.equal(r.guest.onlineLog.room, ROOM);
});

test('that a guest joined is told once they hear the id of the room', () => {
  const { log: guest, told } = log();
  guest.setsOut();
  guest.note('guest', 'joined');
  assert.equal(told.length, 0);
  guest.isIn(ROOM);
  assert.deepEqual(
    told.map((s) => [s.step_name, s.shared_online_room_id]),
    [['joined', ROOM]],
  );
});

const NEVER_SAID: [string, (guest: OnlineLog) => void][] = [
  ['the host has an older copy, which says none', (g) => g.isIn(undefined)],
  ['the guest leaves before', (g) => g.note('guest', 'left')],
  [
    'the guest goes to another room',
    (g) => {
      g.setsOut();
      g.isIn(ROOM);
    },
  ],
  ['the guest opens a room of their own', (g) => g.opens(ROOM)],
];
for (const [why, goes] of NEVER_SAID)
  test(`that a guest joined is told without the room's id if ${why}`, () => {
    const { log: guest, told } = log();
    guest.setsOut();
    guest.note('guest', 'joined');
    goes(guest);
    assert.deepEqual([told[0].step_name, told[0].shared_online_room_id], ['joined', null]);
  });

test('a room that we never got into is not taken for the next one', () => {
  const { log: guest, told } = log();
  guest.setsOut();
  guest.note('guest', 'connecting-failed');
  guest.setsOut();
  guest.isIn(ROOM);
  assert.equal(told[0].shared_online_room_id, null);
});

const NO_IDS: [string, unknown][] = [
  ['a missing id', undefined],
  ['a number', 7],
  ['a phrase', 'a room of my own'],
  ['a very long text', 'x'.repeat(5000)],
  ['an id with text after it', `${ROOM} and more`],
  ['an id with text before it', `more than ${ROOM}`],
];
for (const [what, junk] of NO_IDS)
  test(`${what} from the host is not taken as a room id`, () => {
    const { log: guest } = log();
    guest.isIn(junk);
    assert.equal(guest.room, null);
  });

test('a room that is open again after a reload keeps its id', () => {
  const { log: host } = log();
  host.opens(ROOM);
  assert.equal(host.room, ROOM);
});

/** A game that went round in circles: 5 more steps than a page may tell of in an hour. */
function inCircles() {
  const l = log();
  for (let i = 0; i < MOST_STEPS_AN_HOUR + 5; i++) l.log.note('host', 'knock-failed');
  return l;
}

test('a game that goes round in circles does not tell of it for ever', () => {
  assert.equal(inCircles().told.length, MOST_STEPS_AN_HOUR);
});

test('a game that goes round in circles is an error, once', () => {
  inCircles();
  assert.deepEqual(
    errors.map((e) => e.fingerprint),
    [['online-steps-too-many']],
  );
});

test('a page that stays open for days tells of all its steps', (t) => {
  const { log: host, told } = log();
  let minutes = 0;
  t.mock.method(performance, 'now', () => minutes * 60_000);
  for (; minutes < 2 * MOST_STEPS_AN_HOUR; minutes++) host.note('host', 'match-began');
  assert.equal(told.length, 2 * MOST_STEPS_AN_HOUR);
  assert.equal(errors.length, 0);
});

test('an hour after too many steps it tells of them again, and their numbers show the gap', (t) => {
  const { log: host, told } = inCircles();
  const later = performance.now() + 3_600_000;
  t.mock.method(performance, 'now', () => later);
  host.note('host', 'left');
  assert.equal(told.at(-1)!.step_number_in_visit, MOST_STEPS_AN_HOUR + 5);
});

test("another browser's version is kept only if it can be one of ours", () => {
  const { log: host, told } = log(),
    id = 'a'.repeat(40);
  for (const release of [{ id }, { id: "Ann's copy" }, { id: `${id} and more` }, { id: 'my dev' }, null])
    host.note('host', 'versions-differ', { release });
  assert.deepEqual(
    told.map((s) => s.other_game_version),
    [id, 'unknown', 'unknown', 'unknown', 'unknown'],
  );
});

test('both sides tell of the same match', async () => {
  const r = await joined();
  r.ready();
  const [host, guest] = [r.host, r.guest].map(
    (g) => g.steps.find((s) => s.step_name === 'match-began')!.shared_online_match_id,
  );
  assert.ok(host);
  assert.equal(guest, host);
});

test("two versions that meet are told by both, each with the other's", async () => {
  const [host, guest] = [await browser(), await browser()],
    [older, newer] = ['a'.repeat(40), 'b'.repeat(40)];
  host.release = { id: older, at: 1 };
  guest.release = { id: newer, at: 2 };
  new Room(host, guest).settle();
  assert.deepEqual(
    [host, guest].map((g) =>
      g.steps.filter((s) => s.step_name === 'versions-differ').map((s) => [s.step_reason, s.other_game_version]),
    ),
    [[['own-copy-older', newer]], [['own-copy-newer', older]]],
  );
});

test('a guest who leaves says so, and the host that they did', async () => {
  const r = await dueling();
  r.guest.goingOnline.leave();
  r.settle();
  assert.deepEqual([steps(r.guest), steps(r.host)], [['left'], ['other-left (left-in-match)']]);
});

test('a connection that drops in a match is no goodbye', async () => {
  const r = await dueling();
  withToken(r);
  r.hostLink.drop();
  assert.deepEqual(
    [steps(r.guest), steps(r.host)],
    [['connection-lost (closed-in-match)', 'coming-back'], ['connection-lost (closed-in-match)']],
  );
});

test('a guest who says nothing any more is lost', async () => {
  const r = await dueling();
  r.guestLink.loses = () => true;
  r.pass(15);
  assert.equal(steps(r.host)[0], 'connection-lost (silent-in-match)');
});

test('a fight that stands still while both are there is an error on both sides', async () => {
  const r = await dueling();
  r.hostLink.loses = r.guestLink.loses = onlyPings;
  play(r, 25);
  assert.deepEqual([steps(r.host), steps(r.guest)], [['stuck (fight)'], ['stuck (fight)']]);
  assert.deepEqual(
    errors.map((e) => [e.err.message, e.tags.kind, e.fingerprint]),
    Array(2).fill([
      'An online fight stands still, though both players are connected',
      'stuck-fight',
      ['online-stuck-fight'],
    ]),
  );
});

test('a fight that goes on after all is told too', async () => {
  const r = await dueling();
  standStill(r);
  assert.deepEqual(steps(r.guest), ['stuck (fight)', 'unstuck (fight)']);
});

test('a fight that is stuck twice is one error', async () => {
  const r = await dueling();
  standStill(r);
  standStill(r);
  assert.equal(errors.filter((e) => e.tags.role === 'join').length, 1);
});

test('a fight that waits for a silent player is not stuck: their connection is bad', async () => {
  const r = await dueling();
  r.hostLink.loses = onlyPings; // (the guest would give up on a host who said nothing for as long as it takes)
  play(r, STUCK - 2);
  r.hostLink.loses = () => true;
  play(r, 5);
  assert.deepEqual([steps(r.guest), errors.filter((e) => e.tags.role === 'join')], [[], []]);
});

for (const [who, other] of [
  ['host', 'guest'],
  ['guest', 'host'],
] as const)
  test(`a ${who} who looked elsewhere for long and is back does not make the fight count as stuck`, async () => {
    const r = await dueling();
    r[who].hide();
    r.play(STUCK + 5, 60, 0.02);
    r[who].hide(false);
    r.play(3, 60, 0.05);
    assert.deepEqual([steps(r[other]), errors], [[], []]);
  });

/** A duel that a third person watches. */
async function watched(): Promise<Room> {
  const r = await joined();
  await addWatcher(r);
  r.ready();
  r.run(10);
  forgetSteps(r);
  return r;
}

test('a spectator does not take a fight that waits for a lost guest for stuck', async () => {
  const r = await watched();
  withToken(r);
  r.hostLink.drop();
  play(r, STUCK + 5);
  assert.deepEqual([steps(r.watchers[0]), errors], [[], []]);
});

test('a spectator does not take a fight that waits for a guest who looks elsewhere for stuck', async () => {
  const r = await watched();
  r.guest.hide();
  play(r, STUCK + 5);
  assert.deepEqual([steps(r.watchers[0]), errors], [[], []]);
});

/** A melee of three that has begun, and what was told before is forgotten. `hears`: whether the others hear what the third does. */
async function meleeOfThree({ hears = true } = {}): Promise<{ r: Room; third: RoomLink }> {
  const r = await joined(),
    third = r.watch(await browser(), { token: 'third' });
  r.settle();
  r.host.setMode('melee');
  r.settle();
  for (const g of r.all((g) => g)) g.online!.setReady();
  if (!hears) third.loses = onlyPings;
  r.settle();
  if (hears) r.run(10);
  forgetSteps(r);
  return { r, third };
}

test('a melee in which the computer takes over from a player never heard from is not stuck for the others', async () => {
  const { r } = await meleeOfThree({ hears: false });
  play(r, 25);
  assert.equal(r.host.seating.crowd[2].covered, true);
  assert.deepEqual([steps(r.host), steps(r.guest)], [[], []]);
});

const GONE: [string, (r: Room, third: RoomLink) => void, string][] = [
  ['leaves', (r) => r.watchers[0].goingOnline.leave(), 'other-left (left-in-match)'],
  ['closes the page', (r) => r.watchers[0].online!.close(true), 'other-left (page-closed-in-match)'],
  ['loses the connection', (_, third) => third.drop(), 'connection-lost (closed-in-match)'],
  [
    'falls silent',
    (r, third) => {
      third.loses = () => true;
      play(r, 40);
    },
    'connection-lost (silent-in-match)',
  ],
  ['sends far too much', (_, third) => floods(third), 'broke-down (flooded)'],
];
for (const [what, goes, told] of GONE)
  test(`a third player who ${what} is told by a melee's host as ${told}`, async () => {
    const { r, third } = await meleeOfThree();
    goes(r, third);
    r.settle();
    assert.deepEqual(steps(r.host), [told]);
  });

test("a melee's player who is back before the host noticed that they were lost tells that it goes on once they fly again", async () => {
  const { r, third } = await meleeOfThree(),
    back = await browser();
  third.loses = () => true; // their browser crashed
  r.watch(back, { token: 'third' });
  r.settle();
  third.drop();
  r.settle();
  assert.deepEqual(
    back.steps.filter((s) => s.step_name === 'match-went-on').map((s) => s.browser_role),
    ['spectator', 'guest'],
  );
});

test('a pause is not a fight that is stuck, however long', async () => {
  const r = await dueling();
  r.host.togglePause();
  play(r, 30);
  assert.equal(r.guest.onlinePaused, true);
  assert.deepEqual(errors, []);
});

test('a fight resumed while the other player looks elsewhere is not stuck', async () => {
  const r = await dueling();
  r.guest.hide();
  r.run(10);
  r.host.togglePause();
  play(r, 20);
  assert.deepEqual(errors, []);
});

/** Both are ready, but the host does not know that the guest has its config, so nothing begins. */
async function neverBegins(): Promise<Room> {
  const r = await room();
  for (const pick of r.host.picks) pick.ready = true;
  r.host.online!.other.helloCame({ type: 'hello', config: 'another', n: 0 });
  return r;
}

test('a match that does not begin though both are ready is an error', async () => {
  const r = await neverBegins();
  r.pass(STUCK + 2);
  assert.deepEqual(
    [steps(r.host).at(-1), errors.map((e) => [e.err.message, e.tags.kind])],
    ['stuck (start)', [['An online match does not begin, though both players are ready', 'stuck-start']]],
  );
});

test('a match that takes a moment to begin is not stuck', async () => {
  const r = await neverBegins();
  r.pass(STUCK - 2);
  assert.deepEqual(errors, []);
});

test('a match waits for a host who changes the config, for as long as they like', async () => {
  const r = await neverBegins();
  r.host.overlay = 'tweaks';
  r.pass(30);
  assert.deepEqual(errors, []);
});

test('a match that begins after all is told too', async () => {
  const r = await neverBegins();
  r.pass(STUCK + 2);
  r.host.picks[1].ready = false;
  r.pass(1);
  assert.deepEqual(steps(r.host).slice(-2), ['stuck (start)', 'unstuck (start)']);
});

const IN_ORDER: [string, (r: Room) => void][] = [
  [
    'only one player is ready',
    (r) => {
      r.host.picks[1].ready = false;
    },
  ],
  [
    'the guest is gone',
    (r) => {
      r.host.online!.waiting = true;
    },
  ],
  [
    'two versions of the game are in the room',
    (r) => {
      r.host.online!.sameGame.mixed = { id: 'b'.repeat(40), at: 2 };
    },
  ],
];
for (const [what, so] of IN_ORDER)
  test(`that no match begins is in order while ${what}`, async () => {
    const r = await neverBegins();
    so(r);
    r.pass(30);
    assert.equal(errors.length, 0);
  });

test("a guest whose config is not the host's after all is told as a connection that failed", async () => {
  const r = await joined();
  r.guest.steps = [];
  r.guest.online!.sameGame.useHostTweaks({
    type: 'tweaks',
    files: {},
    configVersion: CONFIG_VERSION,
    config: 'not-this-one',
  });
  assert.deepEqual(steps(r.guest), ['connecting-failed (hello-config)']);
});

test('a guest does not judge that no match begins, as only the host can begin one', async () => {
  const r = await joined();
  for (const pick of r.guest.picks) pick.ready = true;
  r.pass(30);
  assert.deepEqual(errors, []);
});

for (const [me, role] of [
  [HOST, 'host'],
  [PLAYER_2, 'guest'],
  [SPECTATOR, 'spectator'],
] as const)
  test(`player ${me} is told of as ${role}`, () => assert.equal(roleOf(me), role));

test('a spectator tells of the room by the same id', async () => {
  const r = await watched();
  assert.equal(r.watchers[0].onlineLog.room, ROOM);
});

test('a spectator who comes in the middle of a match tells that it goes on', async () => {
  const r = await dueling();
  await addWatcher(r);
  assert.deepEqual(steps(r.watchers[0]), ['match-went-on']);
});

/** A duel whose guest was lost, and is back from a new page. */
async function cameBack(): Promise<Room> {
  const r = await dueling();
  withToken(r);
  r.hostLink.drop();
  r.host.steps = [];
  r.rejoin(await browser());
  r.settle();
  return r;
}

test('a guest who is back in the match is told by both', async () => {
  const r = await cameBack();
  assert.deepEqual([steps(r.host), steps(r.guest)], [['joined (came-back)', 'match-went-on'], ['match-went-on']]);
});

test('a match that goes on is told of by its id', async () => {
  const { host } = await cameBack(),
    wentOn = host.steps.find((s) => s.step_name === 'match-went-on')!;
  assert.ok(host.online!.sharedMatchId);
  assert.equal(wentOn.shared_online_match_id, host.online!.sharedMatchId);
});

test('a host whose page reloaded tells once that the match goes on', async () => {
  const r = await dueling(),
    host = await browser();
  withToken(r);
  assert.equal(r.reload(host), true);
  assert.deepEqual(steps(host), []);
  r.rejoin(await browser());
  r.settle();
  assert.deepEqual(steps(host), ['joined (came-back)', 'match-went-on']);
});

/** A host whose guest was lost in a duel, so that the seat is held. */
async function holding(): Promise<Room> {
  const r = await dueling();
  withToken(r);
  r.hostLink.drop();
  r.host.steps = [];
  return r;
}

test('a guest who never comes back is told, and counted', async () => {
  const r = await holding();
  play(r, 40);
  assert.deepEqual(steps(r.host), ['not-back (guest-gone)']);
  assert.ok(counted.includes('online/not-back'), counted.join());
});

test('a host who does not want to wait any longer says so', async () => {
  const r = await holding();
  r.host.online!.stopWaiting();
  assert.deepEqual(steps(r.host), ['stopped-waiting']);
});

test('a guest that the host no longer waits for hears that, which is no plain goodbye', async () => {
  const r = await dueling();
  r.hostLink.send({ type: 'bye', stopped: true });
  r.settle();
  assert.equal(steps(r.guest)[0], 'other-left (stopped-waiting-in-match)');
});

test('a guest whose page closes is told apart from one who leaves', async () => {
  const r = await dueling();
  r.guest.online!.close(true);
  r.settle();
  assert.equal(steps(r.host)[0], 'other-left (page-closed-in-match)');
});

test('a goodbye because the releases differ is not told as the other one leaving', async () => {
  const r = await dueling();
  r.hostLink.send({ type: 'bye', outdated: true });
  r.settle();
  assert.ok(!steps(r.guest).some((s) => s.startsWith('other-left')), `${steps(r.guest)}`);
});

test('another player who sends far too much is told', async () => {
  const r = await dueling();
  floods(r.guestLink);
  r.settle();
  assert.equal(steps(r.host)[0], 'broke-down (flooded)');
});

test("a world from the host that can't be played is told", async () => {
  const r = await dueling();
  r.guest.online!.reportBadWorld(new Error('broken'), 'play');
  assert.deepEqual(steps(r.guest), ['broke-down (play)']);
});

test('a spectator who takes the free seat leaves to do so, and says that once', async () => {
  const r = await watched(),
    [watcher] = r.watchers;
  watcher.lobby.open = () => {};
  watcher.online!.takeSeat();
  assert.deepEqual(steps(watcher), ['left (to-take-a-seat)']);
});

test('a room that closes by itself is not told as a player who left', async () => {
  const r = await dueling();
  r.host.goingOnline.leave({ quiet: true });
  assert.deepEqual(steps(r.host), []);
});

test('a spectator who goes is not told as a player who left', async () => {
  const r = await watched();
  r.watchers[0].goingOnline.leave();
  r.settle();
  assert.equal(r.host.online!.watcherCount, 0);
  assert.deepEqual(steps(r.host), []);
});

/** The guest looks elsewhere for two seconds, and is back for two. */
function lookAway(r: Room): void {
  r.guest.hide();
  play(r, 2);
  r.guest.hide(false);
  play(r, 2);
}

test("a melee's player who looks away and back does not tell again that it goes on", async () => {
  const { r } = await meleeOfThree();
  lookAway(r);
  lookAway(r);
  assert.deepEqual(steps(r.guest), []);
});

test('a melee that is stuck after the first guest has left is still noticed by the host', async () => {
  const { r, third } = await meleeOfThree();
  r.guest.goingOnline.leave();
  r.settle();
  r.host.online!.melee!.waited = () => {}; // (what should have mended it is broken)
  third.loses = onlyPings;
  play(r, STUCK + 5);
  assert.equal(steps(r.host).at(-1), 'stuck (fight)');
});

test('the steps of a game that goes wrong in many ways fit their columns', async () => {
  const r = await cameBack();
  r.hostLink.loses = onlyPings;
  play(r, STUCK + 2);
  r.guest.goingOnline.leave();
  r.settle();
  const told = [...r.host.steps, ...r.guest.steps];
  assert.ok(told.length > 5);
  for (const step of told)
    for (const [column, check] of Object.entries(ONLINE_STEP))
      assert.ok(check(step[column as keyof typeof ONLINE_STEP]), `${step.step_name}: ${column}`);
});

/** The longest reasons, and those with a number of parts. */
const REASONS = [
  'stopped-waiting-between-matches',
  'page-closed-between-matches',
  'connect-browser-incompatible',
  'server-server-error',
  'hello-tweaks',
  'after-reload-new-code',
  'host-not-reloaded',
  'to-take-a-seat',
];
for (const reason of REASONS)
  test(`the reason ${reason} fits its column`, () => assert.equal(ONLINE_STEP.step_reason(reason), true));
