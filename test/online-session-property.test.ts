// Whatever the other browser sends, an online game (OnlineSession in src/online.ts) takes only what
// makes sense, as one property. Two kinds of junk arrive in every situation: real messages with a
// field or two spoiled, which get past the first checks, and any old values under a known name.
// What honest messages do is in test/online-session.test.ts. A match's world is sent as it was, and
// snapshots and tweaks not at all: test/net.test.ts and test/tweaks.test.ts test those.
import { checkArena } from '../src/arena-choice.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fc from 'fast-check';
import { check, seldom } from './property.ts';
import { Room, shipped, wait, type RoomLink } from './room.ts';
import { FakeGame } from './fakes/game.ts';
import { RANDOM_SHIP } from '../src/picks.ts';
import { MAX_DELAY_TICKS, SPECTATOR, type Channel, type Lockstep } from '../src/net.ts';
import { teamFits } from '../src/teams.ts';
import { isReceived, PROTOCOL_VERSION, type NetMessage, type Received } from '../src/protocol.ts';

type Msg = { type: Received['type'] } & Record<string, unknown>;
/** Whose messages, and who takes them: the host hears its spectators on connections of their own. */
type Way = 'guest to host' | 'host to guest' | 'host to spectator' | 'spectator to host';
const WAYS: Way[] = ['guest to host', 'host to guest', 'host to spectator', 'spectator to host'];

/** The game with its eight cheapest ships: each case makes a new game, and all 36 would take most of the time. */
const config = { ...shipped, ships: shipped.ships.toSorted((a, b) => a.score - b.score).slice(0, 8) };
const ids = config.ships.map((s) => s.id);
const TEAMS = [[ids[0], ids[2]], [ids[1], ids[3]]];
/** A browser, not online yet. (Not with the teams it draws, so that the cases stay the same when that changes.) */
function player(): FakeGame {
  const g = new FakeGame(config);
  TEAMS.forEach((team, i) => { g.picks[i].team = team; });
  return g;
}

/** Everything said, each way, in an online game with a duel and the first duel of a team battle, and someone watching. */
function eavesdrop(): Record<Way, Msg[]> {
  const r = new Room(player(), player());
  r.watch(player());
  const hello: Msg = { type: 'hello', v: PROTOCOL_VERSION, config: r.host.online!.configHash };
  const said = Object.fromEntries(WAYS.map((w) => [w, [hello]])) as Record<Way, Msg[]>;
  const listen = ([one, other]: RoomLink[], ways: [Way, Way]) => [one, other].forEach((link, i) => {
    for (const json of link.sending) said[ways[i]].push(JSON.parse(json) as Msg);
    link.loses = (m) => { said[ways[i]].push(JSON.parse(JSON.stringify(m)) as Msg); return false; };
  });
  listen(r.links.slice(0, 2), ['host to guest', 'guest to host']);
  listen(r.links.slice(2), ['host to spectator', 'spectator to host']);
  r.settle();
  const fight = () => {
    r.run(60);
    r.host.world!.ships[1].alive = false;
    r.host.world!.endTimer = r.host.world!.dt;
    r.runUntil(() => r.all((g) => g.state).every((s) => s === 'over' || s === 'between'), 'the duel has ended');
  };
  r.host.setArena({ hazards: 'high' });
  r.guest.setArena({ hazards: 'low' });
  r.settle();
  r.ready();
  r.run(20);
  r.watch(player());
  listen(r.links.slice(4), ['host to spectator', 'spectator to host']);
  r.settle();
  fight();
  r.host.showMenu();
  r.guest.showMenu();
  r.host.setMode('team');
  r.settle();
  r.guest.setMode('duel');
  r.settle();
  r.guest.setMode('team');
  for (const g of [r.host, r.guest]) for (const hidden of [true, false]) g.hide(hidden);
  r.settle();
  r.ready();
  fight();
  for (const g of [r.host, r.guest]) g.online!.sendNextReady();
  r.pass(1);
  // The guest is lost, and back.
  r.hostLink.token = 'secret';
  r.hostLink.drop();
  r.rejoin(player());
  listen([r.hostLink, r.guestLink], ['host to guest', 'guest to host']);
  r.settle();
  r.guest.online!.close(true);
  r.settle();
  r.rejoin(player());
  listen([r.hostLink, r.guestLink], ['host to guest', 'guest to host']);
  r.settle();
  r.guest.leaveOnline();
  r.settle();
  // One of each keys message will do: they are most of the talk, and all alike.
  for (const w of WAYS) said[w] = said[w].filter((m, i, all) => !['in', 'ticks', 'feed', 'ping', 'pong'].includes(m.type) || all.findIndex((o) => o.type === m.type) === i);
  // The guest ready for a first match, in either mode: the picks above were for other rounds and hazards.
  const { ship, budget, team } = r.guest.picks[1];
  for (const mode of ['duel', 'team']) said['guest to host'].push(...Array<Msg>(4).fill({ type: 'pick', ship, budget, team, ready: true, round: 0, mode, arena: { hazards: 'normal', rule: null } }));
  // Nobody drifted, so nobody asked for this.
  for (const w of ['guest to host', 'spectator to host'] as const) said[w].push({ type: 'resync' });
  return said;
}
const said = eavesdrop();

/** The first message of this way and type. */
const heard = (way: Way, type: Msg['type'], fits: (m: Msg) => boolean = () => true): Msg => {
  const m = said[way].find((m) => m.type === type && fits(m));
  assert.ok(m, `nobody said ${type}, ${way}`);
  return m;
};

// ---------------------------------------------------------------- junk

const word = fc.constantFrom('random', 'duel', 'team', 'low', 'normal', 'high', '__proto__', 'constructor', '', ids[0], ids[1]);
const number = fc.oneof(fc.integer({ min: -3, max: 60 }), fc.integer(), fc.double(), fc.constantFrom(2 ** 53, -1e12));
const junk: fc.Arbitrary<unknown> = fc.oneof(
  word, number, fc.boolean(), fc.constantFrom(null, undefined),
  fc.array(fc.oneof(number, word, fc.array(word, { maxLength: 4 })), { maxLength: 4 }),
  fc.anything({ maxDepth: 2 }),
);
/** Every name a field goes by, but the world's. */
const FIELDS = [...new Set(Object.values(said).flat().flatMap((m) => Object.keys(m)))].filter((f) => f !== 'type' && f !== 's');
/** Little can go wrong with these, and some end the game, and so the case. */
const SELDOM = ['hello', 'bye', 'welcome', 'ping', 'pong', 'watchers'];
/** (Whole worlds and config files, tested elsewhere.) */
const LEFT_OUT = ['tweaks', 'snap'];
const TYPES = [...new Set(Object.values(said).flat().map((m) => m.type))].filter((t) => !LEFT_OUT.includes(t));

const nonsense: fc.Arbitrary<Msg> = fc.tuple(fc.constantFrom(...TYPES), fc.dictionary(fc.constantFrom(...FIELDS), junk, { maxKeys: 8 })).map(([type, fields]) => ({ ...fields, type }));
/** Where in a message there is something to spoil: field names and places in lists, but nothing in a world. */
function places(v: unknown, at: string[] = []): string[][] {
  if (typeof v !== 'object' || v === null || at.length > 3) return [];
  return Object.keys(v).slice(0, Array.isArray(v) ? 2 : 12).filter((k) => at.length || (k !== 'type' && k !== 's'))
    .flatMap((k) => [[...at, k], ...places((v as Record<string, unknown>)[k], [...at, k])]);
}
/** Something else of the same kind, or anything. */
function insteadOf(v: unknown): fc.Arbitrary<unknown> {
  const alike = typeof v === 'number' ? fc.oneof(fc.constantFrom(0, v - 1, v + 1, -v, v + 0.5), number)
    : typeof v === 'string' ? word
    : typeof v === 'boolean' ? fc.constant(!v)
    : Array.isArray(v) ? fc.constantFrom([], v.slice(1), [...v, ...v])
    : junk;
  return fc.oneof(alike, junk);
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
  const byType = [...Map.groupBy(said[way].filter((m) => !LEFT_OUT.includes(m.type)), (m) => m.type)];
  return fc.oneof(...byType.map(([type, ms]) => ({ weight: SELDOM.includes(type) ? 1 : 6, arbitrary: fc.constantFrom(...ms) }))).chain((m) => {
    const all = places(m);
    if (!all.length) return fc.constant(m);
    const one = fc.constantFrom(...all).chain((at) => insteadOf(at.reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], m)).map((v) => [at, v] as const));
    return fc.oneof({ weight: 1, arbitrary: fc.constant([]) }, { weight: 4, arbitrary: fc.array(one, { minLength: 1, maxLength: 2 }) }).map((spoiled) => spoiled.reduce((copy, [at, v]) => spoil(copy, at, v), m));
  });
};

/** Where the game stands when the junk starts. */
const PLACES = ['picker', 'ready for a duel', 'ready for a duel, the guest with another config', 'ready for a team battle', 'duel', 'team battle', 'between duels', 'ready for the next duel', 'result', 'result of a team battle'] as const;
type Place = typeof PLACES[number];
interface Case { place: Place; msgs: { m: Msg; frames: number | undefined }[] }
const cases = (way: Way): fc.Arbitrary<Case> => fc.record({
  place: fc.constantFrom(...PLACES),
  msgs: fc.array(fc.record({ m: fc.oneof({ weight: 6, arbitrary: nearly(way) }, { weight: 2, arbitrary: fc.constantFrom(...WAYS).chain(nearly) }, { weight: 1, arbitrary: nonsense }), frames: seldom(fc.integer({ min: 1, max: 5 }), 3) }), { minLength: 1, maxLength: 25, size: 'max' }),
});

/** A browser online on its own at this place, having heard nothing but the truth, and how to send to it. */
function online(way: Way, place: Place): { g: FakeGame; sent: NetMessage[]; tell: (m: Msg) => void } {
  const g = player();
  const sent: NetMessage[] = [];
  const channel = (): Channel => ({ send: (m) => { sent.push(m); }, close() {}, onMessage() {}, onClose() {} });
  // (A guest who is back in a match it was lost from: a 'match' means nothing to any other.)
  const link = Object.assign(channel(), { onSpectator: null as ((ch: Channel) => boolean) | null, back: way === 'host to guest' });
  const me = way === 'host to guest' ? 1 : way === 'host to spectator' ? SPECTATOR : 0;
  g.connectOnline(link, me, 'TEST');
  const hear = (m: Msg) => link.onMessage(m as Received);
  let tell = hear;
  if (way === 'spectator to host') {
    const ch = channel();
    assert.ok(link.onSpectator!(ch));
    tell = (m) => ch.onMessage(m as Received);
    if (place !== 'picker') tell(heard(way, 'hello'));
    if (place !== 'picker' && place !== 'duel') tell(heard(way, 'watch')); // (in the duel, not watching yet)
  }
  const from: Way = me === 0 ? 'guest to host' : way;
  hear(heard(from, 'hello'));
  if (place === 'picker') return { g, sent, tell };

  const mode = ['ready for a team battle', 'team battle', 'between duels', 'ready for the next duel', 'result of a team battle'].includes(place) ? 'team' : 'duel';
  if (me !== SPECTATOR) {
    hear({ type: 'mode', mode });
    g.pick({ ready: place.startsWith('ready for a ') });
  }
  if (place.endsWith('another config') && me === 0) hear({ ...heard(from, 'hello'), config: 'old' });
  if (place.startsWith('ready for a ')) return { g, sent, tell };
  if (me === 0) {
    hear({ ...heard(from, 'pick'), mode, arena: g.arena, ready: true, round: 0 });
    g.online!.setReady();
  } else if (me === 1) hear(heard(from, 'start', (m) => m.mode === mode));
  else hear(heard(from, 'match', (m) => (m.start as Msg).mode === mode));
  assert.equal(g.state, 'playing');
  if (place === 'duel' || place === 'team battle') return { g, sent, tell };

  if (me === 0) { g.world!.ships[1].alive = false; g.world!.over = true; g.tick(1 / 60); }
  else if (mode === 'team') hear(heard(from, 'duel'));
  else hear({ ...heard(from, 'over'), n: 0 });
  assert.equal(g.state, mode === 'team' ? 'between' : 'over');
  if (place === 'ready for the next duel') g.online!.sendNextReady();
  if (place === 'result of a team battle') endBattle(g, hear);
  return { g, sent, tell };
}

/** Between duels: player 2 loses the ones still to come too. */
function endBattle(g: FakeGame, hear: (m: Msg) => void) {
  const session = g.online!;
  while (g.state === 'between') {
    session.sendNextReady();
    if (session.watching) hear({ ...session.start, type: 'match', start: { ...session.start, type: 'start' }, duels: session.results, n: 0, tally: [0, 0, 0] });
    else hear({ type: 'next', k: g.teamBattle.match!.duels.length });
    assert.equal(g.state, 'playing');
    if (session.me === 0) { g.world!.ships[1].alive = false; g.world!.over = true; g.tick(1 / 60); }
    else hear({ type: 'duel', k: g.teamBattle.match!.duels.length, crew: [1, 0], energy: [0, 0] });
  }
  assert.equal(g.state, 'over');
}

/** Nothing a player couldn't have chosen in their own picker shows in it. */
function picksAreAllowed(g: FakeGame) {
  const { ships, teams } = g.config;
  for (const [i, p] of g.picks.entries()) {
    assert.ok(p.ship === RANDOM_SHIP || g.shipById(p.ship), `ship ${p.ship}`);
    assert.ok(Number.isInteger(p.budget) && p.budget >= teams.minBudget && p.budget <= teams.maxBudget, `budget ${p.budget}`);
    assert.ok(Array.isArray(p.team) && p.team.length && p.team.every((id) => g.shipById(id)), `team ${p.team}`);
    assert.equal(typeof p.ready, 'boolean');
    // (Spectators only look on: the host has checked it.)
    if (g.mode === 'team' && p.ready && !g.online?.watching && i !== g.online?.me) assert.ok(teamFits(p.team, p.budget, ships, teams), `ready with ${p.team} for ${p.budget}`);
  }
  assert.ok(['duel', 'team'].includes(g.mode), `mode ${g.mode}`);
  assert.deepEqual(checkArena(g.arena), g.arena);
}

/** The messages that may start a match or duel, for each kind of listener... */
const STARTS: Record<Way, string[]> = { 'guest to host': ['pick', 'next'], 'host to guest': ['start', 'next', 'match'], 'host to spectator': ['match'], 'spectator to host': [] };
/** ...that may end one (the host's word on it can wait, until they send something from the picker)... */
const ENDS: Record<Way, string[]> = { 'guest to host': [], 'host to guest': ['over', 'duel', 'pick', 'mode', 'arena'], 'host to spectator': ['over', 'duel', 'view'], 'spectator to host': [] };
/** ...and that may end the game. */
const LEAVES: Record<Way, string[]> = { 'guest to host': ['hello', 'bye'], 'host to guest': ['hello', 'bye'], 'host to spectator': ['hello', 'bye'], 'spectator to host': [] };

const MOST_CREW = Math.max(...config.ships.map((c) => c.crewMax ?? c.crew)), MOST_ENERGY = Math.max(...config.ships.map((c) => c.energy.max));
const whole = (v: unknown, least: number, most = Infinity) => Number.isInteger(v) && (v as number) >= least && (v as number) <= most;

/** The first of our ticks, or of our keys, that the other side has not said it has. */
const ackedBy = (lock: Lockstep) => (lock.guests[0] ?? lock).acked;

/** What the session keeps of what it was told is what it can use. */
function keepsOnlySense({ online: session, world, teamBattle }: FakeGame) {
  const { lock, start, watchers, rtts, guestConfig, final, results, me } = session!;
  assert.ok(whole(watchers, 0), `${watchers} watching`);
  assert.ok(rtts.every((ms) => ms >= 0 && ms < Infinity), `round trips ${rtts}`);
  assert.equal(typeof guestConfig, 'string');
  if (final) assert.ok(!teamBattle.match && whole(final.n, 0) && typeof final.s === 'object', `the match ends at ${final.n}`);
  for (const { crew, energy } of results) {
    assert.ok(crew.length === 2 && crew.every((c) => Number.isFinite(c) && c >= 0 && c <= MOST_CREW), `crew ${crew}`);
    assert.ok(energy.length === 2 && energy.every((e) => e === null || (e >= 0 && e <= MOST_ENERGY)), `energy ${energy}`);
  }
  if (!lock) return;
  assert.ok(whole(start!.seed, 0, 0xffffffff), `seed ${start!.seed}`);
  assert.ok(whole(start!.hashEvery, 1), `worlds compared every ${start!.hashEvery}`);
  assert.ok(whole(start!.delayTicks, 1, MAX_DELAY_TICKS), `input delay ${start!.delayTicks}`);
  const { adaptiveDelay, ...numbers } = start!.tune;
  assert.equal(typeof adaptiveDelay, 'boolean');
  for (const [name, v] of Object.entries(numbers)) assert.ok(v >= 0 && v <= 60_000, `${name} ${v}`);
  assert.equal(world!.ships.length, 2);
  assert.ok(whole(lock.tick, 0), `tick ${lock.tick}`);
  const ours = me === 0 ? lock.tick : lock.scheduledTo;
  assert.ok(whole(ackedBy(lock), 0, ours), `they have ours to ${ackedBy(lock)} of ${ours}`);
  for (const { lastRemoteTick } of lock.guests) assert.ok(Number.isInteger(lastRemoteTick), `they are at ${lastRemoteTick}`);
  for (const keys of [...lock.inputs, lock.own]) for (const [t, bits] of keys) assert.ok(Number.isInteger(t) && Math.abs(t - lock.tick) < 5000 && whole(bits, 0, 127), `keys ${bits} at ${t}`);
  for (const [t, h] of lock.hostHashes) assert.ok(me !== 0 && lock.nearTick(t) && Number.isInteger(h), `fingerprint ${h} for ${t}`);
}

for (const way of WAYS) {
  test(`junk, ${way}: nothing throws, is kept, or starts, moves or ends a match out of turn`, () => check(cases(way), ({ place, msgs }) => {
    const { g, sent, tell } = online(way, place);
    for (const { m: written, frames } of msgs) {
      const m = JSON.parse(JSON.stringify(written)) as Msg; // as it travels
      const session = g.online!, { lock, me, matches } = session, { state, mode, arena } = g;
      const tick = lock?.tick, saidNext = session.next?.me, duels = g.teamBattle.match?.duels.length;
      const keys = lock && [...lock.inputs, lock.own].map((k) => [...k]), acked = lock ? ackedBy(lock) : 0, watching = session.watcherCount;
      const picks = structuredClone(g.picks);
      sent.length = 0;
      tell(m);
      wait(100); // (a spectator may draw the picker a moment later)
      for (const s of sent) assert.ok(isReceived(s) && !(s.type === 'pong' && !Number.isFinite(s.ts)), `sent ${JSON.stringify(s)}`);
      if (me !== 0 || (way === 'spectator to host' && !watching)) assert.ok(!sent.some((s) => s.type === 'snap'), 'gave away the world');
      if (!g.online || g.parted) {
        assert.ok(LEAVES[way].includes(m.type), `${m.type} ended the game`);
        return;
      }
      picksAreAllowed(g);
      keepsOnlySense(g);

      const began = session.lock !== null && session.lock !== lock;
      if (began) {
        assert.ok(STARTS[way].includes(m.type), `${m.type} started a match`);
        if (way === 'host to guest' && m.type === 'start') assert.ok(state === 'menu' || state === 'over', `a match started while ${state}`);
        if (way === 'host to guest' && m.type === 'match') assert.deepEqual([state, matches, session.matches], ['menu', 0, m.round], 'back in a match while in another');
        if (m.type === 'next') assert.deepEqual([state, m.k], ['between', duels], 'ready for another duel');
        if (m.type === 'match') assert.equal(session.lock!.tick, m.n, 'not where the host is');
        if (m.type === 'match' && g.teamBattle.match) assert.equal(g.teamBattle.match.duels.length, (m.duels as unknown[]).length, 'duels left out');
        if (m.type === 'start') assert.equal(m.config, session.configHash, 'a match under another config');
        if (m.type === 'pick') assert.deepEqual([!!m.ready, session.guestConfig], [true, session.configHash], 'the guest is not ready for this game');
        if (m.type === 'next' || me === 0) assert.ok(session.matches > matches ? picks[me].ready : saidNext, 'I had not said ready');
      } else {
        if (g.state !== state) assert.ok(ENDS[way].includes(m.type), `${m.type} went from ${state} to ${g.state}`);
        if (lock && session.lock) {
          assert.equal(lock.tick, tick, `${m.type} moved the match`);
          assert.ok(ackedBy(lock) >= acked, 'they have fewer of our keys than before');
          if (me !== SPECTATOR) {
            assert.deepEqual([...lock.own], keys![2], `${m.type} changed my keys`);
            if (m.type !== (me === 0 ? 'in' : 'ticks') || m.w !== lock.seed) assert.deepEqual(lock.inputs.map((k) => [...k]), keys!.slice(0, 2), 'keys from another duel');
          }
        }
        if (g.state === 'playing' || way === 'spectator to host') assert.deepEqual([g.mode, g.arena], [mode, arena], `${m.type} changed the rules`);
        if (g.teamBattle.match && g.teamBattle.match.duels.length !== duels) assert.deepEqual([state, m.k], ['playing', duels], 'the result of another duel');
      }
      if (me !== SPECTATOR && !began) {
        const mine = g.picks[me], theirs = g.picks[1 - me];
        assert.deepEqual({ ...mine, ready: false }, { ...picks[me], ready: false }, `${m.type} changed my pick`);
        assert.ok(!mine.ready || picks[me].ready, `${m.type} said I am ready`);
        if (theirs.ready && !picks[1 - me].ready) assert.deepEqual([m.type, m.round, m.mode, checkArena(m.arena)], ['pick', matches, g.mode, g.arena], 'they are ready for another game');
        if (way === 'spectator to host') {
          assert.deepEqual(g.picks, picks);
          if (session.watcherCount > watching) assert.equal(session.spectators[0].config, session.configHash, 'they watch with another config');
        }
      }
      for (let i = 0; i < (frames ?? 0); i++) g.tick(1 / 60);
    }
    g.leaveOnline();
  }, { runs: way === 'spectator to host' ? 50 : 220 })); // (a spectator has little to say)
}
