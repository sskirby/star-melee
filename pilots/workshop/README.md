# The workshop: AI models build pilots with tools

Here a model builds a pilot for the arena ([`pilots/README.md`](../README.md)) as a person would: it writes a program, has it fight as
often as it likes, looks into fights second by second, compares versions, until it is happy or its money is gone.
(In the older contest, [`pilots/authors/`](../authors/README.md), a model sends five versions and gets a report on each.)

```sh
node pilots/workshop/run.ts ~/arena/shop --models claude-haiku-5.5 --budget 5    # one pilot, for at most $5
node pilots/workshop/grade.ts ~/arena/shop/final/*.js                            # then grade what came out
```

A run that stopped goes on when you start it again with the same folder, for as much as you then say with `--budget`. Only Claude's models can take part so far. They are signed in as
in [`pilots/authors/`](../authors/README.md#access).

## What is the same for every model

- The brief, the tools, the dollars, the thinking (medium, or what you say with `--effort`: compare only pilots with the same), 40,000 fights (so many that the money runs out first) and 300 answers. A cheap model gets more thoughts for its dollars.
- A model that stops with more than 40% of its money left is sent back to work, until it has said three times running that it is done, or seven times in all, or has no fights left.
- 18 ships to practise in. Their fights are between any two of them, against the game's computer pilots, two rivals and the model's own older versions.
- The rivals (`rivals/`) are pilots that Opus 5.6 and Sonnet 5.6 built here before. Models fight them but aren't shown their code. They aren't among those that grade.
- Six more ships are set aside for checks. Eight times a model can have a program flown there, and in as many arenas in the practice ships. It hears the two scores,
  how they changed since its earlier checks and whether the code went wrong, and not which ships they are. So it can notice that it is tuning its pilot to the practice ships.
- The last twelve versions that it saved (a program that was saved twice counts once), with the program as it stood in the end, are compared in new fights, half of them in the practice ships and half in those for checks. The best four then fly three times as many more, and the best of those is its pilot. The rivals count for three quarters there, as pilots by models do in the grades.

## Grading

`grade.ts` says which part of its fights a pilot wins, against a field that stays the same: the game's three computer pilots and the nine
pilots of the first contest. It flies them in the 12 ships held back, whose names no model is told, and in the 24 others: a
pilot that does much better in the second knows its ships by heart. Every two of the 12 meet in one arena, flown twice with the ships swapped, and so do as many pairs of the 24.
The range is where the true score is with a chance of 95%, as far as the luck of the fights goes. It says nothing about whether the same model would build as good a pilot again.

If the game's rules or its computer pilots change, grade all pilots anew.

## What it costs

`--budget` is for each pilot. No answer is asked for that could cost more than what is left. It can go over only if the service forgets
the talk, which it keeps for an hour, and has to read it all again. A question that broke off halfway counts in full.

## The parts

| Part | Where |
|---|---|
| The practice ships, those for checks and those held back | `ships.ts` |
| The tools, as the model is told of them | `tools.ts` |
| The bench: the program, its versions, and what the tools do. It runs pilots, and gets no keys | `bench.ts` |
| The pilots to practise against | `rivals/` |
| Playing a fight again, to look into it | `replay.ts` |
| The talk with the model. It has the keys, and never runs a pilot | `talk.ts` |
| What the model is told first, and what it gets besides money | `brief.ts`, `terms.ts` |
| A whole run | `run.ts` |
| Grades | `grade.ts`, `score.ts` |

The bench is a program of its own, and is given no keys. Pilots run in the sandbox of `pilots/guest-pilot.ts`. Behind that, Node keeps the bench to the files
of the game and the run, but code that broke out of the sandbox could get round it.
