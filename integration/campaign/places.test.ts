// What the map of a campaign tells of its places and of who flies about, and the options there: the panel, the words
// on the map, the news, and the probe that looks further.
// In the real game (integration/support/campaign-game.ts). Its rules: unit/src/campaign/. Drawing, layout and clicks: e2e/campaign/campaign.*.spec.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { BareGame } from '../support/bare-game.ts';
import { factOf, sureGuardsOf, optionText, outcomeText, placesWithFact } from '../../src/campaign/campaign-words.ts';
import { hexesOf, sameHex } from '../../src/maths/hex.ts';
import type { CampaignOption } from '../../src/config/campaign-types.ts';
import type { Campaign, Place } from '../../src/campaign/campaign.ts';
import { turnsOf } from '../../src/campaign/dominion.ts';
import {
  arkAt,
  assertNoScansOfTheFlagship,
  campaign,
  hasButton,
  lose,
  reopened,
  seeAll,
  seeOnly,
  timesSaid,
} from '../support/campaign-game.ts';
import { arkAt as arkOn } from '../../unit/src/campaign/ark.set-up.ts';
import { placeOf } from '../../unit/src/campaign/state.set-up.ts';
import { moveArk } from '../../src/campaign/ark-moves.ts';
import { builtOf } from '../../src/campaign/fleet.ts';
import { probesAboard } from '../../src/campaign/probes.ts';

/** The panel asks which way the probe goes. */
async function aiming() {
  const { p, c } = await campaign();
  p.game.campaign.aimProbe(true);
  return { p, c };
}
/** A probe has been sent, to the way that S picks. */
async function probeSent() {
  const { p, c } = await aiming();
  p.press('KeyS');
  p.press('Space');
  return { p, c };
}

test('the map offers to send a probe', async () => {
  const { p } = await campaign();
  assert.ok(p.buttons('map-panel').includes('Send a probe (2 left)'));
});

test('to send a probe, the panel says how it flies and asks which way', async () => {
  const { p } = await aiming();
  p.assertStarts('map-panel', 'Send a probeIt flies straight');
  p.assertSays('map-panel', '2 of 2 left. A new one takes 4 turns.');
  assert.deepEqual(p.buttons('map-panel'), ['Send it this way (Space)', 'Keep it (Esc)']);
});

test('a screen reader hears how a probe flies, and which way it goes', async () => {
  const { p } = await aiming(),
    heard = p.text('announcer');
  p.assertStarts('announcer', 'Send a probe. It flies straight');
  assert.ok(heard.endsWith(' It goes to the right.'), heard);
});

test('Enter sends no probe, and Esc keeps it', async () => {
  const { p, c } = await aiming(),
    { turn } = c.state;
  p.press('Enter');
  p.press('Escape');
  assert.deepEqual(
    [p.game.campaign.probing, p.game.state, c.state.turn, probesAboard(c).left],
    [false, 'between', turn, 2],
  );
});

test('Space sends the probe, and the ark stays where it is', async () => {
  const { p, c } = await campaign(),
    ark = { ...c.state.ark };
  p.game.campaign.aimProbe(true);
  p.press('KeyS');
  p.press('Space');
  assert.deepEqual([p.game.campaign.probing, probesAboard(c).left, c.state.ark], [false, 1, ark]);
});

test('the news tells what became of a probe, to a screen reader too', async () => {
  const { p } = await probeSent();
  p.assertStarts('map-news', 'The probe ');
  p.assertSays('announcer', 'The probe ');
});

test('leaving the map ends the aiming of a probe', async () => {
  const { p } = await probeSent();
  p.game.campaign.aimProbe(true);
  p.game.showMenu();
  p.press('Enter');
  assert.deepEqual([p.game.state, p.game.campaign.probing], ['between', false]);
});

test('with no probe left, the map offers to send none', async () => {
  const { p } = await campaign();
  p.game.campaign.run!.state.probes = { left: 0, next: 9 };
  p.game.render();
  assert.ok(!hasButton(p, 'Send a probe'));
});

/** A campaign that has just begun, and `read`, which puts the cursor on a hex and returns what the panel says of it. */
async function reading() {
  const { p, c } = await campaign();
  const read = (at: { row: number; col: number }) => {
    p.game.campaign.pointAt(at);
    return p.text('hex-info');
  };
  return { p, c, read };
}

test('the panel says of a signal only that something is there', async () => {
  const { p, c, read } = await reading();
  read(c.state.places.find((x) => c.isNoticed(x) && !c.isSeen(x))!);
  p.assertStarts('hex-info', 'A signal');
});

/** A hex with nothing in it that the player knows of. */
const unseenEmptyHex = (c: Campaign) =>
  hexesOf(c.rules.map).find((h) => !c.isSeen(h) && !c.placeAt(h) && h.col !== c.state.flagship.col)!;

test('a hex that nobody has seen is unexplored', async () => {
  const { p, c, read } = await reading();
  read(unseenEmptyHex(c));
  p.assertStarts('hex-info', 'Unexplored');
});

test("the panel tells the flagship's crew, and how much it is weakened", async () => {
  const { p, c, read } = await reading(),
    text = read(c.state.flagship);
  p.assertStarts('hex-info', 'The flagship');
  p.assertSays('hex-info', 'Crew', 'Weakened by0 of ');
  assert.match(text, /Crew\d+/);
  assert.match(text, /by0 of \d worlds/);
});

test('a place that has not been noticed is unexplored like any empty hex', async () => {
  const { p, c, read } = await reading(),
    hidden = c.state.places.find((x) => !c.isNoticed(x));
  assert.ok(hidden, 'there is one');
  read(hidden);
  p.assertStarts('hex-info', 'Unexplored');
});

test('once the ark is at a planet, the panel tells its name and who is in the way', async () => {
  const { p, c, read } = await reading();
  read(c.state.flagship);
  const planet = arkAt(p, c, 'planet');
  p.assertStarts('hex-info', planet.name);
  p.assertSays('hex-info', planet.name, 'to beat');
  assert.equal(p.all('data-tip-ship').length, planet.guards[0].length + c.state.fleet.length);
});

/** The words that would tell what a place gives. */
const GIVES = /\d+ (metal|crew|blueprint)|fifth|Then every turn/;
/** Every hex of the map has been seen, and the ark has been nowhere. */
async function allSeen() {
  const { p, c } = await campaign();
  seeAll(c);
  return { p, c };
}
/** The ark has been to the wrecks, and gone back. */
async function beenToTheWrecks() {
  const { p, c } = await allSeen();
  const wreck = c.state.places.find((x) => c.kindOf(x).look === 'wrecks')!,
    before = { row: wreck.row, col: wreck.col ? wreck.col - 1 : 1 };
  arkOn(c, before);
  p.game.campaign.onMap((x) => moveArk(x, wreck));
  p.game.campaign.onMap((x) => moveArk(x, before));
  return { p, c, wreck };
}

test('only a danger is written over a place that the ark has not been to, so that a click elsewhere is one on the hex behind', async () => {
  const { c } = await allSeen();
  assert.deepEqual(
    placesWithFact(c),
    c.state.places.filter(
      (x) => sureGuardsOf(c, x).length && !['rival', 'vault'].includes(x.kind) /* which are no danger */,
    ),
  );
});

test('the panel does not tell what a place gives before the ark has been there', async () => {
  const { p, c } = await allSeen();
  for (const place of c.state.places) {
    p.game.campaign.pointAt(place);
    p.assertStarts('hex-info', place.name);
    assert.doesNotMatch(p.text('hex-info'), GIVES, place.kind);
  }
});

test('nor do the words over a place', async () => {
  const { c } = await allSeen();
  for (const place of c.state.places) assert.doesNotMatch(factOf(c, place)?.text ?? '', GIVES, place.kind);
});

/** How many ships the panel of the hex shows. */
const shipCardsInPanel = (p: BareGame) => [...p.html('id="hex-info"').matchAll(/data-tip-ship/g)].length;

test('the panel does show who is in the way at a place', async () => {
  const { p, c } = await allSeen();
  for (const place of c.state.places) {
    p.game.campaign.pointAt(place);
    assert.equal(shipCardsInPanel(p), sureGuardsOf(c, place).length, place.name);
  }
});

test('once the ark has been at a place, the panel and the map tell what it gives', async () => {
  const { p, c, wreck } = await beenToTheWrecks();
  p.game.campaign.pointAt(wreck);
  p.assertSays('hex-info', '15 metal and 10 crew');
  assert.equal(factOf(c, wreck)!.text, '15 metal');
});

test('which places the ark has been to is kept with the campaign', async () => {
  const { wreck } = await beenToTheWrecks();
  const again = await reopened(),
    kept = again.game.campaign.kept!;
  assert.deepEqual(
    kept.state.places.filter((x) => kept.isKnown(x)).map((x) => x.name),
    [wreck.name],
  );
});

/** At a station that the ark has been to, with its guards gone. */
async function atAVisitedStation() {
  const { p, c } = await campaign(),
    station = arkAt(p, c, 'station');
  station.guards = [[]];
  station.visited = true;
  p.game.render();
  return { p, c };
}

test('what a station gives, once the ark has been there', async () => {
  const { p } = await atAVisitedStation();
  p.assertSays('campaign', 'an improvement of a blueprint');
});

test('the panel counts no scans for the flagship itself, which can not be scanned', async () => {
  const { p, c } = await atAVisitedStation();
  p.game.campaign.pointAt(c.state.flagship);
  assertNoScansOfTheFlagship(p, c);
});

/** Every hex has been seen. `headed` puts the cursor on a place and returns what the panel says of it. */
async function patrolsInSight() {
  const { p, c } = await campaign(),
    mine = placeOf(c, 'mine'),
    [patrol, other] = c.patrols;
  seeAll(c);
  const headed = (at: Place) => {
    p.game.campaign.pointAt(at);
    return p.text('hex-info');
  };
  return { p, c, mine, patrol, other, headed };
}
/** A mine of the ark's that the second patrol raids, `n` turns away. */
async function raided() {
  const s = await patrolsInSight(),
    { c, mine, other } = s;
  Object.assign(mine, { ours: true, guards: [[]] });
  Object.assign(other, { raid: true, goal: { row: mine.row, col: mine.col } });
  return { ...s, n: turnsOf(c, other) };
}

test('the panel says that ships are headed for empty space and when they get there, to a screen reader too', async () => {
  const { p, patrol, headed } = await patrolsInSight();
  assert.match(headed(patrol), /Headed forempty space, \d+ turns? away/);
  assert.match(p.text('announcer'), /Headed for empty space, \d+ turns? away\./);
});

test('a goal that nobody has seen is unexplored space', async () => {
  const { p, c, patrol, headed } = await patrolsInSight();
  seeOnly(c, patrol);
  headed(patrol);
  p.assertSays('hex-info', 'Headed forunexplored space');
});

test('a goal that is a place is told by its name', async () => {
  const { p, mine, patrol, headed } = await patrolsInSight();
  Object.assign(mine, { row: patrol.goal!.row, col: patrol.goal!.col });
  headed(patrol);
  p.assertSays('hex-info', `Headed for${mine.name}, `);
});

test('ships that are at a goal now are not told of as a place, as they go on', async () => {
  const { p, patrol, other, headed } = await patrolsInSight();
  Object.assign(other, patrol.goal);
  headed(patrol);
  p.assertSays('hex-info', 'Headed forempty space');
});

test('the panel says when ships are headed for the ark', async () => {
  const { c, patrol, headed } = await patrolsInSight();
  patrol.goal = { ...c.state.ark };
  assert.match(headed(patrol), /Headed forthe ark, \d+ turns? away/);
});

test('the panel says when ships go where they last saw the ark', async () => {
  const { p, c, patrol, headed } = await patrolsInSight();
  const at = patrol.goal!;
  c.state.trail = patrol.goal = at;
  headed(patrol);
  p.assertSays('hex-info', 'Headed forwhere it last saw the ark');
});

test('raiders say which place they come for, and when they get there', async () => {
  const { p, mine, other, headed, n } = await raided();
  headed(other);
  p.assertSays('hex-info', `${mine.name}, ${n} turn`);
});

test('a place that raiders come for says when they get there', async () => {
  const { p, c, mine, headed, n } = await raided();
  headed(mine);
  p.assertSays('hex-info', `raiders get here in ${n} turn`);
  assert.match(factOf(c, mine)!.text, /^Raid in \d+$/);
});

test('raiders say the place that they come for also with the ark there', async () => {
  const { p, c, mine, other, headed, n } = await raided();
  arkOn(c, mine);
  headed(other);
  p.assertSays('hex-info', `${mine.name}, ${n} turn`);
});

test('nobody knows of raiders out of sight', async () => {
  const { p, c, mine, headed } = await raided();
  seeOnly(c, mine);
  headed(mine);
  p.assertSays('hex-info', 'Yours.');
});

/** What the news says of a turn that came to this, where no ship or quest is in it. */
const turnNews = (outcome: Parameters<typeof outcomeText>[0]) => outcomeText(outcome, () => undefined, []);

test('the news of a turn tells what the Dominion took back, and who is on the way', () => {
  assert.equal(
    turnNews({ taken: ['Rime', 'Iron Shoal'], raids: [{ place: 'Pyros', turns: 1 }], caught: false }),
    'The Dominion took Rime and Iron Shoal back. Raiders are headed for Pyros: 1 turn away.',
  );
});

test('a turn in which nothing happened has no news', () => {
  assert.equal(turnNews({ taken: [], raids: [], caught: false }), '');
});

/** A campaign that has every rare place there is. */
const withRare = () => campaign(undefined, 99);

/** The refugees are in sight, and the ark is elsewhere. */
async function refugeesInSight() {
  const { p, c } = await withRare();
  const fleet = c.state.places.find((x) => c.kindOf(x).look === 'refugees')!;
  c.uncover(fleet);
  p.game.campaign.pointAt(fleet);
  return { p, c };
}
/** The ark is among them. */
async function amongRefugees() {
  const s = await refugeesInSight();
  arkAt(s.p, s.c, 'refugees');
  return s;
}
/** They have been taken in. `crew` is what the ark had before. */
async function refugeesAboard() {
  const s = await amongRefugees(),
    { crew } = s.c.state;
  s.p.press('Space');
  return { ...s, crew };
}
/** A turn later, with the cursor two hexes off. */
async function slowedDown() {
  const s = await refugeesAboard(),
    { p, c } = s;
  p.press('Enter');
  const { row, col } = c.state.ark,
    far = hexesOf(c.rules.map).find((h) => h.row === row && Math.abs(h.col - col) === 2)!;
  p.game.campaign.pointAt(far);
  return s;
}

test('from afar, a refugee fleet does not tell who they are or what they bring', async () => {
  const { p } = await refugeesInSight();
  p.assertSays('map-panel', 'with all their lights on. Who are they?');
  p.assertNeverSays('hex-info', '40 crew');
});

test('among the refugees, the panel says what each choice brings', async () => {
  const { p } = await amongRefugees();
  p.assertSays(
    'hex-info',
    'Take them in40 crew, but the ark goes only 1 hex a turn for 3 turnsWish them lucka look at everything within 3 hexes',
  );
});

test('taking the refugees in brings their crew, and slows the ark', async () => {
  const { p, c, crew } = await refugeesAboard();
  assert.equal(c.state.crew, crew + 40);
  assert.equal(p.text('map-news'), 'You got 40 crew. The ark goes only 1 hex a turn for 3 turns.');
});

test('a slowed ark says how far it can go, and for how long it is slow', async () => {
  const { p } = await slowedDown();
  p.assertSays(
    'map-panel',
    'Too far for this turn: the ark can go 1 more hex. It is slowed down for this turn and 2 more.',
  );
});

test('in its last slow turn, the ark says so', async () => {
  const { p, c } = await slowedDown();
  c.state.slowed!.until = c.state.turn;
  p.game.render();
  p.assertSays('map-panel', 'It is slowed down for this turn.');
});

/** At a listening post. */
async function atAPost() {
  const { p, c } = await withRare(),
    post = arkAt(p, c, 'listeningPost');
  return { p, c, post };
}
/** The duel for the place under the ark has just begun. */
function duel(p: BareGame): void {
  p.press('Space');
  p.game.startsIn = 0;
}
/** The duel for it has been won. */
async function postWon() {
  const s = await atAPost();
  duel(s.p);
  lose(s.p, 1);
  return s;
}
/** Back on the map, at the post that the ark now holds. */
async function postHeld() {
  const s = await postWon();
  s.p.press('Enter');
  s.p.game.campaign.mapCursor = null;
  s.p.game.render();
  return s;
}

test('the panel tells what a listening post gives, and that it is fought for in a duel', async () => {
  const { p } = await atAPost();
  p.assertSays(
    'hex-info',
    'Take the posta look at everything within 3 hexes, 1 ship to beatA duelOnly the first ship of your fleet flies.Once it is yoursit hears every ship of the Dominion on the move',
  );
});

test('only the first ship of the fleet fights for a listening post, without help from the ark', async () => {
  const { p, c } = await atAPost();
  p.press('Space');
  assert.deepEqual([c.fight!.teamFleets[0].length, p.game.setup!.help], [1, undefined]);
});

test('winning a listening post holds it, uncovers what lies around it and leaves the rest of the fleet', async () => {
  const { p, c, post } = await postWon();
  p.assertSays('fight-news', 'What lies around here is on the map now.');
  assert.ok(post.ours);
  assert.equal(c.state.fleet.length, 3);
});

test('a post that the ark holds says what it hears', async () => {
  const { p, post } = await postHeld();
  p.assertSays('hex-info', post.name);
  p.assertSays('hex-info', 'Yours.It hearsevery ship of the Dominion on the move: a ? on the map.');
});

test('against more than one ship there is no duel, once raiders took a post back', async () => {
  const { p, post } = await postHeld();
  Object.assign(post, { ours: false, guards: [['iron_swarm', 'iron_swarm']] });
  p.game.render();
  p.assertNeverSays('hex-info', 'A duel');
});

test('a duel for a place that neither ship comes home from has still won it, and says so', async () => {
  const { p, post } = await atAPost();
  duel(p);
  p.destroy(0, 1);
  assert.ok(post.ours);
  p.assertStarts('over', 'Neither came home2 ships left.');
});

/** A beast's nest is in sight, and the ark is elsewhere. */
async function nestInSight() {
  const { p, c } = await withRare(),
    nest = c.state.places.find((x) => c.kindOf(x).look === 'nest')!;
  c.state.terrain = []; // (no ambush)
  c.uncover(nest);
  p.game.campaign.pointAt(nest);
  return { p, c, nest };
}
/** The ark is at the nest. */
async function atTheNest() {
  const s = await nestInSight();
  arkAt(s.p, s.c, 'nest');
  return s;
}
/** The fight for an egg is on. `beast` is its seat. */
async function fightingForAnEgg() {
  const s = await atTheNest();
  s.p.game.campaign.onMap((x) => x.act(1));
  return { ...s, beast: s.p.game.world!.ships.findIndex((x) => x.cfg.id === 'hive_kraken') };
}

test('one beast guards a nest, however many things there are to fight it for', async () => {
  const { c, nest } = await nestInSight();
  assert.deepEqual([sureGuardsOf(c, nest), factOf(c, nest)!.text], [['hive_kraken'], '1 ship']);
});

test('from afar the panel tells how strong the beast of a nest is, not what it guards', async () => {
  const { p } = await nestInSight();
  p.assertSays('hex-info', 'Its crew1.2 times as many as usual');
  assert.doesNotMatch(p.text('hex-info'), /metal|blueprint/);
});

test('at a nest there are two things to fight the beast for', async () => {
  const { p } = await atTheNest();
  p.assertSays(
    'hex-info',
    'Fight it for the wrecks50 metal, 1 ship to beatFight it for an egg1 blueprint, 1 ship to beat',
  );
});

test('the beast of a nest has a fifth more crew in a fight than one that the ark builds', async () => {
  const { p, c, beast } = await fightingForAnEgg();
  assert.equal(p.game.world!.ships[beast].crew, Math.round(1.2 * builtOf(c, 'hive_kraken').crew));
});

test('taking an egg from the nest gives the blueprint, and the nest is gone', async () => {
  const { p, c, nest, beast } = await fightingForAnEgg();
  p.game.startsIn = 0;
  lose(p, beast);
  p.assertSays('fight-news', 'You can now build the Hive Kraken.');
  assert.ok(!c.state.places.includes(nest));
});

/** `says` gives a place these options, and returns what each says of itself. `guards` are those of another place, to make options of. */
async function optionsOfAPlace() {
  const { p, c } = await withRare(),
    place = c.state.places.find((x) => c.kindOf(x).look === 'refugees')!,
    kind = c.kindOf(place),
    [, base] = c.kindOf(c.state.places.find((x) => c.kindOf(x).look === 'nest')!).options;
  const says = (...options: CampaignOption[]) => {
    kind.options = options;
    place.guards = options.map((o) => (o.guards ? ['iron_swarm'] : []));
    return options.map((o, i) => optionText(c, place, o, i));
  };
  const { same: _, ...guards } = base.guards!;
  return { p, c, place, says, guards };
}
/** As above, with every place uncovered. */
async function optionsOnAKnownMap() {
  const s = await optionsOfAPlace();
  for (const p of s.c.state.places) s.c.uncover(p);
  return s;
}
/** An option that might be ambushed, and another with the same guards. */
const ambushed = (guards: Omit<NonNullable<CampaignOption['guards']>, 'same'>): CampaignOption[] => [
  { name: '', guards: { ...guards, chance: 0.5, duel: true, platforms: 2 } },
  { name: '', guards: { ...guards, same: true } },
];

test('an option says that the ark goes nowhere, if it slows it that much', async () => {
  const { says } = await optionsOfAPlace();
  assert.deepEqual(says({ name: '', slows: { moves: 0, turns: 2 } }, { name: '', slows: { moves: 9, turns: 2 } }), [
    'but the ark goes nowhere for 2 turns',
    '',
  ]);
});

test('an option that would tell of places says so if there is nothing left to tell', async () => {
  const { says } = await optionsOnAKnownMap();
  assert.deepEqual(says({ name: '', tells: 2 }, { name: '', tells: 2, calms: 2.5 }), [
    "they know of nothing that you don't",
    '2.5 off the alarm',
  ]);
});

test('an option says what a convoy brings for each transport, what it uncovers and who escorts it', async () => {
  const { says, guards } = await optionsOnAKnownMap(),
    mission = { id: 'convoy', tasks: { convoy: { transports: 3 } } };
  assert.deepEqual(says({ name: '', guards: { ...guards, mission }, gives: { crew: 5 }, uncovers: 2 }), [
    '5 crew for each of the 3 transports that you stop and a look at everything within 2 hexes, escorted by 1 ship',
  ]);
});

test('an ambush is as uncertain for an option that has the same guards', async () => {
  const { says, guards } = await optionsOnAKnownMap();
  assert.deepEqual(says(...ambushed(guards)), ['perhaps an ambush', 'perhaps an ambush']);
});

test('the panel does not give an ambush away', async () => {
  const { p, c, place, says, guards } = await optionsOnAKnownMap();
  says(...ambushed(guards));
  c.uncover(place);
  p.game.campaign.pointAt(place);
  assert.doesNotMatch(p.text('hex-info'), /duel|Its crew|Defenses/);
});

/** There are two ion storms where there was one, as a tweak may lay them, and all of the map has been seen. */
async function twoStorms() {
  const { p, c } = await campaign(),
    name = c.rules.terrain.find((t) => t.id === 'storm')!.name,
    lies = c.state.terrain!.find((t) => t.kind === 'storm')!;
  c.state.terrain!.push(structuredClone(lies));
  seeAll(c);
  return { p, c, name, lies };
}

test('a hex in two storms, which a tweak can lay over each other, says so once', async () => {
  const { p, c, name, lies } = await twoStorms(),
    at = lies.hexes.find(
      (h) => c.terrain.every((t) => t.kind === 'storm' || !t.hexes.some((x) => sameHex(x, h))) && !c.placeAt(h),
    )!;
  assert.equal(c.terrainAt(at).length, 2);
  p.game.campaign.pointAt(at);
  assert.equal(timesSaid(p, 'hex-info', name), 1);
});

test('a place in two storms says so once', async () => {
  const { p, c, name } = await twoStorms(),
    place = c.state.places.find((x) => c.terrainAt(x).length === 0 && !sameHex(x, c.state.ark))!;
  for (const t of c.state.terrain!) if (t.kind === 'storm') t.hexes.push({ row: place.row, col: place.col });
  p.game.campaign.pointAt({ row: place.row, col: place.col });
  assert.equal(timesSaid(p, 'hex-info', name), 1);
});

test("a held place that gives two kinds of goods has only the first over it, so that the words of two side by side don't meet", async () => {
  const { c } = await campaign(),
    colony = placeOf(c, 'colony');
  colony.ours = true;
  assert.deepEqual(factOf(c, colony), { text: '+2 metal', tone: 'ours' });
});
