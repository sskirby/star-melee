// What the player reads of a convoy (src/campaign/campaign-words.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { headingText, hexInfo, holdText, optionText, outcomeText } from '../../../src/campaign/campaign-words.ts';
import { hexDistance, hexesOf } from '../../../src/maths/hex.ts';
import { there, beside, stoppedConvoy, modded } from './convoy.set-up.ts';
import { campaignRules } from '../../../src/config/campaign-rules.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { Fight } from '../../../src/sim/fight.ts';
import { damageTransport } from '../../../src/sim/missions/convoy.ts';
import { readJson } from '../../support/helpers.ts';
import { until } from '../sim/arena.ts';
import { battle } from '../sim/missions/convoy.set-up.ts';
import { arkAt } from './ark.set-up.ts';
import { endBattle } from './battle-end.set-up.ts';

const loaded = loadConfig(readJson),
  { ships } = loaded,
  campaign = campaignRules(loaded);
const kind = campaign.places.find((p) => p.id === 'convoy')!;
const ship = (id: string) => ships.find((s) => s.id === id);
const stop = (w: Fight) => damageTransport(w, w.transports[0], 1e6);

test("a convoy that is headed for the hex where the ark is, or was, isn't said to look for it", () => {
  const c = there(),
    [p] = c.state.places,
    goal = hexesOf(c.rules.map).find((h) => hexDistance(h, p) === 4)!;
  p.goal = { ...goal };
  arkAt(c, goal);
  assert.match(headingText(c, p), /^where the ark is, /);
  arkAt(c, beside(c, goal));
  c.state.trail = { ...goal };
  assert.match(headingText(c, p), /^(empty|unexplored) space, /);
});

test('the text over the fight counts them, until it is over', () => {
  const w = battle();
  assert.equal(holdText(w), '3 transports to stop');
  until(w, () => w.transports.length > 0);
  stop(w);
  assert.equal(holdText(w), '2 to stop, 1 stopped');
  until(w, () => w.convoys[0].away === 1, 120);
  assert.equal(holdText(w), '1 to stop, 1 stopped, 1 got away');
  until(w, () => w.held, 120);
  assert.equal(holdText(w), '');
});
const { transports } = kind.options[0].guards!.convoy!;

/** A convoy that the ark sees from 3 rows away. */
function fromAfar() {
  const c = there(),
    [p] = c.state.places;
  arkAt(c, { row: (p.row + 3) % c.rules.map.height, col: p.col });
  c.uncover(p);
  return { c, p };
}
/** All that the panel says of it. */
function panelOf({ c, p }: ReturnType<typeof fromAfar>): string {
  const { text, facts } = hexInfo(c, p, ship);
  return [text, ...facts.flat()].join(' ');
}

test('the player reads that the transports are unarmed, and have to be stopped by their engines', () => {
  const said = panelOf(fromAfar());
  assert.match(said, /3 unarmed transports.*shoot out the engines/);
});

test('from afar the player does not read what the transports carry', () => {
  assert.doesNotMatch(panelOf(fromAfar()), /prisoner|12 crew|\bace\b/);
});

test('the choice to fight a convoy says what each transport and all of them bring, and the escort', () => {
  const { c, p } = fromAfar();
  assert.equal(
    optionText(c, p, kind.options[0], 0),
    '12 crew for each of the 3 transports that you stop and an ace pilot if you stop them all, escorted by 2 ships',
  );
});

test('a convoy whose transports bring nothing by themselves says what all of them bring', () => {
  const c = modded({}, { aces: 1 }),
    [p] = c.state.places;
  assert.equal(optionText(c, p, c.kindOf(p).options[0], 0), 'an ace pilot if you stop them all, escorted by 1 ship');
});

test('the player hears which ship has an ace now that every transport was stopped', () => {
  const { c, came } = stoppedConvoy(transports),
    ace = c.state.fleet.find((s) => s.name)!,
    says = outcomeText(came, ship, campaign.quests.list);
  assert.ok(says.includes(`The ${ship(ace.id)!.name} is an ace now: ${ace.name}.`), says);
});

test('the player hears of an ace pilot who finds no ship without one', () => {
  const c = there();
  for (const s of c.state.fleet) s.name = 'Ace';
  c.act(0);
  const came = endBattle(c, { theirs: [0, 0], flew: 2, held: true, stopped: transports }),
    says = outcomeText(came, ship, campaign.quests.list);
  assert.ok(says.endsWith('An ace pilot was aboard, but you have no ship without one.'), says);
});
