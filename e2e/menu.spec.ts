// Smoke tests: the game boots, a match starts, and the modes switch.
import { test, expect, noPixels, openGame, waitForGame } from './fixtures.ts';
import type { Page } from '@playwright/test';
import type { NetLink } from '../src/net.ts';
import type { StartInfo } from '../src/protocol.ts';

/** Play online with someone who never says a word: enough to see this side's screens. */
const goOnline = (page: Page) => page.evaluate(() => window.kirbyMelee.connectOnline({ send() {}, close() {} } as unknown as NetLink, 0, 'TEST'));

test.use({ viewport: { width: 640, height: 400 } });

test('boots to the menu with every ship listed, plus Random', async ({ page }) => {
  await openGame(page);
  await expect(page.locator('#menu')).toBeVisible();
  const count = await page.evaluate(() => window.kirbyMelee.config.ships.length);
  await expect(page.locator('#players .player').first().locator('.ships li')).toHaveCount(count + 1);
});

test('nothing moves as the page loads', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as Window & { shifts?: string[] };
    w.shifts = [];
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as (PerformanceEntry & { value: number; sources: { node: Element | null }[] })[])
        w.shifts!.push(`${e.sources.map((s) => s.node?.id || s.node?.nodeName).join()} ${e.value}`);
    }).observe({ type: 'layout-shift', buffered: true });
  });
  const frames = () => page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  // Hold the game's script back until the bare page has been drawn, as on a slow connection: only what was drawn can shift.
  // Only that one: the texture workers' scripts come later, and one still held when the test ends would fail it.
  await page.route('**/*.js', async (route) => { await frames(); await route.continue(); }, { times: 1 });
  await openGame(page);
  await expect(page.locator('#menu')).toBeVisible();
  await frames();
  expect(await page.evaluate(() => (window as Window & { shifts?: string[] }).shifts)).toEqual([]);
});

test('the Fight button is on screen in short windows, and nothing moves between Duel and Team battle', async ({ page }) => {
  await openGame(page, { tweaks: { 'config/game.json': { arena: { width: 4700 } } } }); // the note about tweaks takes a line too
  for (const [width, height] of [[1366, 650], [1280, 720], [1100, 700], [1536, 730], [1440, 790], [1400, 850]]) {
    await page.setViewportSize({ width, height });
    const tops: string[] = [];
    for (const [mode, list] of [['duel', '.ships'], ['team', '.team-list']]) {
      await page.evaluate((m) => window.kirbyMelee.setMode(m), mode);
      const at = `${mode} at ${width}x${height}`;
      const box = async (sel: string) => (await page.locator(sel).first().boundingBox())!;
      const fight = await box('#btn-fight'), players = await box('#players');
      expect(fight.y + fight.height, at).toBeLessThanOrEqual(height);
      expect(players.y + players.height, at).toBeLessThanOrEqual(fight.y);
      expect(await page.locator('#menu').evaluate((el) => el.scrollHeight - el.clientHeight), `${at}: scrolls`).toBe(0);
      const shown = await box(`#players ${list}`);
      expect(shown.height, `${at}: at least two cards`).toBeGreaterThan(140);
      expect(shown.y + shown.height, `${at}: the list ends inside its column`).toBeLessThan(players.y + players.height);
      tops.push([players, fight].map((b) => b.y).join());
    }
    expect(tops[1], `${width}x${height}`).toBe(tops[0]);
  }
});

test('switching between modes moves neither the tabs, nor the players\' boxes, nor the buttons under them', async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  const places = () => page.evaluate(() => {
    const at = (sel: string) => { const r = document.querySelector(sel)!.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), bottom: Math.round(r.bottom) }; };
    const players = at('#players'), menu = document.querySelector('#menu')!;
    const tabs = at('#mode-tabs');
    if (innerWidth <= 481) tabs.x = 0; // (as wide as their words there, and those of the mode that is on are bold: half a pixel)
    return { tabs, players: [players.y, players.bottom] /* (some modes have more of them, side by side) */, fight: at('#btn-fight'), last: at('#menu-bar > div > :last-child'), scrolls: menu.scrollHeight - menu.clientHeight };
  });
  /** How far the words themselves, not the room they are given, reach over the boxes. */
  const spill = () => page.evaluate(() => {
    const words = document.createRange();
    words.selectNodeContents(document.querySelector('#menu .intro')!);
    return words.getBoundingClientRect().bottom - document.querySelector('#players')!.getBoundingClientRect().top;
  });
  const modes = [['duel'], ['team'], ['melee', 'free'], ['melee', 'teams'], ['melee', 'pve'], ['gauntlet'], ['campaign']] as const;
  for (const who of ['alone', 'with a campaign to go on with', 'in a wide font', 'by touch', 'online'] as const) {
    await page.locator('#menu-bar').evaluate((el, wide) => { el.style.letterSpacing = wide ? '1px' : ''; }, who === 'in a wide font');
    if (who === 'with a campaign to go on with') await page.evaluate(() => { const g = window.kirbyMelee; g.setMode('campaign'); g.startMatch(); g.showMenu(); });
    else if (who === 'by touch' || who === 'online') await page.evaluate((touch) => { window.kirbyMelee.touchUi = touch; }, who === 'by touch');
    if (who === 'online') await goOnline(page);
    for (const [width, height] of [[1920, 1080], [1440, 790], [1280, 720], [1010, 900], [1000, 700], [800, 600], [640, 720], [440, 800]]) {
      if (who === 'by touch' && width < 481) continue; // a phone held upright, which only says to turn it
      await page.setViewportSize({ width, height });
      let duel: Awaited<ReturnType<typeof places>> | undefined;
      for (const [mode, sides] of who === 'online' ? modes.slice(0, 6) : modes) {
        await page.evaluate(([mode, sides]) => { window.kirbyMelee.setMode(mode); if (sides) window.kirbyMelee.setSides(sides); }, [mode, sides] as const);
        const now = await places(), what = `${mode}${sides ? ` (${sides})` : ''} ${who} at ${width}x${height}`;
        expect(now, what).toEqual(duel ??= now);
        expect(await spill(), `${what}: the words end above the boxes`).toBeLessThanOrEqual(0);
      }
    }
  }
});

test('the Sides switch of a melee stays under the mouse that presses it, in a wide font too', async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  await page.evaluate(() => window.kirbyMelee.setMode('melee'));
  for (const spacing of ['normal', '0.5px']) {
    await page.locator('#menu').evaluate((el, spacing) => { el.style.letterSpacing = spacing; }, spacing);
    for (const [width, height] of [[1920, 1080], [1280, 900], [1280, 720], [800, 600], [640, 720], [400, 800]]) {
      await page.setViewportSize({ width, height });
      const places: { x: number; y: number }[] = [];
      for (const [sides, kind] of [['free'], ['teams', 'last'], ['teams', 'tug'], ['teams', 'convoy'], ['pve']] as const) {
        await page.evaluate(([sides, kind]) => { const g = window.kirbyMelee; g.setSides(sides); if (kind) g.setGoal({ kind }); }, [sides, kind] as const);
        places.push((await page.locator('#sides').boundingBox())!);
      }
      for (const { x, y } of places) {
        expect(Math.abs(x - places[0].x), `${width}x${height}, letters ${spacing} apart`).toBeLessThan(8); // (the side that is on is in bold, which is a few pixels wider, more in some fonts)
        expect(y, `${width}x${height}, letters ${spacing} apart`).toBeCloseTo(places[0].y, 0);
      }
    }
  }
});

test('in a small window a campaign with a large fleet scrolls in its box rather than cover the buttons under it', async ({ page }) => {
  await noPixels(page);
  await page.setViewportSize({ width: 800, height: 600 });
  await openGame(page);
  await page.evaluate(() => {
    const g = window.kirbyMelee;
    g.setMode('campaign');
    g.startMatch();
    const { fleet } = g.campaign.run!.state;
    while (fleet.length < 24) fleet.push({ ...fleet[0] });
    g.showMenu();
  });
  await expect(page.locator('#campaign-panel li')).toHaveCount(24);
  const bottom = async (sel: string) => { const b = (await page.locator(sel).boundingBox())!; return b.y + b.height; };
  const fight = (await page.locator('#btn-fight').boundingBox())!;
  expect(await bottom('#campaign-panel')).toBeLessThanOrEqual(fight.y);
  await page.locator('#btn-new-campaign').scrollIntoViewIfNeeded();
  expect(await bottom('#btn-new-campaign'), 'Give it up can be reached').toBeLessThanOrEqual((await page.locator('#btn-fight').boundingBox())!.y);
});

test('a new campaign: a click picks how to set off, and what that means stays in view, also in a small window and on a phone', async ({ page }) => {
  await noPixels(page);
  await page.addInitScript(() => localStorage.setItem('kirbyMelee.campaignStarts', JSON.stringify({ unlocked: ['wing-leaders', 'one-small-ship', 'with-unlikely', 'with-alliance'] })));
  await openGame(page);
  await page.getByRole('button', { name: 'Campaign' }).click();
  for (const [width, height] of [[1280, 720], [800, 600], [640, 720], [734, 340]]) {
    await page.setViewportSize({ width, height });
    const box = async (sel: string) => (await page.locator(sel).boundingBox())!, bottom = async (sel: string) => { const b = await box(sel); return b.y + b.height; };
    for (const [id, name] of [['wing-leaders', 'Wing leaders'], ['one-small-ship', 'One small ship'], ['with-unlikely', 'The Unlikely'], ['first', 'Refugees'], ['with-alliance', 'The Old Alliance']]) {
      await page.locator(`#start-${id}`).focus(); // (as Tab does)
      expect(await bottom(`#start-${id}`), `${name} is clear of what is said about the one picked, ${width}x${height}`).toBeLessThanOrEqual((await box('#campaign-start')).y + 1);
      await page.locator(`#start-${id}`).click();
      await expect(page.locator('#campaign-start b')).toHaveText(name);
      expect(await bottom(`#start-${id}`), `${name} is clear of it once picked, ${width}x${height}`).toBeLessThanOrEqual((await box('#campaign-start')).y + 1);
      expect(await bottom('#campaign-start')).toBeLessThanOrEqual((await box('#btn-fight')).y);
    }
    await expect(page.locator('#start-deserters')).toBeDisabled();
    // Nothing of the list shows below what is said about the one picked, at the edge of the panel.
    const under = await page.locator('#campaign-panel').evaluate((panel) => {
      panel.scrollTop = 0;
      const { left, width, bottom } = panel.getBoundingClientRect();
      return [0.12, 0.37, 0.62, 0.87].map((x) => document.elementFromPoint(left + width * x, bottom - 4)?.closest('#campaign-starts, #campaign-patrons')?.id);
    });
    expect(under, `${width}x${height}`).toEqual(Array(4).fill(undefined));
  }
  await page.locator('#start-wing-leaders').click();
  await page.locator('#btn-fight').click();
  expect(await page.evaluate(() => window.kirbyMelee.campaign.run!.state.fleet.map((s) => s.id))).toEqual(['talon_interceptor', 'red_marlin']);
});

test.describe('on the smallest phone', () => {
  test.use({ viewport: { width: 667, height: 311 }, hasTouch: true, isMobile: true });

  test('a tap on a way to set off leaves all the words on its card in view, whatever is said about it', async ({ page }) => {
    await noPixels(page);
    await page.addInitScript(() => localStorage.setItem('kirbyMelee.campaignStarts', JSON.stringify({ unlocked: ['with-alliance'] })));
    await openGame(page);
    await page.getByRole('button', { name: 'Campaign' }).tap();
    await page.locator('#start-with-alliance').tap();
    await expect(page.locator('#campaign-start b')).toHaveText('The Old Alliance');
    const words = (await page.locator('#start-with-alliance > span').last().boundingBox())!, about = (await page.locator('#campaign-start').boundingBox())!;
    expect(words.y + words.height).toBeLessThanOrEqual(about.y);
  });
});

test('online in a short window, the status bar covers neither the Ready button nor the hint', async ({ page }) => {
  await openGame(page, { tweaks: { 'config/game.json': { arena: { width: 4700 } } } });
  await goOnline(page);
  for (const [width, height, sel] of [[1366, 650, '#menu > :last-child'], [1280, 580, '#btn-fight'], [800, 600, '#btn-fight']] as const) {
    await page.setViewportSize({ width, height });
    for (const mode of ['duel', 'team', 'melee']) {
      await page.evaluate((m) => window.kirbyMelee.setMode(m), mode);
      const above = (await page.locator(sel).boundingBox())!, bar = (await page.locator('#net-info').boundingBox())!;
      expect(above.y + above.height, `${mode} at ${width}x${height}`).toBeLessThanOrEqual(bar.y);
    }
  }
});

test('online the menu fits a short window without scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 580 });
  await openGame(page);
  await goOnline(page);
  expect(await page.locator('#menu').evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(0);
});

test('in a small window the gear and the sound button, at its widest, cover none of the menu\'s buttons', async ({ page }) => {
  await openGame(page);
  await expect(page.locator('#sound-toggle')).toContainText('Press any key for sound');
  for (const [width, height, spacing] of [[390, 844], [640, 480], [700, 700], [760, 600], [820, 600], [900, 600], [961, 600], [1000, 600], [961, 600, '0.5px'], [1041, 600, '0.5px']] as const) {
    await page.setViewportSize({ width, height });
    await page.evaluate((spacing) => { document.body.style.letterSpacing = spacing ?? ''; }, spacing); // (as in a wide font)
    await page.locator('#menu').evaluate((el) => { el.scrollTop = el.scrollHeight; });
    const gear = (await page.locator('#btn-settings').boundingBox())!, tweaks = (await page.locator('#btn-tweaks').boundingBox())!;
    expect(tweaks.x + tweaks.width <= gear.x || tweaks.y + tweaks.height <= gear.y, `${width}x${height}`).toBe(true);
  }
});

test('the link to the pilot arena covers nothing, whatever the window and mode, and opens its page', async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  const link = page.locator('#arena-link');
  await expect(link.locator('.rounded-full'), 'in the colour of its maker').not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await page.evaluate(() => { const k = window.kirbyMelee; k.setRendering(false); k.choose(0, 'nova_ascendant'); }); // (a tall card)
  const sizes = [[430, 700], [640, 480], [640, 640], [700, 620], [768, 600], [900, 600], [961, 600], [1041, 600], [1100, 620], [1024, 768], [1180, 820], [1280, 500], [1280, 720], [1280, 800], [1280, 841], [1366, 650], [1440, 800], [1920, 1080]] as const;
  for (const touch of [false, true]) for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    for (const mode of ['duel', 'team', 'melee', 'gauntlet', 'campaign'] as const) for (const end of [false, true]) {
      await page.evaluate(([touch, mode]) => { const k = window.kirbyMelee; k.touchUi = touch; k.setMode(mode); k.render(); }, [touch, mode] as const);
      const met = await link.evaluate((el, end) => {
        const menu = document.querySelector('#menu')!;
        menu.scrollTop = end ? menu.scrollHeight : 0;
        menu.dispatchEvent(new Event('scroll')); // (the browser's comes later, and moves the stat cards)
        const meets = (a: DOMRect, b: DOMRect) => b.width && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
        // (Unscrolled, the gear and the sound button can lie over whatever is at the bottom of a small window.)
        return [...document.querySelectorAll(`#btn-how, #menu-bar button, #menu .hint:not(.invisible), #players > *, .picked-sheet${end ? ', #btn-settings, #sound-toggle' : ''}`)]
          .filter((other) => meets(el.getBoundingClientRect(), other.getBoundingClientRect())).map((other) => other.id || other.className);
      }, end);
      expect(met, `${mode} at ${width}x${height}${touch ? ' by touch' : ''}${end ? ', scrolled' : ''}`).toEqual([]);
    }
  }
  // A click leaves it without the focus, or Enter would open it again for whoever comes back.
  await page.setViewportSize({ width: 1280, height: 800 });
  await link.evaluate((el) => el.addEventListener('click', (e) => e.preventDefault(), { once: true }));
  await link.click();
  await expect(link).not.toBeFocused();
  // (Enter on it starts no fight: test/match-flow.test.ts.)
  await page.route('**/arena-fights.json', (route) => route.abort());
  await link.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/arena\.html$/);
});

test('the ship lists stay where they are between modes, side by side, however long the names of the keys', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await openGame(page, { tweaks: { 'config/controls.json': { players: [
    { thrust: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD', primary: 'KeyF', secondary: 'KeyG' },
    { thrust: 'ArrowUp', down: 'MediaTrackNext', left: 'PageUp', right: 'Home', primary: 'KeyL', secondary: 'Slash' } /* long enough to wrap in a team battle only */] } } });
  await page.evaluate(() => window.kirbyMelee.setHuman(1, true));
  const tops = async (sel: string) => (await page.locator(sel).all()).reduce(async (all, l) => [...await all, (await l.boundingBox())!.y], Promise.resolve([] as number[]));
  const duel = await tops('#players .player > :last-child');
  expect(duel[0]).toBe(duel[1]);
  await page.evaluate(() => window.kirbyMelee.setMode('team'));
  expect(await tops('#players .player > :last-child')).toEqual(duel);
  for (const key of ['KeyW', 'ArrowUp']) await page.keyboard.press(key); // to the budget, where the keys do something else
  await page.evaluate(() => window.kirbyMelee.tick(1 / 60));
  await expect(page.locator('#players .budget.on')).toHaveCount(2);
  expect(await tops('#players .player > :last-child')).toEqual(duel);
});

test('a mode change leaves a list at its place, and somebody typing in their box', async ({ page }) => {
  await openGame(page);
  const list = page.locator('#players .player').first().locator('.ships'), at = () => list.evaluate((l) => [...l.querySelectorAll('[data-id]')].find((c) => c.getBoundingClientRect().bottom > l.getBoundingClientRect().top)?.getAttribute('data-id'));
  await list.evaluate((l) => { l.scrollTop = 300; });
  const top = await at();
  expect(top).not.toBe('random');
  const find = page.getByLabel('Find a ship for player 1');
  await find.focus();
  for (const press of ['Gauntlet', 'Two', 'Duel']) {
    await page.getByRole('button', { name: press, exact: true }).first().dispatchEvent('click'); // which leaves the focus alone, as an online host's change does
    await expect(find, press).toBeFocused();
    expect(await at(), press).toBe(top);
  }
});

test('each computer player has its own skill, which reaches its pilot and is remembered', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 650 });
  await openGame(page);
  const skill = (i: number) => page.locator('#players .player').nth(i).locator('.skill');
  const pressed = (i: number) => skill(i).locator('button[aria-pressed="true"]');
  await expect(skill(0), 'player 1 is a person').toBeHidden();
  await expect(pressed(1)).toHaveText('Normal');
  const lists = async () => (await page.locator('#players .ships').all()).reduce(async (all, l) => [...await all, (await l.boundingBox())!.y], Promise.resolve([] as number[]));
  const before = await lists();
  expect(before[0]).toBe(before[1]);
  await page.evaluate(() => window.kirbyMelee.setHuman(0, false));
  expect(await lists(), 'the switch takes the place of the flight keys').toEqual(before);
  await skill(0).getByRole('button', { name: 'Hard' }).click();
  await skill(1).getByRole('button', { name: 'Easy' }).click();
  await page.reload();
  await waitForGame(page);
  await expect(pressed(0)).toHaveText('Hard');
  await expect(pressed(1)).toHaveText('Easy');
  const pilots = () => page.evaluate(() => window.kirbyMelee.controllers.map((c) => 'ai' in c && c.ai.skill));
  expect(await pilots(), 'the demo behind the menu').toEqual(['normal', 'normal']);
  await page.locator('#btn-fight').click();
  expect(await pilots()).toEqual(['hard', 'easy']);
  await expect(page.locator('#hud')).toContainText('(Hard)');
  await expect(page.locator('#hud')).toContainText('(Easy)');
  await page.evaluate(() => { const k = window.kirbyMelee; k.showMenu(); k.setMode('team'); k.startMatch(); });
  expect(await pilots(), 'in a team battle too').toEqual(['hard', 'easy']);
});

test('the lists keep their least height in a very short window, with the mouse and by touch', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 420 });
  await openGame(page);
  for (const touch of [false, true]) {
    await page.evaluate((on) => { const k = window.kirbyMelee; k.touchUi = on; k.render(); }, touch);
    // (With the row over it: the filter box and sort.)
    expect((await page.locator('#players .player > :has(> .ships)').first().boundingBox())!.height, touch ? 'touch' : 'mouse').toBeGreaterThan(178);
  }
});

test('a ship\'s name and its pilot\'s skill fit on one line of the HUD', async ({ page }) => {
  await openGame(page);
  const height = (skill: 'easy' | 'normal' | 'hard') => page.evaluate((skill) => {
    const k = window.kirbyMelee;
    k.startMatch({ ships: ['basilica_dreadnought', 'basilica_dreadnought'], skills: [skill, skill], seed: 1 });
    return [...document.querySelectorAll('#hud .ship')].map((el) => el.parentElement!.offsetHeight);
  }, skill);
  const normal = await height('normal');
  expect(await height('easy')).toEqual(normal);
  expect(await height('hard')).toEqual(normal);
});

test('a visit without tweaks does not forget what was picked with them', async ({ page }) => {
  await openGame(page, { query: '?notweaks', tweaks: { 'config/ships/index.json': [] } }); // (any saved tweak)
  const picks = JSON.stringify({ mode: 'duel', players: [{ ship: 'only_in_my_tweaks', human: true }, { ship: 'red_marlin', human: false }] });
  await page.evaluate((p) => localStorage.setItem('kirbyMelee.picks', p), picks);
  await page.reload();
  await waitForGame(page);
  await page.evaluate(() => window.kirbyMelee.setHuman(1, true));
  expect(await page.evaluate(() => localStorage.getItem('kirbyMelee.picks'))).toBe(picks);
});

test('the mode and hazards switches and both columns fit across a small phone held sideways', async ({ page }) => {
  await page.setViewportSize({ width: 667, height: 375 });
  await openGame(page);
  for (const sel of ['#mode-tabs', '#btn-arena', '.player:first-child', '.player:last-child']) {
    const box = (await page.locator(sel).boundingBox())!;
    expect(box.x, sel).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, sel).toBeLessThanOrEqual(667);
  }
});

test('the switches and the full-screen button are in one row on small phones, beside the How to play button', async ({ browser }) => {
  const page = await (await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 568, height: 320 } })).newPage();
  await page.addInitScript(() => { Object.defineProperty(document, 'fullscreenEnabled', { value: true }); });
  await noPixels(page);
  await openGame(page);
  for (const [width, height] of [[568, 320], [667, 375], [701, 343], [721, 343], [740, 360], [800, 360], [844, 390], [896, 414]]) {
    await page.setViewportSize({ width, height });
    const row = await page.evaluate(() => ['#btn-how', '#menu h1', '#mode-tabs', '#btn-arena', '#menu .btn-fullscreen'].map((q) => document.querySelector(q)!.getBoundingClientRect()).filter((r) => r.width).map(({ left, right }) => [left, right]));
    for (const [i, [left, right]] of row.entries()) {
      expect(left, `${i} at ${width}`).toBeGreaterThanOrEqual(i ? row[i - 1][1] : 0);
      expect(right, `${i} at ${width}`).toBeLessThanOrEqual(width);
    }
  }
  await page.context().close();
});

test('on a computer the mode switches, their key hint and the Arena button stay clear of each other', async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  for (const width of [900, 959, 960, 1109, 1110, 1279, 1280, 1435, 1920]) {
    await page.setViewportSize({ width, height: 720 });
    const [tabs, hazards] = await page.evaluate(() => ['#mode-tabs > *', '#btn-arena'].map((q) => [...document.querySelectorAll(q)].map((el) => el.getBoundingClientRect()).filter((r) => r.width)
      .map(({ left, right, top }) => ({ left, right, top }))));
    if (tabs[0].top !== hazards[0].top && Math.abs(tabs[0].top - hazards[0].top) > 20) continue; // below each other
    expect(tabs.at(-1)!.right, `${width}`).toBeLessThan(hazards[0].left);
  }
});

test('a melee at one keyboard: its seats are filled and emptied, and the fight starts', async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  await page.getByRole('button', { name: 'Melee', exact: true }).click();
  await page.getByRole('button', { name: 'Add player 2' }).click();
  await expect(page.locator('.player')).toHaveText([/^Player 1/, /^Player 2/, /^Computer 3/, /^Computer 4/]);
  await page.getByRole('button', { name: 'Remove computer 4' }).click();
  await expect(page.locator('.player')).toHaveCount(3);
  // As two teams, and back.
  await page.getByRole('button', { name: 'Two teams' }).click();
  await expect(page.locator('.team-side .name')).toContainText(['Player 1', 'Player 2']);
  // The list goes along with the row of whoever of the two moves.
  await page.setViewportSize({ width: 1280, height: 600 });
  await page.evaluate(() => { for (let i = 0; i < 20; i++) window.kirbyMelee.stepSideBudget(0, 1); });
  // To the last ship: at this budget the draw gives 9 to 12 of them.
  const last = await page.locator('.team-side').first().locator('.team-list > *').count() - 1;
  for (let i = 0; i < last; i++) { await page.keyboard.press('KeyK'); await page.evaluate(() => window.kirbyMelee.tick(1 / 60)); }
  const inList = (row: number) => page.locator('.team-side').first().locator('.team-list').evaluate((list, row) => {
    const l = list.getBoundingClientRect(), r = list.children[row].getBoundingClientRect();
    return r.top >= l.top - 1 && r.bottom <= l.bottom + 1;
  }, row);
  expect(await page.locator('.team-side .on').count()).toBe(2);
  expect(await inList(last)).toBe(true);
  await page.keyboard.press('s');
  await page.evaluate(() => window.kirbyMelee.tick(1 / 60));
  expect(await inList(1)).toBe(true);
  await page.getByRole('button', { name: 'Move Player 2 to the orange team' }).click();
  await expect(page.locator('.team-side').nth(1).locator('.pilot')).toHaveText([/^Player 2/, /^Computer 3/]);
  await page.getByRole('button', { name: 'Free for all' }).click();
  await page.getByRole('button', { name: 'Fight!' }).click();
  await page.evaluate(() => window.kirbyMelee.tick(1 / 60));
  // Both people's boxes are across from each other, and the computer's under the second.
  const [one, two, three] = await Promise.all([0, 1, 2].map(async (i) => (await page.locator(`#hud .p${i}`).boundingBox())!));
  expect(one.x + one.width).toBeLessThan(two.x);
  expect(three.y).toBeGreaterThanOrEqual(two.y + two.height);
  // The pause screen leaves room under its buttons for a sheet of each ship.
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.keyboard.press('Escape');
  await page.evaluate(() => window.kirbyMelee.tick(1 / 60));
  for (const i of [0, 1, 2]) expect((await page.locator(`#pause .pause-ship.p${i}`).boundingBox())!.y).toBeLessThan(330);
});

test('the columns of a melee hold all their buttons, on a small phone and in windows of any width', async ({ browser }) => {
  for (const phone of [true, false]) {
    const page = await (await browser.newContext({ hasTouch: phone, isMobile: phone, viewport: { width: 667, height: 375 } })).newPage();
    await noPixels(page);
    await openGame(page);
    for (const online of [false, true]) {
      if (online) await goOnline(page);
      // Keys with long names, of a number pad, take more room.
      else await page.evaluate(() => Object.assign(window.kirbyMelee.config.controls.players[1], { thrust: 'Numpad8', down: 'Numpad5', left: 'Numpad4', right: 'Numpad6', primary: 'NumpadAdd' }));
      await page.evaluate(() => { const k = window.kirbyMelee; k.setMode('melee'); k.addSeat('player 2'); for (let i = 0; i < 3; i++) k.addSeat('computer'); });
      for (const [sides, columns] of [['free', 4], ['teams', 2], ['pve', 2]] as const) {
        await page.evaluate((sides) => window.kirbyMelee.setSides(sides), sides);
        await expect(page.locator('.player, .team-side, #mission')).toHaveCount(columns);
        for (const [width, height] of phone ? [[568, 320], [667, 375], [932, 430]] : [[700, 600], [960, 640], [1280, 720], [1920, 1080]]) {
          await page.setViewportSize({ width, height });
          const out = await page.evaluate(() => [...document.querySelectorAll('.player, .team-side, #mission')].flatMap((column) => {
            const c = column.getBoundingClientRect();
            return [...column.querySelectorAll('button, input')].filter((b) => {
              const r = b.getBoundingClientRect();
              return r.width > 0 && (r.left < c.left || r.right > c.right || (b.scrollWidth > b.clientWidth + 1 && !b.matches('.keep') /* reaches further than it looks */));
            }).map((b) => b.textContent);
          }));
          expect(out, `${width}x${height}`).toEqual([]);
          // Nothing is cut off in the middle of a letter, or lies over what is under it.
          const spoiled = await page.evaluate(() => [...document.querySelectorAll('.player, .team-side')].flatMap((column) => {
            const cut = [...column.querySelectorAll('.room-line')].filter((l) => [...l.querySelectorAll('.word')].some((w) => w.getBoundingClientRect().top < l.getBoundingClientRect().bottom - 1 && w.getBoundingClientRect().right > l.getBoundingClientRect().right + 1)).map((l) => l.textContent);
            const keys = column.querySelector('.keys')?.getBoundingClientRect(), budget = column.querySelector('.budget')!.getBoundingClientRect();
            return [...cut, keys && keys.height > 0 && (keys.bottom > budget.top + 1 || keys.top < column.getBoundingClientRect().top) && 'keys'].filter(Boolean);
          }));
          expect(spoiled, `${width}x${height}`).toEqual([]);
          if (width >= 900) expect(await page.locator('#players').evaluate((el) => el.scrollWidth - el.clientWidth), `${width} wide`).toBeLessThanOrEqual(0);
        }
      }
    }
    await page.context().close();
  }
});

test('a team battle says what each team costs and how many ships it has, with less where the window is narrow', async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  await page.evaluate(() => { const k = window.kirbyMelee; k.setMode('team'); k.setHuman(1, true); });
  await page.addStyleTag({ content: '.room-line { letter-spacing: 0.6px }' }); // as wide as in a wider font, or with a cost such as 99.6
  for (const [width, spent, budget] of [[500, false, 300], [500, false, 100], [530, false, 300], [640, false], [700, false], [800, false], [960, false], [1000, false], [1024, false], [1060, true], [1280, false]] as const) {
    await page.setViewportSize({ width, height: 768 });
    if (budget) await page.evaluate((budget) => { const k = window.kirbyMelee; for (const i of [0, 1]) for (let n = 0; n < 99 && k.picks[i].budget !== budget; n++) k.stepBudget(i, k.picks[i].budget! < budget ? 1 : -1); }, budget);
    // The words that show, each of them whole.
    const lines = await page.locator('#players .budget').evaluateAll((budgets) => budgets.map((b) => [...b.querySelectorAll('.room-line')].map((line) => {
      const l = line.getBoundingClientRect();
      return [...line.querySelectorAll('.word')].filter((w) => { const r = w.getBoundingClientRect(); return r.top < l.bottom - 1 && r.right <= l.right + 1; }).map((w) => w.textContent).join('');
    }).join(' / ')));
    for (const line of lines) expect(line, `${width} wide`).toMatch(spent ? /^[\d.]+ pts spent \/ \d+ ships?$/ : /^[\d.]+ pts( spent)? \/ \d+ ships?$/);
  }
});

test('in a narrow window the menu is no wider than the window, and the columns hold all their buttons', async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  const outside = () => page.evaluate(() => [...document.querySelectorAll('#menu button, #menu input, .player, #gauntlet')].filter((el) => {
    const r = el.getBoundingClientRect(), column = el.parentElement!.closest('.player, #gauntlet')?.getBoundingClientRect();
    return r.width > 0 && (r.left < (column?.left ?? 0) || r.right > (column?.right ?? innerWidth) || (el instanceof HTMLButtonElement && el.scrollWidth > el.clientWidth + 1 && !el.matches('.keep')));
  }).map((el) => (el.tagName === 'SECTION' ? el.className : el.textContent)));
  for (const online of [false, true]) {
    if (online) await goOnline(page);
    for (const mode of online ? ['duel', 'team'] as const : ['duel', 'team', 'gauntlet', 'campaign'] as const) {
      await page.evaluate((mode) => window.kirbyMelee.setMode(mode), mode);
      for (const width of [400 /* 500, zoomed to 125% */, 480, 500, 530, 600, 660, 661]) {
        await page.setViewportSize({ width, height: 700 });
        expect(await outside(), `${mode} at ${width}${online ? ' online' : ''}`).toEqual([]);
        expect(await page.locator('#menu').evaluate((el) => el.scrollWidth - el.clientWidth), `${mode} at ${width}`).toBeLessThanOrEqual(0);
        if (width < 500) continue;
        // What the mode is about ends above the columns, and the filter box has room for the words in it.
        expect(await page.locator('#menu .intro').evaluate((el) => el.scrollHeight - el.clientHeight), `${mode} at ${width}`).toBeLessThanOrEqual(0);
        const cut = await page.locator('#players .find').evaluateAll((boxes) => (boxes as HTMLInputElement[]).filter((box) => {
          const style = getComputedStyle(box), pen = document.createElement('canvas').getContext('2d')!;
          pen.font = style.font;
          return pen.measureText(box.placeholder).width > box.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        }).length);
        expect(cut, `${mode} at ${width}`).toBe(0);
      }
    }
  }
});

test('scrollbars are dark', async ({ page }) => {
  await openGame(page);
  for (const [mode, sel] of [['duel', '#players .ships'], ['team', '#players .team-list']]) {
    await page.evaluate((m) => window.kirbyMelee.setMode(m), mode);
    const color = await page.locator(sel).first().evaluate((el) => getComputedStyle(el).scrollbarColor);
    expect(color).toMatch(/rgb\(46, 58, 87\)/);
  }
});

test('every tab and home-screen icon the page names loads as an image', async ({ page, request }) => {
  await page.goto('./');
  const icons = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLLinkElement>('link[rel~="icon"], link[rel="apple-touch-icon"]')].map((l) => l.href));
  const manifestUrl = await page.locator('link[rel="manifest"]').evaluate((l: HTMLLinkElement) => l.href);
  const manifest = await (await request.get(manifestUrl)).json() as { icons: { src: string }[] };
  const all = [...icons, ...manifest.icons.map((i) => new URL(i.src, manifestUrl).href)];
  expect(icons.length).toBeGreaterThanOrEqual(2); // SVG plus a PNG for browsers without SVG icons
  for (const url of all) {
    const res = await request.get(url);
    expect(res.status(), url).toBe(200);
    expect(res.headers()['content-type'], url).toMatch(/^image\/(svg\+xml|png)/);
  }
});

test('a ship card\'s score badge stays one line tall when its role wraps', async ({ page }) => {
  for (const width of [640, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await openGame(page);
    for (const [mode, sel] of [['duel', '#players .ships li'], ['team', '#players .team-list li']]) {
      await page.evaluate((m) => window.kirbyMelee.setMode(m), mode);
      const heads = await page.locator(sel).evaluateAll((cards) => cards.map((c) => {
        const head = c.firstElementChild!;
        return { head: head.getBoundingClientRect().height, badge: head.lastElementChild!.getBoundingClientRect().height };
      }));
      expect(heads.length, `${mode} at ${width}px`).toBeGreaterThan(0);
      expect(new Set(heads.map((h) => h.badge)), `${mode} at ${width}px`).toEqual(new Set([heads[0].badge]));
      // At 640px some roles wrap (so the test sees the case it's about); at 1280px none do.
      if (width === 640 && mode === 'duel') expect(heads.some((h) => h.head > h.badge * 1.5)).toBe(true);
    }
  }
});

test('PvE, a mission, how hard it is and Fight! start that mission', async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  await page.getByRole('button', { name: 'Melee' }).click();
  await page.getByRole('button', { name: 'PvE' }).click();
  await page.getByRole('button', { name: 'The Kraken' }).click();
  await page.locator('#mission').getByRole('button', { name: 'Hard' }).click();
  await page.locator('#btn-fight').click();
  expect(await page.evaluate(() => { const g = window.kirbyMelee; return [g.state, g.melee.mission]; })).toEqual(['playing', { id: 'kraken', level: 'hard' }]);
});

test('two teams pick the convoy, swap who attacks and fight over it', async ({ page }) => {
  await noPixels(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  await openGame(page);
  await page.getByRole('button', { name: 'Melee' }).click();
  await page.getByRole('button', { name: 'Two teams' }).click();
  await page.getByRole('button', { name: 'Tug of war' }).click();
  await page.getByRole('button', { name: 'Convoy' }).click();
  await page.getByRole('button', { name: 'Let the orange team attack the convoy' }).click();
  await expect(page.locator('#menu .intro')).toContainText('Orange team wins by stopping 3');
  await page.locator('#btn-fight').click();
  await expect(page.locator('#hold-clock')).toContainText('Get 3 transports away');
});

for (const [width, height] of [[667, 311], [756, 308], [1024, 704]] as const) {
  test.describe(`by touch at ${width}x${height}`, () => {
    test.use({ viewport: { width, height }, hasTouch: true, isMobile: true });
    test(`the clock of a goal is clear of the ping, the rule and the buttons at ${width}x${height}`, async ({ page }) => {
      await noPixels(page);
      await openGame(page);
      await page.evaluate(() => {
        const g = window.kirbyMelee;
        g.touchUi = true;
        g.setMode('melee');
        g.setSides('teams');
        g.setGoal({ kind: 'convoy' });
        g.setArena({ rule: 'slippery' });
        g.startMatch();
        g.tick(1 / 60);
      });
      await expect(page.locator('#fight-rule')).toBeVisible();
      const over = () => page.evaluate(() => {
        const box = (el: Element) => el.getBoundingClientRect(), c = box(document.querySelector('#hold-clock')!);
        return [...document.querySelectorAll('#fight-rule, #net-info, #hud [data-keep-clear], #sound-toggle, #touch button')]
          .filter((el) => { const b = box(el); return b.width > 0 && b.left < c.right && b.right > c.left && b.top < c.bottom && b.bottom > c.top; }).map((el) => el.id || el.className);
      });
      expect(await over(), 'offline').toEqual([]);
      await page.evaluate(() => {
        window.kirbyMelee.connectOnline({ send() {}, close() {} } as unknown as NetLink, 1, 'TEST');
        const g = window.kirbyMelee, ships = g.config.ships.slice(0, 2).map((s) => s.id);
        g.online!.beginMatch({ seed: 1, mode: 'melee', ships, teams: [ships, ships], sides: [0, 1], goal: { kind: 'convoy', attackers: 0 }, pilots: [{ human: true }, { human: true }], arena: { hazards: 'normal', rule: 'slippery' }, delayTicks: 3, tune: g.config.net, hashEvery: 60, countdown: 0 } as unknown as StartInfo);
        g.online!.rtt = 238;
        g.render();
      });
      await expect(page.locator('#net-info')).toBeVisible();
      await expect(page.locator('#hold-clock')).toBeVisible();
      expect(await over(), 'online').toEqual([]);
      // (Whoever watches has a wider bar there, with how many do and Leave.)
      await page.evaluate(() => { const g = window.kirbyMelee; Object.assign(g.online!, { me: -1, code: 'WWWWW' }); Object.defineProperty(g.online!, 'watcherCount', { value: 2 }); g.render(); });
      await expect(page.locator('#net-info')).toContainText('watching');
      expect(await over(), 'watching').toEqual([]);
    });
  });
}

for (const [width, height, phone] of [[667, 311, true], [756, 308, true], [1024, 650, false]] as const) {
  test.describe(`at ${width}x${height}`, () => {
    test.use({ viewport: { width, height }, hasTouch: phone, isMobile: phone });
    test(`the picked mission is in view, remembered or not, at ${width}x${height}`, async ({ page }) => {
      await noPixels(page);
      await openGame(page);
      await page.evaluate(() => { const g = window.kirbyMelee; g.setMode('melee'); g.setSides('pve'); g.setMission({ id: 'storm' }); });
      await openGame(page);
      await expect(page.locator('[data-mission="storm"]')).toBeInViewport({ ratio: 0.95 });
      await page.evaluate(() => window.kirbyMelee.setMission({ id: 'flagship' }));
      await expect(page.locator('[data-mission="flagship"]')).toBeInViewport({ ratio: 0.95 });
    });
  });
}

test.describe('a phone held upright', () => {
  test.use({ viewport: { width: 311, height: 667 }, hasTouch: true, isMobile: true });
  test('has the remembered mission in view once it is turned', async ({ page }) => {
    await noPixels(page);
    await openGame(page);
    await page.evaluate(() => { const g = window.kirbyMelee; g.setMode('melee'); g.setSides('pve'); g.setMission({ id: 'storm' }); });
    await openGame(page);
    await page.setViewportSize({ width: 667, height: 311 });
    await expect(page.locator('[data-mission="storm"]')).toBeInViewport({ ratio: 0.95 });
  });
});
