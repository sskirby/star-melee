// The campaign's quests (src/campaign/quests.ts): the shipped cards, on small maps, with the battles settled by hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { type FittedMod, modChoices } from '../../../src/campaign/ark-mods.ts';
import { Campaign, parseCampaign, type Outcome } from '../../../src/campaign/campaign.ts';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { caughtBy, foeName } from '../../../src/campaign/campaign-battle.ts';
import { wayOf } from '../../../src/campaign/dominion.ts';
import { hexDistance, hexesOf, sameHex } from '../../../src/maths/hex.ts';
import { loadConfig } from '../../../src/config/config.ts';
import {
  arrive,
  both,
  canHear,
  choose,
  couldBe,
  giveFor,
  hasSpot,
  lend,
  lookAt,
  nothing,
  oddityOf,
  questsHere,
  stepOf,
  takeReading,
  walkAway,
  type Call,
  type QuestState,
  sendChasers,
  takeOn,
} from '../../../src/campaign/quests.ts';
import { readJson, shipById } from '../../support/helpers.ts';
import { equip } from './equipped.ts';
import { outcomeText } from '../../../src/campaign/campaign-words.ts';
import type { CampaignQuest } from '../../../src/config/types.ts';

const loaded = loadConfig(readJson),
  {
    ships,
    gauntlet: { upgrades },
  } = loaded,
  shipped = campaignRules(loaded);
/** An ark with every mod at its highest level. */
const ALL_MODS: FittedMod[] = shipped.arkMods.list.map((m) => ({ id: m.id, level: m.levels.length }));
const places = (...ids: string[]) => shipped.places.filter((p) => ids.includes(p.id)).map((p) => ({ ...p, count: 1 }));
const start = (list: CampaignQuest[] = shipped.quests.list, seed = 1, kinds = ['call', 'barracks', 'mine']) =>
  Campaign.start(
    {
      ...shipped,
      terrain: shipped.terrain.map((one) => ({ ...one, count: 0 })),
      places: places(...kinds),
      quests: { ...shipped.quests, list },
    },
    ships,
    seed,
    upgrades,
  );
const callOf = (c: Campaign) => c.state.places.find((p) => p.kind === 'call')!;

/** A campaign that has taken on this quest. */
function on(id: string, about: Omit<Call, 'id'> = {}) {
  const c = start(),
    call = callOf(c);
  c.state.ark = c.state.from = { row: call.row, col: call.col };
  call.quest = { id, ...about };
  assert.deepEqual(c.act(0), { metal: 0, crew: 0, blueprints: [], lost: [], quests: [{ id, how: 'taken' }] });
  const [q] = c.state.quests!;
  return { c, q };
}
/** Bring the ark to the hex of its quest. */
function go({ c, q }: ReturnType<typeof on>) {
  const { row, col } = q.at;
  c.state.moved = 0;
  c.state.ark = c.state.from = { row, col: col ? col - 1 : col + 1 };
  assert.equal(c.move(q.at), true);
}
const crews = (c: Campaign) => c.state.fleet.map((s) => s.crew);

/**
 * The ark has answered one call for each quest there is, moving there each time. `each` looks after every answer. `ids`:
 * the quests, in the order they came.
 */
function everyCall(each: (c: Campaign, call: ReturnType<typeof callOf>) => void = () => {}) {
  const c = start(),
    call = callOf(c),
    ids: string[] = [];
  c.state.terrain = [
    { kind: 'black-hole', hexes: [{ row: call.row, col: call.col > 6 ? call.col - 5 : call.col + 5 }] },
  ]; // (for the egg)
  for (let i = 0; i < shipped.quests.list.length; i++) {
    c.state.ark = { row: call.row, col: call.col - 1 };
    Object.assign(c.state, { moved: 0, wrecked: ['mire_leech'], quests: [], turn: i + 1 });
    if (!c.state.places.includes(call)) {
      delete call.quest;
      c.state.places.push(call);
    }
    c.move(call);
    ids.push(call.quest!.id);
    assert.ok(c.act(0), ids.join());
    each(c, call);
  }
  return { c, call, ids };
}

test('a call has no quest before the ark is there', () => {
  assert.equal(callOf(start()).quest, undefined);
});

test('an answered call is over', () => {
  everyCall((c, call) => assert.equal(c.placeAt(call), undefined));
});

test("answering a call takes none of the ark's time", () => {
  everyCall((c) => assert.equal(c.state.acted, false));
});

test('calls bring every quest, and never the same one twice', () => {
  assert.deepEqual([...everyCall().ids].sort(), shipped.quests.list.map((q) => q.id).sort());
});

test('once every quest has been called for, nobody calls', () => {
  const { c, call } = everyCall();
  delete call.quest;
  c.state.places.push(call);
  Object.assign(c.state, { ark: { row: call.row, col: call.col - 1 }, moved: 0 });
  c.move(call);
  assert.equal(call.quest, undefined);
  assert.equal(c.act(0), null);
});

const noChange: (c: Campaign) => void = () => {};
for (const [what, comes, id, over, change] of [
  ["old friends don't call while no ship was wrecked", false, 'old-friends', {}, noChange],
  [
    'old friends call once a ship was wrecked',
    true,
    'old-friends',
    {},
    (c: Campaign) => {
      c.state.wrecked = ['iron_swarm'];
    },
  ],
  ['the last duel comes up while its ship is new to you', true, 'last-duel', {}, noChange],
  [
    "the last duel doesn't come up once you have the blueprint of its ship",
    false,
    'last-duel',
    {},
    (c: Campaign) => {
      c.state.blueprints.push('kharr_raptor');
    },
  ],
  ['the trojan freighter comes up while a place has guards', true, 'trojan-freighter', {}, noChange],
  [
    "the trojan freighter doesn't come up once every place is held",
    false,
    'trojan-freighter',
    {},
    (c: Campaign) => {
      for (const p of c.state.places) p.held = p.kind !== 'call';
    },
  ],
  [
    "the trojan freighter doesn't come up where the guards are weak already",
    false,
    'trojan-freighter',
    {},
    (c: Campaign) => {
      for (const p of c.state.places) p.weak = 0.5;
    },
  ],
  ['borrowed wings come up while there is a ship to lend', true, 'borrowed-wings', {}, noChange],
  [
    "borrowed wings don't come up with no ship of their score",
    false,
    'borrowed-wings',
    { score: [900, 901] },
    noChange,
  ],
  [
    "the smuggler's run comes up while there is a ship to learn",
    true,
    'smugglers-run',
    {},
    (c: Campaign) => {
      c.state.blueprints = ships.slice(1).map((s) => s.id);
    },
  ],
  [
    "the smuggler's run doesn't come up once you can build every ship",
    false,
    'smugglers-run',
    {},
    (c: Campaign) => {
      c.state.blueprints = ships.map((s) => s.id);
    },
  ],
  ["a quest about a ship that isn't there doesn't come up", false, 'last-duel', { ship: 'nobody' }, noChange],
  ["a duel without a ship to be about doesn't come up", false, 'last-duel', { ship: undefined }, noChange],
  ["a quest with nothing to do doesn't come up", false, 'lifeboat', { steps: [{ text: 'nothing to do' }] }, noChange],
] as const) {
  test(what, () => {
    const c = start([{ ...shipped.quests.list.find((q) => q.id === id)!, ...over } as CampaignQuest]),
      call = callOf(c);
    change(c);
    c.state.ark = { row: call.row, col: call.col - 1 };
    c.move(call);
    assert.equal(!!call.quest, comes);
  });
}

test('no more quests than the ark may have', () => {
  const { c } = on('lifeboat'),
    one = c.state.quests![0];
  c.state.quests = [one, { ...one, id: 'smugglers-run' }];
  const { row, col } = c.state.ark;
  c.state.places.push({
    row,
    col,
    kind: 'call',
    name: '',
    guards: [[]],
    held: false,
    quest: { id: 'last-duel', ship: 'kharr_raptor' },
  });
  assert.equal(c.act(0), null);
  c.state.quests = [one];
  assert.ok(c.act(0));
});

test('a hex to go to is as far as the card says, free, and another than that of another quest', () => {
  for (let seed = 0; seed < 30; seed++) {
    const c = start(undefined, seed),
      call = callOf(c);
    c.state.ark = { row: call.row, col: call.col };
    c.state.wrecked = ['iron_swarm'];
    for (const id of seed % 2 ? ['smugglers-run', 'lifeboat'] : ['last-duel', 'old-friends']) {
      const { row, col } = call;
      if (!c.state.places.includes(call)) c.state.places.push(call);
      call.quest = { id, ...(seed % 2 ? {} : { ship: 'iron_swarm' }) };
      c.act(0);
      const q = c.state.quests!.at(-1)!,
        [least, most] = stepOf(c, q).go!.distance,
        n = hexDistance(q.at, { row, col });
      assert.ok(n >= least && n <= most, `${id}: ${n}, seed ${seed}`);
      assert.ok(!sameHex(q.at, c.state.flagship) && !c.placeAt(q.at));
    }
    assert.ok(!sameHex(c.state.quests![0].at, c.state.quests![1].at));
  }
});

test('the best sick bay takes on crew of the ships beaten for a quest, too', () => {
  const at = on('last-duel', { ship: 'kharr_raptor' });
  equip(at.c, { sickbay: 3 });
  go(at);
  assert.ok(at.c.fightFor(at.q));
  assert.ok((at.c.settle([[3], [0]]) as Outcome).recruits! > 0);
});

test('a captain who joins an ark with a cradle has crew for the larger bunks', () => {
  const at = on('last-duel', { ship: 'kharr_raptor' }),
    { c } = at;
  equip(c, { cradle: 2 });
  go(at);
  c.fightFor(at.q);
  c.settle([[3], [0]]);
  choose(
    c,
    c.state.quests![0],
    stepOf(c, c.state.quests![0]).choose!.findIndex((e) => e.gives.ship),
  );
  assert.deepEqual([c.state.fleet.at(-1)!.id, c.shortOf(c.state.fleet.at(-1)!)], ['kharr_raptor', 0]);
});

const duel = () => on('last-duel', { ship: 'kharr_raptor' });
/** The ark is where the last duel is, and it has begun. */
function duelling() {
  const at = duel();
  go(at);
  assert.ok(at.c.fightFor(at.q));
  return at;
}
/** The duel was won with 3 crew left. `before`: the fleet's crew until then. */
function duelWon() {
  const at = duelling(),
    { c } = at,
    before = crews(c),
    came = c.settle([[3], [0]]);
  return { ...at, before, came };
}

test("the last duel can't be fought from afar", () => {
  const { c, q } = duel();
  assert.ok(!c.fightFor(q));
});

test("the last duel can't be fought after other work in the same turn", () => {
  const at = duel(),
    { c, q } = at;
  go(at);
  c.state.acted = true;
  assert.ok(!c.fightFor(q));
  c.state.acted = false;
  assert.ok(c.fightFor(q));
});

test('the last duel is the first ship alone against the captain', () => {
  assert.deepEqual(
    duelling().c.battle!.teamFleets.map((f) => f.map((s) => s.id)),
    [['iron_swarm'], ['kharr_raptor']],
  );
});

test('a campaign can be kept during the last duel', () => {
  const { c } = duelling();
  assert.ok(parseCampaign(JSON.stringify(c.state), c.rules, ships, upgrades));
});

test("winning the last duel scans the captain's ship, and leaves the other ships as they were", () => {
  const {
    c,
    before,
    came: { scanned, quests },
  } = duelWon();
  assert.deepEqual(
    [crews(c), scanned?.map((s) => s.id), quests],
    [[3, ...before.slice(1)], ['kharr_raptor'], undefined],
  );
});

test('the last duel has only the endings on its card', () => {
  const { c, q } = duelWon();
  assert.equal(choose(c, q, 7), null);
});

for (const [ending, what, joined, blueprints] of [
  [0, "the captain's ship joins you", ['kharr_raptor'], []],
  [1, "you get the blueprint of the captain's ship", undefined, ['kharr_raptor']],
] as const) {
  test(`after the last duel, ${what}`, () => {
    const { c, q, before } = duelWon(),
      came = choose(c, q, ending)!;
    assert.deepEqual(
      [came.joined, came.blueprints, came.quests],
      [joined, blueprints, [{ id: 'last-duel', how: 'done' }]],
    );
    assert.equal(c.state.fleet.length, before.length + (joined ? 1 : 0));
    assert.deepEqual(c.state.quests, []);
  });
}

test('a blueprint that is known by the end is another', () => {
  const at = on('last-duel', { ship: 'kharr_raptor' }),
    { c, q } = at;
  go(at);
  c.fightFor(q);
  c.settle([[3], [0]]);
  c.state.blueprints.push('kharr_raptor');
  const {
    blueprints: [other],
  } = choose(c, q, 1)!;
  assert.ok(other && other !== 'kharr_raptor');
});

test('the words of the last duel say that a blueprint you have by the end is another', () => {
  const { c, q } = duelWon(),
    { text } = stepOf(c, q).choose![1];
  assert.ok(text.includes('or another ship if you can build it already'), text);
});

test("a battle that is lost ends the quest, and the ships that weren't in it are fine", () => {
  const at = on('last-duel', { ship: 'kharr_raptor' }),
    { c, q } = at;
  go(at);
  c.fightFor(q);
  const before = crews(c),
    { from } = c.state;
  const came = c.settle([[0], [4]]);
  assert.deepEqual(
    [came.lost, came.quests, came.scanned],
    [['iron_swarm'], [{ id: 'last-duel', how: 'failed', ship: 'kharr_raptor' }], undefined],
  );
  assert.deepEqual(
    [crews(c), c.state.quests, c.state.ark, c.state.wrecked],
    [before.slice(1), [], from, ['iron_swarm']],
  );
});

test('borrowed wings: only the ship that is lent, which stays with the crew it has left', () => {
  for (const alive of [true, false]) {
    const { c, q } = on('borrowed-wings', { ship: 'mire_leech' }),
      before = crews(c);
    c.fightFor(q);
    assert.deepEqual(
      c.battle!.teamFleets[0].map((s) => s.id),
      ['mire_leech'],
    );
    const foes = c.battle!.teamFleets[1].map(() => 0),
      came = c.settle([[alive ? 4 : 0], foes]);
    assert.deepEqual([came.joined, came.lost, c.state.quests], [alive ? ['mire_leech'] : undefined, [], []]);
    assert.deepEqual(crews(c), alive ? [...before, 4] : before);
    assert.equal(came.quests![0].how, alive ? 'done' : 'failed');
  }
});

test('old friends: the last ship that was lost, as its blueprint makes it, is won back', () => {
  const c = start(),
    call = callOf(c);
  c.state.wrecked = ['starwing_brawler', 'iron_swarm'];
  c.state.improved = { iron_swarm: ['bunks'] };
  call.quest = { id: 'old-friends', ship: 'iron_swarm' };
  c.state.ark = c.state.from = { row: call.row, col: call.col };
  c.act(0);
  assert.deepEqual(c.state.wrecked, ['starwing_brawler'], "and doesn't come up again");
  const at = { c, q: c.state.quests![0] };
  go(at);
  c.fightFor(at.q);
  const [, [foe, ...others]] = c.battle!.teamFleets;
  assert.deepEqual([foe.id, foe.crew > shipById(ships, 'iron_swarm').crew, others.length], ['iron_swarm', true, 1]);
  const came = c.settle([crews(c), [0, 0]]);
  assert.deepEqual([came.joined, crews(c).at(-1)], [['iron_swarm'], foe.crew]);
});

/** The trojan freighter was taken on, about the guards of the mine. */
function freighter() {
  const c = start(),
    call = callOf(c),
    mine = c.state.places.find((p) => p.kind === 'mine')!,
    target = { row: mine.row, col: mine.col };
  c.state.ark = c.state.from = { row: call.row, col: call.col };
  call.quest = { id: 'trojan-freighter', target };
  c.act(0);
  const [q] = c.state.quests!;
  return { c, q, mine, target };
}
/** A ship was lent for it. `count`: the fleet's ships until then. */
function freighterLent() {
  const all = freighter(),
    count = all.c.state.fleet.length;
  assert.ok(lend(all.c, all.q, 'chrome_raider'));
  return { ...all, count };
}
/** Three turns have passed. `came`: what each brought. */
function freighterBack() {
  const all = freighterLent(),
    came = [0, 1, 2].map(() => {
      const news = all.c.endTurn();
      assert.ok(news);
      return news.came;
    });
  return { ...all, came };
}
/** The ark has attacked the mine. */
function mineAttacked() {
  const all = freighterBack(),
    { c, target } = all;
  c.state.ark = target;
  c.act(0);
  return all;
}

test('trojan freighter: the player sees where the place is', () => {
  const { c, mine } = freighter();
  assert.ok(c.isSeen(mine));
});

test('trojan freighter: only a ship of the fleet can be lent', () => {
  const { c, q } = freighter();
  assert.ok(!lend(c, q, 'mire_leech'));
});

test('trojan freighter: a lent ship is away for 3 turns, with nothing more to do', () => {
  const { c, q, count } = freighterLent();
  assert.deepEqual([c.state.fleet.length, q.lent!.back, questsHere(c)], [count - 1, c.state.turn + 3, []]);
});

test('trojan freighter: a campaign can be kept while the ship is away', () => {
  const { c } = freighterLent();
  assert.ok(parseCampaign(JSON.stringify(c.state), c.rules, ships, upgrades));
});

test('trojan freighter: after 3 turns the ship is back with metal, and the guards are weaker', () => {
  const { c, q, mine, came } = freighterBack();
  assert.deepEqual(came, [
    undefined,
    undefined,
    {
      metal: 60,
      crew: 0,
      blueprints: [],
      lost: [],
      quests: [{ id: q.id, how: 'done', back: 'chrome_raider' }],
      weakened: mine.name,
    },
  ]);
  assert.equal(c.state.fleet.at(-1)!.id, 'chrome_raider');
});

test('trojan freighter: then the guards of the place have half their crew', () => {
  const foes = mineAttacked().c.battle!.teamFleets[1];
  assert.ok(foes.length);
  for (const s of foes) assert.equal(s.aboard, Math.ceil(s.crew / 2));
});

test('trojan freighter: that the guards are weak is kept', () => {
  const { c } = mineAttacked();
  assert.equal(
    parseCampaign(JSON.stringify(c.state), c.rules, ships, upgrades)!.state.places.find((p) => p.kind === 'mine')!.weak,
    0.5,
  );
});

test('trojan freighter: a place is weak no more once it is held', () => {
  const { c, mine } = mineAttacked();
  c.settle([crews(c), c.battle!.teamFleets[1].map(() => 0)]);
  assert.deepEqual([mine.held, mine.weak], [true, undefined]);
});

test('a place that is taken while the ship is away is left alone', () => {
  const c = start(),
    call = callOf(c),
    mine = c.state.places.find((p) => p.kind === 'mine')!;
  c.state.ark = { row: call.row, col: call.col };
  call.quest = { id: 'trojan-freighter', target: { row: mine.row, col: mine.col } };
  c.act(0);
  lend(c, c.state.quests![0], 'chrome_raider');
  mine.held = true;
  c.endTurn();
  c.endTurn();
  const { came } = c.endTurn() as { came: Outcome };
  assert.deepEqual([came.weakened, mine.weak, came.quests![0].back], [undefined, undefined, 'chrome_raider']);
});

test("the last ship can't be lent", () => {
  const { c, q } = on('trojan-freighter');
  c.state.fleet.length = 1;
  assert.ok(!lend(c, q, 'iron_swarm'));
});

test('a cargo has every patrol after the ark, and can be handed over or opened', () => {
  for (const ending of [0, 1]) {
    const at = on('smugglers-run'),
      { c, q } = at;
    c.state.places.push({
      row: 0,
      col: 12,
      kind: 'patrol',
      name: 'Patrol',
      guards: [['iron_swarm']],
      held: false,
      goal: { row: 8, col: 12 },
    });
    const rules = { ...shipped, places: places('call', 'barracks', 'mine', 'patrol') },
      hunted = new Campaign(rules, ships, c.state, upgrades);
    hunted.endTurn();
    assert.deepEqual(hunted.patrols[0].goal, c.state.ark);
    c.state.places.pop();
    go(at);
    const { metal, alarm } = c.state,
      came = choose(c, q, ending)!;
    assert.deepEqual(
      [c.state.metal - metal, came.blueprints.length, +(c.state.alarm - alarm).toFixed(3)],
      ending ? [0, 2, 2] : [80, 0, 0],
    );
  }
});

test('a lifeboat has seats for the families or for the engineers', () => {
  for (const ending of [0, 1]) {
    const at = on('lifeboat'),
      { c, q } = at;
    go(at);
    const { crew } = c.state,
      came = choose(c, q, ending)!;
    assert.deepEqual([c.state.crew - crew, came.offer], ending ? [5, true] : [40, undefined]);
  }
});

test('a quest is over after its last turn', () => {
  const { c, q } = on('lifeboat');
  while (c.state.turn < q.until) assert.equal((c.endTurn() as { came?: Outcome }).came, undefined);
  assert.deepEqual((c.endTurn() as { came?: Outcome }).came!.quests, [{ id: 'lifeboat', how: 'failed' }]);
  assert.deepEqual(c.state.quests, []);
});

test('quests go on while the flagship hunts the ark, and new ones can be taken on', () => {
  const { c, q } = on('trojan-freighter');
  c.state.alarm = c.rules.alarm.max;
  c.endTurn();
  assert.ok(c.hunted);
  assert.deepEqual([c.state.quests, lend(c, q, 'chrome_raider')], [[q], true]);
});

test('every quest pays more than a battle does, however it ends, as it takes several turns', () => {
  const { shop, swaps } = shipped.places.find((p) => p.id === 'market')!.options[0].market!;
  // Everything in metal: at the smugglers' prices, with an improvement at what a patrol pays (it takes a battle to save the scientists) and a rare one at two. A ship is worth its cost.
  const sold = swaps.find((s) => s.takes.crew)!,
    perCrew = sold.gives.metal! / sold.takes.crew!,
    price = (what: 'blueprint' | 'mods') => {
      const { metal = 0, crew = 0 } = shop.goods.find((lot) => lot.gives[what])!.takes;
      return metal + crew * perCrew;
    };
  const patrol = shipped.places.find((p) => p.id === 'patrol')!.options[0].gives!.metal!,
    battle = patrol + price('blueprint') / shipped.blueprints.scans; // (and a scan)
  const worthOf: Record<string, number> = {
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
  for (const { id, ship, score: [least, most] = [0, Infinity], steps, gives } of shipped.quests.list) {
    const about = ships.filter((s) =>
        ship === 'new' ? s.score >= least && s.score <= most : ship === 'lost' || s.id === ship,
      ),
      campaign = Campaign.start(shipped, ships, 1),
      cheapest = Math.min(...about.map((s) => campaign.costOf(s.id)).map((cost) => cost.metal + cost.crew * perCrew));
    const endings = steps.flatMap((s) => s.choose?.map((e) => e.gives) ?? []),
      costs = steps.reduce((n, { give }) => n + (give ? give.metal + give.crew * perCrew : 0), 0);
    for (const g of endings.length ? endings : [gives!]) {
      const worth = Object.entries(g).reduce((n, [what, much]) => {
        const each = what === 'ship' ? cheapest : worthOf[what];
        assert.ok(Number.isFinite(each), `${id} gives ${what}: say above what that is worth`);
        return n + each * Number(much);
      }, -costs);
      assert.ok(worth > battle, `${id} pays ${worth.toFixed()} for ${JSON.stringify(g)}, and a battle ${battle}`);
    }
  }
});

test('a quest that ends with going somewhere gives what it has on arrival', () => {
  const [card] = shipped.quests.list,
    rules = {
      ...shipped,
      places: places('call'),
      quests: { ...shipped.quests, list: [{ ...card, ship: undefined, steps: [card.steps[0]], gives: { metal: 9 } }] },
    };
  const c = Campaign.start(rules, ships, 1, upgrades),
    call = callOf(c);
  c.state.ark = { row: call.row, col: call.col };
  call.quest = { id: card.id };
  c.act(0);
  const [{ at }] = c.state.quests!;
  Object.assign(c.state, { ark: { row: at.row, col: at.col - 1 }, moved: 0 });
  const kept = structuredClone(c.state);
  assert.deepEqual(c.move(at), { metal: 9, crew: 0, blueprints: [], lost: [], quests: [{ id: card.id, how: 'done' }] });
  // Also if the ark gets there as it flees from a battle.
  const flee = (quests: typeof kept.quests) => {
    const patrol = {
      row: 4,
      col: 6,
      kind: 'patrol',
      name: 'Patrol',
      guards: [['iron_swarm']],
      held: false,
      goal: { row: 4, col: 5 },
    };
    const d = new Campaign(
      { ...rules, places: places('call', 'patrol') },
      ships,
      {
        ...structuredClone(kept),
        places: [patrol],
        noticed: [],
        ark: { row: 4, col: 5 },
        quests,
        battle: { caughtBy: { row: 4, col: 6 } },
      },
      upgrades,
    );
    return { came: d.settle([crews(d).map(() => 0), [5]]), to: d.state.ark };
  };
  assert.equal(flee([{ ...kept.quests![0], at: flee([]).to }]).came.metal, 9);
});

// ---------------------------------------------------------------- the egg

const EGG = shipped.quests.list.find((q) => q.id === 'egg')!,
  HOLES = [
    {
      kind: 'black-hole',
      hexes: [
        { row: 4, col: 8 },
        { row: 8, col: 12 },
      ],
    },
  ];
/** A campaign with the egg aboard, with a pair of black holes 6 hexes ahead and in a far corner. `over`: what is different about the quest, and about places. */
function withEgg(terrain = HOLES, over: { egg?: Partial<CampaignQuest>; kraken?: object } = {}) {
  const kinds = [...places('call'), ...shipped.places.filter((p) => p.id === 'kraken')].map((p) => ({
    ...p,
    ...over[p.id as 'kraken'],
  }));
  const egg = { ...EGG, ...over.egg },
    rules = {
      ...shipped,
      places: kinds,
      quests: {
        ...shipped.quests,
        list: [egg, { ...egg, id: 'other' }, ...shipped.quests.list.filter((q) => q !== EGG)],
      },
    };
  const c = Campaign.start(rules, ships, 1, upgrades),
    call = callOf(c);
  Object.assign(c.state, {
    ark: { row: 4, col: 2 },
    from: { row: 4, col: 2 },
    flagship: { row: 0, col: 11 },
    terrain,
    seen: [],
  });
  Object.assign(call, { row: 4, col: 2 });
  call.quest = { id: 'egg', ship: 'hive_kraken' };
  const came = c.act(0) as Outcome;
  return {
    c,
    came,
    q: c.state.quests?.[0] as QuestState,
    krakens: () => c.state.places.filter((p) => p.after === 'egg'),
  };
}

test('the egg: a black hole hatches it, by whichever end, and the Krakens after it are gone', () => {
  const { c, q, krakens } = withEgg();
  assert.deepEqual([q.at, c.isSeen(q.at)], [{ row: 4, col: 8 }, true], 'the nearest is on the map');
  assert.equal(krakens().length, 1);
  for (const at of c.state.terrain![0].hexes) {
    const d = new Campaign(c.rules, ships, structuredClone(c.state), upgrades);
    Object.assign(d.state, {
      ark: { row: at.row, col: at.col - 1 },
      places: d.state.places.map((p) => ({ ...p, row: 0, col: 0 })),
    });
    const came = d.move(at) as Outcome;
    assert.deepEqual([came.through, came.joined, came.quests], ['hole', ['hive_kraken'], [{ id: 'egg', how: 'done' }]]);
    assert.deepEqual(
      [d.state.places, d.state.quests, d.state.fleet.at(-1)],
      [[], [], { id: 'hive_kraken', crew: d.builtOf('hive_kraken').crew }],
    );
  }
});

/** The egg is aboard, and the ark is in a nebula. `first`: the Kraken that came for it. */
function egg() {
  const all = withEgg([
    {
      kind: 'black-hole',
      hexes: [
        { row: 4, col: 8 },
        { row: 8, col: 12 },
      ],
    },
    { kind: 'nebula', hexes: [{ row: 4, col: 2 }] },
  ]);
  const [first] = all.krakens();
  return { ...all, first };
}
/** A turn has passed. */
function eggTurn() {
  const all = egg();
  return { ...all, news: all.c.endTurn() };
}
/** And another, before which the first Kraken was put far away. */
function eggTurns() {
  const all = eggTurn(),
    { c, first } = all;
  Object.assign(first, { row: 0, col: 12 });
  return { ...all, news: c.endTurn() };
}

test('a Kraken comes up 3 hexes from the ark at once, seen even where nobody else sees the ark', () => {
  const { c, first } = egg();
  assert.ok(c.hidden);
  assert.deepEqual(
    [hexDistance(first, c.state.ark), first.guards, first.goal, c.isSeen(first)],
    [3, [['hive_kraken']], c.state.ark, true],
  );
});

test('the first Kraken comes up on the way to the black hole', () => {
  assert.ok(hexDistance(egg().first, { row: 4, col: 8 }) <= 3);
});

test('a campaign can be kept with a Kraken after it', () => {
  const { c } = egg();
  assert.ok(parseCampaign(JSON.stringify(c.state), c.rules, ships, upgrades));
});

test('a Kraken comes closer to the hidden ark each turn', () => {
  const { c, news, first, krakens } = eggTurn();
  assert.deepEqual(
    [news && news.chasers, news && news.caught, krakens().length, hexDistance(first, c.state.ark), c.isSeen(first)],
    [undefined, false, 1, 1, true],
  );
});

test('another Kraken comes up every second turn', () => {
  const { news, first, krakens } = eggTurns();
  assert.ok(news && news.chasers?.length === 1 && news.chasers[0] !== first.name);
  assert.equal(krakens().length, 2);
});

test('a Kraken that reaches the ark catches it', () => {
  const { c, first } = eggTurns();
  Object.assign(first, { row: 4, col: 4 });
  const news = c.endTurn();
  assert.deepEqual([news && news.caught, caughtBy(c)], [first.name, first]);
  assert.deepEqual(
    c.battle!.teamFleets[1].map((s) => s.id),
    ['hive_kraken'],
  );
});

test('a Kraken goes for where the ark is, not where it was', () => {
  const { c, krakens } = withEgg(),
    [k] = krakens();
  Object.assign(k, { row: 0, col: 2 });
  assert.equal(c.move({ row: 6, col: 2 }), true);
  assert.deepEqual(k.goal, c.state.ark);
});

/** A Kraken has caught the ark. */
function krakenBattle() {
  const at = withEgg(),
    [k] = at.krakens();
  Object.assign(k, { row: 4, col: 3 });
  assert.ok(at.c.endTurn());
  return at;
}

test('a Kraken that is beaten is gone, and the quest goes on', () => {
  const won = krakenBattle();
  won.c.settle([crews(won.c), [0]]);
  assert.deepEqual([won.krakens().length, won.c.state.quests!.length, won.c.scansOf('hive_kraken')!.has], [0, 1, 1]);
});

test('a Kraken that wins takes the egg', () => {
  const lost = krakenBattle(),
    came = lost.c.settle([crews(lost.c).map(() => 0), [5]]);
  assert.deepEqual(
    [came.quests, lost.c.state.quests, lost.krakens()],
    [[{ id: 'egg', how: 'failed', ship: 'hive_kraken' }], [], []],
  );
});

test('with nobody left on either side, the egg is still there', () => {
  const drawn = krakenBattle(),
    even = drawn.c.settle([crews(drawn.c).map(() => 0), [0]]);
  assert.deepEqual([even.quests, drawn.c.state.quests!.length, drawn.krakens()], [undefined, 1, []]);
});

test('two Krakens that reach an ark without ships at once take the egg, and there is no battle', () => {
  const empty = withEgg(),
    [k] = empty.krakens();
  Object.assign(k, { row: 4, col: 3 });
  empty.c.state.places.push({ ...structuredClone(k), row: 4, col: 1 });
  empty.c.state.fleet = [];
  const news = empty.c.endTurn();
  assert.ok(news && !news.caught);
  assert.deepEqual([news.came!.quests, empty.krakens()], [[{ id: 'egg', how: 'failed', ship: 'hive_kraken' }], []]);
});

test("the egg comes up only with a black hole near enough, and a Kraken that isn't after anything is refused", () => {
  const comes = (col: number, kind = 'black-hole', other = 12, card = EGG) => {
    const c = Campaign.start(
        { ...shipped, places: places('call'), quests: { ...shipped.quests, list: [card] } },
        ships,
        1,
        upgrades,
      ),
      call = callOf(c);
    Object.assign(c.state, {
      ark: { row: 4, col: 1 },
      terrain: [
        {
          kind,
          hexes: [
            { row: 4, col },
            { row: 4, col: other },
          ],
        },
      ],
    });
    Object.assign(call, { row: 4, col: 2 });
    c.move(call);
    return call.quest?.id;
  };
  assert.deepEqual([comes(10), comes(4), comes(11), comes(5, 'star')], ['egg', undefined, undefined, undefined]);
  assert.equal(comes(4, 'black-hole', 8), undefined, 'the other end is right there');
  assert.equal(
    comes(4, 'black-hole', 12, { ...EGG, steps: [{ text: '', go: { distance: [1, 2] } }, ...EGG.steps] }),
    'egg',
    'a later step may begin anywhere',
  );
  const { c } = withEgg(),
    parse = (quests: unknown) => parseCampaign(JSON.stringify({ ...c.state, quests }), c.rules, ships, upgrades);
  assert.ok(parse(c.state.quests));
  assert.equal(parse([]), null);
});

test('a Kraken never comes up in a storm, which it could not get out of', () => {
  // (All around the ark, but for one hex.)
  const around = hexesOf(shipped.map)
      .filter((h) => hexDistance(h, { row: 4, col: 2 }) === 3)
      .slice(1),
    { c, krakens } = withEgg([...HOLES, { kind: 'storm', hexes: around }]),
    [k] = krakens();
  assert.deepEqual([c.keepsOut(around[0]), c.keepsOut(k), wayOf(c, k).length > 0], [true, false, true]);
});

test('Krakens are seen as they move, have a name each, and tell the Dominion nothing', () => {
  const { c, krakens } = withEgg();
  c.endTurn();
  assert.equal(hexDistance(krakens()[0], c.state.ark), 1);
  assert.ok(!c.state.trail, "patrols don't learn from it where the ark is");
  for (let i = 0; i < 12; i++) {
    if (krakens().length === 3) c.state.places = [];
    for (const k of krakens()) Object.assign(k, { row: 0, col: 12 - krakens().indexOf(k) });
    c.state.seen = [];
    Object.assign(c.state.quests![0], { taken: c.state.turn - 1, until: c.state.turn + 2 }); // (another one comes)
    c.endTurn();
    assert.ok(c.isSeen(krakens()[0]));
    assert.equal(new Set(krakens().map((k) => k.name)).size, krakens().length);
  }
});

test('no more Krakens come while one has the ark, for another quest, or when there is nobody to come', () => {
  const { c, krakens } = withEgg(),
    [k] = krakens();
  Object.assign(k, { row: 0, col: 12 });
  c.endTurn();
  const still = structuredClone(c.state);
  Object.assign(k, { row: 4, col: 3 });
  const news = c.endTurn();
  assert.deepEqual([news && news.caught, news && news.chasers, krakens().length], [k.name, undefined, 1]);
  // Another quest is taken on in a turn that one is due in for the egg.
  const d = new Campaign(c.rules, ships, still, upgrades);
  d.state.turn++;
  d.state.places.push({
    ...d.state.ark,
    kind: 'call',
    name: 'Call',
    guards: [[]],
    held: false,
    quest: { id: 'smugglers-run' },
  });
  const came = d.act(0) as Outcome;
  assert.deepEqual([came.quests, came.chasers], [[{ id: 'smugglers-run', how: 'taken' }], undefined]);
  const [option] = shipped.places.find((p) => p.id === 'kraken')!.options,
    none = withEgg(HOLES, { kraken: { options: [{ ...option, guards: { ...option.guards, chance: 0 } }] } });
  assert.deepEqual([none.came.chasers, none.krakens()], [undefined, []]);
});

test('Krakens come every second turn from when the quest was taken on, also if a ship was lent for it or something held on to', () => {
  for (const turns of [1, 2, 3]) {
    const { c, q } = withEgg(HOLES, { egg: { turns: 9, steps: [{ text: '', lend: turns }, ...EGG.steps] } }),
      came: number[] = [];
    Object.assign(q, { at: { ...c.state.ark } });
    assert.ok(lend(c, q, c.state.fleet[0].id));
    for (let turn = 1; turn <= 6; turn++) {
      c.state.places = [];
      const news = c.endTurn();
      if (news && news.chasers) came.push(turn);
    }
    assert.deepEqual(came, [2, 4, 6], `lent for ${turns}`);
  }
  const { c } = withEgg(HOLES, { egg: { turns: 1, steps: [{ text: '', hold: 6 }] } }),
    came: number[] = [];
  for (let turn = 1; turn <= 5; turn++) {
    c.state.places = [];
    const news = c.endTurn();
    if (news && news.chasers) came.push(turn);
  }
  assert.deepEqual(came, [2, 4]);
});

test('every quest that ends in a turn is told, however it ends', () => {
  const { c, q, krakens } = withEgg(),
    [k] = krakens();
  Object.assign(k, { row: 4, col: 3 });
  c.state.places.push({ ...structuredClone(k), row: 4, col: 1, after: 'other' });
  c.state.quests!.push(
    { ...q, id: 'other' },
    { id: 'smugglers-run', step: 0, at: { row: 0, col: 0 }, until: c.state.turn },
  );
  c.state.fleet = [];
  assert.deepEqual(
    ended(c)!.quests!.map((n) => [n.id, n.how]),
    [
      ['smugglers-run', 'failed'],
      ['egg', 'failed'],
      ['other', 'failed'],
    ],
  );
  // It is taken on where it ends, or a storm brings that to the ark.
  const cloud = withEgg([...HOLES, { kind: 'nebula', hexes: [{ row: 4, col: 2 }] }], {
    egg: { steps: [{ text: '', go: { distance: [0, 8], terrain: 'nebula' } }] },
  });
  const came = ended(cloud.c)!;
  assert.deepEqual([came.quests, came.joined], [[{ id: 'egg', how: 'done' }], ['hive_kraken']]);
});

// ---------------------------------------------------------------- improbable cargo

const { oddities } = shipped.quests;
/** The improbable cargo is aboard. */
const cargo = () => on('improbable-cargo', { ship: 'golden_improbability' });
type Oddity = NonNullable<ReturnType<typeof oddityOf>>;
/** With the cargo, the ark has attacked the mine once for each odd rule. `each` looks at every battle. */
function oddBattles(each: (c: Campaign, next: Oddity) => void = () => {}) {
  const at = cargo(),
    { c } = at,
    seen: string[] = [];
  const mine = c.state.places.find((p) => p.kind === 'mine')!;
  c.state.ark = { row: mine.row, col: mine.col };
  for (let i = 0; i < oddities.length; i++) {
    const next = oddityOf(c)!;
    seen.push(next.name);
    Object.assign(c.state, { acted: false });
    assert.equal(c.act(0), 'battle');
    each(c, next);
    c.state.battle = null;
  }
  return { ...at, seen };
}
/** Then the places were gone, and two turns passed. */
function oddBattlesOver() {
  const all = oddBattles(),
    { c } = all;
  c.state.places = [];
  ended(c);
  ended(c);
  return all;
}

test('improbable cargo: there is nothing to do for it anywhere', () => {
  const { c, q } = cargo();
  assert.deepEqual([questsHere(c), hasSpot(q)], [[], false]);
});

test('improbable cargo: a battle has the odd rule that was foretold', () => {
  oddBattles((c, next) => assert.equal(oddityOf(c), next));
});

test('improbable cargo: an odd rule holds for both sides', () => {
  const plain = (id: string) => shipById(ships, id);
  oddBattles((c, { multiply = {}, setting, name }) => {
    for (const fleet of c.battle!.teamFleets)
      for (const s of fleet) {
        assert.deepEqual(
          [s.thrust, s.energy.regenPerSecond, s.crew],
          [
            plain(s.id).thrust * (multiply.thrust ?? 1),
            plain(s.id).energy.regenPerSecond * (multiply.regen ?? 1),
            plain(s.id).crew,
          ],
          name,
        );
      }
    if (setting) assert.deepEqual({ ...c.battle!.setting, ...setting }, c.battle!.setting);
  });
});

test('improbable cargo: a campaign can be kept during an odd battle', () => {
  oddBattles((c) => assert.ok(parseCampaign(JSON.stringify(c.state), c.rules, ships, upgrades)));
});

test('improbable cargo: each battle has a different odd rule', () => {
  assert.deepEqual(oddBattles().seen.sort(), oddities.map((o) => o.name).sort());
});

test('improbable cargo: after those battles there is still nothing to do for it', () => {
  assert.deepEqual(questsHere(oddBattles().c), []);
});

test('improbable cargo: held for 3 turns, it pays off, and the odd rules are over', () => {
  const { c, q } = oddBattlesOver();
  assert.equal(q.held, c.state.turn + 1);
  assert.deepEqual(ended(c), {
    ...nothing(),
    metal: 45,
    blueprints: ['golden_improbability'],
    quests: [{ id: 'improbable-cargo', how: 'done' }],
  });
  assert.equal(oddityOf(c), null);
});

/** A campaign that has paid to enter the tournament. */
function entered() {
  const at = on('tournament'),
    { c, q } = at,
    parse = () => parseCampaign(JSON.stringify(c.state), c.rules, ships, upgrades);
  assert.equal(giveFor(c, q), null);
  return { ...at, parse };
}
/** Fly the next round, and come out of it with this much crew. */
function round({ c, q }: ReturnType<typeof on>, crew: number, theirs = 0): Outcome {
  assert.equal(c.fightFor(q), true);
  return c.settle([[crew], [theirs]], 1);
}

/** The tournament was taken on. `metal`: what it asks for. */
function joining() {
  const at = on('tournament'),
    { metal } = stepOf(at.c, at.q).give! as { metal: number };
  return { ...at, metal };
}
/** The player has 5 metal more than it asks for. */
function canPay() {
  const at = joining();
  Object.assign(at.c.state, { metal: at.metal + 5, crew: 7 });
  delete at.c.state.busy; // (which taking it on was)
  return at;
}

test('every challenger that the tournament names fits one of its duels', () => {
  const { guards, rounds } = shipped.quests.list
    .find((quest) => quest.id === 'tournament')!
    .steps.find((step) => step.fight)!.fight!;
  const ranges = [guards.score, ...rounds!.map((round) => round.score!)];
  const left = guards.from!.filter(
    (id) =>
      !ranges.some(([least, most]) => {
        const { score } = shipById(ships, id);
        return score >= least && score <= most;
      }),
  );
  assert.deepEqual(left, []);
});

test("the tournament takes nothing from those who haven't the metal", () => {
  const { c, q, metal } = joining();
  c.state.metal = metal - 1;
  assert.equal(giveFor(c, q), null);
  assert.deepEqual([c.state.metal, q.step], [metal - 1, 0]);
});

test("the tournament can't be paid from afar", () => {
  const { c, q } = canPay(),
    from = c.state.ark;
  c.state.ark = { row: from.row, col: from.col - 1 };
  giveFor(c, q);
  assert.equal(q.step, 0);
});

test("paying for the tournament takes its metal, and is the ark's business of the turn", () => {
  const { c, q } = canPay();
  giveFor(c, q);
  assert.deepEqual([c.state.metal, c.state.crew, q.step, c.state.acted, c.state.busy], [5, 7, 1, false, true]);
});

test('the tournament takes its metal only once', () => {
  const { c, q } = canPay();
  giveFor(c, q);
  assert.equal(giveFor(c, q), null);
  assert.equal(c.state.metal, 5);
});

test('a step can take crew too, and be the last', () => {
  const { c, q } = onCard({
    steps: [{ ...step, give: { name: 'Send them', metal: 0, crew: 5 } }],
    gives: { metal: 9 },
  });
  c.state.crew = 4;
  assert.equal(giveFor(c, q), null);
  Object.assign(c.state, { crew: 6, metal: 0 });
  assert.deepEqual(giveFor(c, q)!.quests, [{ id: 'own', how: 'done' }]);
  assert.deepEqual([c.state.crew, c.state.metal, c.state.quests], [1, 9, []]);
});

/** The first duel of the tournament was won with 6 crew left. `first` and `others`: the fleet before. */
function oneDuelWon() {
  const at = entered(),
    [first, ...others] = structuredClone(at.c.state.fleet),
    foes = [at.q.guards![0]],
    came = round(at, 6);
  foes.push(at.q.guards![0]);
  return { ...at, first, others, foes, came };
}
/** The second duel has begun. */
function secondDuel() {
  const all = oneDuelWon();
  assert.equal(all.c.fightFor(all.q), true, 'in the same turn');
  return all;
}
/** It was won with 4 crew left, and then the third with 1. `came`: what the third brought. */
function tournamentWon() {
  const all = secondDuel(),
    { c, q, foes } = all;
  c.settle([[4], [0]], 1);
  foes.push(q.guards![0]);
  return { ...all, came: round(all, 1) };
}

test('tournament: a won duel counts towards the three', () => {
  assert.deepEqual(oneDuelWon().came.quests, [{ id: 'tournament', how: 'next', rounds: { won: 1, of: 3 } }]);
});

test('tournament: the ship that flies keeps the crew it has left, and no other flies', () => {
  const { c, q, first, others } = oneDuelWon();
  assert.deepEqual(
    [c.state.fleet, q.entered],
    [others, { ...first, crew: 6, wins: 1 }],
    'nobody can mend it, and no other flies',
  );
});

test('tournament: a campaign can be kept between two duels', () => {
  const { c, parse } = oneDuelWon();
  assert.deepEqual(parse()!.state, c.state);
});

test('tournament: the next duel is in the same turn, for the same ship with the crew it has left', () => {
  const { c, first, foes, parse } = secondDuel();
  assert.ok(parse(), 'also during a battle');
  assert.deepEqual(
    c.battle!.teamFleets.map((f) => f.map((s) => [s.id, s.aboard])),
    [[[first.id, 6]], [[foes[1], undefined]]],
  );
});

test('tournament: the second duel is against an easy challenger, with no help from the ark', () => {
  const { c } = secondDuel();
  assert.deepEqual(
    [c.battle!.seats.map((s) => s.skill), c.battle!.help, foeName(c)],
    [['normal', 'easy'], undefined, 'Challenger'],
  );
});

test('tournament: each of the three rounds draws a foe of its own strength', () => {
  const { foes } = tournamentWon(),
    fight = shipped.quests.list.find((one) => one.id === 'tournament')!.steps.find((one) => one.fight)!.fight!;
  const bands = [fight.guards, ...fight.rounds!].map((r) => r.score);
  assert.equal(foes.length, 3);
  assert.ok(
    foes.every((id, i) => {
      const { score } = shipById(ships, id);
      return score >= bands[i][0] && score <= bands[i][1];
    }),
  );
});

test('tournament: winning all three duels gives a mod for the ark', () => {
  const { c, came } = tournamentWon();
  assert.deepEqual([came.quests, came.mods, came.won], [[{ id: 'tournament', how: 'done' }], true, true]);
  assert.equal(modChoices(c).length, 3);
});

test('tournament: then the ship is back with the fleet, with the crew it had left', () => {
  const { c, first, others } = tournamentWon();
  assert.deepEqual(
    [c.state.quests, c.state.fleet.map((s) => [s.id, s.crew])],
    [[], [[first.id, 1], ...others.map((s) => [s.id, s.crew])]],
  );
});

test('between two duels the player can walk away with the ship, but not from the first, nor from afar', () => {
  const at = entered(),
    { c, q } = at,
    n = c.state.fleet.length,
    offers = c.state.modOffers?.length;
  assert.equal(walkAway(c, q), null, 'nobody has flown yet');
  round(at, 2);
  delete c.state.busy;
  const { ark } = c.state;
  c.state.ark = { row: ark.row, col: ark.col - 1 };
  assert.equal(walkAway(c, q), null);
  c.state.ark = ark;
  assert.deepEqual(walkAway(c, q)!.quests, [{ id: 'tournament', how: 'left', back: 'iron_swarm' }]);
  assert.deepEqual(
    [c.state.quests, c.state.fleet.length, c.state.fleet[0].crew, c.state.modOffers?.length, c.state.busy],
    [[], n, 2, offers, true],
    'the first of the fleet again',
  );
});

test('a duel that is lost, or that neither ship survives, is the end of the tournament', () => {
  for (const [ours, theirs] of [
    [0, 3],
    [0, 0],
  ]) {
    const at = entered(),
      { c } = at,
      n = c.state.fleet.length;
    round(at, 5);
    const came = round(at, ours, theirs);
    assert.deepEqual(
      [came.quests, came.lost, came.won],
      [[{ id: 'tournament', how: 'failed' }], ['iron_swarm'], undefined],
    );
    assert.deepEqual([c.state.quests, c.state.fleet.length], [[], n - 1]);
  }
});

test('leaving a duel through the gate ends the tournament, but the ship is saved', () => {
  const at = entered(),
    { c } = at,
    n = c.state.fleet.length;
  round(at, 5);
  const came = round(at, 4, 3);
  assert.deepEqual(
    [came.quests, came.lost, c.state.quests, c.state.fleet.length],
    [[{ id: 'tournament', how: 'failed' }], [], [], n],
  );
  assert.equal(c.state.fleet.find((s) => s.id === 'iron_swarm')!.crew, 4);
});

test('the last ship can enter, and is back when the time is up', () => {
  const at = entered(),
    { c, q, parse } = at;
  c.state.fleet = [c.state.fleet[0]];
  round(at, 5);
  assert.deepEqual(c.state.fleet, []);
  assert.ok(parse());
  round(at, 4);
  c.state.places = c.state.places.filter((p) => !c.kindOf(p).moves);
  c.state.turn = q.until;
  assert.deepEqual((c.endTurn() as { came?: Outcome }).came!.quests, [
    { id: 'tournament', how: 'failed', back: 'iron_swarm' },
  ]);
  assert.deepEqual([c.state.quests, crews(c)], [[], [4]]);
});

test("a ship that is back because the time is up doesn't take the lead", () => {
  const at = entered(),
    { c, q } = at;
  round(at, 3);
  c.state.places = c.state.places.filter((p) => !c.kindOf(p).moves);
  c.state.turn = q.until;
  c.endTurn();
  assert.deepEqual(
    c.state.fleet.map((s) => s.id),
    ['chrome_raider', 'starwing_brawler', 'iron_swarm'],
  );
});

test('nobody mends the ship between two duels, but an ace can choose its perk', () => {
  const at = entered(),
    { c, q } = at,
    state = c.state;
  Object.assign(state.fleet[0], { wins: c.winsForAce - 1 });
  round(at, 3);
  const [bunks] = c.newAce!.perks,
    full = c.builtAs(q.entered!).crew;
  assert.equal(c.newAce!.ship, q.entered);
  assert.ok(c.choosePerk(bunks.id));
  assert.equal(q.entered!.perk, bunks.id);
  state.offers = [['bunks', 'armor']];
  c.improve('iron_swarm', 'bunks');
  assert.deepEqual([state.improved, q.entered!.crew], [{ iron_swarm: ['bunks'] }, 3]);
  assert.ok(c.builtAs(q.entered!).crew > full);
});

test('nobody pays to enter without a ship, and a call whose prize is gone is for something else', () => {
  const { c, q } = on('tournament'),
    [ship] = c.state.fleet;
  c.state.fleet = [];
  const { metal } = c.state;
  giveFor(c, q);
  assert.deepEqual([q.step, c.state.metal], [0, metal]);
  c.state.fleet = [ship];
  giveFor(c, q);
  assert.equal(q.step, 1);
  const other = start(),
    call = callOf(other);
  call.quest = { id: 'tournament' };
  Object.assign(other.state, { mods: ALL_MODS, ark: { row: call.row, col: call.col - 1 }, moved: 0 });
  other.move(call);
  assert.ok(call.quest!.id !== 'tournament');
});

const duelFight = () => ({
  name: 'Fly',
  fly: 'first' as const,
  guards: { ...guards, skill: 'easy' as const, score: [0, 99] as [number, number], from: ships.map((s) => s.id) },
  rounds: [{ score: [0, 99] as [number, number], skill: 'hard' as const }],
});
/** A duel of two rounds has begun, on a card that holds on for 2 turns after it. `before`: the first round's foe. */
function twoRounds() {
  const at = onCard({
      steps: [
        { ...step, fight: duelFight() },
        { ...step, hold: 2 },
      ],
      gives: { metal: 1 },
    }),
    [before] = at.q.guards!;
  assert.equal(at.c.fightFor(at.q), true);
  return { ...at, before };
}
/** The first round was won, and the second has begun. */
function secondRound() {
  const all = twoRounds(),
    { c, q } = all;
  c.settle([[5], q.guards!.map(() => 0)], 1);
  assert.equal(c.fightFor(q), true);
  return all;
}

test('a duel is against the Dominion unless the card says who', () => {
  const { c, q } = twoRounds();
  assert.deepEqual([c.battle!.seats[1].skill, foeName(c)], ['easy', true]);
  stepOf(c, q).fight!.foe = '';
  assert.equal(foeName(c), true);
});

test('each round of a duel has a skill of its own, and draws its foe anew', () => {
  const { c, q, before } = secondRound();
  assert.notEqual(q.guards![0], before);
  assert.equal(c.battle!.seats[1].skill, 'hard');
});

test('a step can follow the last round of a duel', () => {
  const { c, q, parse } = secondRound();
  c.settle([[5], q.guards!.map(() => 0)], 1);
  assert.deepEqual([q.step, q.won], [1, undefined]);
  assert.ok(parse());
});

for (const [fly, id] of [
  ['first', 'own'],
  [undefined, undefined],
] as const) {
  test(`a quest with rounds ${id ? 'comes up if the first ship flies them' : "doesn't come up unless the first ship flies them"}`, () => {
    const other = start([
        {
          ...shipped.quests.list[0],
          id: 'own',
          ship: undefined,
          gives: {},
          steps: [{ ...step, fight: { ...duelFight(), fly } }],
        },
      ]),
      call = callOf(other);
    Object.assign(other.state, { ark: { row: call.row, col: call.col - 1 }, moved: 0 });
    other.move(call);
    assert.equal(call.quest?.id, id);
  });
}

/** A campaign that is after the ghost signal, on a map with nothing else on it. */
function tracking(seed = 1) {
  const c = start(undefined, seed, ['call', 'mine', 'patrol']),
    call = callOf(c);
  c.state.ark = c.state.from = { row: call.row, col: call.col };
  call.quest = { id: 'ghost-signal' };
  c.act(0);
  Object.assign(c.state, { places: [], noticed: [] });
  const [q] = c.state.quests!;
  /** Put the ark somewhere, at the start of a turn. */
  const at = (h: { row: number; col: number }) => {
    c.state.ark = c.state.from = { row: h.row, col: h.col };
    Object.assign(c.state, { moved: 0, acted: false });
  };
  return { c, q, at, parse: () => parseCampaign(JSON.stringify(c.state), c.rules, ships, upgrades) };
}
const has = (list: readonly { row: number; col: number }[], h: { row: number; col: number }) =>
  list.some((one) => sameHex(one, h));

/** `each` looks at the signal just taken on, in campaigns of several seeds. */
function eachSignal(each: (all: ReturnType<typeof tracking>) => void): void {
  for (let seed = 1; seed < 9; seed++) each(tracking(seed));
}
const awayOf = ({ c, q }: ReturnType<typeof tracking>) => hexDistance(c.state.ark, q.signal!);

test('ghost signal: the signal is as far off as the card says', () => {
  eachSignal((all) => {
    const [least, most] = stepOf(all.c, all.q).track!.distance,
      away = awayOf(all);
    assert.ok(away >= least && away <= most);
  });
});

test('ghost signal: the first reading comes with the quest', () => {
  eachSignal((all) =>
    assert.deepEqual([all.q.readings, all.q.tried], [[{ ...all.c.state.ark, away: awayOf(all) }], []]),
  );
});

test('ghost signal: a reading leaves the hexes that are as far away as the signal', () => {
  eachSignal((all) => {
    const { c, q } = all,
      { ark } = c.state;
    assert.deepEqual(
      couldBe(c, q),
      hexesOf(c.rules.map).filter((h) => hexDistance(h, ark) === awayOf(all) && !sameHex(h, c.state.flagship)),
    );
    assert.ok(has(couldBe(c, q), q.signal!));
  });
});

test('ghost signal: there is nothing new to hear from the same hex', () => {
  eachSignal(({ c, q }) => assert.deepEqual([canHear(c), takeReading(c, q)], [[], null]));
});

test('ghost signal: the readings are kept with the campaign', () => {
  eachSignal(({ c, parse }) => assert.deepEqual(parse()!.state, c.state));
});

test("a reading takes the ark's work, and only one that can tell more is offered", () => {
  const { c, q, at } = tracking(),
    before = couldBe(c, q),
    ark = { ...c.state.ark };
  const other = hexesOf(c.rules.map).find((h) => hexDistance(h, ark) === 2 && !has(before, h))!;
  at(other);
  c.state.acted = true;
  assert.equal(takeReading(c, q), null, 'not after other work');
  c.state.acted = false;
  const came = takeReading(c, q)!,
    after = couldBe(c, q);
  assert.deepEqual(came.quests, [
    { id: q.id, how: 'next', heard: { away: hexDistance(other, q.signal!), left: after.length } },
  ]);
  assert.ok(c.state.acted && after.length < before.length && has(after, q.signal!));
  assert.ok(
    after.every((h) => has(before, h) && hexDistance(h, other) === hexDistance(other, q.signal!)),
    'where both agree',
  );
  q.readings = hexesOf(c.rules.map)
    .filter((h) => !sameHex(h, q.signal!))
    .map((h) => ({ ...h, away: hexDistance(h, q.signal!) }));
  at(ark);
  assert.deepEqual([couldBe(c, q), canHear(c)], [[q.signal], []], 'nothing more to tell');
});

test('what the ark has seen where a signal could come from leaves that hex out, but not ships that move there', () => {
  const { c, q, at } = tracking(),
    [one, two, three, four] = couldBe(c, q).filter((h) => !sameHex(h, q.signal!)),
    index = (h: typeof one) => h.row * c.rules.map.width + h.col;
  const kind = (id: string) => ({
    kind: id,
    name: 'X',
    held: false,
    guards: c.rules.places.find((p) => p.id === id)!.options.map(() => []),
  });
  c.state.places = [
    { ...one, ...kind('mine') },
    { ...two, ...kind('mine') },
  ];
  c.state.noticed = [0];
  c.state.terrain = [{ kind: c.rules.terrain.find((t) => t.blocks && !t.drifts)!.id, hexes: [three, four] }];
  c.state.seen = c.state.seen.filter((i) => ![one, two, three, four].map(index).includes(i));
  c.state.seen.push(index(three));
  assert.deepEqual(
    [one, two, three, four].map((h) => has(couldBe(c, q), h)),
    [false, true, false, true],
    "the player can't know of the others",
  );
  c.state.seen.push(index(one));
  c.state.places = [{ ...one, kind: 'patrol', name: 'X', held: false, guards: [[]] }];
  assert.ok(has(couldBe(c, q), one));
  c.state.places = [];
  at(one);
  arrive(c);
  assert.ok(!has(couldBe(c, q), one), 'nor where the ark has been');
  arrive(c);
  assert.equal(q.tried!.length, 1);
});

test('the ghost signal is found by going there, whether the player knew or not, and gives a rare improvement', () => {
  const { c, q, at } = tracking(),
    to = q.signal!,
    side = hexesOf(c.rules.map).find((h) => hexDistance(h, to) === 1)!;
  assert.deepEqual([hasSpot(q), questsHere(c), sameHex(q.at, to)], [false, [], false], 'no mark on the map');
  assert.ok(has(couldBe(c, q), lookAt(c, q)));
  at(side);
  const came = c.move(to) as Outcome;
  assert.deepEqual([came.quests, came.offer, c.state.quests], [[{ id: 'ghost-signal', how: 'done' }], true, []]);
  assert.ok(
    c.choices.length && c.choices.every((one) => one.signature || c.rules.blueprints.rare.includes(one.id)),
    "a ship's signature is as rare",
  );
});

test('a signal can be a step before others, and a kept one that could not be is refused', () => {
  const { c, q, parse } = onCard({
      steps: [
        { ...step, track: { distance: [2, 3] } },
        { ...step, hold: 2 },
      ],
      gives: { metal: 1 },
    }),
    good = structuredClone(q);
  assert.ok(parse());
  for (const bad of [
    { signal: undefined },
    { readings: [] },
    { readings: undefined },
    { tried: undefined },
    { tried: [{ row: -1, col: 0 }] },
    { signal: { row: 99, col: 0 } },
    { readings: [{ ...good.readings![0], away: 9 }] },
  ]) {
    Object.assign(q, structuredClone(good), bad);
    assert.equal(parse(), null, JSON.stringify(bad));
  }
  Object.assign(q, good);
  c.state.ark = { ...q.signal! };
  arrive(c);
  assert.deepEqual(
    [q.step, q.signal, q.readings, q.tried, q.held !== undefined],
    [1, undefined, undefined, undefined, true],
  );
  assert.ok(parse());
  q.signal = { row: 1, col: 1 };
  assert.equal(parse(), null);
});

test('what is looked at for a signal is the nearest hex it could come from, which gives nothing away', () => {
  let elsewhere = 0;
  for (let seed = 1; seed < 9; seed++) {
    const { c, q, at } = tracking(seed);
    at({ row: 1, col: 6 });
    const far = (h: { row: number; col: number }) => hexDistance(h, c.state.ark),
      seen = lookAt(c, q);
    assert.equal(far(seen), Math.min(...couldBe(c, q).map(far)));
    if (!sameHex(seen, q.signal!)) elsewhere++;
  }
  assert.ok(elsewhere > 0);
});

test("a signal still can't come from the flagship's home once that has left it", () => {
  const { c, q } = tracking(),
    [one, two] = couldBe(c, q).filter((h) => !sameHex(h, q.signal!));
  Object.assign(c.state, { flagship: { ...one }, terrain: [], alarm: c.rules.alarm.max });
  const before = couldBe(c, q);
  assert.ok(!has(before, one));
  c.endTurn();
  assert.deepEqual(couldBe(c, q), before);
  c.state.flagship = { ...two };
  assert.deepEqual(couldBe(c, q), before, 'where it is now tells nothing');
});

/** Put the flagship beside the ark, where it catches it at the end of the turn. */
function flagshipNear(c: Campaign): void {
  const { row, col } = c.state.ark;
  Object.assign(c.state, {
    places: [],
    noticed: [],
    terrain: [],
    alarm: c.rules.alarm.max,
    flagship: { row, col: col + 1 },
    hunt: { goal: { row, col } },
  });
}
/** The flagship has caught the ark while its only ship was away at the tournament. */
function caughtWithoutShips() {
  const at = entered(),
    { c } = at;
  c.state.fleet = [c.state.fleet[0]];
  round(at, 5);
  assert.deepEqual(c.state.fleet, []);
  flagshipNear(c);
  return { ...at, news: c.endTurn() as { caught: unknown; came?: Outcome } };
}
/** The flagship is about to catch an ark that has a ship away on the trojan freighter. */
function shipStillAway() {
  const { c, q } = on('trojan-freighter');
  lend(c, q, 'chrome_raider');
  flagshipNear(c);
  return c;
}
/** The flagship catches the ark, and every ship that is there is lost. */
const lostBattle = (c: Campaign) => {
  c.endTurn();
  return c.settle([c.state.fleet.map(() => 0), c.battle!.teamFleets[1].map(() => 9)]);
};

test('the last ship is back from a quest when the flagship catches the ark', () => {
  const { c, news } = caughtWithoutShips();
  assert.deepEqual(
    [news.caught, news.came!.quests, crews(c)],
    ['flagship', [{ id: 'tournament', how: 'off', back: 'iron_swarm' }], [5]],
  );
});

test('the player reads that the flagship has called the quest off, and the ship is back', () => {
  const says = outcomeText(
    caughtWithoutShips().news.came!,
    (id) => ships.find((s) => s.id === id),
    shipped.quests.list,
  );
  assert.ok(says.endsWith(': called off, as the flagship is here. The Iron Swarm is back.'), says);
});

test('a campaign can be kept after the flagship has called a quest off', () => {
  assert.ok(caughtWithoutShips().parse());
});

test("the campaign isn't lost while a ship is still away", () => {
  const c = shipStillAway();
  lostBattle(c);
  assert.deepEqual([c.state.over, c.state.fleet], [null, []]);
});

test('the campaign is lost once that ship is lost too', () => {
  const c = shipStillAway();
  lostBattle(c);
  flagshipNear(c);
  lostBattle(c);
  assert.equal(c.state.over, 'lost');
});

test("a signal can't come from the flagship, or a place that is uncovered, but from a nebula", () => {
  const { c, q } = tracking(),
    [one, two, three] = couldBe(c, q).filter((h) => !sameHex(h, q.signal!));
  c.state.flagship = one;
  c.state.places = [
    {
      ...two,
      kind: 'mine',
      name: 'X',
      held: false,
      guards: c.rules.places.find((p) => p.id === 'mine')!.options.map(() => []),
    },
  ];
  c.state.terrain = [{ kind: c.rules.terrain.find((t) => t.look === 'nebula')!.id, hexes: [three] }];
  for (const h of [two, three]) c.uncover(h);
  assert.equal(c.isNoticed(c.state.places[0]), false);
  assert.deepEqual(
    [one, two, three].map((h) => has(couldBe(c, q), h)),
    [false, false, true],
  );
});

test('no reading while a battle is on', () => {
  const { c, q, at } = tracking(),
    ark = { ...c.state.ark };
  at(
    hexesOf(c.rules.map).find(
      (h) =>
        hexDistance(h, ark) === 2 &&
        !has(couldBe(c, q), h) &&
        new Set(couldBe(c, q).map((one) => hexDistance(one, h))).size > 1,
    )!,
  );
  assert.deepEqual(canHear(c), [q]);
  c.state.battle = 'flagship';
  assert.deepEqual(canHear(c), []);
});

test('the step after a signal is where it was found', () => {
  const { c, q } = onCard({
      steps: [
        { ...step, track: { distance: [2, 3] } },
        { ...step, give: { name: 'Pay', metal: 1, crew: 0 } },
      ],
      gives: { crew: 1 },
    }),
    to = q.signal!;
  c.state.ark = { ...to };
  arrive(c);
  assert.deepEqual([q.step, q.at, questsHere(c)], [1, to, [q]]);
});

test('no other quest is drawn on a hidden signal', () => {
  for (let seed = 1; seed < 30; seed++) {
    const { c, q } = tracking(seed),
      free = c.freeHexes.filter((h) => !sameHex(h, c.state.ark) && !sameHex(h, q.signal!));
    // (All other hexes are taken.)
    c.state.places = free.slice(1).map((h) => ({
      ...h,
      kind: 'mine',
      name: 'X',
      held: false,
      guards: c.rules.places.find((p) => p.id === 'mine')!.options.map(() => []),
    }));
    takeOn(c, { id: 'smugglers-run' }, c.state.ark);
    assert.deepEqual(c.state.quests![1].at, { row: free[0].row, col: free[0].col });
  }
});

test('a quest that ends where another does is paid once, though the first gives a mod', () => {
  for (const steps of [
    [{ ...step, go: { distance: [2, 3] as [number, number] } }],
    [
      { ...step, go: { distance: [2, 3] as [number, number] } },
      { ...step, hold: 3 },
    ],
  ]) {
    const other: CampaignQuest = {
      ...shipped.quests.list[0],
      id: 'other',
      ship: undefined,
      steps,
      gives: { metal: 100 },
    };
    const card: CampaignQuest = {
        ...other,
        id: 'own',
        steps: [{ ...step, go: { distance: [2, 3] } }],
        gives: { mods: 1 },
      },
      c = start([card, other]);
    for (const { id } of [card, other]) takeOn(c, { id }, c.state.ark);
    const [one, two] = c.state.quests!;
    c.state.ark = { ...one.at };
    two.at = { ...one.at };
    const came = arrive(c)!;
    assert.ok(came.mods);
    assert.deepEqual(
      [came.metal, came.quests!.filter((q) => q.id === 'other').length, c.state.quests!.length],
      steps.length > 1 ? [0, 0, 1] : [100, 1, 0],
    );
  }
});

test('nobody calls about the ghost signal when no blueprint has room for an improvement', () => {
  const comes = (room: number) => {
    const c = start([shipped.quests.list.find((q) => q.id === 'ghost-signal')!]),
      call = callOf(c);
    shipped.blueprints.room = room;
    Object.assign(c.state, { ark: { row: call.row, col: call.col - 1 }, moved: 0 });
    c.move(call);
    return call.quest;
  };
  const { room } = shipped.blueprints;
  try {
    assert.deepEqual([!!comes(room), !!comes(0)], [true, false]);
  } finally {
    shipped.blueprints.room = room;
  }
});

test('ships that are after the ark for a signal come from the way it could be', () => {
  const chased = shipped.quests.list.find((q) => q.chased)!.chased!,
    { c, q } = onCard({ steps: [{ ...step, track: { distance: [4, 6] } }], chased, gives: { metal: 1 } }, {}, [
      'call',
      'mine',
      chased.by,
    ]);
  c.state.places = [];
  c.state.noticed = [];
  c.state.terrain = [];
  c.state.ark = { row: 4, col: 6 };
  const free = c.freeHexes.filter((h) => !c.keepsOut(h));
  sendChasers(c, 'own');
  const [chaser] = c.state.places,
    near = lookAt(c, q),
    ring = free.filter((h) => hexDistance(h, c.state.ark) === hexDistance(chaser, c.state.ark));
  assert.equal(hexDistance(chaser, near), Math.min(...ring.map((h) => hexDistance(h, near))));
});

test('a round with nobody to beat is won at once, and the ship is home after the last', () => {
  const { c, q } = onCard({
      steps: [
        {
          ...step,
          fight: {
            name: 'Fly',
            fly: 'first',
            guards: { ...guards, chance: 0 },
            rounds: [{ score: [0, 99], skill: 'easy' }],
          },
        },
      ],
      gives: { metal: 1 },
    }),
    before = structuredClone(c.state.fleet);
  assert.deepEqual((c.fightFor(q) as Outcome).quests![0].rounds, { won: 1, of: 2 });
  assert.deepEqual((c.fightFor(q) as Outcome).quests, [{ id: 'own', how: 'done' }]);
  assert.deepEqual(c.state.fleet, before);
});

test('a kept tournament that could not be is refused, and nobody calls for one who has every rare part', () => {
  const at = entered(),
    { q, parse } = at;
  round(at, 5);
  const good = structuredClone(q);
  for (const bad of [
    { won: 0 },
    { won: 3 },
    { won: undefined },
    { entered: { id: 'nobody', crew: 3 } },
    { entered: { id: 'iron_swarm', crew: 0 } },
    { entered: { id: 'iron_swarm', crew: 3, perk: 'nonsense' } },
  ]) {
    Object.assign(q, structuredClone(good), bad);
    assert.equal(parse(), null, JSON.stringify(bad));
  }
  Object.assign(q, good);
  assert.ok(parse());
  const comes = (mods: FittedMod[]) => {
    const other = start([shipped.quests.list.find((one) => one.id === 'tournament')!]),
      call = callOf(other);
    Object.assign(other.state, { mods, ark: { row: call.row, col: call.col - 1 }, moved: 0 });
    other.move(call);
    return call.quest?.id;
  };
  assert.deepEqual([comes(ALL_MODS.slice(1)), comes(ALL_MODS)], ['tournament', undefined]);
});

/** A quest of 2 turns that holds on for 4 first, and then asks for a choice. */
const holding = () =>
  onCard({
    turns: 2,
    steps: [
      { ...step, hold: 4 },
      { ...step, choose: [{ name: 'Yes', text: '', gives: { metal: 1 } }] },
    ],
  });
/** It was held on to until the next step came. */
function heldOn() {
  const at = holding(),
    { c } = at;
  Object.assign(c.state, { places: [], noticed: [] });
  for (let i = 0; i < 3; i++) assert.equal(ended(c), undefined);
  assert.deepEqual(ended(c), { ...nothing(), quests: [{ id: 'own', how: 'next' }] });
  return at;
}

test('only cards that say so make battles odd', () => {
  assert.equal(oddityOf(holding().c), null);
});

test("a kept campaign that holds on to a quest until a turn that can't be is refused", () => {
  const { q, parse } = holding();
  q.held = -1;
  assert.equal(parse(), null);
});

test('once a quest was held on to, the next step has nothing to hold, and can be seen to', () => {
  const { c, q, parse } = heldOn();
  assert.ok(parse());
  assert.deepEqual([q.held, questsHere(c)], [undefined, [q]]);
});

test('the step after holding on has turns of its own', () => {
  const { c, parse } = heldOn();
  assert.deepEqual([ended(c), ended(c)], [undefined, undefined], 'its 2 turns');
  assert.ok(parse());
  assert.equal(ended(c)!.quests![0].how, 'failed');
});

test('a kept campaign that holds on at a step with nothing to hold is refused', () => {
  const { c, q, parse } = heldOn();
  ended(c);
  ended(c);
  q.held = 3;
  assert.equal(parse(), null);
});

/** A campaign with something odd aboard for 3 turns, whose next battle has this rule. */
function oddly(name: string, seed = 1) {
  const card: CampaignQuest = {
    ...shipped.quests.list.find((q) => q.id === 'improbable-cargo')!,
    ship: undefined,
    gives: { metal: 1 },
  };
  const c = Campaign.start(
      {
        ...shipped,
        terrain: shipped.terrain.map((one) => ({ ...one, count: 0 })),
        places: places('call', 'mine', 'patrol'),
        quests: { ...shipped.quests, list: [card] },
      },
      ships,
      seed,
      upgrades,
    ),
    call = callOf(c);
  const patrol = c.state.places.find((p) => p.kind === 'patrol')!,
    mine = c.state.places.find((p) => p.kind === 'mine')!;
  c.state.ark = c.state.from = { row: call.row, col: call.col };
  call.quest = { id: card.id };
  assert.ok(c.act(0));
  while (oddityOf(c)!.name !== name) c.state.battles++;
  return { c, patrol, mine };
}

/** A patrol has caught the ark on the last turn of the cargo. `next`: the odd rule that was foretold. */
function caughtOnLastTurn() {
  const { c, patrol } = oddly('Slippery space');
  Object.assign(c.state, { places: [], noticed: [] });
  ended(c);
  ended(c);
  const { row, col } = c.state.ark,
    next = oddityOf(c)!;
  c.state.places = [{ ...patrol, row, col: col ? col - 1 : col + 1, goal: { row, col } }];
  const news = c.endTurn();
  const parse = (over = {}) => parseCampaign(JSON.stringify({ ...c.state, ...over }), c.rules, ships, upgrades);
  return { c, next, news, parse };
}

test('an odd quest is done on its last turn, though a patrol catches the ark', () => {
  const { c, next, news } = caughtOnLastTurn();
  assert.ok(news && news.caught && news.came!.quests![0].how === 'done');
  assert.deepEqual([c.state.quests, oddityOf(c)], [[], next]);
});

test('the battle that ends the last turn of an odd quest still has the rule that was foretold', () => {
  const fliers = caughtOnLastTurn().c.battle!.teamFleets.flat();
  assert.ok(fliers.length);
  for (const s of fliers) assert.equal(s.thrust, shipById(ships, s.id).thrust * 2);
});

test('that odd battle is kept with the campaign', () => {
  const { c, parse } = caughtOnLastTurn();
  assert.deepEqual(parse()!.battle, c.battle);
  assert.equal(parse({ odd: 'very' }), null);
});

test('the battle after the last odd one has no odd rule', () => {
  const { c } = caughtOnLastTurn();
  c.settle([crews(c), c.battle!.teamFleets[1].map(() => 0)]);
  assert.deepEqual([oddityOf(c), c.state.odd], [null, undefined]);
});

test('an odd rule comes before what the terrain makes of a battle, but for the energy of a storm', () => {
  const fight = (name: string, kind: string) => {
    const { c, mine } = oddly(name);
    Object.assign(c.state, {
      ark: { row: mine.row, col: mine.col },
      acted: false,
      busy: false,
      terrain: [{ kind, hexes: [{ row: mine.row, col: mine.col }] }],
    });
    assert.equal(c.act(0), 'battle');
    return c.battle!;
  };
  assert.equal(fight('Wrong planet', 'star').setting!.body, 'blackHole');
  assert.equal(fight('Raining rocks', 'star').setting!.body, 'star');
  for (const s of fight('Bottomless batteries', 'storm').teamFleets.flat())
    assert.equal(s.energy.regenPerSecond, shipById(ships, s.id).energy.regenPerSecond * 0.5 * 3);
});

test('on the map, a quest is where it goes on, also while a ship is away for it, and what is aboard is with the ark', () => {
  const { c, q } = on('trojan-freighter'),
    { c: d, q: cargo } = on('improbable-cargo', { ship: 'golden_improbability' });
  assert.ok(lend(c, q, 'chrome_raider'));
  c.state.ark = { row: 0, col: 0 };
  d.state.ark = { row: 0, col: 0 };
  assert.deepEqual([lookAt(c, q), lookAt(d, cargo)], [q.at, d.state.ark]);
  assert.notDeepEqual(q.at, c.state.ark);
});

test('more rocks than anywhere come with the rules that promise them', () => {
  const atTheStart = (key: string, v: unknown) => (key === 'storm' ? undefined : v); // (a storm has more in the end)
  const most = Math.max(
    ...JSON.stringify([shipped.terrain, shipped.places, shipped.quests.list], atTheStart)
      .match(/(?<="asteroids":)[\d.]+/g)!
      .map(Number),
  );
  const rocky = shipped.quests.oddities.filter((o) => /rocks/i.test(o.name));
  assert.equal(rocky.length, 2);
  for (const { name, setting } of rocky) assert.ok(setting!.asteroids! > most, name);
});

test('odd rules come in another order in another campaign, and patrols are after what is odd', () => {
  const order = (seed: number) => {
    const { c } = oddly('Slippery space', seed);
    return shipped.quests.oddities
      .map((_, i) => {
        c.state.battles = i;
        return oddityOf(c)!.name;
      })
      .join();
  };
  assert.ok(new Set([1, 2, 3, 4].map(order)).size > 1);
  const { c, patrol } = oddly('Slippery space');
  Object.assign(patrol, { row: 0, col: 12 });
  c.endTurn();
  assert.deepEqual(patrol.goal, c.state.ark);
});

test('a kept campaign with nonsense for quests is refused', () => {
  const { c, q } = on('last-duel', { ship: 'kharr_raptor' }),
    parse = (over: object) => parseCampaign(JSON.stringify({ ...c.state, ...over }), c.rules, ships, upgrades);
  assert.deepEqual(parse({})!.state, c.state);
  for (const quest of [
    { id: 'nothing' },
    { ship: 'nobody' },
    { ship: undefined },
    { step: 3 },
    { step: 1 },
    { at: { row: 99, col: 0 } },
    { until: 'x' },
    { taken: -1 },
    { held: 4 },
    { guards: ['nobody'] },
    { crew: -1 },
    { target: { row: -1, col: 0 } },
    { lent: { id: 'iron_swarm', crew: 3, back: 4 } },
  ]) {
    assert.equal(parse({ quests: [{ ...q, ...quest }] }), null, JSON.stringify(quest));
  }
  for (const over of [
    { quests: 3 },
    { quests: [q, q] },
    { called: [3] },
    { wrecked: ['nobody'] },
    { battle: { quest: 'last-duel' } },
    { battle: { quest: 'nothing' } },
  ])
    assert.equal(parse(over), null, JSON.stringify(over));
  const place = c.state.places[0];
  for (const over of [{ weak: 0 }, { weak: 2 }, { quest: { id: 'lifeboat' } }])
    assert.equal(parse({ places: [{ ...place, ...over }] }), null, JSON.stringify(over));
});

// ---------------------------------------------------------------- cards that a mod may have

/** A campaign with a quest of these steps and gifts, taken on. */
function onCard(over: Partial<CampaignQuest>, about: Omit<Call, 'id'> = {}, kinds = ['call', 'barracks', 'mine']) {
  const card: CampaignQuest = { ...shipped.quests.list[0], id: 'own', ship: undefined, ...over },
    rules = {
      ...shipped,
      places: places(...kinds),
      quests: { ...shipped.quests, list: [card, ...shipped.quests.list] },
    };
  const c = Campaign.start(rules, ships, 1, upgrades),
    call = callOf(c);
  c.state.ark = c.state.from = { row: call.row, col: call.col };
  call.quest = { id: 'own', ...about };
  assert.ok(c.act(0));
  return {
    c,
    q: c.state.quests![0],
    parse: (list = rules.quests.list) =>
      parseCampaign(JSON.stringify(c.state), { ...rules, quests: { ...rules.quests, list } }, ships, upgrades),
    card,
  };
}
const step = { text: 'Now this' },
  guards = {
    ships: [1, 1] as [number, number],
    score: [0, 99] as [number, number],
    skill: 'easy' as const,
    hazards: 'low' as const,
  };
const ended = (c: Campaign) => (c.endTurn() as { came?: Outcome }).came;

test('guards are short of crew for one battle only', () => {
  const c = start(),
    mine = c.state.places.find((p) => p.kind === 'mine')!;
  mine.weak = 0.5;
  c.state.ark = { row: mine.row, col: mine.col };
  c.act(0);
  c.settle([crews(c), c.battle!.teamFleets[1].map(() => 3)]);
  assert.equal(mine.weak, undefined);
});

test('a ship that is lent gets what its blueprint does, and has no more crew than there is room for', () => {
  for (const [improvement, crew] of [
    ['stripped', 11],
    ['bunks', 15],
  ] as const) {
    const { c, q } = on('trojan-freighter');
    c.state.fleet.find((s) => s.id === 'chrome_raider')!.crew = shipById(ships, 'chrome_raider').crew;
    c.state.blueprints.push('chrome_raider');
    lend(c, q, 'chrome_raider');
    c.state.offers = [[improvement]];
    assert.ok(c.improve('chrome_raider', improvement));
    assert.equal(c.builtOf('chrome_raider').crew, crew);
    assert.equal(q.lent!.crew, crew);
  }
  const { c, q } = on('trojan-freighter');
  lend(c, q, 'chrome_raider');
  q.lent!.crew = 999;
  assert.equal(
    parseCampaign(JSON.stringify(c.state), c.rules, ships, upgrades)!.state.quests![0].lent!.crew,
    shipById(ships, 'chrome_raider').crew,
  );
});

test('of ships of one kind the last is lent', () => {
  const { c, q } = on('trojan-freighter');
  c.state.fleet = [
    { id: 'iron_swarm', crew: 5 },
    { id: 'iron_swarm', crew: 2 },
  ];
  lend(c, q, 'iron_swarm');
  assert.deepEqual([crews(c), q.lent!.crew], [[5], 2]);
});

test('a smuggler who calls already is gone once you can build every ship', () => {
  const c = start(),
    call = callOf(c);
  call.quest = { id: 'smugglers-run' };
  c.state.ark = { row: call.row, col: call.col - 1 };
  c.state.blueprints = ships.map((s) => s.id);
  c.move(call);
  assert.notEqual(call.quest?.id, 'smugglers-run');
});

test('what somebody calls for is another quest once the player has done without it', () => {
  const hear = (quest: Call, change: (c: Campaign) => void) => {
    const c = start(),
      call = callOf(c);
    call.quest = quest;
    c.state.ark = { row: call.row, col: call.col - 1 };
    change(c);
    c.move(call);
    return call.quest;
  };
  const mine = start().state.places.find((p) => p.kind === 'mine')!,
    target = { row: mine.row, col: mine.col },
    trojan = { id: 'trojan-freighter', target },
    wings = { id: 'borrowed-wings', ship: 'mire_leech' },
    friend = { id: 'old-friends', ship: 'mire_leech' };
  assert.deepEqual(
    hear(trojan, () => {}),
    trojan,
  );
  assert.notDeepEqual(
    hear(trojan, (c) => {
      c.placeAt(target)!.held = true;
    }),
    trojan,
  );
  assert.deepEqual(
    hear(wings, () => {}),
    wings,
  );
  assert.notDeepEqual(
    hear(wings, (c) => {
      c.state.blueprints.push('mire_leech');
    }),
    wings,
  );
  assert.deepEqual(
    hear(friend, (c) => {
      c.state.wrecked = ['mire_leech'];
      c.state.blueprints.push('mire_leech');
    }),
    friend,
  );
});

test('a ship can be lent before the last step, whose time goes on once it is back', () => {
  const { c, q } = onCard({
    turns: 2,
    steps: [
      { ...step, lend: 3 },
      { ...step, choose: [{ name: 'Yes', text: '', gives: { metal: 1 } }] },
    ],
  });
  lend(c, q, 'chrome_raider');
  ended(c);
  ended(c);
  assert.deepEqual(ended(c), { ...nothing(), quests: [{ id: 'own', how: 'next', back: 'chrome_raider' }] });
  ended(c);
  assert.equal(choose(c, q, 0)?.metal, 1);
});

test('the hex to go to is never the one where the ark is', () => {
  for (let turn = 1; turn < 60; turn++) {
    const { c, q } = onCard({
      steps: [
        { ...step, lend: 1 },
        { ...step, go: { distance: [0, 1] } },
      ],
    });
    c.state.turn = turn;
    lend(c, q, 'chrome_raider');
    c.state.ark = { row: 2, col: 6 };
    ended(c);
    assert.ok(!sameHex(q.at, c.state.ark));
  }
});

test('only a place that can be held is weakened, whatever is on its hex by the end', () => {
  const { c, q } = on('trojan-freighter', { target: { row: 0, col: 9 } });
  const patrol = {
    row: 0,
    col: 9,
    kind: 'barracks',
    name: 'Stay',
    guards: c.rules.places.find((p) => p.id === 'barracks')!.options.map(() => []),
    held: false,
  };
  c.state.places = [patrol];
  lend(c, q, 'chrome_raider');
  ended(c);
  ended(c);
  assert.equal(ended(c)!.weakened, undefined);
});

test('a battle with nobody to beat is won at once, and one that is kept without anybody is refused', () => {
  const { c, q, parse } = onCard(
    {
      ship: 'new',
      steps: [{ ...step, fight: { name: 'Fly', fly: 'ship', guards: { ...guards, chance: 0 } } }],
      gives: { ship: true },
    },
    { ship: 'mire_leech' },
  );
  assert.deepEqual(q.guards, []);
  const kept = structuredClone(c.state);
  assert.deepEqual((c.fightFor(q) as Outcome).joined, ['mire_leech']);
  assert.deepEqual([c.state.battle, c.state.acted], [null, true]);
  Object.assign(c.state, kept, { battle: { quest: 'own' } });
  assert.equal(parse(), null);
  c.state.battle = null;
  assert.ok(parse());
});

test('a borrowed ship goes on with the crew it has left', () => {
  const fight = { ...step, fight: { name: 'Fly', fly: 'ship' as const, guards } },
    { c, q } = onCard({ ship: 'new', steps: [fight, fight], gives: { ship: true } }, { ship: 'mire_leech' });
  c.fightFor(q);
  assert.equal(c.battle!.teamFleets[0][0].aboard, shipById(ships, 'mire_leech').crew);
  c.settle([[3], [0]]);
  c.state.acted = false;
  c.fightFor(q);
  assert.equal(c.battle!.teamFleets[0][0].aboard, 3);
  c.settle([[999], [0]]);
  assert.equal(crews(c).at(-1), shipById(ships, 'mire_leech').crew, 'and no more than it has room for');
});

test('every ship has to be beaten, and what comes of the battle itself is kept', () => {
  for (const left of [0, 2]) {
    const { c, q } = onCard({
      steps: [{ ...step, fight: { name: 'Go', guards: { ...guards, ships: [2, 2] } } }],
      gives: { crew: 4 },
    });
    q.guards = ['mire_leech', 'mire_leech'];
    c.state.scans = { mire_leech: c.rules.blueprints.scans - 1 };
    c.fightFor(q);
    const came = c.settle([crews(c).map((n, i) => (i ? n : shipById(ships, c.state.fleet[0].id).crew + 3)), [0, left]]);
    assert.deepEqual(
      [came.quests![0].how, came.won, came.crew, came.blueprints],
      [left ? 'failed' : 'done', left ? undefined : true, left ? 3 : 7, ['mire_leech']],
    );
  }
});

test('a lost battle with the flagship can end a quest where the ark falls back to', () => {
  const { c, q } = onCard({ steps: [{ ...step, go: { distance: [2, 3] } }], gives: { metal: 5 } });
  c.state.from = q.at;
  c.state.ark = { ...c.state.flagship };
  c.attackFlagship();
  const came = c.settle([crews(c), [9, 9, 9]]);
  assert.deepEqual([came.metal, came.quests], [5, [{ id: 'own', how: 'done' }]]);
});

/** A quest of the card 'own', with a fight, is under way. */
const underWay = () => onCard({ steps: [{ ...step, fight: { name: 'Go', guards } }] });

test('a kept campaign needs the card of a quest that is under way', () => {
  const { parse } = underWay();
  assert.ok(parse());
  assert.equal(parse(shipped.quests.list), null);
});

test('a kept quest is refused if its card now needs a ship that the quest is not about', () => {
  const { parse, card } = underWay();
  assert.equal(parse([{ ...card, steps: [{ ...step, fight: { name: 'Go', ship: true, guards } }] }]), null);
});

test("a kept campaign in a quest's battle is refused if nobody can fight it", () => {
  const { c, q, parse } = underWay();
  c.state.battle = { quest: 'own' };
  assert.ok(parse());
  c.state.fleet = [];
  assert.equal(parse(), null);
  c.state.battle = null;
  assert.equal(c.fightFor(q), false);
});

test('a kept campaign goes on without the card of a quest that is over', () => {
  const { c, parse } = underWay();
  c.state.quests = [];
  assert.ok(parse(shipped.quests.list));
});

const [duelCard, secondCard] = shipped.quests.list,
  wingsCard = { ...secondCard, score: [20, 22] as [number, number] };
const cardOf = (id: string) => shipped.quests.list.find((q) => q.id === id)!;
/** The ark has moved to a call, with only these cards to draw from. */
function draw(list: CampaignQuest[], change: (c: Campaign) => void = () => {}, seed = 1) {
  const c = start(list, seed),
    call = callOf(c);
  c.state.ark = { row: call.row, col: call.col - 1 };
  change(c);
  c.move(call);
  return { c, quest: call.quest };
}

test('a quest about a ship picks one whose score is in its range', () => {
  for (let seed = 0; seed < 20; seed++) {
    const { ship } = draw([wingsCard], undefined, seed).quest!,
      { score } = shipById(ships, ship!);
    assert.ok(score >= 20 && score <= 22, `${ship}: ${score}`);
  }
});

test('of two cards with one id, a call is about the first', () => {
  for (let seed = 0; seed < 20; seed++)
    assert.equal(draw([duelCard, { ...wingsCard, id: duelCard.id }], undefined, seed).quest?.ship, duelCard.ship);
});

test('old friends call about the ship that was wrecked last', () => {
  assert.equal(
    draw([cardOf('old-friends')], (c) => {
      c.state.wrecked = ['iron_swarm', 'mire_leech'];
    }).quest!.ship,
    'mire_leech',
  );
});

test('no call is about a quest that waits at another call already', () => {
  assert.equal(
    draw([wingsCard], (c) => {
      c.state.places.push({
        row: 0,
        col: 9,
        kind: 'call',
        name: '',
        guards: [[]],
        held: false,
        quest: { id: wingsCard.id, ship: 'mire_leech' },
      });
    }).quest,
    undefined,
  );
});

const otherPlaces = (c: Campaign) => c.state.places.filter((p) => p.kind !== 'call');
/** Put one place 6 hexes from the call, and another 2 from it. */
function farAndNear(c: Campaign) {
  const [a, b] = otherPlaces(c),
    { row, col } = callOf(c);
  Object.assign(a, { row, col: col + 6 });
  Object.assign(b, { row, col: col + 2, held: false });
  return [a, b];
}

test('the trojan freighter is about the nearest place', () => {
  const { c, quest } = draw([cardOf('trojan-freighter')], farAndNear);
  assert.ok(sameHex(quest!.target!, otherPlaces(c)[1]));
});

test('the trojan freighter is about a place that has guards', () => {
  const { c, quest } = draw([cardOf('trojan-freighter')], (c) => {
    for (const g of farAndNear(c)[1].guards) g.length = 0;
  });
  assert.ok(!sameHex(quest!.target!, otherPlaces(c)[1]));
});

test('nothing is lent or chosen from afar, and a call can alarm the Dominion', () => {
  const { c, q } = on('trojan-freighter');
  c.state.ark = { row: 0, col: 7 };
  assert.ok(!lend(c, q, 'chrome_raider'));
  Object.assign(q, { id: 'lifeboat', step: 1, at: { row: 2, col: 2 } });
  assert.equal(choose(c, q, 0), null);
  const d = start(),
    call = callOf(d);
  Object.assign(d.rules.places.find((p) => p.id === 'call')!, { alarm: 3 });
  d.state.ark = { row: call.row, col: call.col };
  call.quest = { id: 'lifeboat' };
  d.act(0);
  assert.equal(d.state.alarm, 3);
});

test('two things that came at once are added up', () => {
  assert.deepEqual(
    both(
      { ...nothing(), metal: 1, crew: 2, blueprints: ['a'], lost: ['x'], offer: true, joined: ['j'] },
      { ...nothing(), metal: 3, crew: 4, blueprints: ['b'], joined: ['k'] },
    ),
    { metal: 4, crew: 6, blueprints: ['a', 'b'], lost: ['x'], offer: true, joined: ['j', 'k'] },
  );
});

const waiting = () => [{ name: 'Plan B', wins: 4 }];
const told = (o: Outcome | null | undefined) =>
  outcomeText(o!, (id) => ships.find((s) => s.id === id), shipped.quests.list);

test('an ace who waits leaves the ship of a tournament alone until it is home, and the player is told of the ship they get', () => {
  const at = entered(),
    { c, q } = at;
  c.state.fleet = [c.state.fleet[0]];
  c.state.waiting = waiting();
  round(at, 6);
  assert.deepEqual([q.entered!.name, c.state.waiting], [undefined, waiting()]);
  round(at, 6);
  const came = round(at, 6);
  assert.deepEqual(
    [came.boarded, c.state.waiting],
    [undefined, waiting()],
    'it has won three itself by then, and is an ace',
  );
  assert.equal(c.state.fleet[0].wins, 3);
});

test('an ace who waits gets the ship that a quest gives', () => {
  const c = start(),
    call = callOf(c);
  c.state.wrecked = ['iron_swarm'];
  c.state.ark = c.state.from = { row: call.row, col: call.col };
  call.quest = { id: 'old-friends', ship: 'iron_swarm' };
  c.act(0);
  const [q] = c.state.quests!;
  c.state.fleet = c.state.fleet.slice(0, 1).map((s) => ({ ...s, name: 'Last Word', wins: 3 }));
  c.state.waiting = waiting();
  go({ c, q });
  assert.ok(c.fightFor(q));
  const came = c.settle([[5], c.battle!.teamFleets[1].map(() => 0)], 1);
  assert.deepEqual(
    [came.boarded, c.state.fleet.map((s) => s.name), c.state.waiting],
    [[{ id: 'iron_swarm', name: 'Plan B' }], ['Last Word', 'Plan B'], undefined],
  );
  assert.ok(told(came).includes('Plan B flies the Iron Swarm now.'), told(came));
});

test('what came of two things tells of the pods of both', () => {
  const [a, b] = ['A', 'B'].map((name) => ({ ...nothing(), gotOut: [name], boarded: [{ id: 'iron_swarm', name }] }));
  const all = both(a, b)!;
  assert.deepEqual(
    [all.gotOut, all.boarded!.map((s) => s.name)],
    [
      ['A', 'B'],
      ['A', 'B'],
    ],
  );
});

test('an ace who waits gets the ship that comes home from a quest, and the news of the turn says so', () => {
  const c = start(),
    [first] = c.state.fleet;
  c.state.fleet = [{ ...first, name: 'Last Word', wins: 3 }];
  c.state.waiting = waiting();
  const card = shipped.quests.list.find((q) => q.steps.some((s) => s.lend))!;
  c.state.quests = [
    {
      id: card.id,
      step: card.steps.findIndex((s) => s.lend),
      at: { row: 0, col: 0 },
      until: 20,
      lent: { id: 'starwing_brawler', crew: 9, wins: 2, back: c.state.turn + 1 },
    },
  ];
  const news = c.endTurn();
  assert.ok(news && news.came);
  assert.ok(told(news.came).includes('Plan B flies the Starwing Brawler now.'), told(news.came));
  assert.deepEqual(
    c.state.fleet.map((s) => [s.name, s.wins]),
    [
      ['Last Word', 3],
      ['Plan B', 4],
    ],
  );
});
