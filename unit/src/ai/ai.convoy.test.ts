// How computer pilots fight a convoy, and beside one (src/ai/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AIPilot } from '../../../src/ai/ai.ts';
import { willTrip } from '../../../src/ai/projectile.ts';
import { radians } from '../../../src/maths/angles.ts';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { World } from '../../../src/sim/sim.ts';
import { damageTransport } from '../../../src/sim/convoy.ts';
import { arcsOnTo } from '../../../src/sim/beams.ts';
import { spawnProjectile } from '../../../src/sim/projectiles.ts';
import type { ShipConfig } from '../../../src/config/types.ts';
import { byId, run, still, weightless, withAbility, seated } from '../sim/arena.ts';
import { ability, readJson } from '../../support/helpers.ts';
import { battle, until } from '../sim/convoy.set-up.ts';

const loaded = loadConfig(readJson),
  { ships } = loaded,
  campaign = campaignRules(loaded);
const B = byId('chrome_raider'),
  spec = campaign.convoys;
const stop = (w: World) => damageTransport(w, w.transports[0], 1e6);

test("every ship can hurt a transport, and an escort's own weapons do nothing to it", () => {
  for (const side of [0, 1])
    for (const cfg of ships) {
      const w = new World(weightless, seated([cfg, cfg], { sides: [0, 1] }), {
        seed: 1,
        convoy: { side: 1, count: 1, spec: { ...spec, hp: 1000, first: 0, speed: 1 } },
      });
      run(w, 0.1);
      const [t] = w.transports,
        me = w.ships[side],
        pilot = new AIPilot(w, w.ships[0], 'hard');
      Object.assign(w.ships[1 - side], { x: t.x + 2000, y: -t.y, vx: 0, vy: 0 });
      w.arena.place(me, t.x, t.y - 120);
      Object.assign(me, { vx: 0, vy: 0, angle: Math.PI / 2 });
      for (const s of w.ships) s.invuln = 9999;
      for (let k = 0; k < 120 * 15 && t.hp === 1000; k++) w.step(side ? [{}, { primary: true }] : [pilot.update(), {}]);
      assert.equal(t.hp < 1000, side === 0, `${cfg.id} of side ${side}`);
    }
});

/** A computer Basilica Dreadnought at rest here, its prow on a transport that flies to the right this fast. */
function facingTransport(
  x: number,
  y: number,
  speed: number,
): { w: World; me: World['ships'][0]; rams: () => boolean } {
  const w = new World(still, seated([byId('basilica_dreadnought'), B], { sides: [0, 1] }), {
      seed: 2,
      convoy: { side: 1, count: 1, spec: { ...spec, hp: 1e6, first: 0 } },
    }),
    [me, escort] = w.ships;
  run(w, 0.1);
  const [t] = w.transports;
  Object.assign(t, { x: -1228, y: 490, vx: speed, vy: 0 });
  Object.assign(escort, { x: 1500, y: -1000 });
  Object.assign(me, { x, y, vx: 0, vy: 0, angle: w.arena.bearing({ x, y }, t), energy: me.cfg.energy.max });
  return { w, me, rams: () => new AIPilot(w, me, 'hard').update().secondary };
}

test('the computer Basilica Dreadnought rams a transport that gravity would pull out of its way, but does not', () => {
  assert.equal(facingTransport(-1228, 340, 110).rams(), true);
});

test('the computer Basilica Dreadnought does not count on a tear to slow a transport', () => {
  const { w, me, rams } = facingTransport(-1600, 340, 110);
  w.zones.push({ x: -1228, y: 490, vx: 0, vy: 0, radius: 400, pace: 0.2, owner: me } as World['zones'][number]);
  assert.equal(rams(), false);
});

/** A shot of the escort's right beside this ship. */
function shotBeside(w: World, me: World['ships'][0]): void {
  const foe = w.ships[2],
    shot = spawnProjectile(w, foe, { x: 0, y: 0, angle: radians(0), ab: ability(foe.cfg, 'primary', 'projectile') });
  Object.assign(shot, { homing: null, x: me.x, y: me.y - 60, vx: 0, vy: 0 });
}

/** One of each ability that asks for a ship: this pilot of it, close to a transport, with the escort far off or close by. */
function besideTransport(
  ship: string | ShipConfig,
  foeNear: boolean,
): { w: World; me: World['ships'][0]; pilot: AIPilot } {
  const w = battle(1, {
    ours: [typeof ship === 'string' ? byId(ship) : ship, B],
    spec: { ...spec, speed: 1, hp: 1e6 },
  });
  until(w, () => w.transports.length > 0);
  const [t] = w.transports,
    [me, mate, foe] = w.ships;
  w.arena.place(me, t.x, t.y - 130);
  w.arena.place(mate, t.x + 2000, -t.y);
  w.arena.place(foe, foeNear ? t.x + 90 : t.x + 1800, foeNear ? t.y - 130 : -t.y);
  for (const s of w.ships) Object.assign(s, { vx: 0, vy: 0, angle: Math.PI / 2 });
  return { w, me, pilot: new AIPilot(w, me, 'hard') };
}

test('a computer pilot keeps from a transport what does nothing to it', () => {
  const useless = ships.flatMap((s) =>
    (['primary', 'secondary'] as const)
      .filter((slot) => {
        const ab = s[slot];
        return (
          !!ab &&
          ((ab.type === 'summon' && ['boarder', 'leech', 'limpet', 'decoy'].includes(ab.drone)) ||
            (ab.type === 'area' && !ab.subvert) ||
            (ab.type === 'projectile' && !!ab.tether) ||
            (ab.type === 'channel' && !(ab.damagePerSecond > 0) && !ab.trail))
        );
      })
      .map((slot) => [s, slot] as const),
  );
  useless.push([withAbility('concord_explorer', 'secondary', { subvert: true }), 'secondary']); // (it pushes, but not a transport)
  assert.ok(useless.length >= 5, `${useless.map(([s]) => s.id)}`);
  for (const [ship, slot] of useless) {
    const { w, me, pilot } = besideTransport(ship, false);
    let used = 0;
    for (let k = 0; k < 120 * 6; k++) {
      const input = pilot.update();
      me.energy = me.cfg.energy.max;
      if (input[slot]) used++;
      w.step([input, {}, {}]);
    }
    assert.equal(used, 0, `${ship.id} ${slot}`);
  }
});

test('a computer pilot judges by the kind of its ability what is of use against a transport', () => {
  // What it does with the transport `away` in front of it (or behind), and with a ship in its place.
  const uses = (ship: string | ShipConfig, away: number, more: (w: World, me: World['ships'][0]) => void = () => {}) =>
    [true, false].map((transport) => {
      const { w, me } = besideTransport(ship, false),
        [t] = w.transports,
        pilot = new AIPilot(w, me, 'hard');
      if (!transport) {
        w.transports.length = 0;
        w.arena.place(w.ships[2], t.x, t.y);
        Object.assign(w.ships[2], { invuln: 0, angle: 0 });
      }
      w.time = 9;
      w.arena.place(me, t.x - away, t.y);
      Object.assign(me, { angle: 0, energy: me.cfg.energy.max, invuln: 0 });
      more(w, me);
      return !!pilot.update().secondary;
    });
  const status = { kind: 'shutdown', duration: 2 } as const,
    one = shotBeside,
    two: typeof one = (w, me) => {
      one(w, me);
      one(w, me);
    };
  assert.deepEqual(
    uses(withAbility('concord_explorer', 'secondary', { status, radius: 400 }), 200, two),
    [false, true],
    'no crew to put a status on, whatever else is near',
  );
  assert.deepEqual(uses('fold_navigator', 700), [false, true], 'no use in getting behind it');
  assert.deepEqual(uses('ragnarok_ark', 250), [false, true], 'nor in a bomb beside it');
  assert.deepEqual(uses('grid_lightjet', -300), [true, true], 'but a light wall stops it');
  assert.deepEqual(
    uses('polite_disagreement', 400, one),
    [true, true],
    'and one shot of the escort is worth turning round',
  );
});

test('a computer pilot foresees that its lightning arcs on to a transport', () => {
  const { w, me, pilot } = besideTransport('psion_arbiter', false),
    beam = ability(me.cfg, 'primary', 'beam'),
    [t] = w.transports;
  w.arena.place(me, t.x - 300, t.y - 80);
  me.angle = radians(0);
  Object.assign(w.spawnAsteroid({ r: 15, x: me.x + 270, y: me.y, vx: 0, vy: 0 }), { hp: 99 });
  assert.equal(arcsOnTo(w, me, beam, me.angle, beam.width, pilot.transportToStop()!), true);
  w.fireBeam(me, beam, me.angle);
  assert.ok(t.hp < t.maxHp);
});

test("a computer pilot aims its bomb at a transport as one that doesn't fall", () => {
  const rules = { ...weightless, physics: { ...weightless.physics, gravitationalConstant: 1e9 } },
    trips = [false, true].map((transport) => {
      const w = new World(rules, seated([byId('nova_ascendant'), B], { sides: [0, 1] }), {
        seed: 1,
        convoy: { side: 1, count: 1, spec: { ...spec, first: 0, speed: 1 } },
      });
      run(w, 0.1);
      const [t] = w.transports,
        [me] = w.ships,
        bomb = { ...ability(me.cfg, 'secondary', 'projectile'), gravity: false },
        pilot = new AIPilot(w, me, 'hard');
      w.arena.place(me, t.x - 500, t.y);
      Object.assign(me, { vx: 0, vy: 0, angle: radians(0) });
      const at = pilot.transportToStop()!;
      return willTrip(pilot, bomb, transport ? at : { ...at, id: -1 });
    });
  assert.deepEqual(trips, [false, true]);
});

test('a computer pilot flies round the transports of its own side, too', () => {
  const w = battle(1, { spec: { ...spec, speed: 1 } });
  until(w, () => w.transports.length > 0);
  const [t] = w.transports,
    foe = w.ships[2],
    pilot = new AIPilot(w, foe, 'hard');
  w.arena.place(foe, t.x, t.y - 200);
  Object.assign(foe, { vx: 0, vy: 150, angle: Math.PI / 2 });
  for (const s of w.ships.slice(0, 2)) w.arena.place(s, t.x, t.y + 900);
  let nearest = Infinity;
  for (let k = 0; k < 120 * 3; k++) {
    w.step([{}, {}, pilot.update()]);
    nearest = Math.min(nearest, w.arena.distance(foe, t));
  }
  assert.ok(nearest > foe.r + t.r, `${nearest}`);
});

test('a computer pilot goes for the transports, but turns on an escort that is on top of it', () => {
  const w = battle(1),
    me = w.ships[0],
    foe = w.ships[2],
    pilot = new AIPilot(w, me, 'hard');
  until(w, () => w.transports.length > 0);
  const [t] = w.transports,
    put = (what: Spot, dx: number) => {
      w.arena.place(what, t.x + dx, t.y + 100);
    };
  put(me, 500);
  put(foe, 1500);
  assert.equal(pilot.transportToStop()?.id, t.id);
  put(foe, 700);
  assert.equal(pilot.transportToStop(), null);
  assert.equal(new AIPilot(w, foe, 'hard').transportToStop(), null, 'and an escort leaves them alone');
  put(foe, 1500);
  stop(w);
  run(w, 0.1);
  assert.equal(pilot.transportToStop(), null);
});
type Spot = { x: number; y: number };
