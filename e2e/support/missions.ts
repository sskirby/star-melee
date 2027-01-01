// The things of a mission, put into the fight that is on for what the screen says of them: nothing is played.
import type { Page } from '@playwright/test';

/** A convoy of the other side: 1 to stop, 1 stopped and 1 got away. `world`: what else of the world to set. */
export const showConvoy = (page: Page, world: object = {}): Promise<void> =>
  page.evaluate((world) => {
    const spec = window.starMelee.config.missions.convoys;
    Object.assign(window.starMelee.world!, world, {
      convoys: [
        {
          id: 9001,
          kind: 'convoy',
          side: 1,
          spec,
          x: 0,
          y: 1300,
          angle: 0,
          length: 3400,
          count: 3,
          sent: 3,
          caught: 1,
          away: 1,
          t: 0,
        },
      ],
    });
    window.starMelee.render();
  }, world);

/** One of that convoy's transports is on its way. */
export const showTransport = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const spec = window.starMelee.config.missions.convoys;
    Object.assign(window.starMelee.world!, {
      transports: [
        {
          id: 9002,
          kind: 'transport',
          side: 1,
          spec,
          angle: 0,
          x: 0,
          y: 1300,
          vx: 0,
          vy: 0,
          r: 30,
          mass: 0,
          alive: true,
          hp: 20,
          maxHp: 20,
          travelled: 1700,
        },
      ],
    });
    window.starMelee.render();
  });

/** Ours are to leave by a gate, which is open. */
export const showWayOut = (page: Page): Promise<void> =>
  page.evaluate(() => {
    Object.assign(window.starMelee.world!, {
      leaving: 0,
      gates: [{ id: 9003, kind: 'gate', exit: true, player: 0, x: 0, y: 1300, r: 70, t: 0 }],
    });
    window.starMelee.render();
  });

/** Both sides fight over a wreck, which the ship `towedBy` (its index) has in tow. */
export const showWreck = (page: Page, { towedBy }: { towedBy: number }): Promise<void> =>
  page.evaluate((towedBy) => {
    const g = window.starMelee,
      w = g.world!,
      spec = g.config.missions.tugs;
    Object.assign(w, {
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
          by: w.ships[towedBy].id,
          length: 100,
        },
      ],
    });
    Object.assign(w.ships[towedBy], { x: 100, y: 1300 });
    g.render();
  }, towedBy);

/** The camera looks far from where the things of a mission are shown, so that arrows point the way to them. */
export const lookAway = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const g = window.starMelee;
    Object.assign(g.renderer.view, { x: 2000, y: 0, h: 900 });
    g.hud.updatePointers();
  });
