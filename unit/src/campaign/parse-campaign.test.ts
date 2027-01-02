// A campaign as it is kept and read again (`parseCampaign` of src/campaign/parse-campaign.ts), also after a tweak. (Real saves of older releases:
// saved-campaign.test.ts.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCampaign } from '../../../src/campaign/parse-campaign.ts';
import { arkAt } from './ark.set-up.ts';
import { endFight } from './fight-result.set-up.ts';
import { guarded, raider, readBack, ships, swarm, there } from './campaign.set-up.ts';
import { buildShip } from '../../../src/campaign/fleet.ts';

test('a campaign that was kept goes on as it was, even in the middle of a fight', () => {
  const c = there({ places: [guarded()] });
  c.act(0);
  const again = readBack(c)!;
  assert.deepEqual([again.state, again.fight], [c.state, c.fight]);
  const next = [c, again].map((x) => {
    endFight(x, { ours: [8, 12], theirs: [0, 0] });
    x.endTurn();
    return x.state;
  });
  assert.deepEqual(next[0], next[1]);
});

test('a campaign kept by an older release knows the place that the ark is at, and still does once it has left', () => {
  const c = there({ places: [guarded()] }),
    [place] = c.state.places;
  const old = readBack(c, { places: [{ ...place, visited: undefined }] })!;
  arkAt(old, { row: place.row, col: place.col + 1 });
  assert.ok(old.isKnown(old.state.places[0]));
});

/** Fields that a campaign loads without. */
const MAY_BE_MISSING = ['terrain', 'mods', 'modOffers', 'modDraws', 'grows', 'sized'];

test('a kept campaign that makes no sense is refused', () => {
  const c = there({ places: [guarded()] }),
    { state, rules: r } = c;
  assert.ok(readBack(c));
  for (const text of [null, '', '{', '7', '[]', '{}']) assert.equal(parseCampaign(text, r, ships), null, String(text));
  for (const key of Object.keys(state).filter((k) => !MAY_BE_MISSING.includes(k)))
    assert.equal(readBack(c, { [key]: undefined }), null, `without ${key}`);
  for (const wrong of [
    { version: 2 },
    { metal: -1 },
    { crew: -0.5 },
    { crew: '5' },
    { alarm: 'x' },
    { ark: { row: 99, col: 0 } },
    { fleet: [{ id: 'nobody', crew: 1 }] },
    { fleet: [{ id: 'iron_swarm', crew: 0 }] },
    { blueprints: ['nobody'] },
    { seen: [9999] },
    { noticed: [1] },
    { places: [{ ...state.places[0], kind: 'gone' }] },
    { places: [{ ...state.places[0], guards: [] }] },
    { places: [{ ...state.places[0], visited: 'yes' }] },
    { over: 'maybe' },
    { fight: { option: 4 } },
    { fight: 'flagship', fleet: [] },
    { fight: { caughtBy: { row: 0, col: 0 } } },
    { trail: { row: 99, col: 0 } },
    { spotted: { row: 99, col: 0 } },
    { home: { row: 99, col: 0 } },
    { hunt: { goal: { row: 99, col: 0 } } },
    { hunt: {} },
    { places: [{ ...state.places[0], goal: { row: 0, col: 99 } }] },
    { places: [{ ...state.places[0], raid: true }] },
  ])
    assert.equal(readBack(c, wrong), null, JSON.stringify(wrong));
});

/** The ships of these tests, with an Iron Swarm that holds this many. */
const withSwarmCrew = (crew: number) => ships.map((s) => (s.id === swarm.id ? { ...s, crew } : s));

test('a ship tweaked to have half a crew member can be built, and the campaign goes on later', () => {
  const c = there(),
    tweaked = parseCampaign(JSON.stringify(c.state), c.rules, withSwarmCrew(7.5))!;
  tweaked.state.crew = tweaked.state.metal = 100;
  assert.ok(buildShip(tweaked, swarm.id));
  assert.equal(tweaked.state.crew, 92.5);
  assert.ok(parseCampaign(JSON.stringify(tweaked.state), c.rules, ships));
});

test('a ship that has room for fewer people since the campaign was kept is full, no more', () => {
  const c = there();
  assert.deepEqual(
    parseCampaign(JSON.stringify(c.state), c.rules, withSwarmCrew(5))!.state.fleet.map((s) => s.crew),
    [5, raider.crew],
  );
});
