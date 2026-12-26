// The pilot arena's page (arena.html). That its fights play as they were flown: test/saved-fight.test.ts.
import { readFile } from 'node:fs/promises';
import { flyBout, type Entrant } from '../pilots/bouts.ts';
import { WATCHED } from '../src/arena-results.ts';
import type { SavedFight } from '../src/saved-fight.ts';
import { loadRoster } from '../tools/fights.ts';
import { expect, noPixels, test } from './fixtures.ts';

test('a fight plays at once, other pilots can be picked, and it can be stopped and seen again', async ({ page }) => {
  // (The deploy flies the real ones, which takes longer. These are all by the same pilot, under the names of the best three.)
  const code = await readFile(new URL('../pilots/examples/hunter.js', import.meta.url), 'utf8'), roster = await loadRoster(), hunter: Entrant = { name: 'hunter', code };
  const best = WATCHED.filter((p) => p.maker).slice(0, 3), [one, two, three] = best;
  const fly = async (seats: [string, string], seed: number): Promise<SavedFight> => {
    const { ship, keys, points, seconds } = await flyBout(roster, [hunter, hunter], { seats: [0, 1], ship: 'torch_corvette', seed, arena: 0, record: true });
    return { seats, ship, seed, keys: keys!, points, seconds };
  };
  const fights = await Promise.all([fly([one.id, two.id], 1), fly([two.id, one.id], 2), fly([three.id, one.id], 3)]);
  await page.route('**/arena-fights.json', (route) => route.fulfill({ json: fights }));
  await noPixels(page);
  // It waits for whoever wants no motion (which the tests' browser says), and starts by itself for others.
  await page.goto('/arena.html');
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.reload();
  const names = page.locator('#stage .text-\\(--pc\\)');
  await expect(names).toHaveText([one.name, two.name]);
  await expect.poll(() => page.evaluate(() => window.arenaPlayer!.replay!.at)).toBeGreaterThan(0);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('AI models wrote these pilots');

  const first = await page.evaluate(() => window.arenaPlayer!.fight!.seed);
  await page.getByRole('button', { name: 'Another fight of these two' }).click();
  await expect.poll(() => page.evaluate(() => window.arenaPlayer!.fight!.seed)).not.toBe(first);
  // The one picked on the right stays there, though they sit first in this fight.
  await page.getByRole('group', { name: 'against' }).getByRole('button', { name: three.name }).click();
  await expect(names).toHaveText([one.name, three.name]);
  expect(await page.evaluate(() => window.arenaPlayer!.fight!.seats)).toEqual([three.id, one.id]);
  await expect(page).toHaveURL(new RegExp(`a=${one.id}&b=${three.id}$`));
  // Those two never met.
  await page.getByRole('group', { name: 'Watch' }).getByRole('button', { name: three.name }).click();
  await expect(names).toHaveText([three.name, one.name]);
  await expect(page.getByRole('group', { name: 'against' }).getByRole('button', { name: two.name })).toBeDisabled();

  await page.getByRole('button', { name: 'Pause' }).click();
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  await page.getByRole('slider').press('End');
  const winner = fights[2].points === 0.5 ? 'Nobody wins' : `${[one, three][fights[2].points].name} wins`;
  await expect(page.locator('#outcome')).toHaveText(winner);
  await page.getByRole('button', { name: 'Again' }).click();
  await expect(page.locator('#outcome')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
  // The page is longer than the window, and no wider.
  expect(await page.evaluate(() => { const el = document.querySelector('#arena')!; return [el.scrollHeight > el.clientHeight, el.scrollWidth <= el.clientWidth]; })).toEqual([true, true]);
});

test('without its fights the page still has the ratings', async ({ page }) => {
  await page.route('**/arena-fights.json', (route) => route.fulfill({ status: 404 }));
  await page.goto('/arena.html');
  await expect(page.getByText('The fights can\'t be shown')).toBeVisible();
  await expect(page.locator('#chart')).toContainText(WATCHED[0].name);
});
