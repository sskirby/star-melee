// The remembered menu choices (src/choices.ts): whatever a browser hands back, only what makes sense is used.
import './chance.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadBestRuns, parseLocalChoices, rememberSeat, saveBestRun, saveRoomToReopen, seatToken, takeRoomToReopen } from '../src/choices.ts';

test('local choices read back as they were saved', () => {
  const saved = { mode: 'melee' as const, players: [{ ship: 'a', human: true, skill: 'normal' as const, sort: 'name' as const }, { ship: 'random', human: false, skill: 'easy' as const }], crowd: [{ human: true, skill: 'normal' as const, budget: 60, side: 1 }] };
  assert.deepEqual(parseLocalChoices(JSON.stringify(saved)), saved);
});

test('saved choices that make no sense are left out, and the rest kept', () => {
  for (const text of [null, '', '[broken', 'null', '7', '"duel"', '[]', '{"mode":"race","players":{}}']) assert.deepEqual(parseLocalChoices(text), { players: [] }, String(text));
  assert.deepEqual(parseLocalChoices('{"mode":"duel","players":[null,{"ship":5,"human":"no","skill":"godlike","budget":"60","sort":"luck"},{"ship":"b","budget":1e999}]}'),
    { mode: 'duel', players: [{}, {}, { ship: 'b' }] });
});

test('budgets saved with a fraction, before they had to be whole numbers, are rounded', () => {
  assert.deepEqual(parseLocalChoices('{"extras":[10.4,-0.6],"crowd":[{"budget":60.4}]}'), { extras: [10, -1], players: [], crowd: [{ budget: 60 }] });
});

// A team battle was a mode of its own, until a melee between two teams took its place.
const TEAM_BATTLE = { mode: 'team', players: [{ ship: 'a', human: true, skill: 'normal', budget: 100 }, { ship: 'b', human: false, skill: 'hard', budget: 150 }] };
const PLAYERS = [{ ship: 'a', human: true, skill: 'normal' }, { ship: 'b', human: false, skill: 'hard' }];

test('a menu saved on a team battle is one of two teams in a melee, with the same two players', () => {
  assert.deepEqual(parseLocalChoices(JSON.stringify(TEAM_BATTLE)),
    { mode: 'melee', twoTeams: true, players: PLAYERS, crowd: [{ human: true, skill: 'normal', side: 0 }, { human: false, skill: 'hard', side: 1 }] });
});

test('a menu saved on a team battle keeps the seats that its melee had', () => {
  const crowd = [{ human: true }, { human: false }, { human: false, budget: 80 }];
  assert.deepEqual(parseLocalChoices(JSON.stringify({ ...TEAM_BATTLE, crowd, pve: true })), { mode: 'melee', twoTeams: true, players: PLAYERS, crowd });
});

test('a saved team battle of the computer against player 2 has one person, who is player 1', () => {
  const { crowd } = parseLocalChoices(JSON.stringify({ mode: 'team', players: [{ human: false, skill: 'hard' }, { human: true }] }));
  assert.deepEqual(crowd!.map((p) => [p.human, p.skill, p.side]), [[true, undefined, 0], [false, 'hard', 1]]);
});

test('a saved team battle with players that are nothing still opens', () => {
  assert.equal(parseLocalChoices('{"mode":"team","players":[null,7]}').mode, 'melee');
});

test('a budget saved for a team battle is not kept for a duel', () => {
  assert.deepEqual(parseLocalChoices(JSON.stringify({ ...TEAM_BATTLE, mode: 'duel' })), { mode: 'duel', players: PLAYERS });
});

test('a tab asks for its own seat again, whichever room another tab plays in, and a new tab for the browser\'s last', () => {
  const store = (kept: Map<string, string>) => ({ getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); } }) as Storage;
  const browser = new Map<string, string>(), tabs = [new Map<string, string>(), new Map<string, string>(), new Map<string, string>()];
  const inTab = (i: number) => { globalThis.localStorage = store(browser); globalThis.sessionStorage = store(tabs[i]); };
  /** What a page that was reloaded no longer has in memory. */
  const forget = () => { const s = store(new Map()), { localStorage, sessionStorage } = globalThis; globalThis.localStorage = globalThis.sessionStorage = s; rememberSeat('OTHER', 'x'); Object.assign(globalThis, { localStorage, sessionStorage }); };
  inTab(0);
  rememberSeat('ROOMA', 'a');
  inTab(1);
  rememberSeat('ROOMB', 'b');
  forget();
  inTab(0);
  assert.equal(seatToken('ROOMA'), 'a');
  assert.match(seatToken('ROOMC'), /^[0-9a-f]{32}$/);
  inTab(2);
  assert.equal(seatToken('ROOMB'), 'b');
});

test('the room to open again after a reload is asked for once, and only just after', (t) => {
  const kept = new Map<string, string>();
  globalThis.sessionStorage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); }, removeItem: (k: string) => { kept.delete(k); } } as Storage;
  let now = 1e12;
  t.mock.method(Date, 'now', () => now);
  assert.equal(takeRoomToReopen(), null);
  for (const room of [{ code: 'ABCDE' }, { code: 'ABCDE', token: 'x' }]) {
    saveRoomToReopen(room);
    now += 5000;
    assert.deepEqual(takeRoomToReopen(), room);
    assert.equal(takeRoomToReopen(), null);
  }
  saveRoomToReopen({ code: 'ABCDE' });
  now += 61_000;
  assert.equal(takeRoomToReopen(), null, 'a tab opened again much later');
  for (const junk of ['[broken', 'null', '7', `{"code":5,"at":${now}}`, '{"code":"ABCDE"}']) {
    kept.set('kirbyMelee.room', junk);
    assert.equal(takeRoomToReopen(), null, junk);
  }
});

test('a run joins the best runs another tab saved meanwhile, and those of this page when nothing can be stored', () => {
  const run = (at: number) => ({ at, ship: 'talon_interceptor', points: at, won: 1, of: 8, upgrades: [], repairs: 0 });
  const kept = new Map<string, string>();
  globalThis.localStorage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); } } as Storage;
  saveBestRun(run(1), []);
  assert.deepEqual(saveBestRun(run(2), []), [run(2), run(1)]);
  assert.deepEqual(loadBestRuns(), [run(2), run(1)]);
  const blocked = () => { throw new Error('blocked'); };
  globalThis.localStorage = { getItem: blocked, setItem: blocked } as unknown as Storage;
  assert.deepEqual(saveBestRun(run(3), [run(2)]), [run(3), run(2)]);
});
