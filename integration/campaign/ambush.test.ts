// An ambush in the real game: its gates, on both sides of the player.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { radians } from '../../src/maths/angles.ts';
import { campaignRules } from '../../src/config/campaign-rules.ts';
import { loadConfig } from '../../src/config/config.ts';
import type { Gate } from '../../src/sim/world.ts';
import { GateView } from '../../src/render/views/gate.ts';
import type { ViewHost } from '../../src/render/views/view.ts';
import { setOut } from '../support/campaign-game.ts';
import { byId, seated } from '../../unit/src/sim/arena.ts';
import { openGame } from '../support/bare-game.ts';
import { readJson } from '../../unit/support/helpers.ts';

const loaded = loadConfig(readJson),
  campaign = campaignRules(loaded),
  spec = campaign.ambushes;
const A = byId('iron_swarm'),
  B = byId('chrome_raider');

test('its gate takes its own time to open in the picture, too', async () => {
  const { game: g } = await openGame();
  g.newWorld(seated([A, B], { humans: [true, true] }), 2);
  const w = g.world!,
    gate = (open?: number): Gate =>
      ({
        id: w.nextId++,
        kind: 'gate',
        player: 1,
        x: 0,
        y: 0,
        r: 60,
        t: 0,
        angle: radians(0),
        ...(open ? { open } : {}),
      }) as Gate;
  const wide = [gate(), gate(3)].map((e) => {
    const { portal } = new GateView(
      { game: g.config.game, colors: ['#fff', '#fff'], root: new THREE.Group() } as unknown as ViewHost,
      e,
    );
    portal.update(1.4, 0);
    return (portal.mesh.material as THREE.ShaderMaterial).uniforms.uK.value as number;
  });
  assert.ok(wide[0] < 0.1 && wide[1] > 0.5, `${wide}`);
});

test("in the real game the gates open on both sides of the player's ships", async () => {
  const p = await openGame(),
    { game: g } = p;
  g.setMode('campaign');
  setOut(g);
  const c = g.campaign.run!,
    y = c.state.places.find((x) => x.kind === 'derelict')!,
    option = c.kindOf(y).options.findIndex((o) => o.guards);
  Object.assign(y, c.freeHexes.find((h) => c.enemyLaunches(h) === 2)!); // (they come one by one near where the ark starts)
  c.state.ark = { row: y.row, col: y.col };
  y.guards[option] = [A.id, B.id];
  g.campaign.onMap((x) => x.act(option));
  const w = g.world!;
  g.startsIn = 0;
  p.tick(60 * (spec.after - spec.warning + 0.5));
  assert.deepEqual(w.gates.map((e) => Math.sign(w.arena.dx(w.ships[0], e))).toSorted(), [-1, 1]);
});
