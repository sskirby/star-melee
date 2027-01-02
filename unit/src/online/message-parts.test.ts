// Messages too big for PeerJS go in parts (src/online/message-parts.ts): a saved world gets through
// whole, on every kind of connection, and nothing the other side sends as parts can hurt.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_JOINED_CHARS, PART_CHARS, PartJoiner, inParts } from '../../../src/online/message-parts.ts';
import { NetLink } from '../../../src/online/net.ts';
import { HostTicks } from '../../../src/online/host-ticks.ts';
import { hashWorld, saveWorld } from '../../../src/sim/netstate.ts';
import { Fight } from '../../../src/sim/fight.ts';
import type { Peer as PeerType } from 'peerjs';
import type { NetMessage } from '../../../src/online/protocol.ts';
import { readJson, randomInputs, wire } from '../../support/helpers.ts';
import { config, byId } from '../sim/arena.ts';
import { FakeConn, FakePeer, channelOn } from './fakes/peerjs.ts';
import { HOST, PLAYER_2, type PlayerNumber } from '../../../src/config/players.ts';

const bytes = (m: unknown) => new TextEncoder().encode(JSON.stringify(m)).byteLength;
const joinAll = (parts: unknown[], joiner = new PartJoiner()) =>
  parts.map((p) => joiner.take(wire(p))).filter((m) => m !== undefined);
const part = (s: unknown, last: unknown = false) => ({ type: 'part', s, last });

test('a short message goes as it is', () => {
  const ping: NetMessage = { type: 'ping', ts: 1 };
  assert.deepEqual(inParts(ping), [ping]);
});

for (const text of ['"', '\\', '\n', '\u0001', 'é', '船', '🚀', 'x🚀']) {
  test(`a long message full of ${JSON.stringify(text)} goes in parts that PeerJS takes, and arrives whole`, () => {
    const msg: NetMessage = {
      type: 'tweaks',
      files: { 'config/game.json': { name: text.repeat(20_000) } },
      configVersion: 1,
      config: 'abc',
      n: 1,
    };
    const parts = inParts(msg);
    assert.ok(parts.length > 1);
    for (const p of parts) assert.ok(bytes(p) < 16300, `${bytes(p)} bytes`);
    assert.deepEqual(joinAll(parts), [msg]);
  });
}

/** A message whose JSON is `n` characters long. */
function sized(n: number): NetMessage {
  const empty = { type: 'hello' as const, v: 1, release: { id: 'one', at: 1 }, n: 0, config: '' };
  return { ...empty, config: 'x'.repeat(n - JSON.stringify(empty).length) };
}

for (const [what, n, count] of [
  ['just as long as a part', PART_CHARS, 1],
  ['one character longer than a part', PART_CHARS + 1, 2],
  ['just as long as two parts', 2 * PART_CHARS, 2],
  ['one character longer than two parts', 2 * PART_CHARS + 1, 3],
] as const) {
  test(`a message ${what} arrives, with as few parts as hold it`, () => {
    const parts = inParts(sized(n));
    assert.equal(parts.length, count);
    assert.deepEqual(joinAll(parts), [sized(n)]);
  });
}

test("the most tweaks a browser can store still arrive, so a guest that can't use them is told, not left waiting", () => {
  const STORAGE_CHARS = 5 * 1024 * 1024; // localStorage in Chrome, Firefox and Safari
  const msg: NetMessage = {
    type: 'tweaks',
    files: { 'config/game.json': { name: 'x'.repeat(STORAGE_CHARS) } },
    configVersion: 1,
    config: 'abc',
    n: 1,
  };
  assert.equal(joinAll(inParts(msg)).length, 1);
});

const full = 'x'.repeat(PART_CHARS);
const good: NetMessage = {
  type: 'hello',
  v: 1,
  release: { id: 'one', at: 1 },
  config: 'y'.repeat(3 * PART_CHARS),
  n: 0,
};

for (const [what, broken] of [
  ['parts that are not JSON', () => [part(full), part('', true)]],
  ['a part with no text', () => [part(7), part('{}', true)]],
  ['a last part with no text', () => [part(full), part(undefined, true)]],
  ['a part too long', () => [part(full + 'x'), part('{}', true)]],
  ['a last part too long', () => [part(JSON.stringify(good) + ' '.repeat(PART_CHARS), true)]],
  ['a tiny part that is not the last', () => [part('{'), part('}', true)]],
  [
    'more than is ever kept of a message that never ends',
    () => [
      ...Array.from({ length: MAX_JOINED_CHARS / PART_CHARS + 1 }, () => part(' '.repeat(PART_CHARS))),
      part('{}', true),
    ],
  ],
] as const) {
  test(`${what}: dropped, and the next message still arrives`, () => {
    assert.deepEqual(joinAll([...broken(), ...inParts(good)]), [good]);
  });
}

/** A host's and a guest's NetLink, connected by the fake PeerJS. `deliver` passes on what each has sent. */
async function links() {
  const net = JSON.parse(JSON.stringify(readJson('config/net.json')));
  const make = () => {
    const link = new NetLink(net);
    link.load = async () => FakePeer as unknown as typeof PeerType;
    return link;
  };
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const host = make(),
    guest = make();
  FakePeer.made = [];
  const code = await host.host(() => {});
  const joined = guest.join(code);
  await tick();
  await tick();
  const toGuest = new FakeConn(),
    toHost = FakePeer.made[1].conns[0];
  FakePeer.made[0].emit('connection', toGuest);
  const deliver = () => {
    for (const [from, to] of [
      [toGuest, toHost],
      [toHost, toGuest],
    ]) {
      for (const m of from.sent.splice(0)) to.emit('data', wire(m));
      for (const data of from.keys!.sent.splice(0)) to.keys!.hears(data);
    }
  };
  toHost.opens();
  toGuest.opens();
  deliver();
  deliver();
  await joined;
  return { host, guest, deliver };
}

const big = 'x'.repeat(20_000);
/** PeerJS's error on a connection that could not get through: its words name the room code. */
const NAMING_THE_ROOM = Object.assign(new Error('Negotiation of connection to test-ABCDE failed.'), {
  type: 'negotiation-failed',
});

/** A host, its guest and a spectator's channel, and what they are told of errors. `there`: the connection of that channel. */
async function toldOfErrors() {
  const { host, guest } = await links();
  const there = new FakeConn();
  const spectator = channelOn(there);
  const told: string[] = [];
  for (const link of [host, guest, spectator]) link.onError = (kind) => told.push(kind);
  return { host, guest, spectator, there, told };
}

test('an error PeerJS reports once connected is passed on by its type alone: its words can hold the room code', async () => {
  const { host, guest, there, told } = await toldOfErrors();
  host.conn!.send(big); // (past inParts, as a message was before there were parts)
  guest.conn!.emit('error', NAMING_THE_ROOM as never);
  there.send(big);
  assert.deepEqual(told, ['message-too-big', 'negotiation-failed', 'message-too-big']);
});

test('no error is passed on once we have hung up', async () => {
  const { host, guest, spectator, there, told } = await toldOfErrors();
  const conn = host.conn!;
  host.close();
  guest.close();
  spectator.close();
  conn.send(big);
  there.send(big);
  assert.deepEqual(told, []);
});

/** A Paradox Box mirror match: each carries a trail of where it has been, so its saved world is over PeerJS's limit. */
const paradoxMirror = () => new Fight(config, [byId('paradox_box'), byId('paradox_box')], { seed: 3 });

/** ...after this many steps of both players pressing keys at random. */
function mirrorAfter(steps: number): Fight {
  const w = paradoxMirror();
  const inputs = [randomInputs(1), randomInputs(2)];
  for (let i = 0; i < steps; i++) w.step(inputs.map((next) => next()));
  return w;
}

/** This side's ticks of a fight, sent and heard over its link. */
function ticksOver(link: Awaited<ReturnType<typeof links>>['host'], me: PlayerNumber): HostTicks {
  const hostTicks = new HostTicks({
    world: paradoxMirror(),
    me,
    delayTicks: 12,
    hashEvery: 60,
    send: (m) => link.send(m),
  });
  link.onMessage = (m) => {
    hostTicks.receive(m);
  };
  return hostTicks;
}

/** A match between `links`, whose guest's world has drifted after 400 frames and been played on for 100. `parts`: how often the guest heard more was coming. */
async function drifted() {
  const { host, guest, deliver } = await links();
  const heard = { parts: 0 };
  guest.onPart = () => heard.parts++;
  const h = ticksOver(host, HOST),
    g = ticksOver(guest, PLAYER_2);
  const inputs = [randomInputs(1), randomInputs(2)];
  const run = (frames: number) => {
    for (let f = 0; f < frames; f++) {
      [h, g].forEach((hostTicks, i) => {
        for (let k = 0; k < 2; k++) hostTicks.advance(inputs[i]());
        hostTicks.flush();
      });
      deliver();
    }
  };
  run(400);
  assert.ok(
    bytes({ type: 'snap', n: h.tick, s: saveWorld(h.world), p: false }) >= 16300,
    'the world is too big for PeerJS',
  );
  g.world.ships[0].x += 0.001;
  run(100);
  host.close();
  guest.close();
  return { h, g, heard };
}

test('a guest hears that more is on its way while a world too big for one message arrives', async () => {
  const { heard } = await drifted();
  assert.ok(heard.parts >= 3, `${heard.parts}`);
});

test('a Paradox Box mirror match that drifts is corrected, though its world is too big for one message', async () => {
  const { h, g } = await drifted();
  assert.equal(g.resyncs, 1);
  assert.equal(g.awaitingSnapshot, false);
  while (g.backlog) g.stepOnce();
  assert.equal(g.tick, h.tick);
  assert.equal(hashWorld(g.world), hashWorld(h.world));
});

test("a spectator's connection carries a big world too", () => {
  const here = new FakeConn(),
    there = new FakeConn();
  here.open = there.open = true;
  const sender = channelOn(here),
    receiver = channelOn(there);
  const got: unknown[] = [];
  receiver.onMessage = (m) => got.push(m);
  let parts = 0;
  receiver.onPart = () => parts++;
  const over: NetMessage = { type: 'over', n: 800, s: saveWorld(mirrorAfter(800)) };
  assert.ok(bytes(over) >= 16300);
  sender.send(over);
  sender.send({ type: 'ping', ts: 1 });
  for (const m of here.sent) there.emit('data', wire(m));
  assert.deepEqual(got, [wire(over), { type: 'ping', ts: 1 }], 'whole, and in order');
  assert.equal(parts, here.sent.length - 2, 'each part but the last says there is more to come');
});
