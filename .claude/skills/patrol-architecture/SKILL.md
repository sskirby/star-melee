---
name: patrol-architecture
description: The weekly patrol that finds the code that is hardest to change and makes one contained refactor there.
disable-model-invocation: true
---

# Architecture patrol

First read `patrols/README.md`: its rules for every patrol go for you too. Your label is `patrol: architecture`.

Each week, find the part of the code that is hardest to change, and make one contained refactor there that changes nothing about how the game plays, looks or sounds. The aim is that the next feature or fix is
easier to make, not that files are shorter. Be on the lookout for concepts and abstractions that can be created, or that have become too big and need to be split, and check that the code stays readable.

Notes to read: `architecture-patrol.md` (its list of what to do next, the owner's decisions and the log), `patrol.md`, `architecture-review.md` and `readability.md` (how the owner wants code to read). Read "Code
that reads well" in `CLAUDE.md` and `.claude/rules/words.md` above all.

If an earlier pull request of this patrol is still open, finish that one instead of starting another.

## Look

- Fetch the whole git history. Measure what has changed since last week: size, how often a file changes and how many files change with it, how often it causes bugs (types of pull requests in
  `/mnt/project-files/pr-breakdown/prs.json`), tangled imports, functions with many branches.
- **Missing concepts:** something the code talks about everywhere but has no name for. Signs: values or lists that always travel together, the same condition asked in several files, the same few lines written out
  again, a group of functions that all take the same things, comments that explain the same idea in several places.
- **One fact kept as several loose flags.** Signs: booleans or optional fields of which some combinations make no sense, one that means nothing without another, several functions that each work out the same answer
  from them, a call with bare booleans. The cure is one value that can only say what can happen, made in one place, as `FightResult` (`src/campaign/fight-result.ts`) and the second seat of the gauntlet
  (`src/match/modes/coop.ts`) are. `node /mnt/project-files/architecture-patrol/flags.mjs <checkout>` lists functions and types with many flags (its first line says what it needs): look at what is new on it since
  last week. Most of what it lists is fine, as flags that are independent of each other are no fault. The cases known so far are in `architecture-patrol.md`.
- **Code that repeats what a shared helper or UI piece already does, in other words.** Read what was merged since last week against the shared helpers, wherever they are now: `CLAUDE.md` names them (`src/maths/`,
  `src/sim/space/`, `src/ui/kit/`, the hull parts in `src/render/models/`), and the test helpers are in `unit/support/`, `integration/support/`, `e2e/support/` and beside the tests. `mise run lint`
  (`tools/lint/lint.ts`) finds the plain cases, so look for what it can't match: the same idea written another way, a class list copied between screens, a small function written again under another name. A few such places
  may be put right in one small pull request besides the week's refactor, under the same rules. If one plain form keeps coming back, propose a rule for it to the owner: it changes a check, so its pull request waits.
- **Concepts that have grown too big:** a class or type that does several jobs. Signs: many fields of which each method uses only a few, many optional fields that only go together in certain cases, section headings
  inside a class, a name that no longer says what it is, special cases for one kind of thing in code for all kinds.
- The list in `architecture-patrol.md` is the starting point; add what you find to it, and change its order if the numbers say so.

## Check that the code stays readable

- Read the functions that were added or changed on `main` since last week against "Code that reads well" and the list of words. Look for what lint can't see: a function that mixes levels of abstraction, a name that
  hides or misstates what a function does, a caller below its steps, a word with a second meaning or a second word for one thing. Put right the clear cases in the small pull request named above. If one rule is broken
  again and again, say so to the owner and propose how to check it.
- Note in the log, with last week's numbers beside them: functions in `src/` over 60 lines and over 100 lines (without `src/render/models/`, `src/render/textures/` and migrations), functions with more than six
  parameters, the lines of the five largest files of `src/`, and how many lint rules are switched off by a comment (biome-ignore, lint-ok). A number that got worse needs its cause in a few words.
- The cold reader is a patrol of its own (`cold-reader.md`): don't start one. What it found and hasn't mended is in `/mnt/project-files/cold-reader/findings.md`. Leave those names to it, but look there for functions
  that do two jobs or concepts without a name, which may be worth the week's refactor. If its pull request is open, leave out the files it changes.

## Pick one

- Read the code. A number only points at a place: say in one sentence what is hard to do there today and will be easy afterwards. If you can't, pick something else. A new abstraction must replace at least three places
  that exist today, not ones that might come.
- Leave out what an open pull request or another thread of the project is changing: look at the files of every open pull request, and at the threads at work (`list_threads`). Big moves in a file that a feature is
  being built in cost more than they gain.
- Leave out what `architecture-patrol.md` says to leave alone, unless something has changed.

Contained means: one pull request that a reviewer can follow, about one idea, with no change to the config format, the online messages, the saved data or the rules. Anything bigger, such as a new structure that
several files must follow, or work over several pull requests, is not yours to start: write the owner a short proposal (what is hard today, what it would look like, what it costs and risks, in under 200 words) and ask
with a decision card. Once the owner has said yes to one, which `architecture-patrol.md` then says, you may do its next step as the week's refactor. Never have more than one proposal waiting.

## Do it

- The recorded fights must pass unchanged: never record them again in a refactor. `mise run bench` must print the same hash before and after, and not be slower beyond the noise. Raise no `PROTOCOL_VERSION`. If a TLA+
  model covers the code, its names in `tla/README.md` must still be right.
- Cover the behaviour with tests before you move it, where it isn't yet. Never loosen or remove a test to make a refactor pass. If the new shape makes a plain unit test possible, write it.
- Apply a pattern everywhere it belongs or not at all. Add no dependency. Update `CLAUDE.md` where it says where code goes.
- A bug you find on the way: leave the refactor as it is, and open an issue, or fix it in a pull request of its own if it is small and clear.
- Tell the reviewers that any change in behaviour is a finding.

You may merge these refactors yourself, by the rules for every patrol. A change that a player could notice is a surprise: bring it to the owner.

If nothing is worth doing this week, or everything worth doing is being changed by others, change nothing and say so in the log. That is a fine outcome.

## Does the health check still run?

It compares the scheduled tasks with the table in `patrols/README.md` every night, but nothing watches the health check itself. See that its scheduled task is on, holds the one line that points to its skill, and that
`health-log.md` has a line for last night. If not, tell the owner.

## Afterwards

In `architecture-patrol.md`, bring the list up to date, and add a line to the log (keep 12): date, what the numbers said, the readability numbers, concepts found, what you did and why, the pull request, what you
learned. If looking and refactoring turn out to be too much for one run, say so there and suggest to the owner that they be split.

Tell the owner, in a message that opens with "Weekly architecture patrol", what is easier to change now, and whether the code got more or less readable, with the number that shows it. If you changed nothing, no number
got worse and you have nothing to ask, send no message.
