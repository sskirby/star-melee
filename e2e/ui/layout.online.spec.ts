// The layout of matches and gauntlets online, at every size that we support (layout.set-up.ts). For a new screen, or a new state of one that can hold more than before,
// add a line to the test of its part of the game, with as much on it as there can be: that takes a tenth of a second, a test of its own several seconds.
//
// A test here is a walk through many screens, as opening the page is what takes the time. A failure names the screen and the size.
import { expect, test } from '../support/fixtures.ts';
import type { Page } from '@playwright/test';
import type { Received, StartInfo } from '../../src/online/protocol.ts';
import { onEachDevice, PAUSE_SIZES, open, dropRule, longestWays } from './layout.set-up.ts';
import type { PlayerNumber } from '../../src/config/players.ts';

onEachDevice(({ device, look, soundOn }) => {
  /** Online as `me` (-1 watches), with someone who has the longest name there can be, and no real connection. */
  const withRival = (page: Page, me = 0) =>
    page.evaluate((me) => {
      const g = window.starMelee;
      if (g.online) g.goingOnline.leave();
      g.goingOnline.connect(window.silentLink(), me as PlayerNumber, 'ABCDEF');
      for (const who of [0, 1])
        if (who !== me) g.online!.receive({ type: 'name', who, name: 'W'.repeat(16) } as Received);
      g.online!.inTouch.rtt = 238; // (with so many watching, the longest that the status line gets)
      g.online!.watchers = 8;
      g.render();
    }, me);
  const startOnline = (page: Page, mode: 'duel' | 'gauntlet') =>
    page.evaluate((mode) => {
      const g = window.starMelee,
        long = [...g.config.ships].sort((a, b) => b.name.length - a.name.length)[0].id;
      g.online!.beginMatch({
        seed: 1,
        mode,
        ships: [long, long],
        teams: null,
        arena: { hazards: 'normal', rule: null },
        delayTicks: 3,
        tune: g.config.net,
        hashEvery: 60,
        countdown: 0,
      } as StartInfo);
      g.online!.fight.hostTicks!.resyncs = 3;
      g.tick(1 / 60);
    }, mode);
  /** Both are ready for a duel, and the other has switched away. */
  const readyWithOtherAway = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee;
      g.setMyName('W'.repeat(16));
      g.online!.receive({ type: 'away', who: 1, away: true } as Received);
      g.setMode('duel');
      for (const p of g.picks) p.ready = true;
      g.render();
    });
  const unready = (page: Page) =>
    page.evaluate(() => {
      for (const p of window.starMelee.picks) p.ready = false;
    });
  /** A player's room: both are ready for a duel, and the other has switched away. */
  const lookAtBothReady = async (page: Page) => {
    await readyWithOtherAway(page);
    await look(page, 'both ready, one away', { fits: 'everywhere' });
    await unready(page);
  };
  /** One of the two seats can be taken. */
  const freeASeat = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee;
      Object.defineProperty(g.online!, 'waiting', { value: true, configurable: true, writable: true });
      g.render();
    });
  const fillTheSeat = (page: Page) =>
    page.evaluate(() => {
      Object.assign(window.starMelee.online!, { waiting: false });
    });
  /** A watcher's room, where one of the two seats can be taken. */
  const lookAtFreeSeat = async (page: Page) => {
    await freeASeat(page);
    await expect(page.locator('#btn-take-seat')).toBeVisible();
    await look(page, 'watching: a free seat', { fits: 'everywhere' });
    await fillTheSeat(page);
  };
  const setFightRule = (page: Page, id: string) =>
    page.evaluate((id) => {
      const g = window.starMelee;
      g.fightRule = g.config.game.arenaRules.find((r) => r.id === id)!;
      g.render();
    }, id);
  /** The other player's keys have not come for a while. */
  const stall = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee;
      g.config.net.connectTimeoutSeconds = 20;
      g.online!.fight.pace.stalled = g.online!.fight.pace.waitShown = 5;
      g.online!.other.heard = performance.now() - 5000;
      g.render();
    });
  /** The duel, and then with the other player's keys not coming. */
  const lookAtStalledDuel = async (page: Page, who: string) => {
    await look(page, `${who}duel`);
    await stall(page);
    await expect(page.locator('#net-wait')).toBeVisible();
    await look(page, `${who}duel, waiting for the other`);
    await setFightRule(page, 'slippery');
    await look(page, `${who}duel with a special rule, waiting`);
    await dropRule(page);
  };
  /** The other player has paused, and the keys still don't come. */
  const pauseByOther = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee;
      Object.assign(g.online!.fight.hostTicks!, { paused: true, pausedBy: 1 });
      g.setOverlay('pause');
    });
  const loseTheOther = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee;
      Object.assign(g.online!, { guestLost: true });
      g.render();
    });
  const findTheOther = (page: Page) =>
    page.evaluate(() => {
      Object.assign(window.starMelee.online!, { guestLost: false });
    });
  const lookAtLostInPause = async (page: Page, who: string) => {
    await loseTheOther(page);
    await expect(page.locator('#net-wait')).toContainText('lost connection');
    await look(page, `${who}duel, waiting in a pause, lost`, { sizes: PAUSE_SIZES[device] });
    await findTheOther(page);
  };
  const otherIsAway = (page: Page, away: boolean) =>
    page.evaluate((away) => window.starMelee.online!.receive({ type: 'away', who: 1, away } as Received), away);
  const keysComeAgain = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee;
      g.online!.fight.pace.stalled = g.online!.fight.pace.waitShown = 0;
      g.render();
    });
  const playOn = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee;
      g.online!.fight.hostTicks!.paused = false;
      g.setOverlay(null);
    });
  /** The pause while the other has switched away, is back, and plays on time again. The fight goes on afterwards. */
  const lookAtPauseOnline = async (page: Page, who: string) => {
    await otherIsAway(page, true);
    await look(page, `${who}duel, waiting in a pause, switched away`, { sizes: PAUSE_SIZES[device] });
    await otherIsAway(page, false);
    await look(page, `${who}duel, waiting in a pause`, { sizes: PAUSE_SIZES[device] });
    await keysComeAgain(page);
    await look(page, `${who}duel, paused`);
    await playOn(page);
  };
  const lookAtOver = async (page: Page, screen: string) => {
    await expect(page.locator('#over')).toBeVisible();
    await look(page, screen);
  };
  const playDuelToItsEnd = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee,
        w = g.world!;
      w.damageShip(w.ships[0], 9999);
      while (!w.over) w.step([]);
      g.showResult();
    });
  const lookAtDuelOver = async (page: Page, who: string) => {
    await playDuelToItsEnd(page);
    await lookAtOver(page, `${who}duel, over`);
  };
  const winFirstFightOnline = (page: Page) =>
    page.evaluate(() => window.starMelee.coop.fightOver({ crew: [5, 0, 0, 0] } as never));
  const loseBothInNextFight = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee;
      while (g.coop.run!.choosing) for (const i of [0, 1]) g.coop.run!.pick(i as PlayerNumber, 0);
      g.coop.fightOver({ crew: [0, 0, 5, 5] } as never);
    });
  /** A run of two online: between its first two fights, and once both ships are lost in the second. */
  const lookAtRunOnline = async (page: Page, who: string) => {
    await startOnline(page, 'gauntlet');
    await winFirstFightOnline(page);
    await expect(page.locator('#gauntlet-between')).toBeVisible();
    await look(page, `${who}between two fights`);
    await loseBothInNextFight(page);
    await lookAtOver(page, `${who}gauntlet, over`);
  };
  /** A melee of two fleets over a convoy, with a special rule. */
  const startConvoyOnline = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee,
        long = [...g.config.ships]
          .sort((a, b) => b.name.length - a.name.length)
          .slice(0, 2)
          .map((s) => s.id);
      g.online!.beginMatch({
        seed: 1,
        mode: 'melee',
        ships: long,
        teams: [long, long],
        sides: [0, 1],
        goal: { kind: 'convoy', attackers: 0 },
        pilots: [{ human: true }, { human: true }],
        arena: { hazards: 'normal', rule: 'slippery' },
        delayTicks: 3,
        tune: g.config.net,
        hashEvery: 60,
        countdown: 0,
      } as unknown as StartInfo);
      g.tick(1 / 60);
    });
  /** A melee with the clock of a goal, which has two lines. */
  const lookAtConvoyOnline = async (page: Page, what: string) => {
    await startConvoyOnline(page);
    await expect(page.locator('#hold-clock')).toBeVisible();
    await expect(page.locator('#fight-rule')).toBeVisible();
    await look(page, what);
  };

  test('an online match, for a player and for who watches', async ({ page }) => {
    await open(page);
    await soundOn(page);

    await withRival(page, 0);
    await lookAtBothReady(page);
    await startOnline(page, 'duel');
    await lookAtStalledDuel(page, '');
    await pauseByOther(page);
    await lookAtPauseOnline(page, '');
    await lookAtDuelOver(page, '');
    await lookAtRunOnline(page, '');

    await withRival(page, -1);
    await lookAtFreeSeat(page);
    await startOnline(page, 'duel');
    await lookAtStalledDuel(page, 'watching: ');
    await pauseByOther(page);
    await lookAtLostInPause(page, 'watching: '); // (only a watcher is told so)
    await lookAtPauseOnline(page, 'watching: ');
    await lookAtDuelOver(page, 'watching: ');
    await lookAtRunOnline(page, 'watching: ');

    await withRival(page, 1);
    await lookAtConvoyOnline(page, 'a convoy between two teams');
    await withRival(page, -1);
    await lookAtConvoyOnline(page, 'watching: a convoy between two teams');
  });

  /** A run of two online, in its second fight, whose mission then fails. */
  const failAMissionOnline = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee,
        [a, b] = [...g.config.ships].sort((a, b) => b.name.length - a.name.length);
      g.online!.beginMatch({
        seed: 5,
        at: 1,
        mode: 'gauntlet',
        ships: [a.id, b.id],
        teams: null,
        arena: { hazards: 'normal', rule: null },
        delayTicks: 3,
        tune: g.config.net,
        hashEvery: 60,
        countdown: 0,
      } as StartInfo);
      const run = g.coop.run!;
      run.finishFight([9, 9]);
      while (run.choosing) for (const i of [0, 1]) run.pick(i as PlayerNumber, 0);
      g.coop.fightOver({ crew: [9, 0, 0, 0], failed: true });
    });
  /** How far down the screen an edge of the last of these is. */
  const edgeOf = (page: Page, selector: string, edge: 'top' | 'bottom') =>
    page
      .locator(selector)
      .last()
      .evaluate((el, edge) => el.getBoundingClientRect()[edge], edge);

  test('between two fights of a gauntlet online', async ({ page }) => {
    await open(page);
    await soundOn(page);
    await withRival(page);
    await failAMissionOnline(page);
    await longestWays(page);
    await expect(page.locator('#gauntlet-between .towed')).toBeVisible();
    await look(page, 'the choice of a way online, after a failed mission', { fits: 'but on phones' });
    if (device === 'computer') return;
    // (On the lowest phones only the button to leave has to be scrolled to.)
    await page.setViewportSize({ width: 667, height: 311 });
    expect(await edgeOf(page, '#gauntlet-between .ways button', 'bottom')).toBeLessThan(
      await edgeOf(page, '#net-info', 'top'),
    );
    await expect(page.locator('#btn-fly')).toBeInViewport({ ratio: 1 });
  });

  /** The other player says goodbye. */
  const otherLeaves = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee;
      g.online!.receive({ type: 'bye' } as Received);
      g.tick(1 / 60);
    });

  /** The guest is lost, and the room, with two watching, is open again. */
  const reopenRoom = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee;
      Object.defineProperty(g.online, 'watcherCount', { value: 2 });
      g.lobby.reopen(window.silentLink(), 'ABCDEF', 'Sam lost the connection and did not come back.', 'back');
      g.setOverlay('online');
    });

  test('when the other player is gone', async ({ page }) => {
    await open(page);
    await soundOn(page);
    await withRival(page);
    // In the room, which stays open.
    await reopenRoom(page);
    await expect(page.locator('#room-watchers')).toBeVisible();
    await look(page, 'the room, open again', { fits: 'everywhere' });

    await page.evaluate(() => window.starMelee.showMenu());
    await withRival(page);
    await startOnline(page, 'duel');
    await otherLeaves(page);
    await expect(page.locator('#stopped')).toContainText('left the game');
    await look(page, 'gone in a duel');

    await page.evaluate(() => window.starMelee.showMenu());
    await withRival(page);
    await startOnline(page, 'gauntlet');
    await winFirstFightOnline(page);
    await otherLeaves(page);
    await expect(page.locator('#gauntlet-between')).toContainText('left the game');
    await look(page, 'gone in a run, between two fights');
  });
});
