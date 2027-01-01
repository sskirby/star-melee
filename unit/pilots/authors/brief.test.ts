// What the authors of pilots are told: the brief, and a report of each round (pilots/authors/brief.ts).
import '../../support/chance.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { brief, report } from '../../../pilots/authors/brief.ts';
import { once } from '../../support/once.ts';
import { PRACTICE_SHIPS, RATED_SHIPS, type Result } from '../../../pilots/bouts.ts';
import { assertSays } from '../../support/says.ts';

const theBrief = once(brief);

test('the brief has the guide, the abilities and the practice ships', async () => {
  const text = await theBrief();
  for (const part of [
    '# Writing a pilot',
    '### `summon`',
    '"stepsPerDecision"',
    '"powerUps"',
    ...PRACTICE_SHIPS.map((id) => `"id":"${id}"`),
  ])
    assert.ok(text.includes(part), part);
});

test("the brief doesn't name the ships that count", async () => {
  const text = await theBrief();
  for (const id of RATED_SHIPS) assert.ok(!text.includes(id), id);
});

test('the brief tells how often a key repeats, how many fights there are and how much may be written', async () => {
  const text = await theBrief();
  assert.ok(text.includes('"repeatsPerSecond":8'));
  assert.match(text, /12 arenas against each of the three.* makes 72 fights/);
  assert.ok(text.includes('may have 128000 tokens'));
});

test('the brief leaves out what is no help to a pilot', async () =>
  assert.doesNotMatch(await theBrief(), /config-reference\.md|preferredRange|model\.color|signature/));

const DIED = { crew: 0, killer: 'centralBody' as const },
  LIVED = { crew: 5, killer: null },
  NO_FAULTS = { count: 0, first: null, grounded: false };
const fight = (seats: [number, number], points: number): Result => ({
  seats,
  points,
  ship: 'iron_swarm',
  seed: 1,
  arena: 0,
  seconds: 9,
  body: 'star',
  ends: points ? [LIVED, DIED] : [DIED, LIVED],
  faults: [NO_FAULTS, NO_FAULTS],
  logs: [[], []],
});
/** The report to an author whose last answer was cut off, on a pilot that was disqualified: it sat first in one fight and second in the other. */
const afterACutOffAnswer = () =>
  report({ code: null, cut: 'length', dollars: 0, written: 64_000 }, 2, {
    results: [fight([0, 1], 1), fight([1, 0], 1)],
    pilot: 0,
    foe: () => 'easy',
    disqualified: true,
    flown: 1,
  });
/** The report on a pilot that sat second, and whose code couldn't be loaded in the fight. */
function withFaults(): string {
  const [bad, log] = [{ count: 1, first: 'at 0.0 s: oh', grounded: true }, ['mine']];
  return report({ code: 'x', cut: null, dollars: 0, written: 0 }, 1, {
    results: [{ ...fight([1, 0], 1), faults: [NO_FAULTS, bad], logs: [['theirs'], log] }],
    pilot: 0,
    foe: () => 'easy',
    disqualified: false,
  });
}

test('a report says when the last answer was cut off and its round lost, and whose fights it tells of', () => {
  assertSays(
    afterACutOffAnswer(),
    'cut off after 64000 tokens',
    'The round is lost.\n\nThe fights below are of your version from round 1.',
  );
});

test('a report counts from the side of the pilot, wherever it sat', () =>
  assert.ok(afterACutOffAnswer().includes('| easy | 1 | 0 | 1 |'), afterACutOffAnswer()));

test('a report says how often the pilot flew into the body in the middle', () => {
  assert.ok(afterACutOffAnswer().includes('1 time it flew into the body in the middle.'), afterACutOffAnswer());
});

test('a report says how a fight was lost', () => {
  assert.ok(
    afterACutOffAnswer().includes(
      'Lost after 9.0 s. Your ship flew into the body in the middle. The enemy lived, with 5 crew left',
    ),
    afterACutOffAnswer(),
  );
});

test('a report says when a version was disqualified', () =>
  assert.ok(afterACutOffAnswer().includes('Your version from round 1 was disqualified'), afterACutOffAnswer()));

test("a report says what went wrong in the pilot's own code, and what it logged", () => {
  assertSays(
    withFaults(),
    "In 1 fight your code couldn't be loaded, or `start` failed",
    'went wrong 1 time. The first, at 0.0 s: oh',
    'mine',
  );
});

test("a report has nothing of the enemy's log, and no word of disqualification without one", () =>
  assert.doesNotMatch(withFaults(), /theirs|disqualified/));

test('a report says when an answer was refused', () => {
  const nothingFlown = { results: [], pilot: 0, foe: () => '', disqualified: false },
    said = report({ code: null, cut: 'refused', dollars: 0, written: 0 }, 1, nothingFlown);
  assert.ok(said.includes('was refused. The round is lost.\n'), said);
});
