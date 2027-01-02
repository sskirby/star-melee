// Scans of the ships that are beaten, the blueprints they make, and the improvements of blueprints in a campaign (src/campaign/blueprints.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Campaign } from '../../../src/campaign/campaign.ts';
import { parseCampaign } from '../../../src/campaign/parse-campaign.ts';
import { improved } from '../../../src/fight-setup/improvements.ts';
import { unsigned } from '../../support/helpers.ts';
import { arkAt } from './ark.set-up.ts';
import { endFight } from './fight-result.set-up.ts';
import {
  atStation,
  attacksFlagship,
  cameOfAct,
  guards,
  improvementOf,
  LEECH,
  learning,
  offered,
  place,
  raider,
  readBack,
  readUpgraded,
  rules,
  shipped,
  ships,
  swarm,
  there,
  upgrades,
} from './campaign.set-up.ts';
import {
  canImprove,
  improveBlueprint,
  improvementChoices,
  improvementsOn,
  scansOf,
  learnFromScansAndTidy,
} from '../../../src/campaign/blueprints.ts';
import { buildShip, builtOf, costOf, fillCrew, shipsOfWing } from '../../../src/campaign/fleet.ts';

// ---------------------------------------------------------------- scans

/** At a place with these guards. */
const facing = (ids: string[], over: Parameters<typeof there>[0] = {}) => {
  const c = there({ places: [place({ options: [{ name: 'Fight', guards, gives: {} }] })], ...over });
  c.state.places[0].guards = [ids];
  c.act(0);
  return c;
};

test('each ship that is beaten gives a scan', () => {
  const c = facing([LEECH]);
  assert.deepEqual(endFight(c, { theirs: [0] }), {
    metal: 0,
    crew: 0,
    blueprints: [],
    lost: [],
    scanned: [{ id: LEECH, has: 1, needs: 2 }],
  });
  assert.deepEqual([c.state.blueprints.includes(LEECH), scansOf(c, LEECH)], [false, { id: LEECH, has: 1, needs: 2 }]);
});

// (A ship of the player's own may have the name of something that every object has.)
test('a ship called "constructor" gives a scan as any other', () => {
  const c = facing(['constructor']);
  assert.deepEqual(endFight(c, { theirs: [0] }).scanned, [{ id: 'constructor', has: 1, needs: 2 }]);
});

/** A choice of an improvement for the blueprint of a ship called "constructor", once another has been improved. */
function improvingOddShip(): Campaign {
  const c = Campaign.start(rules(), [...ships, { ...swarm, id: 'constructor' }], 1, upgrades);
  Object.assign(c.state, { blueprints: ['constructor'], improved: { [swarm.id]: ['battery'] }, offers: [['battery']] });
  return c;
}

test('the blueprint of a ship called "constructor" has no improvements at first', () => {
  assert.deepEqual(improvementsOn(improvingOddShip(), 'constructor'), []);
});

test('the blueprint of a ship called "constructor" can be improved', () => {
  const c = improvingOddShip();
  assert.ok(improveBlueprint(c, 'constructor', 'battery'));
  assert.deepEqual(
    improvementsOn(c, 'constructor').map((one) => one.id),
    ['battery'],
  );
});

/** The next turn the ark fights these, where it is. */
function fightNext(c: Campaign, ids: string[]): void {
  c.state.places = [{ ...there().state.places[0], ...c.state.ark, guards: [ids] }];
  c.endTurn();
  c.act(0);
}

test('enough scans of a ship give its blueprint', () => {
  const c = facing([LEECH]);
  endFight(c, { theirs: [0] });
  fightNext(c, [LEECH, 'tomb_scythe', 'iron_swarm']);
  const { blueprints, scanned } = endFight(c, { theirs: [0, 0, 0] });
  assert.deepEqual(
    [blueprints, scanned],
    [[LEECH], [{ id: 'tomb_scythe', has: 1, needs: 2 }]],
    'and none of a ship that it can build',
  );
  assert.deepEqual([scansOf(c, LEECH), scansOf(c, 'iron_swarm'), c.state.scans], [null, null, { tomb_scythe: 1 }]);
});

test('two of a kind beaten in one fight are two scans, also in a fight that is lost', () => {
  const c = facing([LEECH, 'tomb_scythe', LEECH]);
  assert.deepEqual(endFight(c, { ours: [0, 0], theirs: [0, 5, 0] }).blueprints, [LEECH]);
  assert.equal(scansOf(c, 'tomb_scythe')!.has, 0, 'that one got away');
});

test("the flagship's escorts give scans, and the flagship itself doesn't", () => {
  const c = there();
  c.state.escorts = [LEECH, 'tomb_scythe'];
  attacksFlagship(c);
  assert.deepEqual(
    endFight(c, { ours: [5, 0], theirs: [9, 0, 9] }).scanned?.map((s) => s.id),
    [LEECH],
  );
});

test("a derelict's blueprint is another than the one its guard's second scan makes", () => {
  const c = facing([LEECH], { places: [place({ options: [{ name: 'Fight', guards, gives: { blueprints: 1 } }] })] });
  c.state.scans = { [LEECH]: 1 };
  const { blueprints, scanned } = endFight(c, { theirs: [0] });
  assert.deepEqual([blueprints.length, new Set(blueprints).size, blueprints[0], scanned], [2, 2, LEECH, undefined]);
});

test('no scans are left of a ship whose blueprint is found with nobody in the way', () => {
  const c = there({ places: [place({ options: [{ name: 'Board', gives: { blueprints: 1 } }] })] });
  // A scan of every ship that it has no blueprint of.
  c.state.scans = Object.fromEntries(ships.filter((s) => !c.state.blueprints.includes(s.id)).map((s) => [s.id, 1]));
  const [found] = cameOfAct(c).blueprints;
  assert.ok(!(found in c.state.scans!));
});

for (const [what, flagship] of [
  ['won', 0],
  ['lost', 9],
] as const) {
  test(`nothing is said of scans once the campaign is ${what}`, () => {
    const c = there();
    Object.assign(c.state, { alarm: c.rules.alarm.max, escorts: [LEECH, LEECH] });
    attacksFlagship(c);
    assert.deepEqual(endFight(c, { ours: [0, 0], theirs: [flagship, 0, 0] }), {
      metal: 0,
      crew: 0,
      blueprints: [],
      lost: ['iron_swarm', 'chrome_raider'],
      ...(flagship ? { lostFight: true } : {}),
    });
    assert.ok(c.state.over);
  });
}

test('a blueprint found otherwise makes its scans useless', () => {
  const c = facing([LEECH], { dominion: [LEECH] });
  endFight(c, { theirs: [0] });
  c.state.blueprints.push(LEECH);
  assert.equal(scansOf(c, LEECH), null);
  learnFromScansAndTidy(c);
  assert.deepEqual(c.state.scans, {});
});

// ---------------------------------------------------------------- improvements on offer

/** A campaign that has learnt two improvements at a research station. `came` is what the visit brought. */
function atAStation() {
  const c = atStation({ improvements: 2 });
  return { c, came: c.act(0) };
}
/** The first ship that the ark has the blueprint of and that can take this. */
const takerOf = (c: Campaign, id: string) => c.state.blueprints.find((ship) => canImprove(c, ship, id));

test('a research station offers a choice of improvements', () => {
  const { came } = atAStation();
  assert.deepEqual(came, { metal: 0, crew: 0, blueprints: [], lost: [], offer: true });
});

test('a station that gives two improvements offers two choices of three', () => {
  const { c } = atAStation();
  assert.deepEqual(
    c.state.offers!.map((ids) => new Set(ids).size),
    [3, 3],
  );
});

test('the same campaign is offered the same improvements', () => {
  const { c } = atAStation();
  assert.deepEqual(c.state.offers, atAStation().c.state.offers);
});

test('each improvement on offer is of use to a blueprint', () => {
  const { c } = atAStation();
  assert.equal(improvementChoices(c).length, 3);
  for (const { id } of improvementChoices(c)) assert.ok(takerOf(c, id), id);
});

test('after one improvement is taken, the next choice is up', () => {
  const { c } = atAStation(),
    [{ id }] = improvementChoices(c);
  assert.ok(improveBlueprint(c, takerOf(c, id)!, id));
  assert.equal(c.state.offers!.length, 1);
});

test('without anything that a blueprint can take there is no choice', () => {
  const c = Campaign.start(rules({ improvements: [], places: [learning({ improvements: 1 })] }), unsigned(ships), 1);
  arkAt(c, c.state.places[0]);
  assert.deepEqual(c.act(0), { metal: 0, crew: 0, blueprints: [], lost: [] });
  assert.deepEqual(improvementChoices(c), []);
});

test('only an improvement that is on offer can be taken, and the offer stays', () => {
  const c = offered('bunks', 'armor');
  assert.ok(!improveBlueprint(c, 'iron_swarm', 'engine'));
  assert.ok(improveBlueprint(c, 'iron_swarm', 'bunks'));
});

test('only a ship that the ark has the blueprint of can be improved', () => {
  const c = offered('bunks', 'armor');
  assert.ok(!improveBlueprint(c, LEECH, 'bunks'));
});

test('an improvement with the id of an upgrade is offered once', () => {
  const [own] = shipped.improvements,
    { improvements } = Campaign.start(rules({ improvements: [{ ...own, id: 'engine' }] }), ships, 1, upgrades);
  assert.deepEqual(
    improvements.filter((i) => i.id === 'engine').map((i) => i.name),
    ['Bigger engine'],
  );
});

test("an improvement that no upgrade has is the campaign's own", () => {
  const [own] = shipped.improvements,
    missing = Campaign.start(
      rules({
        blueprints: { ...shipped.blueprints, upgrades: [own.id], rare: [] },
        improvements: [own, { ...own, name: 'Twin' }],
      }),
      unsigned(ships),
      1,
      upgrades,
    );
  assert.deepEqual(
    missing.improvements.filter((i) => !i.graft).map((i) => i.name),
    [own.name],
  );
});

// ---------------------------------------------------------------- extra bunks, and fewer

/** The Iron Swarm, with 2 of its crew left, gets extra bunks. `more` is how many more it holds, `before` the people aboard the ark before. */
function bunksTaken() {
  const c = offered('bunks', 'armor'),
    before = c.state.crew;
  c.state.fleet[0].crew = 2;
  assert.ok(improveBlueprint(c, 'iron_swarm', 'bunks'));
  return { c, before, more: builtOf(c, 'iron_swarm').crew - swarm.crew };
}

test('people come aboard a ship with its new bunks, at no cost to the ark', () => {
  const { c, before, more } = bunksTaken();
  assert.ok(more > 0);
  assert.deepEqual([c.state.fleet.map((s) => s.crew), c.state.crew], [[2 + more, raider.crew], before]);
});

test('a ship that is built later has the improvement too', () => {
  const { c, more } = bunksTaken();
  assert.deepEqual(costOf(c, 'iron_swarm'), { metal: swarm.score, crew: swarm.crew + more });
  assert.equal(shipsOfWing(c)[0].crew, swarm.crew + more);
});

/** The improved ship is in a fight with the flagship. */
function bunksInFight() {
  const s = bunksTaken();
  attacksFlagship(s.c);
  return s;
}

test('an improved ship is improved in a fight', () => {
  const { c, more } = bunksInFight();
  assert.equal(c.fight!.teamFleets[0][0].crew, swarm.crew + more);
});

test('once one improvement of a choice is taken, the others are gone', () => {
  const { c } = bunksTaken();
  assert.deepEqual([improvementChoices(c), canImprove(c, 'iron_swarm', 'armor')], [[], false]);
});

test('a kept campaign may have more crew in a ship than an ordinary one holds', () => {
  const { c } = bunksInFight();
  assert.ok(readUpgraded(c));
});

test('people without a bunk after an improvement go back to the ark', () => {
  const c = offered('stripped'),
    fewer = improved(raider, [improvementOf(c, 'stripped')]).crew;
  assert.ok(fewer < raider.crew);
  improveBlueprint(c, 'chrome_raider', 'stripped');
  assert.deepEqual([c.state.fleet[1].crew, c.state.crew], [fewer, 60 + raider.crew - fewer]);
});

/** The Iron Swarm has extra bunks, and is full. `full` is what it holds now. */
function bunked() {
  const c = offered('bunks');
  improveBlueprint(c, 'iron_swarm', 'bunks');
  return { c, full: builtOf(c, 'iron_swarm').crew };
}

test('an improved ship has its extra crew after a reload', () => {
  const { c, full } = bunked();
  assert.ok(full > swarm.crew);
  assert.equal(readUpgraded(c)!.state.fleet[0].crew, full);
});

test('no improvement can be taken in the middle of a fight', () => {
  const { c } = bunked();
  attacksFlagship(c);
  c.state.offers = [['gyros']];
  assert.ok(!canImprove(c, 'iron_swarm', 'gyros'), 'not in the middle of a fight');
});

/** The same ship is back from a fight with the flagship that was not won. */
function backFromFight() {
  const s = bunked();
  attacksFlagship(s.c);
  endFight(s.c, { ours: [s.full, 1], theirs: s.c.fight!.teamFleets[1].map(() => 9) });
  return s;
}

test('an improved ship keeps its extra crew after a fight', () => {
  const { c, full } = backFromFight();
  assert.equal(c.state.fleet[0].crew, full);
});

test('an improved ship is refilled to its extra crew', () => {
  const { c, full } = backFromFight();
  c.state.fleet[0].crew = 1;
  fillCrew(c, c.state.fleet[0]);
  assert.equal(c.state.fleet[0].crew, full);
});

// ---------------------------------------------------------------- what a blueprint takes

test('a blueprint takes only what is of use to it', () => {
  const c = offered('swing', 'stripped');
  c.state.blueprints = ['polite_disagreement', 'iron_swarm']; // (whose knives fly in circles)
  assert.deepEqual(
    c.state.blueprints.map((id) => canImprove(c, id, 'swing')),
    [false, true],
  );
});

test('a blueprint takes an improvement no more often than it may', () => {
  const c = offered('stripped');
  improveBlueprint(c, 'iron_swarm', 'stripped');
  c.state.offers = [['stripped']];
  assert.ok(!canImprove(c, 'iron_swarm', 'stripped'), 'once only');
});

test('a choice has nothing that no blueprint can use', () => {
  for (let turn = 1; turn < 30; turn++) {
    const c = atStation({ improvements: 1 });
    Object.assign(c.state, { turn, blueprints: ['polite_disagreement'] });
    c.act(0);
    assert.ok(!improvementChoices(c).some((i) => i.id === 'swing'));
  }
});

/** A kept campaign read with a tweak: one scan makes a blueprint, and a blueprint has room for one improvement. */
function readAfterTweak() {
  const c = offered('mass'),
    { blueprints } = shipped;
  c.state.offers!.push(['engine']);
  c.state.scans = { [LEECH]: 1 };
  return parseCampaign(
    JSON.stringify(c.state),
    rules({ blueprints: { ...blueprints, scans: 1, room: 1 } }),
    ships,
    upgrades,
  )!.state;
}

test('after a tweak a kept campaign has the blueprints its scans are enough for', () => {
  const { scans, blueprints } = readAfterTweak();
  assert.deepEqual([scans, blueprints.includes(LEECH)], [{}, true]);
});

test('after a tweak a kept campaign has no choice that nothing can take', () => {
  assert.deepEqual(readAfterTweak().offers, [['engine']]);
});

/** The Chrome Raider takes fewer people to build. */
function automatedRaider() {
  const c = offered('automation');
  improveBlueprint(c, 'chrome_raider', 'automation');
  return c;
}
/** And it is mass-produced too. */
function massProducedRaider() {
  const c = automatedRaider();
  c.state.offers = [['mass']];
  assert.ok(improveBlueprint(c, 'chrome_raider', 'mass'));
  return c;
}

test('a ship that is cheaper to build is as strong', () => {
  const c = automatedRaider();
  assert.deepEqual(
    [costOf(c, 'chrome_raider').crew, builtOf(c, 'chrome_raider').crew],
    [Math.ceil(raider.crew * 0.67), raider.crew],
  );
  c.state.metal = 1000;
  buildShip(c, 'chrome_raider');
  assert.equal(c.state.fleet.at(-1)!.crew, raider.crew);
});

test('a ship that is mass-produced costs less metal', () => {
  const c = massProducedRaider();
  assert.equal(costOf(c, 'chrome_raider').metal, Math.ceil(raider.score * 0.75));
});

test('mass production takes the room of two improvements', () => {
  const c = massProducedRaider();
  c.state.offers = [['engine', 'mass']];
  assert.deepEqual(
    ['engine', 'mass'].map((id) => canImprove(c, 'chrome_raider', id)),
    [false, false],
    'it is full',
  );
});

test('a ship with room for one improvement takes no mass production', () => {
  const c = massProducedRaider();
  c.state.offers = [['engine', 'mass']];
  c.state.improved!.iron_swarm = ['engine', 'gyros'];
  assert.deepEqual(
    ['engine', 'mass'].map((id) => canImprove(c, 'iron_swarm', id)),
    [true, false],
  );
});

test('a choice that nothing can take any more is dropped', () => {
  const c = offered('mass');
  c.state.improved = { chrome_raider: ['engine', 'gyros'] };
  c.state.offers!.push(['mass'], ['engine']);
  assert.ok(improveBlueprint(c, 'iron_swarm', 'mass'));
  assert.deepEqual(c.state.offers, [['engine']]);
});

// ---------------------------------------------------------------- kept

test('scans and improvements are kept', () => {
  const c = offered('bunks'),
    fine = { scans: { mire_leech: 1 }, improved: { iron_swarm: ['bunks'] }, offers: [['engine', 'mass']] };
  assert.deepEqual(readUpgraded(c, fine)!.state, { ...c.state, ...fine });
});

test('nonsense in scans and improvements is refused', () => {
  const c = offered('bunks');
  for (const over of [
    { scans: { nothing: 1 } },
    { scans: { mire_leech: -1 } },
    { scans: { mire_leech: 'x' } },
    { improved: { iron_swarm: ['nothing'] } },
    { improved: { nothing: [] } },
    { improved: { iron_swarm: 'x' } },
    { offers: [['nothing']] },
    { offers: [[]] },
    { offers: 4 },
  ]) {
    assert.equal(readUpgraded(c, over), null, JSON.stringify(over));
  }
});

test('a campaign kept from before there were improvements loads', () => {
  assert.ok(readBack(offered('bunks'), { offers: undefined }), 'one from before there were any');
});
