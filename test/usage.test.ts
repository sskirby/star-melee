// The service that keeps how the game is played (usage/worker.ts), and what it takes (src/usage-rows.ts).
import './chance.ts';
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import worker from '../usage/worker.ts';
import * as exported from '../usage/worker.ts';
import { matchesAtLeast, MAX_USAGE_LENGTH, wrongInUsage, type FightShipRow, type MatchRow, type OnlineStepRow, type SentUsage, type VisitRow } from '../src/usage-rows.ts';
import { GOAL_KINDS } from '../src/goals.ts';
import { SKILLS } from '../src/skill.ts';
import type { CentralBodyKind } from '../src/types.ts';
import { newId } from '../src/util.ts';
import { usageDatabase } from './fakes/d1.ts';

const VISIT: VisitRow = {
  visit_id: newId(), page_name: 'game', game_version: 'a'.repeat(40), balance_version: 61, matches_played_before_at_least: 2, browser: 'mobile-safari', operating_system: 'iOS',
  screen_width: 844, screen_height: 390, window_width: 756, window_height: 308, pixel_density: 2.625, has_touch_screen: true, referring_site: 'news.ycombinator.com',
};
const MATCH: MatchRow = {
  match_id: newId(), shared_online_match_id: null, browser_role: 'local', mode: 'melee', melee_sides: 'duel', team_goal: 'not-applicable', difficulty: 'not-applicable', human_count: 1, computer_count: 1,
  hazard_level: 'normal', special_rule: 'none', has_changing_central_body: false, was_finished: true, seconds_played: 70,
  changed_settings_json: { cameraShake: 0.5, jokes: false }, tweaked_field_names_json: ['ships/talon_interceptor.primary.damage'], other_changed_options_json: { custom: { asteroids: 'many' } },
};
const SHIP: FightShipRow = {
  seat_number: 0, ship_number_in_seat: 0, team_number: 0, ship_id: 'talon_interceptor', ship_score: 20, pilot_kind: 'human', fight_result: 'won', crew_percent_at_start: 100,
  crew_percent_at_end: 40, seconds_alive: 65, destroyed_by: 'nothing', primary_ability_uses: 31, special_ability_uses: 4, upgrade_ids_json: ['gyros'],
};
const FIGHT = { fight_number_in_match: 1, gauntlet_stop_kind: 'not-applicable', mission_id: 'not-applicable', central_body_kind: 'planet', seconds_fought: 65 } as const;

const opened = (visit: object = {}): SentUsage => ({ is_trial: false, visit: { ...VISIT, seconds_since_opened: 0, ...visit }, match: null });
/** A match of one fight between a player's ship and the computer's. */
const played = (match: object = {}): SentUsage => ({
  ...opened({ seconds_since_opened: 90 }),
  match: { ...MATCH, ...match, fights: [{ ...FIGHT, ships: [SHIP, { ...SHIP, seat_number: 1, team_number: 1, ship_id: 'custom', ship_score: null, fight_result: 'lost', destroyed_by: 'talon_interceptor' }] }] },
});

const STEP: OnlineStepRow = {
  step_number_in_visit: 0, shared_online_room_id: newId(), shared_online_match_id: null, browser_role: 'host', step_name: 'versions-differ', step_reason: 'own-copy-older',
  other_game_version: 'b'.repeat(40), seconds_ago: 5,
};
const online = (...steps: object[]) => ({ ...opened(), online_steps: steps.map((step, i) => ({ ...STEP, step_number_in_visit: i, ...step })) });

/** The service with an empty database. `limit`: how many messages it takes from each address. `reports`: what Sentry has heard from it. */
function service(limit = Infinity) {
  const { db, query } = usageDatabase(), asked = new Map<string, number>(), work: Promise<unknown>[] = [];
  const reports: { message: string; environment: string; release: string; fingerprint: string[]; exception?: { values: { value: string }[] } }[] = [];
  mock.method(console, 'error', () => {}); // (it logs there, too)
  mock.method(globalThis, 'fetch', async (_: string, { body }: RequestInit) => { reports.push(JSON.parse((body as string).split('\n')[2])); return new Response('{}'); });
  const SENDING = { limit: async ({ key }: { key: string }) => { asked.set(key, (asked.get(key) ?? 0) + 1); return { success: asked.get(key)! <= limit }; } };
  const ask = async (at: string, init?: RequestInit) => {
    const res = await worker.fetch(new Request(`https://usage.test${at}`, init), { DB: db, SENDING, VERSION: { id: 'abc', timestamp: '2026-12-31T00:00:00Z' } }, { waitUntil: (w) => { work.push(w); } });
    await Promise.all(work);
    assert.equal(res.headers.get('access-control-allow-origin'), '*', 'the game may read every answer');
    return { status: res.status, body: await res.json() as { error?: string; wrong?: string[]; kept?: boolean } };
  };
  const send = (body: unknown, headers: Record<string, string> = {}) =>
    ask('/usage', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), headers: { 'cf-connecting-ip': '1.2.3.4', 'cf-ipcountry': 'CA', ...headers } });
  const rows = async () => Object.fromEntries(await Promise.all(['visits', 'matches', 'fights', 'fight_ships'].map(async (t) => [t, (await query(`SELECT COUNT(*) AS n FROM ${t}`))[0].n])));
  return { db, query, ask, send, rows, reports };
}

/** A match of a gauntlet: this many fights of a few ships. */
const gauntlet = (fights: number, ships = 2): SentUsage => ({ ...opened(), match: { ...MATCH, mode: 'gauntlet', fights: Array.from({ length: fights }, (_, i) => ({
  ...FIGHT, fight_number_in_match: i + 1, ships: Array.from({ length: ships }, (_, seat) => ({ ...SHIP, seat_number: seat })),
})) } });

for (const sent of ['watching', 'spectator']) test(`the match of a spectator, sent as '${sent}', is kept as 'spectator'`, async () => {
  const s = service();
  assert.equal((await s.send(played({ browser_role: sent }))).status, 202);
  assert.deepEqual((await s.query('SELECT browser_role FROM matches')).map((r) => r.browser_role), ['spectator']);
});

test('a step of a page that has been open for ages is kept', async () => {
  const s = service();
  assert.equal((await s.send(online({ step_number_in_visit: 2_000_000 }))).status, 202);
});

test('a page that has just opened is kept as a visit, with its country', async () => {
  const s = service();
  assert.equal((await s.send(opened())).status, 202);
  const [{ opened_at, ...visit }] = await s.query('SELECT * FROM visits');
  assert.deepEqual({ ...visit }, { ...VISIT, has_touch_screen: 1, country: 'CA' });
  assert.deepEqual(await s.rows(), { visits: 1, matches: 0, fights: 0, fight_ships: 0 });
});

test('a visit was opened as long before its message as the page says', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const s = service();
  await s.send(played());
  assert.deepEqual((await s.query('SELECT opened_at, ended_at FROM visits JOIN matches USING (visit_id)')).map((r) => ({ ...r })), [{ opened_at: 910_000, ended_at: 1_000_000 }]);
});

const TOLD = [[0, 0], [1, 1], [2, 2], [3, 2], [4, 4], [31, 16], [63, 32], [64, 64], [127, 64], [128, 128], [191, 128], [192, 192], [5000, 4992], [Infinity, 1_000_000], [0.5, 0], [-3, -1], [NaN, -1]];
for (const [played, told] of TOLD) test(`${played} matches are told as ${told}`, () => assert.equal(matchesAtLeast(played), told));

for (const told of new Set(TOLD.map(([, told]) => told))) test(`the service takes ${told} as the matches played before`, () => {
  assert.deepEqual(wrongInUsage(opened({ matches_played_before_at_least: told })), []);
});

for (const exact of [3, 100, 129, -2, 1.5, '1', null]) test(`the service refuses ${JSON.stringify(exact)} as the matches played before`, () => {
  assert.deepEqual(wrongInUsage(opened({ matches_played_before_at_least: exact })), ['visit.matches_played_before_at_least']);
});

for (const [said, kept] of [['XX', 'unknown'], ['T1', 'unknown'], ['', 'unknown'], ['DE', 'DE']]) test(`a country that Cloudflare calls "${said}" is kept as ${kept}`, async () => {
  const s = service();
  await s.send(opened(), { 'cf-ipcountry': said });
  assert.equal((await s.query('SELECT country FROM visits'))[0].country, kept);
});

test('a match is kept with everything that was sent of it', async () => {
  const s = service();
  await s.send(played());
  const [{ ended_at, ...match }] = await s.query('SELECT * FROM matches');
  assert.deepEqual({ ...match }, {
    ...MATCH, visit_id: VISIT.visit_id, has_changing_central_body: 0, was_finished: 1, changed_settings_json: '{"cameraShake":0.5,"jokes":false}',
    tweaked_field_names_json: '["ships/talon_interceptor.primary.damage"]', other_changed_options_json: '{"custom":{"asteroids":"many"}}',
  });
});

test('each ship is kept with its fight and its match', async () => {
  const s = service();
  await s.send(played());
  const ships = await s.query('SELECT match_id, seconds_fought, ship_id, ship_score, upgrade_ids_json FROM fight_ships JOIN fights USING (fight_id) ORDER BY seat_number');
  const both = { match_id: MATCH.match_id, seconds_fought: 65, upgrade_ids_json: '["gyros"]' };
  assert.deepEqual(ships.map((r) => ({ ...r })), [{ ...both, ship_id: 'talon_interceptor', ship_score: 20 }, { ...both, ship_id: 'custom', ship_score: null }]);
});

test('every fight of a gauntlet is kept', async () => {
  const s = service();
  await s.send(gauntlet(8));
  assert.deepEqual(await s.rows(), { visits: 1, matches: 1, fights: 8, fight_ships: 16 });
});

test('a step of an online game is kept with its visit, and when it happened', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const s = service();
  assert.equal((await s.send(online({}))).status, 202);
  const { seconds_ago, ...step } = STEP;
  assert.deepEqual((await s.query('SELECT * FROM online_steps')).map((r) => ({ ...r })), [{ ...step, visit_id: VISIT.visit_id, happened_at: 1_000_000 - seconds_ago * 1000 }]);
});

test('steps sent twice are kept once', async () => {
  const s = service();
  for (let i = 0; i < 2; i++) await s.send(online({}, {}));
  assert.equal((await s.query('SELECT COUNT(*) AS n FROM online_steps'))[0].n, 2);
});

/** The question to the database that README.md gives, about this room. */
const sidesOf = (room: string) => readFileSync(new URL('../usage/README.md', import.meta.url), 'utf8').match(/```sql\n(SELECT datetime[^`]*)```/)![1].replace("'...'", `'${room}'`);

test('one browser\'s steps come in the order they happened, though a slow message makes the first look later', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const s = service(), at = (n: number, seconds_ago: number) => ({ ...opened(), online_steps: [{ ...STEP, step_number_in_visit: n, seconds_ago, step_reason: `step-${n}` }] });
  await s.send(at(0, 0));
  await s.send(at(1, 3));
  assert.deepEqual((await s.query(sidesOf(STEP.shared_online_room_id!))).map((r) => r.step_reason), ['step-0', 'step-1']);
});

test('steps count towards the rows of the day', async () => {
  const s = service();
  await s.send(online({}, {}, {}));
  assert.equal((await s.query('SELECT row_count FROM rows_written_by_day'))[0].row_count, 5);
});

for (const [what, sent, wrong] of [
  ['a step nobody knows', online({ step_name: 'danced' }), 'step.step_name'],
  ['a room code for an id', online({ shared_online_room_id: 'ABCDE' }), 'step.shared_online_room_id'],
  ['a time still to come', online({ seconds_ago: -1 }), 'step.seconds_ago'],
  ['two steps with one number', online({}, { step_number_in_visit: 0 }), 'step.step_number_in_visit'],
  ['too many steps', online(...Array(101).fill({})), 'online_steps'],
  ['steps that are no list', { ...opened(), online_steps: 7 }, 'online_steps'],
] as const) test(`the service refuses ${what}`, () => assert.deepEqual(wrongInUsage(sent), [wrong]));

test('a match that breaks off halfway into the database leaves nothing there', async () => {
  const s = service();
  await s.query('DROP TABLE fight_ships');
  assert.deepEqual(await s.send(played()), { status: 500, body: { error: 'broken' } });
  assert.deepEqual((await s.query('SELECT (SELECT COUNT(*) FROM visits) AS visits, (SELECT COUNT(*) FROM matches) AS matches')).map((r) => ({ ...r })), [{ visits: 0, matches: 0 }]);
});

test('the owner hears why the service could not keep a message', async () => {
  const s = service();
  await s.query('DROP TABLE fight_ships');
  await s.send(played());
  const [{ message, exception, ...from }] = s.reports;
  assert.equal(message, 'The usage service could not keep what a page sent');
  assert.deepEqual([from.environment, from.release, from.fingerprint], ['usage', 'usage@abc', ['usage', 'request-failed']]);
  assert.ok(exception!.values[0].value.endsWith('no such table: fight_ships'), exception!.values[0].value);
});

test('a service that keeps breaking down is reported once in ten minutes', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 31) });
  const s = service();
  await s.query('DROP TABLE fight_ships');
  await s.send(played());
  await s.send(played());
  assert.equal(s.reports.length, 1);
  t.mock.timers.tick(10 * 60_000);
  await s.send(played());
  assert.equal(s.reports.length, 2);
});

test('the owner hears of a day that is full', async () => {
  const s = service();
  await s.query('INSERT INTO rows_written_by_day VALUES (CAST(unixepoch() / 86400 AS INTEGER), 50000)');
  assert.equal((await s.send(opened())).status, 503);
  assert.deepEqual(s.reports.map((r) => [r.environment, r.release, r.message]), [['usage', 'usage@abc', 'The usage service is at its limit of rows for today, and refuses what would take it over that until midnight UTC']]);
});

const TROUBLES: Record<string, string> = { 'a broken database': 'DROP TABLE visits', 'a full day': 'INSERT INTO rows_written_by_day VALUES (CAST(unixepoch() / 86400 AS INTEGER), 50000)' };
for (const [what, sql] of Object.entries(TROUBLES)) test(`with ${what}, a page has its answer before Sentry has taken the report`, { timeout: 10_000 }, async () => {
  const { db, query } = usageDatabase(), work: Promise<unknown>[] = [];
  mock.method(console, 'error', () => {});
  mock.method(globalThis, 'fetch', () => new Promise(() => {}));
  await query(sql);
  const env = { DB: db, SENDING: { limit: async () => ({ success: true }) } };
  assert.ok((await worker.fetch(new Request('https://usage.test/usage', { method: 'POST', body: JSON.stringify(opened()) }), env, { waitUntil: (w) => { work.push(w); } })).status >= 500);
  assert.equal(work.length, 1, 'Cloudflare lets the report be finished');
});

test('a full day is reported also just after the service broke down', async () => {
  const s = service();
  await s.query('DROP TABLE matches');
  await s.send(played());
  await s.query('INSERT INTO rows_written_by_day VALUES (CAST(unixepoch() / 86400 AS INTEGER), 50000)');
  await s.send(opened());
  assert.equal(s.reports.length, 2);
});

test('a message that is refused is not reported by the service', async () => {
  const s = service();
  await s.send(opened({ browser: 7 }));
  assert.deepEqual(s.reports, []);
});

test('a field that no column is for is left out', async () => {
  const s = service();
  assert.equal((await s.send(opened({ surprise: JSON.parse(nested(2000)) }))).status, 202);
});

test('the service takes no more rows a day than leave the leaderboard its share', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 30) });
  const s = service(), send = () => s.send({ ...gauntlet(1, 398), match: { ...gauntlet(1, 398).match!, match_id: newId() } });
  const answers = await Promise.all(Array.from({ length: 125 }, send)); // (at once, so that none can go by an old count)
  assert.deepEqual(answers.map((a) => a.status), [...Array(124).fill(202), 503]);
  t.mock.timers.tick(24 * 60 * 60_000);
  assert.equal((await send()).status, 202);
});

test('the same message sent twice is kept once', async () => {
  const s = service();
  for (let i = 0; i < 2; i++) assert.equal((await s.send(played())).status, 202);
  assert.deepEqual(await s.rows(), { visits: 1, matches: 1, fights: 1, fight_ships: 2 });
});

test('the visit of a second match is not kept again', async () => {
  const s = service();
  await s.send(played());
  await s.send(played({ match_id: newId() }));
  assert.deepEqual(await s.rows(), { visits: 1, matches: 2, fights: 2, fight_ships: 4 });
});

test('a trial is checked, but not kept', async () => {
  const s = service();
  assert.deepEqual(await s.send({ ...played(), is_trial: true }), { status: 202, body: { kept: false } });
  assert.equal((await s.send({ ...opened({ browser: 7 }), is_trial: true })).status, 400);
  assert.deepEqual(await s.rows(), { visits: 0, matches: 0, fights: 0, fight_ships: 0 });
});

test('a message with something wrong in it is refused whole, and the answer says what', async () => {
  const s = service(), res = await s.send(played({ mode: 'chess', human_count: -1 }));
  assert.deepEqual(res, { status: 400, body: { error: 'wrong', wrong: ['match.mode', 'match.human_count'] } });
  assert.deepEqual(await s.rows(), { visits: 0, matches: 0, fights: 0, fight_ships: 0 });
});

/** Lists in each other, as JSON. */
const nested = (deep: number) => '['.repeat(deep) + ']'.repeat(deep);
const inFight = (fight: object) => { const sent = structuredClone(played()); Object.assign(sent.match!.fights[0], fight); return sent; };
const withShip = (ship: object) => { const sent = structuredClone(played()); Object.assign(sent.match!.fights[0].ships[0], ship); return sent; };
const WRONG: [string, unknown, string][] = [
  ['nothing at all', null, 'visit.visit_id'],
  ['a visit without an id', opened({ visit_id: undefined }), 'visit.visit_id'],
  ['a sentence for a browser', opened({ browser: 'hello, <b>you</b>' }), 'visit.browser'],
  ['no word on whether it is a trial', { ...opened(), is_trial: undefined }, 'message.is_trial'],
  ['a page opened after it was sent', opened({ seconds_since_opened: -1 }), 'visit.seconds_since_opened'],
  ['a name for an id', opened({ visit_id: 'sean' }), 'visit.visit_id'],
  ['an id that the game would not make', opened({ visit_id: '01941f29-7c00-7000-8000-000000000000' }), 'visit.visit_id'],
  ['a word for a yes or no', opened({ has_touch_screen: 'yes' }), 'visit.has_touch_screen'],
  ['a pixel density of 0', opened({ pixel_density: 0 }), 'visit.pixel_density'],
  ['a sentence for the match that both players share', played({ shared_online_match_id: 'hello you' }), 'match.shared_online_match_id'],
  ['a sentence for a mission', inFight({ mission_id: 'hello you' }), 'fight.mission_id'],
  ['two fights of the same number', { ...opened(), match: { ...MATCH, fights: [{ ...FIGHT, ships: [] }, { ...FIGHT, ships: [] }] } }, 'fight.fight_number_in_match'],
  ['a list for the number of a fight', inFight({ fight_number_in_match: JSON.parse(nested(50_000)) }), 'fight.fight_number_in_match'],
  ['two ships in the same place', inFight({ ships: [SHIP, { ...SHIP, ship_id: 'pyre' }] }), 'ship.ship_number_in_seat'],
  ['a match that is no object', { ...opened(), match: 5 }, 'match.mode'],
  ['a match without its fights', { ...opened(), match: MATCH }, 'match.fights'],
  ['more ships than any match has', { ...opened(), match: { ...MATCH, fights: [{ ...FIGHT, ships: Array(401).fill(SHIP) }] } }, 'fight.ships'],
  ['more ships than any match has, over several fights', { ...opened(), match: { ...MATCH, fights: Array(3).fill({ ...FIGHT, ships: Array(200).fill(SHIP) }) } }, 'fight.ships'],
  ['half a use of an ability', withShip({ special_ability_uses: 0.5 }), 'ship.special_ability_uses'],
  ['an upgrade that is no word', withShip({ upgrade_ids_json: [{}] }), 'ship.upgrade_ids_json'],
  ['a list for the settings', played({ changed_settings_json: [] }), 'match.changed_settings_json'],
  ['a sentence deep in the options', played({ other_changed_options_json: { custom: ['who; are you'] } }), 'match.other_changed_options_json'],
  ['settings in settings without end', played({ changed_settings_json: { a: JSON.parse(nested(100_000)) } }), 'match.changed_settings_json'],
  ['too many settings', played({ changed_settings_json: { a: Array(4001).fill(1) } }), 'match.changed_settings_json'],
];
for (const [what, sent, column] of WRONG) test(`the service takes no message with ${what}`, () => {
  const wrong = wrongInUsage(sent);
  assert.ok(wrong.includes(column), wrong.join(', '));
});

const REAL: [string, unknown][] = [
  ['a ship that stole crew until it had more than it takes', withShip({ crew_percent_at_end: 180 })],
  ['a gauntlet for two', played({ mode: 'gauntlet', human_count: 2 })],
  ['a hundred tweaks, some of them in lists', played({ tweaked_field_names_json: Array.from({ length: 100 }, (_, i) => `ships/talon_interceptor.secondary.effects[${i}].damage`) })],
  ['a referring site with a long name', opened({ referring_site: `${'a-long-name.'.repeat(8)}example.com` })],
  ['a balance version that is not known', opened({ game_version: 'dev', balance_version: 0 })],
  ['an online match', played({ shared_online_match_id: '4294967295', browser_role: 'host' })],
  ['eight fights of fifty ships', gauntlet(8, 50)],
  ...GOAL_KINDS.map((kind): [string, unknown] => [`the goal ${kind}`, played({ melee_sides: 'teams', team_goal: kind })]),
  ...SKILLS.map((skill): [string, unknown] => [`the difficulty ${skill}`, played({ difficulty: skill })]),
  ...Object.keys({ planet: 1, star: 1, blackHole: 1 } satisfies Record<CentralBodyKind, 1>).map((kind): [string, unknown] => [`a ${kind} at the centre`, inFight({ central_body_kind: kind })]),
];
for (const [what, sent] of REAL) test(`the service takes ${what}`, () => assert.deepEqual(wrongInUsage(sent), []));

test('a message that is too long or no JSON is refused', async () => {
  const s = service();
  assert.equal((await s.send('{')).status, 400);
  assert.equal((await s.send(JSON.stringify(opened()) + ' '.repeat(MAX_USAGE_LENGTH))).status, 400);
});

test('one address may send only so much a minute, and others still get through', async () => {
  const s = service(1);
  await s.send(opened());
  assert.deepEqual(await s.send(opened()), { status: 429, body: { error: 'too-often' } });
  assert.equal((await s.send(opened(), { 'cf-connecting-ip': '5.6.7.8' })).status, 202);
});

test('all the addresses of one IPv6 connection count as one', async () => {
  const s = service(1);
  await s.send(opened(), { 'cf-connecting-ip': '2001:db8:1:2::1' });
  assert.equal((await s.send(opened(), { 'cf-connecting-ip': '2001:db8:1:2::2' })).status, 429);
});

test('nothing can be read from the service, and it has no other address', async () => {
  const s = service();
  assert.equal((await s.ask('/usage')).status, 405);
  assert.equal((await s.ask('/')).status, 404);
});

test('the service exports nothing but its default, or Cloudflare refuses it', () => assert.deepEqual(Object.keys(exported), ['default']));
