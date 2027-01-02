// Settings of the campaign that can not go together (config/campaign.json) are pointed out, but can be played with.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CampaignPlace, NamedMission } from '../../../src/config/campaign-types.ts';
import { harmless, load } from './schema.set-up.ts';
import { CAMPAIGN, entry, withGuards } from './tweaks.set-up.ts';

/** The game's config as shipped. */
const shipped = load({});

{
  const { campaign } = shipped,
    [a, b] = campaign.places,
    raiders = campaign.places.find((p) => p.id === 'raiders')!,
    [option] = a.options;
  /** The place with its first option alone, and these settings of its guards. */
  const guardedPlace = (place: CampaignPlace, more: object) => {
    const [first] = place.options;
    return { ...place, options: [{ ...first, guards: { ...first.guards, ...more } }] };
  };
  const odd = [{ ...guardedPlace(a, { score: [20, 10] }), where: [1, 0] }, { ...b, id: a.id }, raiders];
  // (Without the quests that speak of places and terrain, unless the tweak has quests.)
  const list = campaign.quests.list.filter((q) => !q.chased);
  const says = (what: string, tweak: object, ...lines: string[]) =>
    test(`the campaign settings point out ${what}`, () =>
      assert.equal(
        harmless({ [CAMPAIGN]: { quests: { list }, ...tweak } }),
        lines.map((line) => `${CAMPAIGN}: ${line}`).join('\n'),
      ));
  says(
    "a place's ranges the wrong way round, and two places of one id",
    { places: odd },
    'places[0].where[0] (1) must not be more than places[0].where[1] (0)',
    'places[0].options[0].guards.score[0] (20) must not be more than places[0].options[0].guards.score[1] (10)',
    'places[1].id is the same as places[0].id, which is then used for both',
  );
  const twist = (id: string) => guardedPlace(entry(campaign.places, id), { ambush: true });
  says(
    'an ambush on top of another twist',
    { places: [twist('station'), twist('convoy'), raiders] },
    'places[0].options[0].guards.ambush does nothing with mission: a fight has one twist at a time',
    'places[1].options[0].guards.ambush does nothing with mission: a fight has one twist at a time',
  );
  const { ambush: _, ...tugs } = twist('tug').options[0].guards!;
  /** The tug's place with one way to deal with it: to fight these guards. */
  const fought = (guards: object, more: object = {}) => ({
    places: [{ ...twist('tug'), options: [{ guards, name: 'Go', gives: { metal: 1 }, ...more }] }, raiders],
  });
  const alone = (guards: object) => fought({ ...tugs, ...guards });
  const MISSION = 'places[0].options[0].guards.mission';
  for (const [what, mission, problem] of [
    ['a falling wreck at a place', { id: 'tow' }, `id is "tow", whose towJob a fight like this can't have`],
    ['a ship to protect at a place', { id: 'jump-ship' }, `id is "jump-ship", whose ward a fight like this can't have`],
    [
      'numbers for a task that the mission does not have',
      { id: 'tug', tasks: { convoy: { transports: 2 } } },
      'tasks.convoy does nothing, as "tug" has no such task',
    ],
    [
      'a mission without a task',
      { id: 'kraken' },
      'id is "kraken", which has no task, so the fight only has its arena',
    ],
    [
      'when guards come to a fight without a time to hold out',
      { id: 'tug', first: 5 },
      'first does nothing, as "tug" has no time to hold out',
    ],
    [
      'a number of wrecks',
      { id: 'tug', tasks: { tugOfWar: { wrecks: 2 } } },
      'tasks.tugOfWar.wrecks does nothing in a campaign',
    ],
  ] as [string, NamedMission, string][])
    says(what, alone({ mission }), `${MISSION}.${problem}`);
  says(
    'a mission that is not there',
    alone({ mission: { id: 'gone' } }),
    `${MISSION}.id ("gone") is not a mission, so all there is to do is to beat its guards, if it has any: one of ${shipped.missions.list.map((m) => m.id).join(', ')}`,
  );
  says(
    'what there is for a whole convoy where there is none',
    fought(tugs, { givesForAll: { aces: 1 } }),
    'places[0].options[0].givesForAll does nothing without a convoy to stop',
  );
  const single = { duel: true, ships: [1, 1] };
  says(
    'guards who cannot join',
    alone({ ...single, joins: true }),
    'places[0].options[0].guards.joins needs a place without `moves`, `duel` and one ship ([1, 1]), and no `chance`, `same` or `mission`, or it does nothing',
  );
  says(
    'guards who cannot lend their ship',
    alone({ ...single, lends: true }),
    'places[0].options[0].guards.lends needs a place without `moves`, `duel` and one ship ([1, 1]), and no `holds`, `chance`, `same`, `joins`, `multiply`, `platforms`, `ambush` or `mission`, or it does nothing',
  );
  const job = list.findIndex((q) => q.id === 'tow-job');
  says(
    "an ambush on top of the mission of a quest's fight",
    { quests: { list: withGuards(list, 'tow-job', (guards) => ({ ...guards, ambush: true })) } },
    `quests.list[${job}].steps[1].fight.guards.ambush does nothing with mission: a fight has one twist at a time`,
  );
  says(
    'a convoy in a quest',
    { quests: { list: withGuards(list, 'tow-job', (guards) => ({ ...guards, mission: { id: 'convoy' } })) } },
    `quests.list[${job}].steps[1].fight.guards.mission.id is "convoy", whose convoy a fight like this can't have`,
  );
  says(
    "a mission that is not there in a quest's fight",
    { quests: { list: withGuards(list, 'tow-job', (guards) => ({ ...guards, mission: { id: 'gone' } })) } },
    `quests.list[${job}].steps[1].fight.guards.mission.id ("gone") is not a mission, so all there is to do is to beat its guards, if it has any: one of ${shipped.missions.list.map((m) => m.id).join(', ')}`,
  );
  const cold = list.findIndex((q) => q.id === 'cold-start'),
    beaten = { id: 'jump-ship', tasks: { holdOut: { toTheEnd: false } } };
  says(
    'a ward that is not held out for to the end',
    { quests: { list: withGuards(list, 'cold-start', (guards) => ({ ...guards, mission: beaten })) } },
    `quests.list[${cold}].steps[1].fight.guards.mission.tasks.ward needs holdOut with toTheEnd, or it is never said when the ship is safe`,
    `quests.list[${cold}].steps[1].fight.guards.ships brings nobody, and there is no ship to protect, so the quest is won without a fight`,
  );
  test('an ambush on top of a mission without a task is no contradiction', () => {
    const told = harmless({ [CAMPAIGN]: { quests: { list }, ...alone({ mission: { id: 'kraken' }, ambush: true }) } });
    assert.ok(!told.includes('guards.ambush'), told);
  });
  test('a quest left with nobody to fight and nothing to protect is pointed out', () => {
    const told = harmless({
      'config/missions.json': { list: { entries: { 'jump-ship': { tasks: { ward: null } } } } },
    });
    assert.ok(told.includes('the quest is won without a fight'), told);
  });
  test("a task named like something that every object has doesn't stop the game", () => {
    const told = harmless({
      [CAMPAIGN]: { quests: { list }, ...alone({ mission: { id: 'tug', tasks: { constructor: { a: 1 } } } }) },
    });
    assert.ok(told.includes('constructor'), told);
  });
  test('a misspelt task of a mission that the campaign has is pointed out', () => {
    const told = harmless({ 'config/missions.json': { list: { entries: { tug: { tasks: { tugofwar: {} } } } } } });
    assert.ok(told.includes('tugofwar'), told);
  });
  test("a fault in a mission's own numbers is told once, not for each fight of the campaign that has it", () => {
    const told = harmless({
      'config/missions.json': { list: { entries: { tug: { tasks: { tugOfWar: { wreck: { snaps: 1 } } } } } } },
    });
    assert.ok(told.includes('missions.json'), told);
    assert.ok(!told.includes('campaign.json'), told);
  });
  test('a campaign is not told off for a number of the convoy that only a melee goes by', () => {
    const told = harmless({
      'config/missions.json': { list: { entries: { convoy: { tasks: { convoy: { transports: 9, stop: 8 } } } } } },
    });
    assert.ok(!told.includes('campaign.json'), told);
  });
  says(
    'an ambush warned of for longer than it takes',
    { ambushes: { warning: 9 } },
    `ambushes.warning (9) must not be more than ambushes.after (${campaign.ambushes.after})`,
  );
  const { places } = shipped.campaign,
    world = places.findIndex((p) => p.finalFight?.rebels);
  /** The rebels' world, with these scores for its rebels. */
  const scoring = (p: CampaignPlace, score: [number, number]): CampaignPlace => ({
    ...p,
    finalFight: { rebels: { ...p.finalFight!.rebels!, score } },
  });
  says(
    "rebels' scores the wrong way round",
    { places: places.map((p, i) => (i === world ? scoring(p, [20, 14]) : p)) },
    `places[${world}].finalFight.rebels.score[0] (20) must not be more than places[${world}].finalFight.rebels.score[1] (14)`,
  );
  const [, wing] = shipped.campaign.starts;
  says(
    'a second start of the same id, with a mod that there is not and an ace without a ship',
    { starts: [wing, { ...wing, ships: [], ace: true, mods: ['nothing'] }] },
    `starts[1].id is "${wing.id}", which another start has, so this one is left out`,
    'starts[1].mods[0] is "nothing", which is not the id of one of arkMods.list',
    'starts[1].ace needs a ship in ships',
  );
  says(
    'a start called "first", with a ship that is not in the list',
    { starts: [{ ...wing, id: 'first', ships: ['raft'] }] },
    'starts[0].id is "first", which another start has, so this one is left out',
    'starts[0].ships[0] is "raft", which is not a ship in the ship list',
  );
  says(
    'a start with a faction that there is not',
    { starts: [{ ...wing, patron: 'nobody' }] },
    'starts[0].patron is "nobody", which is not the id of one of factions.list, so this start is left out',
  );
  says('nothing about the faction of a start in a campaign without factions', {
    starts: [{ ...wing, patron: 'alliance' }],
    factions: { ...campaign.factions, list: [] },
  });
  says(
    'a start unlocked by trust that does not say whose',
    { starts: [{ ...wing, unlock: { by: 'trust', count: 3, text: 'Be trusted' } }] },
    'starts[0].unlock.by is "trust", which needs a patron to say whose',
  );
  says(
    "escorts' scores the wrong way round",
    { flagship: { escorts: { score: [9, 8] } } },
    'flagship.escorts.score[0] (9) must not be more than flagship.escorts.score[1] (8)',
  );
  says(
    'a great ship that is not in the list',
    { sizes: { great: { dominion: ['raft'] } } },
    'sizes.great.dominion[0] is "raft", which is not a ship in the ship list',
  );
  says(
    'ships of the start, the Dominion and the flagship that are not in the list',
    { dominion: ['nobody'], start: { ships: ['somebody'] }, flagship: { ship: 'ghost' } },
    'start.ships[0] is "somebody", which is not a ship in the ship list',
    'dominion[0] is "nobody", which is not a ship in the ship list',
    'flagship.ship is "ghost", which is not a ship in the ship list',
  );
  says(
    'guards that are the same as none before, and one not in the list',
    { places: [guardedPlace(a, { from: ['iron_swarm', 'raft'], same: true }), b, raiders] },
    'places[0].options[0].guards.same does nothing, as there is no option with guards before it',
    'places[0].options[0].guards.from[1] is "raft", which is not a ship in the ship list',
  );
  says(
    'raiders from a place that sends none',
    { raids: { by: 'mine' } },
    'raids.by is "mine", which is not a place with moves and guards, so no raiders come',
  );
  const [star, hole] = campaign.terrain,
    [, ...oneGate] = campaign.places;
  says(
    'terrain the wrong way round, and two of one id',
    {
      terrain: [
        { ...star, where: [1, 0] },
        { ...hole, id: star.id },
      ],
    },
    'terrain[0].where[0] (1) must not be more than terrain[0].where[1] (0)',
    'terrain[1].id is the same as terrain[0].id, which is then used for both',
  );
  says(
    'drifting terrain that the ark cannot be in',
    { terrain: [{ ...hole, drifts: 1 }] },
    'terrain[0].drifts does nothing with blocks or leads: only what the ark can be in drifts',
  );
  const wreck = campaign.places.find((p) => p.insteadOf)!,
    wrecks = campaign.places.find((p) => p.id === wreck.insteadOf)!;
  says(
    'a place that stands in for one that there is not',
    { places: [a, b, raiders, { ...wreck, insteadOf: 'nowhere' }] },
    'places[3].insteadOf is "nowhere", which is not a place that every map has and that is no homeworld, so this one never comes',
  );
  for (const [what, change] of [
    ['may be on no map', { count: 0 }],
    ['is rare', { rare: true }],
    ['is a homeworld', { homeworld: true }],
  ] as const) {
    says(
      `a place that stands in for one that ${what}`,
      { places: [a, b, raiders, { ...wrecks, ...change }, wreck] },
      'places[4].insteadOf is "wrecks", which is not a place that every map has and that is no homeworld, so this one never comes',
    );
  }
  says(
    'more than one of a place that stands in for another',
    { places: [a, b, raiders, wrecks, { ...wreck, count: 2 }] },
    'places[4].count does nothing beside insteadOf, as there is one wreck at most',
  );
  says(
    'two places that stand in for the same one',
    { places: [a, b, raiders, wrecks, wreck, { ...wreck, id: 'another' }] },
    'places[5].insteadOf does nothing, as another place has it already',
  );
  says(
    'an option for what a last ark left, at a place without one',
    { places: [{ ...a, options: [{ ...option, left: 'ace' }] }, b, raiders] },
    'places[0].options[0].left does nothing at a place without insteadOf, so the option is never there',
  );
  says('a gate with one end', { places: oneGate }, 'places have 1 with `gate`, and a gate has two ends');
  const [bays, cradle] = campaign.arkMods.list,
    only = (list: object[], pairs: object[] = []) => ({ starts: [], arkMods: { list, pairs } });
  says(
    "an ark's mod twice",
    only([bays, bays]),
    'arkMods.list[1].id is the same as arkMods.list[0].id, which is then the only one of them',
  );
  says(
    'a mod switched off by one that there is not',
    only([bays, { ...cradle, offWith: ['bays', 'garage'] }]),
    'arkMods.list[1].offWith[1] is "garage", which is not the id of one of arkMods.list',
  );
  says(
    'a mod that is good with one that there is not',
    only([bays], [{ needs: { bays: 1, garage: 1 }, text: 'both' }]),
    'arkMods.pairs[0].needs is "garage", which is not the id of one of arkMods.list',
  );
  says(
    'two enemy wings being likelier than three',
    { enemyWing: { two: 0.9, three: 0.5 } },
    'enemyWing.two (0.9) must not be more than enemyWing.three (0.5)',
  );
  const [own] = campaign.improvements;
  says('nothing about blueprints of upgrades', { blueprints: { upgrades: ['engine', 'mass'] } });
  says(
    'improvements that share an id',
    { improvements: [{ ...own, id: 'engine' }, own, own] },
    'improvements[0].id is "engine", which another improvement has, and that one is then used for both',
    'improvements[2].id is "automation", which another improvement has, and that one is then used for both',
  );
  const [duel, , boat] = campaign.quests.list,
    [go, , end] = duel.steps,
    quests = (...all: object[]) => ({ quests: { list: all } });
  says(
    'two quests of one id',
    quests(duel, { ...boat, id: duel.id }),
    'quests.list[1].id is the same as quests.list[0].id, which is then used for both',
  );
  const [, wings] = campaign.quests.list,
    [fly] = wings.steps;
  says(
    "a quest's scores the wrong way round",
    quests({ ...wings, score: [28, 18] }),
    'quests.list[0].score[0] (28) must not be more than quests.list[0].score[1] (18)',
  );
  says(
    'how far to go the wrong way round',
    quests({ ...wings, steps: [{ ...go, go: { distance: [5, 2] } }] }),
    'quests.list[0].steps[0].go.distance[0] (5) must not be more than quests.list[0].steps[0].go.distance[1] (2)',
  );
  says(
    'how far to track the wrong way round',
    quests({ ...boat, steps: [{ text: '', track: { distance: [5, 2] } }] }),
    'quests.list[0].steps[0].track.distance[0] (5) must not be more than quests.list[0].steps[0].track.distance[1] (2)',
  );
  says(
    "the scores of a fight's guards the wrong way round",
    quests({
      ...wings,
      steps: [{ ...fly, fight: { ...fly.fight!, guards: { ...fly.fight!.guards, score: [9, 8] } } }],
    }),
    'quests.list[0].steps[0].fight.guards.score[0] (9) must not be more than quests.list[0].steps[0].fight.guards.score[1] (8)',
  );
  const several = (flown: string | undefined, score: number[]) =>
    quests({
      ...wings,
      steps: [
        {
          text: '',
          fight: {
            name: '',
            guards: wings.steps[0].fight!.guards,
            ...(flown ? { fly: flown } : {}),
            rounds: [{ score, skill: 'easy' }],
          },
        },
      ],
    });
  says(
    'the scores of a round the wrong way round',
    several('first', [9, 8]),
    'quests.list[0].steps[0].fight.rounds[0].score[0] (9) must not be more than quests.list[0].steps[0].fight.rounds[0].score[1] (8)',
  );
  says(
    'rounds without the first ship flying',
    several(undefined, [8, 9]),
    'quests.list[0].steps[0].fight.rounds needs fly to be "first", so the quest never comes up',
  );
  says(
    'a quest for a ship that there is not',
    quests({ ...duel, ship: 'raft' }),
    'quests.list[0].ship is "raft", which is not a ship in the ship list, so the quest never comes up',
  );
  says(
    'a quest that speaks of a ship it does not name',
    quests({ ...boat, gives: { ship: true } }),
    'quests.list[0].ship is missing, but the quest speaks of one, so it never comes up',
  );
  says(
    'a step that asks too much, and steps after the end',
    quests({ ...duel, steps: [{ ...go, lend: 2 }, end, go] }),
    'quests.list[0].steps[0] needs one of go, track, give, fight, lend, hold and choose, so the quest never comes up',
    'quests.list[0].steps[1].choose ends the quest, so the steps after it are never played',
  );
  const egg = campaign.quests.list.find((q) => q.id === 'egg')!,
    to = (terrain: string) => quests({ ...egg, steps: [{ ...egg.steps[0], go: { distance: [2, 8], terrain } }] });
  says(
    'a chaser that does not move',
    quests({ ...egg, chased: { by: 'mine', every: 2 } }),
    'quests.list[0].chased.by is "mine", which is not a place with moves and guards, so nobody comes',
  );
  says(
    'a chaser that is peaceful',
    quests({ ...egg, chased: { by: 'convoy', every: 2 } }),
    'quests.list[0].chased.by is "convoy", which is peaceful, so it never attacks the ark',
  );
  const krakn = { from: ['hive_kraken', 'krakn'] };
  says(
    "a place's guard that is not in the list",
    { places: [guardedPlace(a, krakn), ...campaign.places.slice(1)] },
    'places[0].options[0].guards.from[1] is "krakn", which is not a ship in the ship list',
  );
  says(
    "a quest's guard that is not in the list",
    quests({ ...duel, steps: [{ text: '', fight: { name: '', guards: { ...option.guards!, ...krakn } } }] }),
    'quests.list[0].steps[0].fight.guards.from[1] is "krakn", which is not a ship in the ship list',
  );
  const cargo = campaign.quests.list.find((q) => q.id === 'improbable-cargo')!;
  says(
    'an odd quest without oddities',
    { quests: { list: [cargo], oddities: [] } },
    'quests.list[0].odd does nothing without quests.oddities',
  );
  says(
    'terrain to go to that there is not',
    to('swamp'),
    'quests.list[0].steps[0].go.terrain is "swamp", which is not in terrain, so the quest never comes up',
  );
  says(
    'terrain to go to that the ark cannot enter',
    to('star'),
    'quests.list[0].steps[0].go.terrain is "star", which the ark can\'t enter',
  );
  says(
    'terrain to go to that drifts away',
    to('storm'),
    'quests.list[0].steps[0].go.terrain is "storm", which drifts away from where the map marks it',
  );
  says(
    'an escort that is not in the list',
    { flagship: { escorts: { ...campaign.flagship.escorts, from: ['krakn'] } } },
    'flagship.escorts.from[0] is "krakn", which is not a ship in the ship list',
  );
  says(
    'an ark that is not in the list',
    { ark: { ship: 'raft' } },
    'ark.ship is "raft", which is not a ship in the ship list',
  );
}
