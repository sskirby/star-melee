---
name: patrol-test-gaps
description: The nightly patrol that finishes the mutation tests of merged pull requests and writes tests for the real gaps.
disable-model-invocation: true
---

# Test gaps patrol

First read `patrols/README.md`: its rules for every patrol go for you too. Your label is `patrol: test gaps`.

The review of each pull request runs a mutation test (`tools/testing/untested.ts`): it breaks the changed code in small ways and lists what no test notices. It stops after 20 minutes so as not to hold up the
review. You finish what it didn't get around to, and add tests for the real gaps.

Notes to read: `test-gaps.md` (which pull requests are done, what waits, the log), `patrol.md` and `capabilities.md`. Read the comments at the top of `tools/testing/untested.ts` and
`tools/testing/untested-record.ts` too, and above all "Tests" in `CLAUDE.md`.

If an earlier pull request of this patrol is still open, finish that one instead of starting another.

## Find the work

- `node tools/testing/untested-record.ts sum --days 30` adds up the records of the merged pull requests, and names those that were not finished or came to no list. Leave out those that `test-gaps.md` says are
  done. If none are left and `test-gaps.md` lists nothing that waits, write tonight's log line and end quietly.
- Take the newest first, up to three pull requests a night and about three hours in all. The rest wait for the next night: how many wait belongs in the log.

## Finish each one

- In a git worktree of its own at the pull request's squash commit on `main` (it must have `tools/testing/untested.ts`, so 11188ca or later), with the packages installed, run
  `node tools/testing/untested.ts --base <that commit>~1 --minutes 120`, output to a file. One command may run for at most 10 minutes in the foreground, so start it in the background with a time limit of over two
  hours, and wait for it to end without polling in a tight loop. Run one at a time, and nothing heavy beside it: they share the processor. If it ends without a list, its last line says what to do. Remove the worktree afterwards.
- Go through the list on today's `main`: is the code still there, and does no test notice that break now? Try it: make the break by hand and run the tests about it, browser tests too where they cover it.
  Then ask whether a player or a contributor would notice the break. Only those that pass both are real gaps. Drop the rest without a word.

## Fill them

- One pull request for tonight's gaps, which only adds or sharpens tests, at the lowest level that covers the behaviour, by the rules in `CLAUDE.md` ("Tests that are easy to read"). Show for each test
  that it fails with the break. At most about ten tests a night: the ones a player would notice most first, and the rest go under "Waiting" in `test-gaps.md`. Keep them fast, as CI is the shared bottleneck.
- If a gap hides a real bug on `main`: fix it, with a test, in a pull request of its own if it is small and clear, or open an issue.
- Leave the pull request open for the owner if it changes in any way how the game looks, sounds, feels or is balanced, any dependency, or `tools/testing/untested.ts`, which is one of the checks.

## Afterwards

In `test-gaps.md`, move the pull requests you finished to "Done", bring "Waiting" up to date, and add a line to the log (keep 20): date, the pull requests you finished, breaks tried and unnoticed, how many
were real gaps, how many tests you added, bugs found, the pull request, how long it took, and what the sum says about how well the tool works.

The owner wants to know how effective the mutation testing is. If you added tests or found a bug, send a message that opens with "Nightly test gaps": the pull requests you finished, how many of the unnoticed
breaks were real gaps, what is now tested, and any bug found. On the first run after each Sunday, also give the totals of the last 30 days from the sum: findings from the list, how many were valid, how many
valid ones it missed, and how much is unfinished. On a night with nothing to do and no totals to give, send no message. If the log shows ten nights in a row without a real gap, say so once and suggest
running this weekly or not at all.
