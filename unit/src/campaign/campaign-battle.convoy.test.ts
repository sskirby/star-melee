// What the campaign makes of a convoy (src/campaign/campaign-battle.ts): what it brings, and what becomes of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Campaign, parseCampaign } from '../../../src/campaign/campaign.ts';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { battleResult, outcomeText } from '../../../src/campaign/campaign-words.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { byId } from '../sim/arena.ts';
import { flyBattle } from './campaign-player.ts';
import { readJson } from '../../support/helpers.ts';
import { there, beside, stoppedConvoy, modded } from './convoy.set-up.ts';

const loaded = loadConfig(readJson),
  { ships, game } = loaded,
  campaign = campaignRules(loaded);
const A = byId('iron_swarm'),
  C = byId('talon_interceptor'),
  spec = campaign.convoys,
  kind = campaign.places.find((p) => p.id === 'convoy')!;
const ship = (id: string) => ships.find((s) => s.id === id);
const full = (c: Campaign) => c.state.fleet.map((s) => s.crew),
  { transports, all } = kind.options[0].guards!.convoy!,
  { crew } = kind.options[0].gives as { crew: number };
const aces = (c: Campaign) => c.state.fleet.filter((s) => s.name).length;
for (let stopped = 1; stopped <= transports; stopped++) {
  const every = stopped === transports,
    what = `with ${stopped} of ${transports} transports stopped`;

  test(`${what}, their crew comes aboard, and the convoy is gone`, () => {
    const { c, had, fought } = stoppedConvoy(stopped);
    assert.deepEqual(fought, { side: 1, count: transports, spec });
    assert.equal(c.state.crew - had, stopped * crew);
    assert.equal(c.state.places.length, 0);
  });

  test(`${what}, the fleet ${every ? 'gets an ace' : 'gets no ace'}`, () => {
    assert.equal(aces(stoppedConvoy(stopped).c), every ? all!.aces : 0);
  });

  test(`${what}, the player reads how many were stopped and the crew they brought`, () => {
    const says = outcomeText(stoppedConvoy(stopped).came, ship, campaign.quests.list);
    assert.ok(
      says.startsWith(
        every
          ? 'You stopped every transport. You got 36 crew'
          : `You stopped ${stopped} of ${transports} transports. You got ${stopped * crew} crew`,
      ),
      says,
    );
  });

  test(`${what}, only the ship that was beaten gives a scan, and both that flew count a win`, () => {
    const { c, came } = stoppedConvoy(stopped);
    assert.deepEqual(
      came.scanned?.map((s) => s.id),
      [C.id],
    );
    assert.ok(c.state.fleet.slice(0, 2).every((s) => s.wins === 1));
  });

  test(`${what}, the result is a stopped convoy, and the campaign can be saved`, () => {
    const { c } = stoppedConvoy(stopped);
    assert.equal(battleResult(c, 'won', true, true).title, 'Convoy stopped');
    assert.ok(parseCampaign(JSON.stringify(c.state), c.rules, ships));
  });
}

test('a convoy that got away is gone, with nothing won but scans', () => {
  const c = there(),
    had = c.state.crew,
    { ark } = c.state;
  c.act(0);
  const came = c.settle([full(c), [A.crew, 0]], 2, true, 0);
  assert.deepEqual([c.state.crew, c.state.places.length, c.state.fleet.some((s) => s.wins || s.name)], [had, 0, false]);
  assert.match(outcomeText(came, ship, campaign.quests.list), /^Every transport got away\./);
  assert.deepEqual(c.state.ark, ark);
  assert.equal(battleResult(c, 'lost', true, true).title, 'The convoy got away');
  c.state.fleet = [{ id: 'mire_leech', crew: 1 }];
  assert.deepEqual(battleResult(c, 'drawn', false, true), { title: 'Nobody is left', sub: 'The ark falls back.' });
});

test("with every ship of the ark's lost, those stopped are still won, and the convoy is off", () => {
  for (const [stopped, left] of [
    [2, A.crew],
    [transports, A.crew],
    [1, 0],
  ]) {
    const c = there(),
      had = c.state.crew,
      from = (c.state.from = beside(c, c.state.ark));
    c.act(0);
    const came = c.settle([full(c).map(() => 0), [left, 0]], 3, false, stopped);
    assert.deepEqual([c.state.crew - had, c.state.places.length, c.state.fleet.length], [stopped * crew, 0, 0]);
    assert.deepEqual([c.state.ark.row, c.state.ark.col], [from.row, from.col], 'the ark falls back');
    assert.match(outcomeText(came, ship, campaign.quests.list), /^You stopped .* You lost the /);
    assert.ok(parseCampaign(JSON.stringify(c.state), c.rules, ships));
  }
});

test('ships that stop a transport and leave before the convoy is through count no win', () => {
  const c = there();
  c.act(0);
  c.settle([full(c), [A.crew, C.crew]], 2, false, 1);
  assert.deepEqual(
    c.state.fleet.map((s) => s.wins),
    c.state.fleet.map(() => undefined),
  );
});

test('with none stopped it flies on, with the escort that is left, or for good', () => {
  for (const left of [
    [A.crew, 0],
    [0, 0],
  ]) {
    const c = there();
    c.act(0);
    c.settle([full(c).map(() => 0), left], 3, false);
    assert.deepEqual(
      c.state.places.map((p) => p.guards),
      left[0] ? [[[A.id]]] : [],
    );
  }
});
/** Win that fight, with this many transports stopped. */
const done = (c: Campaign, stopped: number) => {
  c.act(0);
  return c.settle([full(c), [0]], 2, true, stopped);
};

test("a mod's gifts for each transport and for all of them come as one", () => {
  const c = modded({ crew: 1, blueprints: 1 }, { crew: 5, blueprints: 1 }),
    had = c.state.crew,
    came = done(c, 2);
  assert.equal(c.state.crew - had, 7);
  assert.equal(new Set(came.blueprints).size, came.blueprints.length, 'none twice');
});

for (const stopped of [0, 1]) {
  test(`a convoy to hold, with ${stopped} transports stopped, is ${stopped ? 'yours' : 'not yours'}`, () => {
    const c = modded({ crew: 1 }, {}, { holds: true }),
      [p] = c.state.places;
    done(c, stopped);
    assert.equal(!!p.held, stopped > 0);
  });
}

test('computer crews stop some of the transports of a convoy', () => {
  let stopped = 0;
  for (let seed = 1; seed < 5; seed++) {
    const c = there([A.id]);
    c.state.seed = seed;
    c.act(0);
    stopped += flyBattle(game, c.battle!)[3] ?? 0;
  }
  assert.ok(stopped >= 4, `${stopped} of 12`);
});
