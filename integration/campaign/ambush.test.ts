// An ambush in the real game: its gates, on both sides of the player.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { radians } from '../../src/maths/angles.ts';
import { campaignRules } from '../../src/config/campaign-rules.ts';
import { loadConfig } from '../../src/config/config.ts';
import type { Fight } from '../../src/sim/fight.ts';
import type { Gate } from '../../src/sim/world/world.ts';
import type { GameConfig } from '../../src/config/types.ts';
import { GateView } from '../../src/render/views/gate.ts';
import type { ViewHost } from '../../src/render/views/view.ts';
import { onNewMap } from '../support/campaign-game.ts';
import { byId, seated } from '../../unit/src/sim/arena.ts';
import { openGame } from '../support/bare-game.ts';
import { arkAt } from '../../unit/src/campaign/ark.set-up.ts';
import { readJson } from '../../unit/support/helpers.ts';
import { placeOf } from '../../unit/src/campaign/state.set-up.ts';
import { shipNumber } from '../../src/sim/world/seats.ts';

const loaded = loadConfig(readJson),
  campaign = campaignRules(loaded),
  spec = campaign.ambushes;
const A = byId('iron_swarm'),
  B = byId('chrome_raider');

/** A gate that has just begun to open in this world. `open`: how long it takes, if that is its own. */
const newGate = (w: Fight, open?: number): Gate =>
  ({
    id: w.nextId++,
    kind: 'gate',
    player: shipNumber(1),
    x: 0,
    y: 0,
    r: 60,
    t: 0,
    angle: radians(0),
    ...(open ? { open } : {}),
  }) as Gate;
/** How far open a gate is drawn, from 0 to 1, after this many seconds. */
function openInPicture(game: GameConfig, gate: Gate, seconds: number): number {
  const host = { game, colors: ['#fff', '#fff'], root: new THREE.Group() } as unknown as ViewHost,
    { portal } = new GateView(host, gate);
  portal.update(seconds, 0);
  return (portal.mesh.material as THREE.ShaderMaterial).uniforms.uK.value as number;
}

test('its gate takes its own time to open in the picture, too', async () => {
  const { game: g } = await openGame();
  g.newWorld(seated([A, B], { humans: [true, true] }), 2);
  const w = g.world!;
  const wide = [newGate(w), newGate(w, 3)].map((gate) => openInPicture(g.config.game, gate, 1.4));
  assert.ok(wide[0] < 0.1 && wide[1] > 0.5, `${wide}`);
});

/** A derelict with two ships in it, near where the ark starts, has just been boarded: the fight is on. */
async function boarded() {
  const { p, c } = await onNewMap(),
    y = placeOf(c, 'derelict'),
    option = c.kindOf(y).options.findIndex((o) => o.guards);
  Object.assign(y, c.freeHexes.find((h) => c.enemyLaunches(h) === 2)!); // (they come one by one near where the ark starts)
  arkAt(c, y);
  y.guards[option] = [A.id, B.id];
  p.game.campaign.onMap((x) => x.act(option));
  p.game.startsIn = 0;
  return { p, world: p.game.world! };
}
/** On which side of the first ship each gate is, from left to right: -1 left of it, 1 right. */
const gateSides = (w: Fight) => w.gates.map((e) => Math.sign(w.arena.dx(w.ships[0], e))).toSorted();

test("in the real game the gates open on both sides of the player's ships", async () => {
  const { p, world } = await boarded();
  p.tick(60 * (spec.after - spec.warning + 0.5));
  assert.deepEqual(gateSides(world), [-1, 1]);
});
