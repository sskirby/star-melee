// The last battle of a campaign (src/campaign/campaign-battle.ts): the flagship, its escorts, the worlds that weaken it, the rebels, and what the
// player reads of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Campaign, parseCampaign } from '../../../src/campaign/campaign.ts';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { type CampaignBattle, crewLeft, flewIn, rebelsLeft } from '../../../src/campaign/campaign-battle.ts';
import { oddityOf } from '../../../src/campaign/quests.ts';
import { nextInReserve, sendHelp } from '../../../src/fight-setup/ark-help.ts';
import { hexInfo, holdText } from '../../../src/campaign/campaign-words.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { World } from '../../../src/sim/sim.ts';
import { damage } from '../../../src/sim/damage.ts';
import { isPartGuarded, PART_NAMES } from '../../../src/sim/flagship.ts';
import { byId, hold, run, weightless, seated } from '../sim/arena.ts';
import { worldOf } from './campaign-player.ts';
import { readJson } from '../../support/helpers.ts';
import { wellEquipped } from './equipped.ts';
import { bigShip, facing, beat, escorted, escortBeaten, desperate } from '../sim/flagship.set-up.ts';

const loaded = loadConfig(readJson), { game, ships, gauntlet: { upgrades } } = loaded, campaign = campaignRules(loaded);
const shipped = bigShip();
const still = (w: World, seconds: number) => hold(w, seconds, [{}], ...w.ships);

test('the flagship that its tests fly is the one of a new campaign', () => {
  assert.deepEqual(bigShip(), Campaign.start(campaign, ships, 1, upgrades).flagship);
});

test('while an escort is left, the flagship is shielded', () => {
  const { w, b, part } = escorted();
  assert.equal(b.flagship!.phase, 1);
  assert.equal(holdText(w), 'Shielded: beat its last escort');
  assert.ok(isPartGuarded(part('nose')));
});

test('once the last escort is beaten, the flagship\'s shield is down', () => {
  const { w, b } = escortBeaten();
  assert.equal(b.flagship!.phase, 2);
  assert.equal(b.shield, 0);
  assert.equal(holdText(w), 'Shield down: shoot it apart');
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

test('a flagship that is badly damaged turns desperate', () => {
  const { w, b } = desperate();
  assert.deepEqual([b.flagship!.phase, holdText(w)], [3, 'Desperate: don\'t get rammed']);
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
