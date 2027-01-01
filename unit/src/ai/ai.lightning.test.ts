// What the computer pilot does with lightning that arcs on.
import { test } from 'node:test';
import { LIGHTNING_ROWS } from './lightning.set-up.ts';
import { checkRow, rowName } from './ai.set-up.ts';

for (const row of LIGHTNING_ROWS) test(rowName(row), () => checkRow(row));
