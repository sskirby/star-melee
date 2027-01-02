---
name: patrol-bug-hunter
description: The nightly patrol that plays one part of the game to find bugs nobody has reported, and fixes the clear ones.
disable-model-invocation: true
---

# Bug hunter

First read `patrols/README.md`: its rules for every patrol go for you too. Your label is `patrol: bug hunter`.

Tonight, look for bugs in one part of the game that nobody has reported yet, and fix the clear ones.

Notes to read: `patrol.md`, `bug-hunter-log.md`, `iphone-hunt.md`, and those about tonight's part of the game.

**Pick the part.** `bug-hunter-log.md` lists the areas, and which were done when. Take the one that has waited longest, but go first to one that changed a lot on `main` in the last two days.

## Search for new random cases

Every night, whatever tonight's part is. Our property tests (`unit/**/*.property.test.ts`; "Random-case tests" in `CLAUDE.md`) try the same few cases on CI each time, and `mise run explore` tries 50 times
as many new ones.

- Start it at the beginning, on the latest `main`, in the background with its output in a file, beside your own hunt. Where mise is missing: `PROPS_SEED=random PROPS_TIMES=50 node --test 'unit/**/*.property.test.ts'`.
  It takes about 10 minutes on 4 cores. Wait for it to end before you finish.
- A failure prints its seed and path, and the top of `unit/support/property.ts` says how to run that case again. If it passes when run alone, it depends on the cases before it: run that one test again with the
  same seed and `PROPS_TIMES=50`. Find out whether the game or the test is wrong. A bug in the game counts as any other you find. Mend a test that is wrong. Either way keep the case as an ordinary test.
- Don't write throwaway scripts for random play that these tests already do (the campaign, online rooms, junk messages, tweaks, the gauntlet's maps).

## Hunt

For about an hour at most: read the code of that part, and play it, with throwaway scripts on the real game in Node (`integration/support/bare-game.ts`, `unit/src/sim/arena.ts`, `unit/src/online/room.ts`) and in a
headless browser (`tools/pictures/verify-kit.ts`). Try what players do and tests don't: odd orders of events, pauses, rematches, slow or lost connections, small screens, extreme ships and tweaks. A bug counts only once
you have made it happen. Leave out matters of taste. Skip anything already among the open issues labelled `backlog` or in an open pull request.

## On an iPhone too

Play that part of the game in the iPhone simulator on the owner's Mac. Do it at the start, so that it runs beside your own hunt.

- Call `list_devices`, then `start_remote_control` once, with the folder that `iphone-hunt.md` names. Write its instructions from that note, with all of the owner's rules for the Mac in them (no window, no focus,
  no sound, touch nothing of theirs, clean up at the end), the commit of `main` to build, and what to try in tonight's part with real touches: taps, holds, two thumbs at once, quick double taps, pinches, turning
  the phone, leaving Safari and coming back, the smallest and the largest iPhone. Give it 30 minutes. It only looks: it changes no code and pushes nothing.
- Never wait for a person. If the Mac isn't listed or connected, if a prompt is shown for someone to approve, or if nothing has come back 45 minutes after the start, call `stop_remote_control`, skip the iPhone
  part, and do everything else as usual.
- When its report is in, call `stop_remote_control`. Follow up what it found in your own hunt: the same rules decide what is a bug, a fix or an issue.
- Write in `iphone-hunt.md` what you learned about reaching the Mac and about the rig: did it start without a prompt, was the Mac awake, what had to be changed.

## Then

- Fix up to three clear bugs in one or two small pull requests, each with a test that fails without the fix. Every other real bug becomes an issue.
- Ideas for how the game could look, sound, feel or play better are not yours to build: mention the best one at most, as a suggestion.
- Add a line to `bug-hunter-log.md` (keep 20): date, area, what you found, what you fixed, the pull request, whether the random cases ran and what they found, and whether the iPhone part ran.

Tell the owner, in a message that opens with "Nightly bug hunter", which part you looked at, what you found and what is fixed and live, in a player's words, with a still or short clip if anything looks different.
Say in a few words whether you played it on the iPhone simulator too, or why that was skipped. Mention the random cases only if they found something. If you found nothing, say that in one line.
