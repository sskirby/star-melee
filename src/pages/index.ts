// Browser entry point: loads the config with the player's saved tweaks, starts the Game (main.ts), and
// says what went wrong if it can't.

import { loadConfig } from '../config/config.ts';
import { describeProblems, withoutTyped, type Problem } from '../config/schema.ts';
import { readShipped, SHIPPED_SHIPS } from '../config/shipped-config.ts';
import { TweakStore, tweakedReadJson } from '../config/tweaks.ts';
import { adoptSettings } from '../settings/settings.ts';
import { clearStarting, markStarting, neverStarted } from '../app/starting.ts';
import { takeRoomToReopen } from '../match/choices.ts';
import { NoWebGLError } from '../telemetry/gpu-reports.ts';
import { normalizeCode } from '../online/net.ts';
import { forgetInvite, invitedTo } from '../online/online-lobby.ts';
import * as sentry from '../telemetry/sentry.ts';
import {
  asReported,
  reportError,
  reportPlayerProblem,
  setOwnShips,
  startTelemetry,
  warnOnlyHere,
} from '../telemetry/telemetry.ts';
import { sendVisit } from '../app/usage-sender.ts';
import { stopZoom } from '../browser/screen.ts';
import { HudUpdates } from '../ui/hud.ts';
import { mountUi, renderFatal } from '../ui/ui.tsx';
import { Game } from '../app/main.ts';
import { $ } from '../browser/element.ts';
import type { Config, TweakFiles } from '../config/types.ts';
import { PROTOCOL_VERSION } from '../online/protocol.ts';

declare global {
  /** The running game, for console tinkering, the browser tests and the reel recorder. Set once boot() has started the game. */
  interface Window {
    starMelee: Game;
  }
}

async function boot() {
  stopZoom();
  setOwnShips(SHIPPED_SHIPS);
  startTelemetry(sentry, PROTOCOL_VERSION);
  sendVisit('game');
  // Saved config tweaks apply on top of the game's own files. ?notweaks skips them for one visit.
  const store = new TweakStore();
  const tweaksOff = new URLSearchParams(location.search).has('notweaks');
  const saved = store.load(); // once: it says what an update of the tweaks had to drop (store.warnings) only the first time
  adoptSettings(store.settings);
  const tweaks = tweaksOff ? {} : saved;
  const tweaked = Object.keys(tweaks).length;
  if (tweaked && neverStarted()) {
    showFatal('The last time the game tried to start with your saved tweaks, it never got going.', store, {
      title: 'Start without your tweaks?',
      reload: 'Try again with them',
    });
    return;
  }
  const room = takeRoomToReopen(); // (now: how long ago it closed counts, not how long this takes)
  let game: Game,
    where = 'config';
  try {
    const { config, problems } = readConfig(tweaks);
    where = 'start';
    if (tweaked) markStarting();
    game = new Game(
      config,
      { menus: (g) => mountUi($('#ui'), g), hud: (g) => new HudUpdates(g) },
      { files: tweaks, tweaked, tweaksOff, saved: Object.keys(saved).length },
    );
    sayWhatIsWrong(game, store, tweaked ? problems : []);
    // Show the menu before building the demo battle behind it (ship models,
    // sky and central-body textures, shaders), which keeps the page busy for a while.
    clearStarting(); // (a tab in the background may wait here for long, and be closed)
    // (A host who reloaded is waited for, whether they look at the page or not.)
    await (room ? Promise.race([afterPaint(), untilHidden()]) : afterPaint());
    if (tweaked && !document.hidden) markStarting(); // (a hidden page plays no frame to take the mark off)
    // Once it runs, errors in frame after frame end the loop for good: the same way out.
    // The player's own tweaks are only to blame if they are in use, and not the host's.
    game.start(
      (err) =>
        showFatal(err, game.tweaks.tweaked && game.config.game === game.ownConfig.game ? store : null, {
          title: 'The game stopped',
        }),
      clearStarting,
    );
  } catch (err) {
    // The browser's settings: for the player to mend, and no fault of the tweaks.
    const noWebGL = err instanceof NoWebGLError;
    showFatal(err, tweaked && !noWebGL ? store : null);
    // (Tweaks that stop the game are an error: they are checked when saved, so an update of ours broke them.)
    const report = noWebGL ? reportPlayerProblem : reportError;
    report(err as Error, { where: noWebGL ? 'webgl' : where, tweaked: tweaked ? 'yes' : 'no' });
    return;
  }
  void document.fonts.ready.then(() => game.render()); // (what is placed by the size of its words, if the font came after them)
  window.starMelee = game; // handy for console tinkering and automated tests
  goOnline(game, room);
}

/** The game's config with these tweaks on top, and the mistakes in it that the game can be played with. */
function readConfig(tweaks: TweakFiles): { config: Config; problems: Problem[] } {
  let problems: Problem[] = [];
  const config = loadConfig(tweakedReadJson(readShipped, tweaks), (found) => {
    problems = found;
  });
  if (problems.length) {
    // for whoever is editing the files
    const say = (all: Problem[]) => `The config has mistakes the game can be played with:\n${describeProblems(all)}`;
    warnOnlyHere(say(problems), say(problems.map(withoutTyped)));
  }
  return { config, problems };
}

/** Tell the player what is wrong with their saved tweaks. */
function sayWhatIsWrong(game: Game, store: TweakStore, problems: Problem[]): void {
  // Saved tweaks that had to be updated for a new config format, and lost something on the way.
  const notes = [...store.warnings];
  // The game can be played with these, but the player may be wondering why a tweak does nothing.
  if (problems.length) notes.push(`Something in your tweaks is not right:\n${describeProblems(problems)}`);
  if (notes.length) game.toast(notes.join('\n'), 15000);
}

/** Open the player's own `room` again, as it was before they reloaded the page, or drop straight into the online game of a shared link (?join=CODE). */
function goOnline(game: Game, room: ReturnType<typeof takeRoomToReopen>): void {
  const join = invitedTo();
  if (room && (!join || normalizeCode(join) === room.code)) {
    game.lobby.open();
    void game.lobby.host(room);
  } else if (join) game.lobby.open(join);
  else forgetInvite(); // (an empty one)
}

/** Resolves once the browser has painted what's on the page now. */
function afterPaint(): Promise<void> {
  // requestAnimationFrame runs just before a paint; a task queued from it runs after.
  return new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)));
}

/** Resolves once nobody looks at the page, which then gets no more paints. */
function untilHidden(): Promise<void> {
  return new Promise((resolve) => {
    const look = () => {
      if (document.hidden) {
        document.removeEventListener('visibilitychange', look);
        resolve();
      }
    };
    document.addEventListener('visibilitychange', look);
    look();
  });
}

/** `store`: the tweaks to offer a start without, if they may be to blame. `reload`: what the Reload button says. */
function showFatal(err: unknown, store: TweakStore | null, { title = 'Could not start', reload = 'Reload' } = {}) {
  console.error(asReported(err)); // (Sentry keeps what the console says, to send with a report)
  clearStarting(); // the player gets a say now
  // A saved tweak broke the config: offer a way out without opening the console.
  // (An invite in the address stays: it is dropped as soon as it leads nowhere, see forgetInvite.)
  const go = (change: (u: URL) => void) => {
    const u = new URL(location.href);
    change(u);
    location.assign(u.href);
  };
  renderFatal($('#ui'), {
    title,
    message: String((err as Error)?.message ?? err),
    store,
    reload,
    onReload: () => location.reload(),
    onNoTweaks: () => go((u) => u.searchParams.set('notweaks', '')),
    onReset: () => {
      store?.clear();
      go((u) => u.searchParams.delete('notweaks'));
    },
  });
}

boot();
