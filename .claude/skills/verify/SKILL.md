---
name: verify
description: Check a change by playing it in a real browser and attaching stills or a short clip. Use before reporting any PR ready, or when asked to verify, show or film something in the game.
---

# Verify a change by playing it

Tests check what you thought to assert. This checks what a player would see: drive the built
game to the changed feature with real key presses and clicks, look at the pictures yourself, and
hand them over as proof.

## 1. Decide what would prove it

Write down, before running anything, what a player does to meet the change and what they should
then see. Include the nearest thing that could have broken (the same ability on another ship,
the same menu on a phone, the effect while paused).

For something new or moved on a screen, also name the nearest screen that has something like it (the melee's ✕ and the gauntlet's),
and capture both. It should have the same place, look and words there, and belong with what is beside it: if not, make it so, unless the owner chose otherwise. If what you built differs from the mockup the owner picked, show the owner and wait for their yes before merging.

| The change | What to capture |
|---|---|
| A look: ship, effect, HUD, menu | A still of it, and the same still from `main` |
| Movement, timing, an effect that plays out | A clip of 2 to 5 seconds, and `main`'s if the difference is the point |
| A rule or a stat | A still or clip of the rule in play, plus the numbers read from `window.starMelee.world` |
| Layout or touch | Stills at a desktop size and on a phone |
| Refactor or tooling that reaches the game | One still of the menu and one of a fight: nothing changed, no page errors |
| Online play | The two-page tests in `e2e/online/`; stills only if something on screen changed |
| Nothing the page loads (docs, tests, CI) | Nothing. Say so in the report and go on to the stamp in step 4 |

## 2. Write the check

Put a throwaway script in `.verify/` (git-ignored). `tools/pictures/verify-kit.ts` builds and serves this
checkout, opens it in a headless browser, and does the timing and pictures:

```ts
// .verify/flak.ts
import { openKit } from '../tools/pictures/verify-kit.ts';

const v = await openKit();
await v.startMatch({ ships: ['bastion_carrier', 'talon_interceptor'], humans: [true, true], seed: 5 });
await v.play(2);              // the big rings that point out the ships at the start close in
await v.clip('flak', async () => {
  await v.play(1, ['KeyF']);  // a second with player 1's primary held
  await v.play(1.5);          // then let the shells burst
});
await v.still('flak-close', { closeUp: { ship: 0, height: 500 } });
await v.press('Escape');
await v.still('paused');
await v.close();              // fails if the page reported an error
```

Run it with `mise exec -- node .verify/flak.ts` (plain `node` where mise is missing). It prints
each file it writes to `.verify/out/`. The options are described in `tools/pictures/verify-kit.ts`; beyond them:

- `openKit` first plays the game once as a player does, in a page of its own on the game's own clock with sound, and fails if that
  goes wrong. The rest steps the clock by hand, which hides what goes wrong only as the game starts by itself. So a check
  without the kit has to do the same: `playAsAPlayer(page, url)` from `live/as-a-player.ts`.
- `v.page` is the Playwright page: click menus with it (`v.page.getByRole(...)`), and read or set
  up the game with `v.page.evaluate(() => window.starMelee...)`. Time only moves in `v.play` and
  `v.press`, so call `await v.play(0.1)` after a click that the game answers on its next tick.
- Ships start too far apart to hit each other. Put them where you need them, with the camera on them:
  `await v.place({ x: 387, y: 541 }, { x: 937, y: 541, angle: 180 })`. The arena is 4800 by 2700 with the
  planet in the middle at (0, 0), y points up, and angles are degrees anticlockwise from facing right.
- Both players on `humans: [true, true]` do nothing unless you press their keys
  (`config/controls.json`), which is the easiest way to stage something. They still fall towards the planet.
- Get the state by playing to it if you can. If you set it by hand, say so in the report.
- A phone: `import { devices } from '@playwright/test'` and
  `openKit({ context: devices['iPhone 15 landscape'] })`. Upright, all it shows is "turn your phone sideways".
- A layout change may show only at some widths, or on one item far down a list. Find where with
  `v.page.evaluate`, set the window with `context: { viewport: { width: 640, height: 720 } }`, and bring the
  item into view with `scrollIntoViewIfNeeded()`. A still `of` an element shows whatever covers it.
- Drawing takes about a quarter of a second a frame, so a 3-second clip takes about 30 seconds. Keep clips
  short: `v.play` outside a clip draws nothing and is quick, so use it to get there. For something small,
  take a close-up still inside the clip too; it adds no frames to it.
- Clips need `ffmpeg`. Without it, take three or four stills through the moment.

**Before and after.** One command runs the script on the game as it was before your branch and as it is
now, and joins the pictures of the same name side by side, before on the left:

```sh
mise exec -- node tools/pictures/before-after.ts .verify/flak.ts   # prints the files it made, in .verify/flak/
```

It also makes a sheet of twelve frames spread over each clip (`flak-frames.jpg`), which does for step 3 unless you are after
something quick, and prints whatever the script logs on each side, such as numbers read from the world.
The script has to run on both games: where it uses something only your branch has, ask
`process.env.VERIFY_SIDE === 'after'` first.

## 3. Look

Open every still. For a clip, look at frames through it:
`ffmpeg -i .verify/out/flak.mp4 -vf "fps=5,scale=480:-1,tile=5x5" -frames:v 1 .verify/out/flak-frames.jpg`
(five frames a second, room for five seconds; more a second for something quick).

Compare what you see with what you wrote in step 1. A picture that doesn't show the change proves
nothing: move the camera or the moment and take it again. If something looks wrong, even
something you didn't touch, find out why: fix it if your change caused it (with a test that fails
without the fix), otherwise mention it.

A check here doesn't replace a test. Anything you had to look for that a test could assert
belongs in one, at the lowest level that covers it (`CLAUDE.md`, Tests).

## 4. Report

- Attach the one to three pictures or clips that show the change best, before and after side by
  side if you have both. In a Claude project, copy them to a folder for the topic in the project
  files and attach them to the message that says the PR is ready.
- Say in a line or two what you played and what it showed, and anything you couldn't check
  (sound, a real GPU's speed, two real networks).
- Never commit them, and don't put them in the PR; `.verify/` stays out of git.
- Then stamp the PR's last commit as verified, saying in words what was played and seen. This writes a "Verified"
  line in the PR's description:
  `mise exec -- node tools/pull-requests/stamp.ts verify <number> "Fired the flak gun on two ships; the shells burst where they should"` (plain `node` where mise is missing)
- The next push needs a new stamp. If you change the code the page runs after this (review fixes included), run the script again before saying it's ready.
