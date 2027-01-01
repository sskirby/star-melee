// A tab that was left open on the menu loads the newer release that is out by then (src/app/updates.ts). That the built page
// says its release: unit/vite.config.test.ts. In an online room: integration/online/screens.versions.test.ts.
import { clearReports, counted } from '../../unit/src/telemetry/fakes/reports.ts'; // (first: see there)
import { beforeEach, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, type BareGame } from '../support/bare-game.ts';
import { LEFT_ALONE_MS } from '../../src/app/updates.ts';
import { releaseTag, type Release } from '../../src/browser/release.ts';

const OURS: Release = { id: 'ours', at: 2000 },
  NEWER: Release = { id: 'newer', at: 3000 },
  OLDER: Release = { id: 'older', at: 1000 };

beforeEach(clearReports);

/** The menu of a tab that runs OURS, on a site that by now has `there`. */
async function opened(t: TestContext, there: Release = NEWER, how: Parameters<typeof openGame>[0] = {}) {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const p = await openGame(how);
  p.game.release = OURS;
  const site = {
    page: `<title>Star Melee</title>${releaseTag(there)}`,
    status: 200,
    asked: 0,
    how: undefined as RequestInit | undefined,
    onAsked: () => {},
  };
  t.mock.method(globalThis, 'fetch', async (_: string, how?: RequestInit) => {
    site.asked++;
    site.how = how;
    site.onAsked();
    return new Response(site.page, { status: site.status });
  });
  p.tick();
  /** Nobody touches the game for this long; then it plays a frame, and whatever that asks is answered. */
  const wait = async (ms: number) => {
    t.mock.timers.tick(ms);
    p.tick();
    await new Promise((r) => setImmediate(r));
  };
  return { p, site, wait, reloads: () => p.page.location.reloads };
}

test('a tab left alone on the menu reloads once a newer release is out', async (t) => {
  const { wait, reloads } = await opened(t);
  await wait(LEFT_ALONE_MS);
  assert.equal(reloads(), 1);
});

test('left alone means for ten minutes', () => assert.equal(LEFT_ALONE_MS, 600_000));

test("it asks for the page as the site has it now, not for the browser's copy", async (t) => {
  const { site, wait } = await opened(t);
  await wait(LEFT_ALONE_MS);
  assert.equal(site.how?.cache, 'no-cache');
});

test('it does not even ask while somebody may still be there', async (t) => {
  const { site, wait } = await opened(t);
  await wait(LEFT_ALONE_MS - 1);
  assert.equal(site.asked, 0);
});

for (const type of ['keydown', 'pointerdown', 'wheel']) {
  test(`${type} shows that somebody is there`, async (t) => {
    const { p, wait, reloads } = await opened(t);
    await wait(LEFT_ALONE_MS - 1);
    p.page.window.send(type, { code: 'F2' });
    await wait(1);
    assert.equal(reloads(), 0);
  });
}

test('typing in a text box, which keeps its keys to itself, shows that somebody is there', async (t) => {
  const { p, wait, reloads } = await opened(t);
  await wait(LEFT_ALONE_MS - 1);
  p.page.window.send('keydown', { code: 'KeyA', kept: true });
  await wait(1);
  assert.equal(reloads(), 0);
});

test('somebody who only moves the mouse over the menu is there', async (t) => {
  const { p, wait, reloads } = await opened(t);
  await wait(LEFT_ALONE_MS - 1);
  p.page.window.send('pointermove');
  await wait(1);
  assert.equal(reloads(), 0);
});

test('moving the mouse on the way back to the tab does not put the reload off', async (t) => {
  const { p, wait, reloads } = await opened(t);
  p.hide();
  await wait(LEFT_ALONE_MS);
  p.hide(false);
  p.page.window.send('pointermove');
  await wait(0);
  assert.equal(reloads(), 1);
});

test('somebody who came back and only moves the mouse from then on is there', async (t) => {
  const { p, site, wait, reloads } = await opened(t, OURS);
  p.hide();
  await wait(LEFT_ALONE_MS);
  p.hide(false);
  await wait(5000);
  p.page.window.send('pointermove');
  site.page = releaseTag(NEWER);
  await wait(LEFT_ALONE_MS - 1);
  p.page.window.send('pointermove');
  await wait(1);
  assert.equal(reloads(), 0);
});

test('somebody who comes back while it asks is left in peace', async (t) => {
  const { p, site, wait, reloads } = await opened(t);
  site.onAsked = () => {
    p.page.window.send('pointerdown');
  };
  await wait(LEFT_ALONE_MS);
  assert.deepEqual([site.asked, reloads()], [1, 0]);
});

const BUSY: Record<string, (p: BareGame) => void> = {
  'in a fight': (p) => p.game.startMatch(),
  'in a paused fight': (p) => {
    p.game.startMatch();
    p.press('Escape');
  },
  'on a result': (p) => {
    p.game.startMatch();
    p.destroy(1);
  },
  "on the campaign's map": (p) => {
    p.game.setMode('campaign');
    p.game.campaign.startNew(1);
  },
  'with the settings open': (p) => p.game.openSidePage('settings'),
  'with How to play open': (p) => p.game.openSidePage('howToPlay'),
  "with a mode's options open": (p) => p.game.showOptions(true),
  'with the tweaks editor open': (p) => p.game.openEditor(),
  'with the Play online dialog open': (p) => p.game.lobby.open(),
  'with a notice up that nobody may have read': (p) => p.game.toast('Your opponent left the game.'),
  'with unsaved edits in the closed tweaks editor': (p) => {
    p.game.openEditor();
    p.game.editor!.edits.edit('{}');
    p.game.closeEditor();
    p.game.openSidePage(null);
  },
  'with a start picked for the next campaign': (p) => p.game.campaign.pickStart('any'),
  'with a difficulty picked for the next campaign': (p) => p.game.campaign.pickDifficulty('hard'),
  "while the ark's crew is to fly the battles": (p) => {
    p.game.campaign.crewFlies = true;
  },
  'before the game is up': (p) => {
    p.game.onUp = () => {};
  },
  'out of sight': (p) => p.hide(),
  'in full screen': (p) => {
    Object.assign(p.page.document, { fullscreenElement: {} });
  },
};
for (const [where, go] of Object.entries(BUSY)) {
  test(`it never reloads ${where}`, async (t) => {
    const { p, site, wait } = await opened(t);
    go(p);
    await wait(LEFT_ALONE_MS);
    assert.equal(site.asked, 0);
  });
}

test('it never reloads with an invite in the address, which that would follow', async (t) => {
  const { site, wait } = await opened(t, NEWER, { query: '?join=ABCDE' });
  await wait(LEFT_ALONE_MS);
  assert.equal(site.asked, 0);
});

test("it never reloads while the player's tweaks are off, as what is picked then is not saved", async (t) => {
  const { p, site, wait } = await opened(t);
  Object.assign(p.game.tweaks, { tweaksOff: true, saved: 1 });
  await wait(LEFT_ALONE_MS);
  assert.equal(site.asked, 0);
});

test('a player whose tweaks are on gets the newer release too', async (t) => {
  const { p, wait, reloads } = await opened(t);
  Object.assign(p.game.tweaks, { tweaksOff: false, saved: 1 });
  await wait(LEFT_ALONE_MS);
  assert.equal(reloads(), 1);
});

/** Set off on a campaign, and go back to the menu. */
const beganCampaign = (p: BareGame) => {
  p.game.setMode('campaign');
  p.game.campaign.startNew(1);
  p.tick(); // (a player sees the map for a frame at least, without which the menu may not be drawn anew)
  p.game.showMenu();
};

test('a campaign that is saved does not stop it', async (t) => {
  const { p, wait, reloads } = await opened(t);
  beganCampaign(p);
  await wait(LEFT_ALONE_MS);
  assert.equal(reloads(), 1);
});

test('a campaign given up on the usual difficulty does not stop it', async (t) => {
  const { p, wait, reloads } = await opened(t);
  beganCampaign(p);
  p.game.campaign.held('newCampaign');
  await wait(LEFT_ALONE_MS);
  assert.equal(reloads(), 1);
});

/** The browser has no room left for the campaign. Returns what makes room again. */
function fillStorage({ page: { localStorage } }: BareGame): () => void {
  const { setItem } = localStorage;
  localStorage.setItem = (key, value) => {
    if (key === 'starMelee.campaign') throw new Error('QuotaExceededError');
    setItem(key, value);
  };
  return () => {
    localStorage.setItem = setItem;
  };
}

test("it stays while the browser's storage is too full for the campaign, and reloads once that is saved", async (t) => {
  const { p, wait, reloads } = await opened(t),
    makeRoom = fillStorage(p);
  beganCampaign(p);
  await wait(LEFT_ALONE_MS);
  assert.equal(reloads(), 0);
  makeRoom();
  beganCampaign(p);
  await wait(LEFT_ALONE_MS);
  assert.equal(reloads(), 1);
});

test('a tab that comes back into view after long reloads at once', async (t) => {
  const { p, wait, reloads } = await opened(t);
  p.hide();
  await wait(LEFT_ALONE_MS);
  p.hide(false);
  await wait(0);
  assert.equal(reloads(), 1);
});

for (const [what, there] of Object.entries({
  'the same release': OURS,
  'an older release': OLDER,
  'a copy that is no release': { id: 'dev', at: 3000 },
})) {
  test(`it stays if the site has ${what}`, async (t) => {
    const { site, wait, reloads } = await opened(t, there);
    await wait(LEFT_ALONE_MS);
    assert.deepEqual([site.asked, reloads()], [1, 0]);
  });
}

const NO_ANSWER: Record<string, (site: { page: string; status: number; onAsked(): void }) => void> = {
  'there is no connection': (site) => {
    site.onAsked = () => {
      throw new TypeError('Failed to fetch');
    };
  },
  'the site is in trouble': (site) => {
    site.status = 503;
  },
  'another page answers, as in a hotel': (site) => {
    site.page = '<title>Welcome!</title>';
  },
};
for (const [when, fail] of Object.entries(NO_ANSWER)) {
  test(`it stays if ${when}`, async (t) => {
    const { site, wait, reloads } = await opened(t);
    fail(site);
    await wait(LEFT_ALONE_MS);
    assert.deepEqual([site.asked, reloads()], [1, 0]);
  });
}

test('it asks again only after as long', async (t) => {
  const { site, wait } = await opened(t, OURS);
  await wait(LEFT_ALONE_MS);
  await wait(LEFT_ALONE_MS - 1);
  assert.equal(site.asked, 1);
  await wait(1);
  assert.equal(site.asked, 2);
});

test('it asks again soon if the connection was not back yet', async (t) => {
  const { site, wait, reloads } = await opened(t);
  NO_ANSWER['there is no connection'](site);
  await wait(LEFT_ALONE_MS);
  site.onAsked = () => {};
  await wait(10_000);
  assert.equal(reloads(), 1);
});

test('it gives the connection ten seconds to come back before it asks again', async (t) => {
  const { site, wait } = await opened(t);
  NO_ANSWER['there is no connection'](site);
  await wait(LEFT_ALONE_MS);
  await wait(9999);
  assert.equal(site.asked, 1);
});

test('without a connection it soon asks no more often than usual', async (t) => {
  const { site, wait } = await opened(t);
  NO_ANSWER['there is no connection'](site);
  await wait(LEFT_ALONE_MS);
  for (let i = 0; i < 20; i++) await wait(10_000);
  assert.equal(site.asked, 3);
});

test('a tab that comes back into view asks again at once', async (t) => {
  const { p, site, wait } = await opened(t, OURS);
  await wait(LEFT_ALONE_MS);
  p.hide();
  p.hide(false);
  await wait(0);
  assert.equal(site.asked, 2);
});

test('it reloads once for a release, even if that brought the old page again', async (t) => {
  const { wait, reloads } = await opened(t);
  await wait(LEFT_ALONE_MS);
  await wait(LEFT_ALONE_MS);
  assert.equal(reloads(), 1);
});

test('it reloads again for the release after that', async (t) => {
  const { site, wait, reloads } = await opened(t);
  await wait(LEFT_ALONE_MS);
  site.page = releaseTag({ id: 'newest', at: 4000 });
  await wait(LEFT_ALONE_MS);
  assert.equal(reloads(), 2);
});

test('it stays in a browser that keeps nothing', async (t) => {
  const { p, wait, reloads } = await opened(t);
  p.page.sessionStorage.setItem = () => {
    throw new Error('blocked');
  };
  await wait(LEFT_ALONE_MS);
  assert.equal(reloads(), 0);
});

test('a copy that is no release never asks', async (t) => {
  const { p, site, wait } = await opened(t);
  p.game.release = { id: 'dev', at: 0 };
  await wait(LEFT_ALONE_MS);
  assert.equal(site.asked, 0);
});

/** The page after a reload for NEWER, which turned out to be `release`. */
async function reloaded(release: Release) {
  const p = await openGame();
  p.page.sessionStorage.setItem('starMelee.updatedTo', NEWER.id);
  p.game.release = release;
  p.tick(2);
}

test('a reload that brought the new release is counted once', async () => {
  await reloaded(NEWER);
  assert.deepEqual(
    counted.filter((c) => c === 'updated-by-itself'),
    ['updated-by-itself'],
  );
});

test('a reload that brought the old page again is not counted', async () => {
  await reloaded(OURS);
  assert.ok(!counted.includes('updated-by-itself'));
});
