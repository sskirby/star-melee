// What the tests of melees played online share.
import type { Room } from './room.ts';
import { states } from './online-room.ts';
import type { FakeGame } from './fakes/game.ts';

/** Everyone in the room, the host first. */
export const all = (r: Room) => r.all((g) => g);
/** These press ready, */
export const theseReady = (r: Pick<Room, 'settle'>, who: readonly Pick<FakeGame, 'online'>[]): void => {
  for (const g of who) g.online!.setReady();
  r.settle();
};
/** ...or everyone in the room, unless `who` says otherwise. */
export const ready = (r: Room, who: FakeGame[] = all(r)): void => theseReady(r, who);
/** The side of each seat of the melee, */
export const sides = ({ seating }: Pick<FakeGame, 'seating'>) => seating.crowd.map((c) => c.side);
/** ...and the budget of each. */
export const budgets = ({ seating }: Pick<FakeGame, 'seating'>) => seating.crowd.map((c) => c.budget);
/** Play until the result of the fight is up on every screen. */
export const playToTheEnd = (r: Room) =>
  r.runUntil(() => states(r).every((s) => s === 'over'), 'the match is over on every screen');
/** These browsers were never here before: they have saved nothing. */
export function nothingSaved(): void {
  globalThis.localStorage = { getItem: () => null, setItem() {} } as unknown as Storage;
}
