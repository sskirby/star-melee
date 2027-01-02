// What is done at the places of a campaign (src/campaign/campaign.ts): what they give, what they uncover, and what they do to the alarm and the ark's speed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Campaign } from '../../../src/campaign/campaign.ts';
import { optionText, outcomeText } from '../../../src/campaign/campaign-words.ts';
import { hexDistance, hexesOf, type Hex } from '../../../src/maths/hex.ts';
import { arkAt } from './ark.set-up.ts';
import { endFight, foesWith, convoyOver } from './fight-result.set-up.ts';
import { cameOfAct, endTurns, guards, place, readBack, rules, shipped, ships, there } from './campaign.set-up.ts';
import { movesLeft, slowedNow } from '../../../src/campaign/ark-moves.ts';

test('a place that nobody guards gives what it has once, raises the alarm and ends the moves of the turn', () => {
  const c = there();
  assert.deepEqual(c.act(0), { metal: 7, crew: 3, blueprints: [], lost: [] });
  assert.deepEqual(
    [c.state.metal, c.state.crew, c.state.alarm, c.state.places.length, movesLeft(c)],
    [47, 63, 1, 0, 0],
  );
  assert.equal(c.act(0), null, 'it is gone');
  assert.equal(c.act(3), null);
});

test('one thing can be done each turn', () => {
  const c = there({ places: [place({ count: 2 })] });
  c.act(0);
  arkAt(c, c.state.places[0]);
  assert.equal(c.act(0), null);
  c.endTurn();
  assert.ok(c.act(0));
});

test('what is known of the other places stays with them when one is gone', () => {
  const c = there({ places: [place({ count: 3 })] }),
    [, , last] = c.state.places;
  c.state.noticed = [0, 2];
  c.act(0);
  assert.deepEqual(
    c.state.places.map((p) => c.isNoticed(p)),
    [false, true],
  );
  assert.equal(c.state.places[1], last);
});

test("a place that is held stays, and brings its income every turn on top of the ark's own", () => {
  const c = there({ places: [place({ options: [{ name: 'Take', holds: true }], eachTurn: { metal: 4, crew: 5 } })] }),
    own = shipped.ark.eachTurn;
  c.act(0);
  assert.equal(c.here, undefined, 'nothing more to do there');
  assert.deepEqual(c.income, { metal: 4 + own.metal, crew: 5 + own.crew });
  c.endTurn();
  assert.deepEqual([c.state.metal, c.state.crew], [40 + c.income.metal, 60 + c.income.crew]);
});

test('blueprints are of ships that are new: first those that were beaten', () => {
  const c = there({
    dominion: ['tomb_scythe'],
    places: [place({ options: [{ name: 'Fight', guards: { ...guards, score: [23, 23] }, gives: { blueprints: 2 } }] })],
  });
  c.act(0);
  const { blueprints } = endFight(c, { theirs: [0] });
  assert.equal(blueprints[0], 'tomb_scythe');
  assert.equal(new Set([...blueprints, 'iron_swarm', 'chrome_raider']).size, 4);
  assert.deepEqual(c.state.blueprints, ['iron_swarm', 'chrome_raider', ...blueprints]);
});

test('a place can uncover all that lies around it, and what is there is noticed too', () => {
  const c = there({ places: [place({ count: 6, options: [{ name: 'Listen', uncovers: 3, gives: {} }] })] }),
    { ark } = c.state;
  c.state.seen = [];
  c.state.noticed = [];
  const came = c.act(0);
  assert.ok(came && came !== 'fight' && came.uncovered);
  for (const h of hexesOf(shipped.map)) assert.equal(c.isSeen(h), hexDistance(h, ark) <= 3);
  for (const p of c.state.places) assert.equal(c.isNoticed(p), hexDistance(p, ark) <= 3);
});

// ---------------------------------------------------------------- the alarm

/** A place whose guards take 3 off the alarm when they are beaten. */
const relay = place({ alarm: 0, options: [{ name: 'Knock it out', calms: 3, guards }] });
/** The relay is beaten, with the alarm at 10. `trail` and `hunt` are what they were before. */
function relayBeaten() {
  const c = there({ places: [relay] }),
    { trail } = c.state;
  Object.assign(c.state, { alarm: 10, hunt: { goal: null } });
  const hunt = c.state.hunt;
  c.act(0);
  const came = endFight(c, {
    ours: c.state.fleet.map(() => 5),
    theirs: foesWith(c, 0),
  });
  return { c, came, trail, hunt };
}

test('an option that lowers the alarm says by how much', () => {
  const c = Campaign.start(rules({ places: [relay] }), ships, 1);
  assert.equal(optionText(c, c.state.places[0], relay.options[0], 0).split(',')[0], '3 off the alarm');
});

test('a place can lower the alarm, once its guards are beaten', () => {
  const { c, came } = relayBeaten(),
    words = outcomeText(came, () => undefined, []);
  assert.deepEqual([came.calmed, c.state.alarm], [3, 7]);
  assert.ok(words.includes('The alarm falls by 3.'), words);
});

test('a lower alarm does not send the flagship home, or show where the ark is', () => {
  const { c, trail, hunt } = relayBeaten();
  assert.deepEqual([c.state.trail, c.state.hunt], [trail, hunt]);
});

test('the alarm does not fall below nothing, and what is done at the place raises it first', () => {
  const c = there({ places: [place({ options: [{ name: 'Search', calms: 3 }] })] });
  c.state.alarm = 1.5;
  const came = cameOfAct(c);
  assert.deepEqual([came.calmed, c.state.alarm], [2.5, 0]);
});

test('with no alarm, there is none to lower', () => {
  const c = there({ places: [place({ alarm: 0, options: [{ name: 'Search', calms: 3 }] })] }),
    came = cameOfAct(c);
  assert.deepEqual([came.calmed, c.state.alarm], [undefined, 0]);
});

test('the alarm does not fall where the guards were not beaten', () => {
  const c = there({
    places: [
      place({
        alarm: 0,
        options: [
          {
            name: 'Stop',
            calms: 3,
            guards: { ...guards, mission: { id: 'convoy', tasks: { convoy: { transports: 2 } } } },
          },
        ],
      }),
    ],
  });
  c.state.alarm = 5;
  c.act(0);
  const came = endFight(c, { ours: [8, 12], theirs: [3], flew: 2, task: convoyOver(0) });
  assert.deepEqual([came.calmed, c.state.alarm], [undefined, 5]);
});

test('the alarm that rises a little every turn shows as what it adds up to', () => {
  const c = there({ alarm: { max: 20, eachTurn: 0.3 }, places: [place()] });
  endTurns(c, 10);
  assert.equal(c.state.alarm, 3);
});

// ---------------------------------------------------------------- the ark's speed, and what it hears

test('the ark is slow for some turns after it takes slow ships along, and then as fast as before', () => {
  const c = there({
    places: [place({ options: [{ name: 'Take them in', gives: { crew: 5 }, slows: { moves: 1, turns: 3 } }] })],
  });
  assert.deepEqual(c.act(0), { metal: 0, crew: 5, blueprints: [], lost: [], slowed: { moves: 1, turns: 3 } });
  const moves = endTurns(c, 4, () => movesLeft(c));
  assert.deepEqual(moves, [1, 1, 1, c.ark.moves]);
});

/** The ark is slow this turn, and a star has swung it two hexes on. */
function swungWhileSlow() {
  const c = there();
  c.state.slowed = { moves: 1, until: c.state.turn };
  c.state.swung = 2;
  return c;
}

test('a star swings a slow ark on all the same', () => {
  assert.equal(movesLeft(swungWhileSlow()), 3);
});

test('a slowed ark can be kept, but not with no end to it', () => {
  const c = swungWhileSlow();
  assert.ok(readBack(c));
  assert.equal(readBack(c, { slowed: { moves: 1 } }), null);
});

test('ships that are as fast as the ark do not slow it down', () => {
  const c = there({
    places: [place({ options: [{ name: 'Take them in', gives: { crew: 5 }, slows: { moves: 9, turns: 3 } }] })],
  });
  assert.deepEqual(c.act(0), { metal: 0, crew: 5, blueprints: [], lost: [] }, 'nothing is said of it');
  assert.equal(slowedNow(c), null);
  c.endTurn();
  assert.equal(movesLeft(c), c.ark.moves);
});

const farthestFrom = (from: Hex) => hexesOf(shipped.map).sort((a, b) => hexDistance(b, from) - hexDistance(a, from))[0];

test('while the ark holds a place that hears them, it knows of every ship that goes about', () => {
  const c = there({
      places: [
        place({ options: [{ name: 'Listen', holds: true }], hears: true }),
        place({ id: 'patrol', moves: 1, options: [{ name: 'Attack', guards }] }),
      ],
    }),
    [, patrol] = c.state.places;
  Object.assign(patrol, farthestFrom(c.state.ark));
  assert.ok(hexDistance(patrol, c.state.ark) > c.ark.signals);
  assert.ok(!c.isNoticed(patrol));
  c.act(0);
  assert.ok(c.isNoticed(patrol) && !c.isSeen(patrol));
  c.state.places[0].ours = false;
  assert.ok(!c.isNoticed(patrol), 'not once it is lost');
});
