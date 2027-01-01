// How computer pilots guard a ship from rocks (src/ai/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { QUARTER_TURN, turned } from '../../../src/maths/angles.ts';
import { AIPilot } from '../../../src/ai/ai.ts';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { byId } from '../sim/arena.ts';
import { readJson } from '../../support/helpers.ts';
import { battle, rockAt } from '../sim/ward.set-up.ts';

const loaded = loadConfig(readJson),
  campaign = campaignRules(loaded),
  spec = campaign.wards,
  A = byId('starwing_brawler');
const NO_ROCKS = { rocks: { ...spec.rocks, first: 999 } };

test('computer pilots keep rocks off it: far fewer reach it than with nobody there', () => {
  let guarded = 0,
    alone = 0;
  for (const seed of [900, 901, 902, 903])
    for (const fly of [true, false]) {
      const w = battle({
          seed,
          fleet: ['iron_swarm', 'chrome_raider', 'starwing_brawler'].map(byId),
          change: { hp: 1e6 },
        }),
        [e] = w.wards,
        pilots = w.ships.map((s) => new AIPilot(w, s, 'normal'));
      if (!fly) for (const s of w.ships) Object.assign(s, { invuln: 999 });
      while (w.time < 45) w.step(fly ? pilots.map((p) => p.update()) : []);
      if (fly) guarded += e.maxHp - e.hp;
      else alone += e.maxHp - e.hp;
    }
  assert.ok(guarded < alone * 0.6, `${Math.round(guarded)} damage with them, ${Math.round(alone)} without`);
});

test('a pilot whose lasers aim themselves fires them at a rock on its way to the ship', () => {
  const w = battle({ fleet: [byId('nova_ascendant')], change: NO_ROCKS }),
    [s] = w.ships,
    [e] = w.wards,
    pilot = new AIPilot(w, s);
  const rock = rockAt(w, 500, 60),
    hp = rock.hp;
  // (Beside the rock's path and at rest, so that it is no danger to the pilot itself.)
  const out = w.arena.bearing(w.centralBody, e),
    side = turned(out, QUARTER_TURN);
  Object.assign(s, w.arena.pointFrom(w.arena.pointFrom(e, out, 400), side, 150), { vx: 0, vy: 0, angle: side });
  while (w.time < 1) w.step([pilot.update()]);
  assert.ok(rock.hp < hp, 'no laser hit it');
});

test('two pilots go for two rocks, and one with nothing to do comes back to the ship', () => {
  const w = battle({ fleet: [A, A], change: NO_ROCKS }),
    [e] = w.wards,
    [a, b] = w.ships,
    [p, q] = w.ships.map((s) => new AIPilot(w, s, 'normal')),
    out = w.arena.bearing(w.centralBody, e);
  Object.assign(a, w.arena.pointFrom(e, out, 300));
  Object.assign(b, w.arena.pointFrom(e, out, 1100));
  const near = rockAt(w, 600),
    far = rockAt(w, 1300);
  assert.deepEqual([p.rockToStop()!.id, q.rockToStop()!.id], [near.id, far.id]);
  near.alive = far.alive = false;
  assert.equal(p.rockToStop(), null);
  b.alive = false;
  Object.assign(a, { ...w.arena.pointFrom(e, out, 900), vx: 0, vy: 0 });
  for (let i = 0; i < 60 * 12; i++) w.step([p.update()]);
  assert.ok(w.arena.distance(a, e) < 450, `${w.arena.distance(a, e)} away`);
});

test('pilots treat a rock as a thing to shoot, not as a crew to trick', () => {
  const w = battle({ change: NO_ROCKS }),
    pilot = new AIPilot(w, w.ships[0], 'normal');
  rockAt(w, 500);
  assert.ok(pilot.isTransport(pilot.rockToStop()!));
  assert.ok(!pilot.isTransport(w.ships[0]));
});
