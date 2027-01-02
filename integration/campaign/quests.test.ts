// The quests of a campaign as its map tells them.
// In the real game (integration/support/campaign-game.ts). Its rules: unit/src/campaign/. Drawing, layout and clicks: e2e/campaign/campaign.*.spec.ts.
import { flyerInWords } from '../../src/match/flyers.ts';
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { outcomeText } from '../../src/campaign/campaign-words.ts';
import { fightHeadline } from '../../src/campaign/fight-words.ts';
import { hexDistance, sameHex } from '../../src/maths/hex.ts';
import { takeOn, couldBe, lookAt, oddityOf, stepOf, walkAway } from '../../src/campaign/quests.ts';
import type { Campaign, Outcome } from '../../src/campaign/campaign.ts';
import { keptCampaignNews } from '../../src/campaign/ui/campaign-news.ts';
import type { BareGame } from '../support/bare-game.ts';
import { arkAt, campaign, haveMoved, lose, onScreen, seeOnly, timesSaid } from '../support/campaign-game.ts';
import { arkBeside } from '../../unit/src/campaign/ark.set-up.ts';
import { endFight, WON, LOST, DRAWN } from '../../unit/src/campaign/fight-result.set-up.ts';
import { placeOf } from '../../unit/src/campaign/state.set-up.ts';
import { shipNumber } from '../../src/sim/world/seats.ts';
import { canMove, moveArk } from '../../src/campaign/ark-moves.ts';
import { patrolThatCaught } from '../../src/campaign/fight-cause.ts';
import { nothing } from '../../src/campaign/outcome.ts';
import type { QuestState } from '../../src/campaign/quest-state.ts';

/** At a call for this quest, which the ark has not answered. `emptyAround`: with no terrain, which would be told too. */
async function atCall(
  quest: { id: string; ship?: string; target?: { row: number; col: number } },
  { emptyAround = false } = {},
) {
  const { p, c } = await campaign(),
    call = arkAt(p, c, 'call');
  if (emptyAround) c.state.terrain = [];
  call.quest = quest;
  p.game.render();
  return { p, c, call };
}
/** The smuggler's cargo is aboard. */
async function smuggling() {
  const s = await atCall({ id: 'smugglers-run' });
  s.p.press('Space');
  const [q] = s.c.state.quests!;
  return { ...s, q };
}
/** The ark has brought the cargo to the buyer. */
async function atTheBuyer() {
  const s = await smuggling(),
    { p, c, q } = s;
  p.game.campaign.pointAt(q.at);
  arkBeside(c, q.at).state.acted = false;
  p.game.render();
  p.press('Space');
  return s;
}
/** At the buyer in the last turn that the quest has. */
async function lastTurnAtTheBuyer() {
  const s = await atTheBuyer();
  s.c.state.turn = s.q.until;
  s.p.game.render();
  return s;
}

test('the panel tells what a call asks and how long there is, to a screen reader too', async () => {
  const { p } = await atCall({ id: 'smugglers-run' });
  p.assertSays('hex-info', "Smuggler's run", 'Take this across for me', 'Time5 turns');
  p.assertSays('announcer', 'Time: 5 turns');
});

test('Space takes a quest on', async () => {
  const { p } = await smuggling();
  p.assertSays('announcer', "Smuggler's run: taken on.");
});

test('the list of quests says what to do next, and how long is left', async () => {
  const { p } = await smuggling();
  p.assertSays('quests', "Your quests, 1 of 2Smuggler's run5 turns leftBring the cargo across");
});

test('once a quest is taken on, the ark can go on', async () => {
  const { p, c } = await smuggling();
  haveMoved(p, c);
  assert.equal(p.text('map-end'), 'End turn (Enter)');
});

test('the hex that a quest leads to says what to do there', async () => {
  const { p, q } = await smuggling();
  p.game.campaign.pointAt(q.at);
  p.assertStarts('hex-info', "Smuggler's runBring the cargo across");
});

test('where a quest ends, the panel says in which ways, to a screen reader too', async () => {
  const { p } = await atTheBuyer();
  p.assertSays('hex-info', 'Hand it overThe buyer pays in metal.Open it');
  p.assertSays('announcer', 'Hand it over: The buyer pays in metal. Open it: ');
});

test('the list of quests warns of the last turn', async () => {
  const { p } = await lastTurnAtTheBuyer();
  p.assertSays('quests', 'Last turn');
});

test('handing the cargo over pays, and ends the quest', async () => {
  const { p, c } = await lastTurnAtTheBuyer(),
    { metal } = c.state;
  p.press('Space');
  assert.deepEqual([c.state.metal, c.state.quests], [metal + 80, []]);
});

test('the news tells what came of a quest, and the list of quests is gone', async () => {
  const { p } = await lastTurnAtTheBuyer();
  p.press('Space');
  assert.equal(p.text('map-news'), "Smuggler's run: done. You got 80 metal.");
  assert.ok(!onScreen(p, 'quests'));
});

/** The egg has been taken, and the Kraken that comes for it is all there is on the map, beside a black hole that hides it. */
async function krakenComing() {
  const { p, c } = await campaign(),
    call = arkAt(p, c, 'call');
  c.state.places = [call];
  Object.assign(c.state, { alarm: 0, noticed: [] });
  c.state.terrain = [
    { kind: 'black-hole', hexes: [{ row: call.row, col: call.col > 6 ? call.col - 5 : call.col + 5 }] },
  ];
  call.quest = { id: 'egg', ship: 'hive_kraken' };
  p.game.render();
  p.press('Space');
  const [kraken] = c.state.places;
  return { p, c, kraken };
}
/** The Kraken is beside the ark. `away` is the campaign as it is, to put back. */
async function krakenBeside() {
  const s = await krakenComing(),
    { c, kraken } = s;
  Object.assign(kraken, { row: c.state.ark.row, col: c.state.ark.col + 1 });
  return { ...s, at: { row: kraken.row, col: kraken.col }, away: structuredClone(c.state) };
}
/** It has caught the ark, and the fight with it is on. */
async function fightingTheKraken() {
  const s = await krakenBeside();
  s.p.game.campaign.onMap((x) => x.endTurn());
  s.p.press('Space');
  return s;
}

test('the news names the Kraken that comes for the egg', async () => {
  const { p, kraken } = await krakenComing();
  assert.equal(p.text('map-news'), `The egg: taken on. The ${kraken.name} is after the ark!`);
});

test('the panel says where the Kraken is headed', async () => {
  const { p, kraken } = await krakenComing();
  p.game.campaign.pointAt(kraken);
  p.assertStarts('hex-info', kraken.name);
  p.assertSays('hex-info', kraken.name, 'Headed forthe ark, 2 turns away');
});

test('the ark can go for a Kraken that it sees, and that needs no words', async () => {
  const { c, at } = await krakenBeside();
  assert.equal(moveArk(c, at), true);
});

test('a Kraken that the ark runs into unseen has its name in the news', async () => {
  const { p, c, kraken, at } = await krakenBeside();
  c.state.seen = [];
  const words = outcomeText(moveArk(c, at) as Outcome, (id) => p.game.shipById(id), c.rules.quests.list);
  assert.ok(words.includes(`The ${kraken.name} is in the ark's way!`), words);
});

test('a Kraken that catches the ark has its name in the news', async () => {
  const { p, kraken } = await krakenBeside();
  p.game.campaign.onMap((x) => x.endTurn());
  assert.equal(p.text('map-news'), `The ${kraken.name} has caught the ark!`);
});

test('the fight with a Kraken calls it by its name', async () => {
  const { p, kraken } = await fightingTheKraken();
  assert.deepEqual(
    p.game.world!.ships.map((_, i) => flyerInWords(p.game, shipNumber(i))),
    ['You', 'Wing 2', 'Wing 3', kraken.name],
  );
});

test('the result of a fight with a Kraken lists its side by its name, not as the Dominion', async () => {
  const { p, kraken } = await fightingTheKraken();
  lose(p, 3);
  p.assertSays('over', 'Your fleet', `The ${kraken.name}`);
  p.assertNeverSays('over', 'Dominion');
});

test('a Kraken that sets out later is told of as the turn begins', async () => {
  const { p, c, away } = await krakenBeside();
  Object.assign(c.state, structuredClone(away), { places: [], turn: away.turn + 1 });
  p.game.campaign.onMap((x) => x.endTurn());
  assert.match(p.text('map-news'), /^The \w+ Kraken is after the ark!$/);
});

/** The improbable cargo is aboard, and every fight has an odd rule. */
async function improbableCargo() {
  const s = await atCall({ id: 'improbable-cargo', ship: 'golden_longshot' }, { emptyAround: true });
  s.p.press('Space');
  const [cargo] = s.c.state.quests!;
  return { ...s, cargo };
}
/** The cargo only has to be held for one more turn. */
async function cargoHeld() {
  const s = await improbableCargo();
  s.cargo.keepUntil = s.c.state.turn + 1;
  s.p.game.render();
  return s;
}
/** A patrol has caught the ark that has the cargo. `rule` was the next fight's before it did. */
async function caughtWithCargo() {
  const s = await cargoHeld(),
    { p, c } = s;
  const patrol = placeOf(c, 'patrol'),
    { row, col } = c.state.ark,
    rule = oddityOf(c)!;
  c.state.places = [{ ...patrol, row, col: col + 1, goal: { row, col } }];
  p.game.campaign.onMap((x) => x.endTurn());
  return { ...s, patrol, row, col, rule };
}

test('a quest that brings an odd rule says which the next fight has', async () => {
  const { p, c } = await improbableCargo();
  p.assertSays('quests', '3 turns leftKeep the cargo aboard', `Next fight: ${oddityOf(c)!.name}.`);
});

test('a quest that is only to be kept leaves the hex of the call empty space', async () => {
  const { p } = await improbableCargo();
  p.assertStarts('hex-info', 'Empty space');
});

test('other quests say nothing of an odd rule', async () => {
  const { p, c } = await improbableCargo();
  c.state.quests!.push({ id: 'smugglers-run', step: 0, at: { row: 0, col: 0 }, until: 9 });
  p.game.render();
  assert.equal(timesSaid(p, 'quests', 'Next fight'), 1);
});

test('the last turn of a quest that only has to be held out is no reason to hurry', async () => {
  const { p } = await cargoHeld();
  p.assertSays('quests', '1 turn left');
  assert.ok(!p.html('id="quests"').includes('text-error'));
});

test('who is caught reads the odd rule before the fight', async () => {
  const { p, rule } = await caughtWithCargo();
  p.assertStarts('hex-info', 'Caught!');
  p.assertSays('hex-info', 'Caught!', `Odd rule${rule.name}. ${rule.text}`);
});

test('a screen reader hears the odd rule too', async () => {
  const { p, rule } = await caughtWithCargo();
  p.assertSays('announcer', `Odd rule: ${rule.name}.`);
});

/** The fight is over, and a turn later the cargo is still aboard when the ark runs into a patrol that nobody has seen. */
async function ranIntoAPatrol() {
  const s = await caughtWithCargo(),
    { p, c, cargo, patrol, row, col } = s;
  endFight(c, { theirs: [1] });
  Object.assign(c.state, {
    quests: [{ ...cargo, step: 0, keepUntil: c.state.turn + 2 }],
    seen: [],
    noticed: [],
    moved: 0,
    acted: false,
    ark: { row, col },
    places: [{ ...patrol, row, col: col + 1 }],
  });
  p.game.campaign.onMap((x) => moveArk(x, { row, col: col + 1 }));
  return s;
}

test('who runs into ships unseen reads the odd rule too', async () => {
  const { p, c } = await ranIntoAPatrol();
  assert.ok(c.state.fight && !patrolThatCaught(c));
  p.assertStarts('hex-info', 'Patrol');
  p.assertSays('hex-info', 'Patrol', `Odd rule${oddityOf(c)!.name}`);
});

/** At the call for the tournament. */
const tournamentCall = () => atCall({ id: 'tournament' }, { emptyAround: true });
/** The tournament has been taken on, and waits to be entered. */
async function tournamentTaken() {
  const s = await tournamentCall();
  s.p.press('Space');
  const [q] = s.c.state.quests!;
  return { ...s, q };
}
/** The fee is paid: the first duel is next. */
async function enteredTournament() {
  const s = await tournamentTaken();
  s.c.state.metal = 20;
  s.p.game.render();
  s.p.press('Space');
  return s;
}
/** The first duel is won, and left the ship with 3 of its crew. */
async function secondRound() {
  const s = await enteredTournament(),
    { p, c, q } = s;
  assert.equal(c.fightFor(q), true);
  p.game.campaign.news = endFight(c, { ours: [3], theirs: [0], flew: 1 });
  p.game.render();
  return s;
}
/** As above, with no other ship left, and a patrol where the next duel is. `raider` and `brawler` are those that were left, and `places` what was on the map. */
async function onlyTheShipInIt() {
  const s = await secondRound(),
    { p, c, q } = s;
  const [raider, brawler] = c.state.fleet,
    patrol = { ...placeOf(c, 'patrol'), row: q.at.row, col: q.at.col },
    places = c.state.places;
  Object.assign(c.state, { fleet: [], places: [...places, patrol], acted: false });
  p.game.render();
  return { ...s, raider, brawler, places };
}
/** The second duel is on, with the fleet back and the ship in the tournament called Plan B. */
async function duellingPlanB() {
  const s = await onlyTheShipInIt(),
    { p, c, q, raider, brawler, places } = s;
  c.state.fleet = [raider, brawler];
  c.state.places = places;
  Object.assign(q.entered!, { name: 'Plan B' });
  c.fightFor(q);
  p.game.render();
  return s;
}

test('the panel does not tell what the prize of the tournament is', async () => {
  const { p } = await tournamentCall();
  assert.doesNotMatch(p.text('hex-info'), /rare|part|ark/i);
});

test('without a ship, the panel says so before anybody pays for the tournament', async () => {
  const { p, c } = await tournamentTaken();
  c.state.fleet = [];
  p.game.render();
  p.assertSays('map-panel', 'You have no ships to fight with');
});

test('without the metal to enter the tournament, the panel says how much it takes', async () => {
  const { p, c } = await tournamentTaken();
  c.state.metal = 3;
  p.game.render();
  p.assertSays('map-panel', 'You need 15 metal for this.');
});

/** What a button says, without its key. */
const withoutKey = (p: BareGame, id: string) => p.text(id).replace(/ ?\(Space\)/, '');

test('the button says what it costs to enter the tournament', async () => {
  const { p, c } = await tournamentTaken();
  c.state.metal = 20;
  p.game.render();
  assert.equal(withoutKey(p, 'map-quest-tournament'), 'Enter the tournament (15 metal)');
});

test('a tournament that is free to enter says no price', async () => {
  const { p, c, q } = await tournamentTaken();
  c.state.metal = 20;
  stepOf(c, q).give!.metal = 0;
  p.game.render();
  assert.equal(withoutKey(p, 'map-quest-tournament'), 'Enter the tournament');
});

test('once the tournament is entered, the panel says which round is up, and with which ship', async () => {
  const { p } = await enteredTournament();
  p.assertSays('hex-info', 'Round1 of 3You enterthe Iron Swarm, 8 of 8 crew');
});

test('before the first duel there is no walking away', async () => {
  const { p } = await enteredTournament();
  p.assertNeverSays('map-panel', 'Walk away');
});

test('between two rounds the panel tells how the ship is, and so does the list of quests', async () => {
  const { p } = await secondRound();
  p.assertSays('hex-info', 'Round2 of 3Your shipthe Iron Swarm, 3 of 8 crew');
  p.assertSays('quests', 'Round 2 of 3 is next, for the Iron Swarm, 3 of 8 crew.');
});

test('between two rounds the player may walk away with the ship', async () => {
  const { p } = await secondRound();
  p.assertSays('map-leave-tournament', 'Walk away with your ship');
});

test('the news tells how many rounds of the tournament are won', async () => {
  const { c, q } = await secondRound();
  const words = outcomeText(
    { ...nothing(), quests: [{ id: q.id, how: 'next', rounds: { won: 1, of: 3 } }] },
    () => undefined,
    c.rules.quests.list,
  );
  assert.ok(words.includes('The tournament: round 1 of 3 is won.'), words);
});

test('a duel of the tournament leaves the rest of the fleet as it was', async () => {
  const { c } = await secondRound();
  assert.equal(fightHeadline(c, WON).sub, '3 ships left.');
});

test('a ship that is in the tournament counts, with no other left', async () => {
  const { p } = await onlyTheShipInIt();
  assert.doesNotMatch(p.text('map-panel'), /no ships/i);
  p.assertSays('fleet', 'No others. Build some.');
});

test('a duel lost with no other ship makes the ark fall back', async () => {
  const { c } = await onlyTheShipInIt();
  assert.equal(fightHeadline(c, LOST).sub, 'The ark falls back.');
  assert.deepEqual(fightHeadline(c, DRAWN), { title: 'Nobody is left', sub: 'The ark falls back.' });
});

/** What the menu says of a campaign that is kept. */
const menuSays = (kept: Campaign) => keptCampaignNews({ campaign: { kept } } as Parameters<typeof keptCampaignNews>[0]);

test('the menu counts the ship that is in the tournament', async () => {
  const { c } = await onlyTheShipInIt();
  const news = menuSays(c);
  assert.ok(news.startsWith('Turn 1. 1 ship,'), news);
});

test('during a duel of the tournament the panel tells the ship by its name', async () => {
  const { p } = await duellingPlanB();
  p.assertSays('hex-info', 'Your shipPlan B, the Iron Swarm, 3 of 8 crew');
});

test('walking away brings the ship back, and a captain who waited for one gets it at once', async () => {
  const { p, c, q } = await duellingPlanB();
  p.game.campaign.news = endFight(c, { ours: [2], theirs: [0], flew: 1 });
  delete q.entered!.name;
  for (const f of c.state.fleet) f.name = 'Taken';
  c.state.waiting = [{ name: 'Last Word', wins: 5 }];
  p.game.campaign.onMap((x) => walkAway(x, x.state.quests![0]));
  p.assertSays(
    'map-news',
    'The tournament: you walked away. The Iron Swarm is back. Last Word flies the Iron Swarm now.',
  );
});

type Hex = { row: number; col: number };
/** Whether a reading here could say different things for the hexes that the signal could come from. */
const tells = (c: Campaign, h: Hex, signal = c.state.quests![0]) =>
  new Set(couldBe(c, signal).map((one) => hexDistance(one, h))).size > 1;
/** The ghost signal has been taken on, with its first reading. */
async function ghostSignal() {
  const s = await atCall({ id: 'ghost-signal' });
  s.p.press('Space');
  const [q] = s.c.state.quests!;
  return { ...s, q, n: couldBe(s.c, q).length, away: q.readings![0].away };
}
/** The ark has moved to where another reading would tell more, but would not settle it. */
async function movedForAnother() {
  const s = await ghostSignal(),
    { p, c, q } = s;
  c.state.places = [];
  c.state.noticed = [];
  const leaves = (h: Hex) => couldBe(c, q).filter((one) => hexDistance(one, h) === hexDistance(q.signal!, h)).length; // (more than one)
  q.signal = couldBe(c, q)[2];
  const to = c.hexes.find(
    (h) => canMove(c, h) && tells(c, h) && leaves(h) > 1 && !couldBe(c, q).some((one) => sameHex(one, h)),
  )!;
  p.game.campaign.onMap((x) => moveArk(x, to));
  p.game.render(); // (the panel follows the ark)
  return s;
}
/** A second reading has been taken there. */
async function secondReading() {
  const s = await movedForAnother();
  s.p.press('Space');
  return s;
}

test('the list of quests tells how many hexes a signal could come from after one reading', async () => {
  const { p, n } = await ghostSignal();
  p.assertSays('quests', `1 reading so far. It could come from ${n} hexes. All of them are as far from here`);
});

test('the panel tells the reading of the hex where it was taken, and offers no other there', async () => {
  const { p, away } = await ghostSignal();
  p.assertSays('hex-info', `Signal${away} hexes away from here`);
  assert.ok(!p.buttons('map-panel').some((b) => b.includes('Take a reading')));
});

test('a hex that a signal could come from says so, and how many others could, to a screen reader too', async () => {
  const { p, c, q, n } = await ghostSignal();
  p.game.campaign.pointAt(lookAt(c, q));
  p.game.render();
  p.assertSays('hex-info', `Signalit could come from here, or from ${n - 1} other hexes`);
  p.assertSays('announcer', 'Signal: it could come from here');
});

test('where a reading would tell more, there is a button for one, and the list no longer says that all are as far', async () => {
  const { p } = await movedForAnother();
  assert.equal(withoutKey(p, 'map-read-ghost-signal'), 'Take a reading');
  p.assertNeverSays('quests', 'as far from here');
});

test('Space takes another reading of a signal', async () => {
  const { p, q } = await secondReading();
  assert.equal(q.readings!.length, 2);
  p.assertNeverSays('quests', 'as far from here'); // (not of the hex where it has just been told)
});

test('the news tells what a new reading says', async () => {
  const { p } = await secondReading();
  assert.match(
    p.text('map-news'),
    /Ghost signal: it is \d hexes? away, and could come from (only one hex|\d+ hexes)\./,
  );
});

/** A reading has been taken in every hex but the one that the signal comes from. */
function readEverywhereElse(c: Campaign, q: QuestState): void {
  q.readings = c.hexes.filter((h) => !sameHex(h, q.signal!)).map((h) => ({ ...h, away: hexDistance(h, q.signal!) }));
}

test('once the readings leave one hex, the panel says that the signal has to come from there', async () => {
  const { p, c, q } = await secondReading();
  readEverywhereElse(c, q);
  p.game.campaign.pointAt(q.signal!);
  p.game.render();
  p.assertSays('hex-info', 'Signalit has to come from here');
  p.assertSays('quests', 'It can only come from one hex now.');
});

/** The signal has been taken on, and the ark is at one end of a way through, where another reading would tell more. */
async function signalByAWayThrough() {
  const s = await ghostSignal(),
    { p, c, q } = s;
  Object.assign(c.state, { places: [], noticed: [] });
  const [here, there] = c.hexes.filter(
    (h) => tells(c, h) && !couldBe(c, q).some((one) => sameHex(one, h)) && !sameHex(h, c.state.flagship),
  );
  c.state.terrain = [{ kind: c.rules.terrain.find((t) => t.leads)!.id, hexes: [here, there] }];
  Object.assign(c.state, { ark: here, from: here, moved: 0, acted: false });
  for (const h of [here, there]) c.uncover(h);
  p.game.campaign.pointAt(here);
  p.game.render();
  return s;
}

test('beside a way through, Space goes through rather than take a reading', async () => {
  const { p } = await signalByAWayThrough();
  assert.deepEqual(p.buttons('map-panel').slice(0, 2), ['Go back through (Space)', 'Take a reading']);
});

test('while the ark is caught, the list of quests does not say where to read from', async () => {
  const { p, c } = await signalByAWayThrough();
  c.state.fight = 'flagship';
  p.game.render();
  p.assertSays('quests', 'reading so far');
  p.assertNeverSays('quests', 'as far from here');
});

/** Two signals have been taken on where the ark is, and the cursor is there. The second is made up for the test. */
async function twoSignals(t: TestContext) {
  const { p, c } = await campaign(),
    one = c.rules.quests.list.find((q) => q.id === 'ghost-signal')!;
  c.rules.quests.list.push({ ...one, id: 'second', name: 'Second signal' });
  t.after(() => void c.rules.quests.list.pop());
  Object.assign(c.state, { places: [], noticed: [], terrain: [] });
  for (const id of ['ghost-signal', 'second']) takeOn(c, { id }, c.state.ark);
  p.game.campaign.pointAt(c.state.ark);
  p.game.render();
  return { p, c };
}
/** A hex that the ark can move to, where a reading of each signal would tell more. */
const tellsOfBoth = (c: Campaign) =>
  c.hexes.find(
    (h) => canMove(c, h) && c.state.quests!.every((q) => !couldBe(c, q).some((a) => sameHex(a, h)) && tells(c, h, q)),
  )!;

test('the panel tells the readings of two signals apart', async (t) => {
  const { p } = await twoSignals(t);
  assert.match(
    p.text('hex-info'),
    /Signal ?Ghost signal: \d hexes away from here\. Second signal: \d hexes away from here/,
  );
});

test('each of two signals has a button to take its reading', async (t) => {
  const { p, c } = await twoSignals(t),
    to = tellsOfBoth(c);
  p.game.campaign.onMap((x) => moveArk(x, to));
  p.game.render();
  assert.deepEqual(p.buttons('map-panel').slice(0, 2), [
    'Take a reading: Ghost signal (Space)',
    'Take a reading: Second signal',
  ]);
});

/** At the call to lend a ship, against the guards of a planet. `mine` is the first ship of the fleet. */
async function freighterCall() {
  const { p, c } = await campaign(),
    call = arkAt(p, c, 'call'),
    planet = c.state.places.find((x) => c.kindOf(x).look === 'planet')!;
  c.state.terrain = []; // (what else is there would be told too)
  call.quest = { id: 'trojan-freighter', target: { row: planet.row, col: planet.col } };
  const [mine] = c.state.fleet;
  p.game.render();
  return { p, c, planet, mine };
}
/** Taken on, with only one ship left to lend. */
async function oneShipToLend() {
  const s = await freighterCall(),
    { p, c, mine } = s;
  p.press('Space');
  c.state.fleet = [mine];
  p.game.render();
  return s;
}
/** Taken on, with two. */
async function twoShipsToLend() {
  const s = await oneShipToLend();
  s.c.state.fleet.push({ id: 'chrome_raider', crew: 5 });
  s.p.game.render();
  return s;
}
/** A ship is away. */
async function shipLent() {
  const s = await twoShipsToLend();
  s.p.press('Space');
  return s;
}
/** A turn ends with nobody about who moves. */
function quietTurn(p: BareGame, c: Campaign): void {
  c.state.places = c.state.places.filter((x) => !c.kindOf(x).moves);
  p.game.campaign.onMap((x) => x.endTurn());
}
/** Three turns later. */
async function shipBack() {
  const s = await shipLent();
  for (let i = 0; i < 3; i++) quietTurn(s.p, s.c);
  return s;
}

test('the call to lend a ship says where the food goes', async () => {
  const { p, planet } = await freighterCall();
  p.assertSays('hex-info', `We carry food to ${planet.name}`);
});

test("the last ship can't be lent", async () => {
  const { p } = await oneShipToLend();
  p.assertSays('campaign', "You can't lend your last ship");
  p.assertNeverSays('campaign', 'Lend the');
});

test('with two ships, there is a button to lend one', async () => {
  const { p } = await twoShipsToLend();
  assert.equal(p.text('map-lend-iron_swarm'), 'Lend the Iron Swarm');
});

test('a ship that is away is not counted among those left', async () => {
  const { c } = await shipLent();
  assert.equal(fightHeadline(c, WON).sub, '1 ship left.');
});

test('the list of quests says which ship is away, and for how long', async () => {
  const { p } = await shipLent();
  p.assertSays('quests', 'Back in 3 turnsThe Chrome Raider is away.');
});

test('there is nothing to do at the call while the ship is away', async () => {
  const { p } = await shipLent();
  p.assertStarts('hex-info', 'Empty space');
});

test('a ship that was lent comes back, and the news says that those it was lent against are short of crew', async () => {
  const { p, planet } = await shipBack();
  p.assertSays(
    'map-news',
    `Trojan freighter: done. The Chrome Raider is back. Those who guard ${planet.name} are short of crew now.`,
  );
});

test('the panel of a planet says that its guards are short of crew', async () => {
  const { p, planet } = await shipBack();
  p.game.campaign.pointAt(planet);
  planet.visited = true;
  p.game.render();
  p.assertSays('hex-info', ' to beat, short of crew');
});

/** The Mire Leech is to be saved, and the ark has no ship of its own. */
async function borrowedWings() {
  const s = await atCall({ id: 'borrowed-wings', ship: 'mire_leech' });
  s.p.press('Space');
  s.c.state.fleet = [];
  s.p.game.render();
  return s;
}

test('the call for borrowed wings says which ship', async () => {
  const { p } = await atCall({ id: 'borrowed-wings', ship: 'mire_leech' });
  p.assertSays('hex-info', 'coming for our Mire Leech');
});

test('the fight of a quest is flown from the map, also without a ship of its own', async () => {
  const { p } = await borrowedWings();
  assert.equal(p.text('map-quest-borrowed-wings'), 'Fly it (Space)');
  p.press('Space');
  assert.equal(p.game.world!.ships[0].cfg.id, 'mire_leech');
});

test('losing the fight of a quest is told on its result', async () => {
  const { p } = await borrowedWings();
  p.press('Space');
  lose(p, 0);
  p.assertSays('over', 'Borrowed wings: The Mire Leech is gone.');
});

test('a quest whose fight nobody comes home from has failed, and the ark falls back', async () => {
  const { p, c } = await campaign(),
    call = arkAt(p, c, 'call'),
    ships = c.state.fleet.length;
  call.quest = { id: 'borrowed-wings', ship: 'mire_leech' };
  p.press('Space');
  p.press('Space');
  p.game.startsIn = 0;
  p.destroy(...p.game.world!.ships.keys());
  assert.equal(c.state.fleet.length, ships, 'the fleet was not in it');
  p.assertStarts('over', 'Nobody is leftThe ark falls back.');
});

/** The ship to win back is where a patrol is, and the ark is far off, with the cursor on that hex. */
async function oldFriendsAtAPatrol() {
  const { p, c } = await campaign(),
    patrol = arkAt(p, c, 'patrol');
  const quest = {
    id: 'old-friends',
    ship: 'mire_leech',
    step: 1,
    at: { row: patrol.row, col: patrol.col },
    until: 9,
    guards: ['iron_swarm'],
  };
  c.state.quests = [quest];
  c.state.ark = { row: 0, col: 0 };
  p.game.campaign.pointAt(quest.at);
  return { p, c, patrol, quest };
}
/** The ark is at that hex, and the patrol is still there. */
async function thereWithThePatrol() {
  const s = await oldFriendsAtAPatrol(),
    { p, c, quest } = s;
  c.state.seen = [];
  p.game.render();
  c.state.ark = quest.at;
  seeOnly(c, quest.at);
  p.game.render();
  return s;
}
/** The patrol is gone. */
async function thereAlone() {
  const s = await thereWithThePatrol(),
    { p, c, patrol, quest } = s;
  c.state.ark = { row: 0, col: 0 };
  c.state.places = c.state.places.filter((x) => x !== patrol);
  c.state.ark = quest.at;
  p.game.render();
  return s;
}

test('a patrol in sight at the hex of a quest is what the panel tells of', async () => {
  const { p } = await oldFriendsAtAPatrol();
  p.assertStarts('hex-info', 'Patrol');
});

test("ships that the player can't see are a secret: the panel tells of the quest", async () => {
  const { p, c } = await oldFriendsAtAPatrol();
  c.state.seen = [];
  p.game.render();
  p.assertStarts('hex-info', 'Old friends');
});

test('once the ark is there, the panel is about the quest first, and then about the patrol', async () => {
  const { p } = await thereWithThePatrol();
  p.assertStarts('hex-info', 'Old friends');
  assert.match(p.text('hex-info'), /Attack the patrol30 metal, \d ships? to beat/);
});

test('with the patrol gone, the ship can be won back', async () => {
  const { p } = await thereAlone();
  p.assertStarts('hex-info', 'Old friends');
  assert.equal(p.text('map-quest-old-friends'), 'Win it back (Space)');
});

test("without a ship, the panel says that a quest's fight takes one", async () => {
  const { p, c } = await thereAlone();
  c.state.fleet = [];
  p.game.render();
  p.assertSays('campaign', 'You have no ships to fight with');
});

test('what an unvisited call is about stays a secret', async () => {
  const { p, c } = await campaign(),
    call = arkAt(p, c, 'call');
  call.quest = { id: 'lifeboat' };
  call.visited = false;
  arkBeside(c, call);
  p.game.campaign.pointAt(call);
  p.assertNeverSays('hex-info', 'Lifeboat');
});

/** The last duel is next, with more ships in the fleet than the ark has docks. */
async function lastDuel() {
  const { p, c } = await campaign(),
    patrol = arkAt(p, c, 'patrol');
  c.state.places = c.state.places.filter((x) => x !== patrol);
  c.state.fleet = Array.from({ length: c.rules.ark.docks + 2 }, () => ({ id: 'iron_swarm', crew: 5 }));
  c.state.quests = [{ id: 'last-duel', ship: 'kharr_raptor', step: 1, at: { ...c.state.ark }, until: 9, guards: [] }];
  p.game.render();
  return { p, c };
}

test("docks don't keep a ship away: a fleet can have more ships than the ark has docks", async () => {
  const { p, c } = await lastDuel();
  p.assertSays('fleet', `Your fleet, ${c.rules.ark.docks + 2} ships, ${c.rules.ark.docks} docks`);
});

/** Whether the result is in the colour of a win. */
const inTheColourOfAWin = (p: BareGame) => p.html('id="over"').includes('--color-crew');

test('a duel that is won is won, even if both ships are gone', async () => {
  const { p, c } = await lastDuel();
  p.press('Space');
  lose(p, 0, 1);
  assert.deepEqual(p.game.world!.winners(), []);
  p.assertSays('over', 'Fight won');
  assert.ok(inTheColourOfAWin(p), 'in the colour of a win');
  assert.equal(c.state.quests![0].step, 2);
});

/** The last duel is on offer where the ark is, and its texts name the ship and a planet. */
async function namingQuest() {
  const { p, c } = await campaign(),
    call = arkAt(p, c, 'call'),
    planet = c.state.places.find((x) => c.kindOf(x).look === 'planet')!,
    card = c.rules.quests.list.find((q) => q.id === 'last-duel')!;
  c.state.terrain = []; // (what else is there would be told too)
  card.steps[1].fight!.name = 'Win the {ship} at {place}';
  card.steps[2].choose![0].name = 'Give the {ship} to {place}';
  card.failed = 'The {ship} has left {place}.';
  const q = {
    id: 'last-duel',
    ship: 'kharr_raptor',
    target: { row: planet.row, col: planet.col },
    step: 1,
    at: { row: call.row, col: call.col },
    until: c.state.turn,
    guards: [],
  };
  c.state.quests = [q];
  p.game.render();
  return { p, c, q, planet };
}
/** And its fight is done with: there is a choice to make. */
async function choiceToName() {
  const s = await namingQuest();
  s.q.step = 2;
  s.p.game.render();
  return s;
}

test("names stand in the button of a quest's fight", async () => {
  const { p, planet } = await namingQuest();
  assert.equal(p.text('map-quest-last-duel'), `Win the Kharr Raptor at ${planet.name} (Space)`);
});

test("names stand in the buttons of a quest's choice", async () => {
  const { p, planet } = await choiceToName();
  assert.equal(p.text('map-quest-last-duel-0'), `Give the Kharr Raptor to ${planet.name} (Space)`);
});

test('names stand in what the news says of a quest that has failed', async () => {
  const { p, planet } = await choiceToName();
  p.game.campaign.onMap((x) => x.endTurn());
  p.assertSays('map-news', `The last duel: The Kharr Raptor has left ${planet.name}.`);
});

test('with two quests already, a call says that the ark can take on no more', async () => {
  const { p, c } = await campaign(),
    call = arkAt(p, c, 'call'),
    quest = { step: 0, at: { row: 0, col: 0 }, until: 9 };
  call.quest = { id: 'lifeboat' };
  c.state.quests = [
    { ...quest, id: 'smugglers-run' },
    { ...quest, id: 'old-friends', ship: 'mire_leech' },
  ];
  haveMoved(p, c);
  p.assertSays('campaign', 'You have 2 quests already');
  assert.equal(p.text('map-end'), 'End turn (Enter)');
});

test('a call that is over says that nobody is calling any more', async () => {
  const { p, c } = await campaign(),
    call = arkAt(p, c, 'call');
  delete call.quest;
  haveMoved(p, c);
  p.assertSays('hex-info', 'Nobody is calling any more');
  assert.equal(p.text('map-end'), 'End turn (Enter)');
});
