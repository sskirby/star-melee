// Whatever the other browser sends, an online game (OnlineSession in src/online/online.ts) takes only what
// makes sense, as one property. Two kinds of junk arrive in every situation: real messages with a
// field or two spoiled, which get past the first checks, and any old values under a known name.
// What honest messages do is in unit/src/online/. A match's world is sent as it was, and
// snapshots and tweaks not at all: unit/src/online/host-ticks.test.ts and unit/src/config/tweaks.test.ts test those.
import { checkArena } from '../../../src/melee/arena-choice.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fc from 'fast-check';
import { check, seldom } from '../../support/property.ts';
import { Room, shipped, wait, type RoomLink } from './room.ts';
import { FakeGame } from './fakes/game.ts';
import type { Channel } from '../../../src/online/net.ts';
import { MAX_DELAY_TICKS, type HostTicks } from '../../../src/online/host-ticks.ts';
import { isReceived, PROTOCOL_VERSION, type NetMessage, type Received } from '../../../src/online/protocol.ts';
import { RANDOM_SHIP } from '../../../src/config/reserved-ids.ts';
import { HOST, otherPlayer, PLAYER_1, PLAYER_2, playerNumber, SPECTATOR } from '../../../src/config/players.ts';

type Msg = { type: Received['type'] } & Record<string, unknown>;
/** Whose messages, and who takes them: the host hears its spectators on connections of their own. */
type Way = 'guest to host' | 'host to guest' | 'host to spectator' | 'spectator to host';
const WAYS: Way[] = ['guest to host', 'host to guest', 'host to spectator', 'spectator to host'];

/** The game with its eight cheapest ships: each case makes a new game, and all 36 would take most of the time. */
const config = { ...shipped, ships: shipped.ships.toSorted((a, b) => a.score - b.score).slice(0, 8) };
const ids = config.ships.map((s) => s.id);
/** A browser, not online yet. */
const player = () => new FakeGame(config);
/** The computers' ships in this fight of a gauntlet are gone, or everyone's (`lost`), as this browser has it. */
function endFight(g: FakeGame, lost = false): void {
  const world = g.world!;
  for (const [i, s] of world.ships.entries())
    if (lost || i > 1) s.alive = false;
    else s.invuln = 99;
  world.endTimer = world.dt / 2;
}
/** The guest's ship of a duel is gone, as this browser has it. */
const loseGuestShip = (g: FakeGame) => {
  g.world!.ships[1].alive = false;
};
/** The fight is over, and this browser plays the frame that sees it. */
function playToEnd(g: FakeGame): void {
  g.world!.over = true;
  g.tick(1 / 60);
}

/** Everything said, each way, in an online game with a duel and the first two fights of a gauntlet, and someone watching. */
function eavesdrop(): Record<Way, Msg[]> {
  const r = new Room(player(), player());
  r.watch(player());
  const hello: Msg = { type: 'hello', v: PROTOCOL_VERSION, config: r.host.online!.sameGame.fingerprint, n: 0 };
  const said = Object.fromEntries(WAYS.map((w) => [w, [hello]])) as Record<Way, Msg[]>;
  const listen = ([one, other]: RoomLink[], ways: [Way, Way]) =>
    [one, other].forEach((link, i) => {
      for (const json of link.sending) said[ways[i]].push(JSON.parse(json) as Msg);
      link.loses = (m) => {
        said[ways[i]].push(JSON.parse(JSON.stringify(m)) as Msg);
        return false;
      };
    });
  listen(r.links.slice(0, 2), ['host to guest', 'guest to host']);
  listen(r.links.slice(2), ['host to spectator', 'spectator to host']);
  r.settle();
  const ends = () =>
    r.runUntil(() => r.all((g) => g.state).every((s) => s === 'over' || s === 'between'), 'the fight has ended');
  r.host.setArena({ hazards: 'high' });
  r.guest.setArena({ hazards: 'low' });
  r.settle();
  r.ready();
  r.run(20);
  r.watch(player());
  listen(r.links.slice(4), ['host to spectator', 'spectator to host']);
  r.settle();
  r.run(60);
  loseGuestShip(r.host);
  r.host.world!.endTimer = r.host.world!.dt;
  ends();
  r.host.showMenu();
  r.guest.showMenu();
  r.host.setMode('gauntlet');
  r.settle();
  r.guest.setMode('duel');
  r.settle();
  r.guest.setMode('gauntlet');
  for (const g of [r.host, r.guest]) for (const hidden of [true, false]) g.hide(hidden);
  r.settle();
  r.ready();
  r.run(60);
  endFight(r.host);
  ends();
  r.host.coop.choose(PLAYER_1, 0);
  r.guest.coop.choose(PLAYER_2, 0);
  r.pass(1);
  // The guest is lost, and back.
  const comesBack = () => {
    r.rejoin(player());
    listen([r.hostLink, r.guestLink], ['host to guest', 'guest to host']);
    r.settle();
  };
  r.hostLink.token = 'secret';
  r.hostLink.drop();
  comesBack();
  r.guest.online!.close(true);
  r.settle();
  comesBack();
  r.guest.goingOnline.leave();
  r.settle();
  for (const w of WAYS) said[w] = oneOfEachKeys(said[w]);
  addFirstPicks(said, r.guest.picks[1].ship);
  // Nobody drifted, so nobody asked for this.
  for (const w of ['guest to host', 'spectator to host'] as const) said[w].push({ type: 'resync' });
  return said;
}
/** One of each keys message will do: they are most of the talk, and all alike. */
const oneOfEachKeys = (msgs: Msg[]) =>
  msgs.filter(
    (m, i, all) =>
      !['in', 'ticks', 'feed', 'ping', 'pong'].includes(m.type) || all.findIndex((o) => o.type === m.type) === i,
  );
/** The guest ready for a first match, in either mode: the picks that were said were for other rounds and hazards. */
function addFirstPicks(said: Record<Way, Msg[]>, ship: string): void {
  for (const mode of ['duel', 'gauntlet'])
    said['guest to host'].push(
      ...Array<Msg>(4).fill({
        type: 'pick',
        ship,
        ready: true,
        round: 0,
        mode,
        arena: { hazards: 'normal', rule: null },
      }),
    );
}
const said = eavesdrop();

/** The first message of this way and type. */
const heard = (way: Way, type: Msg['type'], fits: (m: Msg) => boolean = () => true): Msg => {
  const m = said[way].find((m) => m.type === type && fits(m));
  assert.ok(m, `nobody said ${type}, ${way}`);
  return m;
};

// ---------------------------------------------------------------- junk

const word = fc.constantFrom(
  'random',
  'duel',
  'gauntlet',
  'low',
  'normal',
  'high',
  '__proto__',
  'constructor',
  '',
  ids[0],
  ids[1],
);
const number = fc.oneof(fc.integer({ min: -3, max: 60 }), fc.integer(), fc.double(), fc.constantFrom(2 ** 53, -1e12));
const junk: fc.Arbitrary<unknown> = fc.oneof(
  word,
  number,
  fc.boolean(),
  fc.constantFrom(null, undefined),
  fc.array(fc.oneof(number, word, fc.array(word, { maxLength: 4 })), { maxLength: 4 }),
  fc.anything({ maxDepth: 2 }),
);
/** Every name a field goes by, but the world's. */
const FIELDS = [
  ...new Set(
    Object.values(said)
      .flat()
      .flatMap((m) => Object.keys(m)),
  ),
].filter((f) => f !== 'type' && f !== 's');
/** Little can go wrong with these, and some end the game, and so the case. */
const SELDOM = ['hello', 'bye', 'welcome', 'ping', 'pong', 'watchers'];
/** (Whole worlds and config files, tested elsewhere.) */
const LEFT_OUT = ['tweaks', 'snap'];
const TYPES = [
  ...new Set(
    Object.values(said)
      .flat()
      .map((m) => m.type),
  ),
].filter((t) => !LEFT_OUT.includes(t));

const nonsense: fc.Arbitrary<Msg> = fc
  .tuple(fc.constantFrom(...TYPES), fc.dictionary(fc.constantFrom(...FIELDS), junk, { maxKeys: 8 }))
  .map(([type, fields]) => ({ ...fields, type }));
/** Where in a message there is something to spoil: field names and places in lists, but nothing in a world. */
function places(v: unknown, at: string[] = []): string[][] {
  if (typeof v !== 'object' || v === null || at.length > 3) return [];
  return Object.keys(v)
    .slice(0, Array.isArray(v) ? 2 : 12)
    .filter((k) => at.length || (k !== 'type' && k !== 's'))
    .flatMap((k) => [[...at, k], ...places((v as Record<string, unknown>)[k], [...at, k])]);
}
/** Something else of the same kind, or anything. */
const insteadOf = (v: unknown): fc.Arbitrary<unknown> => fc.oneof(alike(v), junk);

/** Something of the same kind, but another. */
function alike(v: unknown): fc.Arbitrary<unknown> {
  if (typeof v === 'number') return fc.oneof(fc.constantFrom(0, v - 1, v + 1, -v, v + 0.5), number);
  if (typeof v === 'string') return word;
  if (typeof v === 'boolean') return fc.constant(!v);
  return Array.isArray(v) ? fc.constantFrom([], v.slice(1), [...v, ...v]) : junk;
}
/** A copy of `m` with this in this place. */
function spoil(m: Msg, at: string[], v: unknown): Msg {
  const copy = structuredClone(m);
  let o: unknown = copy;
  for (const k of at.slice(0, -1)) o = (o as Record<string, unknown> | null | undefined)?.[k];
  if (typeof o === 'object' && o !== null) (o as Record<string, unknown>)[at.at(-1)!] = v;
  return copy;
}
/** A message as it was said this way, or with one or two things in it spoiled. */
const nearly = (way: Way): fc.Arbitrary<Msg> => {
  const byType = [
    ...Map.groupBy(
      said[way].filter((m) => !LEFT_OUT.includes(m.type)),
      (m) => m.type,
    ),
  ];
  return fc
    .oneof(
      ...byType.map(([type, ms]) => ({ weight: SELDOM.includes(type) ? 1 : 6, arbitrary: fc.constantFrom(...ms) })),
    )
    .chain((m) => {
      const all = places(m);
      if (!all.length) return fc.constant(m);
      const one = fc
        .constantFrom(...all)
        .chain((at) =>
          insteadOf(at.reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], m)).map((v) => [at, v] as const),
        );
      return fc
        .oneof(
          { weight: 1, arbitrary: fc.constant([]) },
          { weight: 4, arbitrary: fc.array(one, { minLength: 1, maxLength: 2 }) },
        )
        .map((spoiled) => spoiled.reduce((copy, [at, v]) => spoil(copy, at, v), m));
    });
};

/** Where the game stands when the junk starts. */
const PLACES = [
  'picker',
  'ready for a duel',
  'ready for a duel, the guest with another config',
  'ready for a gauntlet',
  'duel',
  'gauntlet',
  'between fights',
  'ready for the next fight',
  'result',
  'result of a gauntlet',
] as const;
type Place = (typeof PLACES)[number];
interface Case {
  place: Place;
  msgs: { m: Msg; frames: number | undefined }[];
}
const cases = (way: Way): fc.Arbitrary<Case> =>
  fc.record({
    place: fc.constantFrom(...PLACES),
    msgs: fc.array(
      fc.record({
        m: fc.oneof(
          { weight: 6, arbitrary: nearly(way) },
          { weight: 2, arbitrary: fc.constantFrom(...WAYS).chain(nearly) },
          { weight: 1, arbitrary: nonsense },
        ),
        frames: seldom(fc.integer({ min: 1, max: 5 }), 3),
      }),
      { minLength: 1, maxLength: 25, size: 'max' },
    ),
  });

/** A channel that keeps what is sent on it in `sent`. */
const channelInto = (sent: NetMessage[]): Channel => ({
  send: (m) => {
    sent.push(m);
  },
  close() {},
  onMessage() {},
  onClose() {},
});

/** The host's fight ends: a duel with the guest's ship lost, or a fight of a gauntlet, won or `lost`. */
function winAsHost(g: FakeGame, mode: 'duel' | 'gauntlet', lost: boolean): void {
  if (mode === 'gauntlet') endFight(g, lost);
  else loseGuestShip(g);
  playToEnd(g);
}

/** The message by which the host says how a fight ended. */
function theFightIsOver(from: Way, mode: 'duel' | 'gauntlet', lost: boolean): Msg {
  if (mode === 'duel') return { ...heard(from, 'over'), n: 0 };
  return { ...heard(from, 'duel'), ...(lost && { crew: [0, 0, 1, 1] }) };
}

/** A browser online on its own at this place, having heard nothing but the truth, and how to send to it. */
function online(way: Way, place: Place): { g: FakeGame; sent: NetMessage[]; tell: (m: Msg) => void } {
  const g = player();
  const sent: NetMessage[] = [];
  const channel = () => channelInto(sent);
  // (A guest who is back in a match it was lost from: a 'match' means nothing to any other.)
  const link = Object.assign(channel(), {
    onSpectator: null as ((ch: Channel) => boolean) | null,
    back: way === 'host to guest',
  });
  const me = playerNumber(
    { 'host to guest': 1, 'host to spectator': SPECTATOR, 'guest to host': 0, 'spectator to host': 0 }[way],
  );
  g.goingOnline.connect(link, me, 'TEST');
  const hear = (m: Msg) => link.onMessage(m as Received);
  let tell = hear;
  if (way === 'spectator to host') {
    const ch = channel();
    assert.ok(link.onSpectator!(ch));
    tell = (m) => ch.onMessage(m as Received);
    if (place !== 'picker') tell(heard(way, 'hello'));
    if (place !== 'picker' && place !== 'duel') tell(heard(way, 'watch')); // (in the duel, not watching yet)
  }
  const from: Way = me === PLAYER_1 ? 'guest to host' : way;
  hear(heard(from, 'hello'));
  if (place === 'picker') return { g, sent, tell };

  const mode = [
    'ready for a gauntlet',
    'gauntlet',
    'between fights',
    'ready for the next fight',
    'result of a gauntlet',
  ].includes(place)
    ? 'gauntlet'
    : 'duel';
  if (me !== SPECTATOR) {
    hear({ type: 'mode', mode });
    g.pick({ ready: place.startsWith('ready for a ') });
  }
  if (place.endsWith('another config') && me === PLAYER_1) hear({ ...heard(from, 'hello'), config: 'old' });
  if (place.startsWith('ready for a ')) return { g, sent, tell };
  if (me === PLAYER_1) {
    hear({ ...heard(from, 'pick'), mode, arena: g.arena, ready: true, round: 0 });
    g.online!.setReady();
  } else if (me === PLAYER_2) hear(heard(from, 'start', (m) => m.mode === mode));
  else hear(heard(from, 'match', (m) => (m.start as Msg).mode === mode));
  assert.equal(g.state, 'playing');
  if (place === 'duel' || place === 'gauntlet') return { g, sent, tell };

  const lost = place === 'result of a gauntlet';
  if (me === PLAYER_1) winAsHost(g, mode, lost);
  else hear(theFightIsOver(from, mode, lost));
  assert.equal(g.state, mode === 'duel' || lost ? 'over' : 'between');
  if (place === 'ready for the next fight' && me !== SPECTATOR) g.coop.choose(me, 0);
  return { g, sent, tell };
}

/** Nothing a player couldn't have chosen in their own picker shows in it. */
function picksAreAllowed(g: FakeGame) {
  for (const p of g.picks) {
    assert.ok(p.ship === RANDOM_SHIP || g.shipById(p.ship), `ship ${p.ship}`);
    assert.equal(typeof p.ready, 'boolean');
  }
  assert.ok(['duel', 'gauntlet'].includes(g.mode), `mode ${g.mode}`);
  assert.deepEqual(checkArena(g.arena), g.arena);
}

/** The messages that may start a match or a fight of one, for each kind of listener... */
const STARTS: Record<Way, string[]> = {
  'guest to host': ['pick', 'choose'],
  'host to guest': ['start', 'fight', 'match'],
  'host to spectator': ['match', 'fight'], // (a real host sends the whole match as a fight begins, but a spectator who hears what both took last can begin it too)
  'spectator to host': [],
};
/** ...that may end one (the host's word on it can wait, until they send something from the picker)... */
const ENDS: Record<Way, string[]> = {
  'guest to host': [],
  'host to guest': ['over', 'duel', 'pick', 'mode', 'arena'],
  'host to spectator': ['over', 'duel', 'view'],
  'spectator to host': [],
};
/** ...and that may end the game (a match does if it comes with the world of another mode). */
const LEAVES: Record<Way, string[]> = {
  'guest to host': ['hello', 'bye'],
  'host to guest': ['hello', 'bye', 'match'],
  'host to spectator': ['hello', 'bye', 'match'],
  'spectator to host': [],
};

const MOST_CREW = Math.max(...config.ships.map((c) => c.crewMax ?? c.crew));
const whole = (v: unknown, least: number, most = Infinity) =>
  Number.isInteger(v) && (v as number) >= least && (v as number) <= most;

/** The first of our ticks, or of our keys, that the other side has not said it has. */
const ackedBy = (hostTicks: HostTicks) => (hostTicks.guests[0] ?? hostTicks).acked;

/** What the session keeps of what it was told is what it can use. */
function keepsOnlySense({ online: session, world, coop }: FakeGame) {
  const {
      fight: { hostTicks },
      match,
      watchers,
      inTouch: { rtts },
      me,
    } = session!,
    { start, final = null, results = [] } = match ?? {};
  assert.ok(whole(watchers, 0), `${watchers} watching`);
  assert.ok(
    rtts.every((ms) => ms >= 0 && ms < Infinity),
    `round trips ${rtts}`,
  );
  if (final) assert.ok(!coop.run && whole(final.n, 0) && typeof final.s === 'object', `the match ends at ${final.n}`);
  for (const { crew } of results)
    assert.ok(
      crew.length === 4 &&
        crew.every((c) => Number.isFinite(c) && c >= 0 && c <= MOST_CREW * 2 /* (with an upgrade) */),
      `crew ${crew}`,
    );
  if (!hostTicks) return;
  assert.ok(whole(start!.seed, 0, 0xffffffff), `seed ${start!.seed}`);
  assert.ok(whole(start!.hashEvery, 1), `worlds compared every ${start!.hashEvery}`);
  assert.ok(whole(start!.delayTicks, 1, MAX_DELAY_TICKS), `input delay ${start!.delayTicks}`);
  const { adaptiveDelay, ...numbers } = start!.tune;
  assert.equal(typeof adaptiveDelay, 'boolean');
  for (const [name, v] of Object.entries(numbers)) assert.ok(v >= 0 && v <= 60_000, `${name} ${v}`);
  assert.equal(world!.ships.length, coop.run ? 4 : 2);
  assert.ok(whole(hostTicks.tick, 0), `tick ${hostTicks.tick}`);
  const ours = me === PLAYER_1 ? hostTicks.tick : hostTicks.scheduledTo;
  assert.ok(whole(ackedBy(hostTicks), 0, ours), `they have ours to ${ackedBy(hostTicks)} of ${ours}`);
  for (const { lastRemoteTick } of hostTicks.guests)
    assert.ok(Number.isInteger(lastRemoteTick), `they are at ${lastRemoteTick}`);
  for (const keys of [...hostTicks.inputs, hostTicks.own])
    for (const [t, bits] of keys)
      assert.ok(
        Number.isInteger(t) && Math.abs(t - hostTicks.tick) < 5000 && whole(bits, 0, 511),
        `keys ${bits} at ${t}`,
      );
  for (const [t, h] of hostTicks.hostHashes)
    assert.ok(me !== HOST && hostTicks.nearTick(t) && Number.isInteger(h), `fingerprint ${h} for ${t}`);
}

/** What the game was as a message arrived, to hold it against once it has heard it. */
function asItWas(g: FakeGame) {
  const session = g.online!,
    {
      fight: { hostTicks },
      me,
      matches,
    } = session,
    { state, mode, arena } = g;
  return {
    session,
    hostTicks,
    me,
    matches,
    state,
    mode,
    arena,
    tick: hostTicks?.tick,
    picked: g.coop.run?.picked.slice(),
    won: g.coop.run?.won,
    taken: session.gauntlet.taken.length,
    fought: session.match?.results.length ?? 0,
    keys: hostTicks && [...hostTicks.inputs, hostTicks.own].map((k) => [...k]),
    acked: hostTicks ? ackedBy(hostTicks) : 0,
    watching: session.watcherCount,
    picks: structuredClone(g.picks),
  };
}
type Before = ReturnType<typeof asItWas>;

/** All that was sent is what a game would send, and the world went to nobody who shouldn't have it. */
function sentOnlySense(way: Way, { me, watching }: Before, sent: NetMessage[]) {
  for (const s of sent)
    assert.ok(isReceived(s) && !(s.type === 'pong' && !Number.isFinite(s.ts)), `sent ${JSON.stringify(s)}`);
  if (me !== HOST || (way === 'spectator to host' && !watching))
    assert.ok(!sent.some((s) => s.type === 'snap'), 'gave away the world');
}

/** The message began a match that it may begin, or else did nothing that is out of turn. */
function didOnlyInTurn(way: Way, m: Msg, was: Before, g: FakeGame) {
  const { session, hostTicks, me } = was;
  if (session.fight.hostTicks !== null && session.fight.hostTicks !== hostTicks) return beganInTurn(way, m, was, g);
  didNothingOutOfTurn(way, m, was, g);
  if (me !== SPECTATOR) picksHeld(way, m, was, g);
}

/** The message began a match, or a fight of one: only such a message may, and only when it is due. */
function beganInTurn(way: Way, m: Msg, was: Before, g: FakeGame) {
  const { session, state, matches, me, taken, picks, picked } = was;
  assert.ok(STARTS[way].includes(m.type), `${m.type} started a match`);
  if (way === 'host to guest' && m.type === 'start')
    assert.ok(state === 'menu' || state === 'over', `a match started while ${state}`);
  if (way === 'host to guest' && m.type === 'match')
    assert.deepEqual([state, matches, session.matches], ['menu', 0, m.round], 'back in a match while in another');
  if (m.type === 'choose' || m.type === 'fight')
    assert.deepEqual([state, m.k], ['between', taken], 'ready for another fight');
  if (m.type === 'match') assert.equal(session.fight.hostTicks!.tick, m.n, 'not where the host is');
  if (m.type === 'match' && g.coop.run)
    assert.equal(session.match!.results.length, (m.duels as unknown[]).length, 'fights left out');
  if (m.type === 'start') assert.equal(m.config, session.sameGame.fingerprint, 'a match under another config');
  if (m.type === 'pick')
    assert.deepEqual(
      [!!m.ready, session.sameGame.otherHasOurRules],
      [true, true],
      'the guest is not ready for this game',
    );
  if (me === PLAYER_1)
    assert.ok(session.matches > matches ? picks[me].ready : picked![me] !== null, 'I had not said ready');
}

/** The message began nothing: it went nowhere its type may not, and did nothing to the match under way or its rules. */
function didNothingOutOfTurn(way: Way, m: Msg, was: Before, g: FakeGame) {
  const { session, hostTicks, me, state, mode, arena, tick, won, taken, fought, keys, acked } = was;
  if (g.state !== state) assert.ok(ENDS[way].includes(m.type), `${m.type} went from ${state} to ${g.state}`);
  if (hostTicks && session.fight.hostTicks) {
    assert.equal(hostTicks.tick, tick, `${m.type} moved the match`);
    assert.ok(ackedBy(hostTicks) >= acked, 'they have fewer of our keys than before');
    if (me !== SPECTATOR) {
      assert.deepEqual([...hostTicks.own], keys!.at(-1), `${m.type} changed my keys`);
      if (m.type !== (me === PLAYER_1 ? 'in' : 'ticks') || m.w !== hostTicks.seed)
        assert.deepEqual(
          hostTicks.inputs.map((k) => [...k]),
          keys!.slice(0, -1),
          'keys from another duel',
        );
    }
  }
  if (g.state === 'playing' || way === 'spectator to host')
    assert.deepEqual([g.mode, g.arena], [mode, arena], `${m.type} changed the rules`);
  if (won !== undefined && g.coop.run && g.coop.run.won !== won)
    assert.deepEqual(
      [state, m.k],
      m.type === 'duel' ? ['playing', fought] : ['between', taken],
      'the result of another fight, or past a dock too soon',
    );
}

/** The message, which began nothing, chose nothing for me, and had them ready only for the game as it stands. */
function picksHeld(way: Way, m: Msg, { session, me, matches, picks, watching }: Before, g: FakeGame) {
  const mine = g.picks[me],
    theirs = g.picks[otherPlayer(me)];
  assert.deepEqual({ ...mine, ready: false }, { ...picks[me], ready: false }, `${m.type} changed my pick`);
  assert.ok(!mine.ready || picks[me].ready, `${m.type} said I am ready`);
  if (theirs.ready && !picks[otherPlayer(me)].ready)
    assert.deepEqual(
      [m.type, m.round, m.mode, checkArena(m.arena)],
      ['pick', matches, g.mode, g.arena],
      'they are ready for another game',
    );
  if (way === 'spectator to host') {
    assert.deepEqual(g.picks, picks);
    if (session.watcherCount > watching)
      assert.ok(session.spectators.list[0].playsBy(session.ruleset), 'they watch with another config');
  }
}

/** Plays this many frames. False if the game was given up in one of them. */
function playsOn(g: FakeGame, frames: number): boolean {
  for (let i = 0; i < frames; i++) {
    g.tick(1 / 60);
    if (!g.online) return false;
  }
  return true;
}

for (const way of WAYS) {
  test(`junk, ${way}: nothing throws, is kept, or starts, moves or ends a match out of turn`, () =>
    check(
      cases(way),
      ({ place, msgs }) => {
        const { g, sent, tell } = online(way, place);
        let matched = false;
        for (const { m: written, frames } of msgs) {
          const m = JSON.parse(JSON.stringify(written)) as Msg; // as it travels
          matched ||= m.type === 'match';
          const was = asItWas(g);
          sent.length = 0;
          tell(m);
          wait(100); // (a spectator may draw the picker a moment later)
          sentOnlySense(way, was, sent);
          if (!g.online || g.goingOnline.stranded) {
            assert.ok(LEAVES[way].includes(m.type), `${m.type} ended the game`);
            return;
          }
          picksAreAllowed(g);
          keepsOnlySense(g);

          didOnlyInTurn(way, m, was, g);
          // (A match with the world of another one ends with the first frame that fails.)
          if (!playsOn(g, frames ?? 0)) {
            assert.ok(matched, 'a frame failed');
            return;
          }
        }
        g.goingOnline.leave();
      },
      { runs: way === 'spectator to host' ? 50 : 220 },
    )); // (a spectator has little to say)
}
