// What of online play is counted and reported (unit/src/telemetry/fakes/reports.ts), and what the usage service is told
// step by step, as the players come and go in the Play online dialog (dialog.test.ts).
import { counted, errors, logs } from '../../unit/src/telemetry/fakes/reports.ts'; // (first: see there)
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, type BareGame } from '../support/bare-game.ts';
import { connection, type RoomLink } from '../../unit/src/online/room.ts';
import { FakePeer } from '../../unit/src/online/fakes/peerjs.ts';
import { takeRoomToReopen, type RoomToReopen } from '../../src/match/choices.ts';
import type { Game } from '../../src/app/main.ts';
import { newId } from '../../src/maths/util.ts';
import {
  settle,
  later,
  peerError,
  status,
  join,
  joining,
  hosting,
  host,
  knockFails,
  letIn,
  hello,
  start,
  connected,
  stepsOf,
  reloaded,
} from './dialog.set-up.ts';
import { BOTH_PLAYERS, HOST, PLAYER_2, SPECTATOR } from '../../src/config/players.ts';

test('an online message that comes out of turn is logged, once, with who got it and where their game stood', async () => {
  const p = await openGame(),
    { says } = connected(p, PLAYER_2);
  for (let i = 0; i < 3; i++) says({ type: 'duel', k: 0, crew: [3, 0] });
  await settle();
  assert.deepEqual(logs, [
    {
      line: 'online message out of turn: duel',
      attributes: { message_type: 'duel', role: 'join', state: 'menu', mode: 'duel' },
    },
  ]);
});

test('a room that opens is told as a step', async () => {
  const p = await openGame(),
    steps = stepsOf(p);
  await host(p);
  assert.deepEqual(steps, [['room-opened', 'new']]);
});

test('a knock that never got through is told as a step', async () => {
  const p = await hosting(),
    steps = stepsOf(p);
  await knockFails();
  assert.deepEqual(steps, [['knock-failed', 'negotiation-failed']]);
});

test('a code that leads nowhere is told as a step', async () => {
  const p = await joining(),
    steps = stepsOf(p);
  await peerError('peer-unavailable');
  assert.deepEqual(steps, [['connecting-failed', 'connect-peer-unavailable']]);
});

test('a join that the player gave up is told as a step', async () => {
  const p = await joining(),
    steps = stepsOf(p);
  p.game.goingOnline.leave();
  assert.deepEqual(steps, [['connecting-given-up', 'connect']]);
});

test('a host who gives up waiting is told as a step', async () => {
  const p = await hosting(),
    steps = stepsOf(p);
  p.game.goingOnline.leave();
  assert.deepEqual(steps, [['connecting-given-up', 'waiting']]);
});

test('a host whose page closes while they wait is told as a step', async () => {
  const p = await hosting(),
    steps = stepsOf(p);
  p.leave();
  assert.deepEqual(steps, [['connecting-given-up', 'page-closed']]);
});

test('no code in the box is not told as a failure to connect', async () => {
  const p = await openGame(),
    steps = stepsOf(p);
  p.game.lobby.open();
  await join(p, '');
  assert.deepEqual(steps, []);
});

/** The host's hello, which says the room's id, arrives: a join counts from then. */
const roomIdArrives = (p: BareGame) => p.game.onlineLog.isIn(newId());

test('a guest who is let in is told as new', async () => {
  const p = await joining(),
    steps = stepsOf(p);
  await letIn(p);
  roomIdArrives(p);
  assert.deepEqual(steps, [['joined', 'new']]);
});

test('a guest whose page reloaded and who has their seat again is told as back', async () => {
  const p = await joining(),
    steps = stepsOf(p);
  await letIn(p, true);
  roomIdArrives(p);
  assert.deepEqual(steps, [['joined', 'came-back']]);
});

/** A guest who has lost touch, and is trying to get back in. */
async function returning(): Promise<BareGame> {
  const p = await openGame();
  p.game.lobby.comeBack('abcdef');
  await settle();
  return p;
}

test('a guest who gives up getting back in is told as a step', async () => {
  const p = await returning(),
    steps = stepsOf(p);
  p.game.goingOnline.leave();
  assert.deepEqual(steps, [['not-back', 'given-up']]);
});

test('a guest who hosts instead of getting back in has given that up', async () => {
  const p = await returning(),
    steps = stepsOf(p);
  await host(p);
  assert.deepEqual(steps, [
    ['not-back', 'given-up'],
    ['room-opened', 'new'],
  ]);
});

test('a guest who joins another room instead of getting back in has given that up', async () => {
  const p = await returning(),
    steps = stepsOf(p);
  await join(p, 'fghjkm');
  assert.deepEqual(steps, [['not-back', 'given-up']]);
});

test('a guest who types half a code instead of getting back in has given that up', async () => {
  const p = await returning(),
    steps = stepsOf(p);
  await join(p, 'fgh');
  assert.deepEqual(steps, [['not-back', 'given-up']]);
});

test('a guest who presses Join for the room they are getting back into has not given up', async () => {
  const p = await returning(),
    steps = stepsOf(p);
  await join(p, 'abcdef');
  await letIn(p, true);
  roomIdArrives(p);
  assert.deepEqual(steps, [['joined', 'came-back']]);
});

test('a guest who presses Join to get back in, in vain, is told of under the id of the room', async () => {
  const p = await returning(),
    room = newId();
  p.game.onlineLog.isIn(room);
  const rooms = stepsOf(p, (s) => s.shared_online_room_id);
  await join(p, 'abcdef');
  await peerError('peer-unavailable');
  assert.deepEqual(rooms, [room]);
});

/** A host whose room is not open yet, as the matchmaking server does not answer. */
async function openingRoom(): Promise<BareGame> {
  const p = await openGame();
  mock.method(FakePeer, 'server', () => {}, { times: 1 });
  p.game.lobby.open();
  await host(p);
  return p;
}

const AS_WHOM: [string, () => Promise<BareGame>, (p: BareGame) => unknown, string][] = [
  ['a host who gives up waiting', hosting, (p) => p.game.goingOnline.leave(), 'host'],
  ['a player who gives up a join', () => joining(), (p) => p.game.goingOnline.leave(), 'guest'],
  ['a guest who gives up getting back in', returning, (p) => p.game.goingOnline.leave(), 'guest'],
  ['a host whose room does not open', openingRoom, () => peerError('network'), 'host'],
  ['a player whose join fails', () => joining(), () => peerError('network'), 'guest'],
];
for (const [who, comes, ends, role] of AS_WHOM) {
  test(`${who} is told of as a ${role}`, async () => {
    const p = await comes(),
      roles = stepsOf(p, (s) => s.browser_role);
    await ends(p);
    assert.deepEqual(roles, [role]);
  });
}

test("a spectator who can't get back in is told as one", async () => {
  const p = await openGame(),
    roles = stepsOf(p, (s) => s.browser_role);
  p.game.lobby.watched = 'ABCDEF';
  p.game.lobby.comeBack('abcdef');
  await settle();
  p.game.goingOnline.leave();
  assert.deepEqual(roles, ['spectator']);
});

test('a guest who is back in, and leaves later, did not give up', async () => {
  const p = await returning(),
    steps = stepsOf(p);
  await letIn(p, true);
  p.game.goingOnline.leave();
  assert.deepEqual(steps, [
    ['joined', 'came-back'],
    ['left', 'not-applicable'],
  ]);
});

test("a guest who can't get back in is told as a step", async () => {
  const p = await openGame(),
    steps = stepsOf(p);
  p.game.lobby.comeBack('abcdef', 0);
  await settle();
  await peerError('peer-unavailable');
  assert.deepEqual(steps, [['not-back', 'peer-unavailable']]);
});

const IN_VAIN: [string, (g: Game) => void, string][] = [
  ['who has to reload', (g) => g.lobby.waitForHost('abcdef', 'Older.'), 'host-not-reloaded'],
  ['whose page closed', (g) => g.lobby.waitForReload('abcdef', 'Closed.'), 'host-page-closed'],
];
for (const [whom, waits, reason] of IN_VAIN) {
  test(`waiting in vain for a host ${whom} is told as a step, with why`, async () => {
    const p = await openGame(),
      steps = stepsOf(p);
    waits(p.game);
    p.game.lobby.back!.until = 0;
    await later(2000);
    await peerError('peer-unavailable');
    assert.deepEqual(steps, [['not-back', reason]]);
  });
}

test('a guest on the way to another room does not tell of it as the last one', async () => {
  const p = await openGame();
  p.game.onlineLog.isIn(newId());
  p.game.lobby.open();
  await join(p, 'abcdef');
  assert.equal(p.game.onlineLog.room, null);
});

for (const me of BOTH_PLAYERS)
  test(`a page that the browser keeps for Back tells once that player ${me} left`, async () => {
    const p = await openGame(),
      steps = stepsOf(p);
    connected(p, me);
    p.leave(true);
    assert.deepEqual(steps, [['left', 'page-closed']]);
  });

test('a page that closes in an online game says so', async () => {
  const p = await openGame(),
    steps = stepsOf(p);
  connected(p, HOST);
  p.leave();
  assert.deepEqual(steps, [['left', 'page-closed']]);
});

test("a room keeps its id over a reload of the host's page", async () => {
  const p = await hosting(),
    { room } = p.game.onlineLog,
    again = await reloaded(p);
  assert.ok(room);
  assert.equal(again.game.onlineLog.room, room);
});

test('a room that is open again after a reload, with its code, is told as that', async () => {
  const p = await hosting();
  p.leave();
  const room = takeRoomToReopen(),
    again = await openGame(),
    steps = stepsOf(again);
  void again.game.lobby.host(room);
  await settle();
  assert.deepEqual(steps, [['room-opened', 'after-reload']]);
});

/** Time goes by, a second at a time, until `done` or for `most` of them. */
async function secondsPass(most: number, done: () => boolean) {
  for (let i = 0; i < most && !done(); i++) await later(1000);
}

test('a room that gets another code after a reload is another room', async (t) => {
  const p = await hosting(),
    { room } = p.game.onlineLog;
  p.leave();
  const kept = takeRoomToReopen() as RoomToReopen,
    again = await openGame(),
    steps = stepsOf(again);
  t.mock.method(FakePeer, 'server', (one: FakePeer) =>
    one.id!.toLowerCase().endsWith(kept.code.toLowerCase())
      ? one.emit('error', { type: 'unavailable-id', message: 'taken' })
      : one.emit('open'),
  );
  void again.game.lobby.host(kept);
  await secondsPass(40, () => steps.length > 0);
  assert.deepEqual(steps, [['room-opened', 'after-reload-new-code']]);
  assert.notEqual(again.game.onlineLog.room, room);
});

test('pressing Join again while a join is still trying is not giving up', async () => {
  const p = await joining();
  await join(p, 'abcdef');
  assert.equal(status(p), 'Connecting to the host...');
  assert.deepEqual(counted, []);
});

test('Cancel while a join is still trying counts as giving up, once', async () => {
  const p = await joining();
  await join(p, 'abcdef');
  p.game.goingOnline.leave();
  await later(30_000);
  assert.deepEqual(counted, ['online/gave-up/join/connect']);
});

/** The connection tells of an error of this kind. */
const linkError = (l: RoomLink, kind: string) => (l as RoomLink & { onError(kind: string): void }).onError(kind);

test('an error on a connection in use is reported, once for each kind, with who had it: a dropped connection in the logs', async () => {
  const p = await openGame(),
    { link } = connected(p, HOST),
    [watcher] = connection();
  p.game.online!.spectators.add(watcher);
  for (let i = 0; i < 3; i++) linkError(link, 'message-too-big');
  linkError(watcher, 'message-too-big');
  linkError(link, 'connection-closed');
  await settle();
  assert.deepEqual(
    errors.map(({ err, tags }) => [err.name, tags.role, tags.to, tags.kind]),
    [
      ['LinkError', 'host', 'player', 'message-too-big'],
      ['LinkError', 'host', 'spectator', 'message-too-big'],
    ],
  );
  assert.deepEqual(logs, [
    {
      line: 'PeerJS error on the connection to the player: connection-closed',
      attributes: { where: 'online', role: 'host', to: 'player', kind: 'connection-closed' },
    },
  ]);
  assert.doesNotMatch(
    JSON.stringify([logs, errors.map(({ err, tags }) => [err.message, tags])]),
    /ABCDEF/,
    'the room code stays out of reports',
  );
});

test('a connection that closes after a goodbye is not counted', async () => {
  const p = await openGame(),
    { link, says } = connected(p, PLAYER_2);
  says({ type: 'bye' });
  link.onClose();
  assert.equal(p.text('toast'), 'Your opponent left the game.');
  assert.deepEqual(counted, []);
});

test('a connection that closes with no goodbye is counted', async () => {
  const p = await openGame();
  connected(p, PLAYER_2).link.onClose();
  assert.equal(p.text('toast'), 'Lost the connection to your opponent.');
  assert.deepEqual(counted, ['online/closed/join']);
});

test('two releases that meet once the two have played are counted as outdated, not as a failed join', async () => {
  const p = await openGame(),
    { says } = connected(p, PLAYER_2);
  p.game.online!.sameGame.mixed = { id: 'other', at: 0 }; // as after coming back to a match with another release
  says({ type: 'bye', outdated: true });
  await settle();
  assert.deepEqual(counted, ['online/outdated/join']);
  assert.deepEqual([logs, errors], [[], []]);
});

/** A guest has met a host whose release is older than theirs, and then one whose release is newer. */
async function metOlderAndNewer() {
  const p = await openGame(),
    { game } = p;
  game.release = { id: 'this', at: 1 };
  connected(p, PLAYER_2).says(hello(game, { release: { id: 'other', at: 2 }, config: 'x' }));
  connected(p, PLAYER_2).says(hello(game, { release: { id: 'other', at: 0 }, config: 'x' }));
  await settle();
}

test('two releases that meet are counted as a failed join, by which of them is older', async () => {
  await metOlderAndNewer();
  assert.deepEqual(counted, ['online/failed/join/hello/older', 'online/failed/join/hello/newer']);
});

test('two releases that meet are logged as the player was told, and are no error', async () => {
  await metOlderAndNewer();
  assert.deepEqual([logs.map((l) => l.attributes.kind), errors], [['older', 'newer'], []]);
  const [older, newer] = logs.map((l) => l.line);
  assert.ok(older.startsWith("Your copy of the game is older than your opponent's. Reload"), older);
  assert.ok(newer.startsWith("The host's copy of the game is older than yours. Ask them to reload"), newer);
});

/** The match under way as the host sends it to a page that arrives, with this. */
const matchUnderWay = (game: Game, more: object = {}) => ({
  type: 'match',
  start: start(game),
  duels: [],
  n: 0,
  p: false,
  by: -1,
  tally: [0, 0, 0],
  ...more,
});

const loadFailures = () => errors.map(({ tags }) => [tags.kind, tags.role]);

test('a world from the host that cannot be loaded is reported, for a spectator arriving', async () => {
  const p = await openGame(),
    { says } = connected(p, SPECTATOR);
  says(matchUnderWay(p.game, { n: 5, s: {} }));
  assert.equal(p.text('toast'), 'Could not load the match from the host.');
  await settle();
  assert.deepEqual(loadFailures(), [['load-match', 'watch']]);
});

test('a world from the host that cannot be loaded is reported, for a spectator at the end of a duel', async () => {
  const p = await openGame(),
    { says } = connected(p, SPECTATOR);
  says(matchUnderWay(p.game));
  says({ type: 'over', n: 0, s: {} });
  assert.equal(p.text('toast'), 'Could not load the end of the match from the host.');
  await settle();
  assert.deepEqual(loadFailures(), [['load-ending', 'watch']]);
});
