# Models as authors of pilots

Has AI models write pilots for the arena ([`pilots/README.md`](../README.md)). Each model writes a version, hears how it
fought against the computer pilots, and improves it: five rounds in all. The last version is rated, or, if it can't be loaded or is disqualified,
the last one before it that can fly.

```sh
node pilots/authors/run.ts ~/arena/first --cap 5 --models claude-haiku-5.5 --pilots 1    # one pilot, for at most $5
node pilots/run.ts ~/arena/first/final/*.js --rated                                      # then rate what came out
```

A run that stopped goes on when you start it again with the same folder and `--cap`.

## Access

- **Claude:** `ant auth login`, or `ANTHROPIC_API_KEY`.
- **The others**, through OpenRouter: `OPENROUTER_API_KEY`. On a Mac it can stay in the keychain: put it in with
  `security add-generic-password -a "$USER" -s openrouter -w`, and start a run with
  `OPENROUTER_API_KEY=$(security find-generic-password -s openrouter -w) node pilots/authors/run.ts ...`

On GitHub, `.github/workflows/pilot-arena.yml` does the same, started by hand from `main`. Claude knows that job by the token
GitHub gives it (Workload Identity Federation), so it needs no key. When the cap is
reached, or a round fails for everybody, what there is by then is rated. The others need the repository secret `OPENROUTER_API_KEY`.

## What it costs

`--cap` is the most that the whole folder may cost, in dollars. Before each question the most that it can cost is set aside,
and a question that doesn't fit isn't asked. A question that broke off halfway counts in full, as nobody says what it cost, and
so does one that was out when the program was stopped.

## The parts

| Part | Where |
|---|---|
| The models, their prices, and what is the same for them all | `contestants.ts` |
| Asking a model | `models.ts` |
| One question to every author. It has the keys, and never runs a pilot | `ask.ts` |
| Trying the pilots out, and telling their authors. It runs pilots, and gets no keys | `practise.ts` |
| The two in turn, on one machine | `run.ts` |
| The brief and the reports | `brief.ts` |
| The folder of a run | `entries.ts` |

- All models get the same brief, the same reports, the same rounds, and are asked to think equally hard.
- An answer may have 128,000 tokens. Google's models write up to 65,536 for one request, so they are asked to go on.
- The arenas of the practice fights are new every round, and the same for everybody.
- If a model refuses, its round is lost. No other model answers for it.
