---
name: code-stats
description: Measure the codebase - lines by language, the biggest files, functions, classes, interfaces and argument lists, the functions that are hardest to follow, and the trend against a week ago - and say how readable and maintainable it is. Use when the owner asks for code stats, metrics, lines of code, large or complex outliers, whether the code is getting better or worse, or where to look for things to clean up.
---

# Code stats

The owner wants to understand, at a high level, how easy the code is to read and to change. The numbers are the
evidence, not the answer: say what they mean.

## 1. Measure

```sh
git fetch origin main                                             # (in a shallow copy: git fetch --unshallow origin main)
mise run code-stats --at origin/main                              # against a week before
mise run code-stats --at origin/main --days 3                     # against another day
```

It takes a few seconds and prints every table. Both commits are laid out by today's formatter first, so that line counts
compare. Generated files, saved data and the pilots written by AI models are left out.
"3D models" are `src/render/models/` and `src/render/textures/`: long lists of parts, kept apart so that they don't hide the rest.

## 2. Read the numbers

| Number | Tells | Look closer when |
|---|---|---|
| Functions over 15 points of complexity | How much code is hard to follow: branches and loops, and more for those inside others. The best single number here | The share rises |
| Functions over 60 lines | Length. Biome's limit of 60 leaves out markup and lines with only a closing bracket, so some are longer here: mostly screens, which is fine | It rises, or one that isn't a screen has over 75 |
| Files over 1,500 lines, largest classes | Too many subjects in one place. `TOO_LONG` in the linter lists the files still to be split | One grows, though it is to be split |
| Arguments | Values that travel together without a name. The linter allows six | Many functions are at six, or the same ones recur |
| Imports for each file, circles of imports | How much you have to know, and could break, to change one file | They rise faster than the code |
| Files changed by a commit | How far a change spreads. A week of renames raises it, so name those. For an earlier week, run it with `--at` a commit of that time | More than in an earlier week without sweeps |
| Hot spots (complexity and changes) | Where hard code costs the most, because people keep coming back to it | Always: the best places to improve |
| Copies | Code pasted instead of shared | Over 1% |
| Checks got around | What the type check and the linter can't vouch for | They rise faster than the code |
| Tests for each line of implementation | Only that tests are written, not that they are good: for that, `mise run untested` | It falls |

Compare shares and averages, not totals, when the code has grown.

## 3. Look before you call something a problem

Open the top three hot spots and the top five hardest functions. Some score high and read well: a list of fields with a `??`
each (`spawnProjectile`), or a screen that shows one part or another (`App`). Leave those out, or say why they are fine.

The numbers see neither a misleading name, nor two words for one thing, nor a concept that is missing. Don't say that the code is readable because they are good.

Check what is already being done: open pull requests and, in a project, its notes and other threads. Say which places are new and which are in hand.

## 4. Report

These the owner wants every time, with numbers, in this order:

1. **Lines by language**, in implementation, 3D models, tests, and infrastructure and tooling.
2. **Typical sizes**: average, median and largest of functions, classes, interfaces and arguments.
3. **Outliers**: the top five each of files, functions, classes and interfaces, and how many functions take the most arguments.
4. **The hardest functions to follow**: the top five or so, each with what makes it hard, or why it is fine, as you read it.
5. **The answer**, in two or three sentences: whether the code is easier or harder to work in than at the earlier date, why, and the one place you would improve first.
   Say what moved the numbers, if you know (a sweep, a new limit of the linter, a new feature).

Put the answer at the top of the message. The rest of the trend, hot spots and directories: only what matters to the answer, or if the owner asks.
Change no code for it: the owner picks what to improve.
