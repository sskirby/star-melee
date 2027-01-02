// The campaign's quests (src/campaign/quests.ts): the improbable cargo, and the odd rules that it brings to fights.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Campaign } from '../../../src/campaign/campaign.ts';
import { hasSpot, oddityOf, questsHere } from '../../../src/campaign/quests.ts';
import { shipById } from '../../support/helpers.ts';
import type { CampaignQuest } from '../../../src/config/campaign-types.ts';
import { arkAt } from './ark.set-up.ts';
import { reload, placeOf, cameOfTurn } from './state.set-up.ts';
import { answerCall, foretell, on, shipped, ships, start, win } from './quests.set-up.ts';
import { nothing } from '../../../src/campaign/outcome.ts';

const { oddities } = shipped.quests;
/** The improbable cargo is aboard. */
const cargo = () => on('improbable-cargo', { ship: 'golden_longshot' });
type Oddity = NonNullable<ReturnType<typeof oddityOf>>;
/** With the cargo, the ark has attacked the mine once for each odd rule. `each` looks at every fight. */
function oddFights(each: (c: Campaign, next: Oddity) => void = () => {}) {
  const at = cargo(),
    { c } = at,
    seen: string[] = [];
  arkAt(c, placeOf(c, 'mine'));
  for (let i = 0; i < oddities.length; i++) {
    const next = oddityOf(c)!;
    seen.push(next.name);
    Object.assign(c.state, { acted: false });
    assert.equal(c.act(0), 'fight');
    each(c, next);
    c.state.fight = null;
  }
  return { ...at, seen };
}

/** Then the places were gone, and two turns passed. */
function oddFightsOver() {
  const all = oddFights(),
    { c } = all;
  c.state.places = [];
  c.endTurn();
  c.endTurn();
  return all;
}

test('improbable cargo: there is nothing to do for it anywhere', () => {
  const { c, q } = cargo();
  assert.deepEqual([questsHere(c), hasSpot(q)], [[], false]);
});

test('improbable cargo: a fight has the odd rule that was foretold', () => {
  oddFights((c, next) => assert.equal(oddityOf(c), next));
});

test('improbable cargo: an odd rule holds for both sides', () => {
  const plain = (id: string) => shipById(ships, id);
  oddFights((c, { multiply = {}, setting, name }) => {
    for (const fleet of c.fight!.teamFleets)
      for (const s of fleet) {
        assert.deepEqual(
          [s.thrust, s.energy.regenPerSecond, s.crew],
          [
            plain(s.id).thrust * (multiply.thrust ?? 1),
            plain(s.id).energy.regenPerSecond * (multiply.regen ?? 1),
            plain(s.id).crew,
          ],
          name,
        );
      }
    if (setting) assert.deepEqual({ ...c.fight!.setting, ...setting }, c.fight!.setting);
  });
});

test('improbable cargo: a campaign can be kept during an odd fight', () => {
  oddFights((c) => assert.ok(reload(c)));
});

test('improbable cargo: each fight has a different odd rule', () => {
  assert.deepEqual(oddFights().seen.sort(), oddities.map((o) => o.name).sort());
});

test('improbable cargo: after those fights there is still nothing to do for it', () => {
  assert.deepEqual(questsHere(oddFights().c), []);
});

test('improbable cargo: held for 3 turns, it pays off, and the odd rules are over', () => {
  const { c, q } = oddFightsOver();
  assert.equal(q.keepUntil, c.state.turn + 1);
  assert.deepEqual(cameOfTurn(c), {
    ...nothing(),
    metal: 45,
    blueprints: ['golden_longshot'],
    quests: [{ id: 'improbable-cargo', how: 'done' }],
  });
  assert.equal(oddityOf(c), null);
});

/** A campaign with something odd aboard for 3 turns, whose next fight has this rule. */
function oddly(name: string, seed = 1) {
  const card: CampaignQuest = {
    ...shipped.quests.list.find((q) => q.id === 'improbable-cargo')!,
    ship: undefined,
    gives: { metal: 1 },
  };
  const c = start([card], seed, ['call', 'mine', 'patrol']);
  assert.ok(answerCall(c, { id: card.id }));
  foretell(c, name);
  return { c, patrol: placeOf(c, 'patrol'), mine: placeOf(c, 'mine') };
}

/** A patrol has caught the ark on the last turn of the cargo. `next`: the odd rule that was foretold. */
function caughtOnLastTurn() {
  const { c, patrol } = oddly('Slippery space');
  Object.assign(c.state, { places: [], noticed: [] });
  c.endTurn();
  c.endTurn();
  const { row, col } = c.state.ark,
    next = oddityOf(c)!;
  c.state.places = [{ ...patrol, row, col: col ? col - 1 : col + 1, goal: { row, col } }];
  const news = c.endTurn();
  return { c, next, news };
}

test('an odd quest is done on its last turn, though a patrol catches the ark', () => {
  const { c, next, news } = caughtOnLastTurn();
  assert.ok(news && news.caught && news.came!.quests![0].how === 'done');
  assert.deepEqual([c.state.quests, oddityOf(c)], [[], next]);
});

test('the fight that ends the last turn of an odd quest still has the rule that was foretold', () => {
  const fliers = caughtOnLastTurn().c.fight!.teamFleets.flat();
  assert.ok(fliers.length);
  for (const s of fliers) assert.equal(s.thrust, shipById(ships, s.id).thrust * 2);
});

test('that odd fight is kept with the campaign', () => {
  const { c } = caughtOnLastTurn();
  assert.deepEqual(reload(c)!.fight, c.fight);
  assert.equal(reload(c, { odd: 'very' }), null);
});

test('the fight after the last odd one has no odd rule', () => {
  const { c } = caughtOnLastTurn();
  win(c);
  assert.deepEqual([oddityOf(c), c.state.odd], [null, undefined]);
});

/** The fight for the mine, with this odd rule and this terrain on its hex. */
function oddFightIn(name: string, kind: string) {
  const { c, mine } = oddly(name);
  arkAt(c, mine);
  Object.assign(c.state, { acted: false, busy: false, terrain: [{ kind, hexes: [{ row: mine.row, col: mine.col }] }] });
  assert.equal(c.act(0), 'fight');
  return c.fight!;
}

test('an odd rule comes before what the terrain makes of a fight', () => {
  assert.equal(oddFightIn('Wrong planet', 'star').setting!.body, 'blackHole');
  assert.equal(oddFightIn('Raining rocks', 'star').setting!.body, 'star');
});

test('the energy of a storm counts beside an odd rule for energy', () => {
  for (const s of oddFightIn('Bottomless batteries', 'storm').teamFleets.flat())
    assert.equal(s.energy.regenPerSecond, shipById(ships, s.id).energy.regenPerSecond * 0.5 * 3);
});

test('more rocks than anywhere come with the rules that promise them', () => {
  const atTheStart = (key: string, v: unknown) => (key === 'storm' ? undefined : v); // (a storm has more in the end)
  const most = Math.max(
    ...JSON.stringify([shipped.terrain, shipped.places, shipped.quests.list], atTheStart)
      .match(/(?<="asteroids":)[\d.]+/g)!
      .map(Number),
  );
  const rocky = shipped.quests.oddities.filter((o) => /rocks/i.test(o.name));
  assert.equal(rocky.length, 2);
  for (const { name, setting } of rocky) assert.ok(setting!.asteroids! > most, name);
});

test('odd rules come in another order in another campaign', () => {
  const order = (seed: number) => {
    const { c } = oddly('Slippery space', seed);
    return shipped.quests.oddities
      .map((_, i) => {
        c.state.fights = i;
        return oddityOf(c)!.name;
      })
      .join();
  };
  assert.ok(new Set([1, 2, 3, 4].map(order)).size > 1);
});

test('patrols are after what is odd', () => {
  const { c, patrol } = oddly('Slippery space');
  Object.assign(patrol, { row: 0, col: 12 });
  c.endTurn();
  assert.deepEqual(patrol.goal, c.state.ark);
});
