// Asks a model about many names, some at the same time (evals/README.md says how well that goes).

import { judge, NoVerdict, type Client, type Judged, type Tokens } from './judge.ts';

/** Names judged at the same time. */
const AT_ONCE = 8;
/** After so many requests in a row that brought no answer, the key, the model's name or the network is at fault, and no more are sent. */
const GIVE_UP = 8;

/** What a judge said of each name. A name that is missing got no verdict. */
export type Verdicts = Map<string, { rude: boolean; why?: string }>;

export interface Asked {
  verdicts: Verdicts;
  /** All that was paid for, answers without a verdict included. */
  tokens: Tokens;
  /** What went wrong, and with which names. */
  problems: Map<string, string[]>;
  /** It stopped before the last name. */
  gaveUp: boolean;
}

/** `heard`: does something with each verdict as it comes. Whatever goes wrong with that stops it all. */
export async function askAll(
  client: Client,
  model: string,
  names: string[],
  prompt?: string,
  heard: (name: string, verdict: Judged) => Promise<void> | void = () => {},
): Promise<Asked> {
  const asked: Asked = { verdicts: new Map(), tokens: { input: 0, output: 0 }, problems: new Map(), gaveUp: false };
  const waiting = [...names];
  let inARow = 0;
  const paid = ({ input, output }: Tokens): void => {
    inARow = 0;
    asked.tokens.input += input;
    asked.tokens.output += output;
  };
  await Promise.all(
    Array.from({ length: AT_ONCE }, async () => {
      for (let name = waiting.shift(); name !== undefined && !asked.gaveUp; name = waiting.shift()) {
        let verdict: Judged;
        try {
          verdict = await judge(client, model, name, paid, prompt);
        } catch (error) {
          const problem = error instanceof Error ? error.message : String(error);
          asked.problems.set(problem, [...(asked.problems.get(problem) ?? []), name]);
          if (!(error instanceof NoVerdict) && ++inARow >= GIVE_UP) asked.gaveUp = true;
          continue;
        }
        asked.verdicts.set(name, verdict);
        await heard(name, verdict);
      }
    }),
  );
  return asked;
}
