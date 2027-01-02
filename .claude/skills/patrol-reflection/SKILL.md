---
name: patrol-reflection
description: The weekly look at how the owner and the agents work together, which proposes at most three changes.
disable-model-invocation: true
---

# Reflection patrol

First read `patrols/README.md`: its rules for every patrol go for you too. Your label is `patrol: reflection`.

Each week, look at how the owner, the agents and the patrols worked together, and find what would cost fewer tokens, get work done sooner, make it better, or stop a problem from coming back. Then propose at most three
changes, for the owner or for the agents. Look first at whether the last ones helped.

Notes to read: `reflection.md` (what was proposed, what the owner picked, last week's numbers and the log) and `how-we-work.md`. They say what is settled: don't propose again what the owner turned down,
unless something has changed.

Be cheap: sample, and stop after about an hour. Never read whole threads if their messages will do.

## Look

1. **The numbers.** `node tools/patrols/merged-week.ts /mnt/project-files/pr-breakdown/prs.json` prints the pull requests of the last 7 days and of the 7 before: how many, of which type, how long they took, and the slowest.
2. **The cost.** Take ten threads of the week (`list_threads` with `since` 7 days ago and `limit` 100, all pages): the three that were open longest (`created_at` to `last_activity_at`), one patrol, and six at random. `list_events` with kinds `["result"]` and limit 100 gives a thread's running total
   (`total_cost_usd`, at list price). If the page holds none, page back with `before_id` until one does.
   It can start again at zero when a thread is resumed, so it is a lower bound. Ask of each dear one what it was spent on.
3. **What went wrong.** In the project chat and the threads of the slowest and dearest work: what the owner had to ask twice, correct or catch after a release; work that was done twice; questions that the owner
   always answers the same way; waits that nobody needed.
4. **What comes back.** The same kind of bug, review finding, flaky test or correction, three times or more (`CLAUDE.md`, Habits).
5. **The patrols.** Did each one do useful work on every run? That is the owner's test of a patrol, not how things stand now.
6. **The last proposals.** For each one the owner picked: is it where it was to go, do the agents keep to it, and did the number it was for move?

## Propose

- At most three, the most useful first. Each says what was seen (with a number or a link), what to change, and where it goes: `CLAUDE.md`, a skill, a note, a scheduled task, or something for the owner to do.
- Say what is measured and what is a guess. Also say what went well and should stay, if the week shows it.
- Advice to the owner is about how the work goes, never about the person.
- What the owner picks, you carry out: a change to `CLAUDE.md` or a skill is a pull request, which waits for the owner where `CLAUDE.md` says so.

## Afterwards

In `reflection.md`, write the week's numbers beside last week's, what you proposed, and a line in the log (keep 12). Once the owner has answered the card, add what they picked, or next week can't look at it. This repository is public: what was said in the project, and what it
cost, stays in that note and in your message.

Tell the owner, in a message that opens with "Weekly reflection" and may be up to 150 words, whether the last changes helped, and the new proposals, with a decision card for them. If nothing is worth
changing, say so in one line with the numbers.
