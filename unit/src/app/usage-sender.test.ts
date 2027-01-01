// What a page sends to the usage service, and when (src/app/usage-sender.ts). What it tells of a match: integration/match/match-usage.test.ts.
import '../../support/chance.ts';
import { clearReports, device, errors } from '../telemetry/fakes/reports.ts'; // (first: see there)
import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_ONLINE_STEPS, wrongInUsage, type SentUsage } from '../../../src/telemetry/usage-rows.ts';
import type { NotedStep } from '../../../src/online/online-log.ts';
import { newId } from '../../../src/maths/util.ts';
import type { SentMatch } from '../../../src/match/match-usage.ts';

const kept = new Map<string, string>();
Object.assign(globalThis, {
  localStorage: {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => {
      kept.set(k, v);
    },
    removeItem: (k: string) => {
      kept.delete(k);
    },
  },
  document: {},
  innerWidth: 1280,
  innerHeight: 720.5,
});
const { deviceOf, sendOnlineStep, sendUsage, sendVisit } = await import('../../../src/app/usage-sender.ts');

/** What the service was sent, and what it answers. */
let sent: { url: string; usage: SentUsage; keepalive: boolean }[], answer: () => Promise<Response>;
beforeEach(() => {
  sent = [];
  answer = async () => Response.json({ kept: true }, { status: 202 });
  kept.clear();
  Object.assign(document, { referrer: 'https://news.example.com/item?id=secret' });
  clearReports();
  mock.method(globalThis, 'fetch', (url: string, { body, keepalive }: { body: string; keepalive: boolean }) => {
    sent.push({ url, usage: JSON.parse(body), keepalive });
    return answer();
  });
});
afterEach(() => mock.restoreAll());

/** A match in which nothing special was set. */
const MATCH: SentMatch = {
  match_id: newId(),
  shared_online_match_id: null,
  browser_role: 'local',
  mode: 'melee',
  melee_sides: 'duel',
  team_goal: 'not-applicable',
  difficulty: 'not-applicable',
  human_count: 1,
  computer_count: 1,
  hazard_level: 'normal',
  special_rule: 'none',
  has_changing_central_body: false,
  was_finished: true,
  seconds_played: 30,
  changed_settings_json: {},
  tweaked_field_names_json: [],
  other_changed_options_json: {},
  fights: [],
};
/** Once the answer has been read. */
const answered = () =>
  new Promise((done) => {
    setImmediate(done);
  });

test('opening the page sends a visit without a match, which the service would take', () => {
  sendVisit('game');
  assert.deepEqual(
    sent.map((s) => [s.usage.visit.page_name, s.usage.match, wrongInUsage(s.usage)]),
    [['game', null, []]],
  );
});

test('a match is sent with its visit, which the service would take', (t) => {
  t.mock.method(performance, 'now', () => 0);
  sendVisit('game');
  sendUsage(MATCH);
  assert.deepEqual(sent[1].usage.visit, sent[0].usage.visit);
  assert.deepEqual([sent[1].usage.match, wrongInUsage(sent[1].usage)], [MATCH, []]);
});

test('a visit goes by the number that is on its errors', () => {
  sendVisit('game');
  assert.equal(sent[0].usage.visit.visit_id, device.tags.visit);
});

test('what the browser does not send along with a closing page, as too much is on its way, is sent without that', async () => {
  answer = async () => {
    if (sent.at(-1)!.keepalive) throw new TypeError('Failed to fetch');
    return Response.json({ kept: true }, { status: 202 });
  };
  sendVisit('game');
  await answered();
  assert.deepEqual(
    sent.map((s) => s.keepalive),
    [true, false],
  );
});

test('any copy but the live site sends a trial, which is not kept', () => {
  sendVisit('game');
  assert.equal(sent[0].usage.is_trial, true);
});

test('the live site sends what is to be kept', (t) => {
  t.mock.property(globalThis, 'location', new URL('https://sskirby.github.io/star-melee/') as never);
  sendVisit('game');
  assert.equal(sent[0].usage.is_trial, false);
});

test('of the page that the player came from, only the site is told', () => {
  sendVisit('game');
  assert.equal(sent[0].usage.visit.referring_site, 'news.example.com');
});

test('a page whose address is only numbers is no site', () => {
  Object.assign(document, { referrer: 'http://[::1]:8000/' });
  sendVisit('game');
  assert.deepEqual([sent[0].usage.visit.referring_site, wrongInUsage(sent[0].usage)], ['other', []]);
});

for (const [points, touch] of [
  [0, false],
  [5, true],
] as const) {
  test(`a screen that takes ${points} fingers at once is told as ${touch ? 'a' : 'no'} touch screen`, (t) => {
    t.mock.getter(globalThis, 'navigator', () => ({ userAgent: 'Node', maxTouchPoints: points }));
    sendVisit('game');
    assert.equal(sent[0].usage.visit.has_touch_screen, touch);
  });
}

test('the pixel density of the screen is told, rounded to two places', (t) => {
  t.mock.property(globalThis, 'devicePixelRatio', 2.625);
  sendVisit('game');
  assert.equal(sent[0].usage.visit.pixel_density, 2.63);
});

test('a match that was only watched is not one that this browser played', () => {
  sendVisit('game');
  sendUsage({ ...MATCH, browser_role: 'spectator' });
  sendVisit('game');
  assert.equal(sent[2].usage.visit.matches_played_before_at_least, 0);
});

test('a match says how long ago its page was opened', (t) => {
  sendVisit('game');
  t.mock.method(performance, 'now', () => 90_400);
  sendUsage(MATCH);
  assert.equal(sent[1].usage.visit.seconds_since_opened, 90);
});

test('a browser that blocks storage does not know how many it played', (t) => {
  t.mock.getter(globalThis, 'localStorage', () => {
    throw new Error('blocked');
  });
  sendVisit('game');
  assert.equal(sent[0].usage.visit.matches_played_before_at_least, -1);
});

test('matches are counted on this browser, for the next visit', () => {
  sendVisit('game');
  sendUsage(MATCH);
  sendUsage(MATCH);
  sendVisit('game');
  assert.deepEqual(
    [sent[0], sent[3]].map((s) => s.usage.visit.matches_played_before_at_least),
    [0, 2],
  );
});

test('a match goes out also while the page closes', () => {
  sendVisit('game');
  sendUsage(MATCH);
  assert.equal(sent[1].keepalive, true);
});

test('what is too long for a closing page is sent as any other', () => {
  sendVisit('game');
  sendUsage({ ...MATCH, tweaked_field_names_json: Array(7000).fill('game.gravity') });
  assert.equal(sent[1].keepalive, false);
});

const step = (n = 0): NotedStep => ({
  step_number_in_visit: n,
  shared_online_room_id: null,
  shared_online_match_id: null,
  browser_role: 'guest',
  step_name: 'joined',
  step_reason: 'new',
  other_game_version: 'not-applicable',
  at: performance.now(),
});
const stepsIn = (s: { usage: SentUsage }) => s.usage.online_steps?.map((one) => one.step_number_in_visit);

test('a step of an online game is sent at once, as the service would take it', () => {
  sendVisit('game');
  sendOnlineStep(step());
  assert.deepEqual(
    sent.slice(1).map((s) => [stepsIn(s), wrongInUsage(s.usage)]),
    [[[0], []]],
  );
});

test('a step that got through is not sent again', async () => {
  sendVisit('game');
  sendOnlineStep(step(0));
  await answered();
  sendOnlineStep(step(1));
  assert.deepEqual(sent.map(stepsIn), [undefined, [0], [1]]);
});

test('a step on its way is not sent again meanwhile', () => {
  sendVisit('game');
  sendOnlineStep(step(0));
  sendOnlineStep(step(1));
  assert.deepEqual(sent.map(stepsIn), [undefined, [0], [1]]);
});

const works = async () => Response.json({ kept: true }, { status: 202 });
/** This many steps have not got through, as the service answered so. */
async function unsent(many: number, badly: () => Promise<Response>): Promise<void> {
  sendVisit('game');
  answer = badly;
  for (let i = 0; i < many; i++) sendOnlineStep(step(i));
  await answered();
  await answered(); // (each is tried twice, with and without `keepalive`)
  answer = works;
  sent = [];
}
const noConnection = () => Promise.reject(new TypeError('Failed to fetch'));

const OUT_OF_REACH: [string, () => Promise<Response>][] = [
  ['there is no connection', noConnection],
  ['the service has had enough of this address', async () => Response.json({}, { status: 429 })],
  ['the service has had enough for today', async () => Response.json({}, { status: 503 })],
  ['the service has a trouble of its own', async () => Response.json({}, { status: 500 })],
];
for (const [why, badly] of OUT_OF_REACH)
  test(`a step that doesn't get through because ${why} goes along with the next`, async () => {
    await unsent(1, badly);
    sendOnlineStep(step(1));
    assert.deepEqual(sent.map(stepsIn), [[0, 1]]);
  });

test('a step that did not get through goes along with a match', async () => {
  await unsent(1, noConnection);
  sendUsage(MATCH);
  assert.deepEqual(
    sent.map((s) => [stepsIn(s), s.usage.match?.match_id]),
    [[[0], MATCH.match_id]],
  );
});

test('a step says how long ago it was, by the time it gets through', async (t) => {
  let now = 1000;
  t.mock.method(performance, 'now', () => now);
  await unsent(1, noConnection);
  now += 4000;
  sendUsage(MATCH);
  assert.equal(sent[0].usage.online_steps![0].seconds_ago, 4);
});

test('of too many steps for one message the newest are sent', async () => {
  await unsent(MAX_ONLINE_STEPS + 5, noConnection);
  sendUsage(MATCH);
  assert.deepEqual([stepsIn(sent[0])!.length, stepsIn(sent[0])!.at(-1)], [MAX_ONLINE_STEPS, MAX_ONLINE_STEPS + 4]);
});

test('a service that takes what we sent is no error', async () => {
  sendVisit('game');
  await answered();
  assert.deepEqual(errors, []);
});

test('a service that refuses what we sent is an error of ours, with what was wrong', async () => {
  answer = async () => Response.json({ error: 'wrong', wrong: ['visit.browser'] }, { status: 400 });
  sendVisit('game');
  await answered();
  assert.deepEqual(
    errors.map((e) => e.err.message),
    ['The usage service did not take what we sent: 400 visit.browser'],
  );
});

for (const [status, what] of [
  [429, 'that hears too much from this address'],
  [500, 'that broke down'],
  [503, 'that is full for today'],
] as const) {
  test(`a service ${what} (${status}) is no error of the page's`, async () => {
    answer = async () => Response.json({}, { status });
    sendVisit('game');
    await answered();
    assert.deepEqual(errors, []);
  });
}

test('a service that cannot be reached is no error', async () => {
  answer = () => Promise.reject(new TypeError('Failed to fetch'));
  sendVisit('game');
  await answered();
  assert.deepEqual(errors, []);
});

const DEVICES: [string, string, boolean, string, string][] = [
  [
    'Chrome on Windows',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36',
    false,
    'chrome',
    'windows',
  ],
  [
    'Edge',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0',
    false,
    'edge',
    'windows',
  ],
  [
    'Safari on a Mac',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15',
    false,
    'safari',
    'macos',
  ],
  [
    'Safari on an iPad, which says it is a Mac',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15',
    true,
    'safari',
    'ipados',
  ],
  [
    'Safari on an iPhone',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1',
    true,
    'safari',
    'ios',
  ],
  [
    'Chrome on an iPhone',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/143.0.0.0 Mobile/15E148 Safari/604.1',
    true,
    'chrome',
    'ios',
  ],
  [
    "Samsung's on Android",
    'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/29.0 Chrome/136.0.0.0 Mobile Safari/537.36',
    true,
    'samsung',
    'android',
  ],
  [
    'Firefox on Linux',
    'Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0',
    false,
    'firefox',
    'linux',
  ],
  ['something else', 'curl/8.0', false, 'other', 'other'],
];
for (const [name, agent, touch, browser, operating_system] of DEVICES) {
  test(`${name} is told apart`, () => assert.deepEqual(deviceOf(agent, touch), { browser, operating_system }));
}
