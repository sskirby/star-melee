// Ambushes (src/sim/ambush.ts): ships that lie in wait and come in on both sides, and where the campaign has them. Also its supply drops.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { radians } from '../../../src/maths/angles.ts';
import { Campaign } from '../../../src/campaign/campaign.ts';
import { campaignRules, type CampaignRules } from '../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { hashWorld, loadWorld, saveWorld } from '../../../src/sim/netstate.ts';
import { World, type Gate } from '../../../src/sim/sim.ts';
import { powerUpWait } from '../../../src/sim/power-ups.ts';
import { starters } from '../../../src/sim/sides.ts';
import { GateView } from '../../../src/render/views/gate.ts';
import type { ViewHost } from '../../../src/render/views/view.ts';
import { setOut } from '../../../integration/support/campaign-game.ts';
import { byId, calm, run, weightless, seated } from './arena.ts';
import { openGame } from '../../../integration/support/bare-game.ts';
import { readJson } from '../../support/helpers.ts';
import { battleTheme } from '../../../src/fight-setup/battle-setting.ts';

const loaded = loadConfig(readJson), { ships } = loaded, campaign = campaignRules(loaded), spec = campaign.ambushes;
const A = byId('iron_swarm'), B = byId('chrome_raider'), SIDES = [0, 0, 1, 1];

/** Two ships with nobody else in sight, and three of the others in wait, for whom there are two seats. */
function battle(seed = 1, rules = weightless): World {
  const teamFleets = [[A, B], [B, A, B]], w = new World(rules, seated(starters(teamFleets, SIDES), { sides: SIDES, arrivals: SIDES.map((s) => (s ? spec.after : 0)) }), { seed, teamFleets, ambush: { side: 1, spec } });
  for (const s of w.ships) s.invuln = 9999;
  return w;
}

/** A moment before the gates of the ambush are due. */
function waiting(seed: number): World {
  const w = battle(seed);
  run(w, spec.after - spec.warning - 0.1);
  return w;
}
/** The two gates have just opened. */
function gatesOpen(seed: number): World {
  const w = waiting(seed);
  run(w, 0.2);
  assert.equal(w.gates.length, 2, `seed ${seed}`);
  return w;
}
const SEEDS = Array.from({ length: 20 }, (_, i) => i + 1);

test('nobody is there at first, and the fight goes on', () => {
  for (const seed of SEEDS) {
    const w = waiting(seed);
    assert.deepEqual([w.gates.length, w.ships.filter((s) => s.alive).length, w.endTimer], [0, 2, null], `seed ${seed}`);
  }
});

test('then two gates open, one on each side of the ship', () => {
  for (const seed of SEEDS) {
    const w = gatesOpen(seed), [me] = w.ships;
    assert.deepEqual(w.gates.map((g) => Math.sign(w.arena.dx(me, g))).toSorted(), [-1, 1], `seed ${seed}`);
  }
});

test('the gates open some way off, to the sides of the ship', () => {
  for (const seed of SEEDS) {
    const w = gatesOpen(seed), [me] = w.ships;
    for (const g of w.gates) {
      const away = w.arena.distance(me, g);
      assert.ok(away > spec.away - 60 && away < spec.away * 1.25 + 60, `${away}`);
      assert.ok(Math.abs(w.arena.dx(me, g)) > Math.abs(w.arena.dy(me, g)), 'to the sides, where the screen is widest');
    }
  }
});

test('the gates open for as long as the warning lasts', () => {
  for (const seed of SEEDS) assert.deepEqual(gatesOpen(seed).gates.map((g) => g.open), [spec.warning, spec.warning], `seed ${seed}`);
});

test('once the warning is over, the ships in wait come through', () => {
  for (const seed of SEEDS) {
    const w = gatesOpen(seed);
    run(w, spec.warning);
    assert.deepEqual(w.ships.map((s) => s.alive), [true, true, true, true], `seed ${seed}`);
    assert.deepEqual(w.ships.map((s) => s.nth), [0, 1, 0, 1], `seed ${seed}`);
  }
});

test('the ship after them comes in as in any fight', () => {
  const w = battle();
  run(w, spec.after + 1);
  w.ships[2].alive = false; w.ships[2].lostFor = 0;
  const { waitSeconds, openSeconds } = w.game.match.gate;
  run(w, waitSeconds - openSeconds - 0.1);
  assert.equal(w.gates.filter((g) => g.t > 0).length, 0);
  run(w, 0.2);
  assert.deepEqual(w.gates.filter((g) => g.t > 0).map((g) => g.open), [undefined]);
});

test('a gate that is still opening closes again if the fight is decided', () => {
  const w = battle();
  run(w, spec.after - 2);
  w.gates.forEach((g) => { assert.ok(g.t > w.game.match.gate.openSeconds, 'longer than any other gate is open'); });
  w.endTimer = 9;
  run(w, 0.2);
  assert.equal(w.gates.length, 2);
  run(w, spec.warning);
  assert.equal(w.gates.length, 0);
});

test('its gate takes its own time to open in the picture, too', async () => {
  const { game: g } = await openGame();
  g.newWorld(seated([A, B], { humans: [true, true] }), 2);
  const w = g.world!, gate = (open?: number): Gate => ({ id: w.nextId++, kind: 'gate', player: 1, x: 0, y: 0, r: 60, t: 0, angle: radians(0), ...(open ? { open } : {}) }) as Gate;
  const wide = [gate(), gate(3)].map((e) => {
    const { portal } = new GateView({ game: g.config.game, colors: ['#fff', '#fff'], root: new THREE.Group() } as unknown as ViewHost, e);
    portal.update(1.4, 0);
    return (portal.mesh.material as THREE.ShaderMaterial).uniforms.uK.value as number;
  });
  assert.ok(wide[0] < 0.1 && wide[1] > 0.5, `${wide}`);
});

test('it plays the same from a snapshot taken while the gates open', () => {
  const w = battle(3, calm), other = battle(3, calm);
  run(w, spec.after - 1);
  assert.equal(w.gates.length, 2);
  loadWorld(other, JSON.parse(JSON.stringify(saveWorld(w))));
  run(w, 3); run(other, 3);
  assert.equal(hashWorld(other), hashWorld(w));
});

// ---------------------------------------------------------------- in the campaign

/** A campaign whose only place is one of this kind, with the ark there, and this terrain under it. */
function there(id: string, terrain?: string, change: (rules: CampaignRules) => void = () => {}): Campaign {
  const kind = campaign.places.find((p) => p.id === id)!, rules: CampaignRules = { ...structuredClone(campaign), places: [{ ...structuredClone(kind), count: 1 }], terrain: [] };
  change(rules);
  const c = Campaign.start(rules, ships, 1), [p] = c.state.places;
  c.state.ark = { row: p.row, col: p.col };
  if (terrain) {
    rules.terrain.push(...campaign.terrain.filter((t) => t.id === terrain));
    c.state.terrain = [{ kind: terrain, hexes: [{ row: p.row, col: p.col }] }];
  }
  p.guards = c.kindOf(p).options.map((o) => (o.guards ? [A.id, B.id] : []));
  return c;
}
const fight = (c: Campaign) => { c.act(c.kindOf(c.state.places[0]).options.findIndex((o) => o.guards)); return c.battle!; };

test('whoever is aboard a derelict lies in wait, and so do those who guard a place in a nebula', () => {
  for (const [id, terrain, waits] of [['derelict', undefined, true], ['mine', undefined, false], ['mine', 'nebula', true], ['colony', 'nebula', false], ['mine', 'belt', false], ['station', 'nebula', false], ['barracks', 'nebula', false], ['convoy', 'nebula', false]] as const) {
    const b = fight(there(id, terrain));
    assert.equal(!!b.ambush, waits, `${id} in ${terrain}`);
    if (waits) assert.deepEqual(b.seats.map((s) => s.arrives), b.seats.map((s) => (s.side ? spec.after : undefined)));
    assert.ok(!('ambush' in (b.setting ?? {})));
  }
});

test('a place can do without the ambush of its nebula, and other battles in one have none', () => {
  const guards = (rules: CampaignRules) => rules.places[0].options.find((o) => o.guards)!.guards!;
  assert.equal(fight(there('mine', 'nebula', (rules) => { guards(rules).ambush = false; })).ambush, undefined);
  const post = there('listening-post', 'nebula');
  post.state.places[0].guards = [[A.id]];
  assert.equal(fight(post).ambush, undefined, 'a duel is as it is');
  const c = there('mine', 'nebula');
  c.state.ark = { ...c.state.flagship };
  c.state.terrain![0].hexes.push({ ...c.state.flagship });
  assert.ok(c.attackFlagship());
  assert.deepEqual([c.battle!.ambush, c.battle!.seats.some((s) => s.arrives)], [undefined, false]);
});

test('in the real game the gates open on both sides of the player\'s ships', async () => {
  const p = await openGame(), { game: g } = p;
  g.setMode('campaign');
  setOut(g);
  const c = g.campaign.run!, y = c.state.places.find((x) => x.kind === 'derelict')!, option = c.kindOf(y).options.findIndex((o) => o.guards);
  Object.assign(y, c.freeHexes.find((h) => c.enemyLaunches(h) === 2)!); // (they come one by one near where the ark starts)
  c.state.ark = { row: y.row, col: y.col };
  y.guards[option] = [A.id, B.id];
  g.campaign.onMap((x) => x.act(option));
  const w = g.world!;
  g.startsIn = 0;
  p.tick(60 * (spec.after - spec.warning + 0.5));
  assert.deepEqual(w.gates.map((e) => Math.sign(w.arena.dx(w.ships[0], e))).toSorted(), [-1, 1]);
});

test('power-ups come twice as often at a shipyard, and nowhere else', () => {
  const yard = fight(there('shipyard')), mine = fight(there('mine'));
  assert.equal(yard.setting?.powerUps, 2);
  assert.equal(mine.setting?.powerUps, undefined);
  const wait = (powerUps?: number) => powerUpWait(new World(calm, [A, B], { seed: 5, theme: battleTheme(calm, 'normal', 5, { powerUps, asteroids: 2 }) }));
  assert.equal(wait(2), wait() / 2);
  assert.equal(battleTheme(calm, 'normal', 5, { powerUps: 3 })?.powerUps, 3);
});
