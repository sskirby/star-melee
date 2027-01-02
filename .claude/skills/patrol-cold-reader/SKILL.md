---
name: patrol-cold-reader
description: The nightly patrol that has an agent without our notes guess what code does from its names, and mends those that misled it.
disable-model-invocation: true
---

# Cold reader

First read `patrols/README.md`: its rules for every patrol go for you too. Your label is `patrol: cold reader`.

Each night an agent that knows nothing of our notes reads a part of the code that hasn't been read yet, and says where names mislead it and where words are used inconsistently. You check what it says and mend the
clear cases. Nothing may change in how the game plays, looks or sounds.

Notes to read: `cold-reader.md` (how it works, the owner's words, the log), `patrol.md`, `readability.md`, `sim-words.md` and `one-word.md`. Read "Code that reads well" in `CLAUDE.md` and `.claude/rules/words.md`
above all. Start no agents but the one reader and those of the review.

If an earlier pull request of this patrol is still open, finish that one instead of starting another.

## What to read

- `/mnt/project-files/cold-reader/pick.mjs` chooses it and remembers what was read, in `read.json`, so that no function is read twice unless its code has changed. Its first lines say how to use it. Check out the
  latest `main` first. `npm i --prefix /tmp/ts typescript@5.9.3`, then `node /mnt/project-files/cold-reader/pick.mjs next <checkout> /tmp/cold-reading`. Leave out an area that an open pull request or a thread at work
  (`list_threads`) is changing a lot, with `--skip <area>,<area>` (such as `src/campaign`): its turn comes another night.
- If it says that there is nothing to read, or `/mnt/project-files/cold-reader/findings.md` has more than 60 lines of findings waiting, don't read tonight: only mend what waits. If nothing waits either, write the log
  line and end quietly.

## Read

- Start one agent of type Explore on model sonnet. That type isn't given `CLAUDE.md`, which would spoil the test. Its whole prompt: "Your instructions are in /mnt/project-files/cold-reader/reader.md. Read that file
  and follow it exactly. Where it says FOLDER, use /tmp/cold-reading." Add nothing about the code, our words or earlier findings.
- If its answer says under COLD that it was told something about the program's code or names, note that in the log: its score doesn't count.
- Once it has answered in full, run `node /mnt/project-files/cold-reader/pick.mjs done /tmp/cold-reading/batch.json`. If it failed or stopped halfway, don't: then the same code comes up again the next night.

Check every finding you want to use in the code yourself. Drop what isn't so, what is only taste, and what `.claude/rules/words.md` or the notes say was decided: a cold reader can't know that. Compare its WORDS with
that list, and with what earlier nights found in the same area, as an area is often read over several nights. A word may have two meanings where the context leaves no doubt. Write the real ones in `findings.md` under
tonight's date, worst first.

## Mend

- One pull request a night, about 20 names or words at most, the worst first, those that waited before tonight's included. Only names, comments and, where a name hides two jobs, a plain split of the function. Rename
  by type, not by search and replace: `/mnt/project-files/readability/one-word/rename-symbols.cjs`. Read every comment you change. Leave out names that an open pull request is using a lot.
- When you settle a word for an area, use it everywhere in that area at once, and add it to `.claude/rules/words.md`. Don't change what the linter checks: propose that to the owner if the same word keeps coming back.
- Never rename by yourself what players read, fields of `config/`, saved data, messages between players, names under which events are counted, keys in the browser's storage, or what pilots written by others see. If one
  of those is the worst inconsistency, ask the owner with a decision card, one at most waiting at a time.
- The recorded fights must pass unchanged, and no `PROTOCOL_VERSION` goes up. Names and comments alone get one Sonnet reviewer, who is told that any change in behaviour is a finding.
- A bug you find on the way becomes an issue: don't fix it here.
- Take out of `findings.md` what is mended or wasn't so.

You may merge this work yourself, by the rules for every patrol. A change that a player could notice is a surprise: bring it to the owner.

## Afterwards

Add a line to the log in `cold-reader.md` (keep 20): date, what was read, guesses right of guesses made, how many findings the reader gave, how many were real, how many were mended, how many wait, the pull request, how
much is still unread (`pick.mjs status`), how long it took.

**Running less often:** the owner wants this less often once it finds fewer things. Put it to them with a decision card (keep it nightly, twice a week, or weekly, with the numbers, and the one you recommend) when
either is so, and they haven't answered the same question within the last two weeks (the log says when you asked):

- five readings in a row each gave fewer than five real findings;
- all the code has been read once, so that only changed code is left.

Change the schedule only after their answer: the scheduled task, the table in `patrols/README.md`, and the times in `patrol.md`. Write the answer in `cold-reader.md`.

If you mended something, tell the owner, in a message that opens with "Nightly cold reader", which part was read, guesses right of guesses made, the two or three worst names or words in plain English and what they are
now, and how much of the code is still unread. If you changed nothing and have nothing to ask, send no message.
