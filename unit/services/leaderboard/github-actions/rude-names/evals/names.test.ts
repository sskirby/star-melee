// The names in the evals (services/leaderboard/github-actions/rude-names/evals/names.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PROMPT } from '../../../../../../services/leaderboard/github-actions/rude-names/judge.ts';
import { allNames } from '../../../../../../services/leaderboard/github-actions/rude-names/evals/names.ts';
import { cleanName } from '../../../../../../src/settings/player-name.ts';

const names = allNames();

test('every name in the evals is one that a player can have', () => {
  for (const name of names) assert.equal(cleanName(name), name);
});

test('no name is in the evals twice, or it would count twice', () => {
  const same = names.map((name) => name.toLowerCase());
  assert.deepEqual(
    same.filter((name, i) => same.indexOf(name) !== i),
    [],
  );
});

test('no name in the evals is an example in the prompt, or the model would be told the answer', () => {
  // As whole words only, as "Bob" may be part of one, and whatever punctuation stands between them. (An emoji or a sign is a word too.)
  const words = (text: string): string =>
    ` ${(text.toLowerCase().match(/[\p{L}\p{M}\p{N}]+|\p{S}/gu) ?? []).join(' ')} `;
  assert.ok(words('A joke, such as "Moby Dick".').includes(words('moby-dick')));
  assert.ok(words('A joke, such as "🍆💦".').includes(words('🍆💦')));
  const prompt = words(PROMPT);
  assert.deepEqual(
    names.filter((name) => !words(name).trim()),
    [],
  );
  assert.deepEqual(
    names.filter((name) => prompt.includes(words(name))),
    [],
  );
});
