// A battle with a convoy in the real game: the count, and the result.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Fight } from '../../src/sim/fight.ts';
import { damageTransport } from '../../src/sim/missions/convoy.ts';
import { battleAt, onNewMap, tickUnhurt } from '../support/campaign-game.ts';
import { byId } from '../../unit/src/sim/arena.ts';
const A = byId('iron_swarm');
const stop = (w: Fight) => damageTransport(w, w.transports[0], 1e6);

// ---------------------------------------------------------------- on the screen

/** The real game, in a fight with a convoy that one ship escorts. */
async function convoyFight() {
  const { p, c } = await onNewMap(2);
  battleAt(p, c, 'convoy', { guards: [A.id] });
  p.tick(1);
  return p;
}

test('the screen counts the transports that are to be stopped', async () => {
  assert.equal((await convoyFight()).text('hold-clock'), '3 transports to stop');
});

/** No transport is shot to pieces, but that the first one left is stopped, if they are to be. */
function holdTransports(world: Fight, stopped: boolean): void {
  for (const t of world.transports) t.hp = 9999;
  if (stopped && world.transports[0]) stop(world);
}

for (const [some, title, says] of [
  [true, 'Convoy stopped', 'You stopped every transport'],
  [false, 'The convoy got away', 'Every transport got away'],
] as const) {
  test(`after a fight with a convoy, the result says: ${title}`, async () => {
    const p = await convoyFight(),
      world = p.game.world!;
    tickUnhurt(
      p,
      () => {
        holdTransports(world, some);
        return p.shows('over');
      },
      6000,
    );
    p.assertSays('over', title, says);
  });
}
