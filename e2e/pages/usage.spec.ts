// The page of how the game is played (tools/usage.html). Its numbers: unit/src/pages/shared/usage-figures.test.ts, and what the service counts: unit/services/usage/cloudflare/totals.test.ts.
import type { PackedTotals, Totals } from '../../services/usage/cloudflare/totals.ts';
import type { Page } from '@playwright/test';
import { expect, test } from '../support/fixtures.ts';

const SLICE = { age: 0, balance_version: 61, is_new: 0, has_touch_screen: 0 } as const,
  TOUCH = { ...SLICE, has_touch_screen: 1 } as const;
const VISITS = { visits: 200, played: 180, browser_matches: 400, started: 170, finished: 150, again: 90 };
const totals: Totals = {
  counted_at: Date.UTC(2026, 11, 30, 12),
  days: [{ balance_version: 61, is_new: 0, has_touch_screen: 0, day: 20817, visits: 12 }],
  visits: [
    { ...SLICE, ...VISITS },
    { ...TOUCH, ...VISITS, visits: 34 },
  ],
  modes: [{ ...SLICE, mode: 'gauntlet', melee_sides: 'not-applicable', matches: 40, seconds: 7200 }],
  ships: Array.from({ length: 13 }, (_, i) => ({
    ...SLICE,
    ship_id: i ? `ship_${i}` : 'iron_swarm',
    fights: 120,
    won: 100 - i,
    drawn: 0,
    scores: 1680,
    opponent_scores: 1680,
    visits: 30,
  })),
  specials: [{ ...SLICE, ship_id: 'mire_leech', fights: 40, unused: 30 }],
  options: [{ ...SLICE, option: 'hazards', visits: 160, changed: 1 }],
  values: [],
  online: [
    { ...SLICE, outcome: 'went-well', trouble: null, games: 7 },
    { ...SLICE, outcome: 'played-on', trouble: 'lost', games: 1 },
    { ...SLICE, outcome: 'went-wrong', trouble: 'lost', games: 2 },
    { ...SLICE, outcome: 'nobody-came', trouble: null, games: 4 },
  ],
};

/** As the service sends them. */
const sent = Object.fromEntries(
  Object.entries(totals).map(([name, rows]) => [
    name,
    typeof rows === 'number'
      ? rows
      : { columns: Object.keys(rows[0] ?? {}), rows: rows.map((r: object) => Object.values(r)) },
  ]),
) as PackedTotals;

const TOTALS_URL = 'https://star-melee-usage.sskirby-melee.workers.dev/totals';
/** The page, where the service gives its totals to whoever has the key. */
async function openPage(page: Page): Promise<void> {
  await page.route(TOTALS_URL, (route) => {
    const fits = route.request().headers().authorization === 'Bearer open-sesame',
      headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization' };
    return route.fulfill(
      route.request().method() === 'OPTIONS'
        ? { status: 204, headers }
        : { status: fits ? 200 : 401, json: fits ? sent : { error: 'key' }, headers },
    );
  });
  await page.goto('tools/usage.html');
}
async function signIn(page: Page, key = 'open-sesame'): Promise<void> {
  await page.getByLabel('Key').fill(key);
  await page.getByRole('button', { name: 'Open' }).click();
}

test('the usage page shows the totals, and those of what is picked', async ({ page }) => {
  await openPage(page);
  await signIn(page);
  await expect(page.locator('.kpis')).toContainText('234visits');
  await expect(page.locator('#ships .row').first()).toContainText('Iron Swarm');
  await page.getByRole('button', { name: 'Show all 13 ships' }).click();
  await expect(page.locator('#ships .row')).toHaveCount(13);
  await page.getByLabel('Players').selectOption('never played before');
  await expect(page.locator('.kpis')).toContainText('0visits');
  await page.getByLabel('Players').selectOption('everyone');
  await page.getByLabel('Balance version').selectOption('61');
  await page.getByLabel('Device').selectOption('with a touch screen');
  await expect(page.locator('.kpis')).toContainText('34visits');
});

/** Something that each part of the page says, by its id: a name and its numbers (12 visits on the 30th). */
const SAYS = {
  modes: 'Gauntlet2.0 h',
  days: '1230',
  options: 'Hazards1601%Hardly used',
  steps: 'Finished one300',
  specials: 'Mire Leech75%',
  online:
    '10 games in which somebody tried to join. In 4 more rooms nobody got in.712Went well: 7 (70%)Trouble, but they played on: 1 (10%)Went wrong: 2 (20%)',
};
test('every part of the usage page has its numbers', async ({ page }) => {
  // (one test: opening the page takes a second)
  await openPage(page);
  await signIn(page);
  for (const [id, words] of Object.entries(SAYS)) await expect(page.locator(`#${id}`)).toContainText(words);
});

test('the charts of the usage page are drawn to their numbers', async ({ page }) => {
  // (one test: opening the page takes a second)
  await openPage(page);
  await signIn(page);
  const size = async (selector: string, i = 0) => (await page.locator(selector).nth(i).boundingBox())!;
  /** How far along the first ship's plot the middle of a mark is, in percent. */
  const along = async (mark: number) => {
    const plot = await size('#ships .row > div'),
      { x, width } = await size('#ships .row > div > div', mark);
    return (100 * (x + width / 2 - plot.x)) / plot.width;
  };
  const [range, predicted, won] = [0, 1, 2];
  expect(await along(won)).toBeCloseTo(83.3, 0);
  expect(await along(predicted)).toBeCloseTo(50, 0);
  expect(Math.abs((await along(range)) - 83.3)).toBeLessThan(5);
  expect((await size('#specials u')).width / (await size('#specials div:has(> u)')).width).toBeCloseTo(0.75, 2);
  const online = '#online [aria-hidden] > div';
  expect((await size(online, 0)).width).toBeGreaterThan(2 * (await size(online, 2)).width);
  const day = (await size('#days u', 13)).height; // (the last is the busiest)
  expect(day).toBe(118);
});

test('on a phone, the online games that a trouble spoiled are red, beside those it did not', async ({ page }) => {
  await page.setViewportSize({ width: 667, height: 311 });
  await openPage(page);
  await signIn(page);
  const row = page.locator('#online tr', { hasText: 'Lost the connection in a match21' }),
    [spoiled, other] = [row.locator('td').nth(1), row.locator('td').nth(2)];
  await expect(spoiled).toHaveCSS('color', 'rgb(255, 138, 122)');
  expect((await spoiled.boundingBox())!.y).toBe((await other.boundingBox())!.y);
});

test('the usage page asks again after a wrong key', async ({ page }) => {
  await openPage(page);
  await signIn(page, 'sesame');
  await expect(page.getByRole('alert')).toHaveText('That is not the key.');
  await expect(page.getByLabel('Key')).toBeVisible();
});

/** From now on the service answers a request for its totals with this, or, with `null`, can't be reached. */
const answerInsteadOfTheTotals = (page: Page, answer: { status: number; json?: object; body?: string } | null) =>
  page.route(TOTALS_URL, (route) => {
    if (!answer) return route.abort();
    if (route.request().method() === 'OPTIONS') return route.fallback();
    return route.fulfill({ ...answer, headers: { 'access-control-allow-origin': '*' } });
  });

for (const [what, answer, says] of [
  ['of too many tries', { status: 429, json: { error: 'too-often' } }, 'Too many tries. Wait a minute.'],
  ['that the service has no key', { status: 503, json: { error: 'no-key-set' } }, 'The service has no key yet'],
  [
    'that there is too much to count',
    { status: 503, json: { error: 'too-much-to-count' } },
    'There are too many matches to count',
  ],
  ['of an answer that makes no sense', { status: 200, body: '<html>' }, "The service's answer makes no sense."],
  ["that the service can't be reached", null, 'Check your connection.'],
] as const)
  test(`the usage page tells ${what}`, async ({ page }) => {
    await openPage(page);
    await answerInsteadOfTheTotals(page, answer);
    await signIn(page);
    await expect(page.getByRole('alert')).toContainText(says);
  });

test('a key may have spaces', async ({ page }) => {
  let sentKey = '';
  await openPage(page);
  page.on('request', (r) => {
    if (r.method() === 'GET' && r.url().endsWith('/totals')) sentKey = r.headers().authorization;
  });
  await signIn(page, 'open sesame');
  await expect(page.getByRole('alert')).toBeVisible();
  expect(sentKey).toBe('Bearer open sesame');
});

test('a browser remembers the key of the usage page until it is told to forget it', async ({ page }) => {
  await openPage(page);
  await signIn(page);
  await expect(page.locator('.kpis')).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Forget the key' }).click();
  await page.reload();
  await expect(page.getByLabel('Key')).toBeVisible();
});
