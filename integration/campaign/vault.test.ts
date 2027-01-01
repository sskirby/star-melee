// The trial of a vault in the real game: its panel, the duel and the result.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { arkAtMadeInto, onNewMap } from '../support/campaign-game.ts';
import type { BareGame } from '../support/bare-game.ts';
import { actionsAt } from '../../src/campaign/campaign-words.ts';

/** In the real game, at a vault, with the cursor on it. */
async function atVault() {
  const { p, c } = await onNewMap();
  arkAtMadeInto(p, c, { kind: 'vault', name: 'Quiet Vault', guards: [['psion_arbiter']] });
  return { p, game: p.game, c };
}
/** The trial is on. */
async function trialOn() {
  const s = await atVault();
  s.game.campaign.doOnMap(actionsAt(s.c, s.c.state.ark)[0]);
  return s;
}
/** The trial is over, and the result is up. */
async function trialOver(passes: boolean) {
  const s = await trialOn();
  s.game.startsIn = 0;
  s.p.strike(passes ? 1 : 0);
  s.p.tick(300);
  return s;
}
/** Which of the colours the heading of the result has. */
const headingColour = (p: BareGame) => /color:var\(--color-(\w+)\)[^>]*>Trial/.exec(p.html('id="over"'))?.[1];

test('in the real game, the panel of a vault says what the trial is', async () => {
  const { p } = await atVault();
  p.assertStarts('hex-info', 'Quiet Vault');
  p.assertSays(
    'hex-info',
    'Take the triala rare improvement of a blueprint, if you winA duelYou are lent the Psion Arbiter',
  );
});

test("in the real game, the trial is fought by the vault's own name", async () => {
  const { game } = await trialOn();
  assert.deepEqual([game.campaign.foes, game.fightNames[1]], ['The Quiet Vault', 'Quiet Vault']);
});

test('in the real game, both sides of the trial fly the ship of the vault', async () => {
  const { game } = await trialOn();
  assert.deepEqual(
    game.world!.ships.map((s) => s.cfg.id),
    ['psion_arbiter', 'psion_arbiter'],
  );
});

for (const [how, passes, colour, heading, news] of [
  ['passed', true, 'crew', 'Trial passed', 'You passed the trial'],
  ['failed', false, 'muted', 'Trial failed', 'shuts for good'],
] as const) {
  test(`the result of a ${how} trial has its heading in the ${colour} colour`, async () => {
    const { p } = await trialOver(passes);
    assert.equal(headingColour(p), colour);
  });

  test(`the result of a ${how} trial says so, and that nothing was at stake`, async () => {
    const { p } = await trialOver(passes);
    p.assertSays('over', heading, 'None of your ships was at stake.', news);
  });
}

test('the result of a trial counts no crew lost, as the ship was only lent', async () => {
  const s = await trialOn();
  s.game.startsIn = 0;
  s.game.world!.ships[0].crew--;
  s.p.strike(1);
  s.p.tick(300);
  s.p.assertSays('over', 'Your fleetYouPsion Arbiter The Quiet Vault');
});
