// A tow job of the campaign in the real game.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { questsOf } from '../../src/campaign/quests.ts';
import { Fight } from '../../src/sim/fight.ts';
import type { Hulk } from '../../src/sim/entities.ts';
import { setOut } from '../support/campaign-game.ts';
import { openGame } from '../support/bare-game.ts';
import { atGate } from '../../unit/src/sim/tug.set-up.ts';
import { TOW_JOB } from '../../unit/src/campaign/tug.set-up.ts';

test('in the game: the wreck is brought home, or it is gone from the map', async () => {
  for (const side of [0, 1]) {
    const p = await openGame(),
      { game: g } = p;
    g.setMode('campaign');
    setOut(g, 3);
    const c = g.campaign.run!,
      y = c.state.places.find((p) => p.kind === 'tug')!;
    c.state.terrain = [];
    c.state.ark = { row: y.row, col: y.col };
    g.campaign.onMap((one) => one.act(0));
    g.startsIn = 0;
    const w = g.world as Fight & { hulk: Hulk };
    w.hulk = w.hulks[0];
    atGate(w, side);
    for (let i = 0; i < 60 * 6 && g.state === 'playing'; i++) g.tick(1 / 60);
    assert.equal(g.state, 'over');
    assert.match(p.text('over'), side ? /They got the wreck/ : /Towed away/);
    assert.equal('towedOff' in g.campaign.news!, side === 1);
    assert.ok(!c.state.places.includes(y));
  }
});

test('in the game: a ship that burns up is a tow job lost', async () => {
  const p = await openGame(),
    { game: g } = p;
  g.setMode('campaign');
  setOut(g, 3);
  const c = g.campaign.run!;
  c.state.terrain = [];
  c.state.factions = []; // (so that no trust brings blueprints of its own)
  c.state.quests = [TOW_JOB(c)];
  const n = c.state.fleet.length;
  g.campaign.onMap((one) => one.fightFor(questsOf(one)[0]));
  g.startsIn = 0;
  const w = g.world!,
    body = w.centralBody;
  w.arena.place(w.hulks[0], body.x + body.r, body.y);
  for (let i = 0; i < 60 * 6 && g.state === 'playing'; i++) g.tick(1 / 60);
  assert.equal(g.state, 'over');
  assert.match(p.text('over'), /It burned up/);
  assert.ok(c.state.fleet.length <= n && !c.state.fleet.some((s) => s.id === 'nova_ascendant'));
  assert.deepEqual(c.state.quests, []);
});
