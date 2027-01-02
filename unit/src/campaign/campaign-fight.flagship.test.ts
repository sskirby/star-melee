// The final fight of a campaign (src/campaign/campaign-fight.ts): the flagship, its escorts, the worlds that weaken it, the rebels, and what the
// player reads of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Campaign } from '../../../src/campaign/campaign.ts';
import { parseCampaign } from '../../../src/campaign/parse-campaign.ts';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { type CampaignFight } from '../../../src/campaign/campaign-fight.ts';
import { crewLeft, flewIn, rebelsLeft } from '../../../src/campaign/fight-result.ts';
import { nextInReserve, sendHelp } from '../../../src/fight-setup/ark-help.ts';
import { holdText } from '../../../src/campaign/fight-words.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { Fight } from '../../../src/sim/fight.ts';
import { isPartGuarded } from '../../../src/sim/ship/flagship-hull.ts';
import { PART_NAMES } from '../../../src/sim/world/parts.ts';
import { byId, destroy, hold, run, unhurt, weightless, seated } from '../sim/arena.ts';
import { worldOf } from './campaign-player.ts';
import { readJson } from '../../support/helpers.ts';
import { bigShip, facing, beat, escorted, escortBeaten, desperate } from '../sim/turn/flagship.set-up.ts';
import { inFinalFight, beforeFinalFight, ofFlagship, rebelsHeld, onYourSide } from './flagship.set-up.ts';
import { arkAt } from './ark.set-up.ts';
import { endFight } from './fight-result.set-up.ts';
import { reload } from './state.set-up.ts';
import { foretell } from './quests.set-up.ts';
import { OURS, THEIRS } from '../../../src/sim/world/sides.ts';

const loaded = loadConfig(readJson),
  {
    game,
    ships,
    gauntlet: { upgrades },
  } = loaded,
  campaign = campaignRules(loaded);
const shipped = bigShip();
const still = (w: Fight, seconds: number) => hold(w, seconds, [{}], ...w.ships);

test('the flagship that its tests fly is the one of a new campaign', () => {
  assert.deepEqual(bigShip(), Campaign.start(campaign, ships, 1, upgrades).flagship);
});

test('while an escort is left, the flagship is shielded', () => {
  const { w, b, part } = escorted();
  assert.equal(b.flagship!.phase, 1);
  assert.equal(holdText(w), 'Shielded: beat its last escort');
  assert.ok(isPartGuarded(part('nose')));
});

test("once the last escort is beaten, the flagship's shield is down", () => {
  const { w, b } = escortBeaten();
  assert.equal(b.flagship!.phase, 2);
  assert.equal(b.shield, 0);
  assert.equal(holdText(w), 'Shield down: shoot it apart');
});

/** A flagship with two escorts, one of which is in reserve while the other flies, one step in. */
function escortsInReserve() {
  const escorts = [byId('chrome_raider'), byId('iron_swarm')],
    teamFleets = [[byId('concord_explorer')], [shipped, ...escorts]];
  const w = new Fight(
      weightless,
      seated([byId('concord_explorer'), shipped, escorts[0]], { sides: [OURS, THEIRS, THEIRS] }),
      {
        seed: 2,
        teamFleets,
      },
    ),
    [, b, e] = w.ships;
  w.step([{}]);
  return { w, b, e };
}
/** Once an escort is beaten: waits until the next one is in and can be hurt. */
function nextEscort(w: Fight) {
  for (let i = 0; i < 30 / w.dt && !w.ships[2].alive; i++) still(w, w.dt);
  assert.ok(w.ships[2].alive);
  still(w, 4); // (it can't be hurt as it comes in)
}

test('the shield waits for escorts in reserve too', () => {
  const { w, b, e } = escortsInReserve();
  assert.equal(holdText(w), 'Shielded: beat its 2 escorts');
  e.invuln = 0;
  beat(w, e);
  assert.deepEqual([b.flagship!.phase, holdText(w)], [1, 'Shielded: beat its last escort']);
  nextEscort(w);
  assert.equal(b.flagship!.phase, 1);
  beat(w, w.ships[2]);
  assert.equal(b.flagship!.phase, 2);
});

test('a flagship that is badly damaged turns desperate', () => {
  const { w, b } = desperate();
  assert.deepEqual([b.flagship!.phase, holdText(w)], [3, "Desperate: don't get rammed"]);
});

test('in the final fight of a campaign the flagship comes first, then its escorts', () => {
  const { c, w, b, escorts } = inFinalFight();
  assert.equal(b.cfg.name, campaign.flagship.name);
  assert.equal(escorts.length, 2);
  assert.equal(w.fleets[b.player].length, 1 + c.state.escorts.length);
  assert.equal(w.parts.length, PART_NAMES.length);
});

test('a campaign is won once the flagship is gone', () => {
  const { c } = inFinalFight();
  endFight(c, { ours: [1], theirs: [0, 0, 0], flew: 1 });
  assert.equal(c.state.over, 'won');
});

/** The final fight with one seat for each side: none for the flagship's escorts. */
function oneShipASide() {
  const c = Campaign.start(campaign, ships, 3, upgrades);
  arkAt(c, c.state.flagship);
  c.attackFlagship();
  const { seats, ...fight } = c.fight!,
    theirs = seats.findIndex((s) => s.side === THEIRS);
  const w = worldOf(game, { ...fight, seats: seats.slice(0, theirs + 1) }),
    b = w.ships.find((s) => s.flagship)!;
  return { w, b };
}

test('a fight with one ship of each side at a time can be won: there is no seat for its escorts while it flies', () => {
  const { w, b } = oneShipASide();
  run(w, 5);
  assert.equal(b.flagship!.phase, 2);
  assert.equal(b.shield, 0);
});

/** The final fight of a campaign in which the shipyard world is held. `all`: the flagship's escorts. */
function shipyardHeld() {
  const c = beforeFinalFight(['shipyard-world']);
  return { c, all: [...c.state.escorts] };
}
/** That fight was fought, and the escort in it was beaten. */
function escortFought() {
  const all = shipyardHeld(),
    { c } = all;
  c.attackFlagship();
  endFight(c, { ours: [1, 1, 1], theirs: [50, 0] });
  return all;
}

test('while the shipyard world is held, two of the three escorts stay away', () => {
  const { c, all } = shipyardHeld();
  assert.equal(all.length, 3);
  assert.deepEqual(c.escorts, all.slice(0, 1));
  assert.equal(ofFlagship(c).ships!.length, 2);
});

test('only the escort that is there flies in the final fight', () => {
  const { c, all } = shipyardHeld();
  c.attackFlagship();
  assert.deepEqual(
    c.fight!.teamFleets[1].slice(1).map((s) => s.id),
    all.slice(0, 1),
  );
});

test('an escort that was beaten is gone for good, and its shield is not spoken of', () => {
  const { c, all } = escortFought();
  assert.deepEqual([c.escorts, c.state.escorts], [[], all.slice(1)]);
  assert.doesNotMatch(ofFlagship(c).text, /shield/);
});

test('the escorts that stayed away are back once the shipyard world is lost', () => {
  const { c, all } = escortFought();
  for (const p of c.state.places) p.ours = false;
  assert.deepEqual(c.escorts, all.slice(1));
});

test('nobody learns anything from escorts that stayed away', () => {
  const c = beforeFinalFight(['shipyard-world']);
  c.state.alarm = 0;
  arkAt(c, c.state.flagship);
  c.state.escorts = ['tomb_scythe', 'zealot_lantern', 'zealot_lantern'];
  assert.ok(c.attackFlagship());
  const { blueprints, scanned } = endFight(c, { ours: [0, 0, 5], theirs: [50, 3], flew: 3 });
  assert.deepEqual([blueprints, scanned, c.state.scans ?? {}], [[], undefined, {}]);
});

for (const [what, held] of [
  ["is held its shield doesn't come back", ['shield-world']],
  ["isn't held its shield comes back", []],
] as const) {
  test(`while the shield world ${what} in the last phase`, () => {
    const { w, b } = facing({ change: beforeFinalFight([...held]).flagship.flagship });
    still(w, 0.1);
    assert.equal(b.flagship!.phase, 2);
    b.crew = 1;
    still(w, 0.1);
    assert.deepEqual([b.flagship!.phase, b.shield > 0], [3, !held.length]);
  });
}

/** That fight has begun. */
function rebelsAttack() {
  const all = rebelsHeld();
  all.c.attackFlagship();
  return all;
}
/** It was fought, and the first of the rebel ships was lost in it. `again`: the campaign as it is kept. */
function oneRebelLost() {
  const all = rebelsAttack(),
    { c, rebels } = all;
  endFight(c, { ours: [1, 1, 1], theirs: [50, 0, 0, 5], flew: 3, rebels: rebels.slice(1) });
  return { ...all, again: reload(c)! };
}
/** The next attack on the flagship, with a single ship. */
function attackedAgain() {
  const all = oneRebelLost(),
    { again } = all;
  again.state.fleet = [{ id: 'concord_explorer', crew: 5 }];
  arkAt(again, again.state.flagship);
  again.state.acted = false;
  again.attackFlagship();
  return all;
}
/** The same campaign, with rules that make the rebels easy. */
function easyRebels(c: Campaign): Campaign {
  const rebelWorld = c.rules.places.find((p) => p.finalFight?.rebels)!;
  return new Campaign(
    {
      ...c.rules,
      places: c.rules.places.map((p) =>
        p === rebelWorld ? { ...p, finalFight: { rebels: { ...p.finalFight!.rebels!, skill: 'easy' } } } : p,
      ),
    },
    ships,
    c.state,
    upgrades,
  );
}
/** The rebel ships of a fight: the one in its seat, and those that come after it. */
const theirs = (b: CampaignFight) => b.seats.slice(6).flatMap((s) => [s.ship, ...s.reserves!]);

test("the rebels fly two middling ships that are not the Dominion's", () => {
  const { rebels } = rebelsHeld();
  assert.equal(rebels.length, 2);
  assert.ok(rebels.every((id) => byId(id).score >= 14 && byId(id).score <= 22));
  assert.ok(!rebels.some((id) => campaign.dominion.includes(id)));
});

test('the rebels are the same ones on every turn', () => {
  const { c, rebels } = rebelsHeld();
  c.state.turn++;
  assert.deepEqual(c.rebels, rebels);
});

test("the rebels have one seat on the player's side, for one ship after the other", () => {
  const { c, rebels } = rebelsAttack(),
    fight = c.fight!;
  assert.deepEqual(
    fight.seats.map((s) => [s.side, s.joins]),
    [
      [0, undefined],
      [0, undefined],
      [0, undefined],
      [1, undefined],
      [1, undefined],
      [1, undefined],
      [0, true],
    ],
  );
  assert.deepEqual(
    theirs(fight).map((s) => s.id),
    rebels,
  );
});

test('each rebel ship comes with half its crew', () => {
  const rebelShips = theirs(rebelsAttack().c.fight!);
  assert.equal(rebelShips.length, 2);
  for (const s of rebelShips) assert.equal(s.aboard, Math.ceil(s.crew / 2));
});

test('a mod sets how well the rebels fly', () => {
  assert.deepEqual(
    easyRebels(rebelsAttack().c)
      .fight!.seats.slice(6)
      .map((s) => s.skill),
    ['easy'],
  );
});

/** The campaign's fights are now in an ion storm, which halves how fast batteries fill. */
function inIonStorm(c: Campaign): Campaign {
  return Object.defineProperty(c, 'setting', { value: { regen: 0.5 } });
}

test('an ion storm drains the rebels too', () => {
  const stormy = easyRebels(rebelsAttack().c),
    regens = () =>
      [...stormy.fight!.seats.map((s) => s.ship), ...theirs(stormy.fight!)].map((s) => s.energy.regenPerSecond),
    calmly = regens();
  inIonStorm(stormy);
  assert.deepEqual(
    regens(),
    calmly.map((n) => n / 2),
  );
});

test('an odd rule is one for the rebels too', () => {
  const { c } = rebelsAttack(),
    thrusts = () => c.fight!.seats.map((s) => s.ship.thrust),
    plain = thrusts();
  c.state.odd = true;
  foretell(c, 'Slippery space');
  assert.deepEqual(
    thrusts(),
    plain.map((n) => n * 2),
  );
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

test('in the next fight the rebel ship that is left has the seat', () => {
  const { again, rebels } = attackedAgain(),
    seats = again.fight!.seats.filter((s) => s.joins);
  assert.deepEqual(
    seats.map((s) => [s.ship.id, ...s.reserves!.map((x) => x.id)]),
    [rebels.slice(1)],
  );
});

test('there are no rebels while the Dominion has their world', () => {
  const { again } = attackedAgain();
  for (const p of again.state.places) p.ours = false;
  assert.deepEqual(again.rebels, []);
});

test('the two rebels are different ships', () => {
  const c = beforeFinalFight(['rebel-world']);
  for (c.state.seed = 0; c.state.seed < 100; c.state.seed++)
    assert.equal(new Set(c.rebels).size, 2, `seed ${c.state.seed}`);
});

test('with only one kind of ship to draw from, both rebels fly that', () => {
  const c = beforeFinalFight(['rebel-world']),
    others = ships.map((s) => s.id).filter((id) => !campaign.dominion.includes(id));
  const few = new Campaign(
    { ...c.rules, dominion: [...campaign.dominion, ...others.slice(1)] },
    ships,
    c.state,
    upgrades,
  );
  assert.deepEqual(few.rebels, [others[0], others[0]]);
});

/** The seat of the rebels in that fight, after the ark's own. */
const REBEL = 7;
/** The final fight has begun, with a fleet of four and the rebels on the player's side. `here`: which rebel ship is there. */
function rebelFight() {
  const c = beforeFinalFight(['rebel-world'], 4);
  c.attackFlagship();
  const fight = c.fight!,
    w = worldOf(game, fight),
    b = w.ships.find((s) => s.flagship)!;
  const here = () => (w.ships[REBEL].alive ? w.ships[REBEL].cfg.id : null),
    /** Plays on with nothing hurting anyone. */
    wait = (seconds: number) => {
      unhurt(w.ships);
      run(w, seconds);
    };
  /** Shoots down every ship of the other side's that is there, but for the flagship. */
  const beatAll = () => destroy(w, ...w.ships.filter((s) => s.side === THEIRS && s !== b && s.alive));
  /** Shoots down the ship in this seat. */
  const lose = (i: number) => destroy(w, w.ships[i]);
  return { c, fight, w, b, here, wait, beatAll, lose };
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
  const fight = firstRebelIn(),
    { w, fight: planned, wait } = fight;
  assert.ok(sendHelp(w, 'reserve', planned.help!));
  wait(waitSeconds + 1);
  return fight;
}
/** Then the player's first ship was lost, and the enemies' escorts and those after them were beaten. */
function secondPhase() {
  const fight = reserveSent(),
    { wait, beatAll, lose } = fight;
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

test("as the final fight begins, the ark's seat is empty and no rebel ship is there", () => {
  const { fight, here } = rebelFight();
  assert.deepEqual(
    [fight.seats.findIndex((s) => s.empty), fight.seats.findIndex((s) => s.joins), fight.seats.length],
    [6, REBEL, 8],
  );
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
  const { c, w, here } = firstRebelIn(),
    { crew, cfg } = w.ships[REBEL];
  assert.equal(here(), c.rebels[0]);
  assert.equal(crew, Math.ceil(cfg.crew / 2));
});

test('beside the rebels the ark can still send its own ship early', () => {
  const { c, w, fight, wait } = firstRebelIn();
  assert.equal(nextInReserve(w)!.id, c.state.fleet[3].id, 'the ark sends its own ship, not a rebel');
  assert.ok(sendHelp(w, 'reserve', fight.help!));
  wait(waitSeconds + 1);
  assert.ok(!w.ships[6].onCall);
});

test('a ship that the ark sends early brings in no rebel', () => {
  const { c, w, here } = reserveSent();
  assert.deepEqual([here(), flewIn(w, OURS), crewLeft(w, OURS).length], [c.rebels[0], 4, 4]);
});

test('the crew of a rebel is not counted as that of a ship of the fleet', () => {
  const { w, lose } = reserveSent();
  lose(0);
  assert.deepEqual(
    crewLeft(w, OURS).map((n) => n > 0),
    [false, true, true, true],
  );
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
  const { c, w, here } = rebelLost(),
    { crew, cfg } = w.ships[REBEL];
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

/** The final fight of an ark with one ship, which is lost once the rebels have come. `rebel`: their seat. */
function lastShipLost() {
  const c = beforeFinalFight(['rebel-world'], 1);
  c.attackFlagship();
  const w = worldOf(game, c.fight!),
    rebel = w.sides.length - 1;
  run(w, openSeconds + 0.5);
  destroy(w, w.ships[0]);
  return { c, w, rebel };
}

test('the fight is lost with the last ship of the fleet and of the rebels', () => {
  const { c, w, rebel } = lastShipLost();
  for (let left = c.rebels.length; left > 0; left--) {
    w.step([{}]);
    assert.equal(w.endTimer, null, 'the rebels fight on');
    if (!w.ships[rebel].alive) run(w, waitSeconds + 0.1);
    destroy(w, w.ships[rebel]);
  }
  run(w, game.match.endDelay + 0.5);
  assert.deepEqual([w.over, w.winner], [true, THEIRS]);
});
