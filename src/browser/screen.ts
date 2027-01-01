// What the game asks of a phone's or tablet's screen: all of it (full screen, or on an iPhone
// the home screen icon that gives it), that fingers don't zoom it, and that it stays lit while someone waits or watches.
// Browsers differ in what they allow, so everything here does nothing where it isn't allowed.

/** Opened from its home screen icon, the game has the screen to itself already. */
const installed = () => window.matchMedia('(display-mode: fullscreen), (display-mode: standalone)').matches;

/** Can the page be made full screen, and isn't it yet? */
export const canGoFullScreen = (): boolean => document.fullscreenEnabled && !document.fullscreenElement && !installed();

/** Ask for the whole screen, held sideways, where the browser allows it (Android and iPads). Only in answer to a tap. */
export function goFullScreen(): void {
  if (!canGoFullScreen()) return;
  document.documentElement
    .requestFullscreen({ navigationUI: 'hide' })
    .then(() => (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }).lock?.('landscape'))
    .catch(() => {}); // refused or unsupported: play in the page as it is
}

/** Is the page zoomed in? By how much of it is in view, and not `scale`: with Safari's Page Zoom set, that isn't 1 for a page nobody pinched. */
export const zoomed = (): boolean => {
  const view = window.visualViewport;
  return !!view && document.documentElement.clientWidth > view.width * 1.01; // (a little is rounding)
};

/**
 * Keeps fingers from zooming the page, where the styles alone may not: Safari also tells the page of a pinch, which can refuse it.
 *
 * These listeners do more than refuse pinches, so don't remove them: with one thumb on the stick, quick taps on a fire button
 * were a double tap to Safari, which zoomed in to 1.6 times. Listening to these events, even without refusing any, is what stops
 * it (seen in Apple's simulator, iOS 27.3, with listeners that aren't passive; no test here can show it, as Chromium doesn't do this).
 *
 * Should a page be zoomed in all the same, the class `zoomed` lets a pinch bring it back (styles.css), in a fight too.
 */
export function stopZoom(): void {
  const view = window.visualViewport;
  // Both: a pinch that brings the page back must not go on to zoom it in again. A Mac's trackpad sends these events too, and may zoom.
  for (const type of ['gesturestart', 'gesturechange']) {
    document.addEventListener(
      type,
      (e) => {
        if (!zoomed() && window.matchMedia('(pointer: coarse)').matches) e.preventDefault();
      },
      { passive: false },
    );
  }
  const mark = () => {
    document.documentElement.classList.toggle('zoomed', zoomed());
  };
  view?.addEventListener('resize', mark);
  window.addEventListener('resize', mark); // (a turned phone may tell of the page's new width last)
  mark(); // (a page that was reloaded can start zoomed in)
}

/** Calls `onChange` when the page may have become full screen, or stopped being it. */
export function watchFullScreen(onChange: () => void): void {
  document.addEventListener('fullscreenchange', onChange);
  // (Also this: it can lag behind the event, and canGoFullScreen asks it.)
  window.matchMedia('(display-mode: fullscreen)').addEventListener('change', onChange);
}

/** Safari, Chrome, Firefox and Edge as they are called on an iPhone. Not the browsers inside other apps, most of which can't add to the home screen. */
const ADDS_TO_HOME_SCREEN = /(Version|CriOS|FxiOS|EdgiOS)\/\S+ .*Safari/;

/** Is this an iPhone, where only a home screen icon opens a page full screen, in a browser that can make one? */
export const needsHomeScreen = (): boolean =>
  /iPhone|iPod/.test(navigator.userAgent) &&
  ADDS_TO_HOME_SCREEN.test(navigator.userAgent) &&
  !document.fullscreenEnabled &&
  !installed();

/** Safari itself: others have more than this in their names, some of them a Version too. */
const SAFARI = /\(KHTML, like Gecko\) Version\/(\d+)\S* Mobile\/\S+ Safari\/\S+$/;

/** How to make that icon. Safari has kept Share behind its three dots since version 26, unless its toolbar was changed. */
export const homeScreenSteps = (): string =>
  `${Number(SAFARI.exec(navigator.userAgent)?.[1]) >= 26 ? '••• → ' : ''}Share → Add to Home Screen`;

/** Keeps the screen from going to sleep for as long as it is asked to. */
export class ScreenLight {
  private wanted = false;
  private asking = false;
  private lock: WakeLockSentinel | null = null;

  constructor() {
    // The browser lets the screen sleep again whenever the page is hidden.
    document.addEventListener('visibilitychange', () => {
      void this.update();
    });
    // Safari refuses unless the page was just tapped, so a spectator who came by a link gets it with their first tap.
    window.addEventListener('pointerup', () => {
      if (this.wanted) void this.update();
    });
  }

  keepOn(on: boolean): void {
    if (on === this.wanted) return;
    this.wanted = on;
    void this.update();
  }

  private async update(): Promise<void> {
    if (!this.wanted) {
      const { lock } = this;
      this.lock = null;
      await lock?.release();
      return;
    }
    if (
      this.asking ||
      (this.lock && !this.lock.released) ||
      document.visibilityState === 'hidden' ||
      !('wakeLock' in navigator)
    )
      return;
    this.asking = true;
    try {
      this.lock = await navigator.wakeLock.request('screen');
    } catch {
      /* refused (a low battery): the screen sleeps as usual */
    }
    this.asking = false;
    if (!this.wanted) await this.update(); // let go while asking
  }
}
