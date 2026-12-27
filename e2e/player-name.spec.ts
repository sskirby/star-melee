// The box for the player's name, and long names on small screens. (What counts as a name, and where it is shown: test/player-name.test.ts.)
import { test, expect, openGame, noPixels } from './fixtures.ts';
import type { Page } from '@playwright/test';
import type { NetLink } from '../src/net.ts';
import type { Received, StartInfo } from '../src/protocol.ts';

/** Online as the host, with someone who says only their name. */
const goOnline = (page: Page, name: string) => page.evaluate((name) => {
  const told: string[] = [];
  Object.assign(window, { told });
  window.kirbyMelee.connectOnline({ send: (m: { type: string; name?: string }) => { if (m.type === 'name') told.push(m.name!); }, close() {} } as unknown as NetLink, 0, 'TEST');
  window.kirbyMelee.online!.receive({ type: 'name', who: 1, name } as Received);
}, name);
/** The match begins, between two of the ship with the longest name, or teams of them. */
const fight = (teams: boolean) => {
  const g = window.kirbyMelee, { config } = g;
  const long = [...config.ships].sort((a, b) => b.name.length - a.name.length)[0].id;
  g.online!.beginMatch({ seed: 1, mode: teams ? 'team' : 'duel', ships: [long, long], teams: teams ? [[long, long], [long, long]] : null, arena: { hazards: 'normal', rule: null }, delayTicks: 3, tune: config.net, hashEvery: 60, countdown: 0 } as StartInfo);
};
const told = (page: Page) => page.evaluate(() => (window as unknown as { told: string[] }).told);

test('a name typed before or after joining reaches the opponent, and typing it presses no keys of the game', async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  await page.click('#btn-online');
  await page.locator('#lobby-name').pressSequentially('Sean K');
  await expect(page.locator('#lobby-name')).toHaveValue('Sean K');
  await goOnline(page, 'Bob');
  expect(await told(page)).toEqual(['Sean K']);

  const set = () => page.evaluate(() => { const g = window.kirbyMelee; g.tick(1 / 60); return [g.mode, g.picks[0].ship, g.picks[0].ready, g.sound.muted, g.state]; });
  const before = await set(), box = page.locator('#picker-name');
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
  for (const text of ['ㅅ', '셔', '션']) await ime.send('Input.imeSetComposition', { text, selectionStart: 1, selectionEnd: 1 });
  await ime.send('Input.insertText', { text: '션' });
  await expect(box).toHaveValue('션');
  // Nor does it get more letters in than fit, and its Enter that ends a word doesn't leave the box.
  await box.fill('');
  const long = 'abcdefghijklmnopqrst';
  for (const n of [10, 16, 20]) await ime.send('Input.imeSetComposition', { text: long.slice(0, n), selectionStart: n, selectionEnd: n });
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
  expect(await page.evaluate(() => !!window.kirbyMelee.online)).toBe(true);
});

test('a player still typing as the opponent joins goes on in the picker, and one still typing as the match starts is heard all the same', async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  await page.click('#btn-online');
  await page.locator('#lobby-name').pressSequentially('Be ');
  await goOnline(page, 'Bob');
  await expect(page.locator('#picker-name')).toBeFocused();
  await page.keyboard.type('atm');
  await expect(page.locator('#picker-name')).toHaveValue('Be atm');
  expect(await page.evaluate(() => window.kirbyMelee.mode)).toBe('duel');
  await page.evaluate(fight, false);
  await expect.poll(() => told(page)).toEqual(['Be', 'Be atm']);
  // Back in the picker nobody is typing.
  await page.evaluate(() => window.kirbyMelee.showMenu());
  await expect(page.locator('#picker-name')).toBeVisible();
  await expect(page.locator('#picker-name')).not.toBeFocused();
});

test('a player who typed a name and left the box as it was picks a ship with the keys once the opponent joins', async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  await page.click('#btn-online');
  await page.locator('#lobby-name').pressSequentially('Sean');
  await page.evaluate(() => { const { lobby } = window.kirbyMelee; lobby.showCode('ABCDE'); lobby.setStatus(''); });
  await expect(page.locator('#btn-copy-link')).toBeVisible();
  await expect(page.locator('#lobby-name'), 'the code coming up takes no focus from it').toBeFocused();
  await page.waitForTimeout(1600); // no longer typing
  await goOnline(page, 'Bob');
  await expect(page.locator('#picker-name')).toHaveValue('Sean');
  const before = await page.evaluate(() => window.kirbyMelee.picks[0].ship);
  await page.keyboard.press('KeyS');
  const after = await page.evaluate(() => { const g = window.kirbyMelee; g.tick(1 / 60); return { ship: g.picks[0].ship, name: g.myName }; });
  expect(after.ship).not.toBe(before);
  expect(after.name).toBe('Sean');
});

test('the READY tags leave room for both names, however wide the window', async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  await goOnline(page, 'Alexandra');
  await page.evaluate(() => {
    const g = window.kirbyMelee;
    g.online!.receive({ type: 'away', who: 1, away: true } as Received);
    for (const pick of g.picks) pick.ready = true;
    g.render();
  });
  for (const width of [568, 700, 800, 900, 960, 1000, 1110, 1280]) {
    await page.setViewportSize({ width, height: 720 });
    const seen = await page.evaluate(() => {
      const $ = (selector: string) => document.querySelector<HTMLElement>(selector)!;
      const left = (i: number) => { const t = $(`[data-player="${i}"] .ready-tag`); return t.parentElement!.getBoundingClientRect().right - parseFloat(getComputedStyle(t).right) - t.offsetWidth; }; // (it grows in)
      const name = $('[data-player="1"] h2 .name'), box = $('#picker-name'), style = getComputedStyle(box);
      return {
        clear: [box, $('[data-player="1"] h2')].map((e, i) => e.getBoundingClientRect().right <= left(i)),
        cut: name.scrollWidth - name.clientWidth,
        box: box.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
      };
    });
    expect(seen, `at ${width}`).toMatchObject({ clear: [true, true], cut: 0 });
    expect(seen.box, `at ${width}`).toBeGreaterThan(40);
  }
});

test('online, both columns fit a narrow window, whatever the players are called', async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  await goOnline(page, '');
  for (const name of ['', 'W'.repeat(16)]) {
    await page.evaluate((name) => { for (const m of [{ type: 'name', who: 1, name }, { type: 'away', who: 1, away: true }]) window.kirbyMelee.online!.receive(m as Received); }, name);
    for (const width of [620, 700, 780]) {
      await page.setViewportSize({ width, height: 800 });
      const [a, b] = await page.locator('[data-player]:has(h2)').evaluateAll((all) => all.map((c) => c.getBoundingClientRect().toJSON() as DOMRect));
      expect(b.right, `${name} at ${width}`).toBeLessThanOrEqual(width);
      expect(Math.abs(a.width - b.width), `${name} at ${width}`).toBeLessThan(2);
    }
  }
});

for (const [what, use] of [['phone', { viewport: { width: 568, height: 320 }, hasTouch: true, isMobile: true }], ['desktop', { viewport: { width: 1280, height: 720 } }]] as const) {
  test.describe(what, () => {
    test.use(use);
    test('the longest name fits its places', async ({ page }) => {
      await noPixels(page);
      await openGame(page);
      await page.click('#btn-online');
      await expect(page.locator('#btn-host')).toBeInViewport({ ratio: 1 });
      await expect(page.locator('#btn-online-cancel')).toBeInViewport({ ratio: 1 });
      await page.evaluate(() => { const { lobby } = window.kirbyMelee; lobby.showCode('ABCDE'); lobby.setStatus('Waiting for your opponent to join...'); });
      await expect(page.locator('#room-code')).toBeInViewport({ ratio: 1 });
      await expect(page.locator('#btn-online-cancel')).toBeInViewport({ ratio: 1 });
      await goOnline(page, 'W'.repeat(16));
      await page.evaluate(() => window.kirbyMelee.online!.receive({ type: 'away', who: 1, away: true } as Received));
      const heading = page.locator('[data-player="1"] h2');
      await expect(heading).toContainText('switched away');
      expect(await heading.evaluate((h) => h.scrollWidth - h.clientWidth)).toBe(0);
      const lists = await page.locator('#players .ships').evaluateAll((all) => all.map((l) => l.getBoundingClientRect().top));
      expect(Math.abs(lists[0] - lists[1]), 'both lists start level').toBeLessThan(1);
      await expect(page.locator('#picker-name')).toBeInViewport({ ratio: 1 });
      // The READY tags cover neither.
      await page.evaluate(() => { const g = window.kirbyMelee; for (const pick of g.picks) pick.ready = true; g.render(); });
      const readyTag = (i: number) => page.locator(`[data-player="${i}"] .ready-tag[aria-hidden="false"]`);
      for (const [i, beside] of [[0, page.locator('#picker-name')], [1, heading]] as const) {
        const box = (await beside.boundingBox())!, left = await readyTag(i).evaluate((t) => t.parentElement!.getBoundingClientRect().right - parseFloat(getComputedStyle(t).right) - (t as HTMLElement).offsetWidth); // (it grows in)
        expect(box.x + box.width).toBeLessThanOrEqual(left);
      }

      await page.evaluate(fight, false);
      const [left, right] = await Promise.all([0, 1].map(async (i) => (await page.locator(`#hud .p${i}`).boundingBox())!));
      const width = page.viewportSize()!.width;
      expect(right.x + right.width).toBeLessThanOrEqual(width);
      expect(left.x + left.width).toBeLessThan(right.x);
      expect(await page.locator('#hud .p1').evaluate((p) => p.scrollWidth - p.clientWidth)).toBeLessThanOrEqual(0);
      await page.evaluate(() => { const g = window.kirbyMelee, w = g.world!; w.damageShip(w.ships[0], 9999); while (!w.over) w.step([]); g.showResult(); });
      await expect(page.locator('#over')).toContainText('WWWWWWWWWWWWWWWW wins!');
      const title = (await page.locator('#over h1').boundingBox())!;
      expect(title.x).toBeGreaterThanOrEqual(0);
      expect(title.x + title.width).toBeLessThanOrEqual(width);
      await expect(page.locator('#over button').last()).toBeInViewport({ ratio: 1 });

      // Between two duels, to a spectator: both teams' names.
      await page.evaluate(() => { const g = window.kirbyMelee; g.leaveOnline(); g.connectOnline({ send() {}, close() {} } as unknown as NetLink, -1 /* SPECTATOR */, 'TEST'); });
      await page.evaluate(() => { for (const who of [0, 1]) window.kirbyMelee.online!.receive({ type: 'name', who, name: 'W'.repeat(16) } as Received); });
      await page.evaluate(fight, true);
      await page.evaluate(() => window.kirbyMelee.teamBattle.fightOver({ winner: 1, crew: [0, 5], energy: [null, 5] } as never));
      for (const team of await page.locator('#between .side').all()) {
        const box = (await team.boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(width);
      }
    });
  });
}
