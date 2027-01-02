// The remembered menu choices (src/match/choices.ts): whatever a browser hands back, only what makes sense is used.
import { full } from '../telemetry/storage.set-up.ts'; // (first: see unit/src/telemetry/fakes/reports.ts)
import '../../support/chance.ts';
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import {
  loadBestRuns,
  parseLocalChoices,
  rememberSeat,
  saveBestRun,
  saveRoomToReopen,
  seatToken,
  takeRoomToReopen,
  firstVisit,
} from '../../../src/match/choices.ts';
import { newId } from '../../../src/maths/util.ts';
import { checkGoal } from '../../../src/melee/goals.ts';
import { memoryStorage } from '../../support/helpers.ts';

test('local choices read back as they were saved', () => {
  const saved = {
    mode: 'melee' as const,
    players: [
      { ship: 'a', human: true, skill: 'normal' as const, sort: 'name' as const },
      { ship: 'random', human: false, skill: 'easy' as const },
    ],
    crowd: [{ human: true, skill: 'normal' as const, budget: 60, side: 1 }],
  };
  assert.deepEqual(parseLocalChoices(JSON.stringify(saved)), saved);
});

test('saved choices that make no sense are left out, and the rest kept', () => {
  for (const text of [null, '', '[broken', 'null', '7', '"duel"', '[]', '{"mode":"race","players":{}}'])
    assert.deepEqual(parseLocalChoices(text), { players: [] }, String(text));
  assert.deepEqual(
    parseLocalChoices(
      '{"mode":"duel","players":[null,{"ship":5,"human":"no","skill":"godlike","budget":"60","sort":"luck"},{"ship":"b","budget":1e999}]}',
    ),
    { mode: 'duel', players: [{}, {}, { ship: 'b' }] },
  );
});

test('budgets saved with a fraction, before they had to be whole numbers, are rounded', () => {
  assert.deepEqual(parseLocalChoices('{"extras":[10.4,-0.6],"crowd":[{"budget":60.4}]}'), {
    extras: [10, -1],
    players: [],
    crowd: [{ budget: 60 }],
  });
});

test('a menu saved on a mode that is gone opens on the one a first visit does, with its players', () => {
  assert.deepEqual(
    parseLocalChoices('{"mode":"team","players":[{"ship":"a","human":true},{"ship":"b","human":false}]}'),
    {
      players: [
        { ship: 'a', human: true },
        { ship: 'b', human: false },
      ],
    },
  );
});

test('a budget saved for a player of a duel, as older releases did, is not kept', () => {
  assert.deepEqual(parseLocalChoices('{"mode":"duel","players":[{"ship":"a","budget":100}]}'), {
    mode: 'duel',
    players: [{ ship: 'a' }],
  });
});

/** Forget what the page holds in memory of its seat, as a reload does. */
function forgetSeat(): void {
  const s = memoryStorage(new Map()) as Storage,
    { localStorage, sessionStorage } = globalThis;
  globalThis.localStorage = globalThis.sessionStorage = s;
  rememberSeat('OTHER', 'x');
  Object.assign(globalThis, { localStorage, sessionStorage });
}

/** A browser in whose first tab someone plays in room A, and in whose second in room B. Returns how to go to a tab. */
function twoTabsPlaying() {
  const browser = new Map<string, string>(),
    tabs = [new Map<string, string>(), new Map<string, string>(), new Map<string, string>()];
  const inTab = (i: number) => {
    globalThis.localStorage = memoryStorage(browser) as Storage;
    globalThis.sessionStorage = memoryStorage(tabs[i]) as Storage;
  };
  inTab(0);
  rememberSeat('ROOMA', 'a');
  inTab(1);
  rememberSeat('ROOMB', 'b');
  forgetSeat();
  return inTab;
}

test('a tab asks for its own seat again, whichever room another tab plays in', () => {
  const inTab = twoTabsPlaying();
  inTab(0);
  assert.equal(seatToken('ROOMA'), 'a');
});

test('a tab gets a token of its own for a room where it has had no seat', () => {
  const inTab = twoTabsPlaying();
  inTab(0);
  assert.match(seatToken('ROOMC'), /^[0-9a-f]{32}$/);
});

test("a new tab asks for the browser's last seat", () => {
  const inTab = twoTabsPlaying();
  inTab(2);
  assert.equal(seatToken('ROOMB'), 'b');
});

/** A tab's storage, and a clock that only moves when told. */
function tabWithClock(t: TestContext) {
  const kept = new Map<string, string>();
  globalThis.sessionStorage = memoryStorage(kept) as Storage;
  let now = 1e12;
  t.mock.method(Date, 'now', () => now);
  const pass = (ms: number) => {
    now += ms;
  };
  return { kept, pass, now: () => now };
}

test('the room to open again after a reload is asked for once', (t) => {
  const { pass } = tabWithClock(t);
  assert.equal(takeRoomToReopen(), null);
  for (const room of [{ code: 'ABCDE' }, { code: 'ABCDE', token: 'x' }, { code: 'ABCDE', id: newId() }]) {
    saveRoomToReopen(room);
    pass(5000);
    assert.deepEqual(takeRoomToReopen(), room);
    assert.equal(takeRoomToReopen(), null);
  }
});

test('a tab opened again much later has no room to open again', (t) => {
  const { pass } = tabWithClock(t);
  saveRoomToReopen({ code: 'ABCDE' });
  pass(61_000);
  assert.equal(takeRoomToReopen(), null);
});

test('what makes no sense, where the room to open again is kept, is no room', (t) => {
  const { kept, now } = tabWithClock(t);
  for (const junk of ['[broken', 'null', '7', `{"code":5,"at":${now()}}`, '{"code":"ABCDE"}']) {
    kept.set('starMelee.room', junk);
    assert.equal(takeRoomToReopen(), null, junk);
  }
});

/** A browser that keeps so many characters for a page at most. */
function keepsUpTo(length: number) {
  const kept = new Map<string, string>();
  globalThis.sessionStorage = {
    getItem: (k: string) => kept.get(k) ?? null,
    removeItem: (k: string) => {
      kept.delete(k);
    },
    setItem: (k: string, v: string) => {
      if (v.length > length) throw new DOMException('full', 'QuotaExceededError');
      kept.set(k, v);
    },
  } as Storage;
}

test('the room to open again comes with the match that was on in it', () => {
  keepsUpTo(1000);
  assert.equal(saveRoomToReopen({ code: 'ABCDE', token: 'x', game: { round: 2 } }), true);
  assert.deepEqual(takeRoomToReopen(), { code: 'ABCDE', token: 'x', game: { round: 2 } });
});

test('a match too big for the browser to keep is left out of the room to open again', () => {
  keepsUpTo(200);
  assert.equal(saveRoomToReopen({ code: 'ABCDE', token: 'x', game: 'x'.repeat(300) }), true);
  assert.deepEqual(takeRoomToReopen(), { code: 'ABCDE', token: 'x' });
});

test('a browser that keeps nothing has no room to open again, and says so', () => {
  keepsUpTo(0);
  assert.equal(saveRoomToReopen({ code: 'ABCDE' }), false);
  assert.equal(takeRoomToReopen(), null);
});

const run = (at: number) => ({ at, ship: 'talon_interceptor', points: at, won: 1, of: 8, upgrades: [], repairs: 0 });

test('a run joins the best runs another tab saved meanwhile', () => {
  globalThis.localStorage = memoryStorage(new Map()) as Storage;
  saveBestRun(run(1), []);
  assert.deepEqual(saveBestRun(run(2), []), [run(2), run(1)]);
  assert.deepEqual(loadBestRuns(), [run(2), run(1)]);
});

test('a run joins the best runs of this page when nothing can be stored', () => {
  const blocked = () => {
    throw new Error('blocked');
  };
  globalThis.localStorage = { getItem: blocked, setItem: blocked } as unknown as Storage;
  assert.deepEqual(saveBestRun(run(3), [run(2)]), [run(3), run(2)]);
});

test('a remembered mission that makes no sense is left out', () => {
  assert.equal(parseLocalChoices('{"mission":{"id":3,"level":"easy"}}').mission, undefined);
  assert.equal(parseLocalChoices('{"mission":{"id":"x","level":"mad"}}').mission, undefined);
});

test('that two play is remembered only if it was said', () => {
  assert.equal(parseLocalChoices('{"together":true}').together, true);
  for (const text of [null, '{}', '{"together":1}']) assert.ok(!('together' in parseLocalChoices(text)));
});

test('the menu remembers the gauntlet', () => {
  assert.equal(parseLocalChoices('{"mode":"gauntlet"}').mode, 'gauntlet');
  assert.equal(parseLocalChoices('{"mode":"golf"}').mode, undefined);
});

for (const [what, sent] of Object.entries({
  'an unknown kind': { kind: 'mad', attackers: 0 },
  'a third team': { kind: 'tug', attackers: 2 },
  'no team': { kind: 'convoy' },
  nothing: null,
})) {
  test(`a goal with ${what} is none`, () => {
    assert.equal(checkGoal(sent), null);
    assert.equal(parseLocalChoices(JSON.stringify({ goal: sent })).goal, undefined);
  });
}

test("it is no first visit if the browser can't remember it, as then every visit would be", (t) => {
  full(t);
  assert.equal(firstVisit(), false);
});

test('a ship that was picked before it was renamed is still picked', () =>
  assert.equal(parseLocalChoices('{"players":[{"ship":"scrap_krusha"}]}').players[0].ship, 'scrap_crusher'));
