// The pilot arena's page (arena.html). That its fights play as they were flown: unit/src/replay/saved-fight.test.ts.
import { readFile } from 'node:fs/promises';
import { flyBout, type Entrant } from '../../pilots/bouts.ts';
import { WATCHED } from '../../src/ai/arena-results.ts';
import type { SavedFight } from '../../src/replay/saved-fight.ts';
import { loadConfig } from '../../src/config/config.ts';
import { readJson } from '../../unit/support/read-json.ts';
import type { Page } from '@playwright/test';
import { expect, noPixels, test } from '../support/fixtures.ts';

const best = WATCHED.filter((p) => p.maker).slice(0, 3),
  [one, two, three] = best,
  hard = WATCHED.find((p) => p.skill)!;

// (Not the real ones, whose winners may change with the game. These are all by the same pilot, under the names of the best three.)
async function fly(...pairs: [string, string][]): Promise<SavedFight[]> {
  const code = await readFile(new URL('../../pilots/examples/hunter.js', import.meta.url), 'utf8'),
    roster = loadConfig(readJson);
  return Promise.all(
    pairs.map(async (seats, n): Promise<SavedFight> => {
      const entrants = seats.map((id): Entrant => (id === hard.id ? { name: id, skill: 'hard' } : { name: id, code }));
      const { ship, seed, keys, points, seconds } = await flyBout(roster, entrants, {
        seats: [0, 1],
        ship: 'torch_corvette',
        seed: n + 1,
        arena: 0,
        record: true,
      });
      return { seats, ship, seed, keys: keys!, points, seconds };
    }),
  );
}
const serve = (page: Page, fights: SavedFight[]) =>
  page.route('**/arena-fights.json', (route) => route.fulfill({ json: { fights } }));
const winnerOf = ({ seats, points }: SavedFight) =>
  points === 0.5 ? 'Nobody wins' : `${WATCHED.find((p) => p.id === seats[points ? 0 : 1])!.name} wins`;

/** How much wider and higher the canvas is than its place on the page. */
const canvasOverItsPlace = (page: Page) =>
  page.evaluate(() => {
    const c = document.querySelector('canvas')!,
      box = c.parentElement!;
    return [c.clientWidth - box.clientWidth, c.clientHeight - box.clientHeight];
  });
const seedShown = (page: Page) => page.evaluate(() => window.arenaPlayer!.fight!.seed);
/** The widths of the two crew bars, drawn with the world's ships at these shares of their crews for a moment. */
const crewBarsWithCrews = (page: Page, shares: [number, number]) =>
  page.evaluate(([first, second]) => {
    const p = window.arenaPlayer!,
      [a, b] = p.replay!.world.ships,
      crews = [a.crew, b.crew];
    [a.crew, b.crew] = [a.cfg.crew * first, b.cfg.crew * second];
    p.renderer.shake = 3;
    p.tick(0.01);
    [a.crew, b.crew] = crews; // (or the fight would go differently)
    return [0, 1].map((n) => document.querySelector<HTMLElement>(`.side${n} .crew .fill`)!.style.width);
  }, shares);
const colorsOfSides = (page: Page) =>
  page.evaluate(() =>
    [0, 1].map((n) => document.querySelector<HTMLElement>(`.side${n}`)!.style.getPropertyValue('--pc')),
  );
/** Whether a ship that is left still has its engine on, a few frames after the end. */
const stillThrustingAMomentLater = (page: Page) =>
  page.evaluate(() => {
    const p = window.arenaPlayer!;
    for (let i = 0; i < 6; i++) p.tick(0.05);
    return p.replay!.world.ships.some((s) => s.alive && s.thrusting);
  });
/** Well after the end, in how many places the winner is drawn over a dozen frames. */
const placesOfTheWinnerAfterAWhile = (page: Page) =>
  page.evaluate(() => {
    const p = window.arenaPlayer!,
      { renderer } = p,
      { world } = p.replay!,
      seen = new Set<string>();
    for (let i = 0; i < 60; i++) p.tick(0.05);
    const winner = world.ships.find((s) => s.alive) ?? world.asteroids[0];
    for (let i = 0; i < 12; i++) {
      p.tick(1 / 144);
      const { x, y } = renderer.views.get(winner.id)!.obj.position;
      seen.add(`${x} ${y}`);
    }
    return seen.size;
  });
const scrollingOfThePage = (page: Page) =>
  page.evaluate(() => {
    const el = document.scrollingElement!;
    return { longer: el.scrollHeight > innerHeight, noWider: el.scrollWidth <= innerWidth };
  });

const turnShipMarksOn = (page: Page) =>
  page.addInitScript(() => localStorage.setItem('starMelee.settings', JSON.stringify({ shipMarks: 'on' })));

/** Who sits in the fight on show. */
const seats = (page: Page) => page.evaluate(() => window.arenaPlayer!.fight!.seats);

/** The computer pilots' skills in the fight on show. */
const skills = (page: Page) =>
  page.evaluate(() => window.arenaPlayer!.replay!.recording.setup.seats.map((s) => s.skill));

test('a fight plays at once, other pilots can be picked, and it can be stopped and seen again', async ({ page }) => {
  const fights = await fly([one.id, two.id], [two.id, one.id], [three.id, one.id], [hard.id, one.id]);
  await serve(page, fights);
  await noPixels(page);
  await turnShipMarksOn(page); // (else only fights between people have marks)
  // It waits for whoever wants no motion (which the tests' browser says), and starts by itself for others.
  await page.goto('/arena.html?quality=low');
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.reload();
  const names = page.locator('#stage .text-\\(--pc\\)');
  await expect(names).toHaveText([one.name, two.name]);
  await expect.poll(() => page.evaluate(() => window.arenaPlayer!.replay!.at)).toBeGreaterThan(0);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('AI models wrote these pilots');
  // The picture is as big as its place on the page, not as the window.
  expect(await canvasOverItsPlace(page)).toEqual([0, 0]);

  const first = await seedShown(page);
  await page.getByRole('button', { name: 'Another fight of these two' }).click();
  await expect.poll(() => seedShown(page)).not.toBe(first);
  // The one picked on the right stays there, though they sit first in this fight.
  const against = page.getByRole('group', { name: 'against' });
  await against.getByRole('button', { name: three.name }).click();
  await expect(names).toHaveText([one.name, three.name]);
  // Each box has the mark of that pilot's ship, which here sit the other way round.
  for (const [side, mark] of [
    ['.side0', 'triangle'],
    ['.side1', 'star'],
  ])
    await expect(page.locator(`${side} svg.mark`)).toHaveAttribute('aria-label', mark);
  expect(await seats(page)).toEqual([three.id, one.id]);
  await expect(page).toHaveURL(new RegExp(`quality=low&a=${one.id}&b=${three.id}$`));

  await page.getByRole('button', { name: 'Pause' }).click();
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  // Bars and colours are those of the ship on that side: here the second and the first.
  expect(await crewBarsWithCrews(page, [1 / 4, 1 / 2])).toEqual(['50%', '25%']);
  const [left, right] = await colorsOfSides(page);
  expect(left).not.toBe(right);
  // A paused picture holds still.
  expect(await page.evaluate(() => window.arenaPlayer!.renderer.shake)).toBe(0);

  await page.getByRole('slider').press('End');
  await expect(page.locator('#outcome')).toHaveText(winnerOf(fights[2]));
  await page.getByRole('button', { name: 'Again' }).click();
  await expect(page.locator('#outcome')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();

  // The chart's button finds an opponent that this one has a fight with. (Two and three never met.)
  await page.locator('#chart > div', { hasText: two.name }).getByRole('button', { name: 'Watch' }).click();
  await expect(names).toHaveText([two.name, one.name]);
  const inOrder = (await seats(page))[0] === two.id;
  expect(await colorsOfSides(page)).toEqual(inOrder ? [right, left] : [left, right]); // (a colour goes with the seat, and those two sat the other way round)
  await expect(against.getByRole('button', { name: three.name })).toBeDisabled();
  await expect(
    page.locator('#chart > div', { hasText: WATCHED.filter((p) => p.maker)[3].name }).getByRole('button'),
  ).toHaveCount(0);

  // The game's own pilot flies again, from the same start.
  await page.goto(`/arena.html?a=${one.id}&b=${encodeURIComponent(hard.id)}`);
  await expect(page.getByText("the best of the game's own computer pilots")).toBeVisible();
  await page.getByRole('slider').press('End');
  await expect(page.locator('#outcome')).toHaveText(winnerOf(fights[3]));
  expect(await skills(page)).toEqual(['hard', undefined]);
  // The arena moves on for a moment with the engines off, so the winner doesn't hang there in a flame.
  expect(await stillThrustingAMomentLater(page)).toBe(false);
  // Then everything stands still.
  expect(await placesOfTheWinnerAfterAWhile(page)).toBe(1);
  // The page is longer than the window, and no wider. Keys scroll it.
  expect(await scrollingOfThePage(page)).toEqual({ longer: true, noWider: true });
  await page.reload();
  await expect(names.first()).toBeVisible();
  // (Again until it does: the browser can miss a key just after a page has loaded.)
  await expect(async () => {
    await page.keyboard.press('End');
    expect(await page.evaluate(() => scrollY)).toBeGreaterThan(100);
  }).toPass();
});

test('a fight whose keys run out before it is decided says so', async ({ page }) => {
  const [fight] = await fly([one.id, two.id]);
  await serve(page, [
    {
      ...fight,
      keys: [
        [0, 60],
        [0, 60],
      ],
    },
  ]);
  await noPixels(page);
  await page.goto('/arena.html?quality=low');
  await page.getByRole('slider').press('End');
  await expect(page.locator('#outcome')).toHaveText('The recording ends here');
});

test("the pilots' names have no ship markers by default, as no people fly", async ({ page }) => {
  await serve(page, await fly([one.id, two.id]));
  await noPixels(page);
  await page.goto('/arena.html?quality=low');
  await expect(page.locator('.side1')).toContainText(two.name);
  await expect(page.locator('svg.mark')).toHaveCount(0);
});

test("on an upright phone the names and buttons don't cover the arena", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await serve(page, await fly([one.id, two.id]));
  await noPixels(page);
  await page.goto('/arena.html');
  const box = async (sel: string) => (await page.locator(sel).boundingBox())!;
  await expect(page.locator('.side1')).toBeVisible();
  const [arena, names, buttons] = await Promise.all(['#stage canvas', '.side1', '#play'].map(box));
  expect(names.y + names.height).toBeLessThanOrEqual(arena.y + 1);
  expect(buttons.y).toBeGreaterThanOrEqual(arena.y + arena.height - 1);
  expect(await page.evaluate(() => document.scrollingElement!.scrollWidth)).toBe(390);
});

test('without its fights, or 3D graphics, the page says so and still has the ratings', async ({ page }) => {
  await noPixels(page);
  const shows = async (why: string) => {
    await page.goto('/arena.html');
    await expect(page.getByText("The fights can't be shown")).toContainText(why);
    await expect(page.locator('#chart')).toContainText(WATCHED[0].name);
    await expect(page.getByRole('button')).toHaveText(['Reload']);
  };
  await page.route('**/arena-fights.json', (route) => route.fulfill({ status: 404 }));
  await shows('404');
  await serve(page, []);
  await shows('none');
  // The game no longer has the ship of the only fight.
  await serve(page, [{ ...(await fly([one.id, two.id]))[0], ship: 'gone' }]);
  await shows('none');
  const fights = await fly([two.id, three.id]);
  // The best has no fight.
  await serve(page, fights);
  await page.goto('/arena.html');
  await expect(page.locator('#stage .text-\\(--pc\\)')).toHaveText([two.name, three.name]);
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.getContext = () => null;
  });
  await shows('3D graphics');
  await page.route('**/assets/arena-*.js', (route) => route.fulfill({ status: 404 }));
  await page.goto('/arena.html');
  await expect(page.getByRole('alert')).toContainText('could not be downloaded');
});
