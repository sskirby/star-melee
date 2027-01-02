// The missions of a melee with PvE picked (src/fight-setup/missions.ts): what a fight of each has in it, and how they end.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkMission, missionFight, missionOf, missionRules } from '../../../src/fight-setup/missions.ts';
import { OURS, teamColors, THEIRS } from '../../../src/sim/world/sides.ts';
import { Fight } from '../../../src/sim/fight.ts';
import { SKILLS } from '../../../src/config/skill.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { readJson } from '../../support/helpers.ts';
import type { Skill } from '../../../src/config/types.ts';
import { fightTheme } from '../../../src/fight-setup/fight-setting.ts';
const loaded = loadConfig(readJson),
  {
    campaign,
    missions: { list },
    ships,
    game: rules,
  } = loaded,
  mine = missionRules(loaded),
  ours = ships.slice(0, 5);
const fight = (id: string, { players = 1, level = 'normal' as Skill, seed = 3 } = {}) =>
  missionFight(mine, ships, { id, level }, ours, players, seed);
/** The world in which this fight is flown. */
const worldOf = ({ seats, setting, ...options }: ReturnType<typeof fight>) =>
  new Fight(rules, seats, { ...options, seed: 3, theme: fightTheme(rules, 'normal', 3, setting) });
const theirs = (f: ReturnType<typeof fight>) => f.seats.filter((s) => s.side === THEIRS);
const crewOf = (id: string, players: number, level: Skill = 'normal') =>
  fight(id, { players, level }).teamFleets[THEIRS][0].crew;

// ---------------------------------------------------------------- which can be picked

test('a mission for two teams is none that everyone can take on together', () => {
  assert.equal(checkMission(loaded.missions, { id: 'tug', level: 'easy' }), null);
});

// ---------------------------------------------------------------- what is in a fight

for (const { id } of list) {
  for (const level of SKILLS) {
    for (const players of [1, 2, 3, 4]) {
      test(`${id}, ${level}, can be flown by ${players}`, () => {
        const flown = fight(id, { players, level }),
          { seats } = flown,
          w = worldOf(flown);
        assert.equal(w.sides.filter((s) => s === OURS).length, players);
        assert.ok(seats.length <= players + 5, `${seats.length} ships at once`);
        for (let i = 0; i < 60; i++) w.step([]);
        assert.equal(w.over, false);
      });
    }
  }
}

test('the flagship is what the campaign has, in parts', () => {
  const [boss] = theirs(fight('flagship'));
  assert.equal(boss.name, campaign.flagship.name);
  assert.equal(boss.ship.flagship, campaign.flagship.fit);
});

test('the flagship has a crew for the number of players', () => {
  assert.ok(crewOf('flagship', 4) > 2 * crewOf('flagship', 1));
});

test('the Kraken is larger than its ship', () => {
  const [boss] = theirs(fight('kraken')),
    kraken = ships.find((s) => s.id === 'hive_kraken')!;
  assert.equal(boss.name, 'The Kraken');
  assert.ok(boss.ship.radius > 1.5 * kraken.radius);
});

test('the Kraken has a crew for how hard it is', () => {
  assert.ok(crewOf('kraken', 1, 'easy') < crewOf('kraken', 1) && crewOf('kraken', 1) < crewOf('kraken', 1, 'hard'));
});

test('the enemies of a hold-out come one after another', () => {
  const arrivals = theirs(fight('hold-out', { players: 2 })).map((s) => s.arrives!);
  assert.deepEqual(
    arrivals,
    arrivals.map((_, i) => i * 8),
  );
});

test('a hold-out goes on until its time is over, though no enemy may be left', () => {
  assert.deepEqual(fight('hold-out').holdOut, { side: OURS, seconds: 60, toTheEnd: true });
});

test('no two ships of a mission start in the same place, however many there are', () => {
  for (const { id } of list) {
    const { arena, ships: all } = worldOf(fight(id, { players: 4, level: 'hard' }));
    for (const s of all)
      for (const o of all)
        if (s !== o) assert.ok(arena.distance(s, o) > s.r + o.r + 100, `${id}: ${s.player} and ${o.player}`);
  }
});

test('nobody in a mission has the colour of another', () => {
  const { seats } = fight('hold-out', { players: 4, level: 'hard' }),
    colors = teamColors(
      rules.render,
      seats.map((s) => s.side),
    );
  assert.equal(new Set(colors).size, seats.length);
});

/** How many times the usual rocks the storm of that mission comes to. */
const rocks = (players: number, level: Skill) => fight('storm', { players, level }).setting!.storm!.asteroids;
/** The shortest wait, in seconds, for a rock that comes for the jump ship. */
const wait = (players: number, level: Skill) => fight('jump-ship', { players, level }).ward!.spec.rocks.every[0];

test('a storm has more rocks the harder it is', () => {
  assert.ok(rocks(1, 'easy') < rocks(1, 'normal') && rocks(1, 'normal') < rocks(1, 'hard'));
});

test('a storm has more rocks the more players there are', () => {
  assert.ok(rocks(1, 'hard') < rocks(4, 'hard'));
});

test('the rocks come for the jump ship sooner the harder it is', () => {
  assert.ok(wait(1, 'easy') > wait(1, 'normal') && wait(1, 'normal') > wait(1, 'hard'));
});

test('the rocks come for the jump ship sooner the more players there are', () => {
  assert.ok(wait(1, 'hard') > wait(4, 'hard'));
});

test('the same seed draws the same enemies, and another one others', () => {
  const drawn = (seed: number) =>
    fight('hold-out', { seed })
      .teamFleets[THEIRS].map((s) => s.id)
      .join();
  assert.equal(drawn(3), drawn(3));
  assert.notEqual(drawn(3), drawn(4));
});

test('with no ship of such a score, the nearest are drawn', () => {
  const few = ships.filter((s) => s.score > 25),
    f = missionFight(mine, few, { id: 'hold-out', level: 'normal' }, few, 1, 3);
  const least = Math.min(...few.map((s) => s.score));
  assert.ok(f.teamFleets[THEIRS].every((s) => s.score === least));
});

test('a mission that is gone from the config is the first one instead', () => {
  assert.equal(missionOf(mine, { id: 'gone', level: 'hard' }).id, list[0].id);
});

const NOT_MISSIONS: [string, unknown][] = [
  ['nothing', null],
  ['text', 'kraken'],
  ["one that there isn't", { id: 'x', level: 'easy' }],
  ['no level', { id: 'kraken' }],
  ["a level that there isn't", { id: 'kraken', level: 'mad' }],
];
for (const [name, sent] of NOT_MISSIONS)
  test(`${name} is no choice of a mission`, () => {
    assert.equal(checkMission(mine, sent), null);
  });
