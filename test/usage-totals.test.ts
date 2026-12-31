// The totals that the usage service counts for the usage page (usage/totals.ts).
import './chance.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OPTIONS, unpacked, type Option, type PackedTotals, type Totals } from '../usage/totals.ts';
import { USUAL_ARENA } from '../src/arena-choice.ts';
import { LAST_TEAM } from '../src/goals.ts';
import type { FightShipRow, SentUsage } from '../src/usage-rows.ts';
import { newId } from '../src/util.ts';
import { FIGHT, KEY, MATCH, opened, service, SHIP } from './fakes/usage-service.ts';

const HOUR = 60 * 60_000, DAY = 24 * HOUR, NOW = Date.UTC(2026, 11, 30, 12);
/** A visit of its own with one match, of one fight between these ships (two people's, if nothing is said). */
const matchOf = (match: object = {}, ships: Partial<FightShipRow>[] = [{}, { ship_id: 'mire_leech', ship_score: 16, fight_result: 'lost' }], visit: object = {}): SentUsage => ({
  ...opened({ visit_id: newId(), ...visit }),
  match: { ...MATCH, match_id: newId(), changed_settings_json: {}, tweaked_field_names_json: [], other_changed_options_json: {}, ...match, fights: [{ ...FIGHT, ships: ships.map((s, seat) => ({ ...SHIP, seat_number: seat, team_number: seat, ...s })) }] },
});

/** What the service counts once it was sent these. */
async function totalsOf(...sent: SentUsage[]): Promise<Totals> {
  const s = service();
  for (const one of sent) assert.equal((await s.send(one)).status, 202);
  return totals(s);
}
async function totals(s: ReturnType<typeof service>): Promise<Totals> {
  const { status, body } = await s.ask('/totals', { headers: { authorization: `Bearer ${KEY}` } });
  assert.equal(status, 200);
  return unpacked(body as unknown as PackedTotals);
}
const sum = <K extends string>(rows: readonly Record<K, number>[], column: K) => rows.reduce((n, r) => n + r[column], 0);
const option = (t: Totals, name: string) => { const rows = t.options.filter((o) => o.option === name); return { visits: sum(rows, 'visits'), changed: sum(rows, 'changed') }; };

test('without any visit there are totals, with nothing in them', async () => {
  const { counted_at: _, ...parts } = await totalsOf();
  assert.deepEqual(parts, { visits: [], days: [], modes: [], ships: [], specials: [], options: [], values: [] });
});

test('a visit is counted by its version, its device and whether it is the first', async () => {
  const [visit] = (await totalsOf(opened({ matches_played_before_at_least: 0 }))).visits;
  assert.deepEqual(visit, { age: 0, balance_version: 61, is_new: 1, has_touch_screen: 1, visits: 1, played: 0, browser_matches: 0, started: 0, finished: 0, again: 0 });
});

for (const [who, visit] of [['the pilot arena\'s visitors', { page_name: 'pilot-arena' }], ['bots', { browser: 'headless-chrome' }]] as const) test(`${who} are left out`, async () => {
  assert.deepEqual((await totalsOf(opened(visit), matchOf({}, undefined, visit))).visits, []);
});

test('a visit is as old as when its page was opened', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const ago = (days: number) => opened({ visit_id: newId(), seconds_since_opened: days * 24 * 60 * 60 });
  assert.deepEqual((await totalsOf(ago(1), ago(8), ago(31), ago(91))).visits.map((v) => v.age).sort(), [0, 1, 2, 3]);
});

test('the days are the last fourteen', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const ago = (days: number) => opened({ visit_id: newId(), seconds_since_opened: days * 24 * 60 * 60 }), today = Math.floor(NOW / DAY);
  assert.deepEqual((await totalsOf(ago(0), ago(13), ago(14))).days.map((d) => d.day).sort(), [today - 13, today]);
});

test('only the six newest balance versions are told apart', async () => {
  const { visits } = await totalsOf(...Array.from({ length: 8 }, (_, i) => opened({ visit_id: newId(), balance_version: 50 + i })));
  assert.deepEqual(visits.map((v) => [v.balance_version, v.visits]).sort(([a], [b]) => a - b), [[0, 2], ...Array.from({ length: 6 }, (_, i) => [52 + i, 1])]);
});

test('a visit with two matches has started another, and one that left its match has not finished it', async () => {
  const two = matchOf(), more = { ...two, match: { ...two.match!, match_id: newId() } };
  const { visits: [v] } = await totalsOf(two, more, matchOf({ was_finished: false }));
  assert.deepEqual([v.visits, v.started, v.finished, v.again], [2, 2, 1, 1]);
});

test('practice is playing, but no match that was started', async () => {
  const { visits: [v] } = await totalsOf(matchOf({ mode: 'practice', melee_sides: 'not-applicable' }));
  assert.deepEqual([v.played, v.started, v.finished], [1, 0, 0]);
});

const ONLINE = { shared_online_match_id: '77', browser_role: 'host' };
/** An online match as the browser of the guest, or of whoever watched, tells of it. */
const alsoFrom = (browser_role: string) => { const sent = matchOf({ ...ONLINE, browser_role }); sent.match!.fights = []; return sent; };

test('an online match is one match, with the time of both players', async () => {
  const { modes } = await totalsOf(matchOf(ONLINE), alsoFrom('guest'), alsoFrom('watching'));
  assert.deepEqual([sum(modes, 'matches'), sum(modes, 'seconds')], [1, 140]);
});

test('a host who reloads in a match has not started another', async () => {
  const before = matchOf(ONLINE), after = { ...before, match: { ...before.match!, match_id: newId() } };
  const { modes, visits } = await totalsOf(before, after);
  assert.deepEqual([sum(modes, 'matches'), sum(visits, 'again')], [1, 0]);
});

test('a fight between two people counts for both ships', async () => {
  const { ships } = await totalsOf(matchOf());
  assert.deepEqual(ships.map(({ ship_id, fights, won, drawn, scores, visits }) => [ship_id, fights, won, drawn, scores, visits]).sort(), [['mire_leech', 1, 0, 0, 16, 1], ['talon_interceptor', 1, 1, 0, 20, 1]]);
});

test('a draw is counted as one', async () => {
  const { ships } = await totalsOf(matchOf({}, [{ fight_result: 'draw' }, { ship_id: 'mire_leech', fight_result: 'draw' }]));
  assert.deepEqual(ships.map((s) => [s.won, s.drawn]), [[0, 1], [0, 1]]);
});

const LEECH = { ship_id: 'mire_leech', fight_result: 'lost' } as const;
const NO_JUDGE: [string, SentUsage][] = [
  ['against the computer', matchOf({}, [{}, { ...LEECH, pilot_kind: 'computer-hard' }])],
  ['of three', matchOf({}, [{}, LEECH, { ...LEECH, ship_id: 'hive_kraken' }])],
  ['of a ship against its like', matchOf({}, [{}, { fight_result: 'lost' }])],
  ['of partners', matchOf({}, [{}, { ...LEECH, team_number: 0 }])],
  ['against a player\'s own ship', matchOf({}, [{}, { ...LEECH, ship_id: 'custom', ship_score: null }])],
  ['that was left', matchOf({}, [{ fight_result: 'unfinished' }, { ...LEECH, fight_result: 'unfinished' }])],
  ['with a special rule', matchOf({ special_rule: 'fast_shots' })],
  ['with tweaks', matchOf({ tweaked_field_names_json: ['ships/mire_leech.crew'] })],
  ['in a gauntlet', matchOf({ mode: 'gauntlet' })],
];
for (const [what, sent] of NO_JUDGE) test(`a fight ${what} says nothing about scores`, async () => assert.deepEqual((await totalsOf(sent)).ships, []));

test('a special that a person never used is counted, but not the computer\'s', async () => {
  const { specials } = await totalsOf(matchOf({}, [{ special_ability_uses: 0 }, { ...LEECH, special_ability_uses: 0, pilot_kind: 'computer-easy' }]), matchOf());
  assert.deepEqual(specials.map((s) => [s.ship_id, s.fights, s.unused]).sort(), [['mire_leech', 1, 0], ['talon_interceptor', 2, 1]]);
});

const AI = { ...LEECH, pilot_kind: 'computer-easy' } as const;
/** An option, a match that changed it, and what it was changed to. */
const CHANGED: [Option, SentUsage, string][] = [
  ['special_rule', matchOf({ special_rule: 'fast_shots' }), 'fast_shots'],
  ['hazards', matchOf({ hazard_level: 'custom' }), 'custom'],
  ['changing_centre', matchOf({ melee_sides: 'free', has_changing_central_body: true }), 'on'],
  ['team_goal', matchOf({ melee_sides: 'teams', team_goal: 'tug' }), 'tug'],
  ['mission_level', matchOf({ melee_sides: 'pve', difficulty: 'hard' }), 'hard'],
  ['campaign_difficulty', matchOf({ mode: 'campaign', melee_sides: 'not-applicable', difficulty: 'easy' }), 'easy'],
  ['computer_level', matchOf({}, [{}, AI]), 'easy'],
  ['computer_level', matchOf({}, [{}, AI, { ...AI, pilot_kind: 'computer-hard' }]), 'mixed'],
  ['budgets', matchOf({ melee_sides: 'free', other_changed_options_json: { budgets: [60, 80] } }), 'on'],
  ['extra_points', matchOf({ melee_sides: 'teams', team_goal: 'last', other_changed_options_json: { extraPoints: [0, 10] } }), 'on'],
  ['ships_kept', matchOf({ melee_sides: 'free', other_changed_options_json: { shipsKept: [1, 0] } }), 'on'],
  ['daily_run', matchOf({ mode: 'gauntlet', melee_sides: 'not-applicable', other_changed_options_json: { dailyRun: true } }), 'on'],
  ['tweaks', matchOf({ tweaked_field_names_json: ['ships/mire_leech.crew'] }), 'on'],
];
for (const [name, sent, value] of CHANGED) test(`${name} set to ${value} is an option that was changed`, async () => {
  const t = await totalsOf(sent);
  assert.deepEqual(option(t, name), { visits: 1, changed: 1 });
  assert.deepEqual(t.values.filter((v) => v.option === name).map((v) => [v.value, v.matches]), [[value, 1]]);
});

test('a match with every option as usual changes none', async () => {
  const { options } = await totalsOf(matchOf({}, [{}, { ...AI, pilot_kind: 'computer-normal' }]));
  assert.deepEqual(options.map((o) => [o.option, o.changed]).sort(), [['computer_level', 0], ['hazards', 0], ['special_rule', 0], ['tweaks', 0]]);
});

test('a visit that changes an option in one match of two has changed it', async () => {
  const sent = matchOf(), other = { ...sent, match: { ...sent.match!, match_id: newId(), hazard_level: 'high' } };
  assert.deepEqual(option(await totalsOf(sent, other), 'hazards'), { visits: 1, changed: 1 });
});

test('the options of an online match are the host\'s alone', async () => {
  assert.deepEqual(option(await totalsOf(matchOf(ONLINE), alsoFrom('guest')), 'hazards'), { visits: 1, changed: 0 });
});

test('a setting that was changed is told with its value, a guest\'s too', async () => {
  const guest = alsoFrom('guest');
  guest.match!.changed_settings_json = { jokes: false };
  const t = await totalsOf(guest);
  assert.deepEqual([option(t, 'setting.jokes'), t.values.find((v) => v.option === 'setting.jokes')?.value], [{ visits: 1, changed: 1 }, '0']);
});

test('what is usual here is what the menu begins with', () => {
  assert.deepEqual([OPTIONS.hazards.usual, OPTIONS.special_rule.usual, OPTIONS.team_goal.usual], [USUAL_ARENA.hazards, USUAL_ARENA.rule ?? 'none', LAST_TEAM.kind]);
});

test('totals are counted again after an hour, not before', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const s = service(), visits = async () => sum((await totals(s)).visits, 'visits');
  assert.equal(await visits(), 0);
  await s.send(opened());
  t.mock.timers.tick(HOUR - 1);
  assert.equal(await visits(), 0);
  t.mock.timers.tick(1);
  assert.equal(await visits(), 1);
});

test('totals that take many rows to count are kept for longer, so that a day reads no more than 2 million', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const s = service({ rowsRead: 100_000 }); // (for each of the seven parts, so 8.4 hours)
  await totals(s);
  t.mock.timers.tick(8 * HOUR);
  assert.equal((await totals(s)).counted_at, NOW);
  t.mock.timers.tick(HOUR);
  assert.equal((await totals(s)).counted_at, NOW + 9 * HOUR);
});

for (const [what, headers] of [['no key', {}], ['another key', { authorization: 'Bearer open-sesam' }], ['the key alone', { authorization: KEY }]] as const) test(`whoever comes with ${what} gets no totals`, async () => {
  assert.deepEqual(await service().ask('/totals', { headers }), { status: 401, body: { error: 'key' } });
});

test('until a key is set, nobody gets the totals', async () => {
  for (const authorization of ['', 'Bearer ', 'Bearer undefined']) assert.equal((await service({ key: '' }).ask('/totals', { headers: { authorization } })).status, 503, authorization);
});

test('one address may try only so many keys a minute', async () => {
  const s = service({ limit: 1 }), tried = () => s.ask('/totals', { headers: { authorization: 'Bearer x', 'cf-connecting-ip': '1.2.3.4' } });
  await tried();
  assert.equal((await tried()).status, 429);
});

test('a browser may send the key from the page, but nothing more to where matches go', async () => {
  const s = service();
  assert.equal((await s.ask('/totals', { method: 'OPTIONS' })).status, 204);
  assert.equal((await s.ask('/usage', { method: 'OPTIONS' })).status, 405);
});

for (const [what, key, sql, message] of [
  ['that no key is set', '', 'SELECT 1', 'The usage service was deployed without the key to its totals'],
  ['that the totals cannot be counted', KEY, 'DROP TABLE fight_ships', 'The usage service could not give its totals'],
]) {
  test(`the owner hears ${what}`, async () => {
    const s = service({ key });
    await s.query(sql);
    assert.ok((await s.ask('/totals', { headers: { authorization: `Bearer ${key}` } })).status >= 500);
    assert.deepEqual(s.reports.map((r) => r.message), [message]);
  });
}
