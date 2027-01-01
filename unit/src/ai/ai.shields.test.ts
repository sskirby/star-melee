// When the computer pilot shields itself.
import { test } from 'node:test';
import { SHIELD_ROWS } from './shields.set-up.ts';
import { beamBears, both, checkRow, decide, rowName, scene, think, type Setup } from './ai.set-up.ts';
import { ability } from '../../support/helpers.ts';
import { byId } from '../sim/arena.ts';
import assert from 'node:assert/strict';
import { fromDegrees } from '../../../src/maths/angles.ts';

for (const row of SHIELD_ROWS) test(rowName(row), () => checkRow(row));

test('the computer shields against a beam in either slot of the enemy', () => {
  const beam = ability(byId('ragnarok_ark'), 'primary', 'beam'),
    short = { ...beam, range: 100 };
  const shields = (primary: typeof beam, secondary: typeof beam) => {
    const armed: Setup = ({ t }) => {
      t.cfg = { ...t.cfg, primary, secondary };
    };
    return decide(both(beamBears(180), armed), byId('tomb_scythe')).secondary;
  };
  assert.deepEqual([shields(beam, short), shields(short, beam), shields(short, short)], [true, true, false]);
});

test("the computer shields against a beam in range of itself, wherever the enemy's decoy is", () => {
  const shields = (decoyAt: number, shipAt: number) => {
    const at = scene(byId('tomb_scythe')),
      { w, s, t } = at;
    t.cfg = byId('red_marlin');
    assert.ok(w.useAbility(t, 'secondary'));
    beamBears(180, 'ragnarok_ark', shipAt)(at);
    w.arena.placeFrom(w.drones[0], s, fromDegrees(90), decoyAt);
    return think(at).secondary;
  };
  assert.deepEqual([shields(700, 300), shields(300, 700)], [true, false]);
});
