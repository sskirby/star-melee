// The box for the player's name. (What counts as a name, and where it is shown: integration/settings/player-name.test.ts.)
import { test, expect, frames, openGame, noPixels, pickedShip } from '../support/fixtures.ts';
import type { Locator, Page } from '@playwright/test';
import type { NetLink } from '../../src/online/net.ts';
import type { Received, StartInfo } from '../../src/online/protocol.ts';
import type { PlayerNumber } from '../../src/config/players.ts';

/** Online as the host, with someone who says only their name. The names that they are told are noted: `told`. */
const joinedBy = (page: Page, name: string) =>
  page.evaluate((name) => {
    const told: string[] = [];
    Object.assign(window, { told });
    window.starMelee.goingOnline.connect(
      {
        send: (m: { type: string; name?: string }) => {
          if (m.type === 'name') told.push(m.name!);
        },
        close() {},
      } as unknown as NetLink,
      0 as PlayerNumber,
      'TEST',
    );
    window.starMelee.online!.receive({ type: 'name', who: 1, name } as Received);
  }, name);
/** The match begins, between two of the ship with the longest name. */
const fight = (page: Page) =>
  page.evaluate(() => {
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
  });
const told = (page: Page) => page.evaluate(() => (window as unknown as { told: string[] }).told);

/** What a key that reached the game would change, after a frame in which it would have. */
const pickerAndGame = (page: Page) =>
  page.evaluate(() => {
    const g = window.starMelee;
    g.tick(1 / 60);
    return [g.mode, g.picks[0].ship, g.picks[0].ready, g.sound.muted, g.state];
  });

/** A keyboard that composes its words, as for Korean: `compose` shows what there is of one, and `commit` puts it in. */
async function composingKeyboard(page: Page) {
  const devtools = await page.context().newCDPSession(page);
  return {
    compose: (text: string) =>
      devtools.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length }),
    commit: (text: string) => devtools.send('Input.insertText', { text }),
  };
}

/** The Enter with which a composing keyboard ends a word, as the two kinds of browser tell it. */
async function endAWordByEnter(box: Locator): Promise<void> {
  await box.dispatchEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true });
  await box.dispatchEvent('keydown', { key: 'Enter', keyCode: 229, bubbles: true });
}

const cursorIn = (box: Locator) => box.evaluate((b: HTMLInputElement) => b.selectionStart);

test('a name typed before or after joining reaches the opponent, and typing it presses no keys of the game', async ({
  page,
}) => {
  await noPixels(page);
  await openGame(page);
  await page.click('#btn-online');
  await page.locator('#lobby-name').pressSequentially('Sean K');
  await expect(page.locator('#lobby-name')).toHaveValue('Sean K');
  await joinedBy(page, 'Bob');
  expect(await told(page)).toEqual(['Sean K']);

  const before = await pickerAndGame(page),
    box = page.locator('#picker-name');
  await expect(box).toHaveValue('Sean K');
  await box.fill('');
  await box.pressSequentially('wasdtmf fghjklzxcvb'); // cut at 16
  await expect(box).toHaveValue('wasdtmf fghjklzx');
  expect(await pickerAndGame(page)).toEqual(before);
  expect(await told(page)).toHaveLength(1);
  await box.press('Enter');
  await expect(box).not.toBeFocused();
  expect(await told(page)).toEqual(['Sean K', 'wasdtmf fghjklzx']);
  expect(await pickerAndGame(page), 'nor was that Enter for the game').toEqual(before);
  // A keyboard that composes its words doesn't double them.
  await box.fill('');
  const ime = await composingKeyboard(page);
  for (const text of ['ㅅ', '셔', '션']) await ime.compose(text);
  await ime.commit('션');
  await expect(box).toHaveValue('션');
  // Nor does it get more letters in than fit, and its Enter that ends a word doesn't leave the box.
  await box.fill('');
  const long = 'abcdefghijklmnopqrst';
  for (const n of [10, 16, 20]) await ime.compose(long.slice(0, n));
  await endAWordByEnter(box);
  await expect(box).toBeFocused();
  await ime.commit(long);
  await expect(box).toHaveValue(long.slice(0, 16));
  // In a full box a letter in the middle is refused, and the cursor stays.
  await box.press('Home');
  await box.pressSequentially('xy');
  await expect(box).toHaveValue(long.slice(0, 16));
  expect(await cursorIn(box)).toBe(0);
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

/** The gauntlet's menu with two players at this keyboard. */
const menuForTwo = async (page: Page) => {
  await noPixels(page);
  await openGame(page);
  await page.evaluate(() => {
    const g = window.starMelee;
    g.setMode('gauntlet');
    g.coop.setTogether(true);
  });
};

test('typing the name of player 2 presses no keys of the game', async ({ page }) => {
  await menuForTwo(page);
  const ships = () =>
      page.evaluate(() => [...window.starMelee.picks.map((p) => p.ship), window.starMelee.coop.secondSeat]),
    before = [await pickerAndGame(page), await ships()];
  await page.getByLabel("Player 2's name").pressSequentially("Kim ;'Gimli");
  await page.keyboard.press('Enter');
  expect([await pickerAndGame(page), await ships()]).toEqual(before);
});

test('each of two players at one keyboard has their own name in their box once they have left it', async ({ page }) => {
  await menuForTwo(page);
  const [one, two] = [1, 2].map((i) => page.getByLabel(`Player ${i}'s name`));
  await one.pressSequentially('Sean');
  await two.pressSequentially('Ben');
  await page.keyboard.press('Enter');
  await expect(one).toHaveValue('Sean');
  await expect(two).toHaveValue('Ben');
});

test('a name changed elsewhere is in the box on the menu too', async ({ page }) => {
  await menuForTwo(page);
  const box = page.getByLabel("Player 1's name");
  await box.pressSequentially('Sean');
  await page.keyboard.press('Enter');
  await page.evaluate(() => window.starMelee.setMyName('Cleo')); // (as from the leaderboard over it)
  await expect(box).toHaveValue('Cleo');
});

test('a refused name moves nothing on the menu, by touch either', async ({ page }) => {
  await menuForTwo(page);
  const tops = () =>
    page.locator('#players .ships').evaluateAll((lists) => lists.map((l) => l.getBoundingClientRect().top));
  for (const touch of [false, true]) {
    await page.evaluate((touch) => {
      const g = window.starMelee;
      g.touchUi = touch;
      g.coop.setPartnerName('');
      g.render();
    }, touch);
    const before = await tops();
    expect(before).toHaveLength(2);
    await page.evaluate(() => window.starMelee.coop.setPartnerName('fuck'));
    await expect(page.locator('.name-refused')).toBeVisible();
    expect(await tops()).toEqual(before);
  }
});

/** ...where a run waits for a name. Returns how many do. */
const holdingARun = async (page: Page) => {
  await menuForTwo(page);
  await page.evaluate(() =>
    window.starMelee.gauntlet.leaderboard.keep({
      release: 'a'.repeat(40),
      ship: 'talon_interceptor',
      seed: 1,
      picks: [0],
      keys: 'AAAA',
      points: 9,
    }),
  );
  return () => page.evaluate(() => window.starMelee.gauntlet.leaderboard.unnamed.read().length);
};

test('leaving the box on the menu sends the runs that waited for a name', async ({ page }) => {
  const held = await holdingARun(page);
  await page.getByLabel("Player 1's name").pressSequentially('Sean');
  expect(await held()).toBe(1); // (it may be half typed)
  await page.keyboard.press('Enter');
  expect(await held()).toBe(0);
});

test('leaving the whole window while typing a name sends no run yet', async ({ page }) => {
  const held = await holdingARun(page);
  const box = page.getByLabel("Player 1's name");
  await box.pressSequentially('Se');
  await box.evaluate((el) => {
    document.hasFocus = () => false; // (a headless browser always says that it has it)
    el.blur();
  });
  expect(await held()).toBe(1);
});

test('a player still typing as the opponent joins goes on in the picker, and one still typing as the match starts is heard all the same', async ({
  page,
}) => {
  await noPixels(page);
  await openGame(page);
  await page.click('#btn-online');
  await page.locator('#lobby-name').pressSequentially('Be ');
  await joinedBy(page, 'Bob');
  await expect(page.locator('#picker-name')).toBeFocused();
  await page.keyboard.type('atm');
  await expect(page.locator('#picker-name')).toHaveValue('Be atm');
  expect(await page.evaluate(() => window.starMelee.mode)).toBe('duel');
  await fight(page);
  await expect.poll(() => told(page)).toEqual(['Be', 'Be atm']);
  // Back in the picker nobody is typing.
  await page.evaluate(() => window.starMelee.showMenu());
  await expect(page.locator('#picker-name')).toBeVisible();
  await expect(page.locator('#picker-name')).not.toBeFocused();
});

/** The room is open, and the dialog of Play online shows its code. */
const showRoomCode = (page: Page) =>
  page.evaluate(() => {
    const { lobby } = window.starMelee;
    lobby.showCode('ABCDEF');
    lobby.setStatus('');
  });

test('a player who typed a name and left the box as it was picks a ship with the keys once the opponent joins', async ({
  page,
}) => {
  await page.clock.install();
  await noPixels(page);
  await openGame(page);
  await page.click('#btn-online');
  await page.locator('#lobby-name').pressSequentially('Sean');
  await showRoomCode(page);
  await expect(page.locator('#btn-copy-link')).toBeVisible();
  await expect(page.locator('#lobby-name'), 'the code coming up takes no focus from it').toBeFocused();
  await page.clock.runFor(1600); // long enough after the last key not to be typing any more
  await joinedBy(page, 'Bob');
  await expect(page.locator('#picker-name')).toHaveValue('Sean');
  const before = await pickedShip(page);
  await page.keyboard.press('KeyS');
  await frames(page, 1);
  expect(await pickedShip(page)).not.toBe(before);
  expect(await page.evaluate(() => window.starMelee.myName)).toBe('Sean');
});

/** The other player looks at something else: their column says so. */
const theySwitchAway = (page: Page) =>
  page.evaluate(() => window.starMelee.online!.receive({ type: 'away', who: 1, away: true } as Received));

for (const [what, use] of [
  ['phone', { viewport: { width: 667, height: 311 }, hasTouch: true, isMobile: true }],
  ['desktop', { viewport: { width: 1280, height: 720 } }],
] as const) {
  test.describe(what, () => {
    test.use(use);
    test('both lists start level beside the longest name', async ({ page }) => {
      await noPixels(page);
      await openGame(page);
      await joinedBy(page, 'W'.repeat(16));
      await theySwitchAway(page);
      await expect(page.locator('[data-player="1"] h2')).toContainText('switched away');
      const lists = await page
        .locator('#players .ships')
        .evaluateAll((all) => all.map((l) => l.getBoundingClientRect().top));
      expect(Math.abs(lists[0] - lists[1])).toBeLessThan(1);
    });
  });
}
