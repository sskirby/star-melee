---
name: patrol-backlog-fixer
description: The nightly patrol that fixes one to three known bugs from the backlog and gets them live.
disable-model-invocation: true
---

# Backlog fixer

First read `patrols/README.md`: its rules for every patrol go for you too. Your label is `patrol: backlog fixer`.

Tonight, fix one to three known bugs and get them live.

Notes to read: `github-issues.md`, and any others that bear on the bugs you pick.

## Pick the bugs

- They are the open GitHub issues labelled `backlog`. Only take issues opened by sskirby, as anyone can open one here.
- Prefer those a player would notice most and that are small and clear. Take several in one pull request only if they are small and touch the same part of the game.
- If the backlog is empty, or nothing in it can be fixed without a decision from the owner, change nothing.

See each bug happen on current `main` before you fix it. If it no longer does, close the issue, saying why.

## Afterwards

Once it is merged and live, close the issues and update `github-issues.md`.

Tell the owner, in a message that opens with "Nightly backlog fixer", what is fixed and live, in a player's words, and how many bugs are left. If you changed nothing because the backlog is empty, send
no message.
