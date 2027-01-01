#!/usr/bin/env node
// Has AI models build pilots in the workshop, one after the other, and goes on with a run that stopped. See pilots/workshop/README.md.
//
//   node pilots/workshop/run.ts <folder> --models claude-haiku-5.5 --budget 5 --pilots 1 --effort medium

import { mkdir } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { fail } from '../authors/ask.ts';
import { CONTESTANTS } from '../authors/contestants.ts';
import { alone } from '../authors/entries.ts';
import { startBench } from './bench.ts';
import { build, EFFORTS, spentBy } from './talk.ts';

const options = {
  models: { type: 'string' },
  budget: { type: 'string' },
  pilots: { type: 'string' },
  effort: { type: 'string' },
} as const;
const read = () => {
  try {
    return parseArgs({ allowPositionals: true, options });
  } catch (e) {
    return fail((e as Error).message);
  }
};
const {
    values,
    positionals: [folder, ...more],
  } = read(),
  budget = Number(values.budget),
  pilots = Number(values.pilots ?? 1);
if (!folder || more.length) fail('Say which folder the run goes in, and only that');
if (!(budget > 0)) fail('Say with --budget how many dollars each pilot may cost');
if (!Number.isInteger(pilots) || pilots < 1) fail(`--pilots must be a whole number, 1 or more, not "${values.pilots}"`);
const effort =
  values.effort === undefined
    ? undefined
    : (EFFORTS.find((e) => e === values.effort) ??
      fail(`--effort must be one of ${EFFORTS.join(', ')}, not "${values.effort}"`));
const able = CONTESTANTS.filter((c) => c.via === 'claude'),
  models = (values.models?.split(',') ?? fail(`Say with --models who builds: ${able.map((c) => c.id).join(', ')}`)).map(
    (id) =>
      able.find((c) => c.id === id) ?? fail(`No such model here: ${id}. There are ${able.map((c) => c.id).join(', ')}`),
  );

await mkdir(folder, { recursive: true });
await alone(folder, async () => {
  for (const c of models)
    for (let n = 1; n <= pilots; n++) {
      const name = `${c.id}-${n}`,
        bench = startBench(folder, name);
      try {
        const talk = await build(folder, name, c, budget, bench, {
          ...(effort ? { effort } : {}),
          onAnswer: (t) => {
            const { written, tools } = t.answers.at(-1)!;
            console.log(
              `${name} ${t.answers.length}: ${tools.join(', ') || 'no tool'} (${written} tokens, $${spentBy(t).toFixed(2)} in all)`,
            );
          },
        });
        const chosen = await bench.choose();
        console.log(
          `${name} ended (${talk.ended}) for $${spentBy(talk).toFixed(2)}. ${chosen ? `${chosen.name} counts, with ${chosen.score} against the computer pilots and the rivals, in the practice ships and those for checks` : 'It has no pilot that can fly'}`,
        );
      } catch (e) {
        console.error(`${name}: ${(e as Error).message}. To go on, start it again`);
        process.exitCode = 2;
      } finally {
        bench.close();
      }
    }
}).catch((e: Error) => fail(e.message));
