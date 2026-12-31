import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countDown } from '../../../src/maths/util.ts';

test('a timer runs down by the time that passed', () => assert.equal(countDown(2, 0.5), 1.5));

test('a timer stops at 0', () => assert.equal(countDown(0.25, 0.5), 0));
