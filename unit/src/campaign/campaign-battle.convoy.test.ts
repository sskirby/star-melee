// What the campaign makes of a convoy (src/campaign/campaign-battle.ts): what it brings, where it flies, and what the player reads of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Campaign, parseCampaign } from '../../../src/campaign/campaign.ts';
import { campaignRules, type CampaignRules } from '../../../src/config/campaign-rules.ts';
import { wayOf } from '../../../src/campaign/dominion.ts';
import { battleResult, headingText, hexInfo, holdText, optionText, outcomeText } from '../../../src/campaign/campaign-words.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { hexDistance, hexesOf, type Hex } from '../../../src/maths/hex.ts';
import { World } from '../../../src/sim/sim.ts';
import { damageTransport } from '../../../src/sim/convoy.ts';
import { byId } from '../sim/arena.ts';
import { flyBattle } from './campaign-player.ts';
import { readJson } from '../../support/helpers.ts';
import { wellEquipped } from './equipped.ts';
import { battle, until } from '../sim/convoy.set-up.ts';

const loaded = loadConfig(readJson), { ships, game } = loaded, campaign = campaignRules(loaded);
const A = byId('iron_swarm'), C = byId('talon_interceptor'), spec = campaign.convoys, kind = campaign.places.find((p) => p.id === 'convoy')!;
const ship = (id: string) => ships.find((s) => s.id === id);
const stop = (w: World) => damageTransport(w, w.transports[0], 1e6);

test('the text over the fight counts them, until it is over', () => {
  const w = battle();
  assert.equal(holdText(w), '3 transports to stop');
  until(w, () => w.transports.length > 0);
  stop(w);
  assert.equal(holdText(w), '2 to stop, 1 stopped');
  until(w, () => w.convoys[0].away === 1);
  assert.equal(holdText(w), '1 to stop, 1 stopped, 1 got away');
  until(w, () => w.held);
  assert.equal(holdText(w), '');
});

// ---------------------------------------------------------------- in the campaign

/** A campaign with the ark at a convoy that these ships escort. */
function there(guards = [A.id, C.id], change: (rules: CampaignRules) => void = () => {}): Campaign {
  const rules: CampaignRules = { ...structuredClone(campaign), terrain: [], places: [{ ...structuredClone(kind), count: 1 }] };
  change(rules);
  const c = wellEquipped(Campaign.start(rules, ships, 1)), [p] = c.state.places;
  c.state.ark = { row: p.row, col: p.col };
  p.guards = [guards];
  return c;
}
const beside = (c: Campaign, at: Hex) => hexesOf(c.rules.map).find((h) => hexDistance(h, at) === 1)!;
const full = (c: Campaign) => c.state.fleet.map((s) => s.crew), { transports, all } = kind.options[0].guards!.convoy!, { crew } = kind.options[0].gives as { crew: number };

/** The ark's ships have fought a convoy, lost none, and stopped this many of its transports. */
function stoppedConvoy(stopped: number) {
  const c = there(), had = c.state.crew;
  c.act(0);
  const fought = c.battle!.convoy, came = c.settle([full(c), [A.crew, 0]], 2, true, stopped);
  return { c, had, fought, came };
}
const aces = (c: Campaign) => c.state.fleet.filter((s) => s.name).length;
for (let stopped = 1; stopped <= transports; stopped++) {
  const every = stopped === transports, what = `with ${stopped} of ${transports} transports stopped`;

  test(`${what}, their crew comes aboard, and the convoy is gone`, () => {
    const { c, had, fought } = stoppedConvoy(stopped);
    assert.deepEqual(fought, { side: 1, count: transports, spec });
    assert.equal(c.state.crew - had, stopped * crew);
    assert.equal(c.state.places.length, 0);
  });

  test(`${what}, the fleet ${every ? 'gets an ace' : 'gets no ace'}`, () => {
    assert.equal(aces(stoppedConvoy(stopped).c), every ? all!.aces : 0);
  });

  test(`${what}, the player reads how many were stopped and the crew they brought`, () => {
    const says = outcomeText(stoppedConvoy(stopped).came, ship, campaign.quests.list);
    assert.ok(says.startsWith(every ? 'You stopped every transport. You got 36 crew' : `You stopped ${stopped} of ${transports} transports. You got ${stopped * crew} crew`), says);
  });

  test(`${what}, only the ship that was beaten gives a scan, and both that flew count a win`, () => {
    const { c, came } = stoppedConvoy(stopped);
    assert.deepEqual(came.scanned?.map((s) => s.id), [C.id]);
    assert.ok(c.state.fleet.slice(0, 2).every((s) => s.wins === 1));
  });

  test(`${what}, the result is a stopped convoy, and the campaign can be saved`, () => {
    const { c } = stoppedConvoy(stopped);
    assert.equal(battleResult(c, 'won', true, true).title, 'Convoy stopped');
    assert.ok(parseCampaign(JSON.stringify(c.state), c.rules, ships));
  });
}

test('a convoy that got away is gone, with nothing won but scans', () => {
  const c = there(), had = c.state.crew, { ark } = c.state;
  c.act(0);
  const came = c.settle([full(c), [A.crew, 0]], 2, true, 0);
  assert.deepEqual([c.state.crew, c.state.places.length, c.state.fleet.some((s) => s.wins || s.name)], [had, 0, false]);
  assert.match(outcomeText(came, ship, campaign.quests.list), /^Every transport got away\./);
  assert.deepEqual(c.state.ark, ark);
  assert.equal(battleResult(c, 'lost', true, true).title, 'The convoy got away');
  c.state.fleet = [{ id: 'mire_leech', crew: 1 }];
  assert.deepEqual(battleResult(c, 'drawn', false, true), { title: 'Nobody is left', sub: 'The ark falls back.' });
});

test('with every ship of the ark\'s lost, those stopped are still won, and the convoy is off', () => {
  for (const [stopped, left] of [[2, A.crew], [transports, A.crew], [1, 0]]) {
    const c = there(), had = c.state.crew, from = c.state.from = beside(c, c.state.ark);
    c.act(0);
    const came = c.settle([full(c).map(() => 0), [left, 0]], 3, false, stopped);
    assert.deepEqual([c.state.crew - had, c.state.places.length, c.state.fleet.length], [stopped * crew, 0, 0]);
    assert.deepEqual([c.state.ark.row, c.state.ark.col], [from.row, from.col], 'the ark falls back');
    assert.match(outcomeText(came, ship, campaign.quests.list), /^You stopped .* You lost the /);
    assert.ok(parseCampaign(JSON.stringify(c.state), c.rules, ships));
  }
});

test('ships that stop a transport and leave before the convoy is through count no win', () => {
  const c = there();
  c.act(0);
  c.settle([full(c), [A.crew, C.crew]], 2, false, 1);
  assert.deepEqual(c.state.fleet.map((s) => s.wins), c.state.fleet.map(() => undefined));
});

test('with none stopped it flies on, with the escort that is left, or for good', () => {
  for (const left of [[A.crew, 0], [0, 0]]) {
    const c = there();
    c.act(0);
    c.settle([full(c).map(() => 0), left], 3, false);
    assert.deepEqual(c.state.places.map((p) => p.guards), left[0] ? [[[A.id]]] : []);
  }
});

/** A convoy that the ark sees from 3 rows away. */
function fromAfar() {
  const c = there(), [p] = c.state.places;
  c.state.ark = { row: (p.row + 3) % c.rules.map.height, col: p.col };
  c.uncover(p);
  return { c, p };
}
/** All that the panel says of it. */
function panelOf({ c, p }: ReturnType<typeof fromAfar>): string {
  const { text, facts } = hexInfo(c, p, ship);
  return [text, ...facts.flat()].join(' ');
}

test('the player reads that the transports are unarmed, and have to be stopped by their engines', () => {
  const said = panelOf(fromAfar());
  assert.match(said, /3 unarmed transports.*shoot out the engines/);
});

test('from afar the player does not read what the transports carry', () => {
  assert.doesNotMatch(panelOf(fromAfar()), /prisoner|12 crew|\bace\b/);
});

test('the choice to fight a convoy says what each transport and all of them bring, and the escort', () => {
  const { c, p } = fromAfar();
  assert.equal(optionText(c, p, kind.options[0], 0), '12 crew for each of the 3 transports that you stop and an ace pilot if you stop them all, escorted by 2 ships');
});

/**
 * A convoy that does not hunt has had 40 turns, with the ark in its way whenever it could be. `each` looks after every
 * turn. `was`: where the convoy started.
 */
function inItsWay(each: (c: Campaign, p: Campaign['state']['places'][number]) => void = () => {}) {
  const c = there(undefined, (rules) => { rules.patrols.huntFrom = 0; }), [p] = c.state.places, was = { row: p.row, col: p.col };
  c.state.ark = hexesOf(c.rules.map).find((h) => hexDistance(h, p) === 1)!;
  c.state.alarm = 0;
  for (let k = 0; k < 40; k++) {
    // The ark stands in its way, whenever it can.
    const next: Hex | undefined = wayOf(c, p)[0];
    if (next && !c.placeAt(next)) c.state.ark = { row: next.row, col: next.col };
    assert.ok(c.endTurn());
    each(c, p);
    c.state.alarm = 0;
  }
  return { c, p, was };
}
/** Then the ark moved well out of its way, and a turn passed. */
function wayCleared() {
  const all = inItsWay(), { c, p } = all;
  c.state.ark = { ...hexesOf(c.rules.map).find((h) => hexDistance(h, p) > 4 && !wayOf(c, p).some((w) => hexDistance(w, h) < 2))! };
  c.endTurn();
  return all;
}

test('a convoy never runs into the ark, nor tells where it is', () => {
  inItsWay((c) => assert.deepEqual([c.battle, c.state.trail ?? null], [null, null]));
});

test('a convoy never comes for the ark', () => {
  inItsWay((c, p) => assert.ok(!hexDistance(p, p.goal!) || hexDistance(p.goal!, c.state.ark), 'the ark is never what it is after'));
});

test('a convoy waits while the ark is in its way', () => {
  const { p, was } = inItsWay();
  assert.deepEqual({ row: p.row, col: p.col }, was);
});

test('a convoy goes on once the way is clear', () => {
  const { p, was } = wayCleared();
  assert.equal(hexDistance(p, was), 1);
});

test('where the ark was last seen is nothing to a convoy', () => {
  const { c, p } = wayCleared(), { goal } = p;
  c.state.trail = { ...beside(c, p) };
  c.endTurn();
  assert.deepEqual(p.goal, goal);
});

test('a convoy takes another goal than the hex that the ark is on', () => {
  for (let seed = 1; seed <= 600; seed++) {
    const c = there(), [p] = c.state.places, far = hexesOf(c.rules.map).filter((h) => hexDistance(h, p) > 4);
    c.state.seed = seed;
    c.state.ark = { ...far[seed % far.length] };
    p.goal = seed % 2 ? { ...c.state.ark } : { row: p.row, col: p.col }; // (or it is there, and takes a new one)
    c.endTurn();
    assert.ok(hexDistance(p.goal!, c.state.ark) > 0, `${seed}`);
  }
});

test('a convoy that is headed for the hex where the ark is, or was, isn\'t said to look for it', () => {
  const c = there(), [p] = c.state.places, goal = hexesOf(c.rules.map).find((h) => hexDistance(h, p) === 4)!;
  p.goal = { ...goal };
  c.state.ark = { ...goal };
  assert.match(headingText(c, p), /^where the ark is, /);
  c.state.ark = { ...beside(c, goal) };
  c.state.trail = { ...goal };
  assert.match(headingText(c, p), /^(empty|unexplored) space, /);
});

/** A convoy of two, as a mod has it: what one ship escorts, and what each transport (`gives`) and all of them (`all`) bring. */
const modded = (gives: object, all: object, more = {}) => there([A.id], (rules) => { rules.places[0].options = [{ ...kind.options[0], ...more, gives, guards: { ...kind.options[0].guards!, convoy: { transports: 2, all } } }]; });
/** Win that fight, with this many transports stopped. */
const done = (c: Campaign, stopped: number) => { c.act(0); return c.settle([full(c), [0]], 2, true, stopped); };

test('a mod\'s gifts for each transport and for all of them come as one', () => {
  const c = modded({ crew: 1, blueprints: 1 }, { crew: 5, blueprints: 1 }), had = c.state.crew, came = done(c, 2);
  assert.equal(c.state.crew - had, 7);
  assert.equal(new Set(came.blueprints).size, came.blueprints.length, 'none twice');
});

for (const stopped of [0, 1]) {
  test(`a convoy to hold, with ${stopped} transports stopped, is ${stopped ? 'yours' : 'not yours'}`, () => {
    const c = modded({ crew: 1 }, {}, { holds: true }), [p] = c.state.places;
    done(c, stopped);
    assert.equal(!!p.held, stopped > 0);
  });
}

test('a convoy whose transports bring nothing by themselves says what all of them bring', () => {
  const c = modded({}, { aces: 1 }), [p] = c.state.places;
  assert.equal(optionText(c, p, c.kindOf(p).options[0], 0), 'an ace pilot if you stop them all, escorted by 1 ship');
});

test('the player hears which ship has an ace now that every transport was stopped', () => {
  const { c, came } = stoppedConvoy(transports), ace = c.state.fleet.find((s) => s.name)!, says = outcomeText(came, ship, campaign.quests.list);
  assert.ok(says.includes(`The ${ship(ace.id)!.name} is an ace now: ${ace.name}.`), says);
});

test('the player hears of an ace pilot who finds no ship without one', () => {
  const c = there();
  for (const s of c.state.fleet) s.name = 'Ace';
  c.act(0);
  const says = outcomeText(c.settle([full(c), [0, 0]], 2, true, transports), ship, campaign.quests.list);
  assert.ok(says.endsWith('An ace pilot was aboard, but you have no ship without one.'), says);
});

test('computer crews stop some of the transports of a convoy', () => {
  let stopped = 0;
  for (let seed = 1; seed < 5; seed++) {
    const c = there([A.id]);
    c.state.seed = seed;
    c.act(0);
    stopped += flyBattle(game, c.battle!)[3] ?? 0;
  }
  assert.ok(stopped >= 4, `${stopped} of 12`);
});
