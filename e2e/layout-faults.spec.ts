// What the check of the layouts (e2e/layout.ts) calls a fault, each on a small page made for it. The screens of the game: e2e/layout.spec.ts.
import { expect, test } from './fixtures.ts';
import { layoutFaults } from './layout.ts';

test.use({ viewport: { width: 400, height: 300 } });

/** A page, and the words of its fault ('' if it has none). */
const PAGES: Record<string, [html: string, fault: string]> = {
  'a button under something else': ['<button style="position:absolute;top:50px;left:50px">Go</button><div id="note" style="position:absolute;top:40px;left:70px;width:99px;height:50px"></div>', '#note covers button "Go"'],
  'a button that is only half on the screen': ['<button aria-label="Go" style="position:fixed;top:285px;width:40px;height:40px"></button>', 'button "Go" can\'t be brought into view, 25 px of it'],
  'a button cut in two by its box': ['<div style="height:20px;overflow:hidden"><button style="display:block;height:40px;margin-top:-10px">Go</button></div>', 'button "Go" can\'t be brought into view, 10 px of it'],
  'words over other words': ['<b style="position:absolute;top:9px;left:9px">Crew 12</b><i style="position:absolute;top:12px;left:30px">Energy 20</i>', 'b "Crew 12" and i "Energy 20" are drawn over each other'],
  'words cut off': ['<p style="width:50px;overflow:hidden;white-space:nowrap">A long line of words</p>', 'p "A long line of words" is cut off'],
  'words that reach out of their button': ['<button style="width:50px;height:30px;padding:0;white-space:nowrap;text-align:left">A long line of words</button>', 'button "A long line of words" reaches out of button'],
  'words off the screen': ['<b style="position:absolute;top:9px;left:380px;white-space:nowrap">Crew 12</b>', 'b "Crew 12" is off the screen'],
  'words above the top of what scrolls': ['<div id="page" style="position:absolute;inset:0;overflow:auto"><p style="position:absolute;top:-30px;margin:0">Gone</p></div>', '#page p "Gone" is before the start of #page'],
  'a list that scrolls sideways': ['<div id="list" style="width:200px;height:60px;overflow:auto"><div style="width:250px;height:9px"></div></div>', '#list scrolls sideways, by 50'],
  'a list with room for next to nothing': ['<div id="list" style="height:30px;overflow:auto"><p style="height:90px;margin:0"></p></div>', '#list is only 30 px high'],
  'two boxes to keep clear of over each other': ['<div id="a" data-keep-clear style="position:absolute;width:50px;height:50px"></div><div id="b" data-keep-clear style="position:absolute;left:40px;width:50px;height:50px"></div>', '#a and #b lie over each other'],
  'a button that a list has to be scrolled to': ['<div style="height:60px;overflow:auto"><p style="height:90px"></p><button>Go</button></div>', ''],
  'words that scroll under a bar of buttons': ['<div style="position:absolute;inset:0;overflow:auto"><p style="margin:285px 0 200px">Far down</p><b style="position:sticky;bottom:0;display:block">Fight</b></div>', ''],
  'words shortened with an ellipsis': ['<p style="width:50px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis">A long line of words</p>', ''],
  'what lies under another screen': ['<div style="position:absolute;inset:0"><div class="veil"></div><button>Go</button></div><div style="position:absolute;inset:0"><div class="veil"></div><button>Back</button></div>', ''],
};

for (const [what, [html, fault]] of Object.entries(PAGES)) {
  test(`${what} is ${fault ? 'a' : 'no'} fault`, async ({ page }) => {
    await page.setContent(`<!doctype html><body style="margin:0;font:16px sans-serif">${html}`);
    expect((await layoutFaults(page))[0] ?? '').toBe(fault);
  });
}

test('what has to be scrolled is a fault where all of it should fit', async ({ page }) => {
  await page.setContent('<!doctype html><div id="menu" style="position:absolute;inset:0;overflow:auto"><div class="veil"></div><p style="height:340px;margin:0"></p></div>');
  expect(await layoutFaults(page)).toEqual([]);
  expect(await layoutFaults(page, { fits: true })).toEqual(['#menu has to be scrolled, by 40']);
});
