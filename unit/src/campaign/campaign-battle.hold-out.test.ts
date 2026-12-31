// What the campaign makes of a battle that is won by lasting (src/campaign/campaign-battle.ts): what the player reads, and what it brings.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { teamSeats } from '../../../src/sim/seats.ts';
import { Campaign } from '../../../src/campaign/campaign.ts';
import { campaignRules, type CampaignRules } from '../../../src/config/campaign-rules.ts';
import { crewLeft, flewIn } from '../../../src/campaign/campaign-battle.ts';
import { battleResult, holdText, optionText } from '../../../src/campaign/campaign-words.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { World } from '../../../src/sim/sim.ts';
import type { CampaignGuards } from '../../../src/config/types.ts';
import { byId, calm, run } from '../sim/arena.ts';
import { worldOf } from './campaign-player.ts';
import { readJson } from '../../support/helpers.ts';
import { wellEquipped } from './equipped.ts';
import { battle, beat, heldOut } from '../sim/hold-out.set-up.ts';

const loaded = loadConfig(readJson), { ships, game } = loaded, campaign = campaignRules(loaded);
const A = byId('iron_swarm'), B = byId('chrome_raider'), C = byId('talon_interceptor');

const SIDES = [0, 0, 1, 1];
/** Ends the fight's last moments. */
const end = (w: World) => run(w, w.game.match.endDelay + 0.1);

test('enemies who flew off don\'t come back, and don\'t count as beaten', () => {
  const w = heldOut();
  assert.equal(w.ships.filter((s) => s.alive).length, 2, 'and nobody comes back');
  assert.ok(crewLeft(w, 1).every((n) => n > 0), 'they weren\'t beaten');
});

test('a battle that is decided just before the time is up is not one that was held', () => {
  const w = battle({ arrivals: [0, 0, 0, 0] });
  run(w, 9.5);
  beat(w, 2, 3);
  run(w, 0.1);
  assert.equal(holdText(w), '', 'and the clock is gone');
  end(w);
  assert.deepEqual([w.over, w.held, w.winner], [true, false, 0]);
});

test('a battle that nobody has to last ends as ever, whoever comes in late', () => {
  const teamFleets = [[A, B], [B, C]], w = new World(calm, teamSeats(teamFleets, SIDES), { seed: 2, teamFleets });
  assert.deepEqual([w.held, w.late, holdText(w)], [false, [false, false, false, false], '']);
});

// ---------------------------------------------------------------- in the campaign

const station = campaign.places.find((p) => p.id === 'station')!, { holdOut } = station.options[0].guards!;

/** A campaign with the ark at a station that these ships are after. */
function there(guards: string[], over: Partial<CampaignGuards> = {}): Campaign {
  const rules: CampaignRules = { ...structuredClone(campaign), terrain: [], places: [{ ...structuredClone(station), count: 1 }] };
  Object.assign(rules.places[0].options[0].guards!, over);
  const c = wellEquipped(Campaign.start(rules, ships, 1)), [p] = c.state.places;
  c.state.ark = { row: p.row, col: p.col };
  p.visited = true;
  p.guards = [guards];
  return c;
}

test('at a station the ships come one after the other, and the clock is for the ark\'s side', () => {
  const c = there([A.id, B.id, C.id]);
  c.act(0);
  const { seats, holdOut: rule } = c.battle!;
  assert.deepEqual(rule, { side: 0, seconds: holdOut!.seconds });
  assert.deepEqual(seats.filter((s) => s.side).map((s) => s.arrives), [0, 1, 2].map((k) => holdOut!.first + k * holdOut!.every));
  assert.ok(seats.every((s) => s.side || !s.arrives));
  const w = worldOf(game, c.battle!);
  assert.equal(holdText(w), `Hold out: ${holdOut!.seconds} s`);
});

/** What the choice to fight at the station is said to be, when the enemies are these. */
function fightSays(over: Partial<CampaignGuards> = {}): string {
  const c = there([C.id, B.id]), [option] = station.options;
  return optionText(c, c.state.places[0], { ...option, guards: { ...option.guards!, ...over } }, 0);
}
/** The station's battle was held, with one of the two enemies beaten. */
function heldStation() {
  const c = there([C.id, B.id]);
  c.act(0);
  return { c, came: c.settle([c.state.fleet.map((s) => s.crew), [0, B.crew]], 2, true) };
}

test('the choice says that the ships can be held off for the time, or beaten', () => {
  const says = fightSays();
  assert.ok(says.endsWith('2 ships to hold off for 60 seconds, or beat'), says);
});

test('where the fight goes to the end, the choice says only that the ships are to be held off', () => {
  const says = fightSays({ holdOut: { ...holdOut!, toTheEnd: true } });
  assert.ok(says.endsWith('2 ships to hold off for 60 seconds'), says);
});

test('after holding out, only the enemy ships that were beaten give a scan', () => {
  assert.deepEqual(heldStation().came.scanned?.map((s) => s.id), [C.id]);
});

test('holding out wins what the station has, and empties it', () => {
  const { c } = heldStation();
  assert.ok(c.choices.length > 0, 'the scientists are aboard');
  assert.equal(c.state.places.length, 0);
});

test('a battle that was held counts towards an ace for those who flew', () => {
  const { c } = heldStation();
  assert.ok(c.state.fleet.every((s, i) => (s.wins ?? 0) === (i < 2 ? 1 : 0)));
});

test('the result says whether you held out or beat them all', () => {
  const { c } = heldStation();
  assert.equal(battleResult(c, 'won', true).title, 'You held out');
  assert.equal(battleResult(c, 'won').title, 'Battle won');
});

test('the ship of the ark\'s that flew keeps the crew it has at the end', () => {
  const w = battle();
  run(w, 1);
  w.ships[0].crew = 3;
  run(w, 12);
  assert.deepEqual([crewLeft(w, 0), flewIn(w, 0)], [[3, B.crew], 2]);
});

test('Shower season is won by a ship that is still there when the time is up, and by nothing else', () => {
  const card = campaign.quests.list.find((q) => q.id === 'shower-season')!, step = card.steps.findIndex((s) => s.fight);
  for (const [held, left] of [[true, A.crew], [false, A.crew], [false, 0]] as const) {
    const c = Campaign.start({ ...structuredClone(campaign), terrain: [] }, ships, 3);
    c.state.quests = [{ id: card.id, step, at: { ...c.state.ark }, until: 99, guards: [A.id] }];
    c.fightFor(c.state.quests[0]);
    const { setting, holdOut: rule } = c.battle!;
    assert.deepEqual([setting?.shower, rule?.toTheEnd, !!setting?.storm], [true, true, true]);
    assert.ok(setting!.storm!.seconds < rule!.seconds, 'at its worst before the time is up');
    const { crew } = c.state, came = c.settle([held ? c.state.fleet.map((s) => s.crew) : c.state.fleet.map(() => 0), [left]], undefined, held);
    assert.deepEqual([came.won ?? false, c.state.crew - crew >= card.gives!.crew!], [held, held]);
    assert.equal(c.state.quests.length, 0);
  }
});
