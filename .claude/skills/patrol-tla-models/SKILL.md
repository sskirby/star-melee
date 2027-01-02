---
name: patrol-tla-models
description: The weekly patrol that finds where online play and its TLA+ models have drifted apart, and puts it right.
disable-model-invocation: true
---

# TLA models patrol

First read `patrols/README.md`: its rules for every patrol go for you too. Your label is `patrol: tla models`.

The TLA+ models in `tla/` describe online play. `CLAUDE.md` tells whoever changes online play to change the models too, but that is easily missed, and CI only runs the models when
the models themselves change. Each week, find where online play and the models have drifted apart, and put it right.

Notes to read: `tla-patrol.md` (the last commit checked, traps, the log), `patrol.md` and `online-play.md`. Read `tla/README.md` too.

If an earlier pull request of this patrol is still open, finish that one instead of starting another.

## Is there anything to do?

- Fetch the whole git history. List the commits on `main` since the last commit checked that touch what the models cover: the files that `CLAUDE.md` names under "Online messages" and those
  that `tla/README.md` names, wherever they are now, the rest of `src/online/`, and what calls them in `src/match/` and `src/app/`. A file that was moved or split still counts.
- If there are none, or they only move, rename or reword code, write the new commit and a log line in `tla-patrol.md`, send no message, resolve the thread and end.

## Compare

- Read each remaining change, and the code around it on today's `main`, against the model that covers it: who may send what and when, what is kept or thrown away when someone leaves, returns
  or looks away, what each side waits for, and how a new mode or option differs. Read the code itself, not only descriptions of pull requests.
- Drift is a behaviour of the game that the model doesn't allow, a behaviour of the model that the game no longer has and that matters to a property, or a name or statement in `tla/README.md`
  that is no longer right. What it says is left out on purpose is not drift. Don't model something new just because it exists: say in the log what you left out and why.

## Put it right

- Change the models, their cfg files and `tla/README.md` in one pull request. The README describes the models only, never bugs found. Keep the models small: a new behaviour that makes one much
  slower goes in a cfg of its own. CI's wait should stay under two minutes.
- Run every model you changed (`node tools/testing/tla.ts <Module.name>`). For each new behaviour, break a copy of the model on purpose and see that a property fails.
  Every cfg must be in the list in `.github/workflows/test.yml` (`unit/ci.test.ts` checks this). A change to that list waits for the owner, as all of the workflows do.
- If a model, once right, shows a real bug in the game: make it happen in a test on the real code first. Fix it with that test in a pull request of its own if it is small and clear, following
  `CLAUDE.md` for online play, or open an issue.

## Afterwards

In `tla-patrol.md`, write the last commit checked, and add a line to the log (keep 12): date, which changes you compared, what had drifted, what you left out, bugs found, the pull request, how long it took.

Tell the owner, in a message that opens with "Weekly TLA patrol", what had drifted and is put right, and whether it hid a bug in the game. If there was no drift, send no message. If the log shows six
weeks in a row without drift, say so once and suggest running this less often.
