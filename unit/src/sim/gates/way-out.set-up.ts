// Fights that can be left, for the tests of it.
import assert from 'node:assert/strict';
import { teamSeats } from '../../../../src/sim/world/seats.ts';
import { campaignRules } from '../../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../../src/config/config.ts';
import { Fight } from '../../../../src/sim/fight.ts';
import type { WorldOptions } from '../../../../src/sim/world/world.ts';
import { callWayOut, wayOutOf } from '../../../../src/sim/gates/way-out.ts';
import type { Ship } from '../../../../src/sim/world/entities.ts';
import type { GameConfig } from '../../../../src/config/types.ts';
import { byId, destroy, run, unhurt, weightless, playOut } from '../arena.ts';
import { readJson } from '../../../support/helpers.ts';
import { OURS, THEIRS } from '../../../../src/sim/world/sides.ts';

const loaded = loadConfig(readJson),
  campaign = campaignRules(loaded),
  { openSeconds } = campaign.retreat;
const A = byId('iron_swarm'),
  B = byId('chrome_raider'),
  SIDES = [OURS, OURS, THEIRS, THEIRS];

/** Two ships and two more to come against two. */
export function fight(more: WorldOptions = {}, rules: GameConfig = weightless): Fight {
  const teamFleets = more.teamFleets ?? [
      [A, B, B, A],
      [B, B, A],
    ],
    w = new Fight(rules, teamSeats(teamFleets, SIDES), { seed: 2, teamFleets, wayOut: campaign.retreat, ...more });
  unhurt(w.ships);
  return w;
}

/** Put ships into the way out, as if they had flown there. */
export function into(w: Fight, ...ships: Ship[]): void {
  for (const s of ships) {
    const { x, y } = wayOutOf(w, s.side)!;
    w.arena.place(s, x, y);
  }
}

/** Calls the way out for our side, and waits until its gate is open. */
export function openWayOut(w: Fight): Fight {
  callWayOut(w, OURS);
  run(w, openSeconds + 0.1);
  return w;
}

/** The first ship, with 3 crew, has flown into the open gate. */
export function oneAway() {
  const w = fight(),
    [a, b] = w.ships;
  a.crew = 3;
  openWayOut(w);
  into(w, a);
  run(w, 0.05);
  return { w, a, b };
}
/** Some time later the second one has too. */
export function bothAway(): Fight {
  const { w, b } = oneAway();
  run(w, w.game.match.gate.waitSeconds + 1);
  into(w, b);
  run(w, 0.05);
  return w;
}
/** And the fight is over. */
export function fightLeft(): Fight {
  const w = bothAway();
  playOut(w);
  return w;
}

/** A ship was lost, and the gate of the next one, which takes its place, is opening. */
export function nextArriving() {
  const sides = [OURS, OURS, OURS, THEIRS, THEIRS],
    teamFleets = [
      [A, B, B, A],
      [B, B, A],
    ];
  const w = new Fight(
      weightless,
      teamSeats(teamFleets, sides).map((s, i) => ({ ...s, empty: i === sides.length - 1 })),
      { seed: 2, teamFleets, wayOut: campaign.retreat },
    ),
    [a, b] = w.ships;
  unhurt(w.ships);
  assert.equal(w.ships.filter((s) => s.onCall === 'free').length, 1);
  destroy(w, b);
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
  callWayOut(w, OURS);
  run(w, 0.1);
  run(w, w.game.match.gate.waitSeconds + 1);
  return all;
}
