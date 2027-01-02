// The layout of the campaign, and its fights, at every size that we support (layout.set-up.ts). For a new screen, or a new state of one that can hold more than before,
// add a line to the test of its part of the game, with as much on it as there can be: that takes a tenth of a second, a test of its own several seconds.
//
// A test here is a walk through many screens, as opening the page is what takes the time. A failure names the screen and the size.
import { expect, test, WELL_EQUIPPED } from '../support/fixtures.ts';
import { countAsLost } from '../support/campaign-result.ts';
import type { Page } from '@playwright/test';
import { showConvoy } from '../support/missions.ts';
import { onEachDevice, open } from './layout.set-up.ts';
import type { PlayerNumber } from '../../src/config/players.ts';
import type { ShipNumber } from '../../src/sim/world/seats.ts';

onEachDevice(({ device, look, soundOn }) => {
  /** A campaign on its map with the most on the bar over it. */
  const setOutWithBusyBar = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee;
      g.setMode('campaign');
      window.setOut(7);
      const { state } = g.campaign.run!;
      Object.assign(state, { metal: 999, crew: 999, turn: 40 });
      for (const p of state.places) p.ours = true; // (which bring something every turn)
    });
  /** How high the bar over the map is, at each of these alarms. */
  const barHeights = (page: Page, alarms: number[]) =>
    page.evaluate((alarms) => {
      const g = window.starMelee,
        { state } = g.campaign.run!;
      return alarms.map((alarm) => {
        state.alarm = alarm;
        g.render();
        return document.getElementById('map-alarm')!.parentElement!.offsetHeight;
      });
    }, alarms);

  if (device === 'touch')
    test("the bar over the campaign's map stays one line high as the alarm rises", async ({ page }) => {
      await open(page);
      await page.setViewportSize({ width: 667, height: 311 });
      await setOutWithBusyBar(page);
      const heights = await barHeights(page, [0, 7, 19, 20]);
      expect(new Set(heights).size, String(heights)).toBe(1);
      expect(heights[0]).toBeLessThan(45);
    });

  /**
   * A new campaign attacks the flagship, with four of the ship with the longest name and an ark with the most on its
   * bar.
   */
  const attackFlagship = (page: Page) =>
    page.evaluate(
      (mods) => {
        const g = window.starMelee;
        window.setOut(7);
        const { state } = g.campaign.run!,
          long = [...g.config.ships].sort((a, b) => b.name.length - a.name.length)[0];
        Object.assign(state, {
          fleet: Array.from({ length: 4 }, () => ({ ...state.fleet[0], id: long.id })),
          ark: { ...state.flagship },
          mods,
        });
        state.escorts.length = 2;
        g.campaign.onMap((x) => x.attackFlagship());
      },
      [
        ...WELL_EQUIPPED.map((m) =>
          m.id === 'crates' ? { ...m, level: 3 } : m,
        ) /* (with how many are left on the button) */,
        { id: 'codes', level: 1 },
      ],
    );
  /** The fight that is on has one ship a side, and the same help from the ark. */
  const makeItADuel = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee,
        long = [...g.config.ships].sort((a, b) => b.name.length - a.name.length)[0],
        {
          campaign: { help },
          world,
        } = g;
      g.newWorld([{ ship: long, human: true }, { ship: long }], 5, { wayOut: world!.wayOut, help: g.setup!.help });
      g.campaign.help = help;
    });
  /** Past the countdown, with no ship that can be hurt. */
  const fightOn = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee;
      g.startsIn = 0;
      for (const s of g.world!.ships) s.invuln = 999;
      g.tick(1 / 60);
    });
  /** The fight, then asking the ark, then paused. It goes on afterwards. */
  const lookAtCampaignFight = async (page: Page, what: string) => {
    await expect(page.locator('#ark-bar button').first()).toBeVisible();
    await look(page, what);
    await page.evaluate(() => {
      const g = window.starMelee;
      g.campaign.askArk();
      g.render();
    });
    await look(page, `${what}, asking the ark`);
    await page.evaluate(() => {
      const g = window.starMelee;
      g.campaign.askArk();
      g.togglePause();
    });
    await look(page, `${what}, paused`);
    await page.evaluate(() => {
      const g = window.starMelee;
      g.togglePause();
      g.startsIn = 0;
      g.tick(1 / 60);
    });
  };

  /** This browser has unlocked ways to set off, and won with some. */
  const keepUnlockedStarts = (page: Page) =>
    page.addInitScript(() =>
      localStorage.setItem(
        'starMelee.campaignStarts',
        JSON.stringify({
          unlocked: ['wing-leaders', 'one-small-ship', 'with-unlikely', 'with-alliance'],
          wins: { first: { easy: 100 }, 'one-small-ship': { normal: 100 }, 'with-unlikely': { normal: 100 } },
        }),
      ),
    );
  const chooseEasyCampaign = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee;
      g.setMode('campaign');
      g.campaign.pickDifficulty('easy');
    });
  /** A campaign on its map with as much as there can be: of money, alarm, blueprints, the ark's gear, offers and ships. */
  const setOutWithEverything = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee;
      window.setOut(7);
      const { state } = g.campaign.run!;
      Object.assign(state, {
        metal: 500,
        crew: 500,
        turn: 40,
        alarm: 19,
        blueprints: g.config.ships.map((s) => s.id),
        mods: [
          ...['bays', 'cradle', 'stealth', 'sensors', 'sickbay'].map((id, i) => ({ id, level: 3 - (i % 2) })),
          { id: 'time', level: 1 },
          { id: 'hive', level: 1 },
        ],
        tookBack: 39,
        modOffers: [['scramble', 'codes', 'crates']],
        offers: [['engine', 'gyros', 'mass']],
        improved: Object.fromEntries(state.fleet.map((s) => [s.id, ['engine', 'gyros', 'focus']])),
      });
      while (state.fleet.length < 7) state.fleet.push({ ...state.fleet[0], id: 'dominion_wedge', crew: 32 });
      Object.assign(state.fleet[0], { name: 'Old Grudge', perk: 'reactor' });
      g.render();
    });
  /** Two fly, which says more of each ship. */
  const takeWingmanAlong = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee;
      g.campaign.wingman = true;
      g.render();
    });
  const showImprovements = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee;
      g.campaign.showList(null);
      g.campaign.showImprovements('');
    });
  const showMenuWithLargeFleet = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee,
        { fleet } = g.campaign.run!.state;
      g.campaign.showImprovements(null);
      while (fleet.length < 24) fleet.push({ ...fleet[0] });
      g.showMenu();
    });
  /** The campaign that the menu keeps is lost, with a fight to take back. */
  const loseKeptCampaign = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee,
        { state } = g.campaign.kept!;
      Object.assign(state, { over: 'lost', tookBack: undefined, before: structuredClone(state) });
      g.render();
    });
  const holdOut = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee;
      Object.assign(g.world!, { holdOut: { side: 0, seconds: g.world!.time + 80 } });
      g.render();
    });
  const takeOverShip = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee;
      g.campaign.takeOvers = [
        { player: 0 as PlayerNumber, from: 0 as ShipNumber, seat: 0 as ShipNumber, since: 0, until: 999 },
      ];
      g.render();
    });
  /** A convoy, and nothing of the clocks before it. */
  const showConvoyAlone = async (page: Page) => {
    await page.evaluate(() => {
      window.starMelee.campaign.takeOvers = [];
    });
    await showConvoy(page, { holdOut: undefined });
  };
  const leave = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee;
      Object.assign(g.world!, { leaving: 0 });
      g.render();
    });
  /** Both sides fight over a wreck, which is in tow. */
  const fightOverWreck = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee,
        w = g.world!,
        spec = g.config.missions.tugs;
      Object.assign(w, {
        convoys: [],
        leaving: null,
        tug: { side: 0, spec },
        wrecks: [
          {
            id: 9004,
            kind: 'wreck',
            spec,
            x: 0,
            y: 1300,
            vx: 0,
            vy: 0,
            r: 46,
            mass: 60,
            alive: true,
            angle: 0,
            by: w.ships[1].id,
            length: 100,
          },
        ],
      });
      g.render();
    });
  /** A fight is over, and every ship came home with fewer people. */
  const comeHomeShortOfCrew = async (page: Page) => {
    await countAsLost(page);
    await page.evaluate(() => {
      const g = window.starMelee;
      g.campaign.run!.state.fight = null;
      g.showResult();
      g.campaign.crewLosses = g.world!.fleets[0].map(() => ({ before: 100, after: 88 }));
      g.render();
    });
  };
  /** The whole fleet is lost in a fight, and there is a fight to take back. */
  const loseFleet = async (page: Page) => {
    await countAsLost(page);
    await page.evaluate(() => {
      const g = window.starMelee,
        { state } = g.campaign.run!;
      Object.assign(state, {
        fight: null,
        fleet: [],
        before: structuredClone(state),
        mods: [{ id: 'time', level: 1 }],
      });
      g.showResult();
    });
  };
  /** The campaign is won, with as much as there can be to tell of it. */
  const winWithMostToTell = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee,
        c = g.campaign.run!,
        { state } = c,
        long = [...g.config.ships].sort((a, b) => b.name.length - a.name.length)[0].id;
      Object.assign(state, {
        over: 'won',
        fight: null,
        turn: 100,
        fights: 100,
        difficulty: 'normal',
        questsDone: 10,
        shipsLost: 100,
        acesLost: Array(6).fill('Old Grudge'),
      });
      state.fleet = Array.from({ length: 6 }, () => ({ id: long, crew: 9, name: 'Old Grudge' }));
      for (const f of state.factions!) f.step = 3;
      g.campaign.fewestBefore = 101;
      g.campaign.unlockedNow = g.config.campaign.starts.slice(0, 5);
      g.showResult();
    });
  /** Put a clock up over the fight, and look at it. */
  const lookAtClock = (page: Page, what: string, putUp: (page: Page) => Promise<void>) =>
    test.step(what, async () => {
      await putUp(page);
      await expect(page.locator('#hold-clock')).toBeVisible();
      await look(page, what);
    });

  test('the campaign', async ({ page }) => {
    await keepUnlockedStarts(page);
    await open(page);
    await soundOn(page);
    await chooseEasyCampaign(page);
    await look(page, 'how to set off', { fits: 'but on phones' });
    await setOutWithEverything(page);
    if (device === 'computer') await takeWingmanAlong(page);
    await look(page, 'the map');
    for (const list of ['ships', 'ark'] as const) {
      await page.evaluate((list) => window.starMelee.campaign.showList(list), list);
      await look(page, `the list: ${list}`);
    }
    await showImprovements(page);
    await look(page, 'the improvements');
    await showMenuWithLargeFleet(page);
    await look(page, 'the menu with a large fleet', { fits: 'but on phones' });
    await loseKeptCampaign(page);
    await expect(page.locator('#btn-take-back')).toBeVisible();
    await look(page, 'the menu after a lost fight that can be taken back', { fits: 'but on phones' });
    // Fights: against the flagship (three a side), and a duel, with the longest names there are.
    await attackFlagship(page);
    await fightOn(page);
    await lookAtCampaignFight(page, 'a fight, three a side');
    await comeHomeShortOfCrew(page);
    await expect(page.locator('#over')).toContainText('100 to 88');
    await look(page, 'a fight that cost crew');
    await attackFlagship(page);
    await makeItADuel(page);
    await fightOn(page);
    await lookAtCampaignFight(page, 'a fight, one a side');
    // As in the other kinds of fight: each with the longest that its clock says.
    await lookAtClock(page, 'holding out', holdOut);
    await lookAtClock(page, 'taking over a ship', takeOverShip);
    await lookAtClock(page, 'a convoy', showConvoyAlone);
    await lookAtClock(page, 'leaving', leave);
    await lookAtClock(page, 'a wreck', fightOverWreck);
    await loseFleet(page);
    await expect(page.locator('#btn-take-back')).toBeVisible();
    await look(page, 'a lost fight to take back');
    await winWithMostToTell(page);
    await expect(page.locator('#campaign-recap')).toBeVisible();
    await look(page, 'the end of the campaign');
  });
});
