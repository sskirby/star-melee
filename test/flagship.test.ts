// The Dominion's flagship (src/sim/flagship.ts): its parts and what each does, the three phases of its battle, what hurts it, and how it is flown.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AIPilot } from '../src/ai.ts';
import { degrees, normAngle, radians } from '../src/angles.ts';
import { Campaign, crewLeft, flewIn, parseCampaign, rebelsLeft, type CampaignBattle } from '../src/campaign.ts';
import { oddityOf } from '../src/quests.ts';
import { nextInReserve, sendHelp } from '../src/ark-help.ts';
import { hexInfo, holdText } from '../src/campaign-words.ts';
import { loadConfig } from '../src/config.ts';
import { hashWorld, loadWorld, saveWorld } from '../src/netstate.ts';
import { World } from '../src/sim.ts';
import { trackedTarget } from '../src/sim/beams.ts';
import { damage } from '../src/sim/damage.ts';
import { hullReach, isPartGuarded, PART_NAMES, type PartName } from '../src/sim/flagship.ts';
import { statMultiplier } from '../src/sim/ships.ts';
import { byId, hold, run, weightless, seated } from './arena.ts';
import { worldOf } from './campaign-player.ts';
import { openWell, spawnProjectile } from '../src/sim/projectiles.ts';
import { ability, readJson, wellEquipped } from './helpers.ts';
import type { Ship } from '../src/entities.ts';
import type { BeamAbility, ChannelAbility, FittedShip, FlagshipFit, ShipConfig } from '../src/types.ts';

const { game, ships, campaign, gauntlet: { upgrades } } = await loadConfig(readJson);
const shipped = Campaign.start(campaign, ships, 1, upgrades).flagship, fit = shipped.flagship!;

/** Its batteries hold their fire, to see what the rest of it does. */
const quiet = (w: World) => { for (const p of w.parts) if (p.name === 'port' || p.name === 'starboard') p.rest = 1000; };
/** The flagship at the right of the planet, pointing right, with a ship that does nothing ahead of it, and an escort far away if it is to have one. It has no abilities of its own to get in the way. */
function facing({ mine = byId('concord_explorer'), escort = false, change = {} }: { mine?: ShipConfig; escort?: boolean; change?: Partial<FlagshipFit> } = {}) {
  const boss: FittedShip = { ...shipped, primary: null, secondary: null, flagship: { ...fit, ...change } } as unknown as FittedShip;
  const w = new World(weightless, seated([mine, boss, ...(escort ? [byId('chrome_raider')] : [])], { sides: [0, 1, ...(escort ? [1] : [])] }), { seed: 2 }), [s, b, e] = w.ships;
  for (const ship of w.ships) { ship.vx = ship.vy = 0; ship.invuln = 0; }
  Object.assign(b, { x: 600, y: 0, angle: radians(0) });
  Object.assign(s, { x: 1100, y: 0 });
  if (e) Object.assign(e, { x: -900, y: 0 });
  for (const p of w.parts) p.angle = b.angle;
  w.step([{}]);
  return { w, s, b, e, part: (name: PartName) => w.parts.find((p) => p.name === name)! };
}
const still = (w: World, seconds: number) => hold(w, seconds, [{}], ...w.ships);
const beat = (w: World, ship: World['ships'][number]) => { damage(w, ship, 1000, ship.x, ship.y); w.step([{}]); };

test('the flagship is huge, with five parts round its middle that go where it goes', () => {
  const { w, b, part } = facing();
  assert.deepEqual(w.parts.map((p) => p.name), PART_NAMES);
  assert.ok(hullReach(b) > 3 * byId(campaign.flagship.ship).radius);
  assert.ok(part('nose').x > b.x && part('engines').x < b.x && part('port').y > b.y && part('starboard').y < b.y);
  b.angle = radians(Math.PI);
  run(w, 0.1);
  assert.ok(part('nose').x < b.x && part('port').y < b.y);
  for (const p of w.parts) assert.ok(w.arena.distance(p, b) + p.r <= hullReach(b) + fit.size * 0.1, p.name);
});

test('while an escort is left nothing hurts it, and only its nose gun fires', () => {
  const { w, s, b, e, part } = facing({ escort: true });
  still(w, 8);
  assert.equal(b.flagship!.phase, 1);
  assert.equal(holdText(w), 'Shielded: beat its last escort');
  assert.ok(isPartGuarded(part('nose')));
  for (const at of [b, part('port')]) damage(w, at, 50, at.x, at.y);
  assert.deepEqual([b.crew, part('port').hp], [b.cfg.crew, fit.hp.battery]);
  assert.ok(s.crew < s.cfg.crew, 'the nose gun');
  assert.equal(w.projectiles.length, 0, 'not the batteries');
  beat(w, e);
  assert.equal(b.flagship!.phase, 2);
  assert.equal(b.shield, 0);
  assert.equal(holdText(w), 'Shield down: shoot it apart');
  damage(w, part('port'), 1, 0, 0);
  assert.equal(part('port').hp, fit.hp.battery - 1);
});

test('the shield waits for escorts in reserve too', () => {
  const escorts = [byId('chrome_raider'), byId('iron_swarm')], teamFleets = [[byId('concord_explorer')], [shipped, ...escorts]];
  const w = new World(weightless, seated([byId('concord_explorer'), shipped, escorts[0]], { sides: [0, 1, 1] }), { seed: 2, teamFleets }), [, b, e] = w.ships;
  w.step([{}]);
  assert.equal(holdText(w), 'Shielded: beat its 2 escorts');
  e.invuln = 0;
  beat(w, e);
  assert.deepEqual([b.flagship!.phase, holdText(w)], [1, 'Shielded: beat its last escort']);
  for (let i = 0; i < 30 / w.dt && !w.ships[2].alive; i++) still(w, w.dt);
  assert.ok(w.ships[2].alive);
  still(w, 4); // (it can't be hurt as it comes in)
  assert.equal(b.flagship!.phase, 1);
  beat(w, w.ships[2]);
  assert.equal(b.flagship!.phase, 2);
});

test('badly damaged it gets its shield back for a moment, launches fighters, and its nose gun is silent', () => {
  const { w, b, part } = facing();
  still(w, 0.2);
  assert.equal(b.flagship!.phase, 2);
  b.crew = Math.floor(b.cfg.crew * fit.rage.crewShare);
  w.step([{}]);
  assert.deepEqual([b.flagship!.phase, holdText(w)], [3, 'Desperate: don\'t get rammed']);
  assert.ok(b.shield > fit.rage.shieldSeconds - 0.1);
  still(w, 0.5);
  assert.equal(w.drones.filter((d) => d.type === 'fighter').length, fit.hangar.count);
  part('nose').rest = 0;
  for (let i = 0; i < fit.rage.shieldSeconds / w.dt; i++) { b.energy = b.cfg.energy.max; still(w, w.dt); assert.equal(part('nose').aim, 0, 'an enemy right ahead'); }
  assert.equal(b.shield, 0);
  still(w, 25);
  assert.ok(w.drones.filter((d) => d.alive).length <= fit.hangar.maxActive);
  assert.equal(b.flagship!.phase, 3, 'it stays so');
});

test('each part that is shot off costs it crew and what the part does', () => {
  const lose = (name: PartName) => { const all = facing(); still(all.w, 0.1); const p = all.part(name), { crew } = all.b; damage(all.w, p, 1000, p.x, p.y); all.w.step([{}]); assert.equal(crew - all.b.crew, fit.crewPerPart, name); assert.deepEqual(all.b.flagship!.lost, [name]); assert.ok(!all.w.parts.includes(p)); return all; };
  const nose = lose('nose');
  nose.b.energy = nose.b.cfg.energy.max;
  quiet(nose.w);
  const { crew } = nose.s;
  still(nose.w, 8);
  assert.equal(nose.s.crew, crew, 'nothing else is fired ahead');
  const hangar = lose('hangar');
  hangar.b.crew = 5;
  still(hangar.w, 3);
  assert.equal(hangar.w.drones.length, 0);
  const port = lose('port'), starboard = lose('starboard');
  for (const [{ w, s, b }, fires] of [[port, false], [starboard, true]] as const) {
    Object.assign(s, { x: b.x - 80, y: b.y + 450 });
    let shots = 0;
    for (let i = 0; i < 4 / w.dt; i++) { still(w, w.dt); shots = Math.max(shots, w.projectiles.length); }
    assert.equal(shots > 0, fires, 'to its left');
  }
  const engines = lose('engines');
  assert.equal(statMultiplier(engines.b, 'thrustMultiplier'), fit.crippled.thrust);
  assert.equal(statMultiplier(engines.b, 'turnMultiplier'), fit.crippled.turnRate);
  engines.b.crew = 5;
  engines.w.step([{}]);
  assert.equal(statMultiplier(engines.b, 'thrustMultiplier'), fit.crippled.thrust, 'not even desperate');
});

test('with every part gone it fights on, and with its middle beaten all of it goes', () => {
  const { w, b, part } = facing();
  still(w, 0.1);
  for (const name of PART_NAMES) damage(w, part(name), 1000, 0, 0);
  still(w, 0.1);
  assert.deepEqual([w.parts.length, b.alive, b.flagship!.phase], [0, true, b.crew <= b.cfg.crew * fit.rage.crewShare ? 3 : 2]);
  const other = facing();
  still(other.w, 0.1);
  beat(other.w, other.b);
  assert.deepEqual([other.b.alive, other.w.parts.length], [false, 0]);
  run(other.w, 5);
  assert.deepEqual([other.w.over, other.w.winner], [true, 0]);
});

test('the nose gun draws its line before it fires, and turns only so far', () => {
  const { w, s, b, part } = facing(), nose = part('nose');
  nose.rest = 0;
  quiet(w);
  still(w, fit.nose.aimSeconds - 0.1);
  assert.ok(nose.aim > 0);
  assert.equal(s.crew, s.cfg.crew, 'only a warning yet');
  still(w, 0.3);
  assert.equal(s.crew, s.cfg.crew - fit.nose.damage);
  Object.assign(s, { x: b.x + 100, y: b.y + 700 });
  still(w, 6);
  assert.equal(nose.aim, 0, 'too far to its side');
  assert.ok(Math.abs(normAngle(nose.angle - b.angle)) <= (fit.nose.arc * Math.PI) / 360 + 1e-9);
});

test('the batteries can\'t hit what is right behind it', () => {
  const { w, s, b } = facing();
  Object.assign(s, { x: b.x - 400, y: b.y });
  still(w, 8);
  assert.equal(s.crew, s.cfg.crew);
});

test('desperate, it hurts whoever it runs into, once at a time, and its own escorts never', () => {
  const ram = (phase: 2 | 3) => {
    const { w, s, b, part } = facing({ change: { hangar: { ...fit.hangar, every: 1000 } } });
    still(w, 0.1);
    for (const p of w.parts) p.rest = 1000;
    b.flagship!.phase = phase; b.flagship!.launch = 1000;
    if (phase === 3) b.crew = 10;
    Object.assign(s, { x: part('nose').x + part('nose').r + s.r + 5, y: part('nose').y });
    b.vx = 100;
    run(w, 0.3);
    return s.cfg.crew - s.crew;
  };
  const [calm, angry] = [ram(2), ram(3)];
  assert.equal(angry - calm, fit.rage.ramDamage);
  for (const at of ['nose', 'middle'] as const) {
    const { w, s, b, part } = facing({ mine: byId('basilica_dreadnought') }), [p, side] = at === 'nose' ? [part('nose'), 0] : [b, 1];
    still(w, 0.1);
    quiet(w);
    b.crew = 10; b.flagship!.phase = 3; b.flagship!.launch = 1000;
    let hits = 0;
    for (let i = 0; i < 10; i++) { // (it is pressed against it for a sixth of a second)
      Object.assign(s, { x: p.x + (side ? 0 : p.r + s.r - 1), y: p.y + (side ? p.r + s.r - 1 : 0), vx: side ? 0 : -200, vy: side ? -200 : 0 });
      if (at === 'middle') for (const one of w.parts) one.alive = false;
      const { crew } = s;
      w.step([{}]);
      if (crew - s.crew >= fit.rage.ramDamage) hits++;
    }
    assert.equal(hits, 1, `once with its ${at}`);
  }
  const { w, b, e, part } = facing({ escort: true });
  Object.assign(e, { x: part('nose').x + part('nose').r + e.r + 5, y: 0 });
  b.vx = 200;
  run(w, 0.3);
  assert.equal(e.crew, e.cfg.crew);
});

test('every ship can shoot a part off it, and no use of an ability beside it breaks anything', () => {
  const useless: string[] = [];
  for (const cfg of ships) {
    let hurt = 0;
    for (const slot of ['primary', 'secondary'] as const) for (const [away, angle] of [[30, Math.PI], [30, 0], [250, Math.PI]]) {
      const { w, s, b, part } = facing({ mine: cfg, change: { hp: { nose: 1000, battery: 1000, hangar: 1000, engines: 1000 } } }), p = part('nose');
      still(w, 0.1);
      Object.assign(s, { x: p.x + p.r + s.r + away, y: p.y, angle: radians(angle) });
      for (const one of w.parts) one.rest = 1000;
      for (let i = 0; i < 4 / w.dt; i++) { s.energy = s.cfg.energy.max; hold(w, w.dt, [{ [slot]: i % 80 < 70 }], ...w.ships); }
      assert.ok(Number.isFinite(p.hp) && Number.isFinite(b.crew), `${cfg.id} ${slot}`);
      hurt += b.cfg.crew - b.crew + w.parts.reduce((sum, one) => sum + one.maxHp - one.hp, 0);
    }
    if (!hurt) useless.push(cfg.id);
  }
  assert.deepEqual(useless, ['basilica_dreadnought'], 'which has to ram it');
});

test('it keeps all of its hull off the planet, and smashes rocks without a scratch', () => {
  const { w, b, part } = facing();
  still(w, 0.1);
  Object.assign(b, { x: w.centralBody.r + fit.size * 1.6, y: 0, angle: radians(Math.PI), vx: -150 });
  for (let i = 0; i < 3 / w.dt; i++) { w.step([{}]); assert.ok(w.arena.distance(part('nose'), w.centralBody) >= part('nose').r + w.centralBody.r - 5); }
  assert.ok(b.vx > 0, 'it bounced');
  const rocky = new World({ ...weightless, asteroids: { ...weightless.asteroids, count: [1, 1] } }, seated([byId('iron_swarm'), shipped], { sides: [0, 1] }), { seed: 2 }), [, r] = rocky.ships, [rock] = rocky.asteroids;
  rocky.step([{}]);
  Object.assign(r, { x: 600, y: 0, vx: 0, vy: 0, invuln: 0, shield: 0 });
  Object.assign(rock, { x: 600, y: r.r + rock.r - 1, vx: 0, vy: -300 });
  rocky.step([{}]);
  assert.equal(r.crew, r.cfg.crew);
});

test('its hull bounces off a singularity too', () => {
  const { w, s, b, part } = facing(), engines = part('engines');
  const at = { x: engines.x - engines.r - 60, y: engines.y };
  openWell(w, spawnProjectile(w, s, { ...at, angle: radians(0), speed: 0, ab: ability(byId('singularity_frigate'), 'secondary', 'projectile') }));
  w.wells[0].GM = 0;
  b.vx = -150;
  for (let i = 0; i < 1 / w.dt; i++) { w.step([{}]); assert.ok(w.arena.distance(part('engines'), at) >= part('engines').r + w.wells[0].r - 5); }
  assert.ok(b.vx > 0);
});

test('a flagship goes along in a snapshot, and is part of what two games compare', () => {
  const { w, b, part } = facing({ escort: true });
  still(w, 3);
  beat(w, w.ships[2]);
  damage(w, part('port'), 1000, 0, 0);
  still(w, 1);
  const copy = facing({ escort: true }).w;
  loadWorld(copy, JSON.parse(JSON.stringify(saveWorld(w))));
  assert.equal(hashWorld(copy), hashWorld(w));
  for (const world of [w, copy]) { world.ships[1].crew = 10; run(world, 8); }
  assert.equal(b.flagship!.phase, 3);
  assert.equal(hashWorld(copy), hashWorld(w));
  assert.ok(copy.parts.length && copy.parts.every((p) => p.owner === copy.ships[1]));
  const [p] = w.parts;
  for (const field of ['hp', 'aim', 'rest'] as const) {
    const was = p[field];
    p[field] += 1;
    assert.notEqual(hashWorld(copy), hashWorld(w), field);
    p[field] = was;
  }
  for (const field of ['launch', 'ram'] as const) {
    const was = b.flagship![field];
    b.flagship![field] += 1;
    assert.notEqual(hashWorld(copy), hashWorld(w), field);
    b.flagship![field] = was;
  }
});

test('its pilot cruises behind the escorts and holds its fire, and goes for the enemy once it is desperate', () => {
  const flown = (phase: 1 | 2 | 3) => {
    const w = new World(weightless, seated([byId('concord_explorer'), shipped, byId('chrome_raider')], { sides: [0, 1, 1] }), { seed: 2 }), [s, b, e] = w.ships, pilot = new AIPilot(w, b, 'hard');
    for (const ship of w.ships) { ship.vx = ship.vy = 0; ship.invuln = 0; }
    w.step([{}]);
    if (phase > 1) beat(w, e);
    if (phase > 2) b.crew = 10;
    w.step([{}]);
    b.shield = phase === 1 ? 1 : 0;
    let fired = 0, thrust = 0, off = Infinity;
    Object.assign(b, { x: 700, y: 0, vx: 0, vy: 0, angle: radians(0) });
    for (let i = 0; i < 180; i++) {
      Object.assign(s, { x: b.x + 180 * 1.25 * Math.cos(b.angle) + 120 * Math.cos(b.angle), y: b.y + 345 * Math.sin(b.angle), vx: 0, vy: 0, crew: s.cfg.crew });
      const input = pilot.update();
      if (input.primary || input.secondary) fired++;
      if (input.thrust) thrust++;
      off = Math.abs(normAngle(w.arena.bearing(b, s) - b.angle));
      w.step([{}, input]);
      b.energy = b.cfg.energy.max;
    }
    return { fired, thrust, off };
  };
  const [behind, open, desperate] = [flown(1), flown(2), flown(3)];
  assert.equal(behind.fired, 0, 'an enemy right in front of it, behind its shield');
  assert.ok(open.fired > 0, 'and with its shield down');
  assert.ok(desperate.thrust > 150, `full thrust at it: ${desperate.thrust}`);
  assert.ok(open.thrust < desperate.thrust && behind.thrust < desperate.thrust, `${behind.thrust} ${open.thrust} ${desperate.thrust}`);
});

test('pilots go for the escorts first, as nothing hurts the flagship, and then for it', () => {
  const { w, s, b, e } = facing({ escort: true });
  assert.equal(w.enemyOf(s), e, 'though it is further off');
  beat(w, e);
  assert.equal(w.enemyOf(s), b);
});

test('a campaign ends with that battle: the flagship first, then its escorts, and it is won once it is gone', () => {
  const c = wellEquipped(Campaign.start(campaign, ships, 3, upgrades));
  c.state.ark = { ...c.state.flagship };
  assert.ok(c.attackFlagship());
  const battle = c.battle!, w = worldOf(game, battle);
  w.step([{}]);
  const [b, ...escorts] = w.ships.filter((s) => s.side === 1);
  assert.equal(b.cfg.name, campaign.flagship.name);
  assert.equal(escorts.length, 2);
  assert.equal(w.fleets[b.player].length, 1 + c.state.escorts.length);
  assert.equal(w.parts.length, PART_NAMES.length);
  assert.match(hexInfo(c, c.state.flagship, (id) => ships.find((s) => s.id === id)).text, /shield holds until its escorts/);
  c.settle([[1], [0, 0, 0]], 1);
  assert.equal(c.state.over, 'won');
});

test('a battle with one ship of each side at a time can be won: there is no seat for its escorts while it flies', () => {
  const c = Campaign.start(campaign, ships, 3, upgrades);
  c.state.ark = { ...c.state.flagship };
  c.attackFlagship();
  const { seats, ...battle } = c.battle!, theirs = seats.findIndex((s) => s.side);
  const w = worldOf(game, { ...battle, seats: seats.slice(0, theirs + 1) }), b = w.ships.find((s) => s.flagship)!;
  run(w, 5);
  assert.equal(b.flagship!.phase, 2);
  assert.equal(b.shield, 0);
});

test('the words don\'t speak of escorts or a shield that aren\'t there', () => {
  const { w, e } = facing({ escort: true });
  damage(w, e, 1000, e.x, e.y);
  assert.equal(holdText(w), 'Shield down: shoot it apart', 'before the flagship takes notice');
  const c = Campaign.start(campaign, ships, 3, upgrades), text = () => hexInfo(c, c.state.flagship, (id) => ships.find((s) => s.id === id)).text;
  assert.match(text(), /shield/);
  c.state.escorts = [];
  assert.doesNotMatch(text(), /shield/);
});

test('whatever hits an area, pierces or arcs hurts the hull once, at the nearest part', () => {
  const lost = ({ w, b }: Pick<ReturnType<typeof facing>, 'w' | 'b'>) => b.cfg.crew - b.crew + w.parts.reduce((sum, p) => sum + p.maxHp - p.hp, 0);
  const tough = { hp: { nose: 1000, battery: 1000, hangar: 1000, engines: 1000 } };
  for (const [id, slot, most] of [
    ['nova_ascendant', 'secondary', ability(byId('nova_ascendant'), 'secondary', 'projectile').explode!.damage],
    ['teardrop_probe', 'secondary', ability(byId('teardrop_probe'), 'secondary', 'blink').pathDamage],
    ['dawnstar_battleship', 'secondary', 4 * ability(byId('dawnstar_battleship'), 'secondary', 'beam').damage /* (with all of its energy) */],
    ['chrome_raider', 'primary', ability(byId('chrome_raider'), 'primary', 'projectile').explode!.damage],
  ] as const) {
    const all = facing({ mine: byId(id), change: tough }), { w, s, b } = all;
    still(w, 0.1);
    quiet(w);
    Object.assign(s, { x: b.x + 130, y: b.y + 330, angle: radians(-Math.PI / 2 - 0.4), energy: s.cfg.energy.max });
    const shots = new Set<number>();
    let last = 0, biggest = 0;
    for (let i = 0; i < 5 / w.dt; i++) {
      hold(w, w.dt, [{ [slot]: i < 100 }], ...w.ships);
      for (const p of w.projectiles) shots.add(p.id);
      const now = lost(all);
      biggest = Math.max(biggest, now - last);
      last = now;
    }
    assert.ok(biggest > 0, `${id} hits`);
    assert.ok(biggest <= most, `${id} took ${biggest} at once, ${most} a hit`);
  }
});

test('a disc that comes back hits the hull once, whichever of it comes first', () => {
  const once = ability(byId('grid_lightjet'), 'primary', 'projectile').damage, tough = { hp: { nose: 1000, battery: 1000, hangar: 1000, engines: 1000 } };
  let hits = 0;
  for (let deg = -140; deg <= -60; deg += 4) {
    const { w, s, b } = facing({ mine: byId('grid_lightjet'), change: tough });
    still(w, 0.1);
    quiet(w);
    Object.assign(s, { x: b.x - 150, y: b.y + 150, angle: radians((deg * Math.PI) / 180) });
    w.useAbility(s, 'primary');
    hold(w, 5, [{}], ...w.ships);
    const lost = b.cfg.crew - b.crew + w.parts.reduce((sum, p) => sum + p.maxHp - p.hp, 0);
    assert.ok(lost <= once, `${lost} at ${deg}`);
    if (lost) hits++;
  }
  assert.ok(hits > 5);
});

test('a storm that covers the hull hurts it once a tick, and a light wall as often as any ship', () => {
  const { w, s, b } = facing({ change: { hp: { nose: 1000, battery: 1000, hangar: 1000, engines: 1000 } } }), left = () => b.crew + w.parts.reduce((sum, p) => sum + p.hp, 0);
  still(w, 0.1);
  const full = left();
  w.add(w.zones, { id: w.nextId++, kind: 'zone', owner: s, x: b.x + 60, y: b.y, vx: 0, vy: 0, look: 'storm', radius: 400, dps: 3, damage: 0, shredsShots: false, t: 2, duration: 2, acc: {}, hit: {}, color: '#ffffff', alive: true });
  still(w, 2.2);
  assert.ok(Math.abs(full - left() - 6) <= 1, `three a second for two seconds: ${full - left()}`);
  const before = left();
  for (let i = 0; i < 40; i++) w.add(w.walls, { id: w.nextId++, kind: 'wall', owner: s, x: b.x - 100 + i * 8, y: b.y + 40, dx: 8, dy: 0, damage: 3, t: 5, duration: 5, color: '#ffffff', alive: true });
  still(w, 0.3);
  assert.equal(before - left(), 3);
});

test('what works on a ship works on it through its parts: corrosion, status effects, drained energy and stolen crew', () => {
  const did = (id: string, slot: 'primary' | 'secondary', seen: (b: Ship, s: Ship) => boolean) => {
    const { w, s, b, part } = facing({ mine: byId(id), change: { hp: { nose: 1000, battery: 1000, hangar: 1000, engines: 1000 } } }), p = part('nose');
    still(w, 0.1);
    quiet(w);
    Object.assign(s, { x: p.x + p.r + s.r + 60, y: p.y, angle: radians(Math.PI), crew: Math.ceil(s.cfg.crew / 2) });
    let ok = false;
    for (let i = 0; i < 4 / w.dt && !ok; i++) { s.energy = s.cfg.energy.max; p.rest = 1000; hold(w, w.dt, [{ [slot]: i % 80 < 70 }], ...w.ships); ok = seen(b, s); }
    return ok;
  };
  assert.ok(ships.some((cfg) => (['primary', 'secondary'] as const).some((slot) => did(cfg.id, slot, (b) => b.dots.length > 0))), 'corrosion');
  assert.ok(did('formic_breaker', 'primary', (b) => b.status.freeze > 0), 'frozen');
  assert.ok(did('mire_leech', 'primary', (_, s) => s.crew > Math.ceil(s.cfg.crew / 2)), 'crew stolen');
});

test('weapons that aim by themselves pass over it while it is behind its escorts', () => {
  const nova = facing({ mine: byId('nova_ascendant'), escort: true }), concord = facing({ escort: true });
  for (const { s, b, e } of [nova, concord]) { Object.assign(s, { x: b.x + 420, y: 0, angle: radians(Math.PI) }); Object.assign(e, { x: s.x - 40, y: 190 }); }
  const gun = nova.s.cfg.primary as BeamAbility, lance = nova && (['primary', 'secondary'] as const).map((slot) => concord.s.cfg[slot]).find((ab) => ab?.type === 'channel') as ChannelAbility;
  assert.deepEqual(nova.w.autoTargets(nova.s, gun), [nova.e]);
  Object.assign(concord.e, { x: concord.s.x - 330, y: 60 });
  assert.equal(trackedTarget(concord.w, concord.s, { ...lance, trackArc: degrees(60) })?.target, concord.e);
  beat(nova.w, nova.e);
  assert.notDeepEqual(nova.w.autoTargets(nova.s, gun), [], 'and then find it');
});

test('a ship that has got in among its parts comes out again, wherever that was', () => {
  for (const id of ['teardrop_probe', 'umbral_weaver', 'concord_explorer']) {
    for (let x = -118; x <= 182; x += 20) for (let y = -78; y <= 82; y += 20) {
      const { w, s, b } = facing({ mine: byId(id) });
      still(w, 0.1);
      quiet(w);
      Object.assign(s, { x: b.x + x, y: b.y + y, vx: 0, vy: 0, crew: s.cfg.crew });
      hold(w, 2.5, [{}], b);
      assert.ok(w.arena.distance(s, b) > s.r + b.r - 1 && w.parts.every((p) => w.arena.distance(s, p) > p.r), `${id} from ${x}, ${y}`);
    }
  }
});

test('fighters that were turned leave room for new ones', () => {
  const { w, s, b } = facing();
  still(w, 0.1);
  b.crew = 10;
  still(w, 0.2);
  for (const d of w.drones) { assert.equal(d.owner, b); d.launcher = b; d.owner = s; }
  b.flagship!.launch = 0;
  for (let i = 0; i < 3; i++) { still(w, 0.1); b.flagship!.launch = 0; }
  assert.ok(w.drones.filter((d) => d.owner === b).length >= fit.hangar.maxActive - 1);
});

test('an Iron Swarm with Kamikaze that dies against one of its parts takes 8 more of its crew', () => {
  const died = (kamikaze: number) => {
    const swarm = byId('iron_swarm'), { w, s, b, part } = facing({ mine: { ...swarm, secondary: { ...ability(swarm, 'secondary', 'buff'), kamikaze } } }), nose = part('nose');
    b.flagship!.phase = 2; b.shield = 0;
    const crew = b.crew;
    Object.assign(s, { crew: 1, x: nose.x + nose.r + s.r + 3, y: nose.y, vx: -400, vy: 0, invuln: 0 });
    run(w, 0.1);
    return [s.alive, crew - b.crew];
  };
  assert.deepEqual([died(0), died(8)], [[false, 0], [false, 8]]);
});

test('its escorts only bump into its middle too', () => {
  const { w, b, e } = facing({ escort: true });
  Object.assign(e, { x: b.x, y: b.y + b.r + e.r + 5, vy: -400 });
  run(w, 0.2);
  assert.equal(e.crew, e.cfg.crew);
  assert.ok(e.vy > 0, 'it bounced');
});

test('with only cloaked escorts left, there is still somebody to fight', () => {
  const { w, s, e } = facing({ escort: true });
  e.cloak = 5;
  assert.equal(w.enemyOf(s), e);
});

test('a drone that latched on to its nose goes along as it turns, and lets go at the hull', () => {
  const carrier = ships.find((cfg) => (['primary', 'secondary'] as const).some((slot) => { const ab = cfg[slot]; return ab?.type === 'summon' && ab.drone === 'boarder'; }))!, slot = carrier.primary?.type === 'summon' ? 'primary' : 'secondary';
  const { w, s, b, part } = facing({ mine: carrier }), nose = part('nose');
  still(w, 0.1);
  quiet(w);
  Object.assign(s, { x: nose.x + 200, y: 0, angle: radians(Math.PI) });
  w.useAbility(s, slot);
  const [d] = w.drones;
  Object.assign(d, { x: nose.x, y: nose.y + nose.r });
  w.step([{}]);
  assert.equal(d.attached, b);
  b.angle = radians(Math.PI / 2);
  w.step([{}]);
  assert.ok(w.arena.distance(d, nose) < nose.r + d.r, 'still on it');
  d.drain = 0;
  w.step([{}]);
  assert.equal(d.attached, null);
  assert.ok(w.arena.distance(d, b) > w.arena.distance(nose, b), 'not at its middle');
});

// ---------------------------------------------------------------- the worlds that weaken it

/** A campaign just before the last battle, with a fleet of so many, that holds these worlds. */
function lastBattle(held: string[], fleet = 3) {
  const c = wellEquipped(Campaign.start({ ...campaign, map: { ...campaign.map, worlds: 9 } }, ships, 3, upgrades));
  for (const p of c.state.places) p.held = held.includes(p.kind);
  c.state.fleet = Array.from({ length: fleet }, () => ({ id: 'concord_explorer', crew: byId('concord_explorer').crew }));
  c.state.ark = { ...c.state.flagship };
  return c;
}
const told = (c: Campaign) => hexInfo(c, c.state.flagship, (id) => ships.find((s) => s.id === id));

test('while the shipyard world is held two escorts stay away, and they are back once it is lost', () => {
  const c = lastBattle(['shipyard-world']), all = [...c.state.escorts];
  assert.equal(all.length, 3);
  assert.deepEqual(c.escorts, all.slice(0, 1));
  assert.equal(told(c).ships!.length, 2);
  c.attackFlagship();
  assert.deepEqual(c.battle!.teamFleets[1].slice(1).map((s) => s.id), all.slice(0, 1));
  c.settle([[1, 1, 1], [50, 0]]);
  assert.deepEqual([c.escorts, c.state.escorts], [[], all.slice(1)], 'the one that was beaten is gone for good');
  assert.doesNotMatch(told(c).text, /shield/);
  for (const p of c.state.places) p.held = false;
  assert.deepEqual(c.escorts, all.slice(1));
});

test('nobody learns anything from escorts that stayed away', () => {
  const c = lastBattle(['shipyard-world']);
  c.state.alarm = 0;
  c.state.ark = { ...c.state.flagship };
  c.state.escorts = ['tomb_scythe', 'zealot_lantern', 'zealot_lantern'];
  assert.ok(c.attackFlagship());
  const { blueprints, scanned } = c.settle([[0, 0, 5], [50, 3]], 3);
  assert.deepEqual([blueprints, scanned, c.state.scans ?? {}], [[], undefined, {}]);
});

test('while the shield world is held its shield doesn\'t come back in the last phase', () => {
  for (const held of [true, false]) {
    const { w, b } = facing({ change: lastBattle(held ? ['shield-world'] : []).flagship.flagship });
    still(w, 0.1);
    assert.equal(b.flagship!.phase, 2);
    b.crew = 1;
    still(w, 0.1);
    assert.deepEqual([b.flagship!.phase, b.shield > 0], [3, !held]);
  }
});

test('while the rebel world is held two rebel ships are on the player\'s side, one at a time, with half their crew, and those that are lost stay lost', () => {
  const c = lastBattle(['rebel-world']), rebels = c.rebels;
  assert.ok(rebels.every((id) => byId(id).score >= 14 && byId(id).score <= 22));
  assert.ok(!rebels.some((id) => campaign.dominion.includes(id)));
  assert.deepEqual(told(c).facts!.find(([name]) => name === 'On your side'), ['On your side', '2 rebel ships']);
  c.state.turn++;
  assert.deepEqual(c.rebels, rebels, 'the same ones on every turn');
  c.attackFlagship();
  const { seats } = c.battle!;
  assert.deepEqual(seats.map((s) => [s.side, s.joins]), [[0, undefined], [0, undefined], [0, undefined], [1, undefined], [1, undefined], [1, undefined], [0, true]]);
  const theirs = (b: CampaignBattle) => b.seats.slice(6).flatMap((s) => [s.ship, ...s.reserves!]);
  assert.deepEqual(theirs(c.battle!).map((s) => s.id), rebels);
  for (const s of theirs(c.battle!)) assert.equal(s.aboard, Math.ceil(s.crew / 2));
  const rebelWorld = c.rules.places.find((p) => p.lastBattle?.rebels)!, green = new Campaign({ ...c.rules, places: c.rules.places.map((p) => (p === rebelWorld ? { ...p, lastBattle: { rebels: { ...p.lastBattle!.rebels!, skill: 'easy' } } } : p)) }, ships, c.state, upgrades);
  assert.deepEqual(green.battle!.seats.slice(6).map((s) => s.skill), ['easy']);
  const regens = () => [...green.battle!.seats.map((s) => s.ship), ...theirs(green.battle!)].map((s) => s.energy.regenPerSecond), calm = regens();
  Object.defineProperty(green, 'setting', { value: { regen: 0.5 } });
  assert.deepEqual(regens(), calm.map((n) => n / 2), 'an ion storm is one for them too');
  const { battles } = c.state, thrusts = c.battle!.seats.map((s) => s.ship.thrust);
  c.state.odd = true;
  while (oddityOf(c)!.name !== 'Slippery space') c.state.battles++;
  assert.deepEqual(c.battle!.seats.map((s) => s.ship.thrust), thrusts.map((n) => n * 2), 'and so is an odd rule');
  delete c.state.odd;
  c.state.battles = battles;
  assert.equal(parseCampaign(JSON.stringify({ ...c.state, rebels: ['nobody'] }), c.rules, ships, upgrades), null);
  c.settle([[1, 1, 1], [50, 0, 0, 5]], 3, false, 0, rebels.slice(1));
  const again = parseCampaign(JSON.stringify(c.state), c.rules, ships, upgrades)!;
  assert.deepEqual(again.rebels, rebels.slice(1));
  assert.equal(told(again).facts!.find(([name]) => name === 'On your side')![1], '1 rebel ship');
  again.state.fleet = [{ id: 'concord_explorer', crew: 5 }];
  Object.assign(again.state, { ark: { ...again.state.flagship }, acted: false });
  again.attackFlagship();
  assert.deepEqual(again.battle!.seats.flatMap((s) => (s.joins ? [s.joins, s.ship.id, ...s.reserves!.map((r) => r.id)] : [])), [true, ...rebels.slice(1)]);
  for (const p of again.state.places) p.held = false;
  assert.deepEqual(again.rebels, [], 'none while the Dominion has their world');
});

test('the two rebels are different ships, unless there are too few to draw from', () => {
  const c = lastBattle(['rebel-world']), others = ships.map((s) => s.id).filter((id) => !campaign.dominion.includes(id));
  for (c.state.seed = 0; c.state.seed < 100; c.state.seed++) assert.equal(new Set(c.rebels).size, 2, `seed ${c.state.seed}`);
  const few = new Campaign({ ...c.rules, dominion: [...campaign.dominion, ...others.slice(1)] }, ships, c.state, upgrades);
  assert.deepEqual(few.rebels, [others[0], others[0]]);
});

test('one rebel ship at a time fights beside the player\'s, the next comes when it is lost, and the ark can still send one early', () => {
  const c = lastBattle(['rebel-world'], 4);
  c.attackFlagship();
  const battle = c.battle!, w = worldOf(game, battle), b = w.ships.find((s) => s.flagship)!;
  assert.deepEqual([battle.seats.findIndex((s) => s.empty), battle.seats.findIndex((s) => s.joins), battle.seats.length], [6, 7, 8]);
  const here = () => (w.ships[7].alive ? w.ships[7].cfg.id : null), wait = (seconds: number) => { for (const s of w.ships) s.invuln = 99; run(w, seconds); };
  const beatAll = () => { for (const s of w.ships) if (s.side === 1 && s !== b && s.alive) { s.shield = s.invuln = s.arriving = 0; w.damageShip(s, 999); } };
  const { waitSeconds, openSeconds } = game.match.gate;
  assert.equal(here(), null);
  assert.deepEqual(rebelsLeft(w), c.rebels, 'who has yet to come is not lost');
  run(w, 0.2);
  assert.equal(w.gates.length, 1);
  assert.ok(w.arena.distance(w.gates[0], w.ships[0]) < 900, 'its gate is beside the player');
  wait(openSeconds + 0.5);
  assert.equal(here(), c.rebels[0]);
  assert.equal(w.ships[7].crew, Math.ceil(w.ships[7].cfg.crew / 2));
  assert.equal(nextInReserve(w)!.id, c.state.fleet[3].id, 'the ark sends its own ship, not a rebel');
  assert.ok(sendHelp(w, 'reserve', battle.help!));
  wait(waitSeconds + 1);
  assert.ok(!w.ships[6].onCall);
  assert.deepEqual([here(), flewIn(w, 0), crewLeft(w, 0).length], [c.rebels[0], 4, 4]);
  Object.assign(w.ships[0], { shield: 0, invuln: 0, arriving: 0 });
  w.damageShip(w.ships[0], 999);
  assert.deepEqual(crewLeft(w, 0).map((n) => n > 0), [false, true, true, true], 'the crew of a rebel is not that of a ship of the fleet');
  beatAll();
  wait(waitSeconds + 1);
  beatAll();
  wait(openSeconds + 0.5);
  assert.deepEqual([b.flagship!.phase, here(), w.ships.length], [2, c.rebels[0], 8], 'no second one as long as the first is there');
  const loseRebel = () => { Object.assign(w.ships[7], { shield: 0, invuln: 0, arriving: 0 }); w.damageShip(w.ships[7], 999); };
  loseRebel();
  assert.deepEqual(rebelsLeft(w), c.rebels.slice(1));
  wait(waitSeconds + 0.5);
  assert.deepEqual([here(), w.ships[7].crew, rebelsLeft(w)], [c.rebels[1], Math.ceil(w.ships[7].cfg.crew / 2), c.rebels.slice(1)]);
  loseRebel();
  wait(waitSeconds + 1);
  assert.deepEqual([here(), rebelsLeft(w)], [null, []]);
});

test('the battle is lost with the last ship of the fleet and of the rebels', () => {
  const c = lastBattle(['rebel-world'], 1);
  c.attackFlagship();
  const w = worldOf(game, c.battle!), { openSeconds, waitSeconds } = game.match.gate, rebel = w.sides.length - 1, lose = (seat: number) => { Object.assign(w.ships[seat], { shield: 0, invuln: 0, arriving: 0 }); w.damageShip(w.ships[seat], 999); };
  run(w, openSeconds + 0.5);
  lose(0);
  for (let left = c.rebels.length; left > 0; left--) {
    w.step([{}]);
    assert.equal(w.endTimer, null, 'the rebels fight on');
    if (!w.ships[rebel].alive) run(w, waitSeconds + 0.1);
    lose(rebel);
  }
  run(w, game.match.endDelay + 0.5);
  assert.deepEqual([w.over, w.winner], [true, 1]);
});
