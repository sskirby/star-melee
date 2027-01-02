// Settings of missions and what they have in them that can not go together (config/missions.json) are
// pointed out, but can be played with.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertPointsOut, assertRefused, harmless, load } from './schema.set-up.ts';

/** The game's config as shipped. */
const shipped = load({});

{
  const { missions } = shipped,
    { list } = missions,
    MISSIONS = 'config/missions.json';
  // (A gauntlet or a campaign that has some of them says so if they are gone.)
  const NOWHERE_ELSE = {
    'config/gauntlet.json': { missions: [], fights: shipped.gauntlet.fights.map(({ stops, boss, ...plain }) => plain) },
    'config/campaign.json': {
      places: shipped.campaign.places.filter(({ options }) => !options.some((o) => o.guards?.mission)),
      quests: { list: shipped.campaign.quests.list.filter(({ steps }) => !steps.some((s) => s.fight?.guards.mission)) },
    },
  };
  const says = (what: string, tweak: object, line: string) =>
    test(`the missions point out ${what}`, () =>
      assert.equal(harmless({ [MISSIONS]: tweak, ...NOWHERE_ELSE }), `${MISSIONS}: ${line}`));
  const mission = (id: string) => list.find((m) => m.id === id)!;
  /** Only this mission, with this in place of what it has, and one that can be picked in any case. */
  const only = (id: string, change: object) => ({ list: [{ ...mission(id), ...change }, mission('flagship')] });
  /** The enemies that this mission brings. */
  const brought = (id: string) => {
    const { levels, foe, score } = mission(id);
    return { levels, foe, score };
  };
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
    assertRefused({ [MISSIONS]: { list: [mission('tug')] }, ...NOWHERE_ELSE }, 'needs at least one mission'));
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

  for (const [what, tasks, line] of [
    [
      'a ship of its own to protect',
      { ward: { ship: 'raft' }, holdOut: { seconds: 9, toTheEnd: true } },
      'ward.ship is "raft"',
    ],
    [
      'a line of its own that snaps',
      { tugOfWar: { wrecks: 1, wreck: { snaps: 5 } } },
      'tugOfWar.wreck.snaps (5) must be more than',
    ],
  ] as const)
    test(`the missions point out ${what}`, () =>
      assertPointsOut({ [MISSIONS]: only('storm', { tasks }), ...NOWHERE_ELSE }, `${MISSIONS}: list[0].tasks.${line}`));
  says(
    'a mission for two teams that they can not pick yet',
    only('tug', { id: 'race' }),
    'list[0].playedBy is "teams", but for now two teams can only pick tug, convoy, tow',
  );
  says(
    'a time to last in a mission for two teams',
    only('tug', { tasks: { holdOut: { seconds: 60 } } }),
    'list[0].tasks.holdOut is not for two teams: nothing tells them about it',
  );
  says(
    'a monster beside the flagship',
    only('kraken', { flagship: true }),
    'list[0].monster does nothing beside flagship: a mission has one huge ship',
  );
  says(
    'a convoy that nobody guards',
    only('convoy', { ...brought('jump-ship'), playedBy: 'pve' }),
    'list[0].levels has no ships for one player, whose fight is then over at once',
  );
  /** What is said of a gauntlet that has this in place of a mission's own. */
  const gauntletSays = (what: string, change: object, ...lines: string[]) =>
    test(`the gauntlet points out ${what}`, () =>
      assert.equal(
        harmless({ 'config/gauntlet.json': { missions: [{ worth: 9, ...change }] } }),
        lines.map((line) => `config/gauntlet.json: missions[0].${line}`).join('\n'),
      ));
  gauntletSays(
    'numbers for a task that the mission has not got',
    { id: 'storm', tasks: { convoy: { stop: 2 } } },
    'tasks.convoy does nothing, as "storm" has no such task',
  );
  gauntletSays(
    'enemies for a mission that brings none',
    { id: 'tug', ships: { one: 1, more: 1 } },
    'ships does nothing, as "tug" has no `levels`',
  );
  gauntletSays(
    'more transports to stop than it has come',
    { id: 'convoy', tasks: { convoy: { stop: 9 } } },
    'tasks.convoy.stop (9) is more than tasks.convoy.transports (5), so the attackers have to stop them all',
  );
  gauntletSays(
    'a mission that nobody comes to',
    { id: 'hold-out', tasks: { holdOut: { toTheEnd: false } }, ships: { one: 0, more: 0 } },
    'ships has no ships for one player, whose fight is then over at once',
  );
  test('a note among the tasks of a mission in the gauntlet is fine', () =>
    assert.equal(
      harmless({ 'config/gauntlet.json': { missions: [{ id: 'convoy', worth: 9, tasks: { _note: 'a raid' } }] } }),
      '',
    ));
}
