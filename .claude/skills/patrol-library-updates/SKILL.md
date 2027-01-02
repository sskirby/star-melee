---
name: patrol-library-updates
description: The weekly patrol that updates libraries, Node and GitHub Actions once a version has been out for a week.
disable-model-invocation: true
---

# Library updates patrol

First read `patrols/README.md`: its rules for every patrol go for you too. Your label is `patrol: library updates`.

Keep our libraries up to date, but let every new version soak first, so that a hijacked package is found by others before we use it. Only critical, validated security fixes may go in sooner
(`.claude/rules/libraries.md`).

Notes to read: `library-patrol.md` (tags seen, traps, the log) and `patrol.md`.

If an earlier pull request of this patrol is still open, don't open another of its kind (see below): bring it up to date if it is in conflict with `main` or red.

Use the Node of `mise.toml` and the npm that comes with it, never an older npm (it ignores the wait).

## Look for updates

1. Libraries, in each folder that has a `package-lock.json` (`FOLDERS` in `tools/library-age.ts`): `npm outdated` and `npm audit`. With our `.npmrc`, `npm outdated` only offers versions that are at least 7 days old.
2. Libraries of our libraries: `npm update --package-lock-only` in the same folders. (It fails while a version we have locked is itself under a week old: then leave this for next week.)
3. Node (`mise.toml`): the newest release of the major version we are on that is at least 7 days old in https://nodejs.org/dist/index.json. If the new Node also needs changes elsewhere, look for the places that
   name the version.
4. GitHub Actions and mise in `.github/workflows/`: `git ls-remote --tags`, by the rule in `library-patrol.md`: only a tag that its table has at the same commit from at least 7 days ago. Add the new tags you see to
   the table. A tag that now points at another commit than the table says is a warning sign: don't take it, and tell the owner.

Never get round the wait: no `--min-release-age=0`, no older npm, no exemption, except for a critical security fix that meets every condition in `.claude/rules/libraries.md`.

## Before taking a version, look at how it differs from ours

- Its changelog or release notes, for what may break or change the game (three.js and React above all).
- Warning signs: a new install script, a publisher who never published it before (`npm view <name>@<version> _npmUser dist.attestations scripts`), provenance that earlier versions had and this one lacks, new
  dependencies that make no sense, unreadable code that wasn't there. Compare the package's files with `npm diff` where anything looks odd, and always for a package that runs in CI with a secret (wrangler) or that
  has an install script. Never run a package's code to find out. If a sign stays unexplained, leave that version out and tell the owner.

## Make at most three pull requests

From branches of your own, and never mix these kinds:

- **Small:** every minor and patch update together, and the Node update within its major version.
- **Major:** one major update, or three.js, whose every release can change pictures: one such library at a time, with the code changes it needs. The others wait for next week: name them in the log.
- **CI:** the GitHub Actions and mise, and anything else in `.github/workflows/`.

If a library breaks something and the mend isn't small, leave it out and say so. Keep versions exact (`npm install --save-exact`). If the saved fights change, that is a bug, not something to record again. For
three.js, React, Vite, Tailwind or CodeMirror compare the game's pictures before and after (`mise run before-after`).

Take out of each `.npmrc` any `min-release-age-exclude[]` line whose version is a week old by now.

## Merging

You may merge the small pull request yourself, also when one of its updates closes a security hole (which `CLAUDE.md` would have you ask about), if that version has been out for a week like the rest. Leave open for the owner: the major and the CI pull request, a security fix that skipped the wait, and any where something was odd or surprising: a warning sign, a
visible change in the game, a change of our code beyond a line or two, a review finding left over, or three rounds to get right.

## Afterwards

Add a line to the log in `library-patrol.md` (keep 12): date, what was updated, what waits and why, the pull requests.

Tell the owner, in a message that opens with "Weekly library patrol", what was updated and is live, and anything that looked suspicious. If there was nothing to update, send no message.
