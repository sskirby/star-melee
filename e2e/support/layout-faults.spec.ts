// What the check of the layouts (e2e/support/layout.ts) calls a fault, each on a small page made for it. The screens of the game: e2e/ui/layout.*.spec.ts.
import { expect, test } from './fixtures.ts';
import { layoutFaults } from './layout.ts';
import type { Page } from '@playwright/test';

test.use({ viewport: { width: 400, height: 300 } });

/** A page, and the words of its fault ('' if it has none). */
const PAGES: Record<string, [html: string, fault: string]> = {
  'a button under something else': [
    '<button style="position:absolute;top:50px;left:50px">Go</button><div id="note" style="position:absolute;top:40px;left:70px;width:99px;height:50px"></div>',
    '#note covers button "Go"',
  ],
  'a button that is only half on the screen': [
    '<button aria-label="Go" style="position:fixed;top:285px;width:40px;height:40px"></button>',
    'button "Go" can\'t be brought into view, 25 px of it',
  ],
  'a button cut in two by its box': [
    '<div style="height:20px;overflow:hidden"><button style="display:block;height:40px;margin-top:-10px">Go</button></div>',
    'button "Go" can\'t be brought into view, 10 px of it',
  ],
  'words over other words': [
    '<b style="position:absolute;top:9px;left:9px">Crew 12</b><i style="position:absolute;top:12px;left:30px">Energy 20</i>',
    'b "Crew 12" and i "Energy 20" are drawn over each other',
  ],
  'words cut off': [
    '<p style="width:50px;overflow:hidden;white-space:nowrap">A long line of words</p>',
    'p "A long line of words" is cut off',
  ],
  'words that reach out of their button': [
    '<button style="width:50px;height:30px;padding:0;white-space:nowrap;text-align:left">A long line of words</button>',
    'button "A long line of words" reaches out of button',
  ],
  'words off the screen': [
    '<b style="position:absolute;top:9px;left:380px;white-space:nowrap">Crew 12</b>',
    'b "Crew 12" is off the screen',
  ],
  'words above the top of what scrolls': [
    '<div id="page" style="position:absolute;inset:0;overflow:auto"><p style="position:absolute;top:-30px;margin:0">Gone</p></div>',
    '#page p "Gone" is before the start of #page',
  ],
  'a list that scrolls sideways': [
    '<div id="list" style="width:200px;height:60px;overflow:auto"><div style="width:250px;height:9px"></div></div>',
    '#list scrolls sideways, by 50',
  ],
  'a list with room for next to nothing': [
    '<div id="list" style="height:30px;overflow:auto"><p style="height:90px;margin:0"></p></div>',
    '#list is only 30 px high',
  ],
  'two boxes to keep clear of over each other': [
    '<div id="a" data-keep-clear style="position:absolute;width:50px;height:50px"></div><div id="b" data-keep-clear style="position:absolute;left:40px;width:50px;height:50px"></div>',
    '#a and #b lie over each other',
  ],
  'a button cut off in a box that only a script could scroll': [
    '<div style="height:60px;overflow:hidden"><p style="height:90px;margin:0"></p><button aria-label="Go" style="width:40px;height:30px"></button></div>',
    'button "Go" can\'t be brought into view, 60 px of it',
  ],
  'a button of only an icon over words': [
    '<b style="position:absolute;top:9px;left:9px">Crew 12</b><button aria-label="Go" style="position:absolute;top:12px;left:30px;width:40px;height:30px"></button>',
    'b "Crew 12" and button "Go" are drawn over each other',
  ],
  'words over a button that let the mouse through': [
    '<button aria-label="Go" style="position:absolute;top:9px;left:9px;width:90px;height:40px"></button><b style="position:absolute;top:12px;left:30px;pointer-events:none">READY</b>',
    'b "READY" and button "Go" are drawn over each other',
  ],
  'a name of which only the ellipsis is left': [
    '<b style="display:block;width:20px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis">Player 1</b>',
    'b "Player 1" is cut to 20 px',
  ],
  'a box to type in with no room for words': [
    '<input id="name" style="width:60px;padding:0 24px;border:0;box-sizing:border-box">',
    '#name has only 12 px for its words',
  ],
  'words that run into the box beside them': [
    '<div style="position:absolute;inset:0;overflow:auto"><p style="position:absolute;top:9px;left:9px;margin:0">Waiting for the host</p><div id="sheet" style="position:absolute;top:0;left:99px;width:99px;height:99px;border:1px solid"></div></div>',
    'p "Waiting for the host" runs into #sheet',
  ],
  'a button that a list has to be scrolled to': [
    '<div style="height:60px;overflow:auto"><p style="height:90px"></p><button>Go</button></div>',
    '',
  ],
  'words that scroll under a bar of buttons': [
    '<div style="position:absolute;inset:0;overflow:auto"><p style="margin:285px 0 200px">Far down</p><b style="position:sticky;bottom:0;display:block">Fight</b></div>',
    '',
  ],
  'words shortened with an ellipsis': [
    '<p style="width:50px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis">A long line of words</p>',
    '',
  ],
  'what lies under another screen': [
    '<div class="veil"></div><div style="position:absolute;inset:0"><button>Go</button></div><div class="veil"></div><div style="position:absolute;inset:0"><button>Back</button></div>',
    '',
  ],
};

for (const [what, [html, fault]] of Object.entries(PAGES)) {
  test(`${what} is ${fault ? 'a' : 'no'} fault`, async ({ page }) => {
    await page.setContent(`<!doctype html><body style="margin:0;font:16px sans-serif">${html}`);
    expect((await layoutFaults(page))[0] ?? '').toBe(fault);
  });
}

/** A page with the menu's screen alone, which holds this and scrolls. */
const setMenuHolding = (page: Page, html: string) =>
  page.setContent(
    `<!doctype html><div class="veil"></div><div id="menu" style="position:absolute;inset:0;overflow:auto">${html}</div>`,
  );

test('what has to be scrolled is a fault where all of it should fit', async ({ page }) => {
  await setMenuHolding(page, '<p style="height:340px;margin:0"></p>');
  expect(await layoutFaults(page)).toEqual([]);
  expect(await layoutFaults(page, { fits: true })).toEqual(['#menu has to be scrolled, by 40']);
});

test("so are the menu's columns where they have to be scrolled in their room", async ({ page }) => {
  await setMenuHolding(
    page,
    '<div id="players-room" style="height:200px;overflow:auto"><p style="height:240px;margin:0"></p></div>',
  );
  expect(await layoutFaults(page, { fits: true })).toEqual(['#players-room has to be scrolled, by 40']);
});
