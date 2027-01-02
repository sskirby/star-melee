// Rooms of players (unit/src/online/room.ts) in the situations that several tests of online play begin with.
import assert from 'node:assert/strict';
import { room, browser, Room } from './room.ts';
import type { FakeGame } from './fakes/game.ts';
import type { GameState } from '../../../src/match/match-flow.ts';
import type { Received } from '../../../src/online/protocol.ts';
import type { TweakFiles } from '../../../src/config/types.ts';
import { PLAYER_1, PLAYER_2 } from '../../../src/config/players.ts';
import { rulesetOf } from '../../../src/match/ruleset.ts';

export const TALON = 'config/ships/talon_interceptor.json';
export const width = (width: number): TweakFiles => ({ 'config/game.json': { arena: { width } } });

/** The pick `g`'s player would send, with these changes. */
export const pickOf = (g: FakeGame, change: Partial<Extract<Received, { type: 'pick' }>> = {}): Received => {
  return {
    type: 'pick',
    ship: g.picks[g.online!.me].ship,
    ready: false,
    round: g.online!.matches,
    mode: g.mode,
    arena: g.arena,
    ...change,
  };
};
export const states = (r: Room) => r.all((g) => g.state);
export const readies = (g: FakeGame) => g.picks.map((p) => !!p.ready);
export const shipIds = (g: FakeGame) => g.world?.ships.map((s) => s.cfg.id);
export const crews = (g: FakeGame) => g.world!.ships.map((s) => s.crew);
/** Everyone is in the same match, in step, without having had to put any world right. */
export function inStep(r: Room) {
  const hostTicks = r.host.online!.fight.hostTicks!;
  for (const g of r.all((g) => g)) {
    assert.equal(g.state, 'playing');
    assert.deepEqual(shipIds(g), shipIds(r.host));
    assert.equal(g.online!.fight.hostTicks!.resyncs, 0);
    assert.ok(
      g.online!.fight.hostTicks!.tick > hostTicks.tick - 30,
      `tick ${g.online!.fight.hostTicks!.tick}, the host's ${hostTicks.tick}`,
    );
  }
}

// ---------------------------------------------------------------- joining

/** A page loaded before (at 1) or after the update that release 'two' is. */
export const TWO = { id: 'two', at: 2 };

/** A browser whose page was loaded after that update. */
export async function updatedBrowser(files: TweakFiles = {}): Promise<FakeGame> {
  const g = await browser(files);
  g.release = TWO;
  return g;
}

/** Someone else comes to watch, and has all that the host sends them. */
export async function addWatcher(r: Pick<Room, 'watch' | 'settle'>): Promise<FakeGame> {
  const watcher = await browser();
  r.watch(watcher);
  r.settle();
  return watcher;
}
/** A room with this many people: all but the host and the guest watch. */
export async function roomOf(people: number): Promise<Room> {
  const r = await room();
  for (let i = 2; i < people; i++) await addWatcher(r);
  return r;
}
/** A room with a spectator. */
export async function watchedRoom(): Promise<Room> {
  const r = await room();
  await addWatcher(r);
  return r;
}

// ---------------------------------------------------------------- the host's tweaks

/** The host saves these tweaks in the picker, and all who can hear it have them. */
export async function hostSaves(r: Room, files: TweakFiles) {
  const { config, tweaks } = await browser(files);
  r.host.tweaks = tweaks;
  r.host.useRuleset(rulesetOf(config, files));
  r.host.online!.sameGame.rulesetChanged();
  r.settle();
}

// ---------------------------------------------------------------- how a match starts, and ends

/** The host starts a match, as if both players had pressed ready. */
export function startsAsIfReady(host: FakeGame): void {
  for (const pick of host.picks) pick.ready = true;
  host.online!.maybeStart();
}

/** Both players leave the result screen for the picker. */
export function backToPicker(r: Room): void {
  r.host.showMenu();
  r.guest.showMenu();
  r.settle();
}

/** A duel that has just begun, with fingerprint checks off: a drift now is never put right. */
export async function duelUnderway(): Promise<Room> {
  const r = await room();
  r.ready();
  r.run(30);
  checksOff(r);
  return r;
}
/** ...and with a spectator, who came to it. */
export async function watchedDuel(): Promise<Room> {
  const r = await duelUnderway();
  await addWatcher(r);
  return r;
}
export const checksOff = (r: Room) => {
  r.all((g) => {
    g.online!.fight.hostTicks!.hashEvery = 1e9;
  });
};

/** Destroy ship `i` in this browser's copy of the match, which then ends after `ticks` more, not the usual wait. */
export function destroy(g: Pick<FakeGame, 'world'>, i: number, ticks = 1) {
  g.world!.ships[i].alive = false;
  g.world!.endTimer = (ticks - 0.5) * g.world!.dt; // half a tick short, so rounding can't add one
}

/** End the host's match with its last keys lost on the way: the guest has its ending, but is held up short of it. */
export async function endWithoutLastKeys(): Promise<Room> {
  const r = await duelUnderway();
  // What the host plays stops getting through. The guest can play up to the last tick it was told of, then waits.
  r.hostLink.loses = (m) => m.type === 'ticks';
  const { tick } = r.host.online!.fight.hostTicks!;
  destroy(r.host, 1, 6);
  r.runUntil(() => r.host.state === 'over', "the host's match is over");
  r.run(20);
  assert.deepEqual(
    [r.guest.state, r.guest.online!.fight.hostTicks!.tick],
    ['playing', tick],
    'the guest waits for ticks that were lost',
  );
  return r;
}

// ---------------------------------------------------------------- a guest lost in the middle of a match, and back

/** A match under way with a guest who has a token, so that it can come back, and a spectator. */
export async function withToken(begin: () => Promise<Room> = duelUnderway): Promise<Room> {
  const r = await begin();
  r.hostLink.token = r.guestLink.token = 'secret';
  if (!r.watchers.length) {
    r.watch(await browser());
    r.settleTo(() => r.watchers[0].state === r.host.state, 'the spectator has the match');
  }
  return r;
}
/** The guest's page closes, and says so. */
export function guestPageCloses(r: Room): void {
  r.guest.online!.close(true);
  r.settle();
}
/** The guest is back, from a page of its own, and has what the host sent it. */
export async function backAgain(r: Room, files: TweakFiles = {}, name = ''): Promise<FakeGame> {
  const guest = await browser(files);
  guest.myName = name;
  r.rejoin(guest);
  r.settleTo(() => r.host.online!.lostGuest === null, 'the guest has the match');
  r.settle();
  return guest;
}

// ---------------------------------------------------------------- losing the other side

/** The host's room is open, waiting for another player, for this reason. */
export function waitsForGuest(host: FakeGame, reason: string) {
  assert.deepEqual(
    [host.online?.waiting, host.state, host.overlay, host.left, host.awaiting],
    [true, 'menu', 'online', null, { reason, broker: 'back' }],
  );
}

/** This player's game is over, for this reason, but the fight stays on screen, standing still. The host's room is open again (`waiting`). */
export function standsStill(
  g: FakeGame,
  reason: string,
  { waiting = false, keepInvite }: { waiting?: boolean; keepInvite?: boolean } = {},
) {
  assert.deepEqual(
    [g.state, g.goingOnline.stranded, g.left, g.online!.waiting, g.online!.closed],
    ['stopped', { reason, keepInvite }, null, waiting, !waiting],
  );
  assert.ok(g.world, 'the fight is still there');
}

/** Play the duel under way to its end: the guest's ship is destroyed. */
export function finish(r: Room, state: GameState = 'over') {
  destroy(r.host, 1);
  r.runUntil(() => states(r).every((s) => s === state), `the duel is over on every screen (${state})`);
}

// ---------------------------------------------------------------- pausing

/** This player presses pause in the match under way, */
export function pause(g: Pick<FakeGame, 'online'>): void {
  g.online!.fight.hostTicks!.request = 'pause';
}
/** ...and resume. */
export function resume(g: Pick<FakeGame, 'online'>): void {
  g.online!.fight.hostTicks!.request = 'resume';
}
/** Whether the match stands paused on every screen. */
export const allPaused = (r: Room) => r.all((g) => g.online!.fight.hostTicks!.paused).every(Boolean);

// ---------------------------------------------------------------- one page by itself

/** Only this player's page goes on, for `frames` frames of `dt` seconds. `each`: what happens after every frame. */
export function goesOnAlone(g: FakeGame, frames: number, { dt = 1 / 60, each = () => {} } = {}): void {
  for (let i = 0; i < frames; i++) {
    g.tick(dt);
    each();
  }
}

/** Only these pages go on, and what they send arrives. */
export function playOnly(r: Room, who: FakeGame[], frames: number): void {
  for (let i = 0; i < frames; i++) {
    for (const g of who) g.tick(1 / 60);
    r.settle();
  }
}

/** Only this player's page goes on, frame by frame, until `done`. `each`: what happens after every frame. */
export function tickUntil(g: FakeGame, done: () => boolean, what: string, each: () => void = () => {}): void {
  for (let i = 0; !done(); i++) {
    assert.ok(i < 600, `still waiting until ${what}`);
    g.tick(1 / 60);
    each();
  }
}

// ---------------------------------------------------------------- a gauntlet for two

/** Both take the first thing that they are offered. */
export function bothTakeFirst(r: Pick<Room, 'settle'> & Record<'host' | 'guest', Pick<FakeGame, 'coop'>>): void {
  r.host.coop.choose(PLAYER_1, 0);
  r.guest.coop.choose(PLAYER_2, 0);
  r.settle();
}
