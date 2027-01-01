// When the computer pilot fires its beams.
import { test } from 'node:test';
import { BEAM_ROWS } from './beams.set-up.ts';
import { checkRow, rowName } from './ai.set-up.ts';

for (const row of BEAM_ROWS) test(rowName(row), () => checkRow(row));
