---
name: patrol-test-speeder
description: The nightly patrol that makes the one change that speeds up the tests most, without losing any coverage.
disable-model-invocation: true
---

# Test speeder

First read `patrols/README.md`: its rules for every patrol go for you too. Your label is `patrol: test speeder`.

Tonight, find the one thing that would speed up the test suite most, and do it without losing any coverage.

Many agents work in parallel and all share CI, so its machines are the bottleneck. Review agents also run the unit tests over and over in their own containers. So three numbers count: how long a pull request waits
for CI (goal: under two minutes), the machine time one CI run uses in all, and how long `mise run test` takes.

Notes to read: `patrol.md`, `test-speeder-log.md`, and what was tried and didn't help: `ci-speed.md`, `unit-test-speed.md`, `browser-tests-to-unit.md`, `e2e-cost.md` and `flaky-tests.md`.

## How CI's machines are shared, every run

Check how they are shared between the browser (e2e) tests and the unit and integration tests, also when you work on something else or nothing else is worth doing:

- From the same recent green runs as the three numbers, take how many machines each kind has (the `unit` and `ui` jobs in `.github/workflows/test.yml`), when each kind's last machine ends, and how far apart the
  machines within a kind end.
- If one kind regularly ends well before the other, work out whether another split would shorten the wait: moving a machine from one kind to the other, or using fewer. Count each machine's set-up time, which doesn't
  shrink with its share of the tests. Prefer a split that needs no more machines in all.
- If the machines within one kind end far apart, the noted times of its slow tests may be out of date (`CLAUDE.md` says how to note them again).
- Put the split and both end times in tonight's log line, also when they are fine as they are.
- If another split would save about 5 seconds of the wait or more, or 30 seconds of machine time without a longer wait, propose it to the owner with the measured times and the expected gain. Changing the number of
  machines changes the workflow, so it waits for their decision. This proposal is besides tonight's one improvement and needs no pull request yet. Don't repeat one that was declined or not yet answered, unless the
  numbers have clearly changed.

## Find it

- Take the three numbers from several recent green runs, as runs of the same tests differ by nearly 20%. The CI logs list each test's time, but a slow drawing test can make the one after it look slow.
- Look for: browser tests that could run in Node (`CLAUDE.md` says which level fits what), tests that draw, wait or open the game more than they need, slow unit tests, set-up steps of the jobs, and CI machines that
  end far apart.
- Find the real cause by measuring before you change anything. Skip what an open pull request or another thread is already doing.

## Do one improvement, in one pull request

- Never remove, skip, loosen or shorten a test to save time unless another test covers the same behaviour, and show that it does: undo the code it covers and see the other test fail. Don't add retries or raise time
  limits. Any choice about giving up coverage is the owner's.
- Measure the same tests before and after, more than once, and on CI too. If the gain is lost in the noise, drop the change, log it as tried, and stop there.
- You may merge only changes to tests and tooling yourself. Everything else waits for the owner.
- If the pull request has to wait for the owner, put it to them with the measured gain.

## Afterwards

Write what you learned in the note it belongs to, and add a line to `test-speeder-log.md` (keep 20): date, the three numbers, the split of the machines, what you did or tried, the measured gain, the pull request.

If nothing is worth doing tonight (as a guide, nothing that saves 5 seconds of the wait, 30 seconds of machine time or 5 seconds of `mise run test`), change nothing, add the log line and end quietly without a
message, unless you have a split of the machines to propose. If the log shows five such nights in a row, say so once and suggest running this weekly.

Otherwise tell the owner, in a message that opens with "Nightly test speeder", what is faster and by how much, before and after.
