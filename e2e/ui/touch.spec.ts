// Touch controls (src/ui/touch-ui.tsx): the aiming stick and ability buttons drive the player's ship, and what else a finger presses or a phone
// shows in a fight, on its pause screen and with its result.
import {
  test,
  expect,
  destroy,
  frames,
  gameState,
  middleOf,
  noPixels,
  openGame,
  setTouchUi,
  spill,
  startDuel,
  startMatch,
  stopDrawing,
  tick,
  togglePause,
  WELL_EQUIPPED,
} from '../support/fixtures.ts';
import { fingersOn } from '../support/fingers.ts';
import type { Locator, Page } from '@playwright/test';
import { held } from './touch.set-up.ts';
import { OURS } from '../../src/sim/world/sides.ts';
import type { PlayerNumber } from '../../src/config/players.ts';

// A phone held sideways.
test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });

const firstShip = (page: Page) =>
  page.evaluate(() => {
    const { alive, energy, cfg } = window.starMelee.world!.ships[0];
    return { alive, energy, type: cfg.id };
  });

/** How many ticks the first ship takes to turn half a circle, the farthest it ever has to, and two to spare. */
const ticksForHalfATurn = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee;
    return Math.ceil(180 / (k.world!.ships[0].cfg.turnRate * k.world!.dt)) + 2;
  });

/** Where the stick points player 1's ship, or null. */
const stickAim = (page: Page) => page.evaluate(() => window.starMelee.keys.touch[0]?.aim ?? null);

test('the stick turns the ship to where it points and thrusts when pushed far; buttons fire', async ({ page }) => {
  await openGame(page);
  // A fixed fight (ships, arena and AI all from the seed), so eight seconds of flying ends the same way every run.
  await startDuel(page);
  await expect(page.locator('#touch-controls')).toBeVisible();
  // Ticks for this ship to turn half a circle, the farthest it ever has to.
  const halfTurn = await ticksForHalfATurn(page);

  const fingers = await fingersOn(page);
  const box = (await page.locator('#touch-stick').boundingBox())!;
  const o = { x: box.x + 150, y: box.y + box.height - 120 };
  /** This far from where the thumb comes down. */
  const off = (dx: number, dy: number) => ({ x: o.x + dx, y: o.y + dy });
  /** The ship has turned to where the stick points: what else it is doing. (Game.touchAim, unit-tested with steerToward.) */
  const facingTheStick = async () => {
    await tick(page, halfTurn);
    const a = await page.evaluate(() => ({
      ...window.starMelee.touchAim(0 as PlayerNumber)!,
      input: window.starMelee.humanInput(0 as PlayerNumber),
    }));
    expect(Math.abs(a.off)).toBeLessThanOrEqual(a.step / 2 + 1e-9);
    return a.input;
  };

  const thumb = await fingers.down(off(0, 0));
  await thumb.moveTo(off(-30, 0)); // left, inside the inner ring: aim only
  // Wait for the move itself (it lands with the next frame): until then the thumb rests in the dead zone.
  await expect.poll(async () => Math.abs((await stickAim(page)) ?? 0)).toBeCloseTo(Math.PI); // ±π: straight left
  expect(await held(page)).toMatchObject({ thrust: false });
  expect(await facingTheStick()).toMatchObject({ left: false, right: false, thrust: false }); // holding still

  await thumb.moveTo(off(0, -70)); // up, past the inner ring: aim and thrust
  await expect.poll(() => held(page)).toMatchObject({ thrust: true });
  await expect(page.locator('#touch-stick .knob.thrusting')).toBeVisible();
  await facingTheStick();

  // A second thumb fires while the first keeps turning.
  await fingers.down('#touch-primary');
  await expect.poll(() => held(page)).toMatchObject({ thrust: true, primary: true, secondary: false });
  const before = await firstShip(page);
  expect(before.alive).toBe(true);
  await tick(page, 5);
  expect((await firstShip(page)).energy).toBeLessThan(before.energy); // it fired

  await fingers.liftAll();
  await expect
    .poll(() => held(page))
    .toEqual({ thrust: false, left: false, right: false, primary: false, secondary: false });
  expect(await stickAim(page)).toBeNull();

  // The pause button pauses, and the controls get out of the way.
  await page.locator('#touch-pause').tap();
  await expect(page.locator('#pause')).toBeVisible();
  await expect(page.locator('#touch-controls')).toBeHidden();
  await page.locator('#btn-resume').tap();
  await expect(page.locator('#touch-controls')).toBeVisible();

  // Pressing a key goes back to the keyboard.
  await page.keyboard.press('KeyW');
  await expect(page.locator('#touch-controls')).toBeHidden();
});

/** Move the resting stick to above where the stick can be used, and give a height that is on it there. */
const moveRestingStickAbove = (page: Page) =>
  page.evaluate(() => {
    const rest = document.querySelector<HTMLElement>('#touch-rest')!,
      area = document.querySelector('#touch-stick')!.getBoundingClientRect();
    rest.style.translate = '';
    rest.style.translate = `0 ${area.top - 50 - rest.getBoundingClientRect().top}px`; // (as it moves from under a ship, HudUpdates.updateTouch)
    return area.top - 40;
  });

test('a thumb on the resting stick steers, also when that has moved to above where the stick can be used', async ({
  page,
}) => {
  await openGame(page);
  await startDuel(page);
  const above = await moveRestingStickAbove(page);
  const fingers = await fingersOn(page),
    { x } = await middleOf(page.locator('#touch-rest > div'));
  const thumb = await fingers.down({ x, y: above });
  await thumb.moveTo({ x: x + 70, y: above });
  await expect.poll(() => held(page)).toMatchObject({ thrust: true });
  await thumb.lift();
});

test("the special button holds the ship's special for as long as it is pressed", async ({ page }) => {
  await openGame(page);
  await startDuel(page);
  const special = await page.evaluate(() => window.starMelee.config.ships[0].secondary!.name!);
  await expect(page.locator('#touch-secondary')).toHaveText(special);
  const fingers = await fingersOn(page);
  const { energy: before } = await firstShip(page);
  const thumb = await fingers.down('#touch-secondary');
  await expect.poll(() => held(page)).toMatchObject({ primary: false, secondary: true });
  await tick(page, 5);
  expect((await firstShip(page)).energy).toBeLessThan(before); // it was used
  await thumb.lift();
  await expect.poll(() => held(page)).toMatchObject({ primary: false, secondary: false });
});

/** How far the corners of a button's lines of text are from its middle, at most, and how far the inside of its ring is. */
const reachOfWords = (button: Locator) =>
  button.evaluate((el) => {
    const box = el.getBoundingClientRect(),
      text = document.createRange();
    text.selectNodeContents(el);
    const corners = [...text.getClientRects()].flatMap((r) =>
      [r.left, r.right].flatMap((x) =>
        [r.top, r.bottom].map((y) => Math.hypot(x - box.x - box.width / 2, y - box.y - box.height / 2)),
      ),
    );
    return { reach: Math.max(...corners), inside: el.clientWidth / 2 };
  });

test('the longest word on a fire button stays inside its ring', async ({ page }) => {
  // (A player's own name: the game's words are all shorter.)
  await openGame(page, {
    tweaks: { 'config/ships/golden_improbability.json': { secondary: { name: 'Unpredictable Engine' } } },
  });
  await startMatch(page, { ships: ['golden_improbability', 'red_marlin'], humans: [true, false], seed: 7 });
  const button = page.locator('#touch-secondary');
  await expect(button).toHaveText('Unpredictable Engine');
  const { reach, inside } = await reachOfWords(button);
  expect(reach).toBeLessThanOrEqual(inside);
});

test('on the practice range a tap changes ships with a thumb on the stick', async ({ page }) => {
  await page.setViewportSize({ width: 568, height: 320 }); // (now: a tap makes the page full screen, which has its own size)
  await openGame(page);
  await page.evaluate(() => window.starMelee.setTarget());
  await startMatch(page);
  await tick(page);
  const flown = async () => (await firstShip(page)).type,
    first = await flown();
  const fingers = await fingersOn(page);
  await fingers.down({ x: 100, y: 230 }); // on the stick
  await fingers.tap('#btn-ship-next');
  await expect.poll(flown).not.toBe(first);
  await fingers.liftAll();
});

/** A fight against the flagship (three ships a side), or a duel, with the longest names there are. */
const fightWithLongestNames = (page: Page, { duel = false } = {}) =>
  page.evaluate(
    ({ duel, mods }) => {
      const g = window.starMelee;
      if (g.state !== 'menu') g.quitMatch();
      g.setMode('campaign');
      window.setOut(7);
      const c = g.campaign.run!,
        long = [...g.config.ships].sort((a, b) => b.name.length - a.name.length)[0];
      const fillTheFleetAndTheArk = () => {
        c.state.fleet = Array.from({ length: 4 }, () => ({ ...c.state.fleet[0], id: long.id }));
        c.state.ark = { ...c.state.flagship };
        c.state.escorts.length = 2;
        c.state.mods = mods;
      };
      /** One ship a side of the fight that is on, with its way out and its help. */
      const makeItADuel = () => {
        const {
          campaign: { help },
          world,
        } = g;
        g.newWorld([{ ship: long, human: true }, { ship: long }], 5, { wayOut: world!.wayOut, help: g.setup!.help });
        g.campaign.help = help;
      };
      fillTheFleetAndTheArk();
      g.campaign.onMap((x) => x.attackFlagship());
      if (duel) makeItADuel();
      g.startsIn = 0;
      for (const s of g.world!.ships) s.invuln = 999;
      g.tick(1 / 60);
      g.toast('A note from the menu that is still up as the fight begins', 60_000);
    },
    { duel, mods: WELL_EQUIPPED },
  );

/** The ark's buttons that lie over something or reach past the top row's two lines, and how many there are. */
async function arkButtons(page: Page) {
  const { onTheButtons, ...found } = await page.evaluate(() => {
    const box = (el: Element) => el.getBoundingClientRect(),
      buttons = [...document.querySelectorAll('#ark-bar button')],
      others = [...document.querySelectorAll('#hud [data-keep-clear], #touch-pause, #toast')];
    return {
      onTheButtons:
        !document.querySelector('#ark-bar')!.matches('[data-keep-clear]') &&
        buttons.every((b) => b.matches('[data-keep-clear]')),
      count: buttons.length,
      pause: others.length > 2 && !!document.querySelector('#touch-pause'),
      lowest: Math.max(...buttons.map((b) => box(b).bottom)),
      covered: buttons.flatMap((b) =>
        [...others, ...buttons]
          .filter((o) => o !== b && window.overlapping(box(o), box(b)))
          .map((o) => `${b.id} and ${o.id || o.className.slice(0, 12)}`),
      ),
    };
  });
  expect(onTheButtons, 'the pointers at the edge keep clear of the buttons, not of the room between them').toBe(true);
  return found;
}

/** What a finger would hit now, here and there along where the top of this box was. */
const idsAlong = (page: Page, { x, y, width }: { x: number; y: number; width: number }) =>
  page.evaluate(
    ([x, y, width]) => [0.1, 0.5, 0.9].map((part) => document.elementFromPoint(x + width * part, y + 16)?.id),
    [x, y, width],
  );

/** As a mod might: the repair crate has a longer name. */
const renameRepairCrate = (page: Page, name: string) =>
  page.evaluate((name) => {
    const g = window.starMelee,
      help = g.setup!.help!;
    Object.assign(g.setup!, { help: { ...help, crate: { ...help.crate, name } } });
    g.render();
  }, name);

/** Is a name in the first player's box cut short? */
const nameIsCut = (page: Page) =>
  page.evaluate(() => {
    const el = document.querySelector('#hud .p0 .truncate')!;
    return el.scrollWidth > el.clientWidth;
  });

/** Ours are lost, which the flagship's shield can't put off. */
const loseOurShips = (page: Page) =>
  page.evaluate((ours) => {
    const w = window.starMelee.world!;
    for (const s of w.ships)
      if (s.side === ours) {
        s.invuln = 0;
        w.damageShip(s, 9999);
      }
  }, OURS);

const endTheCountdown = (page: Page) =>
  page.evaluate(() => {
    window.starMelee.startsIn = 0;
  });

test("in a fight of the campaign the ark's buttons are at the top edge, beside the pause button and clear of the ships' boxes", async ({
  page,
}) => {
  await noPixels(page);
  await page.addInitScript(() => {
    Element.prototype.requestFullscreen = () => Promise.resolve();
  }); // (a window that fills the screen can't be given another size)
  await openGame(page);
  for (const duel of [false, true]) {
    await fightWithLongestNames(page, { duel });
    const at = `${duel ? 'duel' : 'three a side'} at 844x390`,
      shut = await arkButtons(page);
    expect({ ...shut, lowest: 0 }, at).toEqual({ count: 2, pause: true, lowest: 0, covered: [] });
    expect(shut.lowest, `${at}: in the top row`).toBeLessThan(55);
    const call = (await page.locator('#btn-ark').boundingBox())!;
    await page.getByRole('button', { name: 'Call the ark' }).tap();
    expect(await idsAlong(page, call), `${at}: a second tap calls nothing`).toEqual(['btn-ark', 'btn-ark', 'btn-ark']);
    const open = await arkButtons(page);
    expect({ ...open, lowest: 0 }, `${at}, asked`).toEqual({ count: 4, pause: true, lowest: 0, covered: [] });
    expect(open.lowest, `${at}: one row`).toBeLessThan(55);
    await page.getByRole('button', { name: 'Not now' }).tap();
  }
  await page.setViewportSize({ width: 568, height: 320 });
  // Short on a phone, whole for a screen reader and on a tablet. The pause button between them can still be tapped.
  await fightWithLongestNames(page);
  await page.evaluate(() => window.starMelee.campaign.retreat());
  await page.getByRole('button', { name: 'Call the ark' }).tap();
  const reserve = page.getByRole('button', { name: 'Reserve stays home' });
  expect(await reserve.innerText()).toBe('Reserve stays');
  expect((await arkButtons(page)).covered).toEqual([]);
  await page.setViewportSize({ width: 1024, height: 768 });
  expect(await reserve.innerText()).toBe('Reserve stays home');
  await page.setViewportSize({ width: 568, height: 320 });
  await renameRepairCrate(page, 'Emergency repair drones');
  expect((await arkButtons(page)).covered, 'a longer name from the config is cut').toEqual([]);
  expect(await nameIsCut(page), 'a long name makes room for the buttons').toBe(true);
  await page.locator('#touch-pause').tap();
  await expect(page.locator('#pause')).toBeVisible();
  await togglePause(page);
  await endTheCountdown(page);
  await loseOurShips(page);
  await tick(page, 600);
  expect(await page.evaluate(() => window.starMelee.overlay)).toBe('over');
  expect(await nameIsCut(page), 'but not once they are gone').toBe(false);
});

/** Listen, from before a finger lifts, for this button to have handled the next that does. */
async function listenForLift(page: Page, button: string) {
  // (The braces keep evaluate from waiting for the promise itself.)
  await page.evaluate((button) => {
    (window as { lifted?: Promise<void> }).lifted = new Promise((done) =>
      document.querySelector(button)!.addEventListener('pointerup', () => setTimeout(done, 0), { once: true }),
    );
  }, button);
  return () => page.evaluate(() => (window as { lifted?: Promise<void> }).lifted);
}

test('an ability button stays held until the last finger on it lifts', async ({ page }) => {
  await openGame(page);
  await startDuel(page);
  const fingers = await fingersOn(page),
    at = await middleOf(page.locator('#touch-primary'));
  const one = await fingers.down({ x: at.x - 15, y: at.y }),
    two = await fingers.down({ x: at.x + 15, y: at.y });
  await expect.poll(() => held(page)).toMatchObject({ primary: true });
  const lifted = await listenForLift(page, '#touch-primary');
  await two.lift();
  await lifted();
  expect(await held(page)).toMatchObject({ primary: true });
  await one.lift();
  await expect.poll(() => held(page)).toMatchObject({ primary: false });
});

/** A fight begins with a first ship whose second ability drains its energy for as long as it is held. */
const startWithADrainingSecondary = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee,
      ship = k.config.ships.find((s) => s.secondary?.type === 'channel')!;
    k.startMatch({ ships: [ship.id, k.config.ships[0].id], humans: [true, true], seed: 7 });
  });

/** The first ship has this much energy: 'primary' is just what its primary takes. A frame goes by. */
async function setEnergy(page: Page, pick: 'none' | 'primary' | 'full'): Promise<void> {
  await page.evaluate((pick) => {
    const s = window.starMelee.world!.ships[0];
    s.energy = { none: 0, primary: s.cfg.primary!.energyCost, full: s.cfg.energy.max }[pick];
  }, pick);
  await tick(page);
}

/** The first ship has energy for so many seconds of its draining secondary. A frame goes by. */
async function drainSecondaryTo(page: Page, seconds: number): Promise<void> {
  await page.evaluate((seconds) => {
    const s = window.starMelee.world!.ships[0],
      ab = s.cfg.secondary!;
    if (ab.type === 'channel') s.energy = ab.drainPerSecond * seconds;
  }, seconds);
  await tick(page);
}

test('an ability button is dimmed while there is not the energy for it', async ({ page }) => {
  await openGame(page);
  await startDuel(page, { humans: [true, true], frames: 0 });
  const primary = page.locator('#touch-primary'),
    secondary = page.locator('#touch-secondary');
  await setEnergy(page, 'full');
  await expect(primary).toHaveCSS('opacity', '1');
  await expect(secondary).toHaveCSS('opacity', '1');
  await setEnergy(page, 'primary'); // enough for the cheaper one only
  await expect(primary).toHaveCSS('opacity', '1');
  await expect(secondary).toHaveCSS('opacity', '0.35');
  await setEnergy(page, 'none');
  await expect(primary).toHaveCSS('opacity', '0.35');

  // Pressing it redraws the button: it stays dim. With the energy back it lights up.
  const fingers = await fingersOn(page);
  const thumb = await fingers.down('#touch-primary');
  await expect(primary).toHaveClass(/held/);
  await expect(primary).toHaveCSS('opacity', '0.35');
  await thumb.lift();
  await setEnergy(page, 'full');
  await expect(primary).toHaveCSS('opacity', '1');

  // One that drains as it is held isn't dimmed for running on its last drops, only once it has cut out.
  await startWithADrainingSecondary(page);
  await tick(page);
  await fingers.down('#touch-secondary');
  await expect.poll(() => held(page)).toMatchObject({ secondary: true });
  await drainSecondaryTo(page, 0.1);
  await expect(secondary).toHaveCSS('opacity', '1');
  await drainSecondaryTo(page, 0);
  await expect(secondary).toHaveCSS('opacity', '0.35');
});

/** A fight whose first ship has the second's ability with two modes, on a hull that does not show which it is in. */
const startWithHiddenModes = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee,
      { ships } = k.config;
    k.setRendering(false);
    k.startMatch({ ships: ['talon_interceptor', 'variable_kestrel'], humans: [true, false], seed: 5 });
    const [s] = k.world!.ships;
    s.cfg = { ...s.cfg, secondary: ships.find(({ id }) => id === 'variable_kestrel')!.secondary };
    k.hud.update();
  });

test('the button of an ability with two modes that the hull does not show says which one it is in', async ({
  page,
}) => {
  await openGame(page);
  await startWithHiddenModes(page);
  await expect(page.locator('#touch-secondary')).toHaveText('Fighter');
});

/** Move the camera so that ship `i` is drawn at this point of the screen, the other far from it. */
const showShipAt = (page: Page, x: number, y: number, i = 0) =>
  page.evaluate(
    ([x, y, i]) => {
      const k = window.starMelee,
        view = k.renderer.view,
        s = k.world!.ships[i],
        scale = innerHeight / view.h;
      Object.assign(k.world!.ships[1 - i], { x: s.x + k.world!.arena.width / 2, y: s.y });
      Object.assign(view, { x: s.x - (x - innerWidth / 2) / scale, y: s.y + (y - innerHeight / 2) / scale });
      k.tick(0); // drawn there, with no time passing
    },
    [x, y, i],
  );

/** Where the resting stick belongs: it may have moved already, as your ship starts there. */
const restingPlace = (rest: Locator) =>
  rest.evaluate((el: HTMLElement) => {
    const area = el.offsetParent!.getBoundingClientRect();
    return { x: area.left + el.offsetLeft + el.offsetWidth / 2, y: area.top + el.offsetTop + el.offsetHeight / 2 };
  });

/** Put something that says others keep clear of it, such as the ping, over the upper half of this box. */
const putInTheWay = (page: Page, box: { x: number; y: number; width: number; height: number }) =>
  page.evaluate(({ x, y, width, height }) => {
    const ping = Object.assign(document.createElement('div'), { id: 'in-the-way' });
    ping.dataset.keepClear = '';
    Object.assign(ping.style, {
      position: 'fixed',
      left: `${x}px`,
      top: `${y}px`,
      width: `${width}px`,
      height: `${height / 2}px`,
    });
    document.body.append(ping);
    window.starMelee.hud.update();
  }, box);

/** From here on, note how see-through the resting stick is as it first appears anew, and give that once asked. */
async function noteFirstOpacity(page: Page) {
  await page.evaluate(() => {
    new MutationObserver(() => {
      const el = document.querySelector('#touch-rest');
      if (el) (window as unknown as { __first: string }).__first ??= getComputedStyle(el).opacity;
    }).observe(document.querySelector('#touch-stick')!, { childList: true });
  });
  return () => page.evaluate(() => (window as unknown as { __first: string }).__first);
}

const cloak = (page: Page, i: number) =>
  page.evaluate((i) => {
    window.starMelee.world!.ships[i].cloak = 5;
    window.starMelee.hud.update();
  }, i);

test('the resting stick moves from under a ship, and once it has been used hides there instead', async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  await startDuel(page, { humans: [true, true], frames: 0 });
  await frames(page, 1); // drawn once, for the ships' views
  const rest = page.locator('#touch-rest');
  const at = await restingPlace(rest);
  // Before a thumb has been on the stick, the hint moves out from under your own ship.
  await showShipAt(page, at.x, at.y);
  await expect(rest).toHaveCSS('opacity', '0.6');
  const moved = (await rest.boundingBox())!;
  expect(moved.y + moved.height).toBeLessThan(at.y);
  await showShipAt(page, at.x, at.y - 10); // a ship that drifts doesn't push it along
  expect((await rest.boundingBox())!.y).toBe(moved.y);
  // Nor does it lie over what says that others keep clear of it.
  await putInTheWay(page, moved);
  const aside = (await rest.boundingBox())!;
  expect(aside.x >= moved.x + moved.width || aside.y >= moved.y + moved.height / 2).toBe(true);
  await page.evaluate(() => document.getElementById('in-the-way')!.remove());
  const fingers = await fingersOn(page);
  const first = await fingers.down(at);
  await expect(rest).toHaveCount(0);
  await first.lift();
  // From then on it is hidden there instead.
  await expect(rest).toHaveCSS('opacity', '0');
  // As the thumb lifts, the new ring is hidden from the start.
  const second = await fingers.down(at);
  await expect(rest).toHaveCount(0);
  const firstOpacity = await noteFirstOpacity(page);
  await second.lift();
  await expect(rest).toHaveCount(1);
  expect(await firstOpacity()).toBe('0');

  await cloak(page, 0); // your own, so nothing is given away
  await expect(rest).toHaveCSS('opacity', '0');
  await showShipAt(page, at.x + 250, 60);
  await expect(rest).toHaveCSS('opacity', '0.6');

  // The other ship hides it too, unless it is cloaked: the other player's at this screen as much as the computer's.
  await showShipAt(page, at.x, at.y, 1);
  await expect(rest).toHaveCSS('opacity', '0');
  await cloak(page, 1);
  await expect(rest).toHaveCSS('opacity', '0.6');
});

/** A melee of two teams of six is on, the first of them led by the ship with the longest name. */
const meleeWithLongestName = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee,
      ids = k.config.ships.map((s) => s.id);
    const longest = [...k.config.ships].sort((a, b) => b.name.length - a.name.length)[0].id;
    k.setRendering(false);
    k.setMode('melee');
    while (k.seating.crowd.length > 2) k.seating.removeSeat(2 as PlayerNumber);
    k.seating.crowd[0].team = [longest, ...ids.slice(0, 5)];
    k.seating.crowd[1].team = ids.slice(6, 12);
    k.startMatch({ seed: 1 });
    k.tick(1 / 60);
  });

/** As a mod might: every ship in the fight has a name of this length or more. */
const giveLongNames = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee;
    for (const s of k.world!.ships) s.cfg = { ...s.cfg, name: `The Long-Named Battlecruiser ${'x'.repeat(50)}` };
    k.render();
  });

test("on a phone the fight's panels are small", async ({ page }) => {
  await openGame(page);
  await meleeWithLongestName(page);
  for (const i of [0, 1]) {
    const box = (await page.locator(`#hud .p${i}`).boundingBox())!;
    expect(box.width).toBeLessThanOrEqual(185);
    expect(box.height).toBeLessThanOrEqual(45);
  }
  await expect(page.locator('#hud .energy .label').first()).toBeHidden();

  // A name from the config editor can be any length: it wraps short of the pause button.
  await page.setViewportSize({ width: 568, height: 320 });
  await giveLongNames(page);
  const pause = (await page.locator('#touch-pause').boundingBox())!;
  for (const [i, sel] of ['#hud .p0', '#hud .p1'].entries()) {
    const panel = page.locator(sel),
      { x, width } = (await panel.boundingBox())!;
    expect((await spill(panel)).across, sel).toBeLessThanOrEqual(0);
    if (i === 0) expect(x + width).toBeLessThanOrEqual(pause.x);
    else expect(x).toBeGreaterThanOrEqual(pause.x + pause.width);
  }

  // A tablet has the room for the full panels.
  await page.setViewportSize({ width: 1024, height: 768 });
  expect((await page.locator('#hud .p0').boundingBox())!.width).toBe(260);
  await expect(page.locator('#hud .energy .label').first()).toBeVisible();
  // By touch the names are on the fire buttons; for a keyboard they are on the panel, but not on a phone's.
  await expect(page.locator('#hud .ability')).toHaveCount(0);
  await setTouchUi(page, false);
  await expect(page.locator('#hud .ability').first()).toBeVisible();
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(page.locator('#hud .ability').first()).toBeHidden();
});

/** Count from here on how often a pause is asked for, and note what is clicked. Gives both once asked. */
async function countToggles(page: Page) {
  await page.evaluate(() => {
    const k = window.starMelee,
      w = window as unknown as { __toggles: number; __clicks: string[] };
    w.__toggles = 0;
    w.__clicks = [];
    const toggle = k.togglePause;
    k.togglePause = () => {
      w.__toggles++;
      toggle.call(k);
    };
    document.addEventListener('click', (e) => w.__clicks.push((e.target as Element).id), true);
  });
  return () =>
    page.evaluate(() => {
      const w = window as unknown as { __toggles: number; __clicks: string[] };
      return { toggles: w.__toggles, clicks: w.__clicks };
    });
}

/**
 * As online, where the fight goes on until both sides have paused: from here on, asking for a pause is counted, and nothing more.
 * Gives what undoes this.
 */
async function onlyCountToggles(page: Page) {
  await page.evaluate(() => {
    const k = window.starMelee,
      w = window as unknown as { __toggles: number; __toggle: () => void };
    w.__toggle = k.togglePause;
    k.togglePause = () => {
      w.__toggles++;
    };
  });
  return () =>
    page.evaluate(() => {
      window.starMelee.togglePause = (window as unknown as { __toggle: () => void }).__toggle;
    });
}

test('the pause button works while a thumb is on the stick or a button, and a tap on its own pauses once', async ({
  page,
}) => {
  await openGame(page);
  await startDuel(page);
  const seen = await countToggles(page);
  const fingers = await fingersOn(page);
  const state = () => gameState(page);

  for (const sel of ['#touch-stick', '#touch-primary']) {
    const thumb = await fingers.down(sel);
    await fingers.tap('#touch-pause'); // this finger lifts; the thumb stays
    await expect.poll(state, sel).toBe('paused');
    await thumb.lift();
    await togglePause(page);
    await expect(page.locator('#touch-pause')).toBeVisible();
  }

  // A finger that slides off the button before lifting has changed its mind.
  const pause = await middleOf(page.locator('#touch-pause'));
  const finger = await fingers.down(pause);
  await finger.moveTo({ x: pause.x, y: pause.y + 120 });
  await finger.lift();
  expect(await state()).toBe('playing');

  // One tap: paused once, and no click follows it onto the pause screen.
  const before = await seen();
  await page.locator('#touch-pause').tap();
  await expect.poll(state).toBe('paused');
  await page.waitForTimeout(400); // lint-ok sleep: a click after a tap comes within 300 ms
  expect(await state()).toBe('paused');
  expect(await seen()).toEqual({ toggles: before.toggles + 1, clicks: before.clicks });

  // Online the button stays up until both sides pause: no click may follow the tap there either, asking again.
  await togglePause(page);
  const toggleAgain = await onlyCountToggles(page);
  const asked = (await seen()).toggles;
  await page.locator('#touch-pause').tap();
  await expect.poll(async () => (await seen()).toggles).toBe(asked + 1);
  await page.waitForTimeout(400); // lint-ok sleep: as above
  expect(await seen()).toEqual({ toggles: asked + 1, clicks: before.clicks });
  await toggleAgain();
  await togglePause(page);

  // A click with no touch (a screen reader, a mouse) pauses too.
  await togglePause(page);
  await page.locator('#touch-pause').evaluate((el: HTMLElement) => el.click());
  expect(await state()).toBe('paused');
});

test('Resume and Quit can be tapped while a thumb still rests where the stick was, and a tap on its own counts once', async ({
  page,
}) => {
  await openGame(page);
  await stopDrawing(page);
  await startDuel(page, { frames: 0 });
  const seen = await countToggles(page);
  await tick(page);
  const fingers = await fingersOn(page);
  const state = () => gameState(page);
  const toggles = async () => (await seen()).toggles;
  const stick = await middleOf(page.locator('#touch-stick'));
  /** A thumb comes down where the stick is, and a second finger pauses: the thumb stays, and `sel` is on the pause screen. */
  const pauseUnderThumb = async (sel: string) => {
    const thumb = await fingers.down(stick);
    await fingers.tap('#touch-pause');
    await expect.poll(state).toBe('paused');
    return { thumb, button: await middleOf(page.locator(sel)) };
  };

  // A second finger that drags away, even back onto the button, is no tap.
  const { thumb, button: resume } = await pauseUnderThumb('#btn-resume');
  const dragging = await fingers.down(resume);
  await dragging.moveTo({ x: resume.x + 30, y: resume.y });
  await dragging.moveTo(resume);
  await dragging.lift();
  expect(await state()).toBe('paused');
  await thumb.lift();

  // The thumb may lift first: the browser sends no click for this finger even then.
  const first = await fingers.down(stick);
  const second = await fingers.down(resume);
  await first.lift();
  await second.lift();
  await expect.poll(state).toBe('playing');
  await togglePause(page);

  // Nor when another finger lands and lifts while this one is on the button: the browser drops its own tap then.
  const onButton = await fingers.down(resume);
  await fingers.tap(stick);
  await onButton.lift();
  await expect.poll(state).toBe('playing');
  await togglePause(page);

  const before = await toggles();
  const resting = await fingers.down(stick);
  await fingers.tap(resume);
  await expect.poll(state).toBe('playing');
  expect(await toggles()).toBe(before + 1);
  await resting.lift();

  const { thumb: under, button: quit } = await pauseUnderThumb('#btn-quit');
  await fingers.tap(quit);
  await expect.poll(state).toBe('menu');
  await under.lift();

  // With no other finger down it is the browser's click, once.
  await startDuel(page, { frames: 0 });
  await togglePause(page);
  const alone = await toggles();
  await page.locator('#btn-resume').tap();
  await expect.poll(state).toBe('playing');
  await page.waitForTimeout(400); // lint-ok sleep: a click after a tap comes within 300 ms
  expect(await toggles()).toBe(alone + 1);
});

/** Count the clicks from here on, and give their number once asked. */
async function countClicks(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __presses: number };
    w.__presses = 0;
    document.addEventListener('click', () => w.__presses++, true);
  });
  return () => page.evaluate(() => (window as unknown as { __presses: number }).__presses);
}

test('two fingers on one button are one press', async ({ page }) => {
  await openGame(page);
  await stopDrawing(page);
  await page.evaluate(() => window.starMelee.pickSides('free'));
  const button = page.locator('#players .player').first().getByTitle('Bigger budget');
  await button.scrollIntoViewIfNeeded();
  const presses = await countClicks(page);
  const at = await middleOf(button);
  const fingers = await fingersOn(page);
  // The second lifts first: the browser would have sent no click of its own for either.
  const one = await fingers.down({ x: at.x - 4, y: at.y }),
    two = await fingers.down({ x: at.x + 4, y: at.y });
  await two.lift();
  await one.lift();
  await page.waitForTimeout(400); // lint-ok sleep: as above
  expect(await presses()).toBe(1);
});

test('on the pause screen a tap on the speaker opens the volume slider, the only one there, and mutes nothing', async ({
  page,
}) => {
  await openGame(page);
  await stopDrawing(page);
  await startDuel(page, { ships: ['red_marlin', 'bastion_carrier'], seed: 1, frames: 0 });
  const speaker = page.locator('#sound-toggle'),
    slider = page.locator('#volume input');
  await page.touchscreen.tap(300, 200); // lets sound start
  await page.waitForFunction(() => window.starMelee.sound.ready);
  await togglePause(page);
  await expect(page.locator('#pause')).toBeVisible();
  await expect(page.locator('#pause input[type=range]')).toHaveCount(0);
  await expect(slider).toBeHidden();
  await speaker.tap();
  await expect(slider).toBeVisible();
  expect(await page.evaluate(() => window.starMelee.sound.muted)).toBe(false);
});

/** A fight against the flagship, with three repair crates aboard the ark, which has just been asked for help. */
const fightWithRepairCrates = (page: Page) =>
  page.evaluate(() => {
    const g = window.starMelee;
    g.setMode('campaign');
    window.setOut(7);
    const { state } = g.campaign.run!;
    Object.assign(state, { ark: { ...state.flagship }, mods: [{ id: 'crates', level: 3 }] });
    g.campaign.onMap((c) => c.attackFlagship());
    g.startsIn = 0;
    g.tick(1 / 60);
    g.campaign.askArk();
    g.render();
  });

/** How far the words of a button reach, cut off or not, and where the room for them ends. */
const wordsAndRoom = (button: Locator) =>
  button.evaluate((b) => {
    const text = document.createRange(),
      { paddingRight, borderRightWidth } = getComputedStyle(b);
    text.selectNodeContents(b);
    return {
      words: Math.max(...[...text.getClientRects()].map((r) => r.right)),
      end: b.getBoundingClientRect().right - parseFloat(paddingRight) - parseFloat(borderRightWidth),
    };
  });

test('on the narrowest phone the button for repair crates shows how many are left', async ({ page }) => {
  await noPixels(page);
  await page.setViewportSize({ width: 667, height: 311 });
  await openGame(page);
  await fightWithRepairCrates(page);
  const button = page.locator('#btn-help-crate');
  await expect(button).toHaveText('Repair crate ×2');
  const { words, end } = await wordsAndRoom(button);
  expect(words).toBeLessThan(end + 0.1); // (a hair for rounding)
});

/** Back on the menu, and to a melee between two teams, of one ship and of six. */
const pickUnevenTeams = (page: Page) =>
  page.evaluate(() => {
    const k = window.starMelee,
      ids = k.config.ships.map((s) => s.id);
    k.showMenu();
    k.setMode('melee');
    k.seating.setSides('teams');
    while (k.seating.crowd.length > 2) k.seating.removeSeat(2 as PlayerNumber);
    k.seating.fleets[0].team = ids.slice(0, 1);
    k.seating.fleets[1].team = ids.slice(1, 7);
  });

test("on a phone the running score stands beside the result, not over the buttons' room", async ({ page }) => {
  await openGame(page);
  await startDuel(page, { seed: 1, frames: 0 });
  await destroy(page, 1);
  const height = async (sel: string) => (await middleOf(page.locator(sel))).y;
  expect(Math.abs((await height('#tally')) - (await height('#over p:has-text("crew left")')))).toBeLessThan(4);

  // After a melee between two teams, whose lists take more room, Rematch is still in view on a small phone.
  await page.setViewportSize({ width: 667, height: 311 });
  await pickUnevenTeams(page);
  await startMatch(page, { seed: 1 });
  await destroy(page, 0);
  await expect(page.locator('#btn-rematch')).toBeInViewport({ ratio: 1 });
});
