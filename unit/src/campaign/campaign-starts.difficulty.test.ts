// How hard a campaign is: what Easy and Hard change (`difficulty` in config/campaign.json), picking one on the menu of the real
// game, and which one a campaign was won on (src/campaign/campaign-starts.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Campaign } from '../../../src/campaign/campaign.ts';
import { hardestWin, isOpen, NO_RECORD, parseRecord, StartsStore, withCampaign, type StartsRecord } from '../../../src/campaign/campaign-starts.ts';
import { difficultyText, fewestTurnsText } from '../../../src/campaign/campaign-words.ts';
import { loadConfig } from '../../../src/config/config.ts';
import { SKILLS } from '../../../src/config/skill.ts';
import { openGame, type BareGame } from '../../../integration/support/bare-game.ts';
import { counted } from '../telemetry/fakes/reports.ts';
import { readJson } from '../../support/helpers.ts';
import { equip } from './equipped.ts';
import type { Skill } from '../../../src/config/types.ts';
import { FIRST_START, startsOf, campaignRules } from '../../../src/config/campaign-rules.ts';

const loaded = loadConfig(readJson), { ships, gauntlet: { upgrades } } = loaded, rules = campaignRules(loaded), RECORD = 'starMelee.campaignStarts';
const begin = (difficulty?: Skill, seed = 7) => Campaign.start(rules, ships, seed, upgrades, undefined, undefined, difficulty);

// ---------------------------------------------------------------- what it changes

/** Who flies in the battle for a place whose guards are normal pilots. */
function pilots(difficulty: Skill, guards: Skill = 'normal') {
  const c = Campaign.start(structuredClone(rules), ships, 7, upgrades, undefined, undefined, difficulty), place = c.state.places.find((p) => p.guards[0]?.length)!;
  c.kindOf(place).options[0].guards!.skill = guards;
  c.state.ark = { row: place.row, col: place.col };
  c.state.battle = { option: 0 };
  return c.battle!.seats;
}
const skillsOf = (side: number, ...of: Parameters<typeof pilots>) => [...new Set(pilots(...of).filter((s) => s.side === side).map((s) => s.skill))];

for (const [difficulty, guards, theirs] of [['easy', 'normal', 'easy'], ['normal', 'normal', 'normal'], ['hard', 'normal', 'hard'], ['easy', 'easy', 'easy'], ['hard', 'hard', 'hard'], ['easy', 'hard', 'normal']] as const) {
  test(`${guards} guards fly as ${theirs} ones in a campaign on ${difficulty}`, () => assert.deepEqual(skillsOf(1, difficulty, guards), [theirs]));
}

for (const difficulty of SKILLS) {
  test(`the crew's own ships fly as well as ever on ${difficulty}`, () => assert.deepEqual(skillsOf(0, difficulty), ['normal']));
}

test('the flagship is flown worse on easy', () => {
  const c = begin('easy');
  c.state.battle = 'flagship';
  assert.deepEqual([...new Set(c.battle!.seats.filter((s) => s.side === 1).map((s) => s.skill))], ['easy']);
});

/** How much the alarm rises in a turn. */
function rise(difficulty: Skill, stealth = 0): number {
  const c = begin(difficulty);
  if (stealth) equip(c, { stealth });
  c.endTurn();
  return c.state.alarm;
}
test('the alarm rises more slowly on easy, and faster on hard', () => {
  assert.ok(rise('easy') < rise('normal'), 'easy');
  assert.ok(rise('normal') < rise('hard'), 'hard');
});

test('stealth plating of level 2 halves the alarm of an easy campaign too', () => assert.ok(Math.abs(rise('easy', 2) - rise('easy') / 2) < 0.002));

test('a map is the same on every difficulty', () => assert.deepEqual({ ...begin('hard').state, difficulty: undefined }, { ...begin().state, difficulty: undefined }));

test('what a difficulty changes is said in words', () => {
  assert.equal(difficultyText(rules, 'easy'), 'Worse enemy pilots and a slower alarm.');
  assert.equal(difficultyText(rules, 'hard'), 'Better enemy pilots and a faster alarm.');
});

test('nothing is said of normal, which changes nothing', () => assert.equal(difficultyText(rules, 'normal'), ''));

test('a difficulty that a tweak has made like normal says nothing', () => {
  assert.equal(difficultyText({ ...rules, difficulty: { ...rules.difficulty, easy: { enemySkill: 0, alarmMultiplier: 1 } } }, 'easy'), '');
});

// ---------------------------------------------------------------- what the player has won

/** The record after a win from the first start in so many turns, for each of these. */
const afterWins = (...wins: [Skill, number][]): StartsRecord => wins.reduce((record, [difficulty, turn]) => {
  const c = begin(difficulty);
  Object.assign(c.state, { over: 'won', turn });
  return withCampaign(record, c);
}, NO_RECORD);

test('the fewest turns of a win are kept for each difficulty', () => {
  assert.deepEqual(afterWins(['normal', 30], ['easy', 25], ['normal', 28], ['normal', 35]).wins, { [FIRST_START]: { normal: 28, easy: 25 } });
});

test('a campaign that was lost is no win', () => {
  const c = begin();
  c.state.over = 'lost';
  assert.deepEqual(withCampaign(NO_RECORD, c).wins, {});
});

test('wins on easy unlock starts as any others do', () => {
  const unlock = rules.starts.find((s) => s.unlock?.by === 'starts')!, from = startsOf(rules).slice(0, unlock.unlock!.count);
  const record = from.reduce((r, start) => {
    const c = Campaign.start(rules, ships, 7, upgrades, start, undefined, 'easy');
    c.state.over = 'won';
    return withCampaign(r, c);
  }, NO_RECORD);
  assert.ok(isOpen(record, unlock));
});

test('the hardest win from a start is the one that counts for its mark', () => {
  assert.equal(hardestWin(afterWins(['easy', 20], ['hard', 40], ['normal', 30]), FIRST_START), 'hard');
});

test('a start that was never won with has no mark', () => assert.equal(hardestWin(afterWins(['easy', 20]), 'deserters'), undefined));

test('the fewest turns are those of the difficulty that is picked', () => {
  const record = afterWins(['hard', 41], ['easy', 20]);
  assert.equal(fewestTurnsText(record, FIRST_START, 'hard'), 'Won in 41 turns at best.');
  assert.equal(fewestTurnsText(record, FIRST_START, 'normal'), '');
});

const OLD = '{"unlocked":["deserters"],"won":["first"],"best":{"starts":1}}';
test('a win from before there were difficulties was on normal', () => {
  assert.equal(hardestWin(parseRecord(OLD), FIRST_START), 'normal');
});

test('starts that were unlocked before there were difficulties still are', () => assert.deepEqual(parseRecord(OLD).unlocked, ['deserters']));

test('a tab that is still on an earlier release knows what was won', () => {
  new StartsStore().save(afterWins(['easy', 20]));
  assert.deepEqual(JSON.parse(localStorage.getItem(RECORD)!).won, [FIRST_START]);
});

test('a win from before turns were kept says nothing of them', () => assert.equal(fewestTurnsText(parseRecord(OLD), FIRST_START, 'normal'), ''));

test('the next win gives such an old one its turns', () => {
  const c = begin();
  Object.assign(c.state, { over: 'won', turn: 33 });
  assert.deepEqual(withCampaign(parseRecord(OLD), c).wins[FIRST_START], { normal: 33 });
});

test('wins are the same once they are kept and read again', () => {
  const record = afterWins(['easy', 20], ['normal', 30]);
  assert.deepEqual(parseRecord(JSON.stringify(record)).wins, record.wins);
});

test('something done only once still counts once it is kept and read again', () => {
  assert.deepEqual(parseRecord(JSON.stringify({ ...NO_RECORD, best: { bays: 1 } })).best, { bays: 1 });
});

// ---------------------------------------------------------------- on the menu

async function menu(record: object = {}): Promise<BareGame> {
  const p = await openGame({ saved: { [RECORD]: JSON.stringify({ ...NO_RECORD, ...record }) } });
  p.game.setMode('campaign');
  return p;
}
/** The difficulty whose button is pressed. */
const pressed = (p: BareGame): string | undefined => /aria-pressed="true"[^>]*>([^<]*)</.exec(p.html('id="campaign-difficulty"'))?.[1];

test('a first campaign is on normal, unless the player picks another', async () => {
  const p = await menu();
  assert.equal(pressed(p), 'Normal');
  p.game.startMatch();
  assert.equal(p.game.campaign.run!.state.difficulty, undefined);
});

test('the campaign is as hard as the player picked', async () => {
  const p = await menu();
  p.game.campaign.pickDifficulty('easy');
  assert.equal(pressed(p), 'Easy');
  p.assertSays('campaign-start', 'Worse enemy pilots');
  p.game.startMatch();
  assert.equal(p.game.campaign.run!.state.difficulty, 'easy');
});

test('how hard campaigns are is counted', async () => {
  const p = await menu();
  p.game.campaign.pickDifficulty('hard');
  counted.length = 0;
  p.game.startMatch();
  assert.ok(counted.includes('campaign/on/hard'), counted.join(' '));
});

test('a campaign under way says on the menu that it is on easy', async () => {
  const p = await menu();
  p.game.campaign.pickDifficulty('easy');
  p.game.startMatch();
  p.game.showMenu();
  p.assertSays('campaign-panel', 'On Easy. Turn 1.');
});

test('the next campaign is as hard as the last, once that is given up', async () => {
  const p = await menu();
  p.game.campaign.pickDifficulty('hard');
  p.game.startMatch();
  p.game.showMenu();
  assert.ok(p.game.holdButton('newCampaign'));
  p.tick(120);
  assert.equal(pressed(p), 'Hard');
});

test('the card of a start says what it was won on, and no other does', async () => {
  const p = await menu({ wins: { [FIRST_START]: { easy: 20 } } });
  p.assertSays(`start-${FIRST_START}`, 'Won on Easy');
  assert.equal(p.html('id="campaign-panel"').split('Won on').length - 1, 1);
});

test('of the starts, only the card of the one that is picked is pressed', async () => {
  const p = await menu({ unlocked: ['deserters'] }), isPressed = (id: string) => p.html(`id="start-${id}"`).includes('aria-pressed="true"');
  p.game.campaign.pickStart('deserters');
  assert.deepEqual([isPressed(FIRST_START), isPressed('deserters')], [false, true]);
});

test('the start that is picked says in how few turns it was won with', async () => {
  (await menu({ wins: { [FIRST_START]: { normal: 20 } } })).assertSays('campaign-start', 'Won in 20 turns at best.');
});
