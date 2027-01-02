---
name: adversarial-review
description: Review a pull request the way this project does it - independent reviewers look for real problems, other agents try to disprove each one, and the survivors are posted on the PR and fixed with tests. Use on every PR before reporting it ready, or when asked to review a PR.
---

# Review a pull request adversarially

Three jobs, done by different agents, so that nobody judges their own work:

| Who | Does |
|---|---|
| **Reviewers** (step 2) | Find problems |
| **Challengers** (step 3) | Try to disprove each one |
| **You**, running this skill | Pass findings between them, post what survives, fix it |

You often wrote the change, so you don't get to drop a finding because you disagree with it. Give
your reason to its challenger and let them decide.

If you were asked to review a PR, and not to finish or fix it, stop after step 4, whoever opened it.

## How much review a change gets

Agents are the largest cost of a PR, so use these and no more:

| The change | Reviewers |
|---|---|
| Docs, tests only, or a small fix: one cause, a few lines of code | One: Sonnet, with your briefing |
| Everything else, and **anything** that touches online play or how fights go (`src/online/`, `src/replay/packed-input.ts`, `src/sim/`, `src/config/abilities/`, `src/ai/`, ship stats) | Two: Sonnet and Opus |

- If you can't tell which row a change is in, take the second.
- Challengers (step 3) are Sonnet: one for up to 5 findings, two for up to 10, three for more.
- Whoever checks the fixes (step 5) is one Sonnet agent.
- Set the model and the effort of every agent you start, or it gets yours. The effort is `high`, never above.
  If you can't choose, use what you have and say so in the review.

## 1. Set up

The PR has to exist, because the findings go on it. Push everything, then:

- Note the PR number and the commit you're reviewing
  (`gh api 'repos/{owner}/{repo}/pulls/<number>' --jq .head.sha`; `gh` fills in the braces itself, in a checkout of the project's own repository).
- Write the briefing for the reviewer that gets one: what the change is for, how it works, what must stay true,
  and where you'd attack it (the orders of events, ships, screen sizes or slow networks it may not have
  thought of). Give facts and places to look, not your belief that something is fine.

Reviewers and challengers run code to prove things. Each works in its own checkout, never yours, and
outside the repository's folder (inside it, a running `mise run serve` reloads the page of whoever is playing):

```sh
git fetch origin pull/<number>/head   # for a PR from a fork too, but origin has to be the project's own repository
git worktree add --detach /tmp/review-<number>-<name> <sha>
cd /tmp/review-<number>-<name> && npm ci
E2E_PORT=<port> npx playwright test <spec>   # browser tests, on the agent's own port
git worktree remove --force /tmp/review-<number>-<name>   # when it's done, run from your own checkout
```

Tell each agent which files in `.claude/rules/` are about what the PR changes (the table in `CLAUDE.md`, Rules for some of the files), and to read them
in its checkout: they don't load by themselves there. Breaking one is a finding, as with a rule in `CLAUDE.md`.

Tell each agent to run only the tests it needs, since CI runs them all, to send long output to a file and read
the part that matters, and to answer with its findings alone: no summary of the change, no list of what was fine.

If the PR changes `src/`, start this in a checkout of your own like theirs, in the background, before the reviewers. It lists changes that the
tests about them don't notice, so that nobody has to look for those by hand:

```sh
mise exec -- node tools/testing/untested.ts > /tmp/untested-<number>.txt 2>&1   # plain node where mise is missing
```

A small change takes a few minutes, a large one up to about 20, so start the reviewers without it: name the file in the briefing, for that reviewer to read
last. It is done when its last line starts "For the record:". If it isn't by the time the reviewer ends, go through the list
yourself once it is, before step 3. The files that no test is about and the tests it left out matter as much as the list. If it ends without a list,
its last line says what to do, such as naming the files that matter most (`node tools/testing/untested.ts src/sim/claw/claw.ts`) or the tests to run
(`--tests unit/src/sim/claw/claw.test.ts`). Send that run to the same file: it then has the run that gave a list, for the record in step 4.

Give each agent its name and its own port: 20000 + 10 × the PR number, plus 1, 2, 3... (21141 is the first agent
on PR 114). On the same port, one agent's tests can run against another's build, or another review's.

**If the PR comes from someone you don't know**, read the whole diff before running any of it, `npm ci`
included, since that runs install scripts from the PR. Look hardest at `package.json`, the lockfile,
`mise.toml`, config files and `tools/`. Then ask the person you work for before you run it.

## 2. Find

A full review has these two, neither shown the other's findings:

1. **Sonnet, a fresh agent running the built-in `code-review` skill** in its checkout, at high effort, on the PR by number:
   `/code-review high <number> --include-pre-existing --include-nits --max-findings all`. (If the agent can't
   use skills, run it yourself. `--max-findings` sticks, so your next review in that session needs
   `--max-findings default`.) Always give the number: without one it may review a different PR. Leave out `--comment` and `--fix`, since nothing has been challenged yet.
   If you don't have that skill, give a fresh agent the PR number and ask it for bugs and broken
   `CLAUDE.md` or `.claude/rules/` rules in the diff and the code it touches, with no briefing.
2. **Opus, a fresh agent with your briefing**, told to break the change: run it, try the cases in the
   briefing and others it thinks of, and go through the list of `tools/testing/untested.ts`: which of these breaks would a player or contributor notice, and
   does no other test catch them (it ran only the tests it names)? Those are findings, one for each piece of code, marked "from the list". The rest is dropped without a word. By hand it undoes
   what the tool never tries: numbers, words, plain assignments and calls, lines that were only taken out, an expression of which only a part changed,
   config, what the browser tests cover, and files that no test is about.
   It also holds every new or changed test in `unit/` and `integration/` against "Tests that are easy to read" in `CLAUDE.md`,
   and every new or changed function against "Code that reads well": it reads the function alone, says what each call in it does, and then looks. A wrong guess is a finding about the name.

A small one has only the second, on Sonnet.

If the PR has no code, the reviewer with your briefing *uses* what was written: follows the skill or
the instructions cold, and checks each command and claim against the repository.

The reviewer with your briefing also says whether the PR's `Risk:` line is right (`CLAUDE.md`, Merging). If they show that the PR changes something named there, the risk is high, whatever you had put: change the line and add the label. Look at the line again after the fixes.

Ask each for: the file and line, what goes wrong, the exact steps or inputs that cause it, what it ran to show it, with the lines of output that matter and the tests it found about that code, and whether
`main` does it too. Older bugs count. Matters of taste don't, but a test that breaks a rule of "Tests that are easy to read" is a finding:
which rule, and how to split or name it instead. One finding for each test file is enough.
So is code outside the tests that the PR adds or changes and that breaks a rule of "Code that reads well" in `CLAUDE.md` or uses a word against `.claude/rules/words.md`: which rule, and what to
write instead. One finding for each function is enough, and none for code the PR only moves.
Ask them to report everything they believe is real and leave the weeding to step 3.

## 3. Challenge

Merge duplicates, then give the findings to **new agents (Sonnet) that found none of them and didn't write the
change**. For more than 5, start two or three at the same time and share the findings out by the code they are about, so
that they read as few of the same files as they can. For each finding give the claim, the place and the steps, and any objection of yours, marked
as yours. Ask each agent to take its findings one at a time, try to prove each wrong, by running it where that's possible, and
answer each with one of:

- **Stands**: it reproduced the problem, or followed the code from cause to effect and found nothing
  that prevents it. It says which.
- **Wrong**: it names what prevents the problem, or shows a run where it doesn't happen.
- **Not shown**: neither. Treat it as dropped.

It also says how much a player or contributor would notice, and whether `main` has the problem.

Challengers are to spend their time on the claim, so tell them:

- **What is known already**: what the reviewer ran, what it printed and which tests are about the code, marked as the reviewer's. They check what matters of it, and don't look for it all again.
- **Never run a whole suite.** For "no test notices this", break the code and run, by name, that file's tests, those that a search of `unit/`, `integration/` and `e2e/` for the names involved finds, and for `src/sim/` the saved fights (`unit/src/gauntlet/gauntlet-fights.replays.test.ts`).
  If these pass, and the break changes what the game does, it stands. They say which they ran.
- **About 10 minutes for all their findings.** One who needs more stops and answers with what is done, what is left and why it is worth it. You decide if the same agent goes on. A finding that nobody has tried to disprove isn't dropped: it counts as standing.

If you can't start other agents, do steps 2 and 3 in separate new sessions, and say in the review if
even that wasn't possible.

## 4. Post

Post one review on the PR, before fixing anything, with each surviving finding as a comment on its line.
Write it to a file outside the repository, named after the PR, and send it:

```sh
gh api 'repos/{owner}/{repo}/pulls/<number>/reviews' --input /tmp/review-<number>.json
```

```json
{
  "commit_id": "<sha>",
  "event": "COMMENT",
  "body": "Adversarial review: 7 findings, 4 survived. Dropped: ...",
  "comments": [
    { "path": "src/ai/ai.ts", "line": 374, "side": "RIGHT", "body": "**The computer pilot steers its ram late.** ..." }
  ]
}
```

- Open each comment with the problem in one bold sentence, then how to make it happen and what it
  does to the player. Say if it's **already on `main`**.
- GitHub only takes comments on lines in the diff. For a line the PR deletes, use `"side": "LEFT"` and its
  old line number. Put a finding about any other line in the review's body, with its file and line.
- **Never post a security hole that `main` already has**, in a review or an issue: the repository is public and
  `main` is the live site. Tell the owner privately and skip step 5 for it, since a pushed test or fix gives it
  away too: the owner decides how it gets fixed. Post it once the fix is live.
- **Record how the list did**, if `tools/testing/untested.ts` was run, for the owner to see how much it helps:

  ```sh
  mise exec -- node tools/testing/untested-record.ts add <number> /tmp/untested-<number>.txt --findings 3 --valid 2 --missed 1
  ```

  `--findings`: those marked "from the list". `--valid`: how many of these stood. `--missed`: valid findings of code in `src/` that no test notices,
  which weren't on the list. One that is on the list and that somebody also found by hand is the list's. It adds a line to the PR's description, with what the run
  tried and what it had no time for. Do this also when all are 0 or it came to no list.
- In the body, say how many findings there were, and give each dropped one a line with the reason.
- If nothing survived, post the body anyway, so the PR shows it was reviewed.

## 5. Fix

For each finding that stands:

1. Write a test that reproduces it, or extend one that nearly does, and **run it to see it fail**.
2. Fix it, and see the test pass.
3. Reply to the comment with the commit and the test's name
   (`gh api 'repos/{owner}/{repo}/pulls/<number>/comments/<comment id>/replies' -f body=...`).
   For findings in the review's body, post one comment on the PR that says the same for each
   (`gh api 'repos/{owner}/{repo}/issues/<number>/comments' -f body=...`).

- A test that is hard to read is rewritten, with every check it made kept; that needs no test of its own. Nor does a better name, or code that is only rearranged.
- A mistake in prose has nothing to test: fix it and say so in the reply. If a wrong
  command or list could be checked by a test, write the test.
- A bug that was **already on `main`** doesn't have to be fixed here if the fix is difficult or complex, would
  bloat the PR, or the bug is very unlikely. Put it on the backlog instead: a GitHub issue labelled `backlog`
  (look for one that already covers it first) saying what goes wrong, how to make it happen, and why it was
  left. Link the issue in the reply.
- If you leave any other finding unfixed, say why in the reply.

Then have one fresh agent (Sonnet) read the fixes and try to break them, as in step 3. Fix what it proves; go round
again only if that took more than a few lines.

## 6. Finish

Push the fixes and wait for CI with `mise exec -- node tools/pull-requests/pr.ts ci <number>`, which shows what failed. When the fixes have been checked too and no finding is left without a
fix or a reply, stamp the PR's last commit as reviewed. This writes a "Reviewed" line in the PR's
description (plain `node` where mise is missing):

```sh
mise exec -- node tools/pull-requests/stamp.ts review <number> "7 findings, 4 stood, all fixed"
```

Then run `/verify` last, so its pictures show the code that will be merged.

A stamp belongs to one commit, so the next push needs a new one. Before giving it, have a fresh agent (Sonnet) read what
was pushed, as in step 5. If the push only rebased the branch onto `main`, read how the two changes meet yourself instead. (`mise run pr merge` rebases by itself, and moves the stamps along.)

In the report that says the PR is ready, give one line on the review: how many findings survived,
what was fixed, and anything left for someone to decide. List every bug you put on the backlog, with a link
to its issue, so the owner knows about it.
