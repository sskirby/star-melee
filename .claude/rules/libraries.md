---
paths:
  - "**/package.json"
  - "**/package-lock.json"
  - "**/.npmrc"
  - "mise.toml"
  - ".github/workflows/**"
  - "tools/library-age.ts"
---

# Libraries

A weekly patrol brings them up to date. Any version, of a library's own libraries too, has to have been out for 7 days first:
`.npmrc` tells npm, and CI checks the lockfiles (`tools/library-age.ts`), as npm before 11.10 ignores that. If `npm install`
finds "no matching version ... with a date before", take an older one rather than get round it. The same wait goes for Node,
mise and the GitHub Actions in the workflows, which are named by commit, as a tag can be moved.

Only a fix for a **critical** hole goes in sooner, once these are true: GitHub has reviewed the advisory (`npm audit` lists it), our
version is in its range, the new one is the fix it names, and what changed in the package is that fix and nothing odd (a new install
script, a new publisher, unreadable code). Name that package in the `.npmrc` beside its lockfile, `min-release-age-exclude[]=<name>`,
in the same pull request: CI takes the line for that one only. Take it out again once the version is a week old, as npm still goes by it (and before
the package can be let through a second time).

The cloud's own npm is older than 11.10, so there nothing stops a version that is too new until CI does: look up its date first (`npm view <name> time`).
