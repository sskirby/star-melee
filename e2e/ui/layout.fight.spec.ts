// The layout of a fight, its pause, result, highlights and replay, and the config editor, at every size that we support (layout.set-up.ts). For a new screen, or a new state of one that can hold more than before,
// add a line to the test of its part of the game, with as much on it as there can be: that takes a tenth of a second, a test of its own several seconds.
//
// A test here is a walk through many screens, as opening the page is what takes the time. A failure names the screen and the size.
import {
  editorText,
  expect,
  fillStorage,
  setEditorText,
  startMatch,
  test,
  tick,
  toEditor,
} from '../support/fixtures.ts';
import type { Page } from '@playwright/test';
import { exportTweaks, SHIP_LIST } from '../../src/config/tweaks.ts';
import { readJson } from '../../unit/support/read-json.ts';
import { onEachDevice, PAUSE_SIZES, open, dropRule } from './layout.set-up.ts';
import type { PlayerNumber } from '../../src/config/players.ts';

onEachDevice(({ device, look, soundOn, message }) => {
  /** Back on the menu, for a duel. */
  const menuOfADuel = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee;
      g.showMenu();
      g.setMode('duel');
      g.choosePilot(0 as PlayerNumber, 'human');
    });
  /** Back on the menu, for a melee of all against all: two players and two computers. */
  const menuOfAFreeMelee = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee;
      g.showMenu();
      g.setMode('melee');
      g.seating.setSides('free');
      g.choosePilot(0 as PlayerNumber, 'human');
      g.seating.addSeat('player 2');
      for (let i = 0; i < 2; i++) g.seating.addSeat('computer');
    });
  /** Back on the menu, for a melee of the seats as they are, against the computer's mission. */
  const menuOfAMission = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee;
      g.showMenu();
      g.setMode('melee');
      g.choosePilot(0 as PlayerNumber, 'human');
      g.seating.setSides('pve');
      g.seating.setMission({ id: 'storm' });
    });
  /** Back on the menu, for a melee of the seats as they are, in two teams with this goal. */
  const menuOfTeams = (page: Page, kind: 'last' | 'tug' | 'convoy' | 'tow') =>
    page.evaluate((kind) => {
      const g = window.starMelee;
      g.showMenu();
      g.setMode('melee');
      g.seating.setSides('teams');
      g.seating.setGoal({ kind });
      g.choosePilot(0 as PlayerNumber, 'human');
    }, kind);
  /** Each player picks one of the ships with the longest names. */
  const pickLongNames = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee,
        long = [...g.config.ships].sort((a, b) => b.name.length - a.name.length).map((s) => s.id);
      for (const i of g.picks.keys()) g.choose(i as PlayerNumber, long[i]);
    });
  /** So does each seat of a melee. */
  const seatLongNames = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee,
        long = [...g.config.ships].sort((a, b) => b.name.length - a.name.length).map((s) => s.id);
      g.seating.crowd.forEach((p, i) => {
        p.team = [long[i]];
      });
    });
  /** The fight begins, with a special rule, which says so at first. Fleets are of the five longest names. */
  const startWithRule = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee,
        long = [...g.config.ships].sort((a, b) => b.name.length - a.name.length).map((s) => s.id);
      for (const fleet of g.seating.inTeams ? g.seating.fleets : []) fleet.team = long.slice(0, 5);
      g.setArena({ rule: 'slippery' });
      g.startMatch();
      g.startsIn = 0;
      g.tick(1 / 60);
    });
  /** Two ships' boxes have the line that a power-up adds. By then the rule is no longer shown. */
  const addPowerUpLines = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee;
      if (g.state !== 'playing') throw new Error('it is over');
      for (const line of [...document.querySelectorAll<HTMLElement>('#hud .boost')].slice(0, 2)) {
        line.hidden = false;
        line.textContent = 'Overdrive 5';
      }
      g.fightRule = null;
      g.render();
    });
  /** The fight as it starts, and with what power-ups add to it. */
  const lookAtFight = async (page: Page, fight: string) => {
    await look(page, fight);
    // The rule stays away until the look is over, as the page can draw itself again meanwhile.
    const rule = await page.evaluate(() => window.starMelee.fightRule);
    await addPowerUpLines(page);
    await look(page, `${fight}, with power-ups`);
    await page.evaluate((rule) => {
      const g = window.starMelee;
      g.fightRule = rule;
      g.render();
    }, rule);
  };
  /** Paused, and then without the line about the rule: the buttons are the widest thing between the ships' sheets. */
  const pauseAndDropRule = async (page: Page, fight: string) => {
    await page.evaluate(() => window.starMelee.togglePause());
    await look(page, `${fight}, paused`, { sizes: PAUSE_SIZES[device] });
    await dropRule(page);
  };
  /** Whoever flies here has lost their last ship, and two of the others fly on. The names of the fight are the longest. */
  const losePlayersShips = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee;
      g.togglePause();
      g.startsIn = 0;
      g.flyers = { ...g.flyers, names: g.flyers.names.map(() => 'W'.repeat(16)) };
      const w = g.world!;
      for (const i of g.playersHere()) {
        (w.fleets as unknown as unknown[][])[i].length = 1;
        w.ships[i].invuln = w.ships[i].arriving = w.ships[i].shield = 0;
        w.damageShip(w.ships[i], 9999);
      }
      g.tick(1 / 60);
    });
  /** The note that says so, with its button. */
  const lookWithPlayersOut = async (page: Page) => {
    await losePlayersShips(page);
    await expect(page.locator('#btn-skip-fight')).toBeVisible();
    await look(page, 'a melee with its players out');
    await message(page, 'with its players out');
    await page.evaluate(() => window.starMelee.togglePause());
  };
  /** Go on from the pause, and lose every other ship (in a mission, every ship) until the result is up. */
  const playToTheResult = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee;
      g.togglePause();
      g.startsIn = 0;
      for (let i = 0; i < 60 && g.overlay !== 'over'; i++) {
        const w = g.world!;
        for (const s of g.seating.inMission ? w.ships : w.ships.slice(1)) {
          s.invuln = 0;
          w.damageShip(s, 9999, { crash: { what: 'centralBody', speed: 999 } });
        }
        for (let n = 0; n < 60; n++) g.tick(1 / 60);
      }
    });
  /** The result has the button for the highlights, which these fights don't all have by themselves. */
  const offerHighlights = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee;
      g.rewatch.highlights = [{ start: 0, end: 1, moments: [] }];
      g.render();
    });
  /** Go on from the pause, and look at the result once the others are lost. */
  const lookAtEnd = async (page: Page, fight: string) => {
    await playToTheResult(page);
    await offerHighlights(page);
    await expect(page.locator('#btn-highlights')).toBeAttached();
    await look(page, `${fight}, over`);
  };
  /** The longest that the running score gets, as online. */
  const showLongScore = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee;
      g.flyers = { ...g.flyers, names: g.flyers.names.map(() => 'W'.repeat(16)) };
      g.tally = { ...g.tally, wins: g.tally.wins.map(() => 88), draws: 88 };
      g.render();
    });
  const lookAtLongScore = async (page: Page, fight: string) => {
    await showLongScore(page);
    await expect(page.locator('#tally')).toContainText('88 draws');
    await look(page, `${fight}, over, with a long score`);
  };

  test('a fight, paused and over', async ({ page }) => {
    await open(page);
    await soundOn(page);

    await menuOfADuel(page);
    await pickLongNames(page);
    await startWithRule(page);
    await lookAtFight(page, 'duel');
    await message(page, 'in a duel with a special rule');
    await pauseAndDropRule(page, 'duel');
    await look(page, 'duel without a rule, paused', { sizes: PAUSE_SIZES[device] });
    await lookAtEnd(page, 'duel');

    await menuOfAFreeMelee(page);
    await pickLongNames(page);
    await seatLongNames(page);
    await startWithRule(page);
    await lookAtFight(page, 'melee');
    await pauseAndDropRule(page, 'melee');
    await lookWithPlayersOut(page);
    await lookAtEnd(page, 'melee');
    await lookAtLongScore(page, 'melee');

    await menuOfTeams(page, 'last');
    await pickLongNames(page);
    await startWithRule(page);
    await lookAtFight(page, 'teams');
    await pauseAndDropRule(page, 'teams');
    await lookAtEnd(page, 'teams');
    await lookAtLongScore(page, 'teams');

    await menuOfAMission(page);
    await pickLongNames(page);
    await seatLongNames(page);
    await startWithRule(page);
    await lookAtFight(page, 'pve');
    await pauseAndDropRule(page, 'pve');
    await lookAtEnd(page, 'pve');

    for (const goal of ['tug', 'convoy', 'tow'] as const) {
      await menuOfTeams(page, goal);
      await pickLongNames(page);
      await startWithRule(page);
      await lookAtFight(page, goal);
      await pauseAndDropRule(page, goal);
      await lookAtEnd(page, goal);
    }

    await menuOfADuel(page);
    await pickLongNames(page);
    await page.evaluate(() => window.starMelee.setTarget());
    await startWithRule(page);
    await lookAtFight(page, 'practice');
    await message(page, 'in a practice with a special rule');
    await pauseAndDropRule(page, 'practice');
  });

  /** Two of the ship with the longest name have fought, one has crashed, and the highlights are telling of it. */
  const playToTheHighlights = async (page: Page) => {
    await page.evaluate(() => {
      const g = window.starMelee,
        longest = g.config.ships.toSorted((a, b) => b.name.length - a.name.length)[0];
      g.startMatch({ ships: [longest.id, longest.id], humans: [true, true], seed: 1 });
    });
    await tick(page, 300);
    await page.evaluate(() => {
      const g = window.starMelee,
        w = g.world!,
        s = w.ships[1];
      Object.assign(s, { shield: 0, invuln: 0 });
      w.damageShip(s, 999, { crash: { what: 'centralBody', speed: 999 } });
      for (let i = 0; i < 900 && !g.rewatch.toldMoment; i++) g.tick(1 / 60);
    });
  };
  /** The moment shown is told with the longest line there is, and the opponent has sent word that they left. */
  const tellLongestLine = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee,
        longest = g.config.ships.toSorted((a, b) => b.name.length - a.name.length)[0];
      const { lines } = g.config.game.highlights,
        long = [...Object.values(lines).flat(), ...g.config.game.jokes.centralBody].toSorted(
          (a, b) => b.length - a.length,
        )[0];
      g.rewatch.highlight!.moments[0].line = long
        .replace('{ship}', longest.name)
        .replace('{other}', longest.name)
        .replace('{killer}', longest.name);
      g.goingOnline.stranded = { reason: 'The other player left the game. The room is closed.' };
      g.render();
    });
  /** The sound is off, and the key that turns it on has the longest name. */
  const muteUnderLongestKey = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee;
      g.config.controls.mute = 'MediaTrackPrevious';
      g.sound.toggleMute();
      g.render();
    });
  const unmute = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee;
      g.sound.toggleMute();
      g.render();
    });

  test('the highlights of a fight, with the longest names and lines, and word from the opponent', async ({ page }) => {
    await open(page, { highlights: true });
    await soundOn(page);
    await playToTheHighlights(page);
    await tellLongestLine(page);
    await expect(page.locator('#btn-skip-highlights')).toBeVisible();
    await look(page, 'the highlights');
    await muteUnderLongestKey(page);
    await look(page, 'the highlights, with the sound off');
    await page.locator('#btn-skip-highlights').click();
    await expect(page.locator('#btn-highlights')).toBeVisible();
    await look(page, 'the result, with a button for the highlights');
  });

  /** A second of a fight. */
  const startFight = async (page: Page) => {
    await startMatch(page, { seed: 1 });
    await tick(page, 60);
  };
  /** The other ship is lost, and the fight is being watched again. */
  const watchReplay = (page: Page) =>
    page.evaluate(() => {
      const g = window.starMelee,
        w = g.world!;
      w.damageShip(w.ships[1], 999);
      for (let i = 0; i < 600 && g.state === 'playing'; i++) g.tick(1 / 60);
      g.rewatch.watch();
      for (let i = 0; i < 600 && g.overlay !== 'replay'; i++) g.tick(1 / 60);
    });
  const openFile = (page: Page, file: string) => page.locator(`#tweaks .files button[title^="${file}"]`).click();
  /** Import a file that describes all the ships otherwise than the player's own tweaks do. */
  const importWithManyConflicts = async (page: Page) => {
    const described = (letter: string) =>
      Object.fromEntries(
        readJson(SHIP_LIST).ships.map((id: string) => [`config/ships/${id}.json`, { description: letter.repeat(200) }]),
      );
    await page.evaluate((mine) => window.starMelee.editor!.edits.store.save(mine), described('W'));
    const buffer = Buffer.from(JSON.stringify(exportTweaks(described('M'))));
    await page.setInputFiles('#tweaks .import-file', { name: 'theirs.json', mimeType: 'application/json', buffer });
  };
  /** Save the file that is open with every key in it misspelled. */
  const saveWithEveryKeyWrong = async (page: Page) => {
    await setEditorText(page, (await editorText(page)).replace(/"(\w+)":/g, '"wrong$1":'));
    await page.locator('#tweaks .btn-save').click();
  };

  test('a replay, a message over each screen, and the config editor', async ({ page }) => {
    await open(page, { tweaks: { 'config/game.json': { arena: { width: 4700 } } } });
    await soundOn(page);
    await message(page, 'in the menu');
    await startFight(page);
    await watchReplay(page);
    await expect(page.locator('#btn-replay-back')).toBeVisible();
    await look(page, 'a replay');
    await muteUnderLongestKey(page);
    await look(page, 'a replay, muted');
    await unmute(page);
    await page.evaluate(() => window.starMelee.showMenu());
    await toEditor(page);
    await expect(page.locator('#tweaks .cm-content')).toBeVisible();
    await look(page, 'the config editor');
    await openFile(page, 'config/ships/golden_longshot.json');
    await look(page, 'the config editor, with a ship of the longest name and its link');
    await importWithManyConflicts(page);
    await expect(page.getByRole('button', { name: 'All theirs' })).toBeVisible();
    await look(page, 'the config editor, with the conflicts of an import');
    await fillStorage(page);
    await page.getByRole('button', { name: 'All theirs' }).click();
    await page.locator('#tweaks .btn-finish').click();
    await expect(page.locator('#tweaks .conflicts .problem')).toBeVisible();
    await look(page, 'the config editor, with an import that could not be saved');
    await page.getByRole('button', { name: 'Cancel import' }).click();
    await openFile(page, 'config/game.json');
    await saveWithEveryKeyWrong(page);
    await expect(page.locator('#tweaks .btn-anyway')).toBeVisible();
    await look(page, 'the config editor, with a list of mistakes');
  });

  test.describe('after an error', () => {
    test.use({ allowedErrors: /W{300}/ });
    /** The next step of the game throws, with a long message. */
    const breakTheGame = (page: Page) =>
      page.evaluate(() => {
        const g = window.starMelee;
        g.world!.step = () => {
          throw new Error('W'.repeat(300));
        };
        g.setManual(false);
      });
    test('what says that the game stopped', async ({ page }) => {
      await open(page, { tweaks: { 'config/game.json': { arena: { width: 4700 } } } });
      await breakTheGame(page);
      await expect(page.locator('#fatal')).toBeVisible();
      await look(page, 'the message');
    });
  });
});
