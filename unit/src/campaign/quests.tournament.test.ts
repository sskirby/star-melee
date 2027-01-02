// The campaign's quests (src/campaign/quests.ts): the tournament, and other duels of several rounds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { modChoices } from '../../../src/campaign/ark-mods.ts';
import { Campaign, type Outcome } from '../../../src/campaign/campaign.ts';
import { giveFor, stepOf, walkAway } from '../../../src/campaign/quests.ts';
import { shipById } from '../../support/helpers.ts';
import { arkAt } from './ark.set-up.ts';
import { crews, endFight } from './fight-result.set-up.ts';
import { reload, cameOfTurn } from './state.set-up.ts';
import {
  ALL_MODS,
  callOf,
  draw,
  entered,
  guards,
  on,
  onCard,
  round,
  shipped,
  ships,
  step,
  written,
} from './quests.set-up.ts';
import { choosePerk, newAce, winsForAce } from '../../../src/campaign/aces.ts';
import { improveBlueprint } from '../../../src/campaign/blueprints.ts';
import { builtAs } from '../../../src/campaign/fleet.ts';
import { foeName } from '../../../src/campaign/fight-cause.ts';
import type { QuestState } from '../../../src/campaign/quest-state.ts';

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

/** The ark has moved to the hex before. */
const leave = (c: Campaign) => arkAt(c, { row: c.state.ark.row, col: c.state.ark.col - 1 });

test("the tournament can't be paid from afar", () => {
  const { c, q } = canPay();
  leave(c);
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
  endFight(c, { ours: [4], theirs: [0], flew: 1 });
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
  const { c } = oneDuelWon();
  assert.deepEqual(reload(c)!.state, c.state);
});

test('tournament: a campaign can be kept before the last duel', () => {
  const { c } = secondDuel();
  endFight(c, { ours: [4], theirs: [0], flew: 1 });
  assert.deepEqual(reload(c)!.state, c.state);
});

test('tournament: the next duel is in the same turn, for the same ship with the crew it has left', () => {
  const { c, first, foes } = secondDuel();
  assert.ok(reload(c), 'also during a fight');
  assert.deepEqual(
    c.fight!.teamFleets.map((f) => f.map((s) => [s.id, s.aboard])),
    [[[first.id, 6]], [[foes[1], undefined]]],
  );
});

test('tournament: the second duel is against an easy challenger, with no help from the ark', () => {
  const { c } = secondDuel();
  assert.deepEqual(
    [c.fight!.seats.map((s) => s.skill), c.fight!.help, foeName(c)],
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

test('nobody walks away from the tournament before the first duel', () => {
  const { c, q } = entered();
  assert.equal(walkAway(c, q), null, 'nobody has flown yet');
});

/** The first duel was fought, and the ship came out of it with 2 crew. */
function betweenDuels() {
  const at = entered();
  round(at, 2);
  delete at.c.state.busy;
  return at;
}

test("the player can't walk away from a tournament from afar", () => {
  const { c, q } = betweenDuels();
  leave(c);
  assert.equal(walkAway(c, q), null);
});

test('between two duels the player can walk away with the ship', () => {
  const at = entered(),
    { c, q } = at,
    n = c.state.fleet.length,
    offers = c.state.modOffers?.length;
  round(at, 2);
  delete c.state.busy;
  assert.deepEqual(walkAway(c, q)!.quests, [{ id: 'tournament', how: 'left', back: 'iron_swarm' }]);
  assert.deepEqual(
    [c.state.quests, c.state.fleet.length, c.state.fleet[0].crew, c.state.modOffers?.length, c.state.busy],
    [[], n, 2, offers, true],
    'the first of the fleet again',
  );
});

for (const [what, ours, theirs] of [
  ['is lost', 0, 3],
  ['neither ship survives', 0, 0],
] as const) {
  test(`a duel that ${what} is the end of the tournament`, () => {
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
  });
}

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

/** The ship of the fleet has entered alone, and won the first duel with 5 crew. */
function lastShipEntered() {
  const at = entered();
  at.c.state.fleet = [at.c.state.fleet[0]];
  round(at, 5);
  return at;
}
/** The tournament's time runs out, with nothing that moves about to get in the way. */
function timeUp(c: Campaign, q: QuestState) {
  c.state.places = c.state.places.filter((p) => !c.kindOf(p).moves);
  c.state.turn = q.until;
  return cameOfTurn(c);
}

test('the last ship can enter', () => {
  const { c } = lastShipEntered();
  assert.deepEqual(c.state.fleet, []);
  assert.ok(reload(c));
});

test('the last ship is back with the fleet when the time is up', () => {
  const at = lastShipEntered(),
    { c, q } = at;
  round(at, 4);
  assert.deepEqual(timeUp(c, q)!.quests, [{ id: 'tournament', how: 'failed', back: 'iron_swarm' }]);
  assert.deepEqual([c.state.quests, crews(c)], [[], [4]]);
});

test("a ship that is back because the time is up doesn't take the lead", () => {
  const at = entered(),
    { c, q } = at;
  round(at, 3);
  timeUp(c, q);
  assert.deepEqual(
    c.state.fleet.map((s) => s.id),
    ['chrome_raider', 'starwing_brawler', 'iron_swarm'],
  );
});

/** The first duel was won by a ship that needed that one win to be an ace. `bunks`: the first perk it may choose. */
function newAceBetweenDuels() {
  const at = entered(),
    { c, q } = at;
  Object.assign(c.state.fleet[0], { wins: winsForAce(c) - 1 });
  round(at, 3);
  const [bunks] = newAce(c)!.perks,
    full = builtAs(c, q.entered!).crew;
  return { ...at, bunks, full };
}

test('an ace in the middle of a tournament can choose its perk', () => {
  const { c, q, bunks } = newAceBetweenDuels();
  assert.equal(newAce(c)!.ship, q.entered);
  assert.ok(choosePerk(c, bunks.id));
  assert.equal(q.entered!.perk, bunks.id);
});

test('nobody mends the ship between two duels, whatever it gets', () => {
  const { c, q, bunks, full } = newAceBetweenDuels();
  choosePerk(c, bunks.id);
  c.state.offers = [['bunks', 'armor']];
  improveBlueprint(c, 'iron_swarm', 'bunks');
  assert.deepEqual([c.state.improved, q.entered!.crew], [{ iron_swarm: ['bunks'] }, 3]);
  assert.ok(builtAs(c, q.entered!).crew > full);
});

test('nobody pays to enter without a ship', () => {
  const { c, q } = on('tournament'),
    [ship] = c.state.fleet;
  c.state.fleet = [];
  const { metal } = c.state;
  giveFor(c, q);
  assert.deepEqual([q.step, c.state.metal], [0, metal]);
  c.state.fleet = [ship];
  giveFor(c, q);
  assert.equal(q.step, 1);
});

test('a call for the tournament, whose prize is gone, is for something else', () => {
  const { quest } = draw(undefined, (c) => {
    callOf(c).quest = { id: 'tournament' };
    c.state.mods = ALL_MODS;
  });
  assert.ok(quest!.id !== 'tournament');
});

for (const [mods, what, quest] of [
  [ALL_MODS.slice(1), 'for one who lacks a rare part', 'tournament'],
  [ALL_MODS, 'for one who has every rare part', undefined],
] as const) {
  test(`somebody ${quest ? 'calls' : "doesn't call"} about the tournament ${what}`, () => {
    const card = shipped.quests.list.find((one) => one.id === 'tournament')!;
    const drawn = draw([card], (c) => {
      c.state.mods = [...mods];
    });
    assert.equal(drawn.quest?.id, quest);
  });
}

for (const bad of [
  { won: 0 },
  { won: 3 },
  { won: undefined },
  { entered: { id: 'nobody', crew: 3 } },
  { entered: { id: 'iron_swarm', crew: 0 } },
  { entered: { id: 'iron_swarm', crew: 3, perk: 'nonsense' } },
]) {
  test(`a kept tournament with ${written(bad)} is refused`, () => {
    const at = entered();
    round(at, 5);
    Object.assign(at.q, bad);
    assert.equal(reload(at.c), null);
  });
}

test('a tournament between two duels loads as it was kept', () => {
  const at = entered();
  round(at, 5);
  assert.ok(reload(at.c));
});

// ---------------------------------------------------------------- duels of rounds that a mod may have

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

/** The first round is won with 5 crew left. */
const winRound = ({ c, q }: ReturnType<typeof twoRounds>) =>
  endFight(c, { ours: [5], theirs: q.guards!.map(() => 0), flew: 1 });
/** The first round was won, and the second has begun. */
function secondRound() {
  const all = twoRounds();
  winRound(all);
  assert.equal(all.c.fightFor(all.q), true);
  return all;
}

test('a duel is against the Dominion unless the card says who', () => {
  const { c, q } = twoRounds();
  assert.deepEqual([c.fight!.seats[1].skill, foeName(c)], ['easy', true]);
  stepOf(c, q).fight!.foe = '';
  assert.equal(foeName(c), true);
});

test('each round of a duel has a skill of its own, and draws its foe anew', () => {
  const { c, q, before } = secondRound();
  assert.notEqual(q.guards![0], before);
  assert.equal(c.fight!.seats[1].skill, 'hard');
});

test('a step can follow the last round of a duel', () => {
  const all = secondRound(),
    { q, parse } = all;
  winRound(all);
  assert.deepEqual([q.step, q.won], [1, undefined]);
  assert.ok(parse());
});

for (const [fly, id] of [
  ['first', 'own'],
  [undefined, undefined],
] as const) {
  test(`a quest with rounds ${id ? 'comes up if the first ship flies them' : "doesn't come up unless the first ship flies them"}`, () => {
    const card = {
      ...shipped.quests.list[0],
      id: 'own',
      ship: undefined,
      gives: {},
      steps: [{ ...step, fight: { ...duelFight(), fly } }],
    };
    assert.equal(draw([card]).quest?.id, id);
  });
}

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
