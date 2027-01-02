// Playing online from a phone: sharing the link, and typing a room code over the keyboard.
import { test, expect, goOnline, openGame } from '../support/fixtures.ts';
import type { Page } from '@playwright/test';
import { openLobby, showRoomCode } from './touch.set-up.ts';
import { SPECTATOR } from '../../src/config/players.ts';

// A phone held sideways.
test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });

/**
 * Before `openGame`: a phone that has a share sheet and can hold its screen lit, neither of which the test browser has. Either refuses
 * while `refuse` says so.
 */
async function fakeShareAndWakeLock(page: Page) {
  type Phone = Window & { shared?: ShareData[]; lit?: number; refuse?: string; lock?: { released: boolean } };
  await page.addInitScript(() => {
    const w = window as Window & { shared?: ShareData[]; lit?: number; refuse?: string; lock?: { released: boolean } };
    w.shared = [];
    w.lit = 0;
    Object.defineProperty(navigator, 'share', {
      writable: true,
      value: async (data: ShareData) => {
        w.shared!.push(data);
        if (w.refuse) throw new DOMException('', w.refuse);
      },
    });
    Object.defineProperty(navigator, 'wakeLock', {
      value: {
        request: async () => {
          if (w.refuse === 'light') throw new DOMException('', 'NotAllowedError');
          w.lit!++;
          return (w.lock = {
            released: false,
            async release() {
              if (!this.released) {
                this.released = true;
                w.lit!--;
              }
            },
          } as { released: boolean });
        },
      },
    });
  });
  return {
    /** How many times over the screen is held lit now. */
    lit: () => page.evaluate(() => (window as Phone).lit),
    /** All that the share sheet has been given. */
    shared: () => page.evaluate(() => (window as Phone).shared!),
    /** From here on: a DOMException of this name from the sheet, or 'light' for no light. '' refuses nothing. */
    refuse: (what: string) =>
      page.evaluate((what) => {
        (window as Phone).refuse = what;
      }, what),
    /** From here on the sheet stays up, until the returned call makes it fail. */
    async keepSheetUp() {
      await page.evaluate(() => {
        let fail = () => {};
        Object.assign(window, { failShare: () => fail() });
        navigator.share = () =>
          new Promise((_, no) => {
            fail = () => no(new DOMException('', 'DataError'));
          });
      });
    },
    /** As the browser does while the page is hidden, and then the page comes back. */
    letGoOfLight: () =>
      page.evaluate(() => {
        const w = window as Phone;
        w.lock!.released = true;
        w.lit!--;
        document.dispatchEvent(new Event('visibilitychange'));
      }),
  };
}

/** The Play online dialog is waiting for a room: for one to join, or one of its own. */
const startConnecting = (page: Page, role: 'join' | 'host') =>
  page.evaluate((role) => {
    const { lobby } = window.starMelee;
    Object.assign(lobby, { pending: { close() {} }, role });
    window.starMelee.render();
  }, role);

/** As once the server has given the room its code. */
const roomOpens = (page: Page, code: string) =>
  page.evaluate((code) => {
    const { lobby } = window.starMelee;
    Object.assign(lobby, { pending: { close() {} }, role: 'host' });
    lobby.showCode(code);
    lobby.setStatus('Waiting');
  }, code);

/** Bad news comes to the dialog while the share sheet is up, and then the sheet fails. The game has heard of it by the end. */
const failShareAfterBadNews = (page: Page, news: string) =>
  page.evaluate(async (news) => {
    window.starMelee.lobby.setStatus(news, { isError: true });
    (window as unknown as { failShare(): void }).failShare();
    await new Promise((done) => setTimeout(done));
  }, news);

/** The screen is no longer to be kept on, then is again, then is not, all at once. */
const stopWantingTheScreenLit = (page: Page) =>
  page.evaluate(() => {
    const { screenLight } = window.starMelee;
    screenLight.keepOn(false);
    screenLight.keepOn(true);
    screenLight.keepOn(false);
  });

test('hosting on a phone, the link goes to the share sheet, and the screen stays lit while waiting or watching', async ({
  page,
}) => {
  const phone = await fakeShareAndWakeLock(page);
  await openGame(page);
  await openLobby(page);
  expect(await phone.lit()).toBe(0);
  await startConnecting(page, 'join');
  expect(await phone.lit(), 'not while joining').toBe(0);
  await roomOpens(page, 'ABCD');
  await expect.poll(phone.lit).toBe(1);
  await page.locator('#btn-share-link').tap();
  const link = await page.locator('#invite-link').inputValue();
  expect((await phone.shared()).map((s) => s.url)).toEqual([link]);
  // Closing the sheet is no failure; anything else is, and says what to do.
  const status = page.locator('#online-status');
  for (const [refuse, says] of [
    ['AbortError', 'Waiting'],
    ['NotAllowedError', 'Could not share the link. Copy it instead.'],
  ]) {
    await phone.refuse(refuse);
    await page.locator('#btn-share-link').tap();
    await expect.poll(async () => (await phone.shared()).length).toBe(refuse === 'AbortError' ? 2 : 3);
    await expect(status).toHaveText(says);
  }
  // Worse news that comes while the sheet is up is not replaced by its failure.
  await phone.keepSheetUp();
  await page.locator('#btn-share-link').tap();
  await failShareAfterBadNews(page, 'Lost');
  await expect(status).toHaveText('Lost');
  // The browser lets go of the light while the page is hidden: it is asked again.
  await phone.letGoOfLight();
  await expect.poll(phone.lit).toBe(1);
  await page.evaluate(() => window.starMelee.goingOnline.leave());
  await expect.poll(phone.lit).toBe(0);
  // Safari refuses a page that wasn't just tapped, as for a spectator who came by a link: the first tap gets it.
  await phone.refuse('light');
  await goOnline(page, SPECTATOR);
  expect(await page.evaluate(() => window.starMelee.spectating)).toBe(true);
  expect(await phone.lit()).toBe(0);
  await phone.refuse('');
  await page.locator('#net-info .truncate >> nth=0').tap();
  await expect.poll(phone.lit).toBe(1);
  // Nobody watches any more, before the browser has answered: it is let go once it does.
  await stopWantingTheScreenLit(page);
  await expect.poll(phone.lit).toBe(0);
});

test('typing a room code is not switching to a keyboard', async ({ page }) => {
  await openGame(page);
  await openLobby(page);
  await page.locator('#join-code').tap();
  await page.keyboard.type('ab');
  await expect(page.locator('#join-code')).toHaveValue('ab');
  expect(await page.evaluate(() => window.starMelee.touchUi)).toBe(true);
  await expect(page.locator('#btn-online-cancel')).toHaveText('Cancel');

  await page.locator('#join-code').blur();
  await page.keyboard.press('KeyW'); // outside a text box, a key is a key
  expect(await page.evaluate(() => window.starMelee.touchUi)).toBe(false);
});

for (const size of [
  { width: 844, height: 390 },
  { width: 568, height: 320 },
]) {
  test(`on a ${size.width}x${size.height} phone the screen moves up while a room code is typed, and Join still takes the tap`, async ({
    page,
  }) => {
    await page.setViewportSize(size); // before any tap, which fills the screen and fixes its size
    await openGame(page);
    await openLobby(page);
    const resting = (await page.locator('#join-code').boundingBox())!;
    await page.locator('#join-code').tap();
    await page.locator('#join-code').fill('ab');
    // Held sideways, a phone's keyboard leaves about the top 40% of the screen.
    const above = async (id: string) => {
      const box = (await page.locator(id).boundingBox())!;
      expect(box.y, id).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height, id).toBeLessThanOrEqual(size.height * 0.4);
    };
    await above('#join-code');
    await page.locator('#online-join button').tap(); // takes the focus from the box, and still has to be pressed
    await expect(page.locator('#online-status')).not.toBeEmpty();
    await expect.poll(async () => (await page.locator('#join-code').boundingBox())!.y).toBeGreaterThan(resting.y - 30);
    await page.locator('#join-code').tap();
    await page.keyboard.press('Enter'); // the keyboard's Go key leaves it up
    for (const id of ['#join-code', '#online-join button', '#online-status']) await above(id);
  });
}

test('a room code box that went while typed in leaves nothing behind', async ({ page }) => {
  await openGame(page);
  await openLobby(page);
  const resting = (await page.locator('#join-code').boundingBox())!;
  await page.locator('#join-code').tap();
  await showRoomCode(page, 'ABCDEF'); // the room opened meanwhile
  await expect(page.locator('#room-code')).toBeVisible();
  await showRoomCode(page, null);
  expect(await page.locator('#join-code').boundingBox()).toEqual(resting);
  await page.locator('#join-code').tap();
  await expect.poll(async () => (await page.locator('#join-code').boundingBox())!.y).toBeLessThan(20);
});
