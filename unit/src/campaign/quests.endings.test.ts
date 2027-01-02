// The campaign's quests (src/campaign/quests.ts): how the quests of one or two steps end, and what they pay.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Campaign, type Outcome } from '../../../src/campaign/campaign.ts';
import { arrive, choose, lend, lookAt, takeOn } from '../../../src/campaign/quests.ts';
import { shipById } from '../../support/helpers.ts';
import type { CampaignQuest } from '../../../src/config/campaign-types.ts';
import { arkAt, arkBeside } from './ark.set-up.ts';
import { crews, endFight, foesWith, noneLeft } from './fight-result.set-up.ts';
import { answerCall, callOf, go, on, places, shipped, ships, start, step, upgrades } from './quests.set-up.ts';
import { moveArk } from '../../../src/campaign/ark-moves.ts';
import { costOf } from '../../../src/campaign/fleet.ts';

for (const alive of [true, false]) {
  test(`borrowed wings: the ship that is lent ${alive ? 'stays with the crew it has left' : 'is gone if it is lost'}`, () => {
    const { c, q } = on('borrowed-wings', { ship: 'mire_leech' }),
      before = crews(c);
    c.fightFor(q);
    assert.deepEqual(
      c.fight!.teamFleets[0].map((s) => s.id),
      ['mire_leech'],
    );
    const came = endFight(c, { ours: [alive ? 4 : 0], theirs: foesWith(c, 0) });
    assert.deepEqual([came.joined, came.lost, c.state.quests], [alive ? ['mire_leech'] : undefined, [], []]);
    assert.deepEqual(crews(c), alive ? [...before, 4] : before);
    assert.equal(came.quests![0].how, alive ? 'done' : 'failed');
  });
}

test('old friends: the last ship that was lost, as its blueprint makes it, is won back', () => {
  const c = start();
  c.state.wrecked = ['starwing_brawler', 'iron_swarm'];
  c.state.improved = { iron_swarm: ['bunks'] };
  answerCall(c, { id: 'old-friends', ship: 'iron_swarm' });
  assert.deepEqual(c.state.wrecked, ['starwing_brawler'], "and doesn't come up again");
  const at = { c, q: c.state.quests![0] };
  go(at);
  c.fightFor(at.q);
  const [, [foe, ...others]] = c.fight!.teamFleets;
  assert.deepEqual([foe.id, foe.crew > shipById(ships, 'iron_swarm').crew, others.length], ['iron_swarm', true, 1]);
  const came = endFight(c, { theirs: [0, 0] });
  assert.deepEqual([came.joined, crews(c).at(-1)], [['iron_swarm'], foe.crew]);
});

test('a cargo has every patrol after the ark', () => {
  const { c } = on('smugglers-run');
  c.state.places.push({
    row: 0,
    col: 12,
    kind: 'patrol',
    name: 'Patrol',
    guards: [['iron_swarm']],
    ours: false,
    goal: { row: 8, col: 12 },
  });
  const rules = { ...shipped, places: places('call', 'barracks', 'mine', 'patrol') },
    hunted = new Campaign(rules, ships, c.state, upgrades);
  hunted.endTurn();
  assert.deepEqual(hunted.patrols[0].goal, c.state.ark);
});

// (`brings`: metal, blueprints and alarm)
for (const [ending, what, brings] of [
  [0, 'handed over', [80, 0, 0]],
  [1, 'opened', [0, 2, 2]],
] as const) {
  test(`a cargo can be ${what}`, () => {
    const at = on('smugglers-run'),
      { c, q } = at;
    go(at);
    const { metal, alarm } = c.state,
      came = choose(c, q, ending)!;
    assert.deepEqual([c.state.metal - metal, came.blueprints.length, +(c.state.alarm - alarm).toFixed(3)], brings);
  });
}

for (const [ending, who, crew, offer] of [
  [0, 'families', 40, undefined],
  [1, 'engineers', 5, true],
] as const) {
  test(`a lifeboat has seats for the ${who}`, () => {
    const at = on('lifeboat'),
      { c, q } = at;
    go(at);
    const before = c.state.crew,
      came = choose(c, q, ending)!;
    assert.deepEqual([c.state.crew - before, came.offer], [crew, offer]);
  });
}

test('a quest is over after its last turn', () => {
  const { c, q } = on('lifeboat');
  while (c.state.turn < q.until) assert.equal((c.endTurn() as { came?: Outcome }).came, undefined);
  assert.deepEqual((c.endTurn() as { came?: Outcome }).came!.quests, [{ id: 'lifeboat', how: 'failed' }]);
  assert.deepEqual(c.state.quests, []);
});

const market = shipped.places.find((p) => p.id === 'market')!.options[0].market!,
  patrol = shipped.places.find((p) => p.id === 'patrol')!.options[0].gives!.metal!;
/** What a crew is worth in metal, at the smugglers' price. */
const perCrew = (() => {
  const sold = market.swaps.find((s) => s.takes.crew)!;
  return sold.gives.metal! / sold.takes.crew!;
})();
const inMetal = ({ metal = 0, crew = 0 }: { metal?: number; crew?: number }) => metal + crew * perCrew;
const price = (what: 'blueprint' | 'mods') => inMetal(market.shop.goods.find((lot) => lot.gives[what])!.takes);
/** What one of each thing that a quest gives is worth. Everything in metal: at the smugglers' prices, with an improvement at what a patrol pays (it takes a fight to save the scientists) and a rare one at two. A ship is worth its cost. */
const WORTH: Record<string, number> = {
  metal: 1,
  crew: perCrew,
  blueprints: price('blueprint'),
  blueprint: price('blueprint'),
  mods: price('mods'),
  improvements: patrol,
  rareImprovements: 2 * patrol,
  weakens: 0,
  alarm: 0,
};

/** The cost of the cheapest ship that this card may give. */
function cheapestOf({ ship, score: [least, most] = [0, Infinity] }: CampaignQuest): number {
  const about = ships.filter((s) =>
      ship === 'new' ? s.score >= least && s.score <= most : ship === 'lost' || s.id === ship,
    ),
    campaign = Campaign.start(shipped, ships, 1);
  return Math.min(...about.map((s) => inMetal(costOf(campaign, s.id))));
}

/** What a quest gives, in metal. */
function worthOf(id: string, gives: object, cheapestShip: number): number {
  return Object.entries(gives).reduce((n, [what, much]) => {
    const each = what === 'ship' ? cheapestShip : WORTH[what];
    assert.ok(Number.isFinite(each), `${id} gives ${what}: say above what that is worth`);
    return n + each * Number(much);
  }, 0);
}

test('every quest pays more than a fight does, however it ends, as it takes several turns', () => {
  const fight = patrol + price('blueprint') / shipped.blueprints.scans; // (and a scan)
  for (const card of shipped.quests.list) {
    const { id, steps, gives } = card,
      cheapest = cheapestOf(card);
    const endings = steps.flatMap((s) => s.choose?.map((e) => e.gives) ?? []),
      costs = steps.reduce((n, { give }) => n + (give ? inMetal(give) : 0), 0);
    for (const g of endings.length ? endings : [gives!]) {
      const worth = worthOf(id, g, cheapest) - costs;
      assert.ok(worth > fight, `${id} pays ${worth.toFixed()} for ${JSON.stringify(g)}, and a fight ${fight}`);
    }
  }
});

/** A quest that only has to go somewhere has been taken on, and the ark is a move from there. */
function aMoveFromArriving() {
  const [card] = shipped.quests.list,
    rules = {
      ...shipped,
      places: places('call'),
      quests: { ...shipped.quests, list: [{ ...card, ship: undefined, steps: [card.steps[0]], gives: { metal: 9 } }] },
    };
  const c = Campaign.start(rules, ships, 1, upgrades);
  arkAt(c, callOf(c));
  callOf(c).quest = { id: card.id };
  c.act(0);
  const [{ at }] = c.state.quests!;
  arkBeside(c, at);
  return { c, card, rules, at };
}

test('a quest that ends with going somewhere gives what it has on arrival', () => {
  const { c, card, at } = aMoveFromArriving();
  assert.deepEqual(moveArk(c, at), {
    metal: 9,
    crew: 0,
    blueprints: [],
    lost: [],
    quests: [{ id: card.id, how: 'done' }],
  });
});

/** A patrol has caught the ark, and every ship is lost: what came of it, and where the ark is then. */
function fleeFromPatrol(c: Campaign, rules: Campaign['rules'], quests: Campaign['state']['quests']) {
  const patrol = {
    row: 4,
    col: 6,
    kind: 'patrol',
    name: 'Patrol',
    guards: [['iron_swarm']],
    ours: false,
    goal: { row: 4, col: 5 },
  };
  const d = new Campaign(
    { ...rules, places: places('call', 'patrol') },
    ships,
    {
      ...structuredClone(c.state),
      places: [patrol],
      noticed: [],
      ark: { row: 4, col: 5 },
      quests,
      fight: { caughtBy: { row: 4, col: 6 } },
    },
    upgrades,
  );
  return { came: endFight(d, { ours: noneLeft(d), theirs: [5] }), to: d.state.ark };
}

test('a quest that ends with going somewhere also does as the ark gets there fleeing from a fight', () => {
  const { c, rules } = aMoveFromArriving();
  const flee = (quests: typeof c.state.quests) => fleeFromPatrol(c, rules, quests);
  assert.equal(flee([{ ...c.state.quests![0], at: flee([]).to }]).came.metal, 9);
});

for (const [what, laterSteps, metal, otherPaid, left] of [
  ['ends there too', [], 100, 1, 0],
  ['goes on from there', [{ ...step, hold: 3 }], 0, 0, 1],
] as const) {
  test(`a quest that ends where another ${what} is paid once, though the first gives a mod`, () => {
    const goThere = { ...step, go: { distance: [2, 3] as [number, number] } };
    const other: CampaignQuest = {
      ...shipped.quests.list[0],
      id: 'other',
      ship: undefined,
      steps: [goThere, ...laterSteps],
      gives: { metal: 100 },
    };
    const card: CampaignQuest = { ...other, id: 'own', steps: [goThere], gives: { mods: 1 } },
      c = start([card, other]);
    for (const { id } of [card, other]) takeOn(c, { id }, c.state.ark);
    const [one, two] = c.state.quests!;
    arkAt(c, one.at);
    two.at = { ...one.at };
    const came = arrive(c)!;
    assert.ok(came.mods);
    assert.deepEqual(
      [came.metal, came.quests!.filter((q) => q.id === 'other').length, c.state.quests!.length],
      [metal, otherPaid, left],
    );
  });
}

test('on the map, a quest is where it goes on, also while a ship is away for it, and what is aboard is with the ark', () => {
  const { c, q } = on('trojan-freighter'),
    { c: d, q: cargo } = on('improbable-cargo', { ship: 'golden_longshot' });
  assert.ok(lend(c, q, 'chrome_raider'));
  arkAt(c, { row: 0, col: 0 });
  arkAt(d, { row: 0, col: 0 });
  assert.deepEqual([lookAt(c, q), lookAt(d, cargo)], [q.at, d.state.ark]);
  assert.notDeepEqual(q.at, c.state.ark);
});
