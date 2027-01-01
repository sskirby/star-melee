// The totals that the usage service counts for the usage page (services/usage/totals.ts).
import '../../support/chance.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MOST_ROWS,
  MOST_TO_COUNT,
  OPTIONS,
  SHAPE,
  totalsJson,
  unpacked,
  type Option,
  type PackedTotals,
  type Totals,
} from '../../../services/usage/totals.ts';
import { USUAL_ARENA } from '../../../src/melee/arena-choice.ts';
import { LAST_TEAM } from '../../../src/melee/goals.ts';
import { MAX_SETTINGS, type FightShipRow, type SentUsage } from '../../../src/telemetry/usage-rows.ts';
import { newId } from '../../../src/maths/util.ts';
import worker from '../../../services/usage/worker.ts';
import { FIGHT, KEY, MATCH, opened, service, SHIP } from '../fakes/usage-service.ts';

const HOUR = 60 * 60_000,
  DAY = 24 * HOUR,
  NOW = Date.UTC(2026, 11, 30, 12);
/** A visit of its own with one match, of one fight between these ships (two people's, if nothing is said). */
const matchOf = (
  match: object = {},
  ships: Partial<FightShipRow>[] = [{}, { ship_id: 'mire_leech', ship_score: 16, fight_result: 'lost' }],
  visit: object = {},
): SentUsage => ({
  ...opened({ visit_id: newId(), ...visit }),
  match: {
    ...MATCH,
    match_id: newId(),
    changed_settings_json: {},
    tweaked_field_names_json: [],
    other_changed_options_json: {},
    ...match,
    fights: [{ ...FIGHT, ships: ships.map((s, seat) => ({ ...SHIP, seat_number: seat, team_number: seat, ...s })) }],
  },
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
const sum = <K extends string>(rows: readonly Record<K, number>[], column: K) =>
  rows.reduce((n, r) => n + r[column], 0);
const option = (t: Totals, name: string) => {
  const rows = t.options.filter((o) => o.option === name);
  return { visits: sum(rows, 'visits'), changed: sum(rows, 'changed') };
};

/** So many visits by this balance version. */
const visitsBy = (balance_version: number, visits = 5, visit = {}) =>
  Array.from({ length: visits }, () => opened({ ...visit, visit_id: newId(), balance_version }));

test('without any visit there are totals, with nothing in them', async () => {
  const { counted_at: _, ...parts } = await totalsOf();
  assert.deepEqual(parts, {
    visits: [],
    days: [],
    modes: [],
    ships: [],
    specials: [],
    options: [],
    values: [],
    online: [],
  });
});

test('a visit is counted by its version, its device and whether it is the first', async () => {
  const [visit] = (await totalsOf(...visitsBy(61, 5, { matches_played_before_at_least: 0 }))).visits;
  assert.deepEqual(visit, {
    age: 0,
    balance_version: 61,
    is_new: 1,
    has_touch_screen: 1,
    visits: 5,
    played: 0,
    browser_matches: 0,
    started: 0,
    finished: 0,
    again: 0,
  });
});

for (const [who, visit] of [
  ["the pilot arena's visitors", { page_name: 'pilot-arena' }],
  ['bots', { browser: 'headless-chrome' }],
] as const)
  test(`${who} are left out`, async () => {
    assert.deepEqual((await totalsOf(opened(visit), matchOf({}, undefined, visit))).visits, []);
  });

test('a visit is as old as when its page was opened', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const ago = (days: number) => opened({ visit_id: newId(), seconds_since_opened: days * 24 * 60 * 60 });
  assert.deepEqual((await totalsOf(ago(1), ago(8), ago(31), ago(91))).visits.map((v) => v.age).sort(), [0, 1, 2, 3]);
});

test('the days are the last fourteen', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const ago = (days: number) => opened({ visit_id: newId(), seconds_since_opened: days * 24 * 60 * 60 }),
    today = Math.floor(NOW / DAY);
  assert.deepEqual((await totalsOf(ago(0), ago(13), ago(14))).days.map((d) => d.day).sort(), [today - 13, today]);
});

test('only the six newest balance versions are told apart', async () => {
  const { visits } = await totalsOf(...Array.from({ length: 8 }, (_, i) => visitsBy(50 + i, i ? 5 : 20)).flat()); // (the oldest has the most)
  assert.deepEqual(
    visits.map((v) => [v.balance_version, v.visits]).sort(([a], [b]) => a - b),
    [[0, 25], ...Array.from({ length: 6 }, (_, i) => [52 + i, 5])],
  );
});

test('a balance version with fewer than five visits, such as a made-up one, takes no place', async () => {
  const { visits } = await totalsOf(
    ...visitsBy(61),
    ...Array.from({ length: 6 }, (_, i) => visitsBy(999_990 + i, 4)).flat(),
  );
  assert.deepEqual(
    visits.map((v) => [v.balance_version, v.visits]).sort(([a], [b]) => a - b),
    [
      [0, 24],
      [61, 5],
    ],
  );
});

test('a visit from a browser that can not tell what it played is not of a player who came back', async () => {
  assert.equal((await totalsOf(opened({ matches_played_before_at_least: -1 }))).visits[0].is_new, null);
});

test('a visit with two matches has started another, and one that left its match has not finished it', async () => {
  const two = matchOf(),
    more = { ...two, match: { ...two.match!, match_id: newId() } };
  const {
    visits: [v],
  } = await totalsOf(two, more, matchOf({ was_finished: false }));
  assert.deepEqual([v.visits, v.started, v.finished, v.again], [2, 2, 1, 1]);
});

test('practice is playing, but no match that was started', async () => {
  const {
    visits: [v],
  } = await totalsOf(matchOf({ mode: 'practice', melee_sides: 'not-applicable' }));
  assert.deepEqual([v.played, v.started, v.finished], [1, 0, 0]);
});

const LEECH = { ship_id: 'mire_leech', fight_result: 'lost' } as const;
const ONLINE = { shared_online_match_id: '77', browser_role: 'host' };
/** An online match as the browser of the guest, or of whoever watched, tells of it. */
const alsoFrom = (browser_role: string) => {
  const sent = matchOf({ ...ONLINE, browser_role });
  sent.match!.fights = [];
  return sent;
};

test('an online match is one match, with the time of both players', async () => {
  const { modes } = await totalsOf(matchOf(ONLINE), alsoFrom('guest'), alsoFrom('spectator'));
  assert.deepEqual([sum(modes, 'matches'), sum(modes, 'seconds')], [1, 140]);
});

test("a spectator of the oldest rows, who is 'watching' there, has not played either", async () => {
  const s = service();
  await s.send(alsoFrom('spectator'));
  await s.query("UPDATE matches SET browser_role = 'watching'");
  assert.deepEqual((await totals(s)).modes, []);
});

test('an online match of a computer and a phone is one match', async () => {
  const guest = alsoFrom('guest');
  guest.visit.has_touch_screen = false;
  assert.equal(sum((await totalsOf(matchOf(ONLINE), guest)).modes, 'matches'), 1);
});

test('a host who reloads in a match has not started another', async () => {
  const before = matchOf(ONLINE),
    after = matchOf(ONLINE);
  const { modes, visits } = await totalsOf(before, after);
  assert.deepEqual([sum(modes, 'matches'), sum(visits, 'again')], [1, 0]);
});

test('a fight between two people counts for both ships', async () => {
  const { ships } = await totalsOf(matchOf());
  assert.deepEqual(
    ships.map(({ ship_id, fights, won, drawn, visits }) => [ship_id, fights, won, drawn, visits]).sort(),
    [
      ['mire_leech', 1, 0, 0, 1],
      ['talon_interceptor', 1, 1, 0, 1],
    ],
  );
});

test('the scores of a ship, and of those it met, are added up fight by fight', async () => {
  const weaker = { ...LEECH, ship_score: 14 };
  const { ships } = await totalsOf(matchOf(), matchOf({}, [{ ship_score: 21 }, weaker]));
  assert.deepEqual(ships.map((s) => [s.ship_id, s.scores, s.opponent_scores]).sort(), [
    ['mire_leech', 30, 41],
    ['talon_interceptor', 41, 30],
  ]);
});

test('a ship that fought twice in one visit has one visit behind it', async () => {
  const two = matchOf(),
    more = { ...two, match: { ...two.match!, match_id: newId() } };
  assert.deepEqual(
    (await totalsOf(two, more)).ships.map((s) => [s.fights, s.visits]),
    [
      [2, 1],
      [2, 1],
    ],
  );
});

test('a draw is counted as one', async () => {
  const { ships } = await totalsOf(
    matchOf({}, [{ fight_result: 'draw' }, { ship_id: 'mire_leech', fight_result: 'draw' }]),
  );
  assert.deepEqual(
    ships.map((s) => [s.won, s.drawn]),
    [
      [0, 1],
      [0, 1],
    ],
  );
});

const NO_JUDGE: [string, SentUsage][] = [
  ['against the computer', matchOf({}, [{}, { ...LEECH, pilot_kind: 'computer-hard' }])],
  ['of three', matchOf({}, [{}, LEECH, { ...LEECH, ship_id: 'hive_kraken' }])],
  ['of a ship against its like', matchOf({}, [{}, { fight_result: 'lost' }])],
  ['of partners', matchOf({}, [{}, { ...LEECH, team_number: 0 }])],
  ["against a player's own ship", matchOf({}, [{}, { ...LEECH, ship_id: 'custom', ship_score: null }])],
  ['that was left', matchOf({}, [{ fight_result: 'unfinished' }, { ...LEECH, fight_result: 'unfinished' }])],
  ['with a special rule', matchOf({ special_rule: 'fast_shots' })],
  ['with tweaks', matchOf({ tweaked_field_names_json: ['ships/mire_leech.crew'] })],
  ['in a gauntlet', matchOf({ mode: 'gauntlet', melee_sides: 'not-applicable' })],
  ['of two teams, for a goal', matchOf({ melee_sides: 'teams', team_goal: 'tug' })],
  ['of two fleets', matchOf({ melee_sides: 'free' })],
];
for (const [what, sent] of NO_JUDGE)
  test(`a fight ${what} says nothing about scores`, async () => assert.deepEqual((await totalsOf(sent)).ships, []));

test("a special that a person never used is counted, but not the computer's", async () => {
  const { specials } = await totalsOf(
    matchOf({}, [{ special_ability_uses: 0 }, { ...LEECH, special_ability_uses: 0, pilot_kind: 'computer-easy' }]),
    matchOf(),
  );
  assert.deepEqual(specials.map((s) => [s.ship_id, s.fights, s.unused]).sort(), [
    ['mire_leech', 1, 0],
    ['talon_interceptor', 2, 1],
  ]);
});

for (const [what, match, ship] of [
  ["a player's own ship", {}, { ship_id: 'custom', ship_score: null }],
  ['a fight that was left', {}, { fight_result: 'unfinished' }],
  ['a tweaked fight', { tweaked_field_names_json: ['ships/mire_leech.crew'] }, {}],
] as const)
  test(`the special of ${what} is not counted`, async () =>
    assert.deepEqual((await totalsOf(matchOf(match, [ship]))).specials, []));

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
  [
    'extra_points',
    matchOf({ melee_sides: 'teams', team_goal: 'last', other_changed_options_json: { extraPoints: [0, 10] } }),
    'on',
  ],
  ['ships_kept', matchOf({ melee_sides: 'free', other_changed_options_json: { shipsKept: [1, 0] } }), 'on'],
  ['ships_kept', matchOf({ melee_sides: 'teams', other_changed_options_json: { shipsKept: [1, 0] } }), 'on'],
  [
    'ships_kept',
    matchOf({ melee_sides: 'pve', difficulty: 'normal', other_changed_options_json: { shipsKept: [1, 0] } }),
    'on',
  ],
  [
    'daily_run',
    matchOf({ mode: 'gauntlet', melee_sides: 'not-applicable', other_changed_options_json: { dailyRun: true } }),
    'on',
  ],
  ['tweaks', matchOf({ tweaked_field_names_json: ['ships/mire_leech.crew'] }), 'on'],
];
for (const [name, sent, value] of CHANGED)
  test(`${name} set to ${value} (${sent.match!.mode}, ${sent.match!.melee_sides}) is an option that was changed`, async () => {
    const t = await totalsOf(sent);
    assert.deepEqual(option(t, name), { visits: 1, changed: 1 });
    assert.deepEqual(
      t.values.filter((v) => v.option === name).map((v) => [v.value, v.matches]),
      [[value, 1]],
    );
  });

test('a match with every option as usual changes none', async () => {
  const { options } = await totalsOf(matchOf({}, [{}, { ...AI, pilot_kind: 'computer-normal' }]));
  assert.deepEqual(options.map((o) => [o.option, o.changed]).sort(), [
    ['computer_level', 0],
    ['hazards', 0],
    ['special_rule', 0],
    ['tweaks', 0],
  ]);
});

test('practice has no options', async () =>
  assert.deepEqual((await totalsOf(matchOf({ mode: 'practice', melee_sides: 'not-applicable' }))).options, []));

test('the enemies of a mission are no computer level that somebody chose', async () => {
  assert.deepEqual(
    option(await totalsOf(matchOf({ melee_sides: 'pve', difficulty: 'normal' }, [{}, AI])), 'computer_level'),
    { visits: 0, changed: 0 },
  );
});

test('a visit that changes an option in one match of two has changed it', async () => {
  const sent = matchOf(),
    other = { ...sent, match: { ...sent.match!, match_id: newId(), hazard_level: 'high' } };
  assert.deepEqual(option(await totalsOf(sent, other), 'hazards'), { visits: 1, changed: 1 });
});

test("the options of an online match are the host's alone", async () => {
  assert.deepEqual(option(await totalsOf(matchOf(ONLINE), alsoFrom('guest')), 'hazards'), { visits: 1, changed: 0 });
});

test("a setting that was changed is told with its value, a guest's too", async () => {
  const guest = alsoFrom('guest');
  guest.match!.changed_settings_json = { jokes: false };
  const t = await totalsOf(guest);
  assert.deepEqual(
    [option(t, 'setting.jokes'), t.values.find((v) => v.option === 'setting.jokes')?.value],
    [{ visits: 1, changed: 1 }, '0'],
  );
});

test('made-up settings are cut short, and lists left out', async () => {
  const sent = matchOf({ changed_settings_json: { ['k'.repeat(100)]: 'v'.repeat(100), list: ['x'] } });
  assert.deepEqual(
    (await totalsOf(sent)).values.filter((v) => v.option.startsWith('setting.')).map((v) => [v.option, v.value]),
    [[`setting.${'k'.repeat(40)}`, 'v'.repeat(24)]],
  );
});

test('of too many different values, those that most matches have are kept', async () => {
  const s = service(),
    many = Math.ceil(MOST_ROWS / (MAX_SETTINGS - 1)) + 1;
  for (let i = 0; i < many; i++)
    await s.send(
      matchOf({
        changed_settings_json: Object.fromEntries([
          ['wayOut', false],
          ...Array.from({ length: MAX_SETTINGS - 1 }, (_, k) => [`made.up.${i}.${k}`, 1]),
        ]),
      }),
    );
  const { values } = await totals(s);
  assert.equal(values.length, MOST_ROWS);
  assert.equal(values.find((v) => v.option === 'setting.wayOut')?.matches, many);
});

test('what is usual here is what the menu begins with', () => {
  assert.deepEqual(
    [OPTIONS.hazards.usual, OPTIONS.special_rule.usual, OPTIONS.team_goal.usual],
    [USUAL_ARENA.hazards, USUAL_ARENA.rule ?? 'none', LAST_TEAM.kind],
  );
});

test('totals are counted again after an hour, not before', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const s = service(),
    visits = async () => sum((await totals(s)).visits, 'visits');
  assert.equal(await visits(), 0);
  await s.send(opened());
  t.mock.timers.tick(HOUR - 1);
  assert.equal(await visits(), 0);
  t.mock.timers.tick(1);
  assert.equal(await visits(), 1);
});

test('totals that take many rows to count are kept for longer, so that a day reads no more than 2 million', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const s = service({ rowsRead: 100_000 }); // (for each of the eight parts, so 9.6 hours)
  await totals(s);
  t.mock.timers.tick(9 * HOUR);
  assert.equal((await totals(s)).counted_at, NOW);
  t.mock.timers.tick(HOUR);
  assert.equal((await totals(s)).counted_at, NOW + 10 * HOUR);
});

test('totals that came to take more rows are kept for longer from then on', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const s = service({ rowsRead: 100_000 }),
    counted = async () => (await totals(s)).counted_at;
  await s.query(`INSERT INTO kept_totals VALUES (${SHAPE}, ${NOW - DAY}, 0, '{}')`);
  assert.equal(await counted(), NOW);
  t.mock.timers.tick(8 * HOUR);
  assert.equal(await counted(), NOW);
});

test('totals of another shape are not shown', async () => {
  const s = service();
  await s.query(`INSERT INTO kept_totals VALUES (0, ${Date.now()}, 0, '{}')`);
  assert.deepEqual((await totals(s)).visits, []);
});

test('of two who ask at once, one has the totals counted again and the other gets the older ones', async () => {
  const { db } = service(),
    at = async (now: number) => JSON.parse((await totalsJson(db, now, assert.fail))!).counted_at;
  await at(NOW);
  assert.deepEqual(await Promise.all([at(NOW + HOUR), at(NOW + HOUR)]), [NOW + HOUR, NOW]);
});

/** So many rows that counting them would take the leaderboard's share. */
const tooMany = (s: ReturnType<typeof service>) =>
  s.query(`INSERT INTO rows_written_by_day VALUES (1, 50000), (2, 50000), (3, ${MOST_TO_COUNT - 100_000 + 1})`);

test('with too many rows to count, the last totals stay, and the owner hears of it', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const s = service();
  await totals(s);
  await tooMany(s);
  t.mock.timers.tick(DAY);
  assert.equal((await totals(s)).counted_at, NOW);
  assert.deepEqual(
    s.reports.map((r) => r.message),
    ['The usage service has too many rows to count, so its totals stay as they are'],
  );
});

test('with too many rows to count and no totals yet, the page hears why', async () => {
  const s = service();
  await tooMany(s);
  assert.deepEqual(await s.ask('/totals', { headers: { authorization: `Bearer ${KEY}` } }), {
    status: 503,
    body: { error: 'too-much-to-count' },
  });
});

test('totals that can not be kept are given all the same, and the owner hears why', async () => {
  const s = service();
  await s.query("CREATE TRIGGER full BEFORE INSERT ON kept_totals BEGIN SELECT RAISE(ABORT, 'too big'); END");
  assert.deepEqual((await totals(s)).visits, []);
  assert.deepEqual(
    s.reports.map((r) => r.exception?.values[0].value),
    ['The usage service could not keep its totals: too big'],
  );
});

for (const [what, headers] of [
  ['no key', {}],
  ['another key', { authorization: 'Bearer open-sesam' }],
  ['the key alone', { authorization: KEY }],
] as const)
  test(`whoever comes with ${what} gets no totals`, async () => {
    assert.deepEqual(await service().ask('/totals', { headers }), { status: 401, body: { error: 'key' } });
  });

for (const authorization of ['', 'Bearer ', 'Bearer undefined'])
  test(`until a key is set, "${authorization}" gets no totals`, async () => {
    assert.deepEqual(await service({ key: '' }).ask('/totals', { headers: { authorization } }), {
      status: 503,
      body: { error: 'no-key-set' },
    });
  });

test('a missing key does not hide that the service breaks down', async () => {
  const s = service({ key: '' });
  await s.ask('/totals');
  await s.query('DROP TABLE visits');
  await s.send(opened());
  assert.deepEqual(
    s.reports.map((r) => r.message),
    [
      'The usage service was deployed without the key to its totals',
      'The usage service could not keep what a page sent',
    ],
  );
});

test('one address may try only so many keys a minute', async () => {
  const s = service({ limit: 1 }),
    tried = () => s.ask('/totals', { headers: { authorization: 'Bearer x', 'cf-connecting-ip': '1.2.3.4' } });
  await tried();
  assert.equal((await tried()).status, 429);
});

test('a browser may send the key from the page, but nothing more to where matches go', async () => {
  const s = service();
  const { status, headers } = await worker.fetch(
    new Request('https://usage.test/totals', { method: 'OPTIONS' }),
    {} as never,
    {} as never,
  );
  assert.deepEqual(
    [status, headers.get('access-control-allow-origin'), headers.get('access-control-allow-headers')],
    [204, '*', 'authorization'],
  );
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
    assert.deepEqual(
      s.reports.map((r) => r.message),
      [message],
    );
  });
}

type Told = [who: string, step_name: string, step_reason?: string, seconds_later?: number];
/**
 * How the totals tell of online games of which the browsers said this, a second apart, or `seconds_later`. 'guest?' does not know the room yet.
 * After a reload a page is another visit: 'host 2'. It is the same visit as 'guest 2' and 'spectator 2'.
 */
async function online(...games: Told[][]): Promise<string[]> {
  const s = service();
  for (const told of games) {
    const room = newId(),
      visits = new Map<string, { visit: string; steps: number }>();
    let at = 0;
    for (const [who, step_name, step_reason = 'not-applicable', later = 1] of told) {
      at += later;
      const [role, nth] = who.replace('?', '').split(' '),
        visit = nth ?? role,
        by = visits.get(visit) ?? { visit: newId(), steps: 0 };
      visits.set(visit, by);
      const step = {
        step_number_in_visit: by.steps++,
        shared_online_room_id: who.includes('?') ? null : room,
        shared_online_match_id: null,
        browser_role: role,
        step_name,
        step_reason,
        other_game_version: 'not-applicable',
        seconds_ago: 1000 - at,
      };
      assert.equal(
        (await s.send({ ...opened({ visit_id: by.visit, seconds_since_opened: 2000 }), online_steps: [step] })).status,
        202,
      );
    }
  }
  return (await totals(s)).online
    .flatMap((o) => Array<string>(o.games).fill(o.trouble ? `${o.outcome}: ${o.trouble}` : o.outcome))
    .sort();
}
const TOGETHER: Told[] = [
    ['host', 'room-opened', 'new'],
    ['host', 'joined', 'new'],
    ['guest', 'joined', 'new'],
  ],
  PLAYING: Told[] = [...TOGETHER, ['host', 'match-began'], ['guest', 'match-began']];
const LEAVING: Told[] = [
    ['guest', 'left'],
    ['host', 'other-left', 'left-in-match'],
  ],
  DIFFER: Told[] = [
    ...TOGETHER,
    ['host', 'versions-differ', 'own-copy-older'],
    ['guest', 'versions-differ', 'own-copy-newer'],
  ];
const LOST: Told[] = [
    ...PLAYING,
    ['host', 'connection-lost', 'silent-in-match'],
    ['guest', 'connection-lost', 'silent-in-match'],
  ],
  STUCK: Told[] = [...PLAYING, ['host', 'stuck', 'fight'], ['guest', 'stuck', 'fight']];

const GAMES: [string, Told[], string[]][] = [
  ['that they play until one leaves', [...PLAYING, ...LEAVING], ['went-well']],
  ['in which they meet but do not play', [...TOGETHER, ...LEAVING], ['went-well']],
  [
    'to which nobody comes',
    [
      ['host', 'room-opened', 'new'],
      ['host', 'connecting-given-up', 'waiting'],
    ],
    ['nobody-came'],
  ],
  [
    'that they play after the host reloaded for the same version',
    [
      ...DIFFER,
      ['host 2', 'room-opened', 'after-reload'],
      ['guest', 'joined', 'came-back'],
      ['host 2', 'joined', 'new'],
      ['host 2', 'match-began'],
    ],
    ['played-on: versions'],
  ],
  ['that different versions end', [...DIFFER, ['guest', 'left']], ['went-wrong: versions']],
  ['whose guest is lost for good', [...LOST, ['host', 'not-back', 'guest-gone']], ['went-wrong: lost']],
  [
    'whose guest was lost and came back',
    [...LOST, ['guest', 'joined', 'came-back'], ['guest', 'match-went-on'], ['guest', 'left']],
    ['played-on: lost'],
  ],
  [
    'whose guest is lost after the match',
    [...PLAYING, ['host', 'connection-lost', 'closed-between-matches']],
    ['went-well'],
  ],
  ['that stands still until one leaves', [...STUCK, ...LEAVING], ['went-wrong: stuck']],
  ['that stood still and went on', [...STUCK, ['host', 'unstuck', 'fight']], ['played-on: stuck']],
  ['that breaks down', [...PLAYING, ['host', 'broke-down', 'flooded']], ['went-wrong: broke-down']],
  [
    'with two troubles, of which the last ends it',
    [...LOST, ['guest', 'match-went-on'], ['host', 'stuck', 'fight']],
    ['went-wrong: stuck'],
  ],
  [
    'whose guest got in at the second try',
    [
      ['host', 'room-opened', 'new'],
      ['guest?', 'connecting-failed', 'answer-timeout'],
      ['guest', 'joined', 'new'],
      ['guest', 'left'],
    ],
    ['played-on: connecting'],
  ],
  [
    'that a guest never got into',
    [
      ['guest?', 'connecting-failed', 'answer-negotiation-failed'],
      ['guest?', 'connecting-failed', 'answer-negotiation-failed'],
    ],
    ['went-wrong: connecting'],
  ],
  ['with a wrong code', [['guest?', 'connecting-failed', 'connect-peer-unavailable']], []],
  [
    'of which only a spectator lost the connection',
    [...PLAYING, ['spectator', 'connection-lost', 'closed-in-match'], ...LEAVING],
    ['went-well'],
  ],
  [
    'that breaks down as it begins',
    [...TOGETHER, ['host', 'match-began'], ['host', 'broke-down', 'play'], ['guest', 'match-began']],
    ['went-wrong: broke-down'],
  ],
  ['whose room could not be opened', [['host', 'connecting-failed', 'server-timeout']], []],
  [
    'whose room code dies after the match',
    [...PLAYING, ...LEAVING, ['host', 'connecting-failed', 'connect-server-lost']],
    ['went-well'],
  ],
  [
    'whose spectator got in at the second try',
    [...PLAYING, ['guest 2?', 'connecting-failed', 'answer-timeout'], ['spectator 2', 'joined', 'new'], ...LEAVING],
    ['went-well'],
  ],
  [
    'whose host had failed to join another',
    [
      ['guest 2?', 'connecting-failed', 'answer-timeout'],
      ['host 2', 'room-opened', 'new'],
    ],
    ['nobody-came', 'went-wrong: connecting'],
  ],
  [
    'that the host stops waiting for',
    [...PLAYING, ['host', 'stopped-waiting'], ['guest', 'other-left', 'stopped-waiting-in-match']],
    ['went-wrong: lost'],
  ],
  [
    'that never begins, until one is not ready any more',
    [...TOGETHER, ['host', 'stuck', 'start'], ['host', 'unstuck', 'start'], ...LEAVING],
    ['went-wrong: stuck'],
  ],
  [
    'that begins after all',
    [
      ...TOGETHER,
      ['host', 'stuck', 'start'],
      ['host', 'unstuck', 'start'],
      ['guest', 'left'],
      ['guest', 'joined', 'new'],
      ['host', 'match-began'],
    ],
    ['played-on: stuck'],
  ],
  [
    'of three that one is lost from for good',
    [...PLAYING, ['guest 2', 'joined', 'new'], ['host', 'connection-lost', 'closed-in-match'], ...LEAVING],
    ['went-wrong: lost'],
  ],
  [
    'that a guest knocked for in vain',
    [
      ['host', 'room-opened', 'new'],
      ['host', 'knock-failed', 'negotiation-failed'],
      ['guest?', 'connecting-failed', 'connect-negotiation-failed'],
    ],
    ['nobody-came', 'went-wrong: connecting'],
  ],
  [
    'whose guest closes the page while they connect',
    [
      ['host', 'room-opened', 'new'],
      ['host', 'knock-failed', 'closed'],
      ['guest?', 'connecting-given-up', 'page-closed'],
    ],
    ['nobody-came'],
  ],
  [
    'whose third player got in at the second try, to watch at first',
    [
      ...PLAYING,
      ['guest 3?', 'connecting-failed', 'answer-timeout'],
      ['spectator 3', 'joined', 'new'],
      ['guest 3', 'match-began'],
      ...LEAVING,
    ],
    ['played-on: connecting'],
  ],
  [
    'whose guest got in at the second try and hosts later',
    [
      ['guest 2?', 'connecting-failed', 'answer-timeout'],
      ['guest 2', 'joined', 'new'],
      ['host 2', 'room-opened', 'new'],
    ],
    ['played-on: connecting'],
  ],
  [
    'whose player is heard to be back just before the host tells that they were lost',
    [...PLAYING, ['guest 2', 'match-went-on'], ['host', 'connection-lost', 'closed-in-match', 0]],
    ['played-on: lost'],
  ],
  [
    'that breaks down as it goes on',
    [...PLAYING, ['guest 2', 'broke-down', 'load-match'], ['host', 'match-went-on']],
    ['went-wrong: broke-down'],
  ],
  [
    'that begins just as it seems stuck',
    [...TOGETHER, ['host', 'stuck', 'start'], ['host', 'match-began']],
    ['played-on: stuck'],
  ],
  ['with a full room', [['guest?', 'connecting-failed', 'answer-full']], []],
  [
    'whose two copies have other files',
    [...TOGETHER, ['guest', 'connecting-failed', 'hello-config'], ['host', 'joined', 'new']],
    ['went-wrong: versions'],
  ],
  [
    'whose tweaks cannot be used',
    [...TOGETHER, ['guest', 'connecting-failed', 'hello-tweaks']],
    ['went-wrong: broke-down'],
  ],
  [
    'of which the versions are not even understood',
    [['guest?', 'connecting-failed', 'answer-version']],
    ['went-wrong: versions'],
  ],
];
for (const [what, told, counted] of GAMES)
  test(`an online game ${what} counts as ${counted.join() || 'none'}`, async () =>
    assert.deepEqual(await online(told), counted));

test('online games are counted one by one', async () => {
  assert.deepEqual(await online(PLAYING, LOST, PLAYING), ['went-well', 'went-well', 'went-wrong: lost']);
});

test('two strangers who both fail to join are two games', async () => {
  const failed: Told[] = [['guest?', 'connecting-failed', 'answer-timeout']];
  assert.deepEqual(await online(failed, failed), ['went-wrong: connecting', 'went-wrong: connecting']);
});

test('an online game is counted with the visits like that of whoever told of it first', async () => {
  const s = service(),
    room = newId();
  for (const [i, browser_role] of (['host', 'guest'] as const).entries()) {
    const step = {
      step_number_in_visit: 0,
      shared_online_room_id: room,
      shared_online_match_id: null,
      browser_role,
      step_name: 'joined',
      step_reason: 'new',
      other_game_version: 'not-applicable',
      seconds_ago: 100 - i,
    };
    await s.send({
      ...opened({ visit_id: newId(), seconds_since_opened: 200, has_touch_screen: browser_role === 'host' }),
      online_steps: [step],
    });
  }
  assert.deepEqual(
    (await totals(s)).online.map((o) => [o.has_touch_screen, o.games]),
    [[1, 1]],
  );
});

test('the online games of bots are not counted', async () => {
  const s = service(),
    step = {
      step_number_in_visit: 0,
      shared_online_room_id: newId(),
      shared_online_match_id: null,
      browser_role: 'host',
      step_name: 'joined',
      step_reason: 'new',
      other_game_version: 'not-applicable',
      seconds_ago: 1,
    };
  await s.send({ ...opened({ browser: 'headless-chrome' }), online_steps: [step] });
  assert.deepEqual((await totals(s)).online, []);
});

test('a part that the service does not send yet is empty', () => {
  assert.deepEqual(unpacked({ counted_at: 1 } as PackedTotals).online, []);
});
