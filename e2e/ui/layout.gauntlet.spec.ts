// The layout of a gauntlet, between its fights and after it, at every size that we support (layout.set-up.ts). For a new screen, or a new state of one that can hold more than before,
// add a line to the test of its part of the game, with as much on it as there can be: that takes a tenth of a second, a test of its own several seconds.
//
// A test here is a walk through many screens, as opening the page is what takes the time. A failure names the screen and the size.
import { expect, startMatch, test } from '../support/fixtures.ts';
import type { Page } from '@playwright/test';
import type { OnlineSession } from '../../src/online/online.ts';
import { loadConfig } from '../../src/config/config.ts';
import { upgradeById, type Offer } from '../../src/gauntlet/gauntlet.ts';
import { readJson } from '../../unit/support/read-json.ts';
import { showConvoy } from '../support/missions.ts';
import { onEachDevice, open, goOnline, keepTenBestRuns, addWingman, longestWays } from './layout.set-up.ts';
import type { PlayerNumber } from '../../src/config/players.ts';

onEachDevice(({ device, look, soundOn }) => {
  const sitTogether = (page: Page) => page.evaluate(() => window.starMelee.coop.setTogether(true));

  /** The longest choices that can meet: this ship's signature, two upgrades, and the most wordy special in place of `own`. */
  const longestOffers = (ship: string, own: string): Offer[] => {
    const config = loadConfig(readJson),
      { does } = config.campaign.blueprints.grafts;
    const from = Object.keys(does).reduce((a, b) => (does[b].length > does[a].length ? b : a));
    return [`signature:${ship}`, 'swing', 'armor', `graft:${from}`].map((id) => {
      const upgrade = upgradeById(config, id)!;
      return {
        upgrade: upgrade.graft ? { ...upgrade, description: `${does[from]}. In place of your ${own}` } : upgrade,
      };
    });
  };
  /** Every ship has its longest record. */
  const keepLongestShipRecords = (page: Page) =>
    page.addInitScript(
      (ids) =>
        localStorage.setItem(
          'starMelee.gauntletShips',
          JSON.stringify(Object.fromEntries(ids.map((id) => [id, { points: 88888, cleared: true }]))),
        ),
      loadConfig(readJson).ships.map((s) => s.id),
    );
  const beginRun = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee;
      g.choose(0 as PlayerNumber, 'talon_interceptor');
      g.startMatch({ seed: 5 });
      g.tick(1 / 60);
    });
  /** The run has six wins and all the upgrades that it can have, and these are on offer. */
  const offerAfterSixWins = (page: Page, offers: Offer[]) =>
    page.evaluate((offers) => {
      const g = window.starMelee,
        run = g.gauntlet.run!,
        w = g.world!;
      const left = ['reactor', 'focus', 'bunks', 'engine', 'stripped', 'armor'];
      while (run.won < 6) {
        run.finishFight(9);
        for (; run.choosing; run.take(0))
          if (run.offers.length) {
            const id = left.shift();
            run.offers = [id ? { upgrade: run.rules.upgrades.find((u) => u.id === id)! } : { repair: 0 }];
          }
      }
      w.ships[0].invuln = 99;
      w.damageShip(w.ships[1], 999);
      for (let i = 0; i < 230; i++) g.tick(1 / 60);
      run.offers = offers;
      g.render();
    }, offers);
  /** The second way is a tug of war, which says most of how it stands. */
  const takeSecondWay = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee;
      g.gauntlet.choose(1);
      g.tick(1 / 60);
    });
  /** A convoy raid has a line more than the other missions. */
  const showConvoyRaid = async (page: Page) => {
    await showConvoy(page, { wrecks: [], tug: undefined });
    await page.evaluate(() => {
      const g = window.starMelee,
        { stop } = g.gauntlet.run!;
      g.world!.convoys[0].wins = 2;
      stop.mission = { id: 'convoy', worth: 10 };
      g.render();
      g.tick(1 / 60);
    });
  };
  /** The run is lost by a crash, with runs that could not be sent: one after three tries, one for its name. */
  const loseRunUnsent = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee;
      g.quitMatch();
      g.startMatch({ seed: 5 });
      const w = g.world!,
        [me] = w.ships;
      w.damageShip(me, 999, { crash: { what: 'centralBody', speed: 999 } });
      for (let i = 0; i < 230; i++) g.tick(1 / 60);
      const run = (g.gauntlet.toSend = {
          release: 'a'.repeat(40),
          ship: 'talon_interceptor',
          seed: 1,
          picks: [],
          keys: 'AAAA',
          points: 9,
        }),
        older = { ...run, seed: 2 },
        { leaderboard } = g.gauntlet;
      leaderboard.sending = 'down';
      leaderboard.unsent.add(run, 'Sam R');
      leaderboard.unsent.change(run, { tries: 3 });
      leaderboard.unsent.add(older, 'Rude');
      leaderboard.unsent.change(older, { badName: true });
      g.render();
    });
  /** The run has its place among others, under the longest names. */
  const tellPlaceAmongLongNames = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee;
      g.gauntlet.listThen = Array.from({ length: 30 }, (_, i) => ({
        id: i,
        name: 'W'.repeat(16),
        ship: 'variable_kestrel',
        points: 39 - i,
        won: 8,
        of: 8,
        upgrades: [],
        repairs: 0,
        at: 0,
        balance: null,
      }));
      g.render();
    });
  /** A send has been pressed without a name, which is said under the form. */
  const sendWithoutName = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee;
      g.gauntlet.leaderboard.unsent.write([]);
      g.gauntlet.leaderboard.sending = 'nameless';
      g.render();
    });
  /** With a wingman on phones, as a second person would need a keyboard. */
  const takeSecondSeat = device === 'touch' ? addWingman : sitTogether;
  /** Win fights of a run of two until it has `won`, each ending with this crew, taking upgrades that all differ on both sides. */
  const winFightsOfTwo = (page: Page, won: number, crew: [number, number]) =>
    page.evaluate(
      ({ won, crew }) => {
        const run = window.starMelee.coop.run!;
        while (run.won < won) {
          run.finishFight(crew);
          while (run.choosing)
            for (const i of [0, 1])
              run.pick(
                i as PlayerNumber,
                run.ways.length
                  ? 0
                  : run.offers(i as PlayerNumber).findLastIndex((o) => 'upgrade' in o && !o.upgrade.graft),
              );
        }
      },
      { won, crew },
    );
  /**
   * A ship of the run of two is lost in the fight that is on, and these are on offer to each. With `alone`, the choice is
   * for the lost ship, so there is the most to say.
   */
  const offerAfterLosingAShip = (page: Page, offers: Offer[][], alone: boolean) =>
    page.evaluate(
      ({ offers, alone }) => {
        const g = window.starMelee,
          run = g.coop.run!;
        for (const s of g.world!.ships.slice(1)) g.world!.damageShip(s, 999);
        while (g.state === 'playing') g.tick(1 / 60);
        offers.forEach((own, i) => {
          run.runs[i].offers = own;
        });
        if (alone) g.coop.choosingFor = 1 as PlayerNumber;
        g.render();
      },
      { offers, alone },
    );
  const takeSecondWayForTwo = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee;
      for (const i of [0, 1]) g.coop.choose(i as PlayerNumber, 1);
    });

  test('between the fights of a gauntlet, and after it', async ({ page }) => {
    await keepTenBestRuns(page, ['reactor']);
    await keepLongestShipRecords(page);
    await open(page);
    await soundOn(page);
    await page.evaluate(() => window.starMelee.setMode('gauntlet'));
    await look(page, 'the menu of a gauntlet with records');
    await beginRun(page);
    await look(page, 'a fight of a run');
    await offerAfterSixWins(page, longestOffers('ravager_hulk', 'Boarding Harpoons'));
    await expect(page.locator('#gauntlet-between .offers button')).toHaveCount(4);
    await look(page, 'the choice', { fits: 'everywhere' });
    await longestWays(page);
    await look(page, 'the choice of a way', { fits: 'everywhere' });
    await takeSecondWay(page);
    await expect(page.locator('#hold-clock')).toBeVisible();
    await look(page, 'a mission of a run');
    await showConvoyRaid(page);
    await expect(page.locator('#hold-clock')).toContainText('got away');
    await look(page, 'a convoy raid of a run');
    await loseRunUnsent(page);
    await expect(page.locator('#send-run')).toContainText('Send again');
    await look(page, 'the end of a run', { fits: 'everywhere' });
    await tellPlaceAmongLongNames(page);
    await expect(page.locator('#over .place')).toContainText('this season');
    await look(page, 'the end of a run with its place', { fits: 'everywhere' });
    await sendWithoutName(page);
    await look(page, 'the end of a run that wants a name', { fits: 'everywhere' });
    await page.evaluate(() => window.starMelee.showMenu());
    await takeSecondSeat(page);
    await startHere(page);
    await winFightsOfTwo(page, 6, [9, 0]);
    await offerAfterLosingAShip(
      page,
      [longestOffers('variable_kestrel', 'Transporter Charge'), longestOffers('ravager_hulk', 'Boarding Harpoons')],
      device === 'touch',
    );
    await expect(page.locator('#gauntlet-between [data-player="1"]')).toContainText('towed home');
    await look(page, 'the choice of two', { fits: 'everywhere' });
    if (device === 'touch') {
      await page.locator('[data-offers-of="0"]').tap();
      await expect(page.locator('[data-offer="0.0"]')).toBeVisible();
      await look(page, 'the other choice of two', { fits: 'everywhere' });
    }
    await longestWays(page);
    await look(page, 'the choice of a way for two', { fits: 'everywhere' });
    if (device === 'touch') return;
    await takeSecondWayForTwo(page);
    await expect(page.locator('#run-line')).toBeVisible();
    await look(page, 'a fight of two');
  });

  /** Two have picked their ships for a gauntlet, and have no runs of their own yet. */
  const pickRunOfTwo = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee;
      localStorage.removeItem('starMelee.coopRuns');
      g.setMode('gauntlet');
      g.coop.setTogether(true);
      for (const [i, ship] of ['variable_kestrel', 'nova_ascendant'].entries()) g.choose(i as PlayerNumber, ship);
    });
  const startHere = (page: Page) => startMatch(page, { seed: 5 });
  /** This page hosts, and both are ready. */
  const startAsHost = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee,
        room = g.online as OnlineSession;
      room.names = ['W'.repeat(16), 'W'.repeat(16)];
      room.other.helloCame({ type: 'hello', config: room.sameGame.fingerprint, n: 0 });
      for (const p of g.picks) p.ready = true;
      room.maybeStart();
    });
  /** The result of a run of two, with its place among others under the longest names. */
  const showResultWithPlaceOfTwo = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee;
      g.coop.toSend = {
        release: 'a'.repeat(40),
        ship: 'variable_kestrel',
        seed: 5,
        picks: [],
        keys: 'AAAA',
        points: 9,
        partner: { ship: 'nova_ascendant', picks: [], keys: 'AAAA' },
      };
      g.coop.listThen = Array.from({ length: 30 }, (_, i) => ({
        id: i,
        name: `${'W'.repeat(16)} & ${'W'.repeat(16)}`,
        ship: 'variable_kestrel',
        partner: { ship: 'variable_kestrel', upgrades: [], repairs: 0 },
        points: 39 - i,
        won: 8,
        of: 8,
        upgrades: [],
        repairs: 0,
        at: 0,
        balance: null,
      }));
      g.showResult();
    });
  /** The run that has begun is lost after five wins. */
  const loseRunOfTwo = async (page: Page) => {
    await winFightsOfTwo(page, 5, [9, 9]);
    await page.evaluate(() => {
      const g = window.starMelee,
        run = g.coop.run!;
      run.finishFight([0, 0]);
      g.coop.save(run);
    });
    await showResultWithPlaceOfTwo(page);
  };
  const setSending = (page: Page, sending: 'taken' | 'sending' | 'down' | 'nameless') =>
    page.evaluate((sending) => {
      const g = window.starMelee;
      g.gauntlet.leaderboard.sending = sending;
      g.render();
    }, sending);
  /** The result, whatever has become of sending the run. */
  const lookAtEndOfTwo = async (page: Page, where: string) => {
    await expect(page.locator('#over .place')).toContainText('this season');
    for (const [sending, what] of [
      ['taken', 'sent'],
      ['sending', 'on its way'],
      ['down', 'that could not be sent'],
      ['nameless', 'that wants a name'],
    ] as const) {
      await setSending(page, sending);
      await look(page, `the end of a run of two ${what}${where}`, { fits: 'everywhere' });
    }
  };

  test('the end of a run of two', async ({ page }) => {
    await open(page);
    // On phones two people only play online, as there is one keyboard. The host's page sends the run, so it has the most to say.
    await pickRunOfTwo(page);
    if (device === 'touch') await addWingman(page);
    await startHere(page);
    await loseRunOfTwo(page);
    await lookAtEndOfTwo(page, device === 'touch' ? ', with a wingman' : '');
    await goOnline(page);
    await pickRunOfTwo(page);
    await startAsHost(page);
    await loseRunOfTwo(page);
    await lookAtEndOfTwo(page, ', online');
  });
});
