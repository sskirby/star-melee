// What the computer pilot does with shields: the enemy's and its own.
import { test } from 'node:test';
import { SHIELDED_ROWS } from './shielded.set-up.ts';
import { checkRow, rowName } from './ai.set-up.ts';

for (const row of SHIELDED_ROWS) test(rowName(row), () => checkRow(row));
