# Evals: what the cold reader finds

The [cold reader](../../../.claude/skills/patrol-cold-reader/SKILL.md) reports names and comments that mislead. When it reports little, either the
code reads well or the reader missed what doesn't. This tells the two apart: it plants 30 faults in our code, and counts how many the reader finds.

There are two copies of the code of one commit (`BASE` in `faults.ts`), each with half of the faults. What is wrong in one copy is right in the other, which shows
whether the reader reports the fault or would have complained anyway.

Run it when the reader's brief (`../cold-reader.md`), what it is given (`../cold-reader.ts`) or its model changes, and before the patrol is made to run less often.
It never runs by itself: a reading costs about a dollar.

## Running it

1. `node tools/patrols/cold-reader-evals/run.ts plant /tmp/cold-reading` lays out `/tmp/cold-reading-1` and `/tmp/cold-reading-2`. It needs the packages, and that commit: a shallow clone may not have it.
2. Have each folder read three times, every time by a new agent, started as the patrol's skill says with the folder's `reader.md`. An agent is told what the thread that
   starts it was asked to do, so **start them from a thread that knows nothing of evals or planted faults**. Pass it the two folders as an archive, to unpack at the same path.
3. Save each answer whole, as `1-a.md`, `1-b.md`, `1-c.md`, `2-a.md`... in a folder outside the repository.
   One whose COLD line says that the reader had notes about the code doesn't count: have it done again.
   If `sort` refuses how one is laid out, make lists of its findings by hand, without changing a word.
4. `... run.ts sort <that folder>` writes `claims.json`: for each fault and answer, the findings that name it or the file of its comment. Judge each whose `counts` is null: true if one of its findings says what `says` does.
   Where `isPlanted` is false the copy has the right version, and true means that the reader complained of the same there.
5. `... run.ts score <that folder>` prints the report.

## Reading the report

- **Faults found** and **right versions reported** are apart, as one number for both would hide which of them a change made worse.
- The **number of findings** shows a reader that finds more only because it lists everything.
- **In 2 readings together** is what reading the same code twice would find.
- With 30 faults, a difference of less than about 20 points may be chance.
- The score is for these faults. They are closer together than real ones, and somebody who knew what a reader may notice thought them up.

To change the faults, edit `faults.ts`. A new one has to be in what is read of `AREA`: `plant` refuses it otherwise. Scores from before can't be compared with those after.
