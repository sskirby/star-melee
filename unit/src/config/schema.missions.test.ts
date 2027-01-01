// Settings of missions, goals and what they have in them that can not go together (config/missions.json) are
// pointed out, but can be played with.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { harmless, load } from './schema.set-up.ts';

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
  const mission = (id: string) => list.find((m) => m.id === id)!,
    without = (id: string, field: string) => ({
      list: [Object.fromEntries(Object.entries(mission(id)).filter(([key]) => key !== field))],
    });
  says(
    'more transports to stop than there are',
    { goals: { ...missions.goals, convoy: { ...missions.goals.convoy, stop: 6 } } },
    'goals.convoy.stop (6) is more than goals.convoy.transports (5), so the attackers have to stop them all',
  );
  says(
    'more wrecks to burn up than there are',
    { goals: { ...missions.goals, tow: { wrecks: 3, burned: 4 } } },
    'goals.tow.burned (4) is more than goals.tow.wrecks (3), so all of them have to burn up',
  );
  says(
    'two missions of one id',
    { list: [mission('kraken'), { ...mission('storm'), id: 'kraken' }] },
    'list[1].id is the same as list[0].id, which is then used for both',
  );
  says(
    'a mission against a monster without one',
    without('kraken', 'monster'),
    'list[0].monster is missing, so there is none to beat',
  );
  says(
    'a monster that is no ship',
    { list: [{ ...mission('kraken'), monster: { ship: 'nope', size: 2 } }] },
    'list[0].monster.ship is "nope", which is not a ship in the ship list',
  );
  for (const id of ['hold-out', 'storm', 'jump-ship'])
    says(
      `the mission "${id}" without a time to last`,
      without(id, 'seconds'),
      'list[0].seconds is missing, so the mission is over at once',
    );
  says(
    'a storm without how it gets worse',
    without('storm', 'storm'),
    'list[0].storm is missing, so the shower never gets worse',
  );
  says(
    'when the first enemy of a mission comes, if nothing says when the next do',
    without('hold-out', 'every'),
    'list[0].first does nothing without every',
  );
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
