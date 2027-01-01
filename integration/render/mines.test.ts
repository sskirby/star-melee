// How mines are drawn.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { campaignRules } from '../../src/config/campaign-rules.ts';
import { loadConfig } from '../../src/config/config.ts';
import { Fight } from '../../src/sim/fight.ts';
import { seated, unhurt } from '../../unit/src/sim/arena.ts';
import { openGame } from '../support/bare-game.ts';
import { drawnMatch, play } from '../support/scene-game.ts';
import { readJson } from '../../unit/support/helpers.ts';

const loaded = loadConfig(readJson),
  { ships } = loaded,
  campaign = campaignRules(loaded),
  spec = campaign.mines;

/** A fight with three mines, drawn, with both ships far out of their way. */
async function minefield() {
  const { game: g } = await openGame();
  const w = drawnMatch(g, seated(ships.slice(0, 2), { humans: [true, true] }), { mines: { count: 3, spec } });
  unhurt(w.ships);
  w.ships.forEach((s, i) => w.arena.place(s, i ? 2300 : -2300, 1250));
  play(g, 3);
  const [m] = w.mines,
    view = g.renderer.views.get(m.id) as unknown as MineView;
  return { g, w, m, view };
}
type MineView = { ring: { opacity: number }; update(e: object, w: Fight, dt: number): void };

test('each mine is drawn', async () => {
  const { g, w } = await minefield();
  assert.deepEqual(
    w.mines.map((one) => g.renderer.views.has(one.id)),
    [true, true, true],
  );
});

test("a mine's ring flashes once it is set off", async () => {
  const { w, m, view } = await minefield(),
    faint = view.ring.opacity;
  const looks = [0.1, 0.13, 0.16, 0.19].map((time) => {
    view.update({ ...m, fuse: 0.3 }, { ...w, time } as unknown as Fight, 0);
    return view.ring.opacity;
  });
  assert.ok(Math.max(...looks) > faint * 2);
});

test('a mine that has gone off is freed', async () => {
  const { g, w, m } = await minefield();
  m.fuse = 0.001;
  play(g, 3);
  assert.deepEqual([w.mines.length, g.renderer.views.has(m.id)], [2, false]);
});
