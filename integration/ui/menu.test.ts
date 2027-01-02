// The menu: what it shows, what the browser remembers of it, and what a screen reader is told. (How it is
// laid out: e2e/ui/menu.spec.ts.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { openGame, teamTweaker, words, type BareGame } from '../support/bare-game.ts';
import { ARENA_PILOTS } from '../../src/ai/arena-results.ts';
import { PLAYER_1, PLAYER_2, playerNumber, type PlayerNumber } from '../../src/config/players.ts';

/** What the menu is set to. */
const shown = ({ game }: BareGame) => ({
  mode: game.mode,
  picks: game.picks.map(({ ship, human, budget }) => ({ ship, human, budget })),
});
/** What each player's team is worth. */
const worth = ({ game }: BareGame) => game.picks.map((pick) => pick.team.reduce((n, id) => n + game.ship(id).score, 0));
const PICKS = 'starMelee.picks';

/** A file of the repository. */
const read = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');

test('the page, the installed app and the menu all call the game Star Melee', async () => {
  const page = read('src/pages/index.html'),
    app = JSON.parse(read('public/manifest.webmanifest')) as Record<string, string>;
  const p = await openGame();
  const title = /<title>(.*)<\/title>/.exec(page)?.[1],
    loading = words(/<h1.*<\/h1>/.exec(page)![0]);
  assert.deepEqual(
    [title, app.name, app.short_name, loading],
    ['Star Melee', 'Star Melee', 'Star Melee', 'STAR MELEE'],
  );
  assert.ok(p.text('menu').includes('STAR MELEE'), p.text('menu').slice(0, 100));
});

test("no source file has the game's old name", () => {
  const files = readdirSync(new URL('../../src/', import.meta.url), { recursive: true, encoding: 'utf8' }).filter((f) =>
    /\.tsx?$/.test(f),
  );
  assert.deepEqual(
    files.filter((f) => /kirby melee/i.test(read(`src/${f}`))),
    [],
  );
});

test("the menu of a melee shows everyone's ships", async () => {
  const p = await openGame();
  p.game.setMode('melee');
  const { team } = p.game.picks[0];
  assert.ok(team.length > 0);
  for (const id of team) assert.ok(p.text('players').includes(p.game.ship(id).name), id);
  assert.doesNotMatch(p.text('players'), /surprise me/, 'no ship lists');
});

/** The menu of a melee between two people, and player i's pick in it. */
async function teamMenu(i: number) {
  const p = await openGame(),
    { game } = p;
  game.setMode('melee');
  game.seating.addSeat('player 2');
  game.seating.removeSeat(playerNumber(3));
  game.seating.removeSeat(playerNumber(2));
  return { p, game, pick: game.picks[i] };
}
/** The same with the player on their second ship. */
async function onSecondShip(i: number, down: string) {
  const m = await teamMenu(i);
  m.p.press(down);
  return m;
}
/** The same with the player gone up from there to the budget, and one press more. */
async function onBudget(i: number, up: string, down: string) {
  const m = await onSecondShip(i, down);
  for (let n = 0; n < 3; n++) m.p.press(up);
  return m;
}
const isOn = (p: BareGame, i: number, what: string) => p.assertSays('announcer', `Player ${i + 1} is on ${what}.`);
/** Press down far more often than there are rows. */
function goToTheBottom(p: BareGame, down: string): void {
  for (let n = 0; n < 20; n++) p.press(down);
}
function shrinkToTheSmallestBudget({ game }: BareGame, i: PlayerNumber): void {
  while (game.picks[i].budget > game.config.teams.minBudget) game.seating.stepBudget(i, -1);
}
/** All that player i has set of their team. */
const teamState = ({ game }: BareGame, i: number) => {
  const pick = game.picks[i];
  return [pick.team, pick.budget, game.seating.teamRow(pick), game.seating.keptOf(pick)];
};

for (const [i, [up, down, left, right, fire]] of [
  ['KeyW', 'KeyS', 'KeyA', 'KeyD', 'KeyF'],
  ['KeyI', 'KeyK', 'KeyJ', 'KeyL', 'Semicolon'],
].entries()) {
  const who = `player ${i + 1}`;

  test(`${who}'s down key moves to their second ship, on the screen and read out`, async () => {
    const { p, game, pick } = await teamMenu(i),
      [, second] = pick.team;
    p.assertNeverSays('announcer', `Player ${i + 1} is on`); // before any key
    p.press(down);
    isOn(p, i, game.ship(second).name);
    assert.ok(p.all('aria-current="true"').some((card) => card.includes(`data-tip-ship="${second}"`)));
  });

  test(`${who}'s fire key keeps the ship that they are on`, async () => {
    const { p, game, pick } = await onSecondShip(i, down);
    p.press(fire);
    assert.deepEqual(game.seating.keptOf(pick), [1]);
    p.assertSays('announcer', `${game.ship(pick.team[1]).name} (kept)`);
  });

  test(`${who}'s left and right keys draw the other ships anew, around the one that is kept`, async () => {
    const { p, pick } = await onSecondShip(i, down),
      { team } = pick;
    p.press(fire);
    const drawn: string[] = [];
    for (let n = 0; n < 5; n++) {
      p.press(n % 2 ? left : right);
      assert.equal(pick.team[1], team[1]);
      drawn.push(pick.team.join());
    }
    assert.ok(
      drawn.some((ships) => ships !== team.join()),
      'the others are drawn anew',
    ); // (one draw can repeat the team by chance)
  });

  test(`${who}'s fire key lets a kept ship go again`, async () => {
    const { p, game, pick } = await onSecondShip(i, down);
    p.press(fire);
    p.press(right);
    p.press(fire);
    assert.deepEqual(game.seating.keptOf(pick), []);
  });

  test(`${who} finds the budget above the first ship, and no further`, async () => {
    const { p } = await onBudget(i, up, down);
    isOn(p, i, 'the budget');
  });

  test(`${who}'s fire key keeps nothing on the budget`, async () => {
    const { p, game, pick } = await onBudget(i, up, down),
      { budget } = pick;
    p.press(fire);
    assert.deepEqual([game.seating.teamRow(pick), pick.budget, game.seating.keptOf(pick)], [0, budget, []]);
  });

  test(`${who}'s left and right keys change the budget by a step`, async () => {
    const { p, game, pick } = await onBudget(i, up, down),
      { budget } = pick,
      { budgetStep } = game.config.teams;
    p.press(right);
    assert.equal(pick.budget, budget + budgetStep);
    p.press(left);
    p.press(left);
    assert.equal(pick.budget, budget - budgetStep);
  });

  test(`${who}'s down key goes no further than the last ship`, async () => {
    const { p, game, pick } = await onBudget(i, up, down);
    goToTheBottom(p, down);
    assert.equal(game.seating.teamRow(pick), pick.team.length);
  });

  test(`${who} is left on the last ship when a smaller budget buys fewer`, async () => {
    const { p, game, pick } = await onBudget(i, up, down);
    goToTheBottom(p, down);
    shrinkToTheSmallestBudget(p, playerNumber(i));
    isOn(p, i, game.ship(pick.team.at(-1)!).name);
  });

  test(`none of ${who}'s keys touch the other player's team`, async () => {
    const { p, game } = await teamMenu(i),
      before = teamState(p, 1 - i),
      theirs = game.picks[1 - i].team;
    for (const key of [down, fire, right, left, right, left, right, fire, up, up, up, fire, right, left, left])
      p.press(key);
    goToTheBottom(p, down);
    shrinkToTheSmallestBudget(p, playerNumber(i));
    // (Not that the two teams differ: at the smallest budget both can draw the same one ship.)
    assert.deepEqual(teamState(p, 1 - i), before);
    assert.equal(game.picks[1 - i].team, theirs, 'and not drawn again, even to the same ships');
  });
}

test('what is kept counts for the team it was said of', async () => {
  const { game } = await openGame();
  game.setMode('melee');
  const [pick] = game.picks;
  for (const at of [2, 0, 99 /* no such ship */]) game.seating.toggleKeep(PLAYER_1, at);
  assert.deepEqual(game.seating.keptOf(pick), [0, 2]);
  game.seating.toggleKeep(PLAYER_1, 2);
  const [first] = pick.team;
  game.seating.stepBudget(PLAYER_1, 1);
  assert.deepEqual([pick.team[0], game.seating.keptOf(pick)], [first, [0]], 'a new budget redraws around it, too');
  pick.team = [...pick.team].reverse();
  assert.deepEqual(game.seating.keptOf(pick), []);
});

/** How a gauntlet goes, as the game tells it. */
const RULES = ['a map of 8 ever harder stops', 'Crew carries over'];
async function gauntletMenu() {
  const p = await openGame();
  p.game.setMode('gauntlet');
  return p;
}
async function howToPlay() {
  const p = await gauntletMenu();
  p.game.openSidePage('howToPlay');
  return p;
}
/** A gauntlet's first fight, paused. */
async function pausedFight() {
  const p = await gauntletMenu();
  p.game.startMatch({ seed: 1 });
  p.press('Escape');
  return p;
}

for (const mode of ['duel', 'melee', 'gauntlet'] as const)
  test(`the ${mode} menu leaves out how to fly`, async () => {
    const p = await openGame();
    p.game.setMode(mode);
    p.assertNeverSays('menu', 'In a fight', 'Esc pauses', 'toggles sound', 'changes ships and rules');
  });

test("the gauntlet's menu says how a gauntlet goes", async () => {
  (await gauntletMenu()).assertSays('menu', ...RULES);
});

test('the best gauntlet runs stand alone, without the rules', async () => {
  (await gauntletMenu()).board().assertNeverSays('leaderboard', 'crew', 'Upgrades', 'points');
});

test('How to play has the keys', async () => {
  const p = await openGame();
  p.game.openSidePage('howToPlay');
  p.assertSays('how-to-play', 'Esc pauses');
});

test('How to play says how a gauntlet goes too', async () => {
  (await howToPlay()).assertSays('how-to-play', ...RULES);
});

test('How to play has its two tabs and one button back to the menu', async () => {
  assert.deepEqual((await howToPlay()).buttons('how-to-play'), ['Basics', 'Modes', 'Back to the menu (Esc)']);
});

test('a pause leaves the keys to How to play, which it offers', async () => {
  const p = await pausedFight();
  assert.ok(p.shows('btn-how'));
  p.assertNeverSays('pause', 'toggles sound');
});

test('the sound button names its key', async () => {
  assert.match((await pausedFight()).html('id="sound-toggle"'), /title="[^"]*\(M\)"/);
});

/** The gauntlet's menu, with a gauntlet of a single fight. */
async function singleFight() {
  const { fights } = (await openGame()).game.config.gauntlet;
  const p = await openGame({ tweaks: { 'config/gauntlet.json': { fights: fights.slice(0, 1) } } });
  p.game.setMode('gauntlet');
  return p;
}

test('a gauntlet of a single fight is not told as several', async () => {
  const p = await singleFight();
  p.assertSays('menu', 'One computer ship. ');
  p.assertNeverSays('menu', 'computer ships');
});

test("How to play doesn't tell a gauntlet of a single fight as several", async () => {
  const p = await singleFight();
  p.game.openSidePage('howToPlay');
  p.assertSays('how-to-play', 'One computer ship. ');
});

/** The button that is pressed in the element with this id. */
const pressedIn = (p: BareGame, id: string) =>
  words(p.html(`id="${id}"`).match(/<button[^>]* aria-pressed="true".*?<\/button>/)![0]);

const hazardSwitch = (p: BareGame) => pressedIn(p, 'hazard-level');
/** Rocks' time to come back, in a duel started now. */
function rockRespawnInAFight({ game }: BareGame): number {
  game.startMatch({ ships: game.config.ships.slice(0, 2).map((s) => s.id), seed: 1 });
  return game.world!.game.asteroids.respawnDelay;
}
/** The options are open, and high hazards were picked there after a duel with the usual ones. `normal`: how long rocks took in that. */
async function highHazardsPicked() {
  const p = await openGame();
  p.game.showOptions(true);
  assert.equal(hazardSwitch(p), 'Normal');
  const normal = rockRespawnInAFight(p);
  assert.equal(normal, p.game.config.game.asteroids.respawnDelay);
  p.game.showMenu();
  p.game.showOptions(true);
  p.game.setArena({ hazards: 'high' });
  return { p, normal };
}

test("the hazards switch sets the arena's hazards for the next match", async () => {
  const { p, normal } = await highHazardsPicked();
  assert.equal(hazardSwitch(p), 'High');
  assert.equal(rockRespawnInAFight(p), normal / 2);
});

test('the browser remembers what the hazards switch is set to', async () => {
  const p = await (await highHazardsPicked()).p.nextVisit();
  p.game.showOptions(true);
  assert.equal(hazardSwitch(p), 'High');
});

/** A menu where ships, opponents, the mode and a budget have been changed, by mouse and by key. `start`: what it was set to before. */
async function changedMenu() {
  const p = await openGame(),
    start = shown(p);
  p.game.choose(PLAYER_1, 'red_marlin'); // by mouse
  p.press('KeyI'); // by key
  p.game.choosePilot(PLAYER_2, 'human');
  const duel = shown(p).picks;
  p.game.pickSides('free');
  p.game.seating.stepBudget(PLAYER_2, -1);
  return { p, start, duel, set: shown(p) };
}
/** The next visit from that browser, with `picks` in place of what it remembers of the menu. */
const nextVisit = (p: BareGame, picks?: string) =>
  openGame({ saved: { ...p.page.localStorage.all(), ...(picks && { [PICKS]: picks }) } });

test('the next visit starts with the mode, ships, opponents and budgets of the last', async () => {
  const { p, duel, set } = await changedMenu(),
    { ships, teams } = p.game.config,
    next = await nextVisit(p);
  assert.deepEqual(
    duel.map(({ ship, human }) => [ship, human]),
    [
      ['red_marlin', true],
      [ships[0].id, true],
    ],
  );
  assert.deepEqual(
    [set.mode, set.picks.map((c) => c.budget)],
    ['melee', [0, -1, 0].map((steps) => teams.defaultBudget + steps * teams.budgetStep)],
  );
  assert.deepEqual(shown(next), set);
  next.game.setMode('duel');
  assert.deepEqual(shown(next).picks, duel);
});

test('the team drawn on the next visit fits the budget', async () => {
  const { p, set } = await changedMenu(),
    next = await nextVisit(p);
  assert.ok(worth(next)[1] <= set.picks[1].budget);
});

for (const [mode, drawn] of [
  ['duel', 'every fight, rematches too'],
  ['gauntlet', 'every run'],
] as const) {
  test(`the Random card of a ${mode} says that a ship is drawn for ${drawn}`, async () => {
    const p = await openGame();
    p.game.setMode(mode);
    p.assertSays('players', 'Random', `A different ship is drawn for ${drawn}`);
  });
}

test('Random is remembered, but not a ship that is gone', async () => {
  const { p, start } = await changedMenu();
  const next = await nextVisit(
    p,
    JSON.stringify({ mode: 'duel', players: [{ ship: 'random' }, { ship: 'scrapped', human: false }] }),
  );
  assert.deepEqual(shown(next), { mode: 'duel', picks: [{ ...start.picks[0], ship: 'random' }, start.picks[1]] });
});

test('a remembered budget that is out of range is brought into it', async () => {
  const { p } = await changedMenu();
  const next = await nextVisit(p, JSON.stringify({ mode: 'melee', crowd: [{ budget: 1e9 }, { budget: -5 }] }));
  const { maxBudget, minBudget } = next.game.config.teams;
  assert.deepEqual(
    shown(next).picks.map((c) => c.budget),
    [maxBudget, minBudget],
  );
});

test("a memory of the menu that can't be read counts as none", async () => {
  const { p, start } = await changedMenu();
  assert.deepEqual(shown(await nextVisit(p, '[broken')), start);
});

/** The next visit after player 1 of a melee took a far bigger budget, with the usual one tweaked down since. */
async function biggerBudgetNextVisit(): Promise<BareGame> {
  const p = await openGame();
  p.game.setMode('melee');
  for (let i = 0; i < 60; i++) p.game.seating.stepBudget(PLAYER_1, 1);
  return p.nextVisit({ tweaks: { 'config/teams.json': { defaultBudget: 50 } } });
}

test('a bigger budget comes back with a team worth it', async () => {
  const p = await biggerBudgetNextVisit();
  assert.equal(shown(p).picks[0].budget, 300);
  const [big] = worth(p);
  assert.ok(big > 200, `${big}`);
});

test('a budget left alone follows the default', async () => {
  const p = await biggerBudgetNextVisit();
  assert.deepEqual(
    shown(p)
      .picks.slice(1)
      .map((c) => c.budget),
    [50, 50],
  );
  const [, small] = worth(p);
  assert.ok(small <= 50, `${small}`);
});

test('a budget chosen for a melee outlives a tweak that makes it the usual one, or no longer allows it', async () => {
  const p = await openGame(),
    { game } = p;
  game.setMode('melee');
  const retune = teamTweaker(game),
    before = game.picks[0].budget;
  game.seating.stepBudget(PLAYER_1, 1);
  const chosen = game.picks[0].budget,
    others = game.picks.slice(1).map(() => before);
  for (const tweak of [{ defaultBudget: chosen }, { maxBudget: before - 10 }, { minBudget: chosen + 50 }]) {
    retune(tweak);
    game.setSkill(PLAYER_2, game.picks[1].skill === 'hard' ? 'easy' : 'hard'); // any change saves the menu
    retune();
    assert.deepEqual(
      game.picks.map((c) => c.budget),
      [chosen, ...others],
      JSON.stringify(tweak),
    );
  }
  game.seating.stepBudget(PLAYER_1, -1); // back at the usual one: no choice any more
  retune({ defaultBudget: chosen });
  assert.equal(game.picks[0].budget, chosen);
  retune();
  assert.equal(game.picks[0].budget, before);
});

test('online there is no computer player, so no skill to choose', async () => {
  const p = await openGame();
  assert.match(p.text('players'), /Easy ?Normal ?Hard/);
  p.goOnline();
  assert.ok(p.shows('players'));
  assert.doesNotMatch(p.text('players'), /Easy ?Normal ?Hard/);
  const { skill } = p.game.picks[1];
  p.game.setSkill(PLAYER_2, 'hard');
  assert.equal(p.game.picks[1].skill, skill);
});

test('picks made by key are remembered', async () => {
  const p = await openGame(),
    before = shown(p).picks;
  for (const key of ['KeyS', 'Quote']) p.press(key);
  const { picks } = shown(p);
  assert.notEqual(picks[0].ship, before[0].ship);
  assert.notEqual(picks[1].human, before[1].human);
  assert.deepEqual(
    p.game.localChoices.players.map((c) => ({ ship: c?.ship, human: c?.human })),
    picks.map(({ ship, human }) => ({ ship, human })),
  );
});

const PICK = 'Tap a ship to pick it and see its stats.',
  TEAM = 'Tap a ship to see its stats. Keep the ones you like, and New redraws the rest.';
const hintHidden = (p: BareGame) => p.all('class="hint main')[0].includes('invisible');

for (const [where, set, said] of [
  ['a duel', () => {}, PICK],
  ['practice', (game) => game.setTarget(), PICK],
  ['a melee', (game) => game.setMode('melee'), TEAM],
  ['a gauntlet', (game) => game.setMode('gauntlet'), PICK],
  [
    'a gauntlet for two',
    (game) => {
      game.setMode('gauntlet');
      game.coop.setTogether(true);
    },
    PICK,
  ],
  [
    'the daily run',
    (game) => {
      game.setMode('gauntlet');
      game.gauntlet.setToday(true);
    },
    'Tap a ship to see its stats.',
  ],
] as [string, (game: BareGame['game']) => void, string][]) {
  test(`by touch the menu of ${where} says how to pick a ship there`, async () => {
    const p = await openGame({ touch: true });
    set(p.game);
    assert.deepEqual([p.all('class="hint main').map(words), hintHidden(p)], [[said], false]);
  });
}

test("by touch the campaign's menu, with no ship to pick, has no hint", async () => {
  const p = await openGame({ touch: true });
  p.game.setMode('campaign');
  assert.equal(hintHidden(p), true);
});

test('the menu says which AI model leads the pilot arena, with a link there, but not online', async () => {
  const p = await openGame(),
    link = () => p.all('id="arena-link"');
  assert.match(link()[0], /href="arena.html"/);
  const best = Math.max(...ARENA_PILOTS.filter((x) => x.maker).map((x) => x.rating)),
    { name } = ARENA_PILOTS.find((x) => x.maker && x.rating === best)!;
  assert.equal(words(link()[0]), `AI pilot arena ${name} leads`);
  p.goOnline();
  assert.deepEqual(link(), [], 'it would leave the game');
});

/** Which players are human, and whether player 2 is a target. */
const pilots = ({ game }: BareGame) => [
  ...game.picks.map((pick) => (pick.human ? 'human' : 'computer')),
  ...(game.practising ? ['target'] : []),
];

/** The menu on a phone or tablet. */
const touchMenu = () => openGame({ touch: true });

test('on a touch screen the menu starts with one human', async () => {
  assert.deepEqual(pilots(await touchMenu()), ['human', 'computer']);
});

/** What can be picked to fly for player i, in their column. */
const pilotButtons = (p: BareGame, i: number) =>
  [...p.html(`data-player="${i}"`).matchAll(/<button[^>]*>(Human|Computer|Target)</g)].map((m) => m[1]);

test('on a touch screen player 1 is a human or the computer', async () => {
  assert.deepEqual(pilotButtons(await touchMenu(), 0), ['Human', 'Computer']);
});

test('on a touch screen player 2 is the computer or a target, never a human', async () => {
  assert.deepEqual(pilotButtons(await touchMenu(), 1), ['Computer', 'Target']);
});

test('on a touch screen asking for a human as player 2 changes nothing', async () => {
  const p = await touchMenu();
  p.game.choosePilot(PLAYER_2, 'human');
  assert.deepEqual(pilots(p), ['human', 'computer']);
});

test('on a touch screen a target to practise on is no second human', async () => {
  const p = await touchMenu();
  p.game.setTarget();
  assert.deepEqual(pilots(p), ['human', 'computer', 'target']);
});

test('on a touch screen both players may be computers, to watch', async () => {
  const p = await touchMenu();
  p.game.choosePilot(PLAYER_1, 'computer');
  assert.deepEqual(pilots(p), ['computer', 'computer']);
});

test('a tablet with a keyboard has room for two from the first key press, even once touched again', async () => {
  const p = await openGame({ touch: true }),
    { game } = p;
  p.press('KeyS');
  p.page.window.send('pointerdown', { pointerType: 'touch' });
  assert.ok(game.touchUi);
  assert.deepEqual(pilotButtons(p, 1), ['Human', 'Computer', 'Target']);
  game.choosePilot(PLAYER_2, 'human');
  assert.deepEqual(pilots(p), ['human', 'human']);
});

/** A visit by touch, from a browser that remembers two humans from a keyboard. */
const touchVisit = () =>
  openGame({
    touch: true,
    saved: { [PICKS]: JSON.stringify({ mode: 'duel', players: [{ human: true }, { human: true }] }) },
  });
/** The same after playing online and leaving. */
async function backFromOnline() {
  const p = await touchVisit();
  p.goOnline();
  p.game.goingOnline.leave();
  return p;
}

test('a human remembered as player 2 alone is player 1 on a touch screen, with their own ship, against the same computer', async () => {
  const saved = {
    [PICKS]: JSON.stringify({
      mode: 'duel',
      players: [
        { ship: 'red_marlin', human: false, skill: 'easy' },
        { ship: 'talon_interceptor', human: true, skill: 'normal' },
      ],
    }),
  };
  const { game } = await openGame({ touch: true, saved });
  assert.deepEqual(
    game.picks.map(({ ship, human, skill }) => [ship, human, skill]),
    [
      ['talon_interceptor', true, 'normal'],
      ['red_marlin', false, 'easy'],
    ],
  );
});

test('a human remembered as player 2 of a duel does not change the ship picked for the gauntlet on a touch screen', async () => {
  const saved = {
    [PICKS]: JSON.stringify({
      mode: 'gauntlet',
      players: [
        { ship: 'red_marlin', human: false },
        { ship: 'talon_interceptor', human: true },
      ],
    }),
  };
  const p = await openGame({ touch: true, saved });
  assert.equal(p.game.pair[0].ship, 'red_marlin');
  assert.deepEqual(
    p.game.pair.map((pick) => pick.human),
    [true, false],
  );
});

test('two computers remembered are still two on a touch screen', async () => {
  const saved = { [PICKS]: JSON.stringify({ mode: 'duel', players: [{ human: false }, { human: false }] }) };
  assert.deepEqual(pilots(await openGame({ touch: true, saved })), ['computer', 'computer']);
});

test('two humans remembered from a keyboard are one on a touch screen', async () => {
  assert.deepEqual(pilots(await touchVisit()), ['human', 'computer']);
});

test('they are still one there after playing online', async () => {
  assert.deepEqual(pilots(await backFromOnline()), ['human', 'computer']);
});

test("the first press of player 2's key makes them human again, as the menu says it will", async () => {
  const p = await backFromOnline();
  p.press('Quote');
  assert.deepEqual(pilots(p), ['human', 'human']);
});

test('a first press of Enter starts the match as the menu shows it, with one human', async () => {
  const p = await touchVisit();
  p.press('Enter');
  assert.deepEqual(
    p.game.flyers.controllers.map((c) => 'human' in c),
    [true, false],
  );
});

/** Go online, pick all sorts of things there, and leave. */
function pickOnlineAndLeave(p: BareGame): void {
  const { game } = p;
  p.goOnline();
  game.choose(PLAYER_1, 'red_marlin');
  Object.assign(game.picks[1], { ship: 'hex_bloom' });
  game.setMode('melee');
  game.seating.stepBudget(PLAYER_1, -1);
  p.press('KeyS');
  game.goingOnline.leave();
}

test('what is picked online is neither kept nor remembered', async () => {
  const p = await openGame(),
    { game } = p;
  const first = shown(p);
  pickOnlineAndLeave(p);
  assert.deepEqual(shown(p), first, 'with nothing chosen before');
  assert.equal(localStorage.getItem(PICKS), null);
  game.choose(PLAYER_2, 'talon_interceptor');
  game.choosePilot(PLAYER_2, 'human');
  const mine = shown(p),
    before = localStorage.getItem(PICKS);
  pickOnlineAndLeave(p);
  assert.deepEqual(shown(p), mine);
  assert.equal(localStorage.getItem(PICKS), before);
});

test('Cancel in Play online leaves the picks as they were', async () => {
  const p = await openGame(),
    { game } = p;
  game.choose(PLAYER_2, 'red_marlin');
  game.choosePilot(PLAYER_2, 'human');
  game.lobby.open();
  game.goingOnline.leave();
  const { ship, human } = game.picks[1];
  assert.deepEqual({ ship, human }, { ship: 'red_marlin', human: true });
});

test("on the menu a screen reader is told each player's ship and who flies it", async () => {
  const p = await openGame(),
    { game } = p,
    { id, name } = game.config.ships[3];
  game.choose(PLAYER_2, id);
  assert.ok(p.all('aria-current="true"')[1].includes(`data-id="${id}"`));
  p.assertSays('announcer', `Player 2: ${name}, computer (Easy).`);
  p.press('Quote');
  p.assertSays('announcer', `Player 2: ${name}, human.`); // who flies it, too
});

/** What a screen reader is to hear of player 1 in a melee: the budget and the team. */
const player1InAMelee = ({ game }: BareGame) =>
  `Player 1: ${game.picks[0].budget} points, ${game.picks[0].team.map((id) => game.ship(id).name).join(', ')}, human.`;

test("in a melee a screen reader is told each player's budget and team", async () => {
  const p = await openGame(),
    { game } = p;
  game.setMode('melee');
  const { budget } = game.picks[0];
  p.assertSays('announcer', player1InAMelee(p));
  game.seating.stepBudget(PLAYER_1, 1);
  assert.ok(game.picks[0].budget > budget);
  p.assertSays('announcer', player1InAMelee(p));
});

for (const use of ['pause', 'mute'] as const) {
  test(`a key that is for the mode and for this switches the mode on the menu: ${use}`, async () => {
    const p = await openGame({ tweaks: { 'config/controls.json': { [use]: 'KeyT' } } }),
      { mode } = p.game;
    p.press('KeyT');
    assert.notEqual(p.game.mode, mode);
  });
}

test("a note among a player's keys does not take the mode key", async () => {
  const { game } = await openGame({
    tweaks: {
      'config/controls.json': {
        players: [
          {
            thrust: 'KeyW',
            down: 'KeyS',
            left: 'KeyA',
            right: 'KeyD',
            primary: 'KeyF',
            secondary: 'KeyG',
            _old: 'KeyT',
          },
          { thrust: 'ArrowUp', left: 'ArrowLeft', right: 'ArrowRight', primary: 'Period', secondary: 'Slash' },
        ],
      },
    },
  });
  assert.equal(game.modeKey, 'KeyT');
});

/** What is said of adding the game to the home screen, without the button that closes it. */
const homeHints = (p: BareGame) => p.all('class="home-hint').map((html) => words(html).replace(/ ?✕$/, ''));

const iPhone = (browser: string) =>
  `Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) ${browser}`;
const PLAIN = 'For full screen: Share → Add to Home Screen',
  DOTS = 'For full screen: ••• → Share → Add to Home Screen';

for (const [browser, userAgent, tip] of [
  ['Chrome on an iPhone', iPhone('CriOS/143.0.7499.92 Mobile/15E148 Safari/604.1'), PLAIN],
  ['Firefox on an iPhone', iPhone('FxiOS/146.0 Mobile/15E148 Safari/605.1.15'), PLAIN],
  ['Edge on an iPhone (Version 18)', iPhone('Version/18.0 EdgiOS/143.0.3650.75 Mobile/15E148 Safari/604.1'), PLAIN],
  ['Edge on an iPhone (Version 26)', iPhone('Version/26.0 EdgiOS/143.0.3650.75 Mobile/15E148 Safari/604.1'), PLAIN],
  [
    'Edge on an iPhone (Version after its own name)',
    iPhone('EdgiOS/143.0.3650.75 Version/26.0 Mobile/15E148 Safari/604.1'),
    PLAIN,
  ],
  ['Safari 18.5 on an iPhone', iPhone('Version/18.5 Mobile/15E148 Safari/604.1'), PLAIN],
  ['Safari 26 on an iPhone', iPhone('Version/26.0 Mobile/15E148 Safari/604.1'), DOTS],
  ["a browser inside an app, which can't add it,", iPhone('Mobile/15E148 Instagram 400.0.0'), null],
  [
    'Chrome on Android',
    'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36',
    null,
  ],
] as const) {
  test(`${browser} ${tip ? `says to add the game to the home screen with "${tip.slice('For full screen: '.length)}"` : 'says nothing of the home screen'}, on the menu and in a pause`, async () => {
    const p = await openGame({ userAgent });
    assert.deepEqual(homeHints(p), tip ? [tip] : [], 'menu');
    p.game.startMatch({ seed: 1 });
    p.tick();
    p.game.togglePause();
    assert.deepEqual(homeHints(p), tip ? [tip] : [], 'paused');
  });
}

test('a touch screen held upright is asked to turn its device, which may be a tablet', async () => {
  const p = await openGame();
  p.assertSays('rotate-note', 'Turn your device sideways to play.');
});

test('the ship list names both abilities of each ship', async () => {
  const p = await openGame(),
    { name, primary, secondary } = p.game.shipById('talon_interceptor')!;
  p.assertSays('players', name, `${primary!.name} · ${secondary!.name}`);
});

/** A paused duel, whose sheets show each ship in full. */
async function pausedDuel() {
  const p = await openGame();
  p.game.startMatch({ ships: ['ravager_hulk', 'hex_bloom'], seed: 1 });
  p.press('Escape');
  return p;
}

test("a ship's card names its abilities without saying what kind each is inside", async () => {
  const p = await pausedDuel();
  p.assertSays('pause', 'Special: Boarding Harpoons', 'Special: Shutdown Field');
  p.assertNeverSays('pause', 'summon', 'projectile');
});

/** How many ships' cards have a picture, or room for one that isn't drawn yet. */
const pictures = (p: BareGame) => p.html('id="pause"').split('class="portrait').length - 1;

test("each ship's card has a place for its picture", async () => {
  assert.equal(pictures(await pausedDuel()), 2);
});

test("a phone's cards have no picture, for want of room", async () => {
  const p = await openGame({ touch: true });
  p.page.window.innerHeight = 390;
  p.game.startMatch({ seed: 1 });
  p.press('Escape');
  assert.equal(pictures(p), 0);
});

/** What a screen reader calls each player's or team's column of the menu: the heading that each group is named by. */
const columns = (p: BareGame) =>
  p.all('role="group"').flatMap((tag) => {
    const by = /aria-labelledby="([^"]*)"/.exec(tag);
    return by ? [p.text(by[1])] : [];
  });

test("each player's column of a duel is a group named after them", async () => {
  const p = await openGame();
  assert.deepEqual(columns(p), ['Player 1', 'Player 2']);
});

/** The menu of a melee with these sides. */
async function melee(sides: 'free' | 'teams') {
  const p = await openGame();
  p.game.setMode('melee');
  p.game.seating.setSides(sides);
  return p;
}

test("each player's column of a free for all is a group named after them", async () => {
  const p = await melee('free');
  assert.deepEqual(columns(p).slice(0, 2), ['Player 1', 'Computer 2']);
});

test("each team's column is a group named after the team", async () => {
  const p = await melee('teams');
  assert.deepEqual(columns(p), ['Blue team', 'Orange team']);
});

/** The name a screen reader gives the first button that shows `sign`. */
const called = (p: BareGame, sign: string) =>
  new RegExp(`<button[^>]*aria-label="([^"]*)"[^>]*>${sign}</button>`).exec(p.html('id="players"'))?.[1];

test("the budget's minus button is called Lower budget, and its plus button Raise budget", async () => {
  const p = await melee('free');
  assert.deepEqual([called(p, '−'), called(p, '\\+')], ['Lower budget', 'Raise budget']);
});

/** A message is up, by touch or not. */
async function told({ touch = true } = {}) {
  const p = await openGame({ touch });
  p.game.toast('Something to know.');
  return p;
}
const mayClose = (p: BareGame) => p.shows('btn-toast-close');

test('by touch, a message in the menu can be closed', async () => assert.ok(mayClose(await told())));

test('a message on a computer has nothing to close it with', async () => {
  const p = await told({ touch: false });
  assert.deepEqual([p.shows('toast'), mayClose(p)], [true, false]);
});

test("a message can't be closed in a fight, where thumbs come down anywhere", async () => {
  const p = await told();
  p.game.startMatch();
  p.game.toast('Something to know.');
  assert.deepEqual([p.shows('toast'), mayClose(p)], [true, false]);
});

test('a message goes away by itself', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const p = await told();
  t.mock.timers.tick(5999);
  assert.ok(p.shows('toast'));
  t.mock.timers.tick(1);
  assert.ok(!p.shows('toast'));
});
