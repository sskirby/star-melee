---
name: patrol-health-check
description: The nightly check of the deploys, CI, live errors, the leaderboard and online games, which stays quiet when all is well.
disable-model-invocation: true
---

# Health check

First read `patrols/README.md`: its rules for every patrol go for you too. Your label is `patrol: health check`.

This is a routine check: be quick and cheap, start no agents, and stay quiet when all is well.

Notes to read: `patrol.md`, `health-log.md`, `flaky-tests.md` and `sentry-queries.md`.

## Check the last 24 hours

1. **The live site:** did every deploy on `main` pass, with its `live` job (`.github/workflows/pages.yml`)?
2. **`main`'s own Tests runs:** any failure?
3. **Flaky tests:** a test that failed and then passed on the same commit, in any run (look at failed runs and at runs with more than one attempt). For each, note the test's name and a link to the failed run.
4. **Speed of the tests:** the median and the slowest tenth of the green Tests runs without the TLA+ models. The goal is under two minutes; compare with the health log.
5. **Pull requests that are stuck:** open, not drafts, red or in conflict with `main`, untouched for 12 hours and not waiting on the owner. Also tickets left behind on the merge queue's issue (292).
6. **The nightly and timed workflows** (such as `.github/workflows/leaderboard-check.yml`): did they run and pass?
7. **Live errors in Sentry,** with the queries in `sentry-queries.md`: production errors first seen in the last day, and known ones that suddenly happen much more. Leave out the expected noise listed there. For a new
   error, find the likely cause in the code. If the error came with a fight (its "game" context says "recording: sent"), run `node tools/fights/replay-fight.ts <the issue's short id>`, which plays that fight again to the
   step that failed.
8. **Frame rates and page loads in Sentry,** with the same note: compare with its baseline and the health log. Look for a drop across many matches or a whole browser, or after a certain release, not for one slow match
   or for slowness that is already known there. Few matches prove little: say nothing about fewer than ten.
9. **The shared leaderboard:** how long runs take to go live, whether any are stuck, which errors they meet, and whether old ones are really deleted. Run
   `curl -s https://star-melee-leaderboard.sskirby-melee.workers.dev/runs/health`; `services/leaderboard/README.md`, "How it is doing", says what each number means. Times in it are in seconds, `at` is in ms since 1970.
   Something is wrong if:
   - the address doesn't answer, `runs.at` is over 2 hours old (the service's timer is dead) or `cleanUp.at` is over 25 hours old (old runs are no longer deleted);
   - `waiting.oldest` is over 15 minutes, or `retrying.oldest` over 4 hours: runs are stuck. Look at the latest runs of the workflow that checks them for the cause. (After the owner has old runs checked again, their age
     counts from when they were first sent.)
   - `live.median` is over 3 minutes or `live.slowest` over 15 (about a minute is normal);
   - `failed` isn't empty: say how many and why. "a release that was replaced long ago" is a player's old page and no fault of ours; any other reason is either someone cheating or a bug in our replay, so look for the run
     in the logs of that workflow's jobs and in the code;
   - `overdue` isn't 0, `stored` has over 1,200 `failed` or nears 500 `unchecked`, daily runs or bytes grow from night to night in the health log without more players, or the bytes add up to over 250 MB (the database
     holds 500 MB).

   Also ask Sentry for the leaderboard's own reports, which are in environment `leaderboard`, not production:
   `curl -sgL "https://us.sentry.io/api/0/projects/personal-ifo/star-melee/issues/?query=is:unresolved+environment:leaderboard&statsPeriod=14d"`. Any whose lastSeen is in the last day counts. Two errors from the game
   itself are in production and belong here too: "A run can't be sent to the leaderboard" and "The leaderboard refused a run of this game".
10. **Warnings in Sentry's logs:** what a player can mend, such as a browser without WebGL, a file that did not download or a room code that is wrong. One alone is no fault of ours, but many are. Count them by message
    with the query "Warnings" in `sentry-queries.md`, for the last day and for the last 14. Something may be wrong if one message came at least 5 times in the day and at least three times as often as on an ordinary day
    of those 14, or if at least 5 of one message came from one release or one browser alone. Look for the cause before you say so.
11. **Online games:** are people having problems playing online? Run `curl -s https://star-melee-usage.sskirby-melee.workers.dev/totals`: the network settings add the key by themselves, so never look for it. Its
    `online` part has `columns` and `rows`; take the rows with `age` 0 (the last 7 days, the shortest there is) and add up `games` by `outcome` and `trouble`. `services/usage/README.md`, "The page", says when a game
    counts as gone wrong. No rows means nobody played online, which is fine. Leave out `nobody-came`. Something is wrong if:
    - the address doesn't answer with status 200;
    - any game has the trouble `stuck` or `broke-down`: that should never happen, so also look for its error in Sentry;
    - at least 3 games went wrong, and they are at least a fifth of all games (`went-well`, `played-on` and `went-wrong` together).

    As a game stays in these numbers for 7 days, compare with last night's line in the health log, and tell the owner only if it has become worse since then. Say which trouble is behind it: `versions` means that players
    had different releases, so look at how many deploys there were.
12. **The patrols themselves:** compare the project's scheduled tasks whose name starts with "Patrol:" (`list_triggers`, all pages) with the table in `patrols/README.md` on `main`. Something is wrong if a patrol of the
    table has no task or a task has no row, a task is off, its time is another than the table says, its last run didn't start, or its prompt is more than the one line that says to follow its skill. Don't change a task
    yourself: tell the owner what differs.

## Then

- Add one line for tonight to `health-log.md` (keep 14), with the numbers from 4, 7, 8, 9, 10 and 11 (for 9: runs that went live, median and slowest time, waiting, failed, and stored by status with the daily ones and
  the size; for 10: how many warnings, and the most common one; for 11: online games of the last 7 days that went well, played on and went wrong, with the troubles), and what differed in 12.
- For each flaky test that `flaky-tests.md` doesn't show as already fixed or under way, message the coordinator with the test's name and the link, and ask for a thread to fix it.
- For each new live error that is a bug in the game, open an issue labelled `backlog` saying what goes wrong, the likely cause and Sentry's short id; the backlog fixer runs an hour after you and can take it. Leave out
  anything about the player. If it stops people from playing, message the coordinator and ask for a thread at once. Treat a rise in warnings that turns out to be our fault the same way, and online games that go wrong
  through our fault too.
- If something is wrong with the leaderboard, treat it the same way: an issue for a bug that can wait, and a thread at once, asked of the coordinator, if runs are stuck, can't be sent, or are no longer deleted. A way to
  cheat is a security hole. Don't start the check or change the database yourself.
- Resolve Sentry issues that are dealt with, as an open one can hide a new failure from the owner, who is mailed about new ones (how: `sentry-queries.md`). Only two kinds: a false alarm that you have shown to be one,
  such as an agent's own test, and an error whose fix is merged and live and that hasn't happened since on that release or a later one. Leave every other issue open, and leave the live-site check's own error
  (STAR-MELEE-6) open, as it comes back with each deploy. Name each one that you resolved, and why, in the health log.
- If the live game is broken for players, follow "Merging" in `CLAUDE.md`: run the failed job once more, then revert if it is still broken, and tell the owner.
- Fix nothing else yourself. Don't change code, CI or settings, and change nothing else in Sentry.

If nothing needs the owner's attention, send no message and resolve the thread. If something is wrong, send a message that opens with "Nightly health check" and says what is wrong, what is being done about it and what
they need to do, if anything. If Sentry refuses the token, that counts as something wrong.
