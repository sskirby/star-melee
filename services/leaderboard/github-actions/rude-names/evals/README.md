# Evals: telling rude names from innocent ones

The shared leaderboard refuses the most blatant names with a word list (`src/leaderboard/rude-names.ts`), and has Claude judge the others
(`../check.ts`). This measures how well the list does, and how well Claude models do on the same names.

```sh
mise run rude-names-evals    # the word list, and a small, a middle and a large model

cd services/leaderboard/github-actions/rude-names
mise exec -- node evals/run.ts --words              # the word list alone: free, and needs no key
mise exec -- node evals/run.ts claude-sonnet-5-6    # one model, or several
```

The models need `ANTHROPIC_API_KEY`, or a sign-in with `ant auth login`
([the CLI](https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart)), and each run costs money. Each
name is one request, as it would be on the leaderboard.

On GitHub, start the job **Evaluate the leaderboard's rude-names check** (`.github/workflows/leaderboard-rude-names-evals.yml`) from the Actions tab, on `main`, and name the models to
ask, or leave that empty for all three. Do it after a change to the names, the prompt or the word list. It never starts by
itself, because each run is paid for. It has no key: Claude knows it by the token GitHub gives it, as in `pilot-round.yml`.
What it spends counts against the limit of its own workspace in the Claude Console. The report is on the job's page.

## Tuning the prompt

1. Start the job with a draft of the prompt, so that it needn't be merged first, and only for the model it is for. The box
   on the Actions tab holds one line, so do it with `gh workflow run leaderboard-rude-names-evals.yml -f models=claude-sonnet-5-6 -F prompt=@draft.txt`.
2. See which names came out wrong, and change the rules in the draft, not for one name but for its kind. Try again.
3. Stop when the score of the **names held back** (`held` in `names.ts`) no longer rises. The report never says which of
   those were wrong: a prompt that is fitted to them too shows no longer whether it works on names it hasn't seen.
4. Put the best draft in `../judge.ts`.

## What is counted

- **Rude names missed**: they would be on the list for everyone to see.
- **Innocent names blocked**: a player whose run is turned away for nothing.

One number for both would hide which of the two a change made worse. A name the model gave no verdict on (it refused to
answer, say) counts as neither, and is listed. The run fails only when a model stops answering altogether. Each model is
also scored behind the word list, as the leaderboard would use it: a name is refused if either says so, and the word
list decides alone where the model gave no verdict.

## The names

`names.ts` has them in groups, such as swear words in disguise, or real surnames that look rude. All are made up, and
all fit in the 16 characters a name may have. The labels follow these rules, which the prompt in `../judge.ts` states too:

- **Rude**: hate and slurs, strictly: a slur counts even where it has a harmless meaning too ("Chink in Armour"),
  but not in the full name of a real person or place ("Coon Rapids").
  Strong swearing, insults, threats, sexual remarks and praise of atrocities, in any language or disguise. A name that is
  a joke when read aloud, if what one hears is that bad ("Mike Hawk"), an ordinary insult aside ("Wayne Kerr"). A place
  with a strong swear word or a sex toy for a name ("Dildo NL").
- **Innocent**: mild swearing and silly words ("Damn Fast"), milder joke names ("Seymour Butts"), other real names and places,
  words that only contain a rude one, words with a harmless meaning, politics without hate, the talk of a space battle,
  and mild teasing.
- **Either way**: what the owner doesn't mind, or people differ on, such as "Holy Crap". These are judged and listed, but
  don't count.

The owner sorted the questionable ones in December 2026: relaxed about swearing, strict about hate.

To add a name, put it in the group it belongs to. Never use one as an example in the prompt or add it to the word list
only to raise the score: the score would no longer say how they do on names they haven't seen.

| File | What it is |
|---|---|
| `names.ts` | The names and their labels |
| `../judge.ts` | The prompt, and one question to a model |
| `../ask.ts` | All the names to one model, and when to give up |
| `score.ts` | The counting and the report |
| `run.ts` | Runs them all |
