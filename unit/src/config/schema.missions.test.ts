// Settings of missions and what they have in them that can not go together (config/missions.json) are
// pointed out, but can be played with.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertRefused, harmless, load } from './schema.set-up.ts';

/** The game's config as shipped. */
const shipped = load({});

{
  const { missions } = shipped,
    { list } = missions,
    MISSIONS = 'config/missions.json';
  // (A gauntlet that has some of them says so if they are gone.)
  const NO_MAP = {
    'config/gauntlet.json': { missions: [], fights: shipped.gauntlet.fights.map(({ stops, boss, ...plain }) => plain) },
  };
  const says = (what: string, tweak: object, line: string) =>
    test(`the missions point out ${what}`, () =>
      assert.equal(harmless({ [MISSIONS]: tweak, ...NO_MAP }), `${MISSIONS}: ${line}`));
  const mission = (id: string) => list.find((m) => m.id === id)!;
  /** Only this mission, with this in place of what it has, and one that can be picked in any case. */
  const only = (id: string, change: object) => ({ list: [{ ...mission(id), ...change }, mission('flagship')] });
  /** The same, without one of its fields. */
  const without = (id: string, field: string) => ({
    list: [Object.fromEntries(Object.entries(mission(id)).filter(([key]) => key !== field)), mission('flagship')],
  });
  says(
    'more transports to stop than there are',
    only('convoy', { tasks: { convoy: { transports: 5, stop: 6, hp: { one: 8, more: 8 } } } }),
    'list[0].tasks.convoy.stop (6) is more than tasks.convoy.transports (5), so the attackers have to stop them all',
  );
  says(
    'more wrecks to burn up than there are',
    only('tow', { tasks: { towJob: { wrecks: 3, burned: 4 } } }),
    'list[0].tasks.towJob.burned (4) is more than tasks.towJob.wrecks (3), so all of them have to burn up',
  );
  says(
    'two tasks that a fight has no room for',
    only('tug', { tasks: { tugOfWar: { wrecks: 1 }, holdOut: { seconds: 60 } } }),
    'list[0].tasks.holdOut does nothing with tugOfWar: a fight has one task at a time',
  );
  for (const [what, tasks] of [
    ['a time to last', { ward: {} }],
    ['going on until that time is up', { ward: {}, holdOut: { seconds: 60 } }],
  ] as const)
    says(
      `a ship to protect without ${what}`,
      only('jump-ship', { tasks }),
      'list[0].tasks.ward needs holdOut with toTheEnd, or it is never said when the ship is safe',
    );
  says(
    'two missions of one id',
    { list: [mission('kraken'), { ...mission('storm'), id: 'kraken' }] },
    'list[1].id is the same as list[0].id, which is then used for both',
  );
  says(
    'a monster that is no ship',
    only('kraken', { monster: { ship: 'nope', size: 2 } }),
    'list[0].monster.ship is "nope", which is not a ship in the ship list',
  );
  says('enemies without a name', without('storm', 'foe'), 'list[0].levels need `foe` and `score`, or no enemies come');
  says(
    'a mission for everyone together without enemies',
    only('tug', { playedBy: 'both' }),
    'list[0].playedBy is "both", but it has no `levels`, so there are no enemies and it can\'t be picked for that',
  );
  says(
    'when the first enemy of a mission comes, if nothing says when the next do',
    without('hold-out', 'every'),
    'list[0].first does nothing without every',
  );
  test('missions of which none can be picked by everyone together are refused', () =>
    assertRefused({ [MISSIONS]: { list: [mission('tug')] }, ...NO_MAP }, 'needs at least one mission'));
  says(
    'rocks whose speeds are the wrong way round',
    { wards: { rocks: { speed: [9, 8] } } },
    'wards.rocks.speed[0] (9) must not be more than wards.rocks.speed[1] (8)',
  );
  const reach =
    Math.max(missions.tugs.line, missions.tugs.radius + missions.tugs.reach) +
    Math.max(...shipped.ships.map((s) => s.radius));
  says(
    'a tug line that snaps as soon as it pulls',
    { tugs: { ...missions.tugs, snaps: reach } },
    `tugs.snaps (${reach}) must be more than ${reach}, for this line, reach and radius and the biggest ship, or the line snaps as soon as it pulls`,
  );
  says(
    'a ship to protect that is not in the list',
    { wards: { ship: 'raft' } },
    'wards.ship is "raft", which is not a ship in the ship list',
  );
}
