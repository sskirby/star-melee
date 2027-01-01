// When the computer pilot launches things.
import { test } from 'node:test';
import { LAUNCH_ROWS } from './launches.set-up.ts';
import { checkRow, rowName } from './ai.set-up.ts';

for (const row of LAUNCH_ROWS) test(rowName(row), () => checkRow(row));
