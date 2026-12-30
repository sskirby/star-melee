// The page of how the game is played (tools/usage.html). Its numbers: test/usage-figures.test.ts, and what the service counts: test/usage-totals.test.ts.
import type { PackedTotals, Totals } from '../usage/totals.ts';
import { expect, test } from './fixtures.ts';

const SLICE = { age: 0, balance_version: 61, is_new: 0, has_touch_screen: 0 } as const, TOUCH = { ...SLICE, has_touch_screen: 1 } as const;
const VISITS = { visits: 200, played: 180, browser_matches: 400, started: 170, finished: 150, again: 90 };
const totals: Totals = {
  counted_at: Date.UTC(2026, 11, 30, 12), days: [{ balance_version: 61, is_new: 0, has_touch_screen: 0, day: 20817, visits: 12 }],
  visits: [{ ...SLICE, ...VISITS }, { ...TOUCH, ...VISITS, visits: 34 }], modes: [{ ...SLICE, mode: 'gauntlet', melee_sides: 'not-applicable', matches: 40, seconds: 7200 }],
  ships: Array.from({ length: 13 }, (_, i) => ({ ...SLICE, ship_id: i ? `ship_${i}` : 'iron_swarm', fights: 120, won: 100 - i, drawn: 0, scores: 1680, visits: 30 })),
  specials: [{ ...SLICE, ship_id: 'mire_leech', fights: 40, unused: 30 }], options: [{ ...SLICE, option: 'hazards', visits: 160, changed: 1 }], values: [],
};

/** As the service sends them. */
const sent = Object.fromEntries(Object.entries(totals).map(([name, rows]) => [name, typeof rows === 'number' ? rows : { columns: Object.keys(rows[0] ?? {}), rows: rows.map((r: object) => Object.values(r)) }])) as PackedTotals;

test('the usage page shows the totals, and those of what is picked', async ({ page }) => {
  await page.route('https://star-melee-usage.sskirby-melee.workers.dev/totals', (route) => route.fulfill({ json: sent, headers: { 'access-control-allow-origin': '*' } }));
  await page.goto('tools/usage.html');
  await expect(page.locator('.kpis')).toContainText('234visits');
  await expect(page.locator('#ships .row').first()).toContainText('Iron Swarm');
  await page.getByRole('button', { name: 'Show all 13 ships' }).click();
  await expect(page.locator('#ships .row:not(.axis)')).toHaveCount(13);
  await page.getByLabel('Device').selectOption('with a touch screen');
  await expect(page.locator('.kpis')).toContainText('34visits');
});

test('the usage page says so when the numbers do not come', async ({ page }) => {
  await page.route('https://star-melee-usage.sskirby-melee.workers.dev/totals', (route) => route.fulfill({ status: 503, body: '{}', headers: { 'access-control-allow-origin': '*' } }));
  await page.goto('tools/usage.html');
  await expect(page.getByRole('alert')).toContainText('503');
});
