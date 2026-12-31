// The Dominion's flagship (src/sim/flagship.ts): its parts and what each does, the three phases of its battle, what hurts it, and how it is flown.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AIPilot } from '../../../src/ai/ai.ts';
import { degrees, normAngle, radians, fromDegrees } from '../../../src/maths/angles.ts';
import { Campaign, parseCampaign } from '../../../src/campaign/campaign.ts';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { type CampaignBattle, crewLeft, flewIn, rebelsLeft } from '../../../src/campaign/campaign-battle.ts';
import { oddityOf } from '../../../src/campaign/quests.ts';
import { nextInReserve, sendHelp } from '../../../src/fight-setup/ark-help.ts';
import { hexInfo, holdText } from '../../../src/campaign/campaign-words.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { FightLog } from '../../../src/replay/highlights.ts';
import { hashWorld, loadWorld, saveWorld } from '../../../src/sim/netstate.ts';
import { World } from '../../../src/sim/sim.ts';
import { trackedTarget } from '../../../src/sim/beams.ts';
import { damage } from '../../../src/sim/damage.ts';
import { hullReach, isPartGuarded, middleUnder, moveParts, PARTS, PART_NAMES, touchesHull, type PartName } from '../../../src/sim/flagship.ts';
import { latchTo, limpetPlace, updateDrone } from '../../../src/sim/drones.ts';
import { cos, sin } from '../../../src/maths/trig.ts';
import { statMultiplier } from '../../../src/sim/ships.ts';
import { byId, hold, run, weightless, seated } from './arena.ts';
import { worldOf } from '../campaign/campaign-player.ts';
import { openWell, spawnProjectile } from '../../../src/sim/projectiles.ts';
import { ability, readJson } from '../../support/helpers.ts';
import { wellEquipped } from '../campaign/equipped.ts';
import type { Ship } from '../../../src/sim/entities.ts';
import type { BeamAbility, ChannelAbility, FittedShip, FlagshipFit, ShipConfig } from '../../../src/config/types.ts';

const loaded = loadConfig(readJson), { game, ships, gauntlet: { upgrades } } = loaded, campaign = campaignRules(loaded);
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

/** The battle has gone on for a while, with an escort left. */
function escorted() {
  const all = facing({ escort: true });
  still(all.w, 8);
  return all;
}
/** Then the escort was beaten. */
function escortBeaten() {
  const all = escorted();
  beat(all.w, all.e);
  return all;
}

test('while an escort is left, the flagship is shielded', () => {
  const { w, b, part } = escorted();
  assert.equal(b.flagship!.phase, 1);
  assert.equal(holdText(w), 'Shielded: beat its last escort');
  assert.ok(isPartGuarded(part('nose')));
});

test('while an escort is left, nothing hurts the flagship or its parts', () => {
  const { w, b, part } = escorted();
  for (const at of [b, part('port')]) damage(w, at, 50, at.x, at.y);
  assert.deepEqual([b.crew, part('port').hp], [b.cfg.crew, fit.hp.battery]);
});

test('while an escort is left, only the nose gun fires', () => {
  const { w, s } = escorted();
  assert.ok(s.crew < s.cfg.crew, 'the nose gun');
  assert.equal(w.projectiles.length, 0, 'not the batteries');
});

test('once the last escort is beaten, the flagship\'s shield is down', () => {
  const { w, b } = escortBeaten();
  assert.equal(b.flagship!.phase, 2);
  assert.equal(b.shield, 0);
  assert.equal(holdText(w), 'Shield down: shoot it apart');
});

test('once the last escort is beaten, the parts can be shot', () => {
  const { w, part } = escortBeaten();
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

/** With no escort, the flagship has just been damaged badly. */
function desperate() {
  const all = facing(), { w, b } = all;
  still(w, 0.2);
  assert.equal(b.flagship!.phase, 2);
  b.crew = Math.floor(b.cfg.crew * fit.rage.crewShare);
  w.step([{}]);
  return all;
}
/** Then, with its nose gun ready, it stayed so for as long as its shield lasts. `each` looks after every step. */
function shieldSpent(each: (all: ReturnType<typeof facing>) => void = () => {}) {
  const all = desperate(), { w, b, part } = all;
  still(w, 0.5);
  part('nose').rest = 0;
  for (let i = 0; i < fit.rage.shieldSeconds / w.dt; i++) { b.energy = b.cfg.energy.max; still(w, w.dt); each(all); }
  return all;
}

test('a flagship that is badly damaged turns desperate', () => {
  const { w, b } = desperate();
  assert.deepEqual([b.flagship!.phase, holdText(w)], [3, 'Desperate: don\'t get rammed']);
});

test('a desperate flagship gets its shield back for a moment', () => {
  assert.ok(desperate().b.shield > fit.rage.shieldSeconds - 0.1);
  assert.equal(shieldSpent().b.shield, 0);
});

test('a desperate flagship launches fighters', () => {
  const { w } = desperate();
  still(w, 0.5);
  assert.equal(w.drones.filter((d) => d.type === 'fighter').length, fit.hangar.count);
});

test('a desperate flagship\'s nose gun is silent', () => {
  shieldSpent(({ part }) => assert.equal(part('nose').aim, 0, 'an enemy right ahead'));
});

test('a flagship stays desperate, with no more fighters out than it can have', () => {
  const { w, b } = shieldSpent();
  still(w, 25);
  assert.ok(w.drones.filter((d) => d.alive).length <= fit.hangar.maxActive);
  assert.equal(b.flagship!.phase, 3);
});

/** This part of the flagship has been shot off. `before`: the flagship's crew until then. */
function shotOff(name: PartName) {
  const all = facing();
  still(all.w, 0.1);
  const p = all.part(name), before = all.b.crew;
  damage(all.w, p, 1000, p.x, p.y);
  all.w.step([{}]);
  return { ...all, gone: p, before };
}
for (const name of ['nose', 'hangar', 'port', 'starboard', 'engines'] as const) {
  test(`shooting off the flagship's ${name} takes the part and costs it crew`, () => {
    const { w, b, gone, before } = shotOff(name);
    assert.equal(before - b.crew, fit.crewPerPart);
    assert.deepEqual(b.flagship!.lost, [name]);
    assert.ok(!w.parts.includes(gone));
  });
}

test('without its nose gun the flagship fires nothing ahead', () => {
  const { w, s, b } = shotOff('nose');
  b.energy = b.cfg.energy.max;
  quiet(w);
  const { crew } = s;
  still(w, 8);
  assert.equal(s.crew, crew);
});

test('without its hangar the flagship launches no fighters, even desperate', () => {
  const { w, b } = shotOff('hangar');
  b.crew = 5;
  still(w, 3);
  assert.equal(w.drones.length, 0);
});

for (const [name, fires] of [['port', false], ['starboard', true]] as const) {
  test(`without its ${name} battery the flagship ${fires ? 'still fires' : 'fires nothing'} to its left`, () => {
    const { w, s, b } = shotOff(name);
    Object.assign(s, { x: b.x - 80, y: b.y + 450 });
    let shots = 0;
    for (let i = 0; i < 4 / w.dt; i++) { still(w, w.dt); shots = Math.max(shots, w.projectiles.length); }
    assert.equal(shots > 0, fires);
  });
}

test('without its engines the flagship is slower to thrust and to turn', () => {
  const { b } = shotOff('engines');
  assert.equal(statMultiplier(b, 'thrustMultiplier'), fit.crippled.thrust);
  assert.equal(statMultiplier(b, 'turnMultiplier'), fit.crippled.turnRate);
});

test('lost engines stay lost when the flagship is desperate', () => {
  const { w, b } = shotOff('engines');
  b.crew = 5;
  w.step([{}]);
  assert.equal(statMultiplier(b, 'thrustMultiplier'), fit.crippled.thrust);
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

/** A flagship that has lost its escort and a part, and a copy of the world loaded from its snapshot. */
function copied() {
  const { w, b, part } = facing({ escort: true });
  still(w, 3);
  beat(w, w.ships[2]);
  damage(w, part('port'), 1000, 0, 0);
  still(w, 1);
  const copy = facing({ escort: true }).w;
  loadWorld(copy, JSON.parse(JSON.stringify(saveWorld(w))));
  return { w, b, copy };
}
/** Both have then gone on, desperate. */
function goneOn() {
  const all = copied(), { w, copy } = all;
  for (const world of [w, copy]) { world.ships[1].crew = 10; run(world, 8); }
  assert.equal(hashWorld(copy), hashWorld(w));
  return all;
}

test('a flagship goes along in a snapshot', () => {
  const { w, copy } = copied();
  assert.equal(hashWorld(copy), hashWorld(w));
});

test('a copy from a snapshot of a flagship goes on as the first game does', () => {
  assert.equal(goneOn().b.flagship!.phase, 3);
});

test('the parts in a copy from a snapshot belong to its own flagship', () => {
  const { copy } = goneOn();
  assert.ok(copy.parts.length && copy.parts.every((p) => p.owner === copy.ships[1]));
});

for (const field of ['hp', 'aim', 'rest'] as const) {
  test(`a flagship part's ${field} is part of what two games compare`, () => {
    const { w, copy } = goneOn();
    w.parts[0][field] += 1;
    assert.notEqual(hashWorld(copy), hashWorld(w));
  });
}
for (const field of ['launch', 'ram'] as const) {
  test(`a flagship's ${field} is part of what two games compare`, () => {
    const { w, b, copy } = goneOn();
    b.flagship![field] += 1;
    assert.notEqual(hashWorld(copy), hashWorld(w));
  });
}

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

/** The campaign's last battle, one step in. */
function lastFight() {
  const c = wellEquipped(Campaign.start(campaign, ships, 3, upgrades));
  c.state.ark = { ...c.state.flagship };
  assert.ok(c.attackFlagship());
  const w = worldOf(game, c.battle!);
  w.step([{}]);
  const [b, ...escorts] = w.ships.filter((s) => s.side === 1);
  return { c, w, b, escorts };
}

test('in the last battle of a campaign the flagship comes first, then its escorts', () => {
  const { c, w, b, escorts } = lastFight();
  assert.equal(b.cfg.name, campaign.flagship.name);
  assert.equal(escorts.length, 2);
  assert.equal(w.fleets[b.player].length, 1 + c.state.escorts.length);
  assert.equal(w.parts.length, PART_NAMES.length);
});

test('the map says that the flagship\'s shield holds until its escorts are gone', () => {
  const { c } = lastFight(), { text } = hexInfo(c, c.state.flagship, (id) => ships.find((s) => s.id === id));
  assert.ok(text.includes('shield holds until its escorts'), text);
});

test('a campaign is won once the flagship is gone', () => {
  const { c } = lastFight();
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
    Object.assign(s, { x: b.x - 150, y: b.y + 150, angle: fromDegrees(deg) });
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

for (const name of ['nose', 'hangar', 'port', 'starboard', 'engines'] as const) {
  test(`a drone that lets go of its ${name} comes off clear of the whole hull`, () => {
    const { w, s, b, part } = facing({ mine: ships.find((cfg) => cfg.id === 'ravager_hulk') }), on = part(name);
    w.useAbility(s, 'secondary');
    w.drones.length = 1;
    const [d] = w.drones;
    for (let way = 0; way < 360; way += 15) {
      w.arena.placeFrom(d, on, fromDegrees(way), on.r);
      latchTo(w, d, b);
      Object.assign(d, { attached: b, returning: false, drain: 0, life: 9 });
      updateDrone(w, d);
      assert.ok(!d.attached && !touchesHull(w, d, b), `from ${way} degrees`);
    }
  });
}

test('a rock that hits a drone on one of its parts destroys the drone', () => {
  const { w, s, b, part } = facing({ mine: ships.find((cfg) => cfg.id === 'ravager_hulk') }), nose = part('nose');
  still(w, 0.1);
  w.useAbility(s, 'secondary');
  w.drones.length = 1;
  const [d] = w.drones;
  Object.assign(d, { x: nose.x, y: nose.y + nose.r });
  w.collide();
  assert.equal(d.attached, b);
  s.x = nose.x + 900; // (out of the rock's way)
  w.step([{}]);
  w.asteroids = [];
  w.spawnAsteroid({ x: nose.x, y: nose.y + nose.r + 28, vx: 0, vy: -400, r: 30 });
  w.collide();
  assert.equal(d.alive, false);
});

test('a boarder that lets go beside the central body comes off clear of the whole hull', () => {
  const { w, s, b, part } = facing({ mine: ships.find((cfg) => cfg.id === 'ravager_hulk') }), { centralBody: body } = w;
  w.useAbility(s, 'secondary');
  w.drones.length = 1;
  const [d] = w.drones;
  Object.assign(b, { x: body.x + 280, y: body.y });
  moveParts(w);
  w.arena.placeFrom(d, part('port'), fromDegrees(180), part('port').r);
  latchTo(w, d, b);
  Object.assign(d, { attached: b, drain: 0, life: 9 });
  updateDrone(w, d);
  assert.ok(!d.attached && !touchesHull(w, d, b));
});

/** Those that latch on, and who launches them. */
const LAUNCHERS = { leech: 'shard_lattice', boarder: 'ravager_hulk', limpet: 'mire_leech' };
/** A drone of this kind latches on to the flagship, which points this way, where it touches it at `x`, `y` in the flagship's own frame. */
function latchedAt(kind: keyof typeof LAUNCHERS, x: number, y: number, angle = 0) {
  const all = facing({ mine: byId(LAUNCHERS[kind]) }), { w, s, b, part } = all;
  b.angle = radians(angle);
  still(w, 0.1);
  s.energy = 99;
  w.useAbility(s, 'secondary');
  w.drones.length = 1;
  const [d] = w.drones, on = (px: number, py: number) => ({ x: b.x + px * cos(b.angle) - py * sin(b.angle), y: b.y + px * sin(b.angle) + py * cos(b.angle) });
  Object.assign(d, on(x, y));
  w.collide();
  const holdsOn = () => !!b.limpets || (d.alive && d.attached === b);
  assert.ok(holdsOn());
  /** Where it holds on now. */
  const place = () => (b.limpets ? limpetPlace(w, b, b.limpets[0]) : { ...on(d.offX!, d.offY!), r: d.r });
  /** These parts are shot off, in one step. */
  const lose = (...names: PartName[]) => {
    for (const name of names) damage(w, part(name), 1000, part(name).x, part(name).y);
    still(w, w.dt);
    assert.deepEqual(b.flagship!.lost, names);
  };
  return { ...all, d, holdsOn, place, lose };
}
const noseTip = (PARTS.nose.x + PARTS.nose.r) * fit.size;

for (const kind of ['leech', 'boarder', 'limpet'] as const) {
  test(`a ${kind} on a part that is shot off stays on what is left of the hull`, () => {
    const { w, b, holdsOn, place, lose } = latchedAt(kind, noseTip, 0);
    lose('nose');
    assert.ok(holdsOn() && touchesHull(w, place(), b));
  });
  test(`a rock can hit a ${kind} whose part was shot off`, () => {
    const { w, s, part, holdsOn, lose } = latchedAt(kind, noseTip, 0), hangar = part('hangar');
    lose('nose');
    still(w, w.dt);
    s.x = hangar.x + 900; // (out of the rock's way)
    w.asteroids = [];
    w.spawnAsteroid({ x: hangar.x + hangar.r + 10, y: hangar.y, vx: -400, vy: 0, r: 12 });
    w.collide();
    assert.ok(!holdsOn());
  });
}

for (const name of PART_NAMES) test(`a limpet on the ${name} moves no further than to the nearest edge of what is left as that is shot off`, () => {
  const { x, y, r } = PARTS[name], { size } = fit;
  for (let way = 0; way < 360; way += 30) {
    const { w, b, place, lose } = latchedAt('limpet', (x + r * cos(fromDegrees(way))) * size, (y + r * sin(fromDegrees(way))) * size, 2), was = place();
    lose(name);
    const left = [b, ...w.parts], gap = Math.min(...left.map((p) => w.arena.distance(was, p) - p.r)), moved = w.arena.distance(was, place());
    assert.ok(touchesHull(w, place(), b), `from ${way} degrees`);
    assert.ok(moved <= Math.max(0, gap) + 0.25 * b.r, `from ${way} degrees: ${moved}, ${gap} from the edge`); // (it sits a little way in from there)
  }
});

test('where a limpet goes doesn\'t depend on which of two parts is shot off first', () => {
  const after = (...lost: PartName[]) => { const { b, lose } = latchedAt('limpet', -114, 118); lose(...lost); const [{ x, y }] = b.limpets!; return { x, y }; };
  assert.deepEqual(after('engines', 'port'), after('port', 'engines'));
});

for (const kind of ['leech', 'limpet'] as const) test(`a ${kind} on another part stays where it is when a part is shot off`, () => {
  const { b, d, lose } = latchedAt(kind, PARTS.port.x * fit.size, (PARTS.port.y + PARTS.port.r) * fit.size + 5), at = () => (b.limpets ? [b.limpets[0].x, b.limpets[0].y] : [d.offX, d.offY]), was = at();
  lose('nose');
  assert.deepEqual(at(), was);
});

test('a boarder lets go on the side of the flagship that it was on', () => {
  const { w, b, d, part } = latchedAt('boarder', PARTS.port.x * fit.size, (PARTS.port.y + PARTS.port.r) * fit.size);
  Object.assign(d, { drain: 0 });
  updateDrone(w, d);
  assert.ok(!d.attached && w.arena.distance(d, part('port')) < w.arena.distance(d, b));
});

/** In shares of the flagship's size: what a limpet at `at` sits on, with `lost` shot off. */
const UNDER: { what: string; at: [number, number]; lost?: PartName[]; on: PartName | 'middle' }[] = [
  { what: 'the middle', at: [0.05, 0.33], on: 'middle' },
  { what: 'the edge of a part', at: [0.82, 0.24], on: 'nose' },
  { what: 'two parts, nearer to the middle of the hangar', at: [0.63, 0], on: 'hangar' },
  { what: 'two parts, nearer to the middle of the nose', at: [0.68, 0], on: 'nose' },
  { what: 'two parts, one of them lost', at: [0.63, 0], lost: ['hangar'], on: 'nose' },
];
for (const { what, at: [x, y], lost = [], on } of UNDER) test(`what sits on ${what} is on the ${on}`, () => {
  const { b } = facing(), { size } = fit, spot = on === 'middle' ? { x: 0, y: 0, r: b.r / size } : PARTS[on];
  b.flagship!.lost = lost;
  assert.deepEqual(middleUnder(b, { x: x * size, y: y * size, r: 8 }), { x: spot.x * size, y: spot.y * size, r: spot.r * size });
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

/** The last battle of a campaign in which the shipyard world is held. `all`: the flagship's escorts. */
function shipyardHeld() {
  const c = lastBattle(['shipyard-world']);
  return { c, all: [...c.state.escorts] };
}
/** That battle was fought, and the escort in it was beaten. */
function escortFought() {
  const all = shipyardHeld(), { c } = all;
  c.attackFlagship();
  c.settle([[1, 1, 1], [50, 0]]);
  return all;
}

test('while the shipyard world is held, two of the three escorts stay away', () => {
  const { c, all } = shipyardHeld();
  assert.equal(all.length, 3);
  assert.deepEqual(c.escorts, all.slice(0, 1));
  assert.equal(told(c).ships!.length, 2);
});

test('only the escort that is there flies in the last battle', () => {
  const { c, all } = shipyardHeld();
  c.attackFlagship();
  assert.deepEqual(c.battle!.teamFleets[1].slice(1).map((s) => s.id), all.slice(0, 1));
});

test('an escort that was beaten is gone for good, and its shield is not spoken of', () => {
  const { c, all } = escortFought();
  assert.deepEqual([c.escorts, c.state.escorts], [[], all.slice(1)]);
  assert.doesNotMatch(told(c).text, /shield/);
});

test('the escorts that stayed away are back once the shipyard world is lost', () => {
  const { c, all } = escortFought();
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

/** The last battle of a campaign in which the rebel world is held is ahead. */
function rebelsHeld() {
  const c = lastBattle(['rebel-world']);
  return { c, rebels: c.rebels };
}
/** That battle has begun. */
function rebelsAttack() {
  const all = rebelsHeld();
  all.c.attackFlagship();
  return all;
}
/** It was fought, and the first of the rebel ships was lost in it. `again`: the campaign as it is kept. */
function oneRebelLost() {
  const all = rebelsAttack(), { c, rebels } = all;
  c.settle([[1, 1, 1], [50, 0, 0, 5]], 3, false, 0, rebels.slice(1));
  return { ...all, again: parseCampaign(JSON.stringify(c.state), c.rules, ships, upgrades)! };
}
/** The next attack on the flagship, with a single ship. */
function attackedAgain() {
  const all = oneRebelLost(), { again } = all;
  again.state.fleet = [{ id: 'concord_explorer', crew: 5 }];
  Object.assign(again.state, { ark: { ...again.state.flagship }, acted: false });
  again.attackFlagship();
  return all;
}
/** The same campaign, with rules that make the rebels easy. */
function easyRebels(c: Campaign): Campaign {
  const rebelWorld = c.rules.places.find((p) => p.lastBattle?.rebels)!;
  return new Campaign({ ...c.rules, places: c.rules.places.map((p) => (p === rebelWorld ? { ...p, lastBattle: { rebels: { ...p.lastBattle!.rebels!, skill: 'easy' } } } : p)) }, ships, c.state, upgrades);
}
/** The rebel ships of a battle: the one in its seat, and those that come after it. */
const theirs = (b: CampaignBattle) => b.seats.slice(6).flatMap((s) => [s.ship, ...s.reserves!]);
const onYourSide = (c: Campaign) => told(c).facts!.find(([name]) => name === 'On your side');

test('the rebels fly two middling ships that are not the Dominion\'s', () => {
  const { rebels } = rebelsHeld();
  assert.equal(rebels.length, 2);
  assert.ok(rebels.every((id) => byId(id).score >= 14 && byId(id).score <= 22));
  assert.ok(!rebels.some((id) => campaign.dominion.includes(id)));
});

test('the map says that two rebel ships are on your side', () => {
  assert.deepEqual(onYourSide(rebelsHeld().c), ['On your side', '2 rebel ships']);
});

test('the rebels are the same ones on every turn', () => {
  const { c, rebels } = rebelsHeld();
  c.state.turn++;
  assert.deepEqual(c.rebels, rebels);
});

test('the rebels have one seat on the player\'s side, for one ship after the other', () => {
  const { c, rebels } = rebelsAttack(), battle = c.battle!;
  assert.deepEqual(battle.seats.map((s) => [s.side, s.joins]), [[0, undefined], [0, undefined], [0, undefined], [1, undefined], [1, undefined], [1, undefined], [0, true]]);
  assert.deepEqual(theirs(battle).map((s) => s.id), rebels);
});

test('each rebel ship comes with half its crew', () => {
  const rebelShips = theirs(rebelsAttack().c.battle!);
  assert.equal(rebelShips.length, 2);
  for (const s of rebelShips) assert.equal(s.aboard, Math.ceil(s.crew / 2));
});

test('a mod sets how well the rebels fly', () => {
  assert.deepEqual(easyRebels(rebelsAttack().c).battle!.seats.slice(6).map((s) => s.skill), ['easy']);
});

test('an ion storm drains the rebels too', () => {
  const stormy = easyRebels(rebelsAttack().c), regens = () => [...stormy.battle!.seats.map((s) => s.ship), ...theirs(stormy.battle!)].map((s) => s.energy.regenPerSecond), calmly = regens();
  Object.defineProperty(stormy, 'setting', { value: { regen: 0.5 } });
  assert.deepEqual(regens(), calmly.map((n) => n / 2));
});

test('an odd rule is one for the rebels too', () => {
  const { c } = rebelsAttack(), thrusts = () => c.battle!.seats.map((s) => s.ship.thrust), plain = thrusts();
  c.state.odd = true;
  while (oddityOf(c)!.name !== 'Slippery space') c.state.battles++;
  assert.deepEqual(thrusts(), plain.map((n) => n * 2));
});

test('a kept campaign with an unknown rebel ship is refused', () => {
  const { c } = rebelsAttack();
  assert.equal(parseCampaign(JSON.stringify({ ...c.state, rebels: ['nobody'] }), c.rules, ships, upgrades), null);
});

test('a rebel ship that is lost stays lost', () => {
  const { again, rebels } = oneRebelLost();
  assert.deepEqual(again.rebels, rebels.slice(1));
  assert.equal(onYourSide(again)![1], '1 rebel ship');
});

test('in the next battle the rebel ship that is left has the seat', () => {
  const { again, rebels } = attackedAgain(), seats = again.battle!.seats.filter((s) => s.joins);
  assert.deepEqual(seats.map((s) => [s.ship.id, ...s.reserves!.map((x) => x.id)]), [rebels.slice(1)]);
});

test('there are no rebels while the Dominion has their world', () => {
  const { again } = attackedAgain();
  for (const p of again.state.places) p.held = false;
  assert.deepEqual(again.rebels, []);
});

test('the two rebels are different ships', () => {
  const c = lastBattle(['rebel-world']);
  for (c.state.seed = 0; c.state.seed < 100; c.state.seed++) assert.equal(new Set(c.rebels).size, 2, `seed ${c.state.seed}`);
});

test('with only one kind of ship to draw from, both rebels fly that', () => {
  const c = lastBattle(['rebel-world']), others = ships.map((s) => s.id).filter((id) => !campaign.dominion.includes(id));
  const few = new Campaign({ ...c.rules, dominion: [...campaign.dominion, ...others.slice(1)] }, ships, c.state, upgrades);
  assert.deepEqual(few.rebels, [others[0], others[0]]);
});

/** The seat of the rebels in that battle, after the ark's own. */
const REBEL = 7;
/** The last battle has begun, with a fleet of four and the rebels on the player's side. `here`: which rebel ship is there. */
function rebelFight() {
  const c = lastBattle(['rebel-world'], 4);
  c.attackFlagship();
  const battle = c.battle!, w = worldOf(game, battle), b = w.ships.find((s) => s.flagship)!;
  const here = () => (w.ships[REBEL].alive ? w.ships[REBEL].cfg.id : null), wait = (seconds: number) => { for (const s of w.ships) s.invuln = 99; run(w, seconds); };
  const beatAll = () => { for (const s of w.ships) if (s.side === 1 && s !== b && s.alive) { s.shield = s.invuln = s.arriving = 0; w.damageShip(s, 999); } };
  const lose = (i: number) => { Object.assign(w.ships[i], { shield: 0, invuln: 0, arriving: 0 }); w.damageShip(w.ships[i], 999); };
  return { c, battle, w, b, here, wait, beatAll, lose };
}
const { waitSeconds, openSeconds } = game.match.gate;
/** The first rebel ship has come through its gate. */
function firstRebelIn() {
  const fight = rebelFight();
  run(fight.w, 0.2);
  fight.wait(openSeconds + 0.5);
  return fight;
}
/** Then the ark sent the ship that it has in reserve. */
function reserveSent() {
  const fight = firstRebelIn(), { w, battle, wait } = fight;
  assert.ok(sendHelp(w, 'reserve', battle.help!));
  wait(waitSeconds + 1);
  return fight;
}
/** Then the player's first ship was lost, and the enemies' escorts and those after them were beaten. */
function secondPhase() {
  const fight = reserveSent(), { wait, beatAll, lose } = fight;
  lose(0);
  beatAll();
  wait(waitSeconds + 1);
  beatAll();
  wait(openSeconds + 0.5);
  return fight;
}
/** Then the first rebel ship was lost, and the second has come. */
function rebelLost() {
  const fight = secondPhase();
  fight.lose(REBEL);
  fight.wait(waitSeconds + 0.5);
  return fight;
}

test('as the last battle begins, the ark\'s seat is empty and no rebel ship is there', () => {
  const { battle, here } = rebelFight();
  assert.deepEqual([battle.seats.findIndex((s) => s.empty), battle.seats.findIndex((s) => s.joins), battle.seats.length], [6, REBEL, 8]);
  assert.equal(here(), null);
});

test('a rebel ship that has yet to come is not lost', () => {
  const { c, w } = rebelFight();
  assert.deepEqual(rebelsLeft(w), c.rebels);
});

test('the gate of a rebel ship opens beside the player', () => {
  const { w } = rebelFight();
  run(w, 0.2);
  assert.equal(w.gates.length, 1);
  assert.ok(w.arena.distance(w.gates[0], w.ships[0]) < 900);
});

test('the first rebel ship comes in with half its crew', () => {
  const { c, w, here } = firstRebelIn(), { crew, cfg } = w.ships[REBEL];
  assert.equal(here(), c.rebels[0]);
  assert.equal(crew, Math.ceil(cfg.crew / 2));
});

test('beside the rebels the ark can still send its own ship early', () => {
  const { c, w, battle, wait } = firstRebelIn();
  assert.equal(nextInReserve(w)!.id, c.state.fleet[3].id, 'the ark sends its own ship, not a rebel');
  assert.ok(sendHelp(w, 'reserve', battle.help!));
  wait(waitSeconds + 1);
  assert.ok(!w.ships[6].onCall);
});

test('a ship that the ark sends early brings in no rebel', () => {
  const { c, w, here } = reserveSent();
  assert.deepEqual([here(), flewIn(w, 0), crewLeft(w, 0).length], [c.rebels[0], 4, 4]);
});

test('the crew of a rebel is not counted as that of a ship of the fleet', () => {
  const { w, lose } = reserveSent();
  lose(0);
  assert.deepEqual(crewLeft(w, 0).map((n) => n > 0), [false, true, true, true]);
});

test('no second rebel ship comes as long as the first is there', () => {
  const { c, w, b, here } = secondPhase();
  assert.deepEqual([b.flagship!.phase, here(), w.ships.length], [2, c.rebels[0], 8]);
});

test('a rebel ship that is destroyed is lost at once', () => {
  const { c, w, lose } = secondPhase();
  lose(REBEL);
  assert.deepEqual(rebelsLeft(w), c.rebels.slice(1));
});

test('the second rebel ship comes once the first is lost, with half its crew', () => {
  const { c, w, here } = rebelLost(), { crew, cfg } = w.ships[REBEL];
  assert.equal(here(), c.rebels[1]);
  assert.equal(crew, Math.ceil(cfg.crew / 2));
  assert.deepEqual(rebelsLeft(w), c.rebels.slice(1));
});

test('after the second rebel ship no other comes', () => {
  const { w, here, wait, lose } = rebelLost();
  lose(REBEL);
  wait(waitSeconds + 1);
  assert.equal(here(), null);
  assert.deepEqual(rebelsLeft(w), []);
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

test('a part destroyed by a ram is the doing of the ship that rammed it', () => {
  const { w, s, b, part } = facing({ mine: byId('basilica_dreadnought'), change: { crewPerPart: 999 } }), nose = part('nose'), log = new FightLog(w);
  quiet(w);
  b.invuln = 0;
  nose.hp = 1;
  run(w, 0.1, [{ secondary: true }]);
  Object.assign(s, { x: nose.x + nose.r + s.r + 5, y: nose.y, vx: -600, vy: 0 });
  run(w, 0.1);
  log.look(1);
  assert.equal(log.losses.find((l) => l.id === b.id)?.killer?.id, s.id);
});
