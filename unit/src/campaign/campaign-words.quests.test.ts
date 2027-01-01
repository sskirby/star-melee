// The buttons of the campaign's quests (src/campaign/campaign-words.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { actionsAt } from '../../../src/campaign/campaign-words.ts';
import { onCard, step } from './quests.set-up.ts';

test('a step that a tweak gave a second kind has the buttons of one kind only', () => {
  const give = { name: 'Send them', metal: 0, crew: 5 },
    choose = [{ name: 'Let them go', text: 'They leave.', gives: { metal: 9 } }];
  const { c } = onCard({ steps: [{ ...step, give, choose }] });
  const ofQuest = actionsAt(c, c.state.ark).filter((a) => a.id.startsWith('quest-'));
  assert.deepEqual(
    ofQuest.map((a) => a.label),
    ['Send them (5 crew)'],
  );
});
