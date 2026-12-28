// Browser entry point: loads the config with the player's saved tweaks, starts the Game (main.ts), and
// says what went wrong if it can't.

import { fromTweaks, loadConfig, browserReadJson, DownloadError, forgetEarlyFiles } from './config.ts';
import { describeProblems, type Problem } from './schema.ts';
import { TweakStore, tweakedReadJson } from './tweaks.ts';
import { adoptSettings } from './settings.ts';
import { clearStarting, markStarting, neverStarted } from './starting.ts';
import { takeRoomToReopen } from './choices.ts';
import { NoWebGLError } from './render.ts';
import { normalizeCode } from './net.ts';
import { forgetInvite, invitedTo } from './online.ts';
import { asReported, loadErrorReporting, reportError, reportPlayerProblem, setOwnShips, startTelemetry } from './telemetry.ts';
import { stopZoom } from './screen.ts';
import { renderFatal } from './ui.tsx';
import { Game } from './main.ts';
import { $ } from './element.ts';
import type { ReadJson } from './types.ts';

declare global {
  /** The running game, for console tinkering, the browser tests and the reel recorder. Set once boot() has started the game. */
  interface Window { kirbyMelee: Game }
}

async function boot() {
  stopZoom();
  startTelemetry(); // visitor count now; error reporting once the menu is up (src/telemetry.ts)
  // Saved config tweaks apply on top of the files in config/. ?notweaks skips them for one visit.
  const store = new TweakStore();
  const tweaksOff = new URLSearchParams(location.search).has('notweaks');
  const saved = store.load(); // once: it says what an update of the tweaks had to drop (store.warnings) only the first time
  adoptSettings(store.settings);
  const tweaks = tweaksOff ? {} : saved;
  const tweaked = Object.keys(tweaks).length;
  if (tweaked && neverStarted()) {
    showFatal('The last time the game tried to start with your saved tweaks, it never got going.', store, { title: 'Start without your tweaks?', reload: 'Try again with them' });
    return;
  }
  const room = takeRoomToReopen(); // (now: how long ago it closed counts, not how long this takes)
  let game: Game, where = 'config';
  try {
    let problems: Problem[] = [];
    const readJson: ReadJson = async (path) => {
      const file = await browserReadJson(path);
      if (path === 'config/ships/index.json' && Array.isArray(file?.ships)) setOwnShips(file.ships);
      return file;
    };
    const config = await loadConfig(tweakedReadJson(readJson, tweaks), (found) => { problems = found; });
    forgetEarlyFiles();
    if (problems.length) console.warn(`The config has mistakes the game can be played with:\n${describeProblems(problems)}`); // for whoever is editing the files
    const mine = tweaked ? await fromTweaks(problems, browserReadJson) : [];
    where = 'start';
    if (tweaked) markStarting();
    game = new Game(config, { files: tweaks, tweaked, tweaksOff, saved: Object.keys(saved).length });
    // Saved tweaks that had to be updated for a new config format, and lost something on the way.
    const notes = [...store.warnings];
    // The game can be played with these, but the player may be wondering why a tweak does nothing.
    if (mine.length) notes.push(`Something in your tweaks is not right:\n${describeProblems(mine)}`);
    if (notes.length) game.toast(notes.join('\n'), 15000);
    // Show the menu before building the demo battle behind it (ship models,
    // sky and central-body textures, shaders), which keeps the page busy for a while.
    clearStarting(); // (a tab in the background may wait here for long, and be closed)
    // (A host who reloaded is waited for, whether they look at the page or not.)
    await (room ? Promise.race([afterPaint(), untilHidden()]) : afterPaint());
    if (tweaked && !document.hidden) markStarting(); // (a hidden page plays no frame to take the mark off)
    // Once it runs, errors in frame after frame end the loop for good: the same way out.
    // The player's own tweaks are only to blame if they are in use, and not the host's.
    game.start((err) => showFatal(err, game.tweaks.tweaked && game.config.game === game.ownConfig.game ? store : null, { title: 'The game stopped' }), clearStarting);
  } catch (err) {
    // The browser's settings or the connection: for the player to mend, and no fault of the tweaks.
    const noWebGL = err instanceof NoWebGLError, theirs = noWebGL || err instanceof DownloadError;
    showFatal(err, tweaked && !theirs ? store : null);
    // (Tweaks that stop the game are an error: they are checked when saved, so an update of ours broke them.)
    const report = theirs ? reportPlayerProblem : reportError;
    report(err as Error, { where: noWebGL ? 'webgl' : where, tweaked: tweaked ? 'yes' : 'no' });
    return;
  }
  window.kirbyMelee = game; // handy for console tinkering and automated tests
  void loadErrorReporting();
  // A shared link (?join=CODE) drops straight into that online game.
  const join = invitedTo();
  if (room && (!join || normalizeCode(join) === room.code)) { game.lobby.open(); void game.lobby.host(room); }
  else if (join) game.lobby.open(join);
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
    const look = () => { if (document.hidden) { document.removeEventListener('visibilitychange', look); resolve(); } };
    document.addEventListener('visibilitychange', look);
    look();
  });
}

/** `store`: the tweaks to offer a start without, if they may be to blame. `reload`: what the Reload button says. */
function showFatal(err: unknown, store: TweakStore | null, { title = 'Could not start', reload = 'Reload' } = {}) {
  console.error(asReported(err)); // (Sentry, if it has loaded, keeps what the console says)
  clearStarting(); // the player gets a say now
  // A saved tweak broke the config: offer a way out without opening the console.
  // (An invite in the address stays: it is dropped as soon as it leads nowhere, see forgetInvite.)
  const go = (change: (u: URL) => void) => { const u = new URL(location.href); change(u); location.assign(u.href); };
  renderFatal($('#ui'), {
    title,
    message: String((err as Error)?.message ?? err) + (err instanceof DownloadError ? '\n\nCheck your internet connection, then reload.' : ''),
    store,
    reload,
    onReload: () => location.reload(),
    onNoTweaks: () => go((u) => u.searchParams.set('notweaks', '')),
    onReset: () => { store?.clear(); go((u) => u.searchParams.delete('notweaks')); },
  });
}

boot();
