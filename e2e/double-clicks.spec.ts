// That the page goes by the rule about double clicks (src/double-clicks.ts), which is the same for every button: the rule itself is
// tested in test/double-clicks.test.ts. A new button or screen needs no test here.
import type { Page } from '@playwright/test';
import { doubleClicks, expect, noPixels, openGame, test } from './fixtures.ts';
import { hexAt, mapSize, placeOf } from '../src/campaign-map.ts';

/** A campaign on a map without a place in it, that is all known, with the ark at `ark`. */
const setOff = (page: Page, ark: { row: number; col: number }) => page.evaluate((ark) => {
  const g = window.kirbyMelee;
  g.setMode('campaign');
  g.campaign.startNew(7);
  g.campaign.onMap(({ state, rules }) => { Object.assign(state, { terrain: [], places: [], noticed: [], ark, from: ark, seen: Array.from({ length: rules.map.width * rules.map.height }, (_, i) => i) }); });
}, ark);
const map = async (page: Page) => ({ box: (await page.locator('#map').boundingBox())!, rules: await page.evaluate(() => window.kirbyMelee.campaign.run!.rules.map) });
/** The events' times go on by this alone, so that a slow machine changes nothing. */
const later = (page: Page, ms: number) => page.evaluate((ms) => {
  const at = new Event('now').timeStamp + ms;
  Object.defineProperty(Event.prototype, 'timeStamp', { configurable: true, get: () => at });
}, ms);
const middle = async (page: Page, id: string) => { const { x, y, width, height } = (await page.locator(id).boundingBox())!; return { x: x + width / 2, y: y + height / 2 }; };

test.beforeEach(async ({ page }) => {
  await noPixels(page);
  await doubleClicks(page);
  await openGame(page);
});

test.describe('on a small phone', () => {
  test.use({ viewport: { width: 667, height: 311 }, hasTouch: true, isMobile: true });

  // (Steps of one test, as opening the page takes about a second.)
  test('the second tap of a double one is not for what has come up under it', async ({ page }) => {
    const cursor = () => page.evaluate(() => window.kirbyMelee.campaign.mapCursor), at = { x: 0, y: 0 };
    /** The menu, with a campaign to go on with in which the ark can go to the hex that comes up under "Continue". */
    const start = async () => {
      let ark = { row: 4, col: 6 };
      for (let tries = 0; ; tries++) {
        await setOff(page, ark);
        await page.evaluate(() => window.kirbyMelee.showMenu());
        Object.assign(at, await middle(page, '#btn-fight'));
        await page.evaluate(() => window.kirbyMelee.startMatch());
        const { box, rules } = await map(page), under = hexAt(rules, mapSize(rules, box), at.x - box.x, at.y - box.y)!;
        if (under.row === ark.row && under.col === ark.col + 1) break;
        expect(tries).toBeLessThan(5);
        ark = { row: under.row, col: under.col - 1 }; // (the map scrolls to where the ark is, so it may take another try)
      }
      await page.evaluate(() => window.kirbyMelee.showMenu());
      await later(page, 1000);
      return ark;
    };

    await test.step('Continue, where the map comes up: no hex is picked until a little later', async () => {
      const { row, col } = await start();
      for (let i = 0; i < 2; i++) { await later(page, 100); await page.touchscreen.tap(at.x, at.y); }
      await expect(page.locator('#campaign')).toBeVisible();
      expect(await cursor()).toBeNull();
      await later(page, 1000);
      await page.mouse.click(at.x, at.y); // (which the system counts as one, however soon it comes in truth)
      expect(await cursor()).toEqual({ row, col: col + 1 });
    });

    await test.step('Continue by a double click that is slow, but one to the system: the ark stays where it is', async () => {
      const { row, col } = await start();
      await page.mouse.click(at.x, at.y);
      await expect(page.locator('#campaign')).toBeVisible();
      await page.evaluate((to) => window.kirbyMelee.campaign.pointAt(to), { row, col: col + 1 }); // (picked by its keys, say)
      await later(page, 1000);
      await page.mouse.down({ clickCount: 2 });
      await page.mouse.up({ clickCount: 2 });
      expect(await page.evaluate(() => window.kirbyMelee.campaign.run!.state.ark)).toMatchObject({ row, col });
    });
  });
});

// (Steps of one test, as opening the page takes about a second.)
test('on a computer, the second click of a double one is only for what was there at the first', async ({ page }) => {
  const fleet = () => page.evaluate(() => window.kirbyMelee.campaign.run!.state.fleet);

  await test.step('a hex of the map, which stays: the ark goes there', async () => {
    await setOff(page, { row: 4, col: 6 });
    const { box, rules } = await map(page), to = { row: 4, col: 7 }, { x, y } = placeOf(to, mapSize(rules, box));
    await page.mouse.dblclick(box.x + x, box.y + y);
    expect(await page.evaluate(() => window.kirbyMelee.campaign.run!.state.ark)).toMatchObject(to);
  });

  await test.step('a ship\'s "Lead", where the next one\'s comes up: only the first leads', async () => {
    const [one, two, three] = (await fleet()).map((f) => f.id);
    await page.locator('#fleet').getByRole('button', { name: 'Lead' }).last().dblclick();
    expect((await fleet()).map((f) => f.id)).toEqual([three, one, two]);
  });

  await test.step('"Lead" of one of two ships that are alike: only the first leads', async () => {
    await page.evaluate(() => { const g = window.kirbyMelee; g.campaign.run!.state.fleet = [{ id: 'iron_swarm', crew: 1 }, { id: 'iron_swarm', crew: 1, wins: 1 }]; g.render(); });
    await page.locator('#fleet').getByRole('button', { name: 'Lead' }).dblclick();
    expect((await fleet()).map((f) => f.wins)).toEqual([1, undefined]);
    await setOff(page, { row: 4, col: 7 }); // (with three ships again, for the steps below)
  });

  await test.step('"End turn", which is then for the next turn: only one ends', async () => {
    const turn = () => page.evaluate(() => window.kirbyMelee.campaign.run!.state.turn), now = await turn();
    await page.evaluate(() => window.kirbyMelee.campaign.pointAt(window.kirbyMelee.campaign.run!.state.ark));
    await later(page, 1000);
    await page.locator('#map-end').dblclick();
    expect(await turn()).toBe(now + 1);
  });

  await test.step('"Move here", where "End turn" comes up: the turn goes on', async () => {
    await page.evaluate(() => window.kirbyMelee.campaign.run!.endTurn());
    const turn = () => page.evaluate(() => window.kirbyMelee.campaign.run!.state.turn), now = await turn();
    await page.evaluate(() => window.kirbyMelee.campaign.pointAt({ row: 4, col: 8 }));
    await later(page, 1000);
    await page.locator('#map-move').dblclick();
    expect(await page.evaluate(() => window.kirbyMelee.campaign.run!.state.ark)).toMatchObject({ row: 4, col: 8 });
    expect(await turn()).toBe(now);
  });

  await test.step('the same beside a finger that rests on the screen, where the page makes the clicks itself', async () => {
    const run = () => page.evaluate(() => { const { ark: { col }, turn } = window.kirbyMelee.campaign.run!.state; return { col, turn }; });
    await page.evaluate(() => { const { run } = window.kirbyMelee.campaign; run!.endTurn(); window.kirbyMelee.campaign.pointAt({ row: 4, col: 9 }); });
    const { turn } = await run(), at = await middle(page, '#map-move');
    await later(page, 1000);
    await page.evaluate(({ x, y }) => {
      const touch = (identifier: number, target: Element) => new Touch({ identifier, target, clientX: x, clientY: y });
      for (let i = 0; i < 2; i++) {
        const on = document.elementFromPoint(x, y)!, rests = touch(1, document.body), tap = touch(2, on);
        on.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, cancelable: true, touches: [rests, tap], changedTouches: [tap] }));
        on.dispatchEvent(new TouchEvent('touchend', { bubbles: true, cancelable: true, touches: [rests], changedTouches: [tap] }));
      }
    }, at);
    expect(await run()).toEqual({ col: 9, turn });
    expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('button')?.id, at)).toBe('map-end');
  });

  await test.step('an ace\'s perk, where the same one for the next ace comes up: only the first gets it', async () => {
    await page.evaluate(() => {
      const g = window.kirbyMelee;
      for (const s of g.campaign.run!.state.fleet) Object.assign(s, { name: s.id, perks: ['gyros', 'engine', 'bunks'] });
      g.campaign.showList('ace');
    });
    await page.locator('#perk-gyros').dblclick();
    expect((await fleet()).map((f) => f.perk)).toEqual(['gyros', undefined, undefined]);
  });

  await test.step('Back, where a link comes up: it stays shut', async () => {
    await page.evaluate(() => { const g = window.kirbyMelee; g.showMenu(); g.openSidePage('settings'); });
    const { x, y, width, height } = (await page.locator('#btn-settings-close').boundingBox())!, address = page.url();
    await page.addStyleTag({ content: `#arena-link { position: fixed !important; left: ${x}px !important; top: ${y}px !important; width: ${width}px; height: ${height}px; z-index: 99; }` });
    await page.locator('#btn-settings-close').dblclick();
    await expect(page.locator('#arena-link')).toBeVisible();
    await page.waitForTimeout(200); // (as long as the other page would take to come up)
    expect(page.url()).toBe(address);
  });

  await test.step('a computer\'s ✕, which is then the next one\'s: only the first goes', async () => {
    await page.evaluate(() => { const g = window.kirbyMelee; g.setMode('melee'); g.setTwoTeams(false); for (let i = 0; i < 2; i++) g.addSeat('computer'); });
    const seats = () => page.evaluate(() => window.kirbyMelee.crowd.length), had = await seats();
    await page.getByRole('button', { name: 'Remove computer 2' }).dblclick();
    expect(await seats()).toBe(had - 1);
  });

  await test.step('the sound button, which stays while its picture changes: on and off again', async () => {
    const muted = () => page.evaluate(() => window.kirbyMelee.sound.muted), had = await muted();
    await page.locator('#sound-toggle').dblclick();
    expect(await muted()).toBe(had);
  });

  await test.step('files next to each other in the config editor: both open', async () => {
    await page.locator('#btn-tweaks').click();
    const file = (name: string) => page.locator('.files button', { hasText: name }), box = async (name: string) => (await file(name).boundingBox())!;
    const [first, second] = [await box('Online play'), await box('Team battles')];
    await later(page, 1000);
    await page.mouse.click(first.x + 9, first.y + first.height - 3);
    await expect(page.locator('.path')).toHaveText('config/net.json');
    await later(page, 100);
    await page.mouse.click(second.x + 9, second.y + 3);
    await expect(page.locator('.path')).toHaveText('config/teams.json');
  });

  await test.step('"Delete ship", which is then "Restore default" for the ship list: that stays as it is', async () => {
    const button = page.locator('.btn-default'), listed = () => page.evaluate(() => JSON.parse(window.kirbyMelee.editor!.edits.text).ships.filter((id: string) => id.startsWith('copy')));
    await page.evaluate(async () => {
      const { edits } = window.kirbyMelee.editor!;
      for (const id of ['copy_a', 'copy_b']) { await edits.select('config/ships/iron_swarm.json'); await edits.copyShip(id); }
    });
    await expect(button).toHaveText('Delete ship');
    await later(page, 1000);
    await button.click();
    await expect(button).toHaveText('Restore default');
    await button.click();
    await page.waitForTimeout(200); // (for the file that it would fetch)
    expect(await listed()).toEqual(['copy_a']);
  });

  await test.step('"Reset all tweaks", which then asks to be sure: nothing is lost yet', async () => {
    await page.locator('.btn-reset').dblclick();
    await expect(page.locator('.btn-reset')).toHaveText('Click again to reset everything');
  });
});
