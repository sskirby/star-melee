// The campaign's screens in a browser: the map that is drawn, its buttons, clicks and layout. (The flow and the words:
// test/campaign-screens.test.ts; its rules: test/campaign.test.ts.)
import { test, expect, hold, noPixels, openGame, waitForGame } from './fixtures.ts';
import { plainPictures } from './fakes/painter.ts';
import { hexAt, mapSize, placeOf } from '../src/campaign-map.ts';
import type { Page } from '@playwright/test';

const tick = (page: Page, n = 1) => page.evaluate((n) => { for (let i = 0; i < n; i++) window.kirbyMelee.tick(1 / 60); }, n);
/**
 * Stop the page's clock, `ms` later than it was, for the dates of its events too: long enough, unless told otherwise, that a click
 * is no longer the second of a double one, or too soon to be meant. It only goes on by this, so a slow machine changes nothing.
 */
const later = (page: Page, ms = 550) => page.evaluate((ms) => {
  const at = performance.now() + ms;
  performance.now = () => at;
  Object.defineProperty(Event.prototype, 'timeStamp', { configurable: true, get: () => at });
}, ms);
/** Where a hex is on the page. */
const spot = async (page: Page, h: { row: number; col: number }) => {
  const box = (await page.locator('#map').boundingBox())!, map = await page.evaluate(() => window.kirbyMelee.campaign.run!.rules.map);
  const { x, y } = placeOf(h, mapSize(map, box));
  return { x: box.x + x, y: box.y + y };
};

test('a campaign by mouse: set off, move over the map, build a ship, fly a battle and go on after a reload', async ({ page }) => {
  await noPixels(page);
  await openGame(page, { countdown: true });
  await page.getByRole('button', { name: 'Campaign' }).click();
  await expect(page.locator('#campaign-panel')).toContainText('A new campaign');
  await page.locator('#btn-fight').click();
  await page.evaluate(() => window.kirbyMelee.campaign.startNew(7)); // always the same galaxy
  await page.evaluate(() => { window.kirbyMelee.campaign.run!.state.refits = ['bay-2', 'bay-3', 'crates', 'guns', 'scramble']; });
  const ark = () => page.evaluate(() => window.kirbyMelee.campaign.run!.state.ark), start = await ark(), to = { row: start.row, col: start.col + 1 };

  const { x, y } = await spot(page, to);
  await page.mouse.click(x, y);
  // While the player picks a way for a probe, a double click moves nothing.
  await page.locator('#map-aim').click();
  await page.mouse.dblclick(x, y);
  expect(await ark()).toEqual(start);
  await page.locator('#map-aim-off').click();
  await page.locator('#map-move').click();
  expect(await ark()).toEqual(to);
  await page.waitForTimeout(550); // (sooner, it would be the second click of a double one)
  await page.locator('#map-end').click();
  // The button that was clicked doesn't take the Space that is meant for the map, and nothing scrolls by it: not the map either,
  // which Tab goes to where it is larger than its room.
  await page.evaluate(() => addEventListener('keydown', (e) => { document.title += ` ${e.code} ${e.defaultPrevented}`; }));
  await page.keyboard.press('Space');
  await page.locator('#map-room').evaluate((room) => { room.tabIndex = 0; room.focus(); });
  await page.keyboard.press('Space');
  await expect(page).toHaveTitle(/ Space true Space true$/);
  expect(await page.evaluate(() => window.kirbyMelee.campaign.run!.state.turn)).toBe(2);
  // A ship that turns up under the mouse after a click, as one that caught the ark, shows its card only once the mouse moves.
  const end = (await page.locator('#map-end').boundingBox())!, tip = page.locator('#ship-tip');
  await page.evaluate(({ x, y, width, height }) => {
    const ship = document.body.appendChild(document.createElement('div'));
    ship.dataset.tipShip = 'iron_swarm';
    ship.id = 'turned-up';
    ship.style.cssText = `position:fixed;z-index:99;left:${x}px;top:${y}px;width:${width}px;height:${height}px`;
    return new Promise((done) => setTimeout(done, 200)); // (time for the browser to say what the mouse is on now)
  }, end);
  await expect(tip).toHaveCount(0);
  await page.mouse.move(end.x + end.width / 2 + 3, end.y + end.height / 2);
  await expect(tip).toContainText('Iron Swarm');
  await page.evaluate(() => document.querySelector('#turned-up')!.remove());
  await page.mouse.move(5, 5);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.evaluate(() => { // Which docks move or light up, and from how far below. (With pictures at once: a ship without one doesn't fly.)
    const { animate } = Element.prototype, g = window.kirbyMelee, canvas = document.createElement('canvas'), url = canvas.toDataURL();
    Object.assign(g.portraits, { ship: () => ({ canvas, url }) });
    document.title = 'Moved:';
    Element.prototype.animate = function (frames, how) {
      const dock = this.closest('#docks li'), up = /translate\(.*px, (\d+)/.exec(String((frames as Keyframe[])[0].transform))?.[1];
      document.title += ` ${up ? `up ${up}` : 'lit'} ${[...document.querySelectorAll('#docks li')].indexOf(dock!)}`;
      return animate.call(this, frames, how);
    };
  });
  // A second player at the keyboard picks a ship too, and no button sticks out.
  await page.getByRole('button', { name: 'Two fly' }).click();
  const third = await page.evaluate(() => window.kirbyMelee.campaign.run!.state.fleet[2].id);
  const give = page.getByRole('button', { name: 'Player 2 flies this ship' }).nth(2);
  await give.click();
  expect(await page.evaluate(() => window.kirbyMelee.campaign.run!.state.fleet[1].id)).toBe(third);
  await page.waitForTimeout(550); // (or it would be the second click of a double one)
  await give.click(); // back again, as the two have swapped
  expect(await page.locator('#fleet li button, #who-flies button').evaluateAll((all) => all.filter((b) => b.getBoundingClientRect().right > (b.closest('li') ?? document.querySelector('#fleet li')!).getBoundingClientRect().right + 0.5).length)).toBe(0);
  await page.getByRole('button', { name: 'One flies' }).click();
  await page.locator('#map-build').click();
  const build = page.getByRole('button', { name: 'Build the Iron Swarm' });
  await build.dblclick(); // not enough
  expect(await page.evaluate(() => window.kirbyMelee.campaign.run!.state.fleet.length)).toBe(3);
  await build.focus(); // which the mouse takes away
  await hold(page, build);
  // It flies up from its row to the fourth of the six docks, which then lights up. Nothing flew as the list opened.
  await expect(page).toHaveTitle(/^Moved: up [1-9]\d+ 3 lit 3$/);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect(await page.evaluate(() => {
    const g = window.kirbyMelee, { fleet } = g.campaign.run!.state;
    document.title = 'Moved:';
    fleet.push({ id: 'iron_swarm', crew: 1 });
    g.render();
    fleet.pop();
    g.render();
    return document.title;
  }), 'no flight with reduced motion').toBe('Moved: lit 4');
  await expect(page.locator('#docks li')).toHaveCount(6);
  await expect(page.locator('#docks li[title]')).toHaveCount(4);
  // What Tab goes to clears the docks, also when a window of another width wraps them.
  const clears = () => page.evaluate(() => parseFloat(document.querySelector<HTMLElement>('#map-panel')!.style.scrollPaddingTop) - document.querySelector<HTMLElement>('#docks')!.offsetHeight);
  const { width, height } = page.viewportSize()!, tall = () => page.locator('#docks').evaluate((el) => el.clientHeight), rows = await tall();
  await page.evaluate(() => { const g = window.kirbyMelee; g.campaign.run!.rules.ark.docks += 4; g.render(); });
  await expect.poll(clears).toBe(4);
  expect(await tall()).toBeGreaterThan(rows);
  await page.setViewportSize({ width: 700, height });
  await expect.poll(tall).toBe(rows);
  await expect.poll(clears).toBe(4);
  await page.evaluate(() => { const g = window.kirbyMelee; g.campaign.run!.rules.ark.docks -= 4; g.render(); });
  await page.setViewportSize({ width, height });
  // No button moves from under the mouse when the ark runs out of people or metal, whatever font there is.
  for (const letterSpacing of ['', '1.5px']) expect(await page.evaluate((letterSpacing) => {
    document.body.style.letterSpacing = letterSpacing;
    const g = window.kirbyMelee, { state } = g.campaign.run!, { metal, crew, blueprints } = state;
    const tops = (has: { metal: number; crew: number }) => { Object.assign(state, has); g.render(); return [...document.querySelectorAll('[aria-label^="Build the"]')].map((b) => b.getBoundingClientRect().top); };
    state.blueprints = g.config.ships.map((s) => s.id);
    const before = tops({ metal: 500, crew: 500 }), after = [{ metal: 500, crew: 14 }, { metal: 40, crew: 5 }, { metal: 20, crew: 0 }, { metal: 0, crew: 0 }].map(tops);
    tops({ metal: 500, crew: 500 });
    // The docks stay in sight, and never over the button that Tab goes back to.
    const buttons = [...document.querySelectorAll<HTMLElement>('[aria-label^="Build the"]')], docks = document.querySelector('#docks')!, panel = document.querySelector('#map-panel')!;
    const hidden = buttons.reverse().filter((b) => { b.focus(); return b.getBoundingClientRect().top < docks.getBoundingClientRect().bottom; });
    panel.scrollTop = 9999;
    const away = docks.getBoundingClientRect().top - panel.getBoundingClientRect().top;
    panel.scrollTop = 0;
    state.blueprints = blueprints;
    tops({ metal, crew });
    document.body.style.letterSpacing = '';
    return { moved: after.map((now) => now.filter((top, i) => Math.abs(top - before[i]) > 1).length), hidden: hidden.length, inSight: Math.abs(away) < 20 };
  }, letterSpacing)).toEqual({ moved: [0, 0, 0, 0], hidden: 0, inSight: true });
  await page.locator('#map-build-done').click();
  await expect(page.locator('#fleet li')).toHaveCount(4);
  await page.locator('#fleet li').nth(1).getByRole('button', { name: 'Lead' }).click();
  await expect(page.locator('#fleet li').first()).toContainText('Chrome Raider');

  await page.evaluate(() => { const g = window.kirbyMelee; for (const f of g.campaign.run!.state.fleet.slice(0, 2)) f.crew -= 2; g.campaign.news = { metal: 5, crew: 0, blueprints: [], lost: [] }; g.render(); });
  const top = () => page.locator('#fleet li').first().evaluate((el) => el.getBoundingClientRect().top), before = await top();
  await page.getByRole('button', { name: 'Crew all +4' }).click();
  expect(await top(), 'the news above stays').toBe(before);
  expect(await page.evaluate(() => { const c = window.kirbyMelee.campaign.run!; return c.state.fleet.map((f) => c.shortOf(f)); })).toEqual([0, 0, 0, 0]);

  await page.evaluate(() => {
    const g = window.kirbyMelee, c = g.campaign.run!, { row, col } = c.state.places.filter((p) => c.kindOf(p).look === 'planet').sort((p, q) => q.col - p.col)[0]; // (far enough along for all its guards to fight at once)
    c.state.ark = { row, col };
    c.state.seen.push(row * c.rules.map.width + col);
    c.state.places = c.state.places.filter((p) => !c.kindOf(p).moves); // (nobody comes by)
    c.state.noticed = [];
    g.keys.clearPressed(); // (the Space of before)
    g.campaign.pointAt({ row, col });
  });
  // With the planet still to take, a click on "End turn" is not enough.
  const turn = () => page.evaluate(() => window.kirbyMelee.campaign.run!.state.turn), now = await turn();
  await page.locator('#map-end').click();
  await tick(page, 70);
  expect(await turn()).toBe(now);
  await hold(page, page.locator('#map-end'));
  expect(await turn()).toBe(now + 1);
  // So with the keyboard's focus on it, which it keeps when a press is enough and when it isn't any more: no Space gets past it to the map.
  const end2 = page.locator('#map-end'), workDone = () => page.evaluate(() => { const g = window.kirbyMelee; g.campaign.run!.state.acted = true; g.render(); });
  await end2.focus();
  await hold(page, end2);
  expect(await turn()).toBe(now + 2);
  await workDone();
  await end2.focus();
  await page.keyboard.press('Space');
  expect(await turn()).toBe(now + 3);
  await expect(end2).toBeFocused();
  await page.keyboard.press('Space');
  await tick(page, 60);
  expect(await page.evaluate(() => window.kirbyMelee.state)).toBe('between');
  // Letting go of it once it has done its work is no click, if by then a click would be enough.
  for (const [press, letGo] of [[() => page.mouse.down(), () => page.mouse.up()], [() => page.keyboard.down('Space'), () => page.keyboard.up('Space')]]) {
    const was = await turn();
    await end2.hover(); // (it moves with what is said above it)
    await end2.focus();
    await press();
    await tick(page, 70);
    await workDone();
    await letGo();
    expect(await turn()).toBe(was + 1);
    await page.evaluate(() => { const g = window.kirbyMelee; g.campaign.run!.state.acted = false; g.render(); });
  }
  await page.locator('#map-option-0').click();
  expect(await page.evaluate(() => window.kirbyMelee.state)).toBe('playing');
  await expect(page.locator('#countdown')).toHaveText('3');
  await tick(page, 190);
  await expect(page.locator('#countdown')).toHaveText('Go!');
  const ship = await page.evaluate(() => window.kirbyMelee.launchSpot(0)!), from = await page.locator('[data-launch]').evaluate((el: HTMLElement) => ['--dx', '--dy'].map((name) => parseFloat(el.style.getPropertyValue(name))));
  const rest = (await page.locator('#countdown .launched').boundingBox())!; // (motion is reduced here: it is where it comes to rest)
  expect(Math.hypot(rest.x + rest.width / 2 + from[0] - ship.x, rest.y + rest.height / 2 + from[1] - ship.y), 'it comes out of the ship, which has hardly moved since').toBeLessThan(20);
  await expect(page.locator('#countdown .launched')).toHaveText('Go!');
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 640, height: 480 });
  const card = (await page.locator('#hud .p2').boundingBox())!, below = 'below the ships\' cards in a small window';
  const numberTop = async () => (await page.locator('#countdown span').boundingBox())!.y;
  expect(await numberTop(), below).toBeGreaterThan(card.y + card.height);
  await page.setViewportSize({ width: 560, height: 340 });
  expect(await numberTop(), below).toBeGreaterThan(card.y + card.height);
  await page.setViewportSize({ width: 800, height: 300 });
  const low = (await page.locator('#countdown span').boundingBox())!;
  expect(low.y + low.height, 'and all of it in a very low one').toBeLessThanOrEqual(300);
  await page.setViewportSize(size);
  // The ark helps once, by mouse: its buttons take no focus, which Space and Enter would press in the fight.
  await page.getByRole('button', { name: 'Call the ark' }).click();
  // (As if it were a battle in which the ark's ships have to hold out, with its clock.)
  await page.evaluate(() => { const g = window.kirbyMelee; Object.assign(g.world!, { holdOut: { side: 0, seconds: g.world!.time + 80 } }); g.render(); });
  await expect(page.locator('#hold-clock')).toHaveText('Hold out: 80 s');
  await tick(page, 120);
  await expect(page.locator('#hold-clock')).toHaveText(/^Hold out: 7[89] s$/);
  const clear = async (sizes: (readonly [number, number, boolean])[], what = '#ark-bar button, #hold-clock') => { for (const [width, height, touch] of sizes) {
    await page.setViewportSize({ width, height });
    await page.evaluate((touch) => { const g = window.kirbyMelee; g.touchUi = touch; g.render(); }, touch);
    expect(await page.evaluate((what) => {
      const box = (el: Element) => el.getBoundingClientRect(), others = [...document.querySelectorAll('#hud [data-keep-clear], #sound-toggle, #ark-bar button, #hold-clock')], over = (a: DOMRect, b: DOMRect) => a.width > 0 && b.width > 0 && b.left < a.right && b.right > a.left && b.top < a.bottom && b.bottom > a.top;
      return [...document.querySelectorAll(what)].flatMap((e) => { const b = box(e), under = others.filter((o) => o !== e && !o.contains(e) && over(box(o), b)); return b.left < 0 || b.right > innerWidth || under.length ? [`${e.id || e.textContent} over ${under.map((o) => o.id || o.className)}`] : []; });
    }, what), `${what} lie over nothing at ${width}x${height}`).toEqual([]);
  } };
  await clear([[500, 700, false], [640, 480, false], [744, 560, true]]);
  // (As if they had lost their ship and got another.)
  await page.evaluate(() => { const g = window.kirbyMelee; g.campaign.takeOvers = [{ player: 0, from: 0, seat: 0, since: 0, until: 999 }]; g.render(); });
  await clear([[640, 480, false], [680, 500, false], [760, 700, false], [850, 700, false], [1024, 768, true], [744, 600, true], [1280, 720, false]], '#taking-over > *');
  await page.evaluate(() => { const g = window.kirbyMelee; g.campaign.takeOvers = []; g.render(); });
  // (A rebel who has joined in has a box only where there is room for up to seven of them, which end at about 430 px, and the clock below those.)
  for (const [width, height, shown] of [[640, 590, false], [1280, 720, true]] as const) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => { const g = window.kirbyMelee; Object.assign(g.world!.seats[1], { joins: 1 }); g.render(); });
    expect(await page.locator('#hud .p1').isVisible(), `${width}x${height}`).toBe(shown);
  }
  await page.evaluate(() => { const g = window.kirbyMelee; Object.assign(g.world!.seats[1], { joins: undefined }); g.render(); });
  // (Or after a convoy, with the longest that it says, and the way to a transport that is out of view.)
  await page.evaluate(() => {
    const w = window.kirbyMelee.world!, spec = window.kirbyMelee.config.campaign.convoys;
    Object.assign(w, { holdOut: undefined, convoys: [{ id: 9001, kind: 'convoy', side: 1, spec, x: 0, y: 1300, angle: 0, length: 3400, count: 3, sent: 3, caught: 1, away: 1, t: 0 }] });
    Object.assign(w, { transports: [{ id: 9002, kind: 'transport', side: 1, spec, angle: 0, x: 0, y: 1300, vx: 0, vy: 0, r: 30, mass: 0, alive: true, hp: 20, maxHp: 20, gone: 1700 }] });
    window.kirbyMelee.render();
  });
  await expect(page.locator('#hold-clock')).toHaveText('1 to stop, 1 stopped, 1 got away');
  await clear([[900, 600, false], [1280, 720, false], [667, 375, true]]);
  await clear([[568, 320, true]], '#hold-clock');
  await page.evaluate(() => { const g = window.kirbyMelee; g.touchUi = false; g.render(); const { ships } = g.world!, were = ships.map(({ x, y }) => ({ x, y })); for (const s of ships) Object.assign(s, { x: 2300, y: 100 }); g.renderer.updateCamera(g.world!, 1, true); g.updateEdgePointers(); ships.forEach((s, i) => Object.assign(s, were[i])); });
  await expect(page.locator('#transport-pointer')).toContainText('Transport');
  // (Or as ours are leaving it, with an arrow to the gate too.)
  await page.evaluate(() => { const w = window.kirbyMelee.world!; Object.assign(w, { leaving: 0, gates: [{ id: 9003, kind: 'gate', exit: true, player: 0, x: 0, y: 1300, r: 70, t: 0 }] }); window.kirbyMelee.render(); });
  await page.evaluate(() => { const g = window.kirbyMelee; Object.assign(g.renderer.view, { x: 2000, y: 0, h: 900 }); g.updateEdgePointers(); });
  await expect(page.locator('#hold-clock')).toHaveText(/^Into the gate: \d to go\s1 to stop, 1 stopped, 1 got away$/);
  await expect(page.locator('#gate-pointer')).toContainText('Gate');
  await page.evaluate(() => { const g = window.kirbyMelee; Object.assign(g.world!, { convoys: [], transports: [], leaving: null, gates: [] }); g.render(); });
  // (Or over a wreck, with the longest that it says, and the way to it.)
  await page.evaluate(() => {
    const g = window.kirbyMelee, w = g.world!, spec = g.config.campaign.tugs;
    Object.assign(w, { tug: { side: 0, spec }, hulks: [{ id: 9004, kind: 'hulk', spec, x: 0, y: 1300, vx: 0, vy: 0, r: 46, mass: 60, alive: true, angle: 0, by: w.ships[2].id, length: 100 }] });
    Object.assign(w.ships[2], { x: 100, y: 1300 });
    Object.assign(g.renderer.view, { x: 2000, y: 0, h: 900 });
    g.render();
    g.updateEdgePointers();
  });
  await expect(page.locator('#hold-clock')).toHaveText(/^They have the wreck: stop them$|^Your side tows it: cover them$/);
  await expect(page.locator('#wreck-pointer')).toContainText('Wreck');
  await clear([[900, 600, false], [667, 375, true]]);
  await page.evaluate(() => { Object.assign(window.kirbyMelee.world!, { tug: undefined, hulks: [] }); });
  await page.evaluate(() => { const g = window.kirbyMelee; g.touchUi = false; g.render(); });
  await page.setViewportSize(size);
  await page.evaluate(() => { const g = window.kirbyMelee; Object.assign(g.world!, { holdOut: undefined }); g.render(); });
  await page.getByRole('button', { name: /^Send in / }).click();
  await expect(page.locator('#btn-ark')).toHaveCount(0);
  expect(await page.evaluate(() => [window.kirbyMelee.campaign.help, document.activeElement === document.body])).toEqual(['used', true]);
  await page.evaluate(() => {
    const w = window.kirbyMelee.world!;
    w.ships.forEach((s, i) => { if (w.sides[i]) w.damageShip(s, 999); else s.invuln = 99; });
  });
  await tick(page, 240);
  // (The second click of a double one picks no hex of the map that comes up under it.)
  await later(page);
  await page.getByRole('button', { name: 'To the map' }).dblclick();
  expect(await page.evaluate(() => window.kirbyMelee.campaign.mapCursor)).toBeNull();
  await expect(page.locator('#hex-info')).toContainText('Yours.');
  await page.locator('#btn-map-menu').click();
  await page.reload();
  await waitForGame(page);
  await expect(page.locator('#campaign-panel')).toContainText('1 place held');
});

test('the smugglers\' market by mouse: a deal, a swap, a blueprint for another, and the shop', async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  await page.evaluate(() => {
    const g = window.kirbyMelee;
    g.setMode('campaign');
    g.campaign.startNew(7);
    const c = g.campaign.run!, kind = c.rules.places.find((p) => p.id === 'market')!, place = c.state.places.find((p) => !c.kindOf(p).moves)!;
    // (Any place will do, as not every map has a market.)
    Object.assign(place, { kind: kind.id, name: kind.names[0], guards: [[]] });
    const { row, col } = place;
    // (Eight blueprints: enough for the shop to come up under the last ones as the list of them closes.)
    c.state.blueprints = ['iron_swarm', 'chrome_raider', 'starwing_brawler', 'kharr_raptor', 'tomb_scythe', 'dominion_wedge', 'bastion_carrier', 'talon_interceptor'];
    Object.assign(c.state, { ark: c.freeHexes.find((h) => h.row === row && Math.abs(h.col - col) === 1)!, from: { row, col }, terrain: [] });
    g.campaign.onMap((x) => x.move({ row, col }));
    Object.assign(place.market!, { deal: { takes: { metal: 5 }, gives: { crew: 7 } }, shop: [{ takes: { metal: 6 }, gives: { crew: 3 } }, { takes: { metal: 1 }, gives: { crew: 1 } }, { takes: { metal: 1 }, gives: { crew: 1 } }] });
    Object.assign(c.state, { metal: 40, crew: 60 });
    g.render();
  });
  const has = () => page.evaluate(() => { const { metal, crew } = window.kirbyMelee.campaign.run!.state; return [metal, crew]; }), said = page.locator('#market-said');
  // (A click counts again once the list has stood still for a moment.)
  const still = () => page.waitForTimeout(450);
  await page.locator('#map-trade').click();
  await still();
  await page.locator('#market-deal').dblclick();
  expect(await has()).toEqual([35, 67]);
  await expect(said, 'the second click takes nothing back').toHaveText('You got 7 crew.');
  await expect(page.locator('#market-deal')).toHaveText('Sold');
  await page.locator('#market-swap-1').click();
  expect(await has()).toEqual([45, 52]);
  // A blueprint by keyboard, which keeps its place.
  const first = page.locator('[id^="market-plans-"]').first();
  await first.press('Enter');
  await still();
  await page.locator('[id^="market-give-"]').first().press('Enter');
  await expect(first).toHaveText('Swapped');
  await expect(first).toBeFocused();
  await still();
  // One by mouse. The list moves as the picked card opens and closes: a second click right after gives and buys nothing, whatever has come up under it.
  const plans = page.locator('[id^="market-plans-"]').last(), blueprints = () => page.evaluate(() => window.kirbyMelee.campaign.run!.state.blueprints.join()), had = await blueprints();
  const twice = (first: string, second: string) => page.evaluate(async ([first, second]) => {
    const last = (what: string) => [...document.querySelectorAll<HTMLElement>(what)].at(-1);
    last(first)!.click();
    while (!last(second)) await new Promise(requestAnimationFrame);
    last(second)!.click();
  }, [first, second]);
  await twice('[id^="market-plans-"]', '[id^="market-give-"]');
  await still();
  expect(await blueprints()).toBe(had);
  await twice('[id^="market-give-"]', '#market-buy-0');
  await expect(plans).toHaveText('Swapped');
  await still();
  expect(await blueprints()).not.toBe(had);
  expect(await has()).toEqual([45, 52]);
  await page.locator('#market-buy-0').click();
  expect(await has()).toEqual([39, 55]);
  await page.locator('#map-market-done').click();
  await expect(page.locator('#map-trade')).toBeVisible();
  // By keyboard the focus goes in and comes back.
  await page.locator('#map-trade').press('Enter');
  await expect(page.locator('#map-market-done')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#map-trade')).toBeFocused();
});

test('a rival captain by mouse: a ship of the fleet for theirs', async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  await page.evaluate(() => {
    const g = window.kirbyMelee;
    g.setMode('campaign');
    g.campaign.startNew(7);
    const c = g.campaign.run!, place = c.state.places.find((p) => !c.kindOf(p).moves)!;
    // (Any place will do, as not every map has a captain.)
    Object.assign(place, { kind: 'rival', name: 'Magpie', guards: [[], [], ['kharr_raptor']], visited: true });
    c.state.ark = { row: place.row, col: place.col };
    c.uncover(place);
    g.campaign.pointAt(place);
  });
  const fleet = () => page.evaluate(() => window.kirbyMelee.campaign.run!.state.fleet.map((f) => f.name ?? f.id));
  // The second click of a double one gives nothing away, whatever has come up under it.
  await page.evaluate(async () => {
    document.getElementById('map-trade-ships')!.click();
    while (!document.getElementById('trade-ship-0')) await new Promise(requestAnimationFrame);
    document.getElementById('trade-ship-0')!.click();
  });
  await later(page);
  expect(await fleet()).toEqual(['iron_swarm', 'chrome_raider', 'starwing_brawler']);
  await page.locator('#map-trade-off').click();
  await later(page);
  // By keyboard the focus goes in and comes back.
  await page.locator('#map-trade-ships').press('Enter');
  await expect(page.locator('#map-trade-off')).toBeFocused();
  await later(page);
  await page.keyboard.press('Enter');
  await expect(page.locator('#map-trade-ships')).toBeFocused();
  await later(page);
  await page.locator('#map-trade-ships').click();
  await later(page);
  // Nor does it send crew to the fleet, which comes up where the list was.
  const crew = await page.evaluate(async () => {
    const c = window.kirbyMelee.campaign.run!;
    for (const f of c.state.fleet) f.crew = 1;
    document.getElementById('trade-ship-0')!.click();
    while (!document.getElementById('map-crew-all')) await new Promise(requestAnimationFrame);
    const before = c.state.crew;
    document.getElementById('map-crew-all')!.click();
    return [before, c.state.crew];
  });
  expect(crew[1]).toBe(crew[0]);
  expect(await fleet()).toEqual(['Magpie', 'chrome_raider', 'starwing_brawler']);
  await expect(page.locator('#map-news')).toContainText('Magpie flies for you now');
});

test('by keyboard on the map, a button that goes leaves the focus somewhere useful', async ({ page }) => {
  await noPixels(page);
  await openGame(page);
  await page.evaluate(() => { const g = window.kirbyMelee; g.setMode('campaign'); g.campaign.startNew(7); });
  const change = (what: (g: Window['kirbyMelee']) => void) => page.evaluate(`(${what})(window.kirbyMelee); window.kirbyMelee.render()`);
  const at = (id: string) => page.locator(`#${id}`), focused = () => page.evaluate(() => document.activeElement!.id || document.activeElement!.tagName);
  // Each list takes the focus as it opens, and gives it back to the button that opened it: by its own button or by Esc.
  await change((g) => { const c = g.campaign.run!; c.state.offers = [['engine', 'gyros', 'mass']]; Object.assign(c.state.fleet[0], { name: 'Old Grudge', perks: ['gyros', 'engine', 'bunks'] }); Object.assign(c.state.factions![0], { trust: 4, step: 1 }); });
  for (const [opener, done] of [['map-build', 'map-build-done'], ['map-ark', 'map-ark-done'], ['map-ace', 'map-ace-later'], ['map-pick', 'map-pick-later'], ['map-improve', 'map-improve-later']]) {
    await at(opener).press('Enter');
    await expect(at(done)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(at(opener)).toBeFocused();
    await page.keyboard.press('Space');
    await expect(at(done)).toBeFocused();
    await page.keyboard.press('Escape');
    await tick(page);
    await expect(at(opener)).toBeFocused();
  }
  // So does choosing a ship from a faction, to "Build ships" as there is no other to choose. (A click as the list comes up isn't for what is in it.)
  await page.evaluate(() => { performance.now = () => 1e9; }); // (no time passes)
  await at('map-pick').press('Enter');
  await page.locator('[id^="pick-"]').first().press('Enter');
  await expect(at('map-pick-later')).toBeVisible();
  await page.evaluate(() => { performance.now = () => 1e9 + 450; });
  await page.locator('[id^="pick-"]').first().press('Enter');
  await expect(at('map-build')).toBeFocused();
  await expect(at('map-news')).toHaveText(/You can now build the /);
  await page.evaluate(() => { delete (performance as Partial<Performance>).now; }); // (the browser's own is back)
  // Picking an improvement goes back too, and to "Build ships" with nothing left to choose. A step on the way stays in the list.
  await change((g) => { g.campaign.run!.state.offers = [['engine', 'gyros', 'mass'], ['engine', 'gyros', 'mass']]; });
  await at('map-improve').press('Enter');
  for (const next of ['map-improve-later', 'map-build']) {
    await at('improve-engine').press('Enter');
    await page.locator('#improve-ships button:enabled').first().press('Enter');
    await expect(at(next)).toBeFocused();
  }
  // A probe that is kept gives it back too, but takes none: the Space that sends it is not for a button.
  await at('map-aim').press('Enter');
  expect(await focused()).toBe('BODY');
  await at('map-aim-off').press('Enter');
  await expect(at('map-aim')).toBeFocused();
  await at('map-aim').press('Enter');
  await page.keyboard.press('Escape');
  await tick(page);
  await expect(at('map-aim')).toBeFocused();
  // Not to who goes on by mouse, nor once Space has sent it: that key may still be down, and would press the button.
  await at('map-aim').press('Enter');
  await at('map-aim-off').click();
  expect(await focused()).toBe('BODY');
  await at('map-aim').press('Enter');
  await page.keyboard.down('Space');
  await tick(page);
  await page.keyboard.down('Space');
  await page.keyboard.up('Space');
  expect(await page.evaluate(() => { const { probing, run } = window.kirbyMelee.campaign; return [probing, run!.probes.left]; })).toEqual([false, 1]);
  // By mouse nothing takes the focus, or Space and Enter would press it.
  await at('map-build').click();
  await at('map-build-done').click();
  expect(await focused()).toBe('BODY');

  // "Move here" goes as it is pressed: a second Enter opens the list of ships, and doesn't end the turn.
  const turnNow = () => page.evaluate(() => window.kirbyMelee.campaign.run!.state.turn), before = await turnNow();
  await change((g) => { const c = g.campaign.run!, { row, col } = c.state.ark; Object.assign(c.state, { moved: 0, acted: false }); g.campaign.pointAt([{ row, col: col + 1 }, { row, col: col - 1 }, { row: row + 1, col }, { row: row - 1, col }].find((h) => c.canMove(h) && !c.placeAt(h))!); });
  await at('map-move').press('Enter');
  await expect(at('map-build')).toBeFocused();
  await page.keyboard.press('Enter');
  await tick(page, 2);
  await expect(at('map-build-done')).toBeFocused();
  await page.keyboard.press('Enter');
  expect(await turnNow()).toBe(before);
  // Nor when the ark ends on another hex than the one it was sent to, as something unseen was in its way.
  await change((g) => {
    const c = g.campaign.run!, { row } = c.state.ark, col = c.state.ark.col;
    c.state.moved = 0;
    c.state.places = c.state.places.filter((p) => p.row !== row || Math.abs(p.col - col) > 3);
    c.state.terrain = [{ kind: 'star', hexes: [{ row, col: col + 2 }] }];
    c.state.seen = c.state.seen.filter((i) => i !== c.hexes.findIndex((h) => h.row === row && h.col === col + 2));
    g.campaign.pointAt({ row, col: col + 2 });
  });
  await at('map-move').press('Enter');
  await expect(at('map-news')).toContainText('in the ark\'s way');
  await expect(at('map-build')).toBeFocused();
  // But whoever goes on to another hex by the map's keys goes on with those: Space is for that hex, and not for a button.
  await change((g) => { const c = g.campaign.run!, { row, col } = c.state.ark; c.state.moved = 0; g.campaign.pointAt([{ row, col: col + 1 }, { row, col: col - 1 }].find((h) => c.canMove(h))!); });
  await at('map-move').focus();
  await change((g) => { const { row, col } = g.campaign.run!.state.ark; g.campaign.pointAt({ row, col }); });
  expect(await focused()).toBe('BODY');

  // A second Enter on a button that sends crew ends no turn, whether the ship is full by then or the ark has nobody left.
  const turn = () => page.evaluate(() => window.kirbyMelee.campaign.run!.state.turn), now = await turn();
  await change((g) => { const s = g.campaign.run!.state; s.acted = true; s.crew = 50; for (const f of s.fleet) f.crew -= 2; });
  const small = (ship: number) => page.locator('#fleet li').nth(ship).getByRole('button').first();
  for (const [button, says] of [[small(0), 'Full'], [at('map-crew-all'), 'Full']] as const) {
    await button.press('Enter');
    await expect(button).toHaveText(says);
    await expect(button).toBeFocused();
    await expect(button).not.toHaveAttribute('title');
    // (As when the window loses the focus, which stays with the button for when it is back.)
    await button.evaluate((b) => { for (const type of ['blur', 'focusout']) b.dispatchEvent(new FocusEvent(type, { bubbles: type === 'focusout' })); });
    await tick(page, 2);
    await page.keyboard.press('Enter');
    await tick(page, 2);
  }
  await expect(page.locator('#fleet').getByText('Full')).toHaveCount(1); // (the first one went as the focus left it)
  await page.keyboard.press('Tab');
  await expect(page.locator('#fleet').getByText('Full')).toHaveCount(0);
  await change((g) => { const s = g.campaign.run!.state; s.crew = 1; s.fleet[1].crew -= 2; });
  await small(1).press('Enter');
  await page.keyboard.press('Enter');
  await tick(page, 2);
  await expect(small(1)).toHaveText('Crew +0');
  await expect(small(1)).toBeFocused();
  // With one ship left short, "Crew all" doesn't say that all are full.
  await change((g) => { const s = g.campaign.run!.state; s.crew = 4; for (const f of s.fleet) f.crew = g.campaign.run!.builtAs(f).crew - 2; });
  await at('map-crew-all').press('Enter');
  await expect(at('map-crew-all')).toHaveText('Crew all +0');
  // By mouse the button goes at once.
  await change((g) => { g.campaign.run!.state.crew = 50; });
  await page.locator('#fleet li').nth(2).getByRole('button', { name: 'Crew +2' }).click();
  await expect(page.locator('#fleet').getByText(/Full|Crew/)).toHaveCount(0);
  expect(await turn()).toBe(now);
});

test.describe('on a small phone', () => {
  test.use({ viewport: { width: 667, height: 311 }, hasTouch: true, isMobile: true });

  /** The menu, with a campaign to go on with in which the ark can reach the hex that comes up under "Continue": where that button is, and the hexes. */
  async function besideContinue(page: Page) {
    await noPixels(page);
    await openGame(page);
    await page.evaluate(() => { const g = window.kirbyMelee; g.setMode('campaign'); g.campaign.startNew(7); g.showMenu(); });
    const { x, y, width, height } = (await page.locator('#btn-fight').boundingBox())!, button = { x: x + width / 2, y: y + height / 2 };
    await page.evaluate(() => window.kirbyMelee.startMatch());
    const box = (await page.locator('#map').boundingBox())!, map = await page.evaluate(() => window.kirbyMelee.campaign.run!.rules.map);
    const under = hexAt(map, mapSize(map, box), button.x - box.x, button.y - box.y)!, ark = { row: under.row, col: under.col - 1 };
    await page.evaluate((ark) => {
      const g = window.kirbyMelee;
      g.campaign.onMap(({ state, rules }) => { Object.assign(state, { terrain: [], places: [], noticed: [], ark, from: ark, seen: Array.from({ length: rules.map.width * rules.map.height }, (_, i) => i) }); }); // (and saves it)
      g.showMenu();
    }, ark);
    await later(page);
    return { button, ark };
  }

  test('a double click on Continue picks no hex of the map that comes up under it, nor moves the ark', async ({ page }) => {
    const { button, ark } = await besideContinue(page);
    const now = () => page.evaluate(() => { const { cursor, run } = window.kirbyMelee.campaign; return { cursor, ark: run!.state.ark }; });
    await page.mouse.dblclick(button.x, button.y);
    await expect(page.locator('#campaign')).toBeVisible();
    expect(await now()).toEqual({ cursor: ark, ark });
    // Once it is up, a click there is meant.
    await later(page);
    await page.mouse.click(button.x, button.y);
    expect((await now()).cursor).not.toEqual(ark);
  });

  test('the ark stays where it is after a double click that is slow, but one to the system, and began on Continue', async ({ page }) => {
    const { button, ark } = await besideContinue(page);
    await page.mouse.click(button.x, button.y);
    await expect(page.locator('#campaign')).toBeVisible();
    await later(page);
    await page.mouse.down({ clickCount: 2 });
    await page.mouse.up({ clickCount: 2 });
    expect(await page.evaluate(() => window.kirbyMelee.campaign.run!.state.ark)).toEqual(ark);
  });

  test('a double click on the map\'s Menu button presses nothing on the menu', async ({ page }) => {
    await noPixels(page);
    await openGame(page);
    await page.evaluate(() => { const g = window.kirbyMelee; g.setMode('campaign'); g.campaign.startNew(7); });
    const { x, y, width, height } = (await page.locator('#btn-map-menu').boundingBox())!;
    // Put the menu's first tab, for duels, under it.
    await page.addStyleTag({ content: `#mode-tabs button:first-of-type { position: fixed !important; left: ${x}px; top: ${y}px; width: ${width}px; height: ${height}px; z-index: 99; }` });
    await later(page);
    await page.mouse.dblclick(x + width / 2, y + height / 2);
    await expect(page.locator('#menu')).toBeVisible();
    expect(await page.evaluate(() => window.kirbyMelee.mode)).toBe('campaign');
  });
});

test('the second click of a double one is not for what the first has brought under it, and the panel shows another hex from its top', async ({ page }) => {
  await noPixels(page);
  await page.setViewportSize({ width: 700, height: 500 }); // where the map is larger than its room
  await openGame(page);
  /** The ark in the middle of an open galaxy without a place in it, or with a mine beside the ark. */
  const start = async (mine = false) => {
    await later(page); // (what is clicked now is no second click of one before)
    await page.evaluate((mine) => {
      const g = window.kirbyMelee;
      g.setMode('campaign');
      g.campaign.startNew(7);
      const { state, rules } = g.campaign.run!, { names } = rules.places.find((p) => p.id === 'mine')!, ark = { row: 4, col: 6 };
      Object.assign(state, { terrain: [], ark, from: ark, noticed: [], seen: Array.from({ length: rules.map.width * rules.map.height }, (_, i) => i) });
      state.places = mine ? [{ row: 4, col: 7, kind: 'mine', name: names[0], held: false, guards: [['iron_swarm']] }] : [];
      g.campaign.pointAt({ row: 4, col: 7 });
    }, mine);
  };
  const now = () => page.evaluate(() => { const g = window.kirbyMelee, { ark, turn, battle } = g.campaign.run!.state; return { ark, turn, fights: g.state !== 'between' || !!battle }; });

  // "Move here" only moves: it doesn't end the turn as well, or attack the mine.
  for (const mine of [false, true]) {
    await start(mine);
    await page.locator('#map-move').dblclick();
    expect(await now()).toEqual({ ark: { row: 4, col: 7 }, turn: 1, fights: false });
  }
  // Once there has been time to read what the button under the mouse is now, it works.
  await later(page);
  await page.getByRole('button', { name: '(Space)' }).click();
  expect(await now()).not.toEqual({ ark: { row: 4, col: 7 }, turn: 1, fights: false });
  /** Clicks at the middle of a button, `every` so many milliseconds. */
  const press = async (id: string, times: number, every: number) => {
    const { x, y, width, height } = (await page.locator(id).boundingBox())!;
    for (let i = 0; i < times; i++) { if (i) await later(page, every); await page.mouse.click(x + width / 2, y + height / 2); }
  };
  // Nor do a slow double click, by the system's idea of one too, or three quick ones, or a double tap beside a finger that rests on the screen, which browsers send no click for.
  await start();
  await press('#map-move', 2, 420);
  expect(await now()).toEqual({ ark: { row: 4, col: 7 }, turn: 1, fights: false });
  await start();
  await page.locator('#map-move').click();
  await later(page);
  await page.mouse.down({ clickCount: 2 });
  await page.mouse.up({ clickCount: 2 });
  expect(await now()).toEqual({ ark: { row: 4, col: 7 }, turn: 1, fights: false });
  await start();
  await press('#map-move', 3, 280);
  expect(await now()).toEqual({ ark: { row: 4, col: 7 }, turn: 1, fights: false });
  await start();
  await page.locator('#map-move').evaluate((b) => {
    const { x, y } = b.getBoundingClientRect(), touch = (identifier: number, target: Element) => new Touch({ identifier, target, clientX: x + 9, clientY: y + 9 });
    for (let i = 0; i < 2; i++) {
      const on = document.elementFromPoint(x + 9, y + 9)!, rests = touch(1, document.body), tap = touch(2, on);
      on.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, cancelable: true, touches: [rests, tap], changedTouches: [tap] }));
      on.dispatchEvent(new TouchEvent('touchend', { bubbles: true, cancelable: true, touches: [rests], changedTouches: [tap] }));
    }
  });
  expect(await now()).toEqual({ ark: { row: 4, col: 7 }, turn: 1, fights: false });
  // It is the same for one turn, one ship to lead (whose place in the list the next one takes) and one lent, and a probe, which waits for its way.
  await start();
  await page.evaluate(() => window.kirbyMelee.campaign.pointAt(window.kirbyMelee.campaign.run!.state.ark));
  await press('#map-end', 2, 100);
  expect((await now()).turn).toBe(2);
  const fleet = () => page.evaluate(() => window.kirbyMelee.campaign.run!.state.fleet.map((f) => f.id));
  await start();
  const [one, two, three] = await fleet();
  await page.locator('#fleet').getByRole('button', { name: 'Lead' }).last().dblclick();
  expect(await fleet()).toEqual([three, one, two]);
  await start(); // (two of one kind)
  await page.evaluate(() => { const g = window.kirbyMelee, { state } = g.campaign.run!; state.fleet = [{ id: 'iron_swarm', crew: 8 }, { id: 'iron_swarm', crew: 7 }]; g.render(); });
  await page.locator('#fleet').getByRole('button', { name: 'Lead' }).dblclick();
  expect(await page.evaluate(() => window.kirbyMelee.campaign.run!.state.fleet.map((f) => f.crew))).toEqual([7, 8]);
  await start();
  await page.evaluate(() => { const g = window.kirbyMelee, { state } = g.campaign.run!; state.quests = [{ id: 'trojan-freighter', step: 0, at: state.ark, until: 20 }]; g.campaign.pointAt(state.ark); });
  await page.locator('[id^=map-lend]').first().dblclick();
  expect([await now(), (await fleet()).length, await page.evaluate(() => window.kirbyMelee.campaign.list)]).toEqual([{ ark: { row: 4, col: 6 }, turn: 1, fights: false }, 2, null]);
  await start();
  await page.locator('#map-aim').dblclick();
  expect(await page.evaluate(() => [window.kirbyMelee.campaign.probing, window.kirbyMelee.campaign.run!.probes.left])).toEqual([true, 2]);
  // A hex by the edge of the room: the first click scrolls the map to show all of it, and the ark still goes to that one.
  await start();
  const room = page.locator('#map-room'), to = { row: 6, col: 6 }, scrolled = () => room.evaluate((r) => r.scrollTop);
  await room.evaluate((r) => { r.scrollTop = 0; });
  const { x, y } = await spot(page, to);
  await page.mouse.dblclick(x, y);
  expect(await scrolled()).toBeGreaterThan(20);
  expect((await now()).ark).toEqual(to);

  // A quick click on one hex and a double one on the next, close by, are for two hexes.
  await start();
  const [a, b] = [await spot(page, { row: 4, col: 7 }), await spot(page, { row: 4, col: 8 })], edge = (a.x + b.x) / 2;
  await page.mouse.click(edge - 6, a.y);
  await page.mouse.dblclick(edge + 6, a.y);
  expect((await now()).ark).toEqual({ row: 4, col: 8 });

  // For another hex the panel starts at its top, where that one's buttons are, however far it was scrolled down.
  await start();
  const panel = page.locator('#map-panel'), down = () => panel.evaluate((p) => p.scrollTop);
  await panel.evaluate((p) => { p.scrollTop = 9999; });
  expect(await down()).toBeGreaterThan(50);
  await later(page);
  const other = await spot(page, { row: 4, col: 5 });
  await page.mouse.click(other.x, other.y);
  await expect(page.locator('#map-move')).toBeInViewport({ ratio: 1 });
  expect(await down()).toBe(0);
  // What changes nothing about that leaves it where it is.
  await panel.evaluate((p) => { p.scrollTop = 9999; });
  const far = await down();
  await page.locator('#who-flies button').last().click();
  expect(await down()).toBe(far);
});

test('the map shows its ships and places, and fits beside its panel on a computer and a phone', async ({ page }) => {
  test.setTimeout(90_000);
  await plainPictures(page);
  await openGame(page, { query: '?quality=low' });
  await page.evaluate(() => { window.kirbyMelee.setMode('campaign'); window.kirbyMelee.campaign.startNew(7); });
  await expect.poll(async () => { await tick(page, 8); return page.locator('#fleet img').count(); }, { timeout: 60_000 }).toBe(3);
  /** How bright the brightest spot is near the middle of a hex. */
  const light = (h: { row: number; col: number }, right = 0, up = 0) => spot(page, h).then(({ x, y }) => page.evaluate(([x, y]) => {
    const canvas = document.querySelector<HTMLCanvasElement>('#map')!, box = canvas.getBoundingClientRect(), k = canvas.width / box.width;
    const { data } = canvas.getContext('2d')!.getImageData((x - box.left - 8) * k, (y - box.top - 8) * k, 16 * k, 16 * k);
    return data.reduce((most, v, i) => (i % 4 === 3 ? most : Math.max(most, v)), 0);
  }, [x + right, y - up] as const));
  const { ark, flagship } = await page.evaluate(() => window.kirbyMelee.campaign.run!.state);
  for (const h of [ark, flagship]) await expect.poll(async () => { await tick(page, 8); return light(h); }, { timeout: 30_000 }).toBeGreaterThan(90);
  expect(await light({ row: 8, col: 7 })).toBeLessThan(60); // unexplored

  // Dots lead from ships of the Dominion that are in sight to where they are headed, and give nobody away who isn't.
  const dots = async (inSight: boolean) => {
    await page.evaluate((inSight) => {
      const g = window.kirbyMelee, { state, rules: { map: { width } } } = g.campaign.run!, [patrol] = g.campaign.run!.patrols;
      state.terrain = []; // (nothing that they go round)
      state.places = [Object.assign(patrol, { row: 8, col: 8, goal: { row: 8, col: 4 } })];
      state.seen = state.seen.filter((i) => i < 8 * width).concat(inSight ? [8 * width + 8] : []);
      g.render();
    }, inSight);
    await page.waitForTimeout(100);
    return light({ row: 8, col: 6 });
  };
  await expect.poll(() => dots(true), { timeout: 30_000 }).toBeGreaterThan(90);
  await expect.poll(() => dots(false), { timeout: 30_000 }).toBeLessThan(60);

  // A faction's space has its colour, as far as it is uncovered.
  await page.evaluate(() => {
    const g = window.kirbyMelee, { state, rules: { map: { width } } } = g.campaign.run!;
    state.factions = [{ id: 'brood', home: { row: 8, col: 6 }, trust: 0, step: 0 }];
    state.seen.push(8 * width + 7);
    g.render();
  });
  /** How much more green than red there is in the middle of a hex. */
  const green = (h: { row: number; col: number }) => spot(page, h).then((at) => page.evaluate(([x, y]) => {
    const canvas = document.querySelector<HTMLCanvasElement>('#map')!, box = canvas.getBoundingClientRect(), k = canvas.width / box.width;
    const [r, g] = canvas.getContext('2d')!.getImageData((x - box.left) * k, (y - box.top) * k, 1, 1).data;
    return g - r;
  }, [at.x, at.y] as const));
  await expect.poll(async () => { await tick(page, 8); return green({ row: 8, col: 7 }); }, { timeout: 30_000 }).toBeGreaterThan(20);
  expect(await green({ row: 8, col: 5 })).toBeLessThan(10);

  // A research station has a picture.
  await page.evaluate(() => { const g = window.kirbyMelee, { state, rules: { map: { width } } } = g.campaign.run!; state.places = [{ ...state.places[0], kind: 'station', name: '', row: 8, col: 4, goal: undefined, guards: [[]] }]; state.seen.push(8 * width + 4); g.render(); });
  await expect.poll(async () => { await tick(page, 8); return light({ row: 8, col: 4 }); }, { timeout: 30_000 }).toBeGreaterThan(120);

  // So have a call for help, and the hex that a quest is to be done at, whoever is there out of sight.
  await page.evaluate(() => {
    const g = window.kirbyMelee, { state } = g.campaign.run!;
    state.places = [{ ...state.places[0], kind: 'call' }, { row: 2, col: 9, kind: 'patrol', name: 'Patrol', guards: [['iron_swarm']], held: false }];
    state.quests = [{ id: 'lifeboat', step: 0, at: { row: 2, col: 9 }, until: 9 }];
    g.render();
  });
  for (const h of [{ row: 8, col: 4 }, { row: 2, col: 9 }]) await expect.poll(async () => { await tick(page, 8); return light(h); }, { timeout: 30_000 }).toBeGreaterThan(120);
  // (A tap on it while another finger rests on the screen, which browsers send no click for.)
  await page.locator('#quests button').evaluate((b) => {
    const { x, y } = b.getBoundingClientRect(), touch = (identifier: number, target: Element) => new Touch({ identifier, target, clientX: x + 9, clientY: y + 9 });
    const rests = touch(1, document.body), tap = touch(2, b);
    b.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, cancelable: true, touches: [rests, tap], changedTouches: [tap] }));
    b.dispatchEvent(new TouchEvent('touchend', { bubbles: true, cancelable: true, touches: [rests], changedTouches: [tap] }));
  });
  await expect(page.locator('#hex-info')).toContainText('Reach the liner');
  // One that is only a matter of time has no mark, and pressing it shows the ark.
  await page.evaluate(() => { const g = window.kirbyMelee; g.campaign.run!.state.quests = [{ id: 'improbable-cargo', ship: 'golden_improbability', step: 0, at: { row: 2, col: 9 }, until: 9, held: 9 }]; g.render(); });
  await expect.poll(async () => { await tick(page, 8); return light({ row: 2, col: 9 }); }, { timeout: 30_000 }).toBeLessThan(90);
  await page.locator('#quests button').click();
  expect(await page.evaluate(() => { const g = window.kirbyMelee; return [g.campaign.mapCursor, g.campaign.run!.state.ark].map((h) => `${h!.row},${h!.col}`); })).toEqual(Array(2).fill(`${ark.row},${ark.col}`));
  // The hexes that a signal could come from are lit, and a reading has its number beside it.
  const dark = [await light({ row: 2, col: 9 }), await light({ row: 2, col: 5 }, 22, 18)];
  await page.evaluate(() => { const g = window.kirbyMelee; g.campaign.run!.state.quests = [{ id: 'ghost-signal', step: 0, at: { row: 2, col: 5 }, until: 9, signal: { row: 2, col: 9 }, readings: [{ row: 2, col: 5, away: 4 }], tried: [] }]; g.render(); });
  await expect.poll(async () => { await tick(page, 8); return light({ row: 2, col: 9 }); }, { timeout: 30_000 }).toBeGreaterThan(dark[0] + 25);
  expect(await light({ row: 2, col: 5 }, 22, 18)).toBeGreaterThan(Math.max(180, dark[1] + 25));
  await page.evaluate(() => { const g = window.kirbyMelee; g.campaign.run!.state.quests = []; g.render(); });

  for (const [width, height] of [[1280, 720], [844, 390], [640, 800]]) {
    await page.setViewportSize({ width, height });
    const [room, panel] = await Promise.all(['#map-room', '#map-panel'].map(async (q) => (await page.locator(q).boundingBox())!));
    for (const box of [room, panel]) expect(box.x >= 0 && box.y >= 0 && box.x + box.width <= width && box.y + box.height <= height, `${width}`).toBe(true);
    expect(panel.x >= room.x + room.width - 1 || panel.y >= room.y + room.height - 1, `${width}`).toBe(true);
    // A ship's card opens over the map, clear of the ships in the panel.
    await page.locator('#fleet li').first().hover();
    const tip = (await page.locator('#ship-tip').boundingBox())!;
    expect(tip.x >= 0 && tip.y >= 0 && (tip.x + tip.width <= panel.x || tip.y + tip.height <= panel.y), `${width}: the card`).toBe(true);
    await page.mouse.move(1, 1);
  }
  // Also those of the ships to build, in small windows: shorter or narrower ones.
  for (const [width, height] of [[1280, 720], [700, 500], [650, 700]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => { const g = window.kirbyMelee; g.campaign.run!.state.blueprints = ['iron_swarm', 'psion_arbiter', 'nova_ascendant']; g.campaign.showList('ships'); });
    for (const i of [0, 1, 2]) {
      await page.locator('#map-panel [data-tip-ship]').nth(i).hover();
      const [tip, panel] = await Promise.all(['#ship-tip', '#map-panel'].map(async (q) => (await page.locator(q).boundingBox())!));
      expect(tip.x >= 0 && tip.y >= 0 && tip.y + tip.height <= height && (tip.x + tip.width <= panel.x || tip.y + tip.height <= panel.y), `${width}: ship ${i}`).toBe(true);
      await page.mouse.move(1, 1);
    }
  }
  // One that is too tall for a low window keeps to the numbers, and is whole again in a higher one.
  await page.evaluate(() => window.kirbyMelee.campaign.showList(null));
  for (const [height, about] of [[340, false], [720, true]] as const) {
    await page.setViewportSize({ width: 844, height });
    await page.locator('#fleet li').first().hover();
    await expect(page.locator('#ship-tip .about')).toBeVisible({ visible: about });
    expect(await page.locator('#ship-tip').evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(0);
    await page.mouse.move(1, 1);
  }
  // On a phone the improvements to choose from keep their height when the blueprints are listed below them.
  await page.setViewportSize({ width: 844, height: 390 });
  await page.evaluate(() => { const g = window.kirbyMelee; g.campaign.run!.state.offers = [['engine', 'gyros', 'mass']]; g.campaign.showImprovements(''); });
  await page.locator('#improve-engine').click();
  await expect(page.locator('#improve-engine')).toBeInViewport({ ratio: 1 });
  await page.locator('#improve-ships button').first().click();
  await expect(page.locator('#fleet')).toContainText('Bigger engine');
  // The button that crews the whole fleet fits beside the longest heading: the ships don't move when it comes.
  const tops = await page.evaluate(() => {
    const g = window.kirbyMelee, { state } = g.campaign.run!, own = state.fleet, top = () => document.querySelector('#fleet li')!.getBoundingClientRect().top;
    const shown = (lost: number) => { state.fleet = [...own, ...own, ...own].slice(0, 7).map((f) => ({ ...f, crew: f.crew - lost })); g.render(); return [!!document.querySelector('#map-crew-all'), top()]; };
    const both = [shown(0), shown(5)];
    state.fleet = own;
    g.render();
    return both;
  });
  expect(tops).toEqual([[false, tops[0][1]], [true, tops[0][1]]]);
  // Icons of improvements leave a ship its name, and its card tells what it is with them.
  const names = page.locator('#fleet li .truncate'), cut = () => names.evaluateAll((els) => els.map((el) => el.scrollWidth - el.clientWidth));
  const before = await cut();
  await page.evaluate(() => { const g = window.kirbyMelee; g.campaign.run!.state.improved = Object.fromEntries(g.campaign.run!.state.fleet.map((s) => [s.id, ['engine', 'gyros', 'focus']])); g.render(); });
  expect(await cut()).toEqual(before);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.locator('#fleet li').first().hover();
  await expect(page.locator('#ship-tip')).toContainText('Bigger engine, Gyros, Efficient weapons');
  await expect(page.locator('#ship-tip')).toContainText(/Turn\s*300/);
  // An ace's card says what kind of ship it is, on the map and in the menu.
  await page.evaluate(() => { const g = window.kirbyMelee, s = g.campaign.run!.state; s.improved = {}; s.offers = []; Object.assign(s.fleet[0], { name: 'Old Grudge', perk: 'reactor' }); g.campaign.showImprovements(null); });
  await page.mouse.move(1, 1);
  await page.locator('#fleet li').first().hover();
  await expect(page.locator('#ship-tip')).toContainText('Iron Swarm, Tuned reactor');
  await expect(page.locator('#ship-tip')).toContainText('Old Grudge');
  // With many wins to an ace, how many there are is a number: stars would run over the crew.
  const wide = () => page.locator('#fleet li [title$="then it is an ace"]').first().evaluate((el) => el.scrollWidth - el.clientWidth);
  await page.evaluate(() => { const g = window.kirbyMelee; g.campaign.run!.state.fleet[1].wins = 2; g.render(); });
  expect(await wide()).toBeLessThanOrEqual(0);
  await page.evaluate(() => { const g = window.kirbyMelee; (g.campaign.run!.rules.aces as { wins: number }).wins = 12; g.campaign.run!.state.fleet[1].wins = 11; g.render(); });
  await expect(page.locator('#fleet')).toContainText('11/12');
  expect(await wide()).toBeLessThanOrEqual(0);
  // Buying a part with the keyboard leaves the focus where it is.
  await page.evaluate(() => { const g = window.kirbyMelee; g.campaign.run!.state.metal = 99; g.campaign.showList('ark'); });
  await page.locator('#refit-docks').press('Enter');
  await expect(page.locator('#refit-docks')).toHaveText('Aboard');
  await expect(page.locator('#refit-docks')).toBeFocused();
  // A double click on a perk is for one ace, not also for the next.
  await page.evaluate(() => { const g = window.kirbyMelee; for (const s of g.campaign.run!.state.fleet) Object.assign(s, { name: s.id, perk: undefined, perks: ['gyros', 'engine', 'bunks'] }); g.campaign.showList('ace'); });
  await page.waitForTimeout(500); // (as long as it takes to look at the list)
  await page.locator('#perk-gyros').dblclick();
  expect(await page.evaluate(() => window.kirbyMelee.campaign.run!.state.fleet.map((s) => s.perk))).toEqual(['gyros', undefined, undefined]);
  await page.evaluate(() => window.kirbyMelee.showMenu());
  await expect(page.locator('#campaign-panel li').first()).toHaveAttribute('title', 'iron_swarm, Iron Swarm');
  await page.locator('#campaign-panel li').first().hover();
  await expect(page.locator('#ship-tip')).toContainText('Iron Swarm, Gyros');
  // A larger ship's card says so, with the crew it has in the campaign.
  const crew = await page.evaluate(() => { const g = window.kirbyMelee, c = (g.campaign.run ?? g.campaign.kept)!; Object.assign(c.state.fleet[0], { id: 'hive_kraken', name: undefined, perk: undefined }); g.render(); return c.builtOf('hive_kraken').crew; });
  await page.mouse.move(1, 1);
  await page.locator('#campaign-panel li').first().hover();
  await expect(page.locator('#ship-tip')).toContainText('Great ship');
  await expect(page.locator('#ship-tip')).toContainText(new RegExp(`Crew\\s*${crew}`));
});

test('by keyboard in a long list of ships to build, the focused button is clear of the ones in the corner', async ({ page }) => {
  await noPixels(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  await openGame(page);
  await page.evaluate(() => {
    const g = window.kirbyMelee;
    g.setMode('campaign'); g.campaign.startNew(7);
    Object.assign(g.campaign.run!.state, { blueprints: g.config.ships.map((s) => s.id), metal: 999, crew: 999 });
    g.campaign.showList('ships');
  });
  const corner = (await page.locator('#btn-settings').boundingBox())!;
  let scrolled = 0;
  await page.locator('#map-build-done').focus();
  for (let i = 0; i < 20; i++) {
    await page.keyboard.press('Tab');
    const { bottom, right, top } = await page.evaluate(() => { const { bottom, right } = document.activeElement!.getBoundingClientRect(); return { bottom, right, top: document.querySelector('#map-panel')!.scrollTop }; });
    scrolled = Math.max(scrolled, top);
    if (right > corner.x) expect(bottom).toBeLessThanOrEqual(corner.y);
  }
  expect(scrolled).toBeGreaterThan(0);
});
