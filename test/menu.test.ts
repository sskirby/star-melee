// The menu: what it shows, what the browser remembers of it, and what a screen reader is told. (How it is
// laid out: e2e/menu.spec.ts.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { openGame, words, type BareGame } from './bare-game.ts';
import { ARENA_PILOTS } from '../src/arena-results.ts';
import type { NetLink } from '../src/net.ts';

/** Play online with someone who never says a word: enough to see this side's screens. */
const goOnline = (p: BareGame) => p.game.connectOnline({ send() {}, close() {} } as unknown as NetLink, 0, 'TEST');
/** What the menu is set to. */
const shown = ({ game }: BareGame) => ({ mode: game.mode, picks: game.picks.map(({ ship, human, budget }) => ({ ship, human, budget })) });
/** What each player's team is worth. */
const worth = ({ game }: BareGame) => game.picks.map((pick) => pick.team.reduce((n, id) => n + game.ship(id).score, 0));
const PICKS = 'kirbyMelee.picks';

test('the game has the same name everywhere, and nowhere its old one', async () => {
  const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
  const page = read('index.html'), app = JSON.parse(read('public/manifest.webmanifest')) as Record<string, string>;
  const p = await openGame();
  const title = /<title>(.*)<\/title>/.exec(page)?.[1], loading = words(/<h1.*<\/h1>/.exec(page)![0]);
  assert.deepEqual([title, app.name, app.short_name, loading], ['Star Melee', 'Star Melee', 'Star Melee', 'STAR MELEE']);
  assert.ok(p.text('menu').includes('STAR MELEE'), p.text('menu').slice(0, 100));
  const files = readdirSync(new URL('../src/', import.meta.url), { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f));
  assert.deepEqual(files.filter((f) => /kirby melee/i.test(read(`src/${f}`))), []);
});

test('the team battle tab shows teams', async () => {
  const p = await openGame();
  p.game.setMode('team');
  const { team } = p.game.picks[0];
  assert.ok(team.length > 0);
  for (const id of team) assert.ok(p.text('players').includes(p.game.ship(id).name), id);
  assert.doesNotMatch(p.text('players'), /surprise me/, 'no ship lists');
});

test('in a team battle the keys move over the ships, keep them, draw the others anew and set the budget', async () => {
  const p = await openGame(), { game } = p;
  game.setMode('team');
  for (const [i, [up, down, left, right, fire]] of [['KeyW', 'KeyS', 'KeyA', 'KeyD', 'KeyF'], ['KeyI', 'KeyK', 'KeyJ', 'KeyL', 'Semicolon']].entries()) {
    const pick = game.picks[i], { team, budget } = pick;
    const other = game.picks[1 - i], others = () => [other.team, other.budget, game.teamRow(other), game.keptOf(other)], before = others(), theirs = other.team;
    const hears = (words: string) => assert.ok(p.text('announcer').includes(`Player ${i + 1} is on ${words}.`), p.text('announcer'));
    assert.ok(!p.text('announcer').includes(`Player ${i + 1} is on`), 'before any key');
    p.press(down);
    hears(game.ship(team[1]).name);
    assert.ok(p.all('aria-current="true"').some((card) => card.includes(`data-tip-ship="${team[1]}"`)));
    p.press(fire);
    assert.deepEqual(game.keptOf(pick), [1]);
    assert.ok(p.text('announcer').includes(`${game.ship(team[1]).name} (kept)`));
    const drawn: string[] = [];
    for (let n = 0; n < 5; n++) { p.press(n % 2 ? left : right); assert.equal(pick.team[1], team[1]); drawn.push(pick.team.join()); }
    assert.ok(drawn.some((ships) => ships !== team.join()), 'the others are drawn anew'); // (one draw can repeat the team by chance)
    p.press(fire);
    assert.deepEqual(game.keptOf(pick), [], 'let go of again');
    // Up past the first ship is the budget.
    for (let n = 0; n < 3; n++) p.press(up);
    hears('the budget');
    p.press(fire);
    assert.deepEqual([game.teamRow(pick), pick.budget, game.keptOf(pick)], [0, budget, []]);
    p.press(right);
    assert.equal(pick.budget, budget + game.config.teams.budgetStep);
    p.press(left); p.press(left);
    assert.equal(pick.budget, budget - game.config.teams.budgetStep);
    for (let n = 0; n < 20; n++) p.press(down);
    assert.equal(game.teamRow(pick), pick.team.length, 'the last ship');
    while (pick.budget > game.config.teams.minBudget) game.stepBudget(i, -1);
    hears(game.ship(pick.team.at(-1)!).name);
    // (Not that the two teams differ: at the smallest budget both can draw the same one ship.)
    assert.deepEqual(others(), before, 'the other player\'s team is left alone');
    assert.equal(other.team, theirs, 'and not drawn again, even to the same ships');
  }
});

test('what is kept counts for the team it was said of', async () => {
  const { game } = await openGame(), [pick] = game.picks;
  game.setMode('team');
  for (const at of [2, 0, 99 /* no such ship */]) game.toggleKeep(0, at);
  assert.deepEqual(game.keptOf(pick), [0, 2]);
  game.toggleKeep(0, 2);
  const [first] = pick.team;
  game.stepBudget(0, 1);
  assert.deepEqual([pick.team[0], game.keptOf(pick)], [first, [0]], 'a new budget redraws around it, too');
  pick.team = [...pick.team].reverse();
  assert.deepEqual(game.keptOf(pick), []);
});

test('how to fly and how a gauntlet goes are told once, not all over the menu', async () => {
  const p = await openGame(), rules = /8 ever harder computer ships.*Crew carries over/;
  for (const mode of ['duel', 'team', 'gauntlet'] as const) {
    p.game.setMode(mode);
    assert.doesNotMatch(p.text('menu'), /In battle|Esc pauses|toggles sound|changes ships and rules/, mode);
    assert.ok(p.buttons('menu').includes('Tweak config'), 'the way to the config editor stays');
  }
  assert.match(p.text('menu'), rules);
  assert.doesNotMatch(p.text('gauntlet'), /crew|Upgrades|points/, 'the best runs stand alone');
  p.game.openSidePage('howToPlay');
  assert.match(p.text('how-to-play'), /Esc pauses/);
  assert.deepEqual(p.buttons('how-to-play'), ['Back to the menu (Esc)']);
  assert.match(p.text('how-to-play'), rules); // (seen on a phone only: e2e/how-to-play.spec.ts)
  p.game.openSidePage(null);
  p.game.startMatch({ seed: 1 });
  p.press('Escape');
  assert.ok(p.shows('btn-how'), 'which has the keys');
  assert.doesNotMatch(p.text('pause'), /toggles sound/);
  assert.match(p.html('id="sound-toggle"'), /title="[^"]*\(M\)"/, 'the sound button names its key');
});

test('a gauntlet of a single fight is not told as several', async () => {
  const { fights } = (await openGame()).game.config.gauntlet;
  const p = await openGame({ tweaks: { 'config/gauntlet.json': { fights: fights.slice(0, 1) } } });
  p.game.setMode('gauntlet');
  assert.match(p.text('menu'), /One computer ship\. /);
  assert.doesNotMatch(p.text('menu'), /computer ships/);
});

test('the hazards switch sets the arena\'s hazards for the next match, and the browser remembers it', async () => {
  let p = await openGame();
  const pressed = () => words(p.html('id="hazard-level"').match(/<button[^>]* aria-pressed="true".*?<\/button>/)![0]);
  const respawnDelay = () => {
    p.game.startMatch({ ships: p.game.config.ships.slice(0, 2).map((s) => s.id), seed: 1 });
    return p.game.world!.game.asteroids.respawnDelay;
  };
  assert.equal(pressed(), 'Normal');
  const normal = respawnDelay();
  assert.equal(normal, p.game.config.game.asteroids.respawnDelay);
  p.game.showMenu();
  p.game.setHazardLevel('high');
  assert.equal(pressed(), 'High');
  assert.equal(respawnDelay(), normal / 2);
  p = await openGame({ saved: p.page.localStorage.all() });
  assert.equal(pressed(), 'High');
});

test('the next visit starts with the mode, ships, opponents and budgets of the last', async () => {
  let p = await openGame();
  const again = async (picks?: string) => { p = await openGame({ saved: { ...p.page.localStorage.all(), ...(picks && { [PICKS]: picks }) } }); return shown(p); };
  const start = shown(p), { ships, teams } = p.game.config;

  p.game.choose(0, 'red_marlin'); // by mouse
  p.press('KeyI'); // by key
  p.game.setHuman(1, true);
  p.press('KeyT');
  p.game.stepBudget(1, -1);
  const set = shown(p);
  assert.deepEqual(set, { mode: 'team', picks: [
    { ship: 'red_marlin', human: true, budget: start.picks[0].budget },
    { ship: ships[0].id, human: true, budget: start.picks[1].budget - teams.budgetStep },
  ] });
  assert.deepEqual(await again(), set);
  assert.ok(worth(p)[1] <= set.picks[1].budget, 'the team drawn fits the budget');

  // Random is remembered; a ship that is gone and a budget out of range are not.
  assert.deepEqual(await again(JSON.stringify({ mode: 'duel', players: [{ ship: 'random', budget: 1e9 }, { ship: 'scrapped', human: false }] })), { mode: 'duel', picks: [
    { ship: 'random', human: true, budget: teams.maxBudget },
    start.picks[1],
  ] });
  assert.deepEqual(await again('[broken'), start);
});

test('a bigger budget comes back with a team worth it, and one left alone follows the default', async () => {
  let p = await openGame();
  p.game.setMode('team');
  for (let i = 0; i < 40; i++) p.game.stepBudget(0, 1);
  p = await openGame({ saved: p.page.localStorage.all(), tweaks: { 'config/teams.json': { defaultBudget: 60 } } });
  assert.deepEqual(shown(p).picks.map((c) => c.budget), [300, 60]);
  const [big, small] = worth(p);
  assert.ok(big > 200, `${big}`);
  assert.ok(small <= 60, `${small}`);
});

test('the budgets of a team battle follow a tweak of the default at once, but for one that was chosen', async () => {
  const p = await openGame(), { game } = p;
  game.setMode('team');
  game.stepBudget(1, 1);
  const chosen = game.picks[1].budget, { game: rules, ships, teams } = game.config;
  game.useGameConfig({ game: rules, ships, teams: { ...teams, defaultBudget: 150 } });
  assert.deepEqual(game.picks.map((c) => c.budget), [150, chosen]);
  assert.ok(worth(p)[0] > 100, 'with a team to match');
  game.setSkill(1, 'hard'); // any change saves the menu
  assert.deepEqual(game.localChoices.players.map((c) => c?.budget), [undefined, chosen]);
});

for (const [mode, usual] of [['team', 'defaultBudget'], ['melee', 'meleeBudget']] as const) test(`a budget chosen for a ${mode} outlives a tweak that makes it the usual one, or no longer allows it`, async () => {
  const p = await openGame(), { game } = p;
  game.setMode(mode);
  const { game: rules, ships, teams } = game.config, before = game.picks[0].budget;
  game.stepBudget(0, 1);
  const chosen = game.picks[0].budget, others = game.picks.slice(1).map(() => before);
  for (const tweak of [{ [usual]: chosen }, { maxBudget: before - 10 }, { minBudget: chosen + 50 }]) {
    game.useGameConfig({ game: rules, ships, teams: { ...teams, ...tweak } });
    game.setSkill(1, game.picks[1].skill === 'hard' ? 'easy' : 'hard'); // any change saves the menu
    game.useGameConfig({ game: rules, ships, teams });
    assert.deepEqual(game.picks.map((c) => c.budget), [chosen, ...others], JSON.stringify(tweak));
  }
  game.stepBudget(0, -1); // back at the usual one: no choice any more
  game.useGameConfig({ game: rules, ships, teams: { ...teams, [usual]: chosen } });
  assert.equal(game.picks[0].budget, chosen);
  game.useGameConfig({ game: rules, ships, teams });
  assert.equal(game.picks[0].budget, before);
});

test('online there is no computer player, so no skill to choose', async () => {
  const p = await openGame();
  assert.match(p.text('players'), /Easy ?Normal ?Hard/);
  goOnline(p);
  assert.ok(p.shows('players'));
  assert.doesNotMatch(p.text('players'), /Easy ?Normal ?Hard/);
  p.game.setSkill(1, 'hard');
  assert.equal(p.game.picks[1].skill, 'normal');
});

test('picks made by key are remembered', async () => {
  const p = await openGame(), before = shown(p).picks;
  for (const key of ['KeyS', 'Quote']) p.press(key);
  const { picks } = shown(p);
  assert.notEqual(picks[0].ship, before[0].ship);
  assert.notEqual(picks[1].human, before[1].human);
  assert.deepEqual(p.game.localChoices.players.map((c) => ({ ship: c?.ship, human: c?.human })), picks.map(({ ship, human }) => ({ ship, human })));
});

test('by touch the menu says how to pick a ship wherever there is one to pick', async () => {
  const p = await openGame({ touch: true }), { game } = p;
  const hint = () => p.all('class="hint main').map(words), hidden = () => p.all('class="hint main')[0].includes('invisible');
  const PICK = ['Tap a ship to pick it and see its stats.'], TEAM = ['Tap a ship to see its stats. Keep the ones you like, and New team redraws the rest.'];
  assert.deepEqual([hint(), hidden()], [PICK, false], 'duel');
  game.setTarget();
  assert.deepEqual([hint(), hidden()], [PICK, false], 'practice');
  for (const [mode, said] of [['team', TEAM], ['melee', TEAM], ['gauntlet', PICK]] as const) {
    game.setMode(mode);
    assert.deepEqual([hint(), hidden()], [said, false], mode);
  }
  game.gauntlet.setToday(true);
  assert.deepEqual([hint(), hidden()], [['Tap a ship to see its stats.'], false], 'daily run');
  game.gauntlet.setToday(false);
  game.coop.setTogether(true);
  assert.deepEqual([hint(), hidden()], [PICK, false], 'gauntlet for two');
  game.setMode('campaign');
  assert.equal(hidden(), true, 'nothing to tap');
});

test('the menu says which AI model leads the pilot arena, with a link there, but not online', async () => {
  const p = await openGame(), link = () => p.all('id="arena-link"');
  assert.match(link()[0], /href="arena.html"/);
  const best = Math.max(...ARENA_PILOTS.filter((x) => x.maker).map((x) => x.rating)), { name } = ARENA_PILOTS.find((x) => x.maker && x.rating === best)!;
  assert.equal(words(link()[0]), `AI pilot arena ${name} leads the ${ARENA_PILOTS.filter((x) => x.maker).length} AI models`);
  goOnline(p);
  assert.deepEqual(link(), [], 'it would leave the game');
});

/** Which players are human, and whether player 2 is a target. */
const pilots = ({ game }: BareGame) => [...game.picks.map((pick) => (pick.human ? 'human' : 'computer')), ...(game.practising ? ['target'] : [])];

test('on a touch screen one player at most is human', async () => {
  const p = await openGame({ touch: true }), { game } = p;
  assert.deepEqual(pilots(p), ['human', 'computer']);
  game.setHuman(1, true);
  assert.deepEqual(pilots(p), ['computer', 'human']);
  assert.deepEqual(game.localChoices.players.map((c) => c?.human), [false, true]);
  game.setHuman(0, true);
  assert.deepEqual(pilots(p), ['human', 'computer']);
  game.setTarget();
  assert.deepEqual(pilots(p), ['human', 'computer', 'target']);
  game.setHuman(1, true);
  assert.deepEqual(pilots(p), ['computer', 'human']);
  game.setHuman(1, false);
  assert.deepEqual(pilots(p), ['computer', 'computer'], 'none is fine, to watch');
});

test('a tablet with a keyboard has room for two from the first key press, even once touched again', async () => {
  const p = await openGame({ touch: true }), { game } = p;
  p.press('KeyS');
  p.page.window.send('pointerdown', { pointerType: 'touch' });
  assert.ok(game.touchUi);
  game.setHuman(1, true);
  assert.deepEqual(pilots(p), ['human', 'human']);
});

test('two humans remembered from a keyboard are one on a touch screen, and the first key does what the menu shows', async () => {
  const two = JSON.stringify({ mode: 'duel', players: [{ human: true }, { human: true }] });
  const visit = () => openGame({ touch: true, saved: { [PICKS]: two } });
  let p = await visit();
  assert.deepEqual(pilots(p), ['human', 'computer']);
  goOnline(p);
  p.game.leaveOnline();
  assert.deepEqual(pilots(p), ['human', 'computer'], 'after playing online too');
  p.press('Quote');
  assert.deepEqual(pilots(p), ['human', 'human'], 'player 2\'s key makes them human again');

  p = await visit();
  p.press('Enter');
  assert.deepEqual(p.game.controllers.map((c) => 'human' in c), [true, false]);
});

test('what is picked online is neither kept nor remembered', async () => {
  const p = await openGame(), { game } = p;
  const playOnline = () => {
    goOnline(p);
    game.setMode('team');
    game.stepBudget(0, -1);
    game.choose(0, 'red_marlin');
    Object.assign(game.picks[1], { ship: 'hex_bloom', budget: 30 });
    p.press('KeyS');
    game.leaveOnline();
  };
  const first = shown(p);
  playOnline();
  assert.deepEqual(shown(p), first, 'with nothing chosen before');
  assert.equal(localStorage.getItem(PICKS), null);
  game.choose(1, 'talon_interceptor');
  game.setHuman(1, true);
  const mine = shown(p), before = localStorage.getItem(PICKS);
  playOnline();
  assert.deepEqual(shown(p), mine);
  assert.equal(localStorage.getItem(PICKS), before);
});

test('Cancel in Play online leaves the picks as they were', async () => {
  const p = await openGame(), { game } = p;
  game.choose(1, 'red_marlin');
  game.setHuman(1, true);
  game.lobby.open();
  game.leaveOnline();
  const { ship, human } = game.picks[1];
  assert.deepEqual({ ship, human }, { ship: 'red_marlin', human: true });
});

test('on the menu a screen reader is told each player\'s ship and who flies it', async () => {
  const p = await openGame(), { game } = p, { id, name } = game.config.ships[3];
  const hears = (words: string, why?: string) => assert.ok(p.text('announcer').includes(words), `${why ?? 'heard'}: ${words}\nin: ${p.text('announcer')}`);
  game.choose(1, id);
  assert.ok(p.all('aria-current="true"')[1].includes(`data-id="${id}"`));
  hears(`Player 2: ${name}, computer (Normal).`);
  p.press('Quote');
  hears(`Player 2: ${name}, human.`, 'who flies it, too');

  // A team battle: the budget and the team.
  const team = () => `Player 1: ${game.picks[0].budget} points, ${game.picks[0].team.map((id) => game.ship(id).name).join(', ')}, human`;
  game.setMode('team');
  const { budget } = game.picks[0];
  hears(`${team()}.`);
  game.stepBudget(0, 1);
  assert.ok(game.picks[0].budget > budget);
  hears(`${team()}.`);
});

test('a note among a player\'s keys does not take the mode key', async () => {
  const { game } = await openGame({ tweaks: { 'config/controls.json': { players: [{ thrust: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD', primary: 'KeyF', secondary: 'KeyG', _old: 'KeyT' }, { thrust: 'ArrowUp', left: 'ArrowLeft', right: 'ArrowRight', primary: 'Period', secondary: 'Slash' }] } } });
  assert.equal(game.modeKey, 'KeyT');
});

test('a save that fails after the config editor has closed is told on the menu, and not while the editor says it itself', async () => {
  const p = await openGame();
  p.game.setOverlay('tweaks');
  p.game.saveFailed('No room.');
  assert.equal(p.all('id="toast"').length, 0);
  p.game.setOverlay('menu');
  p.game.saveFailed('No room.');
  assert.match(p.text('toast'), /Your tweaks were not applied\. No room\./);
});

test('on an iPhone, every browser that can add the game to the home screen says how', async () => {
  const iPhone = (browser: string) => `Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) ${browser}`;
  const plain = 'For full screen: Share → Add to Home Screen', dots = 'For full screen: ••• → Share → Add to Home Screen';
  const cases: [string, string | null][] = [
    [iPhone('CriOS/143.0.7499.92 Mobile/15E148 Safari/604.1'), plain], // Chrome
    [iPhone('FxiOS/146.0 Mobile/15E148 Safari/605.1.15'), plain],
    [iPhone('Version/18.0 EdgiOS/143.0.3650.75 Mobile/15E148 Safari/604.1'), plain],
    [iPhone('Version/26.0 EdgiOS/143.0.3650.75 Mobile/15E148 Safari/604.1'), plain],
    [iPhone('EdgiOS/143.0.3650.75 Version/26.0 Mobile/15E148 Safari/604.1'), plain],
    [iPhone('Version/18.5 Mobile/15E148 Safari/604.1'), plain],
    [iPhone('Version/26.0 Mobile/15E148 Safari/604.1'), dots],
    [iPhone('Mobile/15E148 Instagram 400.0.0'), null], // inside an app, which can't
    ['Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36', null],
  ];
  for (const [userAgent, tip] of cases) {
    const p = await openGame({ userAgent });
    const shown = () => p.all('class="home-hint').map((html) => words(html).replace(/ ?✕$/, ''));
    assert.deepEqual(shown(), tip ? [tip] : [], `menu: ${userAgent}`);
    p.game.startMatch({ seed: 1 });
    p.tick();
    p.game.togglePause();
    assert.deepEqual(shown(), tip ? [tip] : [], `paused: ${userAgent}`);
  }
});
