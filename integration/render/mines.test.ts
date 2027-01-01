// How mines are drawn.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { campaignRules } from '../../src/config/campaign-rules.ts';
import { loadConfig } from '../../src/config/config.ts';
import { Fight } from '../../src/sim/fight.ts';
import { seated } from '../../unit/src/sim/arena.ts';
import { openGame } from '../support/bare-game.ts';
import { readJson } from '../../unit/support/helpers.ts';

const loaded = loadConfig(readJson),
  { ships } = loaded,
  campaign = campaignRules(loaded),
  spec = campaign.mines;

test('each mine is drawn, its ring flashes once it is set off, and it is freed after', async () => {
  const { game: g } = await openGame();
  g.newWorld(seated(ships.slice(0, 2), { humans: [true, true] }), 2, { mines: { count: 3, spec } });
  g.state = 'playing';
  g.setRendering(true);
  const w = g.world!,
    play = () => {
      for (let k = 0; k < 3; k++) g.tick(1 / 60);
    };
  w.ships.forEach((s, i) => {
    s.invuln = 999;
    w.arena.place(s, i ? 2300 : -2300, 1250);
  });
  play();
  const [m] = w.mines,
    view = g.renderer.views.get(m.id) as unknown as {
      ring: { opacity: number };
      update(e: object, w: Fight, dt: number): void;
    },
    faint = view.ring.opacity;
  const looks = [0.1, 0.13, 0.16, 0.19].map((time) => {
    view.update({ ...m, fuse: 0.3 }, { ...w, time } as unknown as Fight, 0);
    return view.ring.opacity;
  });
  assert.ok(Math.max(...looks) > faint * 2);
  m.fuse = 0.001;
  play();
  assert.deepEqual([w.mines.length, g.renderer.views.has(m.id)], [2, false]);
});
