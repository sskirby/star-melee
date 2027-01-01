// Battles that can be left, for the tests of it.
import assert from 'node:assert/strict';
import { teamSeats } from '../../../src/sim/seats.ts';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { World, type WorldOptions } from '../../../src/sim/sim.ts';
import { callWayOut, wayOutOf } from '../../../src/sim/way-out.ts';
import type { Ship } from '../../../src/sim/entities.ts';
import type { GameConfig } from '../../../src/config/types.ts';
import { byId, run, weightless } from './arena.ts';
import { readJson } from '../../support/helpers.ts';

const loaded = loadConfig(readJson),
  campaign = campaignRules(loaded),
  { openSeconds } = campaign.retreat;
const A = byId('iron_swarm'),
  B = byId('chrome_raider'),
  SIDES = [0, 0, 1, 1];

/** Two ships and two more to come against two. */
export function battle(more: WorldOptions = {}, rules: GameConfig = weightless): World {
  const teamFleets = more.teamFleets ?? [
      [A, B, B, A],
      [B, B, A],
    ],
    w = new World(rules, teamSeats(teamFleets, SIDES), { seed: 2, teamFleets, wayOut: campaign.retreat, ...more });
  for (const s of w.ships) s.invuln = 99;
  return w;
}

/** Put a ship into the way out, as if it had flown there. */
export function into(w: World, s: Ship): void {
  const { x, y } = wayOutOf(w, s.side)!;
  w.arena.place(s, x, y);
}

/** Until the fight is over. */
const toTheEnd = (w: World) => run(w, w.game.match.endDelay + 0.1);

/** The first ship, with 3 crew, has flown into the open gate. */
export function oneAway() {
  const w = battle(),
    [a, b] = w.ships;
  a.crew = 3;
  callWayOut(w, 0);
  run(w, openSeconds + 0.1);
  into(w, a);
  run(w, 0.05);
  return { w, a, b };
}
/** Some time later the second one has too. */
export function bothAway(): World {
  const { w, b } = oneAway();
  run(w, w.game.match.gate.waitSeconds + 1);
  into(w, b);
  run(w, 0.05);
  return w;
}
/** And the fight is over. */
export function fightLeft(): World {
  const w = bothAway();
  toTheEnd(w);
  return w;
}

/** A ship was lost, and the gate of the next one, which takes its place, is opening. */
export function nextArriving() {
  const sides = [0, 0, 0, 1, 1],
    teamFleets = [
      [A, B, B, A],
      [B, B, A],
    ];
  const w = new World(
      weightless,
      teamSeats(teamFleets, sides).map((s, i) => ({ ...s, empty: i === sides.length - 1 })),
      { seed: 2, teamFleets, wayOut: campaign.retreat },
    ),
    [a, b] = w.ships;
  for (const s of w.ships) s.invuln = 99;
  assert.equal(w.ships.filter((s) => s.onCall === 'free').length, 1);
  b.invuln = 0;
  w.damageShip(b, 999);
  const { waitSeconds, openSeconds: opens } = w.game.match.gate;
  run(w, waitSeconds - opens / 2);
  assert.ok(
    w.gates.some((g) => g.t > 0),
    'its gate is opening',
  );
  return { w, a };
}
/** Then the way out was called, and there has been time for that ship to come. */
export function calledOff() {
  const all = nextArriving(),
    { w } = all;
  callWayOut(w, 0);
  run(w, 0.1);
  run(w, w.game.match.gate.waitSeconds + 1);
  return all;
}
