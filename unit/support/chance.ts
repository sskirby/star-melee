// Chance in the tests (not a test file itself): what the game draws (src/maths/chance.ts: teams, ships, seeds; and Math.random) comes out the same in
// every run, so that no test fails by luck. Each test starts from the same place, whichever ran before it. unit/support/helpers.ts brings this
// along for the unit tests, and `openGame` and the `page` of e2e/support/fixtures.ts do the same in the browser.
//
// A test whose rule holds only for some draws passes or fails always, which hides that it assumes something. To look for those:
//   CHANCE_SEED=random mise run test
// It names the seed of a file with a failure, which CHANCE_SEED=<seed> then tries again. (e2e too: it prints the seed as it starts.)
import './no-network.ts'; // (as nearly every test has this file)
import { afterEach, beforeEach } from 'node:test';
import { chanceSeed } from './chance-seed.ts';
import { chance } from '../../src/maths/chance.ts';
import { makeRng } from '../../src/maths/util.ts';

const { seed, random } = chanceSeed();
export const startOver = (): void => {
  Math.random = makeRng(seed);
  chance.state = seed;
};
startOver(); // (for what a file draws before its first test)
beforeEach(startOver);
let told = !random;
afterEach((t) => {
  if (told || !('passed' in t) || t.passed) return;
  told = true;
  console.log(`Failed with CHANCE_SEED=${seed}`);
});
