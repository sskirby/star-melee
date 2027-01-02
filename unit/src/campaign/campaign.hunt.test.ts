// The flagship of a campaign hunting the ark (src/campaign/campaign.ts and dominion.ts), once the alarm is full.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { patrolThatCaught } from '../../../src/campaign/campaign-fight.ts';
import { turnsOf, wayOf } from '../../../src/campaign/dominion.ts';
import { hexDistance, sameHex, type Hex } from '../../../src/maths/hex.ts';
import { endFight } from './fight-result.set-up.ts';
import { endTurns, galaxy, neighboursOf, readBack, shipped, spot, turnNews } from './campaign.set-up.ts';
import { moveArk, movesLeft } from '../../../src/campaign/ark-moves.ts';
import { canProbe } from '../../../src/campaign/probes.ts';

const FULL = shipped.alarm.max;

/** The alarm a turn short of full. The ark was seen at `seen`, and has gone since. */
function nearlyFull() {
  const seen = { row: 4, col: 2 },
    c = galaxy([{ row: 0, col: 8, goal: { row: 0, col: 12 } }], {
      ark: { row: 8, col: 0 },
      alarm: FULL - 0.6,
      spotted: seen,
    });
  return { c, seen };
}
/** It is full. */
function alarmFull() {
  const s = nearlyFull();
  endTurns(s.c, 2);
  return s;
}
/** The flagship has been on its way for a turn. */
function flagshipUnderWay() {
  const s = alarmFull();
  s.c.endTurn();
  return s;
}

test('nothing hunts the ark before the alarm is full', () => {
  const { c } = nearlyFull();
  assert.ok(!turnNews(c).hunt && !c.hunted && !c.hunter);
});

test('once the alarm is full the flagship hunts, and the player sees where it is headed before it goes', () => {
  const { c } = nearlyFull();
  c.endTurn();
  assert.deepEqual([turnNews(c).hunt, spot(c.state.flagship)], [true, [4, 11]]);
});

test('once the alarm is full the flagship and every patrol go where the ark was last seen, however long ago', () => {
  const { c, seen } = alarmFull();
  assert.deepEqual([c.hunter!.goal, c.patrols[0].goal], [seen, seen]);
});

test('a hunted ark can go on', () => {
  const { c } = alarmFull();
  assert.deepEqual([movesLeft(c), canProbe(c), c.canAttackFlagship, c.canDoQuests], [2, true, false, true]);
});

test('that the flagship has set out is news only once', () => {
  const { c } = alarmFull();
  assert.equal(turnNews(c).hunt, undefined);
});

test('a flagship that hunts goes one hex a turn', () => {
  const { c } = flagshipUnderWay();
  assert.deepEqual([spot(c.state.flagship), turnsOf(c, c.hunter!)], [[4, 10], 8]);
});

test('a flagship that hunts is still on its way after the campaign is kept and gone on with', () => {
  const { c } = flagshipUnderWay(),
    later = readBack(c)!;
  later.endTurn();
  assert.deepEqual(spot(later.state.flagship), [4, 9]);
});

/** The alarm is full, and the flagship is headed for this hex of row 4. */
const headedFor = (col: number) => ({ alarm: FULL, hunt: { goal: { row: 4, col } } });

test('the flagship sees the ark near it', () => {
  const c = galaxy([], { ...headedFor(8), ark: { row: 4, col: 7 } });
  c.endTurn();
  assert.deepEqual(c.hunter!.goal, { row: 4, col: 7 });
});

/** The alarm has all but gone, and the ark is nowhere near where the flagship heads. */
const huntingNobody = () => galaxy([], { ...headedFor(8), trail: { row: 4, col: 8 }, alarm: 2 });

test('a flagship that finds nobody looks elsewhere', () => {
  const c = huntingNobody(),
    been = new Set(endTurns(c, 12, () => String(spot(c.hunter!.goal))));
  assert.ok(been.size > 1, [...been].join(' '));
});

test('the flagship does not go home as the alarm falls', () => {
  const c = huntingNobody();
  endTurns(c, 12);
  assert.ok(c.hunted);
});

// ---------------------------------------------------------------- catching it

/** The flagship is beside the ark, and headed for it. */
const huntingBeside = () => ({ ...headedFor(2), flagship: { row: 4, col: 3 } });
/** It has come for an ark with this many ships left. */
function caughtByFlagship(fleet = 2) {
  const c = galaxy([], huntingBeside());
  c.state.fleet.length = fleet;
  return { c, news: turnNews(c) };
}

test('the flagship that catches the ark begins the final fight', () => {
  const { c, news } = caughtByFlagship();
  assert.deepEqual([news.caught, c.state.fight], ['flagship', 'flagship']);
  assert.ok(readBack(c)!.fight);
});

test('a fleet can get away from the final fight, away from the flagship', () => {
  const { c } = caughtByFlagship(),
    { ark } = c.state;
  endFight(c, { ours: [3, 0], theirs: [50, 0, 0] });
  assert.deepEqual([c.state.over, c.state.fight, movesLeft(c)], [null, null, 2]);
  assert.ok(!sameHex(c.state.ark, ark) && hexDistance(c.state.ark, c.state.flagship) === 2, 'away from it');
});

for (const [over, theirs] of [
  ['lost', [50, 0, 0]],
  ['won', [0, 5, 5]],
] as const) {
  test(`the final fight can be ${over}`, () => {
    const { c } = caughtByFlagship();
    endFight(c, { ours: [0, 0], theirs });
    assert.deepEqual([c.state.over, c.state.fight], [over, null]);
  });
}

test('an ark with no ships that the flagship catches has lost', () => {
  const { c } = caughtByFlagship(0);
  assert.deepEqual([c.state.over, c.state.fight], ['lost', null]);
});

test('the flagship passes an ark that is hidden', () => {
  const nebula = shipped.terrain.find((t) => t.look === 'nebula')!,
    at = { row: 4, col: 2 },
    c = galaxy(
      [],
      { ...huntingBeside(), trail: at, terrain: [{ kind: nebula.id, hexes: [at] }] },
      { terrain: [nebula] },
    );
  assert.equal(turnNews(c).caught, false);
  assert.deepEqual(spot(c.state.flagship), [4, 2]);
  assert.ok(c.canAttackFlagship, 'though the ark can attack it there');
});

test('the flagship waits while another fight is on', () => {
  const c = galaxy([{ row: 4, col: 1, goal: { row: 4, col: 2 } }], huntingBeside());
  c.endTurn();
  assert.deepEqual([patrolThatCaught(c), spot(c.state.flagship)], [c.state.places[0], [4, 3]]);
});

for (const [where, flagship] of [
  ['in the same row', { row: 4, col: 3 }],
  ['in the row above', { row: 3, col: 2 }],
] as const) {
  test(`a fleet that comes home from an attack on the flagship ${where} has a turn to get away`, () => {
    const c = galaxy([], { ...headedFor(2), flagship: { ...flagship } });
    assert.ok(moveArk(c, flagship));
    endFight(c, { ours: [3, 0], theirs: [50, 0, 0] });
    assert.ok(hexDistance(c.state.ark, c.state.flagship) >= 2);
    assert.equal(turnNews(c).caught, false);
    assert.equal(movesLeft(c), 2);
  });
}

test('the flagship finds an ark that it shares a hex with once that is hidden no more', () => {
  const c = galaxy([], { ...headedFor(6), flagship: { row: 4, col: 2 } });
  assert.equal(turnNews(c).caught, 'flagship');
});

// ---------------------------------------------------------------- finding its way

test('the flagship goes around places', () => {
  const c = galaxy([{ kind: 'mine', row: 4, col: 9 }], headedFor(5)),
    way = wayOf(c, c.hunter!);
  assert.ok(way.length > 5 && !way.some((h) => sameHex(h, { row: 4, col: 9 })));
});

test('the flagship goes through storms', () => {
  const storm = shipped.terrain.find((t) => t.keepsOut)!,
    wall = Array.from({ length: shipped.map.height }, (_, row) => ({ row, col: 8 })),
    c = galaxy([], { ...headedFor(5), terrain: [{ kind: storm.id, hexes: wall }] }, { terrain: [storm] });
  assert.equal(wayOf(c, { row: 4, col: 11, goal: { row: 4, col: 5 } }).length, 6);
});

/** Mines on all the hexes round this one. */
const minesRound = (at: Hex) => neighboursOf(at).map((h) => ({ ...h, kind: 'mine', name: 'Mine' }));

test('an ark that was last seen where only it can get to does not end the hunt', () => {
  // (A corner, shut in by two places.)
  const corner = { row: 0, col: 0 },
    state = {
      ark: { row: 8, col: 11 },
      alarm: FULL,
      trail: corner,
      flagship: { row: 0, col: 6 },
      hunt: { goal: corner },
    };
  const c = galaxy([...minesRound(corner), { row: 2, col: 6, goal: corner }], state),
    [p] = c.patrols;
  assert.deepEqual(wayOf(c, c.hunter!), []);
  const turns = endTurns(c, 6, () => ({ flagship: String(spot(c.state.flagship)), patrol: String(spot(p)) }));
  const been = new Set(turns.map((t) => t.flagship)),
    patrolled = new Set(turns.map((t) => t.patrol));
  assert.ok(been.size > 3 && patrolled.size > 3, `${[...been].join(' ')}, ${[...patrolled].join(' ')}`);
});

/** The flagship is beside a mine, where the ark was seen last. The ark is far off by now. */
function flagshipBesideTheTrail() {
  const mine = { row: 4, col: 6 },
    c = galaxy([{ kind: 'mine', ...mine }], {
      ark: { row: 8, col: 0 },
      alarm: FULL,
      flagship: { row: 4, col: 7 },
      trail: mine,
      hunt: { goal: mine },
    });
  return { c, mine };
}

test('the flagship stops beside a place where the ark was, and not on it', () => {
  const { c } = flagshipBesideTheTrail();
  assert.equal(wayOf(c, c.hunter!).length, 1);
  c.endTurn();
  assert.deepEqual(spot(c.state.flagship), [4, 7]);
});

test('the flagship looks elsewhere once it stands beside the place where the ark was', () => {
  const { c, mine } = flagshipBesideTheTrail();
  c.endTurn();
  assert.ok(!sameHex(c.hunter!.goal, mine));
});

test('patrols still hunt after the alarm has fallen, once the flagship is out', () => {
  const trail = { row: 4, col: 2 },
    c = galaxy([{ row: 0, col: 9, goal: { row: 0, col: 12 } }], {
      ark: { row: 8, col: 0 },
      alarm: 2,
      trail,
      hunt: { goal: trail },
    });
  c.endTurn();
  assert.deepEqual(c.patrols[0].goal, trail);
});

const mine = () => ({ kind: 'mine', row: 4, col: 2, guards: [[]] });

test('the flagship goes to where a place last gave the ark away, though patrols have looked there since', () => {
  const c = galaxy([mine()], { alarm: FULL - 3 });
  c.act(0);
  Object.assign(c.state, { ark: { row: 8, col: 0 }, trail: null, alarm: FULL });
  c.endTurn();
  assert.deepEqual(c.hunter!.goal, { row: 4, col: 2 });
});

test('somebody at a place who flies on and tells gives the ark away too', () => {
  const c = galaxy([mine()]);
  c.leave(c.state.places[0]);
  assert.deepEqual(c.state.spotted, { row: 4, col: 2 });
});
