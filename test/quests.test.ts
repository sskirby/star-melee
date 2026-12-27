// The campaign's quests (src/quests.ts): the shipped cards, on small maps, with the battles settled by hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Campaign, parseCampaign, type Outcome } from '../src/campaign.ts';
import { hexDistance, hexesOf, sameHex } from '../src/hex.ts';
import { loadConfig } from '../src/config.ts';
import { arrive, both, canHear, choose, couldBe, giveFor, hasSpot, lend, lookAt, nothing, oddityOf, questsHere, stepOf, takeReading, walkAway, type Call, type QuestState, sendChasers, takeOn } from '../src/quests.ts';
import { readJson, shipById } from './helpers.ts';
import { outcomeText } from '../src/campaign-words.ts';
import type { CampaignQuest } from '../src/types.ts';

const { ships, campaign: shipped, gauntlet: { upgrades } } = await loadConfig(readJson);
const places = (...ids: string[]) => shipped.places.filter((p) => ids.includes(p.id)).map((p) => ({ ...p, count: 1 }));
const start = (list: CampaignQuest[] = shipped.quests.list, seed = 1, kinds = ['call', 'barracks', 'mine']) =>
  Campaign.start({ ...shipped, terrain: shipped.terrain.map((one) => ({ ...one, count: 0 })), places: places(...kinds), quests: { ...shipped.quests, list } }, ships, seed, upgrades);
const callOf = (c: Campaign) => c.state.places.find((p) => p.kind === 'call')!;

/** A campaign that has taken on this quest. */
function on(id: string, about: Omit<Call, 'id'> = {}) {
  const c = start(), call = callOf(c);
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

test('a call has a quest once the ark is there, and never the same one twice', () => {
  const c = start(), call = callOf(c), ids: string[] = [];
  assert.equal(call.quest, undefined);
  c.state.terrain = [{ kind: 'black-hole', hexes: [{ row: call.row, col: call.col > 6 ? call.col - 5 : call.col + 5 }] }]; // (for the egg)
  for (let i = 0; i < shipped.quests.list.length; i++) {
    c.state.ark = { row: call.row, col: call.col - 1 };
    Object.assign(c.state, { moved: 0, wrecked: ['mire_leech'], quests: [], turn: i + 1 });
    if (!c.state.places.includes(call)) { delete call.quest; c.state.places.push(call); }
    c.move(call);
    ids.push(call.quest!.id);
    assert.ok(c.act(0), ids.join());
    assert.equal(c.placeAt(call), undefined, 'and then the call is over');
    assert.equal(c.state.acted, false, 'which takes none of the ark\'s time');
  }
  assert.deepEqual([...ids].sort(), shipped.quests.list.map((q) => q.id).sort());
  delete call.quest;
  c.state.places.push(call);
  Object.assign(c.state, { ark: { row: call.row, col: call.col - 1 }, moved: 0 });
  c.move(call);
  assert.equal(call.quest, undefined, 'then nobody calls');
  assert.equal(c.act(0), null);
});

test('quests that make no sense now don\'t come up', () => {
  const card = (id: string, over: Partial<CampaignQuest> = {}) => ({ ...shipped.quests.list.find((q) => q.id === id)!, ...over });
  const comes = (quest: CampaignQuest, change: (c: Campaign) => void = () => {}) => {
    const c = start([quest]), call = callOf(c);
    change(c);
    c.state.ark = { row: call.row, col: call.col - 1 };
    c.move(call);
    return !!call.quest;
  };
  assert.deepEqual([comes(card('old-friends')), comes(card('old-friends'), (c) => { c.state.wrecked = ['iron_swarm']; })], [false, true]);
  assert.deepEqual([comes(card('last-duel')), comes(card('last-duel'), (c) => { c.state.blueprints.push('kharr_raptor'); })], [true, false]);
  assert.deepEqual([comes(card('trojan-freighter')), comes(card('trojan-freighter'), (c) => { for (const p of c.state.places) p.held = p.kind !== 'call'; })], [true, false]);
  assert.ok(!comes(card('trojan-freighter'), (c) => { for (const p of c.state.places) p.weak = 0.5; }), 'whose guards are weak already');
  assert.deepEqual([comes(card('borrowed-wings')), comes(card('borrowed-wings', { score: [900, 901] }))], [true, false]);
  assert.ok(!comes(card('last-duel', { ship: 'nobody' })));
  assert.ok(!comes(card('last-duel', { ship: undefined })));
  assert.ok(!comes(card('lifeboat', { steps: [{ text: 'nothing to do' }] })));
});

test('no more quests than the ark may have', () => {
  const { c } = on('lifeboat'), one = c.state.quests![0];
  c.state.quests = [one, { ...one, id: 'smugglers-run' }];
  const { row, col } = c.state.ark;
  c.state.places.push({ row, col, kind: 'call', name: '', guards: [[]], held: false, quest: { id: 'last-duel', ship: 'kharr_raptor' } });
  assert.equal(c.act(0), null);
  c.state.quests = [one];
  assert.ok(c.act(0));
});

test('a hex to go to is as far as the card says, free, and another than that of another quest', () => {
  for (let seed = 0; seed < 30; seed++) {
    const c = start(undefined, seed), call = callOf(c);
    c.state.ark = { row: call.row, col: call.col };
    c.state.wrecked = ['iron_swarm'];
    for (const id of seed % 2 ? ['smugglers-run', 'lifeboat'] : ['last-duel', 'old-friends']) {
      const { row, col } = call;
      if (!c.state.places.includes(call)) c.state.places.push(call);
      call.quest = { id, ...(seed % 2 ? {} : { ship: 'iron_swarm' }) };
      c.act(0);
      const q = c.state.quests!.at(-1)!, [least, most] = stepOf(c, q).go!.distance, n = hexDistance(q.at, { row, col });
      assert.ok(n >= least && n <= most, `${id}: ${n}, seed ${seed}`);
      assert.ok(!sameHex(q.at, c.state.flagship) && !c.placeAt(q.at));
    }
    assert.ok(!sameHex(c.state.quests![0].at, c.state.quests![1].at));
  }
});

test('the last duel: the first ship alone against the captain, then their ship or its blueprint', () => {
  for (const [ending, joined, blueprints] of [[0, ['kharr_raptor'], []], [1, undefined, ['kharr_raptor']]] as const) {
    const at = on('last-duel', { ship: 'kharr_raptor' }), { c, q } = at;
    assert.ok(!c.fightFor(q), 'not from here');
    go(at);
    c.state.acted = true;
    assert.ok(!c.fightFor(q), 'not after other work');
    c.state.acted = false;
    assert.ok(c.fightFor(q));
    assert.ok(parseCampaign(JSON.stringify(c.state), c.rules, ships, upgrades), 'it can be kept');
    assert.deepEqual(c.battle!.teamFleets.map((f) => f.map((s) => s.id)), [['iron_swarm'], ['kharr_raptor']]);
    const before = crews(c);
    const { scanned, quests } = c.settle([[3], [0]]);
    assert.deepEqual([crews(c), scanned?.map((s) => s.id), quests], [[3, ...before.slice(1)], ['kharr_raptor'], undefined], 'the others stay as they are');
    assert.equal(choose(c, q, 7), null);
    const came = choose(c, q, ending)!;
    assert.deepEqual([came.joined, came.blueprints, came.quests], [joined, blueprints, [{ id: 'last-duel', how: 'done' }]]);
    assert.equal(c.state.fleet.length, before.length + (joined ? 1 : 0));
    assert.deepEqual(c.state.quests, []);
  }
});

test('a blueprint that is known by the end is another', () => {
  const at = on('last-duel', { ship: 'kharr_raptor' }), { c, q } = at;
  go(at);
  c.fightFor(q);
  c.settle([[3], [0]]);
  c.state.blueprints.push('kharr_raptor');
  const { blueprints: [other] } = choose(c, q, 1)!;
  assert.ok(other && other !== 'kharr_raptor');
});

test('a battle that is lost ends the quest, and the ships that weren\'t in it are fine', () => {
  const at = on('last-duel', { ship: 'kharr_raptor' }), { c, q } = at;
  go(at);
  c.fightFor(q);
  const before = crews(c), { from } = c.state;
  const came = c.settle([[0], [4]]);
  assert.deepEqual([came.lost, came.quests, came.scanned], [['iron_swarm'], [{ id: 'last-duel', how: 'failed', ship: 'kharr_raptor' }], undefined]);
  assert.deepEqual([crews(c), c.state.quests, c.state.ark, c.state.wrecked], [before.slice(1), [], from, ['iron_swarm']]);
});

test('borrowed wings: only the ship that is lent, which stays with the crew it has left', () => {
  for (const alive of [true, false]) {
    const { c, q } = on('borrowed-wings', { ship: 'mire_leech' }), before = crews(c);
    c.fightFor(q);
    assert.deepEqual(c.battle!.teamFleets[0].map((s) => s.id), ['mire_leech']);
    const foes = c.battle!.teamFleets[1].map(() => 0), came = c.settle([[alive ? 4 : 0], foes]);
    assert.deepEqual([came.joined, came.lost, c.state.quests], [alive ? ['mire_leech'] : undefined, [], []]);
    assert.deepEqual(crews(c), alive ? [...before, 4] : before);
    assert.equal(came.quests![0].how, alive ? 'done' : 'failed');
  }
});

test('old friends: the last ship that was lost, as its blueprint makes it, is won back', () => {
  const c = start(), call = callOf(c);
  c.state.wrecked = ['starwing_brawler', 'iron_swarm'];
  c.state.improved = { iron_swarm: ['bunks'] };
  call.quest = { id: 'old-friends', ship: 'iron_swarm' };
  c.state.ark = c.state.from = { row: call.row, col: call.col };
  c.act(0);
  assert.deepEqual(c.state.wrecked, ['starwing_brawler'], 'and doesn\'t come up again');
  const at = { c, q: c.state.quests![0] };
  go(at);
  c.fightFor(at.q);
  const [, [foe, ...others]] = c.battle!.teamFleets;
  assert.deepEqual([foe.id, foe.crew > shipById(ships, 'iron_swarm').crew, others.length], ['iron_swarm', true, 1]);
  const came = c.settle([crews(c), [0, 0]]);
  assert.deepEqual([came.joined, crews(c).at(-1)], [['iron_swarm'], foe.crew]);
});

test('trojan freighter: a ship is away, and then the guards of the place have half their crew', () => {
  const c = start(), call = callOf(c), mine = c.state.places.find((p) => p.kind === 'mine')!, target = { row: mine.row, col: mine.col };
  c.state.ark = c.state.from = { row: call.row, col: call.col };
  call.quest = { id: 'trojan-freighter', target };
  c.act(0);
  assert.ok(c.isSeen(mine), 'the player sees where it is');
  const [q] = c.state.quests!, n = c.state.fleet.length;
  assert.ok(!lend(c, q, 'mire_leech'), 'only one they have');
  assert.ok(lend(c, q, 'chrome_raider'));
  assert.deepEqual([c.state.fleet.length, q.lent!.back, questsHere(c)], [n - 1, c.state.turn + 3, []]);
  assert.ok(parseCampaign(JSON.stringify(c.state), c.rules, ships, upgrades), 'it can be kept');
  for (const last of [false, false, true]) {
    const news = c.endTurn();
    assert.ok(news);
    assert.deepEqual(news.came, last ? { metal: 60, crew: 0, blueprints: [], lost: [], quests: [{ id: q.id, how: 'done', back: 'chrome_raider' }], weakened: mine.name } : undefined);
  }
  assert.equal(c.state.fleet.at(-1)!.id, 'chrome_raider');
  c.state.ark = target;
  c.act(0);
  for (const s of c.battle!.teamFleets[1]) assert.equal(s.aboard, Math.ceil(s.crew / 2));
  assert.equal(parseCampaign(JSON.stringify(c.state), c.rules, ships, upgrades)!.state.places.find((p) => p.kind === 'mine')!.weak, 0.5);
  c.settle([crews(c), c.battle!.teamFleets[1].map(() => 0)]);
  assert.deepEqual([mine.held, mine.weak], [true, undefined]);
});

test('a place that is taken while the ship is away is left alone', () => {
  const c = start(), call = callOf(c), mine = c.state.places.find((p) => p.kind === 'mine')!;
  c.state.ark = { row: call.row, col: call.col };
  call.quest = { id: 'trojan-freighter', target: { row: mine.row, col: mine.col } };
  c.act(0);
  lend(c, c.state.quests![0], 'chrome_raider');
  mine.held = true;
  c.endTurn(); c.endTurn();
  const { came } = c.endTurn() as { came: Outcome };
  assert.deepEqual([came.weakened, mine.weak, came.quests![0].back], [undefined, undefined, 'chrome_raider']);
});

test('the last ship can\'t be lent', () => {
  const { c, q } = on('trojan-freighter');
  c.state.fleet.length = 1;
  assert.ok(!lend(c, q, 'iron_swarm'));
});

test('a cargo has every patrol after the ark, and can be handed over or opened', () => {
  for (const ending of [0, 1]) {
    const at = on('smugglers-run'), { c, q } = at;
    c.state.places.push({ row: 0, col: 12, kind: 'patrol', name: 'Patrol', guards: [['iron_swarm']], held: false, goal: { row: 8, col: 12 } });
    const rules = { ...shipped, places: places('call', 'barracks', 'mine', 'patrol') }, hunted = new Campaign(rules, ships, c.state, upgrades);
    hunted.endTurn();
    assert.deepEqual(hunted.patrols[0].goal, c.state.ark);
    c.state.places.pop();
    go(at);
    const { metal, alarm } = c.state, came = choose(c, q, ending)!;
    assert.deepEqual([c.state.metal - metal, came.blueprints.length, +(c.state.alarm - alarm).toFixed(3)], ending ? [0, 2, 2] : [80, 0, 0]);
  }
});

test('a lifeboat has seats for the families or for the engineers', () => {
  for (const ending of [0, 1]) {
    const at = on('lifeboat'), { c, q } = at;
    go(at);
    const { crew } = c.state, came = choose(c, q, ending)!;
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
  const price = (what: 'blueprint' | 'refit') => shop.goods.find((lot) => lot.gives[what])!.takes.metal!, sold = swaps.find((s) => s.takes.crew)!, perCrew = sold.gives.metal! / sold.takes.crew!;
  const patrol = shipped.places.find((p) => p.id === 'patrol')!.options[0].gives!.metal!, battle = patrol + price('blueprint') / shipped.blueprints.scans; // (and a scan)
  const worthOf: Record<string, number> = { metal: 1, crew: perCrew, blueprints: price('blueprint'), blueprint: price('blueprint'), refits: price('refit'), improvements: patrol, rareImprovements: 2 * patrol, weakens: 0, alarm: 0 };
  for (const { id, ship, score: [least, most] = [0, Infinity], steps, gives } of shipped.quests.list) {
    const about = ships.filter((s) => (ship === 'new' ? s.score >= least && s.score <= most : ship === 'lost' || s.id === ship)), campaign = Campaign.start(shipped, ships, 1), cheapest = Math.min(...about.map((s) => campaign.costOf(s.id)).map((cost) => cost.metal + cost.crew * perCrew));
    const endings = steps.flatMap((s) => s.choose?.map((e) => e.gives) ?? []), costs = steps.reduce((n, { give }) => n + (give ? give.metal + give.crew * perCrew : 0), 0);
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
  const [card] = shipped.quests.list, rules = { ...shipped, places: places('call'), quests: { ...shipped.quests, list: [{ ...card, ship: undefined, steps: [card.steps[0]], gives: { metal: 9 } }] } };
  const c = Campaign.start(rules, ships, 1, upgrades), call = callOf(c);
  c.state.ark = { row: call.row, col: call.col };
  call.quest = { id: card.id };
  c.act(0);
  const [{ at }] = c.state.quests!;
  Object.assign(c.state, { ark: { row: at.row, col: at.col - 1 }, moved: 0 });
  const kept = structuredClone(c.state);
  assert.deepEqual(c.move(at), { metal: 9, crew: 0, blueprints: [], lost: [], quests: [{ id: card.id, how: 'done' }] });
  // Also if the ark gets there as it flees from a battle.
  const flee = (quests: typeof kept.quests) => {
    const patrol = { row: 4, col: 6, kind: 'patrol', name: 'Patrol', guards: [['iron_swarm']], held: false, goal: { row: 4, col: 5 } };
    const d = new Campaign({ ...rules, places: places('call', 'patrol') }, ships, { ...structuredClone(kept), places: [patrol], noticed: [], ark: { row: 4, col: 5 }, quests, battle: { caughtBy: { row: 4, col: 6 } } }, upgrades);
    return { came: d.settle([crews(d).map(() => 0), [5]]), to: d.state.ark };
  };
  assert.equal(flee([{ ...kept.quests![0], at: flee([]).to }]).came.metal, 9);
});

// ---------------------------------------------------------------- the egg

const EGG = shipped.quests.list.find((q) => q.id === 'egg')!, HOLES = [{ kind: 'black-hole', hexes: [{ row: 4, col: 8 }, { row: 8, col: 12 }] }];
/** A campaign with the egg aboard, with a pair of black holes 6 hexes ahead and in a far corner. `over`: what is different about the quest, and about places. */
function withEgg(terrain = HOLES, over: { egg?: Partial<CampaignQuest>; kraken?: object } = {}) {
  const kinds = [...places('call'), ...shipped.places.filter((p) => p.id === 'kraken')].map((p) => ({ ...p, ...over[p.id as 'kraken'] }));
  const egg = { ...EGG, ...over.egg }, rules = { ...shipped, places: kinds, quests: { ...shipped.quests, list: [egg, { ...egg, id: 'other' }, ...shipped.quests.list.filter((q) => q !== EGG)] } };
  const c = Campaign.start(rules, ships, 1, upgrades), call = callOf(c);
  Object.assign(c.state, { ark: { row: 4, col: 2 }, from: { row: 4, col: 2 }, flagship: { row: 0, col: 11 }, terrain, seen: [] });
  Object.assign(call, { row: 4, col: 2 });
  call.quest = { id: 'egg', ship: 'hive_kraken' };
  const came = c.act(0) as Outcome;
  return { c, came, q: c.state.quests?.[0] as QuestState, krakens: () => c.state.places.filter((p) => p.after === 'egg') };
}

test('the egg: a black hole hatches it, by whichever end, and the Krakens after it are gone', () => {
  const { c, q, krakens } = withEgg();
  assert.deepEqual([q.at, c.isSeen(q.at)], [{ row: 4, col: 8 }, true], 'the nearest is on the map');
  assert.equal(krakens().length, 1);
  for (const at of c.state.terrain![0].hexes) {
    const d = new Campaign(c.rules, ships, structuredClone(c.state), upgrades);
    Object.assign(d.state, { ark: { row: at.row, col: at.col - 1 }, places: d.state.places.map((p) => ({ ...p, row: 0, col: 0 })) });
    const came = d.move(at) as Outcome;
    assert.deepEqual([came.through, came.joined, came.quests], ['hole', ['hive_kraken'], [{ id: 'egg', how: 'done' }]]);
    assert.deepEqual([d.state.places, d.state.quests, d.state.fleet.at(-1)], [[], [], { id: 'hive_kraken', crew: d.builtOf('hive_kraken').crew }]);
  }
});

test('Krakens come up 3 hexes away, at once and every second turn, and go for the ark even where nobody else sees it', () => {
  const { c, krakens } = withEgg([{ kind: 'black-hole', hexes: [{ row: 4, col: 8 }, { row: 8, col: 12 }] }, { kind: 'nebula', hexes: [{ row: 4, col: 2 }] }]);
  assert.ok(c.hidden);
  const [first] = krakens();
  assert.deepEqual([hexDistance(first, c.state.ark), first.guards, first.goal, c.isSeen(first)], [3, [['hive_kraken']], c.state.ark, true]);
  assert.ok(hexDistance(first, { row: 4, col: 8 }) <= 3, 'on the way to the black hole');
  assert.ok(parseCampaign(JSON.stringify(c.state), c.rules, ships, upgrades), 'it can be kept');
  let news = c.endTurn();
  assert.deepEqual([news && news.chasers, news && news.caught, krakens().length, hexDistance(first, c.state.ark), c.isSeen(first)], [undefined, false, 1, 1, true]);
  Object.assign(first, { row: 0, col: 12 });
  news = c.endTurn();
  assert.ok(news && news.chasers?.length === 1 && news.chasers[0] !== first.name);
  assert.equal(krakens().length, 2);
  Object.assign(first, { row: 4, col: 4 });
  news = c.endTurn();
  assert.deepEqual([news && news.caught, c.caughtBy], [first.name, first]);
  assert.deepEqual(c.battle!.teamFleets[1].map((s) => s.id), ['hive_kraken']);
});

test('a Kraken goes for where the ark is, not where it was', () => {
  const { c, krakens } = withEgg(), [k] = krakens();
  Object.assign(k, { row: 0, col: 2 });
  assert.equal(c.move({ row: 6, col: 2 }), true);
  assert.deepEqual(k.goal, c.state.ark);
});

test('a Kraken that is beaten is gone and the quest goes on; one that wins, or finds no ship, takes the egg', () => {
  const caught = () => { const at = withEgg(), [k] = at.krakens(); Object.assign(k, { row: 4, col: 3 }); assert.ok(at.c.endTurn()); return at; };
  const won = caught();
  won.c.settle([crews(won.c), [0]]);
  assert.deepEqual([won.krakens().length, won.c.state.quests!.length, won.c.scansOf('hive_kraken')!.has], [0, 1, 1]);
  const lost = caught(), came = lost.c.settle([crews(lost.c).map(() => 0), [5]]);
  assert.deepEqual([came.quests, lost.c.state.quests, lost.krakens()], [[{ id: 'egg', how: 'failed', ship: 'hive_kraken' }], [], []]);
  // Nobody is left on either side: the egg is still there.
  const drawn = caught(), even = drawn.c.settle([crews(drawn.c).map(() => 0), [0]]);
  assert.deepEqual([even.quests, drawn.c.state.quests!.length, drawn.krakens()], [undefined, 1, []]);
  // Two of them reach an ark without ships at once.
  const empty = withEgg(), [k] = empty.krakens();
  Object.assign(k, { row: 4, col: 3 });
  empty.c.state.places.push({ ...structuredClone(k), row: 4, col: 1 });
  empty.c.state.fleet = [];
  const news = empty.c.endTurn();
  assert.ok(news && !news.caught);
  assert.deepEqual([news.came!.quests, empty.krakens()], [[{ id: 'egg', how: 'failed', ship: 'hive_kraken' }], []]);
});

test('the egg comes up only with a black hole near enough, and a Kraken that isn\'t after anything is refused', () => {
  const comes = (col: number, kind = 'black-hole', other = 12, card = EGG) => {
    const c = Campaign.start({ ...shipped, places: places('call'), quests: { ...shipped.quests, list: [card] } }, ships, 1, upgrades), call = callOf(c);
    Object.assign(c.state, { ark: { row: 4, col: 1 }, terrain: [{ kind, hexes: [{ row: 4, col }, { row: 4, col: other }] }] });
    Object.assign(call, { row: 4, col: 2 });
    c.move(call);
    return call.quest?.id;
  };
  assert.deepEqual([comes(10), comes(4), comes(11), comes(5, 'star')], ['egg', undefined, undefined, undefined]);
  assert.equal(comes(4, 'black-hole', 8), undefined, 'the other end is right there');
  assert.equal(comes(4, 'black-hole', 12, { ...EGG, steps: [{ text: '', go: { distance: [1, 2] } }, ...EGG.steps] }), 'egg', 'a later step may begin anywhere');
  const { c } = withEgg(), parse = (quests: unknown) => parseCampaign(JSON.stringify({ ...c.state, quests }), c.rules, ships, upgrades);
  assert.ok(parse(c.state.quests));
  assert.equal(parse([]), null);
});

test('a Kraken never comes up in a storm, which it could not get out of', () => {
  // (All around the ark, but for one hex.)
  const around = hexesOf(shipped.map).filter((h) => hexDistance(h, { row: 4, col: 2 }) === 3).slice(1), { c, krakens } = withEgg([...HOLES, { kind: 'storm', hexes: around }]), [k] = krakens();
  assert.deepEqual([c.keepsOut(around[0]), c.keepsOut(k), c.wayOf(k).length > 0], [true, false, true]);
});

test('Krakens are seen as they move, have a name each, and tell the Dominion nothing', () => {
  const { c, krakens } = withEgg();
  c.endTurn();
  assert.equal(hexDistance(krakens()[0], c.state.ark), 1);
  assert.ok(!c.state.trail, 'patrols don\'t learn from it where the ark is');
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
  const { c, krakens } = withEgg(), [k] = krakens();
  Object.assign(k, { row: 0, col: 12 });
  c.endTurn();
  const still = structuredClone(c.state);
  Object.assign(k, { row: 4, col: 3 });
  const news = c.endTurn();
  assert.deepEqual([news && news.caught, news && news.chasers, krakens().length], [k.name, undefined, 1]);
  // Another quest is taken on in a turn that one is due in for the egg.
  const d = new Campaign(c.rules, ships, still, upgrades);
  d.state.turn++;
  d.state.places.push({ ...d.state.ark, kind: 'call', name: 'Call', guards: [[]], held: false, quest: { id: 'smugglers-run' } });
  const came = d.act(0) as Outcome;
  assert.deepEqual([came.quests, came.chasers], [[{ id: 'smugglers-run', how: 'taken' }], undefined]);
  const [option] = shipped.places.find((p) => p.id === 'kraken')!.options, none = withEgg(HOLES, { kraken: { options: [{ ...option, guards: { ...option.guards, chance: 0 } }] } });
  assert.deepEqual([none.came.chasers, none.krakens()], [undefined, []]);
});

test('Krakens come every second turn from when the quest was taken on, also if a ship was lent for it or something held on to', () => {
  for (const turns of [1, 2, 3]) {
    const { c, q } = withEgg(HOLES, { egg: { turns: 9, steps: [{ text: '', lend: turns }, ...EGG.steps] } }), came: number[] = [];
    Object.assign(q, { at: { ...c.state.ark } });
    assert.ok(lend(c, q, c.state.fleet[0].id));
    for (let turn = 1; turn <= 6; turn++) {
      c.state.places = [];
      const news = c.endTurn();
      if (news && news.chasers) came.push(turn);
    }
    assert.deepEqual(came, [2, 4, 6], `lent for ${turns}`);
  }
  const { c } = withEgg(HOLES, { egg: { turns: 1, steps: [{ text: '', hold: 6 }] } }), came: number[] = [];
  for (let turn = 1; turn <= 5; turn++) {
    c.state.places = [];
    const news = c.endTurn();
    if (news && news.chasers) came.push(turn);
  }
  assert.deepEqual(came, [2, 4]);
});

test('every quest that ends in a turn is told, however it ends', () => {
  const { c, q, krakens } = withEgg(), [k] = krakens();
  Object.assign(k, { row: 4, col: 3 });
  c.state.places.push({ ...structuredClone(k), row: 4, col: 1, after: 'other' });
  c.state.quests!.push({ ...q, id: 'other' }, { id: 'smugglers-run', step: 0, at: { row: 0, col: 0 }, until: c.state.turn });
  c.state.fleet = [];
  assert.deepEqual(ended(c)!.quests!.map((n) => [n.id, n.how]), [['smugglers-run', 'failed'], ['egg', 'failed'], ['other', 'failed']]);
  // It is taken on where it ends, or a storm brings that to the ark.
  const cloud = withEgg([...HOLES, { kind: 'nebula', hexes: [{ row: 4, col: 2 }] }], { egg: { steps: [{ text: '', go: { distance: [0, 8], terrain: 'nebula' } }] } });
  const came = ended(cloud.c)!;
  assert.deepEqual([came.quests, came.joined], [[{ id: 'egg', how: 'done' }], ['hive_kraken']]);
});

// ---------------------------------------------------------------- improbable cargo

test('improbable cargo: every battle has an odd rule for both sides, a different one each time, until 3 turns are over', () => {
  const { c, q } = on('improbable-cargo', { ship: 'golden_improbability' }), { oddities } = shipped.quests, seen: string[] = [];
  assert.deepEqual([questsHere(c), hasSpot(q)], [[], false], 'there is nothing to do for it anywhere');
  const mine = c.state.places.find((p) => p.kind === 'mine')!, plain = (id: string) => shipById(ships, id);
  c.state.ark = { row: mine.row, col: mine.col };
  for (let i = 0; i < oddities.length; i++) {
    const next = oddityOf(c)!, { multiply = {}, setting } = next;
    seen.push(next.name);
    Object.assign(c.state, { acted: false });
    assert.equal(c.act(0), 'battle');
    assert.equal(oddityOf(c), next, 'the one that was foretold');
    for (const fleet of c.battle!.teamFleets) for (const s of fleet) {
      assert.deepEqual([s.thrust, s.energy.regenPerSecond, s.crew], [plain(s.id).thrust * (multiply.thrust ?? 1), plain(s.id).energy.regenPerSecond * (multiply.regen ?? 1), plain(s.id).crew], next.name);
    }
    if (setting) assert.deepEqual({ ...c.battle!.setting, ...setting }, c.battle!.setting);
    assert.ok(parseCampaign(JSON.stringify(c.state), c.rules, ships, upgrades), 'it can be kept');
    c.state.battle = null;
  }
  assert.deepEqual(seen.sort(), oddities.map((o) => o.name).sort());
  assert.deepEqual(questsHere(c), []);
  c.state.places = [];
  ended(c); ended(c);
  assert.equal(q.held, c.state.turn + 1);
  assert.deepEqual(ended(c), { ...nothing(), metal: 45, blueprints: ['golden_improbability'], quests: [{ id: 'improbable-cargo', how: 'done' }] });
  assert.equal(oddityOf(c), null);
});

/** A campaign that has paid to enter the tournament. */
function entered() {
  const at = on('tournament'), { c, q } = at, parse = () => parseCampaign(JSON.stringify(c.state), c.rules, ships, upgrades);
  assert.equal(giveFor(c, q), null);
  return { ...at, parse };
}
/** Fly the next round, and come out of it with this much crew. */
function round({ c, q }: ReturnType<typeof on>, crew: number, theirs = 0): Outcome {
  assert.equal(c.fightFor(q), true);
  return c.settle([[crew], [theirs]], 1);
}

test('the tournament takes its metal once, and only from those who have it', () => {
  const { c, q } = on('tournament'), { metal } = stepOf(c, q).give! as { metal: number };
  c.state.metal = metal - 1;
  assert.equal(giveFor(c, q), null);
  assert.deepEqual([c.state.metal, q.step], [metal - 1, 0]);
  Object.assign(c.state, { metal: metal + 5, crew: 7 });
  const from = c.state.ark;
  c.state.ark = { row: from.row, col: from.col - 1 };
  giveFor(c, q);
  assert.equal(q.step, 0, 'not from afar');
  c.state.ark = from;
  delete c.state.busy; // (which taking it on was)
  giveFor(c, q);
  assert.deepEqual([c.state.metal, c.state.crew, q.step, c.state.acted, c.state.busy], [5, 7, 1, false, true]);
  assert.equal(giveFor(c, q), null);
  assert.equal(c.state.metal, 5, 'only once');
});

test('a step can take crew too, and be the last', () => {
  const { c, q } = onCard({ steps: [{ ...step, give: { name: 'Send them', metal: 0, crew: 5 } }], gives: { metal: 9 } });
  c.state.crew = 4;
  assert.equal(giveFor(c, q), null);
  Object.assign(c.state, { crew: 6, metal: 0 });
  assert.deepEqual(giveFor(c, q)!.quests, [{ id: 'own', how: 'done' }]);
  assert.deepEqual([c.state.crew, c.state.metal, c.state.quests], [1, 9, []]);
});

test('the tournament: three duels in one turn for one ship, which keeps the crew it has left, and then a rare part', () => {
  const at = entered(), { c, q, parse } = at, [first, ...others] = structuredClone(c.state.fleet), foes = [q.guards![0]];
  assert.deepEqual(round(at, 6).quests, [{ id: 'tournament', how: 'next', rounds: { won: 1, of: 3 } }]);
  assert.deepEqual([c.state.fleet, q.entered], [others, { ...first, crew: 6, wins: 1 }], 'nobody can mend it, and no other flies');
  assert.deepEqual(parse()!.state, c.state);
  foes.push(q.guards![0]);
  assert.equal(c.fightFor(q), true, 'in the same turn');
  assert.ok(parse(), 'also during a battle');
  assert.deepEqual(c.battle!.teamFleets.map((f) => f.map((s) => [s.id, s.aboard])), [[[first.id, 6]], [[foes[1], undefined]]]);
  assert.deepEqual([c.battle!.seats.map((s) => s.skill), c.battle!.help, c.foeName], [['normal', 'easy'], undefined, 'Challenger']);
  c.settle([[4], [0]], 1);
  foes.push(q.guards![0]);
  const scores = stepOf(c, q).fight!, bands = [scores.guards, ...scores.rounds!].map((r) => r.score);
  assert.ok(foes.every((id, i) => { const { score } = shipById(ships, id); return score >= bands[i][0] && score <= bands[i][1]; }), 'each round has its own');
  const came = round(at, 1);
  assert.deepEqual([came.quests, came.fitted?.length, came.won], [[{ id: 'tournament', how: 'done' }], 1, true]);
  assert.ok(c.rules.refits.find((r) => r.name === came.fitted![0].name)!.rare);
  assert.deepEqual([c.state.quests, c.state.fleet.map((s) => [s.id, s.crew])], [[], [[first.id, 1], ...others.map((s) => [s.id, s.crew])]]);
});

test('between two duels the player can walk away with the ship, but not from the first, nor from afar', () => {
  const at = entered(), { c, q } = at, n = c.state.fleet.length;
  assert.equal(walkAway(c, q), null, 'nobody has flown yet');
  round(at, 2);
  delete c.state.busy;
  const { ark } = c.state;
  c.state.ark = { row: ark.row, col: ark.col - 1 };
  assert.equal(walkAway(c, q), null);
  c.state.ark = ark;
  assert.deepEqual(walkAway(c, q)!.quests, [{ id: 'tournament', how: 'left', back: 'iron_swarm' }]);
  assert.deepEqual([c.state.quests, c.state.fleet.length, c.state.fleet[0].crew, c.state.refits ?? [], c.state.busy], [[], n, 2, [], true], 'the first of the fleet again');
});

test('a duel that is lost, or that neither ship survives, is the end of the tournament', () => {
  for (const [ours, theirs] of [[0, 3], [0, 0]]) {
    const at = entered(), { c } = at, n = c.state.fleet.length;
    round(at, 5);
    const came = round(at, ours, theirs);
    assert.deepEqual([came.quests, came.lost, came.won], [[{ id: 'tournament', how: 'failed' }], ['iron_swarm'], undefined]);
    assert.deepEqual([c.state.quests, c.state.fleet.length], [[], n - 1]);
  }
});

test('leaving a duel through the gate ends the tournament, but the ship is saved', () => {
  const at = entered(), { c } = at, n = c.state.fleet.length;
  round(at, 5);
  const came = round(at, 4, 3);
  assert.deepEqual([came.quests, came.lost, c.state.quests, c.state.fleet.length], [[{ id: 'tournament', how: 'failed' }], [], [], n]);
  assert.equal(c.state.fleet.find((s) => s.id === 'iron_swarm')!.crew, 4);
});

test('the last ship can enter, and is back when the time is up', () => {
  const at = entered(), { c, q, parse } = at;
  c.state.fleet = [c.state.fleet[0]];
  round(at, 5);
  assert.deepEqual(c.state.fleet, []);
  assert.ok(parse());
  round(at, 4);
  c.state.places = c.state.places.filter((p) => !c.kindOf(p).moves);
  c.state.turn = q.until;
  assert.deepEqual((c.endTurn() as { came?: Outcome }).came!.quests, [{ id: 'tournament', how: 'failed', back: 'iron_swarm' }]);
  assert.deepEqual([c.state.quests, crews(c)], [[], [4]]);
});

test('a ship that is back because the time is up doesn\'t take the lead', () => {
  const at = entered(), { c, q } = at;
  round(at, 3);
  c.state.places = c.state.places.filter((p) => !c.kindOf(p).moves);
  c.state.turn = q.until;
  c.endTurn();
  assert.deepEqual(c.state.fleet.map((s) => s.id), ['chrome_raider', 'starwing_brawler', 'iron_swarm']);
});

test('nobody mends the ship between two duels, but an ace can choose its perk', () => {
  const at = entered(), { c, q } = at, state = c.state;
  Object.assign(state.fleet[0], { wins: c.winsForAce - 1 });
  round(at, 3);
  const [bunks] = c.newAce!.perks, full = c.builtAs(q.entered!).crew;
  assert.equal(c.newAce!.ship, q.entered);
  assert.ok(c.choosePerk(bunks.id));
  assert.equal(q.entered!.perk, bunks.id);
  state.offers = [['bunks', 'armor']];
  c.improve('iron_swarm', 'bunks');
  assert.deepEqual([state.improved, q.entered!.crew], [{ iron_swarm: ['bunks'] }, 3]);
  assert.ok(c.builtAs(q.entered!).crew > full);
});

test('nobody pays to enter without a ship, and a call whose prize is gone is for something else', () => {
  const { c, q } = on('tournament'), [ship] = c.state.fleet;
  c.state.fleet = [];
  const { metal } = c.state;
  giveFor(c, q);
  assert.deepEqual([q.step, c.state.metal], [0, metal]);
  c.state.fleet = [ship];
  giveFor(c, q);
  assert.equal(q.step, 1);
  const other = start(), call = callOf(other);
  call.quest = { id: 'tournament' };
  Object.assign(other.state, { refits: shipped.refits.filter((r) => r.rare).map((r) => r.id), ark: { row: call.row, col: call.col - 1 }, moved: 0 });
  other.move(call);
  assert.ok(call.quest!.id !== 'tournament');
});

test('each round has a skill of its own and draws anew, a step can follow the last, and rounds are only for the first ship', () => {
  const fight = { name: 'Fly', fly: 'first' as const, guards: { ...guards, skill: 'easy' as const, score: [0, 99] as [number, number], from: ships.map((s) => s.id) }, rounds: [{ score: [0, 99] as [number, number], skill: 'hard' as const }] };
  const at = onCard({ steps: [{ ...step, fight }, { ...step, hold: 2 }], gives: { metal: 1 } }), { c, q, parse } = at, [before] = q.guards!;
  assert.equal(c.fightFor(q), true);
  assert.deepEqual([c.battle!.seats[1].skill, c.foeName], ['easy', true], 'the Dominion, unless the card says who');
  stepOf(c, q).fight!.foe = '';
  assert.equal(c.foeName, true);
  c.settle([[5], q.guards!.map(() => 0)], 1);
  assert.notEqual(q.guards![0], before);
  assert.equal(c.fightFor(q), true);
  assert.equal(c.battle!.seats[1].skill, 'hard');
  c.settle([[5], q.guards!.map(() => 0)], 1);
  assert.deepEqual([q.step, q.won], [1, undefined]);
  assert.ok(parse());
  const comes = (fly: 'first' | undefined) => {
    const other = start([{ ...shipped.quests.list[0], id: 'own', ship: undefined, gives: {}, steps: [{ ...step, fight: { ...fight, fly } }] }]), call = callOf(other);
    Object.assign(other.state, { ark: { row: call.row, col: call.col - 1 }, moved: 0 });
    other.move(call);
    return call.quest?.id;
  };
  assert.deepEqual([comes('first'), comes(undefined)], ['own', undefined]);
});

/** A campaign that is after the ghost signal, on a map with nothing else on it. */
function tracking(seed = 1) {
  const c = start(undefined, seed, ['call', 'mine', 'patrol']), call = callOf(c);
  c.state.ark = c.state.from = { row: call.row, col: call.col };
  call.quest = { id: 'ghost-signal' };
  c.act(0);
  Object.assign(c.state, { places: [], noticed: [] });
  const [q] = c.state.quests!;
  /** Put the ark somewhere, at the start of a turn. */
  const at = (h: { row: number; col: number }) => { c.state.ark = c.state.from = { row: h.row, col: h.col }; Object.assign(c.state, { moved: 0, acted: false }); };
  return { c, q, at, parse: () => parseCampaign(JSON.stringify(c.state), c.rules, ships, upgrades) };
}
const has = (list: readonly { row: number; col: number }[], h: { row: number; col: number }) => list.some((one) => sameHex(one, h));

test('ghost signal: the first reading comes with it, and leaves the hexes that are as far away', () => {
  for (let seed = 1; seed < 9; seed++) {
    const { c, q, parse } = tracking(seed), { ark } = c.state, away = hexDistance(ark, q.signal!), [least, most] = stepOf(c, q).track!.distance;
    assert.ok(away >= least && away <= most);
    assert.deepEqual([q.readings, q.tried], [[{ ...ark, away }], []]);
    assert.deepEqual(couldBe(c, q), hexesOf(c.rules.map).filter((h) => hexDistance(h, ark) === away && !sameHex(h, c.state.flagship)));
    assert.ok(has(couldBe(c, q), q.signal!));
    assert.deepEqual([canHear(c), takeReading(c, q)], [[], null], 'nothing new to hear from the same hex');
    assert.deepEqual(parse()!.state, c.state);
  }
});

test('a reading takes the ark\'s work, and only one that can tell more is offered', () => {
  const { c, q, at } = tracking(), before = couldBe(c, q), ark = { ...c.state.ark };
  const other = hexesOf(c.rules.map).find((h) => hexDistance(h, ark) === 2 && !has(before, h))!;
  at(other);
  c.state.acted = true;
  assert.equal(takeReading(c, q), null, 'not after other work');
  c.state.acted = false;
  const came = takeReading(c, q)!, after = couldBe(c, q);
  assert.deepEqual(came.quests, [{ id: q.id, how: 'next', heard: { away: hexDistance(other, q.signal!), left: after.length } }]);
  assert.ok(c.state.acted && after.length < before.length && has(after, q.signal!));
  assert.ok(after.every((h) => has(before, h) && hexDistance(h, other) === hexDistance(other, q.signal!)), 'where both agree');
  q.readings = hexesOf(c.rules.map).filter((h) => !sameHex(h, q.signal!)).map((h) => ({ ...h, away: hexDistance(h, q.signal!) }));
  at(ark);
  assert.deepEqual([couldBe(c, q), canHear(c)], [[q.signal], []], 'nothing more to tell');
});

test('what the ark has seen where a signal could come from leaves that hex out, but not ships that move there', () => {
  const { c, q, at } = tracking(), [one, two, three, four] = couldBe(c, q).filter((h) => !sameHex(h, q.signal!)), index = (h: typeof one) => h.row * c.rules.map.width + h.col;
  const kind = (id: string) => ({ kind: id, name: 'X', held: false, guards: c.rules.places.find((p) => p.id === id)!.options.map(() => []) });
  c.state.places = [{ ...one, ...kind('mine') }, { ...two, ...kind('mine') }];
  c.state.noticed = [0];
  c.state.terrain = [{ kind: c.rules.terrain.find((t) => t.blocks && !t.drifts)!.id, hexes: [three, four] }];
  c.state.seen = c.state.seen.filter((i) => ![one, two, three, four].map(index).includes(i));
  c.state.seen.push(index(three));
  assert.deepEqual([one, two, three, four].map((h) => has(couldBe(c, q), h)), [false, true, false, true], 'the player can\'t know of the others');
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
  const { c, q, at } = tracking(), to = q.signal!, side = hexesOf(c.rules.map).find((h) => hexDistance(h, to) === 1)!;
  assert.deepEqual([hasSpot(q), questsHere(c), sameHex(q.at, to)], [false, [], false], 'no mark on the map');
  assert.ok(has(couldBe(c, q), lookAt(c, q)));
  at(side);
  const came = c.move(to) as Outcome;
  assert.deepEqual([came.quests, came.offer, c.state.quests], [[{ id: 'ghost-signal', how: 'done' }], true, []]);
  assert.ok(c.choices.length && c.choices.every((one) => one.signature || c.rules.blueprints.rare.includes(one.id)), 'a ship\'s signature is as rare');
});

test('a signal can be a step before others, and a kept one that could not be is refused', () => {
  const { c, q, parse } = onCard({ steps: [{ ...step, track: { distance: [2, 3] } }, { ...step, hold: 2 }], gives: { metal: 1 } }), good = structuredClone(q);
  assert.ok(parse());
  for (const bad of [{ signal: undefined }, { readings: [] }, { readings: undefined }, { tried: undefined }, { tried: [{ row: -1, col: 0 }] }, { signal: { row: 99, col: 0 } }, { readings: [{ ...good.readings![0], away: 9 }] }]) {
    Object.assign(q, structuredClone(good), bad);
    assert.equal(parse(), null, JSON.stringify(bad));
  }
  Object.assign(q, good);
  c.state.ark = { ...q.signal! };
  arrive(c);
  assert.deepEqual([q.step, q.signal, q.readings, q.tried, q.held !== undefined], [1, undefined, undefined, undefined, true]);
  assert.ok(parse());
  q.signal = { row: 1, col: 1 };
  assert.equal(parse(), null);
});

test('what is looked at for a signal is the nearest hex it could come from, which gives nothing away', () => {
  let elsewhere = 0;
  for (let seed = 1; seed < 9; seed++) {
    const { c, q, at } = tracking(seed);
    at({ row: 1, col: 6 });
    const far = (h: { row: number; col: number }) => hexDistance(h, c.state.ark), seen = lookAt(c, q);
    assert.equal(far(seen), Math.min(...couldBe(c, q).map(far)));
    if (!sameHex(seen, q.signal!)) elsewhere++;
  }
  assert.ok(elsewhere > 0);
});

test('a signal still can\'t come from the flagship\'s home once that has left it', () => {
  const { c, q } = tracking(), [one, two] = couldBe(c, q).filter((h) => !sameHex(h, q.signal!));
  Object.assign(c.state, { flagship: { ...one }, terrain: [], alarm: c.rules.alarm.max });
  const before = couldBe(c, q);
  assert.ok(!has(before, one));
  c.endTurn();
  assert.deepEqual(couldBe(c, q), before);
  c.state.flagship = { ...two };
  assert.deepEqual(couldBe(c, q), before, 'where it is now tells nothing');
});

test('the last ship is back from a quest when the flagship catches the ark, and it is lost only with every ship', () => {
  const near = (c: Campaign) => { const { row, col } = c.state.ark; Object.assign(c.state, { places: [], noticed: [], terrain: [], alarm: c.rules.alarm.max, flagship: { row, col: col + 1 }, hunt: { goal: { row, col } } }); };
  const at = entered(), { c } = at;
  c.state.fleet = [c.state.fleet[0]];
  round(at, 5);
  assert.deepEqual(c.state.fleet, []);
  near(c);
  const news = c.endTurn() as { caught: unknown; came?: Outcome };
  assert.deepEqual([news.caught, news.came!.quests, crews(c)], ['flagship', [{ id: 'tournament', how: 'off', back: 'iron_swarm' }], [5]]);
  assert.match(outcomeText(news.came!, (id) => ships.find((s) => s.id === id), shipped.quests.list), /: called off, as the flagship is here\. The Iron Swarm is back\.$/);
  assert.ok(at.parse());
  const { c: d, q } = on('trojan-freighter');
  lend(d, q, 'chrome_raider');
  near(d);
  const catches = () => { d.endTurn(); return d.settle([d.state.fleet.map(() => 0), d.battle!.teamFleets[1].map(() => 9)]); };
  catches();
  assert.deepEqual([d.state.over, d.state.fleet], [null, []], 'one is still away');
  near(d);
  catches();
  assert.equal(d.state.over, 'lost');
});

test('a signal can\'t come from the flagship, or a place that is uncovered, but from a nebula', () => {
  const { c, q } = tracking(), [one, two, three] = couldBe(c, q).filter((h) => !sameHex(h, q.signal!));
  c.state.flagship = one;
  c.state.places = [{ ...two, kind: 'mine', name: 'X', held: false, guards: c.rules.places.find((p) => p.id === 'mine')!.options.map(() => []) }];
  c.state.terrain = [{ kind: c.rules.terrain.find((t) => t.look === 'nebula')!.id, hexes: [three] }];
  for (const h of [two, three]) c.uncover(h);
  assert.equal(c.isNoticed(c.state.places[0]), false);
  assert.deepEqual([one, two, three].map((h) => has(couldBe(c, q), h)), [false, false, true]);
});

test('no reading while a battle is on', () => {
  const { c, q, at } = tracking(), ark = { ...c.state.ark };
  at(hexesOf(c.rules.map).find((h) => hexDistance(h, ark) === 2 && !has(couldBe(c, q), h) && new Set(couldBe(c, q).map((one) => hexDistance(one, h))).size > 1)!);
  assert.deepEqual(canHear(c), [q]);
  c.state.battle = 'flagship';
  assert.deepEqual(canHear(c), []);
});

test('the step after a signal is where it was found', () => {
  const { c, q } = onCard({ steps: [{ ...step, track: { distance: [2, 3] } }, { ...step, give: { name: 'Pay', metal: 1, crew: 0 } }], gives: { crew: 1 } }), to = q.signal!;
  c.state.ark = { ...to };
  arrive(c);
  assert.deepEqual([q.step, q.at, questsHere(c)], [1, to, [q]]);
});

test('no other quest is drawn on a hidden signal', () => {
  for (let seed = 1; seed < 30; seed++) {
    const { c, q } = tracking(seed), free = c.freeHexes.filter((h) => !sameHex(h, c.state.ark) && !sameHex(h, q.signal!));
    // (All other hexes are taken.)
    c.state.places = free.slice(1).map((h) => ({ ...h, kind: 'mine', name: 'X', held: false, guards: c.rules.places.find((p) => p.id === 'mine')!.options.map(() => []) }));
    takeOn(c, { id: 'smugglers-run' }, c.state.ark);
    assert.deepEqual(c.state.quests![1].at, { row: free[0].row, col: free[0].col });
  }
});

test('a quest that ends where another does is paid once, though the first gives a rare part', () => {
  for (const steps of [[{ ...step, go: { distance: [2, 3] as [number, number] } }], [{ ...step, go: { distance: [2, 3] as [number, number] } }, { ...step, hold: 3 }]]) {
    const other: CampaignQuest = { ...shipped.quests.list[0], id: 'other', ship: undefined, steps, gives: { metal: 100 } };
    const card: CampaignQuest = { ...other, id: 'own', steps: [{ ...step, go: { distance: [2, 3] } }], gives: { refits: 1 } }, c = start([card, other]);
    for (const { id } of [card, other]) takeOn(c, { id }, c.state.ark);
    const [one, two] = c.state.quests!;
    c.state.ark = { ...one.at };
    two.at = { ...one.at };
    const came = arrive(c)!;
    assert.equal(came.fitted?.length, 1);
    assert.deepEqual([came.metal, came.quests!.filter((q) => q.id === 'other').length, c.state.quests!.length], steps.length > 1 ? [0, 0, 1] : [100, 1, 0]);
  }
});

test('nobody calls about the ghost signal when no blueprint has room for an improvement', () => {
  const comes = (room: number) => {
    const c = start([shipped.quests.list.find((q) => q.id === 'ghost-signal')!]), call = callOf(c);
    shipped.blueprints.room = room;
    Object.assign(c.state, { ark: { row: call.row, col: call.col - 1 }, moved: 0 });
    c.move(call);
    return call.quest;
  };
  const { room } = shipped.blueprints;
  try { assert.deepEqual([!!comes(room), !!comes(0)], [true, false]); } finally { shipped.blueprints.room = room; }
});

test('ships that are after the ark for a signal come from the way it could be', () => {
  const chased = shipped.quests.list.find((q) => q.chased)!.chased!, { c, q } = onCard({ steps: [{ ...step, track: { distance: [4, 6] } }], chased, gives: { metal: 1 } }, {}, ['call', 'mine', chased.by]);
  c.state.places = [];
  c.state.noticed = [];
  c.state.terrain = [];
  c.state.ark = { row: 4, col: 6 };
  const free = c.freeHexes.filter((h) => !c.keepsOut(h));
  sendChasers(c, 'own');
  const [chaser] = c.state.places, near = lookAt(c, q), ring = free.filter((h) => hexDistance(h, c.state.ark) === hexDistance(chaser, c.state.ark));
  assert.equal(hexDistance(chaser, near), Math.min(...ring.map((h) => hexDistance(h, near))));
});

test('a round with nobody to beat is won at once, and the ship is home after the last', () => {
  const { c, q } = onCard({ steps: [{ ...step, fight: { name: 'Fly', fly: 'first', guards: { ...guards, chance: 0 }, rounds: [{ score: [0, 99], skill: 'easy' }] } }], gives: { metal: 1 } }), before = structuredClone(c.state.fleet);
  assert.deepEqual((c.fightFor(q) as Outcome).quests![0].rounds, { won: 1, of: 2 });
  assert.deepEqual((c.fightFor(q) as Outcome).quests, [{ id: 'own', how: 'done' }]);
  assert.deepEqual(c.state.fleet, before);
});

test('a kept tournament that could not be is refused, and nobody calls for one who has every rare part', () => {
  const at = entered(), { q, parse } = at;
  round(at, 5);
  const good = structuredClone(q);
  for (const bad of [{ won: 0 }, { won: 3 }, { won: undefined }, { entered: { id: 'nobody', crew: 3 } }, { entered: { id: 'iron_swarm', crew: 0 } }, { entered: { id: 'iron_swarm', crew: 3, perk: 'nonsense' } }]) {
    Object.assign(q, structuredClone(good), bad);
    assert.equal(parse(), null, JSON.stringify(bad));
  }
  Object.assign(q, good);
  assert.ok(parse());
  const comes = (refits: string[]) => {
    const other = start([shipped.quests.list.find((one) => one.id === 'tournament')!]), call = callOf(other);
    Object.assign(other.state, { refits, ark: { row: call.row, col: call.col - 1 }, moved: 0 });
    other.move(call);
    return call.quest?.id;
  };
  const rare = shipped.refits.filter((r) => r.rare).map((r) => r.id);
  assert.deepEqual([comes(rare.slice(1)), comes(rare)], ['tournament', undefined]);
});

test('what is held on to can come before another step, which has its own time', () => {
  const { c, q, parse } = onCard({ turns: 2, steps: [{ ...step, hold: 4 }, { ...step, choose: [{ name: 'Yes', text: '', gives: { metal: 1 } }] }] });
  assert.equal(oddityOf(c), null, 'only cards that say so are odd');
  const { held } = q;
  q.held = -1;
  assert.equal(parse(), null);
  q.held = held;
  Object.assign(c.state, { places: [], noticed: [] });
  for (let i = 0; i < 3; i++) assert.equal(ended(c), undefined);
  assert.deepEqual(ended(c), { ...nothing(), quests: [{ id: 'own', how: 'next' }] });
  assert.ok(parse());
  assert.deepEqual([q.held, questsHere(c)], [undefined, [q]]);
  assert.deepEqual([ended(c), ended(c)], [undefined, undefined], 'its 2 turns');
  assert.ok(parse());
  q.held = 3;
  assert.equal(parse(), null);
  delete q.held;
  assert.equal(ended(c)!.quests![0].how, 'failed');
});

/** A campaign with something odd aboard for 3 turns, whose next battle has this rule. */
function oddly(name: string, seed = 1) {
  const card: CampaignQuest = { ...shipped.quests.list.find((q) => q.id === 'improbable-cargo')!, ship: undefined, gives: { metal: 1 } };
  const c = Campaign.start({ ...shipped, terrain: shipped.terrain.map((one) => ({ ...one, count: 0 })), places: places('call', 'mine', 'patrol'), quests: { ...shipped.quests, list: [card] } }, ships, seed, upgrades), call = callOf(c);
  const patrol = c.state.places.find((p) => p.kind === 'patrol')!, mine = c.state.places.find((p) => p.kind === 'mine')!;
  c.state.ark = c.state.from = { row: call.row, col: call.col };
  call.quest = { id: card.id };
  assert.ok(c.act(0));
  while (oddityOf(c)!.name !== name) c.state.battles++;
  return { c, patrol, mine };
}

test('the battle that ends the last turn of an odd quest still has the rule that was foretold, and the next has none', () => {
  const { c, patrol } = oddly('Slippery space'), parse = (over = {}) => parseCampaign(JSON.stringify({ ...c.state, ...over }), c.rules, ships, upgrades);
  Object.assign(c.state, { places: [], noticed: [] });
  ended(c); ended(c);
  const { row, col } = c.state.ark, next = oddityOf(c)!;
  c.state.places = [{ ...patrol, row, col: col ? col - 1 : col + 1, goal: { row, col } }];
  const news = c.endTurn();
  assert.ok(news && news.caught && news.came!.quests![0].how === 'done');
  assert.deepEqual([c.state.quests, oddityOf(c)], [[], next]);
  for (const s of c.battle!.teamFleets.flat()) assert.equal(s.thrust, shipById(ships, s.id).thrust * 2);
  assert.deepEqual(parse()!.battle, c.battle);
  assert.equal(parse({ odd: 'very' }), null);
  c.settle([crews(c), c.battle!.teamFleets[1].map(() => 0)]);
  assert.deepEqual([oddityOf(c), c.state.odd], [null, undefined]);
});

test('an odd rule comes before what the terrain makes of a battle, but for the energy of a storm', () => {
  const fight = (name: string, kind: string) => {
    const { c, mine } = oddly(name);
    Object.assign(c.state, { ark: { row: mine.row, col: mine.col }, acted: false, busy: false, terrain: [{ kind, hexes: [{ row: mine.row, col: mine.col }] }] });
    assert.equal(c.act(0), 'battle');
    return c.battle!;
  };
  assert.equal(fight('Wrong planet', 'star').setting!.body, 'blackHole');
  assert.equal(fight('Raining rocks', 'star').setting!.body, 'star');
  for (const s of fight('Bottomless batteries', 'storm').teamFleets.flat()) assert.equal(s.energy.regenPerSecond, shipById(ships, s.id).energy.regenPerSecond * 0.5 * 3);
});

test('on the map, a quest is where it goes on, also while a ship is away for it, and what is aboard is with the ark', () => {
  const { c, q } = on('trojan-freighter'), { c: d, q: cargo } = on('improbable-cargo', { ship: 'golden_improbability' });
  assert.ok(lend(c, q, 'chrome_raider'));
  c.state.ark = { row: 0, col: 0 };
  d.state.ark = { row: 0, col: 0 };
  assert.deepEqual([lookAt(c, q), lookAt(d, cargo)], [q.at, d.state.ark]);
  assert.notDeepEqual(q.at, c.state.ark);
});

test('more rocks than anywhere come with the rules that promise them', () => {
  const atTheStart = (key: string, v: unknown) => (key === 'storm' ? undefined : v); // (a storm has more in the end)
  const most = Math.max(...JSON.stringify([shipped.terrain, shipped.places, shipped.quests.list], atTheStart).match(/(?<="asteroids":)[\d.]+/g)!.map(Number));
  const rocky = shipped.quests.oddities.filter((o) => /rocks/i.test(o.name));
  assert.equal(rocky.length, 2);
  for (const { name, setting } of rocky) assert.ok(setting!.asteroids! > most, name);
});

test('odd rules come in another order in another campaign, and patrols are after what is odd', () => {
  const order = (seed: number) => { const { c } = oddly('Slippery space', seed); return shipped.quests.oddities.map((_, i) => { c.state.battles = i; return oddityOf(c)!.name; }).join(); };
  assert.ok(new Set([1, 2, 3, 4].map(order)).size > 1);
  const { c, patrol } = oddly('Slippery space');
  Object.assign(patrol, { row: 0, col: 12 });
  c.endTurn();
  assert.deepEqual(patrol.goal, c.state.ark);
});

test('a kept campaign with nonsense for quests is refused', () => {
  const { c, q } = on('last-duel', { ship: 'kharr_raptor' }), parse = (over: object) => parseCampaign(JSON.stringify({ ...c.state, ...over }), c.rules, ships, upgrades);
  assert.deepEqual(parse({})!.state, c.state);
  for (const quest of [{ id: 'nothing' }, { ship: 'nobody' }, { ship: undefined }, { step: 3 }, { step: 1 }, { at: { row: 99, col: 0 } }, { until: 'x' }, { taken: -1 }, { held: 4 }, { guards: ['nobody'] }, { crew: -1 }, { target: { row: -1, col: 0 } }, { lent: { id: 'iron_swarm', crew: 3, back: 4 } }]) {
    assert.equal(parse({ quests: [{ ...q, ...quest }] }), null, JSON.stringify(quest));
  }
  for (const over of [{ quests: 3 }, { quests: [q, q] }, { called: [3] }, { wrecked: ['nobody'] }, { battle: { quest: 'last-duel' } }, { battle: { quest: 'nothing' } }]) assert.equal(parse(over), null, JSON.stringify(over));
  const place = c.state.places[0];
  for (const over of [{ weak: 0 }, { weak: 2 }, { quest: { id: 'lifeboat' } }]) assert.equal(parse({ places: [{ ...place, ...over }] }), null, JSON.stringify(over));
});

// ---------------------------------------------------------------- cards that a mod may have

/** A campaign with a quest of these steps and gifts, taken on. */
function onCard(over: Partial<CampaignQuest>, about: Omit<Call, 'id'> = {}, kinds = ['call', 'barracks', 'mine']) {
  const card: CampaignQuest = { ...shipped.quests.list[0], id: 'own', ship: undefined, ...over }, rules = { ...shipped, places: places(...kinds), quests: { ...shipped.quests, list: [card, ...shipped.quests.list] } };
  const c = Campaign.start(rules, ships, 1, upgrades), call = callOf(c);
  c.state.ark = c.state.from = { row: call.row, col: call.col };
  call.quest = { id: 'own', ...about };
  assert.ok(c.act(0));
  return { c, q: c.state.quests![0], parse: (list = rules.quests.list) => parseCampaign(JSON.stringify(c.state), { ...rules, quests: { ...rules.quests, list } }, ships, upgrades), card };
}
const step = { text: 'Now this' }, guards = { ships: [1, 1] as [number, number], score: [0, 99] as [number, number], skill: 'easy' as const, hazards: 'low' as const };
const ended = (c: Campaign) => (c.endTurn() as { came?: Outcome }).came;

test('guards are short of crew for one battle only', () => {
  const c = start(), mine = c.state.places.find((p) => p.kind === 'mine')!;
  mine.weak = 0.5;
  c.state.ark = { row: mine.row, col: mine.col };
  c.act(0);
  c.settle([crews(c), c.battle!.teamFleets[1].map(() => 3)]);
  assert.equal(mine.weak, undefined);
});

test('a ship that is lent gets what its blueprint does, and has no more crew than there is room for', () => {
  for (const [improvement, crew] of [['stripped', 10], ['bunks', 15]] as const) {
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
  assert.equal(parseCampaign(JSON.stringify(c.state), c.rules, ships, upgrades)!.state.quests![0].lent!.crew, shipById(ships, 'chrome_raider').crew);
});

test('of ships of one kind the last is lent', () => {
  const { c, q } = on('trojan-freighter');
  c.state.fleet = [{ id: 'iron_swarm', crew: 5 }, { id: 'iron_swarm', crew: 2 }];
  lend(c, q, 'iron_swarm');
  assert.deepEqual([crews(c), q.lent!.crew], [[5], 2]);
});

test('what somebody calls for is another quest once the player has done without it', () => {
  const hear = (quest: Call, change: (c: Campaign) => void) => {
    const c = start(), call = callOf(c);
    call.quest = quest;
    c.state.ark = { row: call.row, col: call.col - 1 };
    change(c);
    c.move(call);
    return call.quest;
  };
  const mine = start().state.places.find((p) => p.kind === 'mine')!, target = { row: mine.row, col: mine.col }, trojan = { id: 'trojan-freighter', target }, wings = { id: 'borrowed-wings', ship: 'mire_leech' }, friend = { id: 'old-friends', ship: 'mire_leech' };
  assert.deepEqual(hear(trojan, () => {}), trojan);
  assert.notDeepEqual(hear(trojan, (c) => { c.placeAt(target)!.held = true; }), trojan);
  assert.deepEqual(hear(wings, () => {}), wings);
  assert.notDeepEqual(hear(wings, (c) => { c.state.blueprints.push('mire_leech'); }), wings);
  assert.deepEqual(hear(friend, (c) => { c.state.wrecked = ['mire_leech']; c.state.blueprints.push('mire_leech'); }), friend);
});

test('a ship can be lent before the last step, whose time goes on once it is back', () => {
  const { c, q } = onCard({ turns: 2, steps: [{ ...step, lend: 3 }, { ...step, choose: [{ name: 'Yes', text: '', gives: { metal: 1 } }] }] });
  lend(c, q, 'chrome_raider');
  ended(c); ended(c);
  assert.deepEqual(ended(c), { ...nothing(), quests: [{ id: 'own', how: 'next', back: 'chrome_raider' }] });
  ended(c);
  assert.equal(choose(c, q, 0)?.metal, 1);
});

test('the hex to go to is never the one where the ark is', () => {
  for (let turn = 1; turn < 60; turn++) {
    const { c, q } = onCard({ steps: [{ ...step, lend: 1 }, { ...step, go: { distance: [0, 1] } }] });
    c.state.turn = turn;
    lend(c, q, 'chrome_raider');
    c.state.ark = { row: 2, col: 6 };
    ended(c);
    assert.ok(!sameHex(q.at, c.state.ark));
  }
});

test('only a place that can be held is weakened, whatever is on its hex by the end', () => {
  const { c, q } = on('trojan-freighter', { target: { row: 0, col: 9 } });
  const patrol = { row: 0, col: 9, kind: 'barracks', name: 'Stay', guards: c.rules.places.find((p) => p.id === 'barracks')!.options.map(() => []), held: false };
  c.state.places = [patrol];
  lend(c, q, 'chrome_raider');
  ended(c); ended(c);
  assert.equal(ended(c)!.weakened, undefined);
});

test('a battle with nobody to beat is won at once, and one that is kept without anybody is refused', () => {
  const { c, q, parse } = onCard({ ship: 'new', steps: [{ ...step, fight: { name: 'Fly', fly: 'ship', guards: { ...guards, chance: 0 } } }], gives: { ship: true } }, { ship: 'mire_leech' });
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
  const fight = { ...step, fight: { name: 'Fly', fly: 'ship' as const, guards } }, { c, q } = onCard({ ship: 'new', steps: [fight, fight], gives: { ship: true } }, { ship: 'mire_leech' });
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
    const { c, q } = onCard({ steps: [{ ...step, fight: { name: 'Go', guards: { ...guards, ships: [2, 2] } } }], gives: { crew: 4 } });
    q.guards = ['mire_leech', 'mire_leech'];
    c.state.scans = { mire_leech: c.rules.blueprints.scans - 1 };
    c.fightFor(q);
    const came = c.settle([crews(c).map((n, i) => (i ? n : shipById(ships, c.state.fleet[0].id).crew + 3)), [0, left]]);
    assert.deepEqual([came.quests![0].how, came.won, came.crew, came.blueprints], [left ? 'failed' : 'done', left ? undefined : true, left ? 3 : 7, ['mire_leech']]);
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

test('a kept campaign goes on without the card of a quest that is over, but not of one that is under way', () => {
  const { c, q, parse, card } = onCard({ steps: [{ ...step, fight: { name: 'Go', guards } }] });
  assert.ok(parse());
  assert.equal(parse([{ ...card, steps: [{ ...step, fight: { name: 'Go', ship: true, guards } }] }]), null, 'it has no ship to be about');
  assert.equal(parse(shipped.quests.list), null);
  c.state.battle = { quest: 'own' };
  assert.ok(parse());
  c.state.fleet = [];
  assert.equal(parse(), null, 'nobody can fight');
  c.state.battle = null;
  assert.equal(c.fightFor(q), false);
  c.state.quests = [];
  assert.ok(parse(shipped.quests.list));
});

test('which quest a call is about, and which ship or place that is about', () => {
  const [duel, second] = shipped.quests.list, wings = { ...second, score: [20, 22] as [number, number] };
  const friends = shipped.quests.list.find((q) => q.id === 'old-friends')!, trojan = shipped.quests.list.find((q) => q.id === 'trojan-freighter')!;
  const draw = (list: CampaignQuest[], change: (c: Campaign) => void = () => {}, seed = 1) => {
    const c = start(list, seed), call = callOf(c);
    c.state.ark = { row: call.row, col: call.col - 1 };
    change(c);
    c.move(call);
    return { c, quest: call.quest };
  };
  for (let seed = 0; seed < 20; seed++) {
    const { ship } = draw([wings], undefined, seed).quest!, { score } = shipById(ships, ship!);
    assert.ok(score >= 20 && score <= 22, `${ship}: ${score}`);
    assert.equal(draw([duel, { ...wings, id: duel.id }], undefined, seed).quest?.ship, duel.ship, 'the first card of an id');
  }
  assert.equal(draw([friends], (c) => { c.state.wrecked = ['iron_swarm', 'mire_leech']; }).quest!.ship, 'mire_leech', 'the last');
  assert.equal(draw([wings], (c) => { c.state.places.push({ row: 0, col: 9, kind: 'call', name: '', guards: [[]], held: false, quest: { id: wings.id, ship: 'mire_leech' } }); }).quest, undefined, 'one waits elsewhere already');
  const put = (c: Campaign) => { const [a, b] = c.state.places.filter((p) => p.kind !== 'call'), { row, col } = callOf(c); Object.assign(a, { row, col: col + 6 }); Object.assign(b, { row, col: col + 2, held: false }); return [a, b]; };
  const [[far, near], [other, emptied]] = [draw([trojan], put), draw([trojan], (c) => { for (const g of put(c)[1].guards) g.length = 0; })].map(({ c, quest }) => [quest!.target, c.state.places.filter((p) => p.kind !== 'call')[1]]);
  assert.ok(sameHex(far as never, near as never), 'the nearest');
  assert.ok(!sameHex(other as never, emptied as never), 'that has guards');
});

test('nothing is lent or chosen from afar, and a call can alarm the Dominion', () => {
  const { c, q } = on('trojan-freighter');
  c.state.ark = { row: 0, col: 7 };
  assert.ok(!lend(c, q, 'chrome_raider'));
  Object.assign(q, { id: 'lifeboat', step: 1, at: { row: 2, col: 2 } });
  assert.equal(choose(c, q, 0), null);
  const d = start(), call = callOf(d);
  Object.assign(d.rules.places.find((p) => p.id === 'call')!, { alarm: 3 });
  d.state.ark = { row: call.row, col: call.col };
  call.quest = { id: 'lifeboat' };
  d.act(0);
  assert.equal(d.state.alarm, 3);
});

test('two things that came at once are added up', () => {
  assert.deepEqual(both({ ...nothing(), metal: 1, crew: 2, blueprints: ['a'], lost: ['x'], offer: true, joined: ['j'] }, { ...nothing(), metal: 3, crew: 4, blueprints: ['b'], joined: ['k'] }),
    { metal: 4, crew: 6, blueprints: ['a', 'b'], lost: ['x'], offer: true, joined: ['j', 'k'] });
});

const waiting = () => [{ name: 'Plan B', wins: 4 }];
const told = (o: Outcome | null | undefined) => outcomeText(o!, (id) => ships.find((s) => s.id === id), shipped.quests.list);

test('an ace who waits leaves the ship of a tournament alone until it is home, and the player is told of the ship they get', () => {
  const at = entered(), { c, q } = at;
  c.state.fleet = [c.state.fleet[0]];
  c.state.waiting = waiting();
  round(at, 6);
  assert.deepEqual([q.entered!.name, c.state.waiting], [undefined, waiting()]);
  round(at, 6);
  const came = round(at, 6);
  assert.deepEqual([came.boarded, c.state.waiting], [undefined, waiting()], 'it has won three itself by then, and is an ace');
  assert.equal(c.state.fleet[0].wins, 3);
});

test('an ace who waits gets the ship that a quest gives', () => {
  const c = start(), call = callOf(c);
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
  assert.deepEqual([came.boarded, c.state.fleet.map((s) => s.name), c.state.waiting], [[{ id: 'iron_swarm', name: 'Plan B' }], ['Last Word', 'Plan B'], undefined]);
  assert.match(told(came), /Plan B flies the Iron Swarm now\./);
});

test('what came of two things tells of the pods of both', () => {
  const [a, b] = ['A', 'B'].map((name) => ({ ...nothing(), gotOut: [name], boarded: [{ id: 'iron_swarm', name }] }));
  const all = both(a, b)!;
  assert.deepEqual([all.gotOut, all.boarded!.map((s) => s.name)], [['A', 'B'], ['A', 'B']]);
});

test('an ace who waits gets the ship that comes home from a quest, and the news of the turn says so', () => {
  const c = start(), [first] = c.state.fleet;
  c.state.fleet = [{ ...first, name: 'Last Word', wins: 3 }];
  c.state.waiting = waiting();
  const card = shipped.quests.list.find((q) => q.steps.some((s) => s.lend))!;
  c.state.quests = [{ id: card.id, step: card.steps.findIndex((s) => s.lend), at: { row: 0, col: 0 }, until: 20, lent: { id: 'starwing_brawler', crew: 9, wins: 2, back: c.state.turn + 1 } }];
  const news = c.endTurn();
  assert.ok(news && news.came);
  assert.match(told(news.came), /Plan B flies the Starwing Brawler now\./);
  assert.deepEqual(c.state.fleet.map((s) => [s.name, s.wins]), [['Last Word', 3], ['Plan B', 4]]);
});
