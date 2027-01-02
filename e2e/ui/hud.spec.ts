// What the HUD shows of what changes every frame (src/ui/hud.ts): which way its arrows point, its colours and its bars.
// Where the pointers go: e2e/ui/power-ups.spec.ts. By touch: e2e/ui/touch.*.spec.ts.
import { test, expect, noPixels, openGame, safeAreaInsets, sidesOf, startCrowd, tick } from '../support/fixtures.ts';
import type { Locator, Page } from '@playwright/test';
import { BLUE_TEAM } from '../../src/sim/world/sides.ts';

/** A duel that stands still, with no rocks and nothing drawn. */
async function still(page: Page, humans = [true, true]) {
  await noPixels(page);
  await openGame(page);
  await page.evaluate((humans) => {
    const k = window.starMelee,
      { game } = k.config;
    k.setRendering(false);
    k.config.game = { ...game, asteroids: { ...game.asteroids, count: [0, 0] } };
    k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans, seed: 5 });
  }, humans);
}

/** One player who protects a ship, and a rock `away` from it that will hit it. The view is on that ship, or far to the left of it. */
const protecting = (page: Page, away: number, inView: boolean) =>
  page.evaluate(
    ([away, inView, side]) => {
      const k = window.starMelee,
        { missions, ships } = k.config,
        spec = missions.wards,
        look = ships.find((s) => s.id === spec.ship)!;
      k.newWorld([{ ship: ships[0], side }], 4, {
        holdOut: { side, seconds: 60, toTheEnd: true },
        ward: { side, spec: { ...spec, rocks: { ...spec.rocks, first: 99 } }, look },
      });
      const w = k.world!,
        [e] = w.wards,
        out = w.arena.bearing(w.centralBody, e);
      w.spawnAsteroid({
        ...w.arena.pointFrom(e, out, away),
        vx: -Math.cos(out) * 200,
        vy: -Math.sin(out) * 200,
        r: 30,
      });
      k.render();
      k.setRendering(true); // (the marks go by what is drawn)
      k.tick(1 / 60);
      k.setRendering(false);
      Object.assign(k.renderer.view, inView ? { x: e.x, y: e.y, h: 400 } : { x: e.x - 2000, y: e.y, h: 400 });
      k.hud.update();
      return out;
    },
    [away, inView, BLUE_TEAM] as const,
  );

/** Where the arrow of the pointer points, for a power-up this many degrees round from the middle of the view, each in turn. */
const arrowWays = (page: Page, turns: number[]) =>
  page.evaluate((turns) => {
    const k = window.starMelee,
      w = k.world!,
      what = w.game.powerUps.kinds[0];
    return turns.map((turn) => {
      const a = (turn / 180) * Math.PI;
      Object.assign(k.renderer.view, { x: 0, y: 0, h: 700 });
      w.powerUps[0] = { x: 1340 * Math.cos(a), y: 1340 * Math.sin(a), r: 10, what } as (typeof w.powerUps)[0];
      k.hud.updatePointers();
      const { a: right, b: down } = new DOMMatrix(
        document.querySelector<HTMLElement>('#power-up-pointer .arrow')!.style.transform,
      );
      return `${Math.round(right)} right, ${Math.round(down)} down`.replaceAll('-0', '0');
    });
  }, turns);

test('the arrow of a pointer shows the way to what is out of view, all round', async ({ page }) => {
  await still(page);
  expect(await arrowWays(page, [0, 90, 180, 270])).toEqual([
    '1 right, 0 down',
    '0 right, -1 down',
    '-1 right, 0 down',
    '0 right, 1 down',
  ]);
});

/** The pointer's colour as it points to each of two kinds of power-up, and those kinds' own colours, as the page writes them. */
const pointerAndPowerUpColours = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee,
      w = k.world!,
      kinds = w.game.powerUps.kinds.slice(0, 2),
      el = document.getElementById('power-up-pointer')!,
      probe = document.createElement('i');
    Object.assign(k.renderer.view, { x: 0, y: 0, h: 700 });
    return [
      kinds.map((what) => {
        w.powerUps[0] = { x: 1340, y: 0, r: 10, what } as (typeof w.powerUps)[0];
        k.hud.updatePointers();
        return el.style.color;
      }),
      kinds.map(({ color }) => {
        probe.style.color = color;
        return probe.style.color;
      }),
    ];
  });

test('a pointer has the colour of the power-up that it points to', async ({ page }) => {
  await still(page);
  const [pointers, kinds] = await pointerAndPowerUpColours(page);
  expect(pointers).toEqual(kinds);
});

test('a ship to protect is pointed to while it is out of view', async ({ page }) => {
  await still(page);
  await protecting(page, 1200, false);
  await expect(page.locator('#ward-pointer')).toBeVisible();
  await expect(page.locator('#ward-pointer')).toHaveText('Ship to protect➤');
  await protecting(page, 1200, true);
  await expect(page.locator('#ward-pointer')).toBeHidden();
});

test('the arrow of a rock out of view points the way that the rock flies', async ({ page }) => {
  await still(page);
  const out = await protecting(page, 600, true);
  const turn = await page
    .locator('#rock-marks > :not([hidden]) span')
    .first()
    .evaluate((el) => {
      const m = new DOMMatrix(el.style.transform.replace(/translate\([^)]*\)/, ''));
      return [m.a, m.b];
    });
  expect(turn[0]).toBeCloseTo(-Math.cos(out), 1);
  expect(turn[1]).toBeCloseTo(Math.sin(out), 1); // (down on the page is less in the arena)
});

test('on a phone with a notch the marks of rocks are placed by all of the glass, as the rocks are', async ({
  page,
}) => {
  await safeAreaInsets(page, { left: 62, right: 62 });
  await still(page);
  await protecting(page, 600, true);
  expect(await sidesOf(page.locator('#rock-marks'))).toEqual([0, 0]);
});

test('the mark of a rock gets redder as the rock comes closer', async ({ page }) => {
  await still(page);
  const green = async (away: number) => {
    await protecting(page, away, true);
    return page
      .locator('#rock-marks > :not([hidden])')
      .first()
      .evaluate((el) => Number(el.style.color.match(/\d+/g)![1]));
  };
  expect(await green(300)).toBeLessThan(await green(900));
});

/**
 * The first ship has 9 energy, and 4 as the screen shows it, as a guest's does, which plays ahead of the host
 * (src/online/foresight.ts): how much the bar is filled with.
 */
const energyFilledWhenAhead = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee,
      w = k.world!,
      [s, ...rest] = w.ships;
    s.energy = 9;
    Object.defineProperty(k, 'shown', {
      configurable: true,
      value: Object.create(w, { ships: { value: [Object.create(s, { energy: { value: 4 } }), ...rest] } }),
    });
    k.hud.update();
    return (
      (parseFloat(document.querySelector<HTMLElement>('#hud .p0 .energy .fill')!.style.width) / 100) * s.cfg.energy.max
    );
  });

test('the energy bar shows what the player has used, before the host has said so', async ({ page }) => {
  await still(page);
  expect(await energyFilledWhenAhead(page)).toBeCloseTo(4, 2);
  await expect(page.locator('#hud .p0 .energy .label')).toHaveText('Energy 4');
});

/** Where the words of player 2's energy bar start, with each of these amounts of energy. */
const energyWordsStart = (page: Page, amounts: number[]) =>
  page.evaluate(
    (amounts) =>
      amounts.map((energy) => {
        const k = window.starMelee;
        k.world!.ships[1].energy = energy;
        k.hud.update();
        return document.querySelector('#hud .p1 .energy .label')!.getBoundingClientRect().left;
      }),
    amounts,
  );

test('the words of an energy bar stay in place while the number changes', async ({ page }) => {
  await still(page);
  const lefts = await energyWordsStart(page, [20, 19, 14, 11, 10]);
  expect(new Set(lefts).size, String(lefts)).toBe(1);
});

/** With a power-up at work on the first ship: the colour of its line on the HUD, and the power-up's own. */
const boostLineColours = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee,
      w = k.world!,
      what = w.game.powerUps.kinds[1],
      probe = document.createElement('i');
    w.ships[0].boost = { what, t: 3, duration: 6 };
    k.hud.update();
    probe.style.color = what.color;
    return [document.querySelector<HTMLElement>('#hud .p0 .boost')!.style.color, probe.style.color];
  });

test('the line of a power-up at work has its colour', async ({ page }) => {
  await still(page);
  const [line, color] = await boostLineColours(page);
  expect(line).toBe(color);
});

/** Draw a frame with the first ship at this place on the screen and the other in the middle, and say which boxes are faded. */
const fadedWithFirstShipAt = (page: Page, x: number, y: number, cloak = 0) =>
  page.evaluate(
    ([x, y, cloak]) => {
      const k = window.starMelee,
        [s, other] = k.world!.ships,
        view = { x: 0, y: 0, h: 700 },
        scale = view.h / innerHeight;
      Object.assign(s, { x: (x - innerWidth / 2) * scale, y: (innerHeight / 2 - y) * scale, cloak });
      Object.assign(other, { x: 0, y: -150 });
      k.render();
      k.setRendering(true); // (a box fades by where the ships are drawn)
      k.tick(0);
      k.setRendering(false);
      Object.assign(k.renderer.view, view);
      k.hud.update();
      return [...document.querySelectorAll('#hud [data-panel]')].map((p) => p.hasAttribute('data-behind'));
    },
    [x, y, cloak] as const,
  );

test("a player's box fades while a ship is behind it", async ({ page }) => {
  await still(page);
  expect(await fadedWithFirstShipAt(page, 100, 40)).toEqual([true, false]);
  expect(await fadedWithFirstShipAt(page, 400, 300)).toEqual([false, false]);
});

test('a cloaked ship does not give itself away by fading a box, with two at the keyboard', async ({ page }) => {
  await still(page);
  expect(await fadedWithFirstShipAt(page, 100, 40, 5)).toEqual([false, false]);
});

test('the only player at the screen sees a box fade over their own cloaked ship', async ({ page }) => {
  await still(page, [true, false]);
  expect(await fadedWithFirstShipAt(page, 100, 40, 5)).toEqual([true, false]);
});

/** Is the first ship's crew bar marked low, with its full crew, with one left, and once it is lost? */
const crewMarkedLow = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee,
      [s] = k.world!.ships;
    return [
      [s.cfg.crew, true],
      [1, true],
      [0, false],
    ].map(([crew, alive]) => {
      Object.assign(s, { crew, alive });
      k.hud.update();
      return document.querySelector('#hud .p0 .crew')!.hasAttribute('data-low');
    });
  });

test('the crew bar is marked low for a ship that is nearly lost, and not once it is', async ({ page }) => {
  await still(page);
  expect(await crewMarkedLow(page)).toEqual([false, true, false]);
});

/**
 * Give the ship of this box this share of its crew, then look `ms` into the bar's movement: how much of it, 0 to 1, the fill
 * and the pale part take up, and how far the pale part is from the fill's end of the bar.
 */
const crewBar = (page: Page, player: number, share: number, ms: number) =>
  page.evaluate(
    ([player, share, ms]) => {
      const k = window.starMelee,
        s = k.world!.ships[player],
        bar = document.querySelector(`#hud .p${player} .crew`)!;
      s.crew = Math.round(s.cfg.crew * share);
      k.hud.update();
      const [whole, fill, lost] = [bar, bar.querySelector('.fill')!, bar.querySelector('.lost')!].map((el) => {
        el.getAnimations().forEach((a) => {
          a.pause();
          a.currentTime = ms;
        });
        return el.getBoundingClientRect();
      });
      const off = player ? whole.right - lost.right : lost.left - whole.left;
      return [fill.width / whole.width, lost.width / whole.width, off].map((n) => Math.round(n * 10) / 10);
    },
    [player, share, ms] as const,
  );

for (const [player, side] of [
  [0, 'left'],
  [1, 'right'],
] as const) {
  test(`the crew that a hit took stay on the ${side} bar, pale, for a moment`, async ({ page }) => {
    await still(page);
    await crewBar(page, player, 1, 0);
    expect(await crewBar(page, player, 0.5, 300)).toEqual([0.5, 1, 0]);
  });
}

/** A fight of this many ships is on: a duel, or a melee. */
async function startFightOf(page: Page, count: number) {
  await page.evaluate(() => {
    const k = window.starMelee;
    k.setRendering(false);
    k.startMatch({ ships: ['red_marlin', 'bastion_carrier'], humans: [true, true], seed: 5 });
  });
  if (count > 2) await startCrowd(page, count);
  await tick(page);
}

/** This player's ship is frozen for 2.5 s, and a frame goes by. */
const freeze = (page: Page, player: number) =>
  page.evaluate((player) => {
    const k = window.starMelee;
    k.world!.ships[player].status.freeze = 2.5;
    k.tick(1 / 60);
  }, player);

/** From here on a ship is drawn at this spot of the screen, or with none no ship anywhere. */
const drawShipAt = (page: Page, spot?: { x: number; y: number }) =>
  page.evaluate((spot) => {
    const k = window.starMelee;
    k.renderer.shipSpots = () => (spot ? [{ ...spot, r: 1 }] : []);
    k.tick(1 / 60);
  }, spot);

type Box = NonNullable<Awaited<ReturnType<Locator['boundingBox']>>>;

function expectInside(label: Box, box: Box): void {
  expect(label.y + label.height, 'inside the box').toBeLessThanOrEqual(box.y + box.height);
  expect(label.x).toBeGreaterThanOrEqual(box.x);
  expect(label.x + label.width).toBeLessThanOrEqual(box.x + box.width);
}

/** The status stands under this player's box, at its side, and is part of it: a ship behind it fades both. */
async function expectUnder(page: Page, panel: Locator, player: number): Promise<void> {
  const box = (await panel.boundingBox())!,
    label = (await panel.locator('.status').boundingBox())!;
  expect(label.y, 'under the box').toBeGreaterThanOrEqual(box.y + box.height);
  const edge = player ? box.x + box.width - label.x - label.width : label.x - box.x;
  expect(Math.abs(edge), 'at the side the box is on').toBeLessThan(4);
  // A ship behind the words alone fades the box, and they with it.
  await drawShipAt(page, { x: label.x + label.width / 2, y: label.y + label.height - 2 });
  await expect(panel).toHaveAttribute('data-behind');
  await drawShipAt(page);
}

test('the status a ship is under is said by its box, which keeps its size: under it in a duel, over its name in a melee', async ({
  page,
}) => {
  await openGame(page);
  for (const count of [2, 4]) {
    await startFightOf(page, count);
    // (The second ship's box is on the right, mirrored.)
    for (const player of [0, 1]) {
      const box = page.locator(`#hud .p${player}`),
        status = box.locator('.status');
      await expect(status).toBeHidden();
      const before = (await box.boundingBox())!;
      await freeze(page, player);
      await expect(status).toHaveText('Frozen 3');
      await expect(status).toHaveCSS('color', 'rgb(191, 232, 255)');
      const after = (await box.boundingBox())!,
        label = (await status.boundingBox())!;
      expect(after, 'the box is as it was').toEqual(before);
      if (count > 2) expectInside(label, before);
      else await expectUnder(page, box, player);
    }
  }
});
