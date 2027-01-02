// What happens together in a step: the order in which what had to wait is done.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { onceAllHaveActed } from '../../../../src/sim/world/turns.ts';
import { newTurns, settle, together } from '../../../../src/sim/world/turns.ts';
import { duel } from '../arena.ts';

test('chain reactions spread after all else in a round, and ships out of crew blow up last', () => {
  const { w, s } = duel('talon_interceptor', 'talon_interceptor'),
    turns = newTurns(w),
    done: string[] = [];
  turns.dying.set(s, () => done.push('blows up'));
  turns.spreadChains = () => done.push('spreads');
  turns.after.push(() => done.push('hits'));
  settle(turns);
  assert.deepEqual(done, ['hits', 'spreads', 'blows up']);
});

test('what comes of a ship blowing up is done in a round of its own', () => {
  const { w, s } = duel('talon_interceptor', 'talon_interceptor'),
    turns = newTurns(w),
    done: string[] = [];
  turns.dying.set(s, () => {
    done.push('blows up');
    turns.after.push(() => done.push('hits'));
  });
  settle(turns);
  assert.deepEqual(done, ['blows up', 'hits']);
});

test('what one does to others waits until all have had their go', () => {
  const { w } = duel('talon_interceptor', 'talon_interceptor'),
    done: string[] = [];
  together(w, () => {
    for (const name of ['first', 'second']) {
      onceAllHaveActed(w, () => done.push(`${name} hits`));
      done.push(`${name} moves`);
    }
  });
  assert.deepEqual(done, ['first moves', 'second moves', 'first hits', 'second hits']);
});
