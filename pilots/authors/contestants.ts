// The models that write pilots, what they cost, and the terms that are the same for them all.

export interface Contestant {
  /** Its name in the results and in the names of files. */
  id: string;
  /** Whom we ask, and what the model is called there. */
  via: 'claude' | 'openrouter';
  model: string;
  /** Dollars for a million tokens. `cached` is for what it has read before (left out: as much as the first time). */
  price: Price;
  /** The price of a request that has more than this many tokens to read. */
  long?: { over: number; price: Price };
  /** The most tokens it writes for one request, where that is less than MOST_WRITTEN. A longer answer is then asked for in parts. */
  atOnce?: number;
}
export interface Price {
  read: number;
  written: number;
  cached?: number;
}

/** Prices looked up on 2026-12-26. */
export const CONTESTANTS: readonly Contestant[] = [
  { id: 'claude-fable-5.2', via: 'claude', model: 'claude-fable-5-2', price: { read: 8, written: 40, cached: 0.2 } },
  { id: 'claude-opus-5.6', via: 'claude', model: 'claude-opus-5-6', price: { read: 4, written: 20, cached: 0.2 } },
  { id: 'claude-sonnet-5.6', via: 'claude', model: 'claude-sonnet-5-6', price: { read: 2, written: 10, cached: 0.1 } },
  {
    id: 'claude-haiku-5.5',
    via: 'claude',
    model: 'claude-haiku-5-5',
    price: { read: 0.1, written: 0.5, cached: 0.01 },
    long: { over: 100_000, price: { read: 0.5, written: 2.5, cached: 0.05 } },
  },
  {
    id: 'gpt-6.3-astra',
    via: 'openrouter',
    model: 'openai/gpt-6.3-astra',
    price: { read: 8, written: 40 },
    long: { over: 272_000, price: { read: 16, written: 60 } },
  },
  {
    id: 'gpt-6.2-sol',
    via: 'openrouter',
    model: 'openai/gpt-6.2-sol',
    price: { read: 2, written: 10 },
    long: { over: 272_000, price: { read: 4, written: 15 } },
  },
  {
    id: 'gemini-4-carbon',
    via: 'openrouter',
    model: 'google/gemini-4-carbon',
    price: { read: 4, written: 20 },
    atOnce: 65_536,
  },
  {
    id: 'gemini-4-neon',
    via: 'openrouter',
    model: 'google/gemini-4-neon',
    price: { read: 3, written: 15 },
    atOnce: 65_536,
  },
  {
    id: 'gemini-helium',
    via: 'openrouter',
    model: 'google/gemini-helium',
    price: { read: 1.5, written: 7.5 },
    atOnce: 65_536,
  },
];

/** How often each author answers: a first version, and then improvements after seeing how the last one fought. */
export const ROUNDS = 5;
/** How hard they are asked to think, and the most tokens they may write in an answer, their thinking included. */
export const EFFORT = 'high';
export const MOST_WRITTEN = 128_000;
/** How many requests an answer can take. */
export const mostParts = (c: Contestant): number => (c.atOnce ? Math.ceil(MOST_WRITTEN / c.atOnce) : 1);
/** The arenas that a version is tried out in, against each of the computer pilots. Each is flown from both places. */
export const PRACTICE_ARENAS = 12;

/** Companies that sell a model for more than this many times its maker's price are passed over (OpenRouter has several for some models). */
export const DEAREST = 1.1;

/** What it costs to have something remembered, against reading it: Claude is asked to do so for an hour, the others do as they see fit. */
const TO_STORE = { claude: 2, openrouter: 1.25 };

/** What a request costs, in dollars. */
export function costOf(
  c: Contestant,
  tokens: { read: number; stored?: number; cached?: number; written: number },
): number {
  const { read, stored = 0, cached = 0, written } = tokens;
  const price = c.long && read + stored + cached > c.long.over ? c.long.price : c.price;
  return (
    (read * price.read +
      stored * price.read * TO_STORE[c.via] +
      cached * (price.cached ?? price.read) +
      written * price.written) /
    1e6
  );
}

/** The most that an answer can cost. (There are fewer tokens than one for every two characters.) */
export function mostItCosts(c: Contestant, messages: unknown): number {
  const question = JSON.stringify(messages).length / 2;
  let most = costOf(c, { read: 0, stored: question, written: MOST_WRITTEN });
  // For each further part it reads the question again, and what it has written so far.
  for (let part = 1; part < mostParts(c); part++)
    most += costOf(c, { read: 0, stored: question + part * c.atOnce!, written: 0 });
  return (c.via === 'openrouter' ? DEAREST : 1) * most;
}
