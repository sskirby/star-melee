// Smoke tests: the game boots, a match starts, and the modes switch.
import { test, expect, noPixels, openGame, waitForGame } from '../support/fixtures.ts';
import type { Page } from '@playwright/test';
import type { NetLink } from '../../src/online/net.ts';

/** Play online with someone who never says a word: enough to see this side's screens. */
const goOnline = (page: Page, me = 0, code = 'TEST') =>
  page.evaluate(
    ([me, code]) => window.starMelee.connectOnline({ send() {}, close() {} } as unknown as NetLink, me, code),
    [me, code] as const,
  );

test.use({ viewport: { width: 640, height: 400 } });

test('boots to the menu with every ship listed, plus Random', async ({ page }) => {
  await openGame(page);
  await expect(page.locator('#menu')).toBeVisible();
  const count = await page.evaluate(() => window.starMelee.config.ships.length);
  await expect(page.locator('#players .player').first().locator('.ships li')).toHaveCount(count + 1);
});

test('nothing moves as the page loads', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as Window & { shifts?: string[] };
    w.shifts = [];
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as (PerformanceEntry & {
        value: number;
        sources: { node: Element | null }[];
      })[])
        w.shifts!.push(`${e.sources.map((s) => s.node?.id || s.node?.nodeName).join()} ${e.value}`);
    }).observe({ type: 'layout-shift', buffered: true });
  });
  const frames = () =>
    page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  // Hold the game's script back until the bare page has been drawn, as on a slow connection: only what was drawn can shift.
  // Only that one: the texture workers' scripts come later, and one still held when the test ends would fail it.
  await page.route(
    '**/*.js',
    async (route) => {
      await frames();
      await route.continue();
    },
    { times: 1 },
  );
  await openGame(page);
  await expect(page.locator('#menu')).toBeVisible();
  await frames();
  expect(await page.evaluate(() => (window as Window & { shifts?: string[] }).shifts)).toEqual([]);
});

test("switching between modes moves neither the tabs, nor Play online, nor the players' boxes, nor the buttons under them", async ({
  page,
}) => {
  await noPixels(page);
  await openGame(page);
  const places = () =>
    page.evaluate(() => {
      const at = (sel: string) => {
        const r = document.querySelector(sel)!.getBoundingClientRect();
        return { x: Math.round(r.x), y: Math.round(r.y), bottom: Math.round(r.bottom) };
      };
      const players = at('#players'),
        menu = document.querySelector('#menu')!;
      const tabs = at('#mode-tabs');
      return {
        tabs,
        online: document.querySelector('#btn-online') && at('#btn-online'),
        players: [players.y, players.bottom] /* (some modes have more of them, side by side) */,
        fight: at('#btn-fight'),
        last: at('#menu-bar > div > :last-child'),
        scrolls: menu.scrollHeight - menu.clientHeight,
      };
    });
  /** How far the words themselves, not the room they are given, reach over the boxes. */
  const spill = () =>
    page.evaluate(() => {
      const words = document.createRange();
      words.selectNodeContents(document.querySelector('#menu .intro')!);
      return words.getBoundingClientRect().bottom - document.querySelector('#players')!.getBoundingClientRect().top;
    });
  const modes = [
    ['duel'],
    ['melee', 'free'],
    ['melee', 'teams'],
    ['melee', 'pve'],
    ['gauntlet'],
    ['campaign'],
  ] as const;
  for (const who of ['alone', 'with a campaign to go on with', 'in a wide font', 'by touch', 'online'] as const) {
    await page.locator('#menu-bar').evaluate((el, wide) => {
      el.style.letterSpacing = wide ? '1px' : '';
    }, who === 'in a wide font');
    if (who === 'with a campaign to go on with')
      await page.evaluate(() => {
        const g = window.starMelee;
        g.setMode('campaign');
        g.startMatch();
        g.showMenu();
      });
    else if (who === 'by touch' || who === 'online')
      await page.evaluate((touch) => {
        window.starMelee.touchUi = touch;
      }, who === 'by touch');
    if (who === 'online') await goOnline(page);
    for (const [width, height] of [
      [1920, 1080],
      [1440, 790],
      [1280, 720],
      [1024, 650],
    ]) {
      await page.setViewportSize({ width, height });
      let duel: Awaited<ReturnType<typeof places>> | undefined;
      for (const [mode, sides] of who === 'online' ? modes.slice(0, 5) : modes) {
        await page.evaluate(
          ([mode, sides]) => {
            window.starMelee.setMode(mode);
            if (sides) window.starMelee.seating.setSides(sides);
          },
          [mode, sides] as const,
        );
        const now = await places(),
          what = `${mode}${sides ? ` (${sides})` : ''} ${who} at ${width}x${height}`;
        expect(now, what).toEqual((duel ??= now));
        expect(await spill(), `${what}: the words end above the boxes`).toBeLessThanOrEqual(0);
      }
    }
  }
});

for (const [width, height, touch] of [
  [1920, 1080, false],
  [1280, 720, false],
  [1024, 650, false],
  [1024, 768, true],
] as const)
  test.describe(`at ${width}x${height}${touch ? ' by touch' : ''}`, () => {
    test.use({ viewport: { width, height }, hasTouch: touch, isMobile: touch });
    /** From where to where each part of the menu reaches, down the screen. */
    const heights = (page: Page) =>
      page.evaluate(() =>
        ['#mode-tabs', '#players', '#btn-fight'].map((sel) => {
          const { top, bottom } = document.querySelector(sel)!.getBoundingClientRect();
          return [sel, Math.round(top), Math.round(bottom)];
        }),
      );

    test('going online leaves the menu as high as it was', async ({ page }) => {
      await noPixels(page);
      await openGame(page);
      const offline = await heights(page);
      await goOnline(page);
      expect(await heights(page)).toEqual(offline);
    });

    test('someone who starts to watch moves nothing on the menu', async ({ page }) => {
      await noPixels(page);
      await openGame(page);
      await goOnline(page);
      const alone = await heights(page);
      await page.evaluate(() => {
        const g = window.starMelee;
        Object.defineProperty(g.online!, 'watcherCount', { value: 1 });
        g.render();
      });
      await expect(page.locator('#net-info')).toContainText('1 watching');
      expect(await heights(page)).toEqual(alone);
    });
  });

for (const [width, height, touch] of [
  [1024, 650, false],
  [667, 311, true],
] as const)
  test.describe(`the online status at ${width}x${height}`, () => {
    test.use({ viewport: { width, height }, hasTouch: touch, isMobile: touch });
    const status = (page: Page, at: { rtt: number | null; watchers: number }) =>
      page.evaluate((at) => {
        const g = window.starMelee;
        g.online!.rtt = at.rtt;
        Object.defineProperty(g.online!, 'watcherCount', { value: at.watchers, configurable: true });
        g.render();
        const box = document.querySelector('#net-info')!,
          lines = [...box.querySelectorAll('.truncate')];
        return {
          tabs: Math.round(document.querySelector('#mode-tabs')!.getBoundingClientRect().x),
          room: Math.round(lines[0].getBoundingClientRect().y),
          cut: lines.filter((l) => l.scrollWidth > l.clientWidth).map((l) => l.textContent),
        };
      }, at);

    test('stays where it is, with the tabs, as the ping comes and changes', async ({ page }) => {
      await noPixels(page);
      await openGame(page);
      await goOnline(page);
      const { tabs, room } = await status(page, { rtt: null, watchers: 0 });
      expect(await status(page, { rtt: 1238, watchers: 8 })).toMatchObject({ tabs, room });
    });

    /** As a spectator, once a player has left. */
    const freeSeat = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee;
        g.online!.waiting = true;
        g.render();
      });

    for (const [who, me] of [
      ['a guest', 1],
      ['a spectator', -1],
    ] as const)
      test(`has room for its longest words, for ${who}`, async ({ page }) => {
        await noPixels(page);
        await openGame(page);
        await goOnline(page, me, 'NWXMG');
        expect((await status(page, { rtt: 1238, watchers: 8 })).cut).toEqual([]);
      });

    test("a spectator's ship lists end above the corner's buttons, and stay there as a seat comes free", async ({
      page,
    }) => {
      await noPixels(page);
      await openGame(page);
      await goOnline(page, -1);
      const lists = async () => (await page.locator('#players').boundingBox())!,
        before = await lists();
      expect(before.y + before.height).toBeLessThanOrEqual((await page.locator('#btn-settings').boundingBox())!.y);
      await freeSeat(page);
      await expect(page.locator('#btn-take-seat')).toBeVisible();
      expect(await lists()).toEqual(before);
    });

    test('while no seat is free, a spectator sees nothing in the place of the button for one', async ({ page }) => {
      await noPixels(page);
      await openGame(page);
      await goOnline(page, -1);
      await expect(page.locator('.seat-room')).toHaveCount(1);
      await expect(page.locator('.seat-room')).toBeHidden();
    });

    /** How far the middle of a button is from the middle of the window. */
    const offCentre = async (page: Page, id: string) => {
      const { x, width: w } = (await page.locator(id).boundingBox())!;
      return Math.abs(x + w / 2 - width / 2);
    };

    for (const [what, id, me] of [
      ['the button to start', '#btn-fight', 0],
      ['the button to take a free seat', '#btn-take-seat', -1],
    ] as const)
      test(`${what} is in the middle`, async ({ page }) => {
        await noPixels(page);
        await openGame(page);
        await goOnline(page, me);
        if (me < 0) await freeSeat(page);
        expect(await offCentre(page, id)).toBeLessThan(2);
      });
  });

test('the Sides switch of a melee stays under the mouse that presses it, in a wide font too', async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  await page.evaluate(() => {
    const g = window.starMelee;
    g.setMode('melee');
    g.showOptions(true);
  });
  for (const spacing of ['normal', '0.5px']) {
    await page.locator('#menu').evaluate((el, spacing) => {
      el.style.letterSpacing = spacing;
    }, spacing);
    for (const [width, height] of [
      [1920, 1080],
      [1280, 720],
      [1024, 650],
    ]) {
      await page.setViewportSize({ width, height });
      const places: { x: number; y: number }[] = [];
      for (const [sides, kind] of [
        ['free'],
        ['teams', 'last'],
        ['teams', 'tug'],
        ['teams', 'convoy'],
        ['teams', 'tow'],
        ['pve'],
      ] as const) {
        await page.evaluate(
          ([sides, kind]) => {
            const g = window.starMelee;
            g.seating.setSides(sides);
            if (kind) g.seating.setGoal({ kind });
          },
          [sides, kind] as const,
        );
        places.push((await page.locator('#sides').boundingBox())!);
      }
      for (const { x, y } of places) {
        expect(Math.abs(x - places[0].x), `${width}x${height}, letters ${spacing} apart`).toBeLessThan(8); // (the side that is on is in bold, which is a few pixels wider, more in some fonts)
        expect(y, `${width}x${height}, letters ${spacing} apart`).toBeCloseTo(places[0].y, 0);
      }
    }
  }
});

test('a press outside the options of a mode closes them, and does what it is for', async ({ page }) => {
  await noPixels(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  await openGame(page);
  await page.locator('[data-mode="melee"]').click();
  await expect(page.locator('#mode-options')).toBeVisible();
  await page.locator('#players .player').nth(1).getByRole('button', { name: 'Target' }).click();
  await expect(page.locator('#mode-options')).toHaveCount(0);
  expect(await page.evaluate(() => window.starMelee.picks[1].target)).toBe(true);
});

test('a press on the tab that is on opens the options, and another closes them', async ({ page }) => {
  await noPixels(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  await openGame(page);
  const tab = page.locator('[data-mode="melee"]');
  await tab.click();
  await expect(tab).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('#mode-options')).toBeVisible();
  await tab.click();
  await expect(page.locator('#mode-options')).toHaveCount(0);
});

for (const [what, width, height, touch] of [
  ['a computer', 1280, 720, false],
  ['a small phone', 667, 311, true],
] as const)
  test.describe(`the options of a melee on ${what}`, () => {
    test.use({ viewport: { width, height }, hasTouch: touch, isMobile: touch });

    test('the hazards stay where they are, whatever the sides and the goal', async ({ page }) => {
      await noPixels(page);
      await openGame(page);
      await page.evaluate(() => window.starMelee.showOptions(true));
      const top = () => page.locator('#hazard-level').evaluate((el) => Math.round(el.getBoundingClientRect().top)),
        inDuel = await top();
      for (const pick of [
        '[data-sides="free"]',
        '[data-sides="pve"]',
        '[data-sides="teams"]',
        '[data-goal="tug"]',
        '[data-goal="convoy"]',
        '[data-goal="tow"]',
      ]) {
        await page.locator(pick).click();
        await expect(page.locator(pick)).toHaveAttribute('aria-pressed', 'true');
        expect(await top(), pick).toBe(inDuel);
      }
    });
  });

test('a new campaign: a click picks how to set off, and what that means stays in view, also in a small window and on a phone', async ({
  page,
}) => {
  await noPixels(page);
  await page.addInitScript(() =>
    localStorage.setItem(
      'starMelee.campaignStarts',
      JSON.stringify({ unlocked: ['wing-leaders', 'one-small-ship', 'with-unlikely', 'with-alliance'] }),
    ),
  );
  await openGame(page);
  await page.getByRole('button', { name: 'Campaign' }).click();
  for (const [width, height] of [
    [1280, 720],
    [800, 600],
    [640, 720],
    [734, 340],
  ]) {
    await page.setViewportSize({ width, height });
    const box = async (sel: string) => (await page.locator(sel).boundingBox())!,
      bottom = async (sel: string) => {
        const b = await box(sel);
        return b.y + b.height;
      };
    for (const [id, name] of [
      ['wing-leaders', 'Wing leaders'],
      ['one-small-ship', 'One small ship'],
      ['with-unlikely', 'The Unlikely'],
      ['first', 'Refugees'],
      ['with-alliance', 'The Old Alliance'],
    ]) {
      await page.locator(`#start-${id}`).focus(); // (as Tab does)
      expect(
        await bottom(`#start-${id}`),
        `${name} is clear of what is said about the one picked, ${width}x${height}`,
      ).toBeLessThanOrEqual((await box('#campaign-start')).y + 1);
      await page.locator(`#start-${id}`).click();
      await expect(page.locator('#campaign-start b')).toHaveText(name);
      expect(
        await bottom(`#start-${id}`),
        `${name} is clear of it once picked, ${width}x${height}`,
      ).toBeLessThanOrEqual((await box('#campaign-start')).y + 1);
      expect(await bottom('#campaign-start')).toBeLessThanOrEqual((await box('#btn-fight')).y);
    }
    await expect(page.locator('#start-deserters')).toBeDisabled();
    // Nothing of the list shows below what is said about the one picked, at the edge of the panel.
    const under = await page.locator('#campaign-panel').evaluate((panel) => {
      panel.scrollTop = 0;
      const { left, width, bottom } = panel.getBoundingClientRect();
      return [0.12, 0.37, 0.62, 0.87].map(
        (x) =>
          document.elementFromPoint(left + width * x, bottom - 4)?.closest('#campaign-starts, #campaign-patrons')?.id,
      );
    });
    expect(under, `${width}x${height}`).toEqual(Array(4).fill(undefined));
  }
  await page.locator('#start-wing-leaders').click();
  await page.locator('#btn-fight').click();
  expect(await page.evaluate(() => window.starMelee.campaign.run!.state.fleet.map((s) => s.id))).toEqual([
    'talon_interceptor',
    'red_marlin',
  ]);
});

test.describe('on the smallest phone', () => {
  test.use({ viewport: { width: 667, height: 311 }, hasTouch: true, isMobile: true });

  for (const [which, wins] of [
    ['', {}],
    [' that was won with', { 'with-alliance': { normal: 60 } }],
  ] as const)
    test(`a tap on a way to set off${which} leaves all the words on its card in view, whatever is said about it`, async ({
      page,
    }) => {
      await noPixels(page);
      await page.addInitScript(
        (wins) =>
          localStorage.setItem('starMelee.campaignStarts', JSON.stringify({ unlocked: ['with-alliance'], wins })),
        wins,
      );
      await openGame(page);
      await page.getByRole('button', { name: 'Campaign' }).tap();
      await page.locator('#start-with-alliance').tap();
      await expect(page.locator('#campaign-start b')).toHaveText('The Old Alliance');
      const words = (await page.locator('#start-with-alliance > span').last().boundingBox())!,
        about = (await page.locator('#campaign-start').boundingBox())!;
      expect(words.y + words.height).toBeLessThanOrEqual(about.y);
    });
});

// (All sizes and modes in one, as opening the game for each would take far longer than looking.)
test('the link to the pilot arena is in the lower left corner, level with the gear and the sound button in the other', async ({
  page,
}) => {
  await noPixels(page);
  await openGame(page);
  const box = async (sel: string) => (await page.locator(sel).boundingBox())!;
  for (const [width, height] of [
    [1024, 650],
    [1024, 768],
    [1280, 720],
    [1359, 800],
    [1920, 1080],
  ])
    for (const mode of ['duel', 'melee', 'gauntlet', 'campaign'] as const) {
      await page.setViewportSize({ width, height });
      await page.evaluate((mode) => window.starMelee.setMode(mode), mode);
      const [link, gear, sound] = [await box('#arena-link'), await box('#btn-settings'), await box('#sound-toggle')],
        at = `${mode}, ${width}x${height}`;
      expect([link.y, link.height], at).toEqual([gear.y, gear.height]);
      expect([link.y, link.height], at).toEqual([sound.y, sound.height]);
      expect(link.x, at).toBe(width - sound.x - sound.width);
    }
});

test('the link to the pilot arena opens its page', async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  const link = page.locator('#arena-link');
  await expect(link.locator('.rounded-full'), 'in the colour of its maker').not.toHaveCSS(
    'background-color',
    'rgba(0, 0, 0, 0)',
  );
  // A click leaves it without the focus, or Enter would open it again for whoever comes back.
  await page.setViewportSize({ width: 1280, height: 800 });
  await link.evaluate((el) => el.addEventListener('click', (e) => e.preventDefault(), { once: true }));
  await link.click();
  await expect(link).not.toBeFocused();
  // (Enter on it starts no fight: integration/match/match-flow.test.ts.)
  await page.route('**/arena-fights.json', (route) => route.abort());
  await link.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/arena\.html$/);
});

test('the ship lists stay where they are between modes, side by side, however long the names of the keys', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await openGame(page, {
    tweaks: {
      'config/controls.json': {
        players: [
          { thrust: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD', primary: 'KeyF', secondary: 'KeyG' },
          {
            thrust: 'ArrowUp',
            down: 'MediaTrackNext',
            left: 'PageUp',
            right: 'Home',
            primary: 'KeyL',
            secondary: 'Slash',
          } /* long enough to wrap */,
        ],
      },
    },
  });
  await page.evaluate(() => window.starMelee.setHuman(1, true));
  const tops = async (sel: string) =>
    (await page.locator(sel).all()).reduce(
      async (all, l) => [...(await all), (await l.boundingBox())!.y],
      Promise.resolve([] as number[]),
    );
  const duel = await tops('#players .player > :last-child');
  expect(duel[0]).toBe(duel[1]);
  await page.evaluate(() => window.starMelee.setMode('gauntlet'));
  expect((await tops('#players .player > :last-child'))[0]).toBe(duel[0]);
  await page.evaluate(() => {
    const g = window.starMelee;
    g.setMode('melee');
    g.seating.addSeat('player 2');
  });
  const melee = await tops('#players .player > :last-child');
  expect(new Set(melee).size, "level with the computers'").toBe(1);
  for (const key of ['KeyW', 'ArrowUp']) await page.keyboard.press(key); // to the budget, where the keys do something else
  await page.evaluate(() => {
    const k = window.starMelee;
    k.setRendering(false);
    k.tick(1 / 60);
  });
  await expect(page.locator('#players .budget.on')).toHaveCount(2);
  expect(await tops('#players .player > :last-child')).toEqual(melee);
});

test('a mode change leaves a list at its place, and somebody typing in their box', async ({ page }) => {
  await openGame(page);
  const list = page.locator('#players .player').first().locator('.ships'),
    at = () =>
      list.evaluate((l) =>
        [...l.querySelectorAll('[data-id]')]
          .find((c) => c.getBoundingClientRect().bottom > l.getBoundingClientRect().top)
          ?.getAttribute('data-id'),
      );
  await list.evaluate((l) => {
    l.scrollTop = 300;
  });
  const top = await at();
  expect(top).not.toBe('random');
  const find = page.getByLabel('Find a ship for player 1');
  await find.focus();
  for (const press of [
    '[data-mode="gauntlet"]',
    '[data-mode="gauntlet"]',
    '#players-switch button:text-is("Two")',
    '[data-mode="melee"]',
  ]) {
    await page.locator(press).first().dispatchEvent('click'); // which leaves the focus alone, as an online host's change does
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
  const lists = async () =>
    (await page.locator('#players .ships').all()).reduce(
      async (all, l) => [...(await all), (await l.boundingBox())!.y],
      Promise.resolve([] as number[]),
    );
  const before = await lists();
  expect(before[0]).toBe(before[1]);
  await page.evaluate(() => window.starMelee.setHuman(0, false));
  expect(await lists(), 'the switch takes the place of the flight keys').toEqual(before);
  await skill(0).getByRole('button', { name: 'Hard' }).click();
  await skill(1).getByRole('button', { name: 'Easy' }).click();
  await page.reload();
  await waitForGame(page);
  await expect(pressed(0)).toHaveText('Hard');
  await expect(pressed(1)).toHaveText('Easy');
  const pilots = () => page.evaluate(() => window.starMelee.controllers.map((c) => 'ai' in c && c.ai.skill));
  expect(await pilots(), 'the demo behind the menu').toEqual(['normal', 'normal']);
  await page.locator('#btn-fight').click();
  expect(await pilots()).toEqual(['hard', 'easy']);
  await expect(page.locator('#hud')).toContainText('(Hard)');
  await expect(page.locator('#hud')).toContainText('(Easy)');
});

test('the lists keep their least height in a very short window, with the mouse and by touch', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 420 });
  await openGame(page);
  for (const touch of [false, true]) {
    await page.evaluate((on) => {
      const k = window.starMelee;
      k.touchUi = on;
      k.render();
    }, touch);
    // (With the row over it: the filter box and sort.)
    expect(
      (await page.locator('#players .player > :has(> .ships)').first().boundingBox())!.height,
      touch ? 'touch' : 'mouse',
    ).toBeGreaterThan(174);
  }
});

test("a ship's name and its pilot's skill fit on one line of the HUD", async ({ page }) => {
  await openGame(page);
  const height = (skill: 'easy' | 'normal' | 'hard') =>
    page.evaluate((skill) => {
      const k = window.starMelee;
      k.startMatch({ ships: ['basilica_dreadnought', 'basilica_dreadnought'], skills: [skill, skill], seed: 1 });
      return [...document.querySelectorAll('#hud .ship')].map((el) => el.parentElement!.offsetHeight);
    }, skill);
  const normal = await height('normal');
  expect(await height('easy')).toEqual(normal);
  expect(await height('hard')).toEqual(normal);
});

test('a visit without tweaks does not forget what was picked with them', async ({ page }) => {
  await openGame(page, { query: '?notweaks', tweaks: { 'config/ships/index.json': [] } }); // (any saved tweak)
  const picks = JSON.stringify({
    mode: 'duel',
    players: [
      { ship: 'only_in_my_tweaks', human: true },
      { ship: 'red_marlin', human: false },
    ],
  });
  await page.evaluate((p) => localStorage.setItem('starMelee.picks', p), picks);
  await page.reload();
  await waitForGame(page);
  await page.evaluate(() => window.starMelee.setHuman(1, true));
  expect(await page.evaluate(() => localStorage.getItem('starMelee.picks'))).toBe(picks);
});

test('a melee at one keyboard: its seats are filled and emptied, and the fight starts', async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  // (The options lie over the buttons of the columns: another press on the tab closes them.)
  const setSides = async (sides: string) => {
    await page.locator('[data-mode="melee"]').click();
    await page.locator(`[data-sides="${sides}"]`).click();
    await page.locator('[data-mode="melee"]').click();
  };
  await setSides('free');
  await page.getByRole('button', { name: 'Add player 2' }).click();
  await expect(page.locator('.player')).toHaveText([/^Player 1/, /^Player 2/, /^Computer 3/, /^Computer 4/]);
  await page.getByRole('button', { name: 'Remove computer 4' }).click();
  await expect(page.locator('.player')).toHaveCount(3);
  // As two teams, and back.
  await setSides('teams');
  await expect(page.locator('.team-side .name')).toContainText(['Player 1', 'Player 2']);
  // The list goes along with the row of whoever of the two moves.
  await page.setViewportSize({ width: 1280, height: 600 });
  await page.evaluate(() => {
    for (let i = 0; i < 20; i++) window.starMelee.seating.stepSideBudget(0, 1);
  });
  // To the last ship: at this budget the draw gives 9 to 12 of them.
  const last = (await page.locator('.team-side').first().locator('.team-list > *').count()) - 1;
  for (let i = 0; i < last; i++) {
    await page.keyboard.press('KeyK');
    await page.evaluate(() => window.starMelee.tick(1 / 60));
  }
  const inList = (row: number) =>
    page
      .locator('.team-side')
      .first()
      .locator('.team-list')
      .evaluate((list, row) => {
        const l = list.getBoundingClientRect(),
          r = list.children[row].getBoundingClientRect();
        return r.top >= l.top - 1 && r.bottom <= l.bottom + 1;
      }, row);
  expect(await page.locator('.team-side .on').count()).toBe(2);
  expect(await inList(last)).toBe(true);
  await page.keyboard.press('s');
  await page.evaluate(() => window.starMelee.tick(1 / 60));
  expect(await inList(1)).toBe(true);
  await page.getByRole('button', { name: 'Move Player 2 to the orange team' }).click();
  await expect(page.locator('.team-side').nth(1).locator('.pilot')).toHaveText([/^Player 2/, /^Computer 3/]);
  await setSides('free');
  await page.getByRole('button', { name: 'Fight!' }).click();
  await page.evaluate(() => window.starMelee.tick(1 / 60));
  // Both people's boxes are across from each other, and the computer's under the second.
  const [one, two, three] = await Promise.all(
    [0, 1, 2].map(async (i) => (await page.locator(`#hud .p${i}`).boundingBox())!),
  );
  expect(one.x + one.width).toBeLessThan(two.x);
  expect(three.y).toBeGreaterThanOrEqual(two.y + two.height);
  // The pause screen leaves room under its buttons for a sheet of each ship.
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.keyboard.press('Escape');
  await page.evaluate(() => window.starMelee.tick(1 / 60));
  for (const i of [0, 1, 2])
    expect((await page.locator(`#pause .pause-ship.p${i}`).boundingBox())!.y).toBeLessThan(330);
});

test('a melee says what each team costs and how many ships it has, in whole words or not at all', async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  await page.addStyleTag({ content: '.room-line { letter-spacing: 0.6px }' }); // as wide as in a wider font, or with a cost such as 99.6
  for (const sides of ['free', 'teams'] as const) {
    await page.evaluate((sides) => {
      const k = window.starMelee;
      k.setMode('melee');
      k.seating.setSides(sides);
      while (k.seating.crowd.length < 4) k.seating.addSeat('computer');
    }, sides);
    for (const width of [1024, 1100, 1280, 1920]) {
      await page.setViewportSize({ width, height: 768 });
      // The words that show, each of them whole.
      const lines = await page.locator('#players .budget').evaluateAll((budgets) =>
        budgets.map((b) =>
          [...b.querySelectorAll('.room-line')]
            .map((line) => {
              const l = line.getBoundingClientRect();
              return [...line.querySelectorAll('.word')]
                .filter((w) => {
                  const r = w.getBoundingClientRect();
                  return r.top < l.bottom - 1 && r.right <= l.right + 1;
                })
                .map((w) => w.textContent)
                .join('');
            })
            .join(' / '),
        ),
      );
      expect(lines).toHaveLength(sides === 'free' ? 4 : 2);
      // (Four beside each other have no room for them on the narrowest screens.)
      const roomy = sides === 'teams' || width === 1920;
      for (const line of lines)
        expect(line, `${sides}, ${width} wide`).toMatch(
          roomy ? /^[\d.]+ pts \/ \d+ ships?$/ : /^([\d.]+ pts)? \/ (\d+ ships?)?$/,
        );
    }
  }
});

test('scrollbars are dark', async ({ page }) => {
  await openGame(page);
  for (const [mode, sel] of [
    ['duel', '#players .ships'],
    ['melee', '#players .team-list'],
  ]) {
    await page.evaluate((m) => window.starMelee.setMode(m), mode);
    const color = await page
      .locator(sel)
      .first()
      .evaluate((el) => getComputedStyle(el).scrollbarColor);
    expect(color).toMatch(/rgb\(46, 58, 87\)/);
  }
});

test('every tab and home-screen icon the page names loads as an image', async ({ page, request }) => {
  await openGame(page);
  const icons = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLLinkElement>('link[rel~="icon"], link[rel="apple-touch-icon"]')].map(
      (l) => l.href,
    ),
  );
  const manifestUrl = await page.locator('link[rel="manifest"]').evaluate((l: HTMLLinkElement) => l.href);
  const manifest = (await (await request.get(manifestUrl)).json()) as { icons: { src: string }[] };
  const all = [...icons, ...manifest.icons.map((i) => new URL(i.src, manifestUrl).href)];
  expect(icons.length).toBeGreaterThanOrEqual(2); // SVG plus a PNG for browsers without SVG icons
  for (const url of all) {
    const res = await request.get(url);
    expect(res.status(), url).toBe(200);
    expect(res.headers()['content-type'], url).toMatch(/^image\/(svg\+xml|png)/);
  }
});

test("a ship card's score badge stays one line tall when its role wraps", async ({ page }) => {
  for (const width of [640, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await openGame(page);
    for (const [mode, sel] of width === 640 /* smaller than any computer's */
      ? [['duel', '#players .ships li']]
      : [
          ['duel', '#players .ships li'],
          ['melee', '#players .team-list li'],
        ]) {
      await page.evaluate((m) => window.starMelee.setMode(m), mode);
      const heads = await page.locator(sel).evaluateAll((cards) =>
        cards.map((c) => {
          const head = c.firstElementChild!;
          return {
            head: head.getBoundingClientRect().height,
            badge: head.querySelector('[title="Balance score"]')!.getBoundingClientRect().height,
          };
        }),
      );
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
  await page.locator('[data-mode="melee"]').click(); // (its options, as it is on already)
  await page.locator('[data-sides="pve"]').click();
  await page.locator('[data-mode="melee"]').click();
  await page.getByRole('button', { name: 'The Kraken' }).click();
  await page.locator('#mission').getByRole('button', { name: 'Hard' }).click();
  await page.locator('#btn-fight').click();
  expect(
    await page.evaluate(() => {
      const g = window.starMelee;
      return [g.state, g.melee.mission];
    }),
  ).toEqual(['playing', { id: 'kraken', level: 'hard' }]);
});

test('two teams pick the convoy, swap who attacks and fight over it', async ({ page }) => {
  await noPixels(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  await openGame(page);
  await page.locator('[data-mode="melee"]').click(); // (its options, as it is on already)
  await page.locator('[data-sides="teams"]').click();
  await page.getByRole('button', { name: 'Tug of war' }).click();
  await page.locator('[data-goal="convoy"]').click();
  await expect(page.locator('[data-mode="melee"] .picked')).toHaveText('Two teams · Convoy');
  await page.getByRole('button', { name: 'Let the orange team attack' }).click();
  await expect(page.locator('#menu .intro')).toContainText('Orange team wins by stopping 3');
  await page.locator('#btn-fight').click();
  await expect(page.locator('#hold-clock')).toContainText('Get 3 transports away');
});

for (const [width, height, phone] of [
  [667, 311, true],
  [756, 308, true],
  [1024, 650, false],
] as const) {
  test.describe(`at ${width}x${height}`, () => {
    test.use({ viewport: { width, height }, hasTouch: phone, isMobile: phone });
    test(`the picked mission is in view, remembered or not, at ${width}x${height}`, async ({ page }) => {
      await noPixels(page);
      await openGame(page);
      await page.evaluate(() => {
        const g = window.starMelee;
        g.setMode('melee');
        g.seating.setSides('pve');
        g.seating.setMission({ id: 'storm' });
      });
      await openGame(page);
      await expect(page.locator('[data-mission="storm"]')).toBeInViewport({ ratio: 0.95 });
      await page.evaluate(() => window.starMelee.seating.setMission({ id: 'flagship' }));
      await expect(page.locator('[data-mission="flagship"]')).toBeInViewport({ ratio: 0.95 });
    });
  });
}

test.describe('a phone held upright', () => {
  test.use({ viewport: { width: 311, height: 667 }, hasTouch: true, isMobile: true });
  test('has the remembered mission in view once it is turned', async ({ page }) => {
    await noPixels(page);
    await openGame(page);
    await page.evaluate(() => {
      const g = window.starMelee;
      g.setMode('melee');
      g.seating.setSides('pve');
      g.seating.setMission({ id: 'storm' });
    });
    await openGame(page);
    await page.setViewportSize({ width: 667, height: 311 });
    await expect(page.locator('[data-mission="storm"]')).toBeInViewport({ ratio: 0.95 });
  });
});
