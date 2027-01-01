// A battle with a convoy in the real game: the count, and the result.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Fight } from '../../src/sim/fight.ts';
import { damageTransport } from '../../src/sim/convoy.ts';
import { setOut } from '../support/campaign-game.ts';
import { byId } from '../../unit/src/sim/arena.ts';
import { openGame } from '../support/bare-game.ts';
const A = byId('iron_swarm');
const stop = (w: Fight) => damageTransport(w, w.transports[0], 1e6);

// ---------------------------------------------------------------- on the screen

/** The real game, in a fight with a convoy that one ship escorts. */
async function convoyFight() {
  const p = await openGame();
  p.game.setMode('campaign');
  setOut(p.game, 2);
  const c = p.game.campaign.run!,
    at = c.state.places.find((x) => x.kind === 'convoy')!;
  c.state.ark = { row: at.row, col: at.col };
  at.guards = [[A.id]];
  p.game.campaign.onMap((x) => x.act(0));
  p.game.startsIn = 0;
  p.tick(1);
  return p;
}

test('the screen counts the transports that are to be stopped', async () => {
  assert.equal((await convoyFight()).text('hold-clock'), '3 transports to stop');
});

for (const [some, title, says] of [
  [true, 'Convoy stopped', 'You stopped every transport'],
  [false, 'The convoy got away', 'Every transport got away'],
] as const) {
  test(`after a fight with a convoy, the result says: ${title}`, async () => {
    const p = await convoyFight(),
      world = p.game.world!;
    p.tickUntil(() => {
      for (const s of world.ships) s.invuln = 9999;
      for (const t of world.transports) t.hp = 9999;
      if (some && world.transports[0]) stop(world);
      return p.shows('over');
    }, 6000);
    p.assertSays('over', title, says);
  });
}
