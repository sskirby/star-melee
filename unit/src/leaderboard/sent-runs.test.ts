// The secrets of the runs sent from this browser, and what those of two are called (src/leaderboard/sent-runs.ts). Deleting them:
// integration/leaderboard/delete-runs.test.ts.
import '../../support/chance.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { namesIn } from '../../../src/leaderboard/sent-runs.ts';

const HOST = { beside: 'Ben' },
  GUEST = { beside: 'Ann', besideFirst: true as const },
  GUEST_OF_NOBODY = { besideFirst: true as const }; // (the host had no name as the run ended)

/** This browser's player, now called Cleo, gives a run of two their new name. What is it called then? */
const NAMES = [
  ['the host keeps the name the run was sent with for the guest', HOST, 'Ann & Ben', ['Cleo', 'Ben']],
  ['the guest keeps that of the host, which stays the first', GUEST, 'Ann & Ben', ['Ann', 'Cleo']],
  ['the host keeps a name that the guest has changed', HOST, 'Ann & Zed', ['Cleo', 'Zed']],
  ['the guest keeps a name that the host has changed', GUEST, 'Zed & Ben', ['Zed', 'Cleo']],
  ["the host doesn't bring back a guest's name that was left out", HOST, 'Ann', ['Cleo', undefined]],
  ['a guest whose name was left out puts a new one beside that of the host', GUEST, 'Ann', ['Ann', 'Cleo']],
  ['an & in a name is no second player', HOST, 'A & B & Ben', ['Cleo', 'Ben']],
  [
    'with an & in a name, a changed name of the guest cannot be told, so the old one stays',
    HOST,
    'A & B & Zed',
    ['Cleo', 'Ben'],
  ],
  ['a run under a placeholder gets the names it was sent with', HOST, undefined, ['Cleo', 'Ben']],
  ['the guest keeps a name that the host has only given since', GUEST_OF_NOBODY, 'Ann & Ben', ['Ann', 'Cleo']],
  ['a guest who never knew the name of the host leaves a placeholder alone', GUEST_OF_NOBODY, undefined, null],
  ['a run of one has one name', {}, 'Ann', ['Cleo', undefined]],
] as const;
for (const [name, run, listed, want] of NAMES) test(name, () => assert.deepEqual(namesIn(run, 'Cleo', listed), want));
