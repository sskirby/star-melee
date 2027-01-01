// The box for the player's name. (What counts as a name, and where it is shown: integration/settings/player-name.test.ts.)
import { test, expect, openGame, noPixels } from '../support/fixtures.ts';
import type { Page } from '@playwright/test';
import type { NetLink } from '../../src/online/net.ts';
import type { Received, StartInfo } from '../../src/online/protocol.ts';

/** Online as the host, with someone who says only their name. */
const goOnline = (page: Page, name: string) =>
  page.evaluate((name) => {
    const told: string[] = [];
    Object.assign(window, { told });
    window.starMelee.connectOnline(
      {
        send: (m: { type: string; name?: string }) => {
          if (m.type === 'name') told.push(m.name!);
        },
        close() {},
      } as unknown as NetLink,
      0,
      'TEST',
    );
    window.starMelee.online!.receive({ type: 'name', who: 1, name } as Received);
  }, name);
/** The match begins, between two of the ship with the longest name. */
const fight = () => {
  const g = window.starMelee,
    { config } = g;
  const long = [...config.ships].sort((a, b) => b.name.length - a.name.length)[0].id;
  g.online!.beginMatch({
    seed: 1,
    mode: 'duel',
    ships: [long, long],
    teams: null,
    arena: { hazards: 'normal', rule: null },
    delayTicks: 3,
    tune: config.net,
    hashEvery: 60,
    countdown: 0,
  } as StartInfo);
};
const told = (page: Page) => page.evaluate(() => (window as unknown as { told: string[] }).told);

test('a name typed before or after joining reaches the opponent, and typing it presses no keys of the game', async ({
  page,
}) => {
  await noPixels(page);
  await openGame(page);
  await page.click('#btn-online');
  await page.locator('#lobby-name').pressSequentially('Sean K');
  await expect(page.locator('#lobby-name')).toHaveValue('Sean K');
  await goOnline(page, 'Bob');
  expect(await told(page)).toEqual(['Sean K']);

  const set = () =>
    page.evaluate(() => {
      const g = window.starMelee;
      g.tick(1 / 60);
      return [g.mode, g.picks[0].ship, g.picks[0].ready, g.sound.muted, g.state];
    });
  const before = await set(),
    box = page.locator('#picker-name');
  await expect(box).toHaveValue('Sean K');
  await box.fill('');
  await box.pressSequentially('wasdtmf fghjklzxcvb'); // cut at 16
  await expect(box).toHaveValue('wasdtmf fghjklzx');
  expect(await set()).toEqual(before);
  expect(await told(page)).toHaveLength(1);
  await box.press('Enter');
  await expect(box).not.toBeFocused();
  expect(await told(page)).toEqual(['Sean K', 'wasdtmf fghjklzx']);
  expect(await set(), 'nor was that Enter for the game').toEqual(before);
  // A keyboard that composes its words doesn't double them.
  await box.fill('');
  const ime = await page.context().newCDPSession(page);
  for (const text of ['ㅅ', '셔', '션'])
    await ime.send('Input.imeSetComposition', { text, selectionStart: 1, selectionEnd: 1 });
  await ime.send('Input.insertText', { text: '션' });
  await expect(box).toHaveValue('션');
  // Nor does it get more letters in than fit, and its Enter that ends a word doesn't leave the box.
  await box.fill('');
  const long = 'abcdefghijklmnopqrst';
  for (const n of [10, 16, 20])
    await ime.send('Input.imeSetComposition', { text: long.slice(0, n), selectionStart: n, selectionEnd: n });
  await box.dispatchEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true });
  await box.dispatchEvent('keydown', { key: 'Enter', keyCode: 229, bubbles: true });
  await expect(box).toBeFocused();
  await ime.send('Input.insertText', { text: long });
  await expect(box).toHaveValue(long.slice(0, 16));
  // In a full box a letter in the middle is refused, and the cursor stays.
  await box.press('Home');
  await box.pressSequentially('xy');
  await expect(box).toHaveValue(long.slice(0, 16));
  expect(await box.evaluate((b: HTMLInputElement) => b.selectionStart)).toBe(0);
  // An emoji counts as one, and what is pasted is cut to what fits. (insertText comes in one piece, as a paste does.)
  await box.fill('fifteen letters');
  await page.keyboard.insertText('🚀');
  await expect(box).toHaveValue('fifteen letters🚀');
  await box.fill('ab');
  await box.press('ArrowLeft');
  await page.keyboard.insertText('🔥'.repeat(20));
  await expect(box).toHaveValue(`a${'🔥'.repeat(14)}b`);
  await box.fill('션 ');
  await box.press('Escape');
  await expect(box).not.toBeFocused();
  await expect(box, 'tidied').toHaveValue('션');
  expect((await told(page)).at(-1)).toBe('션');
  expect(await page.evaluate(() => !!window.starMelee.online)).toBe(true);
});

test('a player still typing as the opponent joins goes on in the picker, and one still typing as the match starts is heard all the same', async ({
  page,
}) => {
  await noPixels(page);
  await openGame(page);
  await page.click('#btn-online');
  await page.locator('#lobby-name').pressSequentially('Be ');
  await goOnline(page, 'Bob');
  await expect(page.locator('#picker-name')).toBeFocused();
  await page.keyboard.type('atm');
  await expect(page.locator('#picker-name')).toHaveValue('Be atm');
  expect(await page.evaluate(() => window.starMelee.mode)).toBe('duel');
  await page.evaluate(fight);
  await expect.poll(() => told(page)).toEqual(['Be', 'Be atm']);
  // Back in the picker nobody is typing.
  await page.evaluate(() => window.starMelee.showMenu());
  await expect(page.locator('#picker-name')).toBeVisible();
  await expect(page.locator('#picker-name')).not.toBeFocused();
});

test('a player who typed a name and left the box as it was picks a ship with the keys once the opponent joins', async ({
  page,
}) => {
  await page.clock.install();
  await noPixels(page);
  await openGame(page);
  await page.click('#btn-online');
  await page.locator('#lobby-name').pressSequentially('Sean');
  await page.evaluate(() => {
    const { lobby } = window.starMelee;
    lobby.showCode('ABCDE');
    lobby.setStatus('');
  });
  await expect(page.locator('#btn-copy-link')).toBeVisible();
  await expect(page.locator('#lobby-name'), 'the code coming up takes no focus from it').toBeFocused();
  await page.clock.runFor(1600); // long enough after the last key not to be typing any more
  await goOnline(page, 'Bob');
  await expect(page.locator('#picker-name')).toHaveValue('Sean');
  const before = await page.evaluate(() => window.starMelee.picks[0].ship);
  await page.keyboard.press('KeyS');
  const after = await page.evaluate(() => {
    const g = window.starMelee;
    g.tick(1 / 60);
    return { ship: g.picks[0].ship, name: g.myName };
  });
  expect(after.ship).not.toBe(before);
  expect(after.name).toBe('Sean');
});

for (const [what, use] of [
  ['phone', { viewport: { width: 667, height: 311 }, hasTouch: true, isMobile: true }],
  ['desktop', { viewport: { width: 1280, height: 720 } }],
] as const) {
  test.describe(what, () => {
    test.use(use);
    test('both lists start level beside the longest name', async ({ page }) => {
      await noPixels(page);
      await openGame(page);
      await goOnline(page, 'W'.repeat(16));
      await page.evaluate(() => window.starMelee.online!.receive({ type: 'away', who: 1, away: true } as Received));
      await expect(page.locator('[data-player="1"] h2')).toContainText('switched away');
      const lists = await page
        .locator('#players .ships')
        .evaluateAll((all) => all.map((l) => l.getBoundingClientRect().top));
      expect(Math.abs(lists[0] - lists[1])).toBeLessThan(1);
    });
  });
}
