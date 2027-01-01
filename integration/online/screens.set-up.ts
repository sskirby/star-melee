// What the tests of a player's screens in online play (screens*.test.ts) begin with (not a test file itself): the real Game
// (integration/support/bare-game.ts) at one end of a room, and a FakeGame, which has no screens, at the other.
import assert from 'node:assert/strict';
import { openGame, type BareGame } from '../support/bare-game.ts';
import { browser, meet, Room } from '../../unit/src/online/room.ts';
import { destroy as destroyShip } from '../../unit/src/online/online-room.ts';
import type { FakeGame } from '../../unit/src/online/fakes/game.ts';
import type { Game } from '../../src/app/main.ts';
import type { TweakFiles } from '../../src/config/types.ts';

/** This browser hosts, and someone has joined: `them`. */
export async function hosting({ host, guest }: { host?: TweakFiles; guest?: TweakFiles } = {}) {
  const p = await openGame({ tweaks: host }),
    r = await meet(p.game, await browser(guest));
  return { p, r, them: r.guest };
}

/** This browser has joined a host: `them`. */
export async function joined({ host, guest }: { host?: TweakFiles; guest?: TweakFiles } = {}) {
  const p = await openGame({ tweaks: guest }),
    r = await meet(await browser(host), p.game);
  return { p, r, them: r.host };
}

export type Hosting = Awaited<ReturnType<typeof hosting>>;
export type Joined = Awaited<ReturnType<typeof joined>>;
export type Duel = (Hosting | Joined)['r'];

/** Both press ready, and a duel is under way. */
export async function dueling<S extends Hosting | Joined>(sit: () => Promise<S>): Promise<S> {
  const seat = await sit(),
    r: Duel = seat.r;
  r.ready();
  r.run(10); // (every frame draws both sides' screens: no more of them than it takes)
  assert.deepEqual([r.host.state, r.guest.state], ['playing', 'playing']);
  return seat;
}

export const SEATS = [
  ['host', hosting],
  ['guest', joined],
] as const;

/** `destroy` of online-room.ts, for the real Game too: it ends the match `ticks` from now, not after the usual wait. */
export const destroy = (g: Game | FakeGame, i: number, ticks?: number) => destroyShip(g, i, ticks);

/** Which picks show as ready, on the host's screen, the guest's, and every spectator's. */
export const readyOnEach = (r: Duel) => r.all((g) => g.picks.map((x) => !!x.ready));

/** Someone else comes to watch, and has all that the host sends them. */
export async function addWatcher(r: Pick<Room, 'watch' | 'settle'>): Promise<FakeGame> {
  const watcher = await browser();
  r.watch(watcher);
  r.settle();
  return watcher;
}

/** A guest who has just paused a duel: the host has not heard of it yet. */
export async function justPaused() {
  const m = await dueling(joined);
  m.p.press('Escape');
  return m;
}

/** The host wins the duel, on both screens. */
export function hostWins(r: Duel, then = 'over'): void {
  destroy(r.host, 1);
  r.runUntil(() => r.host.state === then && r.guest.state === then, `both are ${then}`);
}

/** `seconds` of this screen alone: the other page doesn't run. */
export const alone = (p: BareGame, seconds: number) => p.tick(Math.round(seconds * 60));

/** Whether this button shows the bar that fills as it is held. */
export const filled = (p: BareGame, id: string): boolean => p.html(`id="${id}"`).includes('linear-gradient');

/** A duel that the host has won, on the guest's screen. */
export async function lostAsGuest() {
  const m = await dueling(joined);
  hostWins(m.r);
  return m;
}

/** The player of this browser plays by touch from now on. */
export function byTouch({ game }: BareGame): void {
  game.touchUi = true;
  game.render();
}
