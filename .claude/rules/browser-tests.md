---
paths:
  - "e2e/**"
  - "live/**"
  - "playwright*.config.ts"
---

# Writing browser tests

- Sentry's library sends what it is told some seconds later. `sendNow` in `e2e/support/sentry-reports.ts` has it send at once.
- `openGame` stops the game's clock before the first frame. What goes wrong only
  as the game starts by itself, on its own clock, is for `e2e/pages/as-a-player.spec.ts`. Step the stopped clock with
  `window.starMelee.tick(1 / 60)` in a loop: one call plays at most a quarter of
  a second, however much you ask for. Call `setRendering(false)` when a test only
  checks state.
- A fight begins at once in `openGame`'s page, and goes on at once after a pause, unless it is given `countdown: true`. Its result comes at once too, unless it is given `highlights: true`. The same goes for the `openGame` and `room` of the unit
  tests. With a countdown, set `game.startsIn = 0` to get past it (not online): the world stands still until then.
- Call `noPixels(page)` before `openGame` when a test counts or measures what is drawn but reads
  no pixels. Otherwise software GL draws it all, and the next test on that machine waits for it. In a test that does read some, run the frames before those
  that it looks at in `window.unpainted(() => ...)` (`e2e/support/fixtures.ts`).
- Call `plainPictures(page)` (`e2e/support/fakes/painter.ts`) before `openGame` when a test waits for the sky, a planet or the hulls' pictures
  but doesn't look at what is painted: the workers take 5 to 10 seconds of a CI machine over them.
- A page's first drawn frame takes about 2 seconds on software GL. Half of that is the reflections on the hulls: call
  `noReflections(page)` (`e2e/support/fixtures.ts`) before `openGame` when a test compares pixels but not those. `query: '?quality=low'`
  leaves the bloom out, which halves every frame.
- **That a screen fits, and that nothing on it is covered, cut off or out of reach,** needs no test of its own: `e2e/ui/layout.<part of the game>.spec.ts` checks it (`e2e/support/layout.ts` says what counts
  as a fault) on every screen at the sizes we support. For a new screen, or one that can now hold more, add a `look` there with as much on it as there can be: it takes a
  tenth of a second. A test of places is only for what that can't see: that nothing moves when something is pressed, how much room is
  left over, a box without words that lets the mouse through, what is see-through. What lies over a fight and others must keep
  clear of has `data-keep-clear`.
- Don't step the game inside `expect.poll`: it waits up to a second between tries. `tickUntil(page, done)` (`e2e/support/fixtures.ts`) plays on until it is so,
  and `runUntil` in `e2e/online/online.spec.ts` does with two players. `mise run lint` finds the plain cases.
- To see that something does *not* happen, don't wait a while: move the clock on for a timer of ours (`page.clock`), cause something allowed that comes after it,
  or `mouseNoticed` for what the resting mouse would set off.
- What the game draws by chance (`src/maths/chance.ts`) is the same after each load of the page: the ships on the menu, a random team, the seed of a fight, also online.
  `Math.random`, for effects and sounds, isn't: three.js calls it for each object it makes, and models are built on a timer.
- Keep a test that draws under about 30 seconds on CI (its log lists each one),
  half the limit, so that a slow machine can't run it out of time.
- Stand-ins for what tests can't use for real, such as PeerJS, each have a file in
  `e2e/support/fakes/` (for tests without a browser: the `fakes/` beside the other helpers). One that runs in the page is
  passed as source text, so it imports nothing but `unit/support/emitter.ts` and has
  no static fields.
- Wait for what the test needs (`expect`, `page.waitForFunction`, `waitForGame` after a `goto` or a reload), never for time to pass, nor for
  something that was on the page before it. Read what is there only briefly in the same `page.evaluate` as what brings it about.
- Run a new browser test, or one whose timing you changed, 12 times before you push it: `npx playwright test <spec> -g "<name>" --repeat-each 12`.
