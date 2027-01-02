// What the usage service is told of a match (src/match/match-usage.ts), from the real game in Node.
// Online: unit/src/online/online.match-usage.test.ts. How it is sent: unit/src/app/usage-sender.test.ts. What the service does with it: unit/services/usage/cloudflare/worker.test.ts.
import { options as sentry } from '../../unit/src/telemetry/fakes/reports.ts'; // (first: see there)
import '../../unit/support/chance.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, type BareGame } from '../support/bare-game.ts';
import { arkAt, campaign, fightTheFlagship, planetWon } from '../support/campaign-game.ts';
import { ODD_SHIP } from '../support/odd-ship.ts';
import { loadConfig } from '../../src/config/config.ts';
import { readJson } from '../../unit/support/helpers.ts';
import { equip } from '../../unit/src/campaign/equipped.ts';
import { unhurt } from '../../unit/src/sim/arena.ts';
import { NORMAL_CUSTOM } from '../../src/sim/world/custom-hazards.ts';
import { graftOf } from '../../src/fight-setup/improvements.ts';
import { wrongInUsage, type FightShipRow } from '../../src/telemetry/usage-rows.ts';
import { setOwnShips } from '../../src/telemetry/telemetry.ts';
import type { SentMatch } from '../../src/match/match-usage.ts';
import { BLUE_TEAM, OURS, THEIRS } from '../../src/sim/world/sides.ts';
import { PLAYER_1, PLAYER_2 } from '../../src/config/players.ts';
import { shipNumber } from '../../src/sim/world/seats.ts';

// ---------------------------------------------------------------- situations

const shipped = loadConfig(readJson);
type Options = Parameters<typeof openGame>[0];
/** What this game says of each match from now on. */
function sentBy(p: BareGame): SentMatch[] {
  const sent: SentMatch[] = [];
  p.game.sendUsage = (match) => {
    sent.push(match);
  };
  setOwnShips(p.game.config.ships.map((s) => s.id)); // (as the page does)
  return sent;
}
/** The game, and what it says of each match. */
async function opened(options?: Options): Promise<{ p: BareGame; sent: SentMatch[] }> {
  const p = await openGame(options);
  return { p, sent: sentBy(p) };
}
const EXPLORER = 'concord_explorer',
  TALON = 'talon_interceptor';
/** A duel against the computer that has begun, between ships that were chosen. */
async function duel(options?: Options) {
  const o = await opened(options),
    { game } = o.p;
  game.choose(PLAYER_1, EXPLORER);
  game.choose(PLAYER_2, TALON);
  game.startMatch();
  return o;
}
/** ...and that player 1 has won. */
async function wonDuel(options?: Options) {
  const o = await duel(options);
  o.p.destroy(1);
  return { ...o, match: o.sent[0], ships: o.sent[0].fights[0].ships };
}
/** A melee of these sides that has begun. */
async function melee(sides: 'free' | 'teams' | 'pve', set: (p: BareGame) => void = () => {}) {
  const o = await opened();
  o.p.game.setMode('melee');
  o.p.game.seating.setSides(sides);
  set(o.p);
  o.p.game.startMatch();
  return o;
}
/** The one match that was sent when the player quit. */
function quit({ p, sent }: { p: BareGame; sent: SentMatch[] }): SentMatch {
  p.game.quitMatch();
  assert.equal(sent.length, 1);
  return sent[0];
}
/** Play on until the countdown is over. */
const pastCountdown = (p: BareGame) => p.tickUntil(() => p.game.startsIn <= 0, 200);
/** Take the first of each choice between two fights of a gauntlet (a repair or an upgrade, and the way on), until the next one begins. */
function onToTheNextFight({ game }: BareGame): void {
  while (game.state === 'between') game.gauntlet.choose(0);
}
/** Counts from here how often the first ship uses each of its abilities. */
function countUses(game: BareGame['game']): { primary: number; secondary: number } {
  const uses = { primary: 0, secondary: 0 },
    me = game.world!.ships[0].id,
    on = game.world!.onEvent!;
  game.world!.onEvent = (ev, w) => {
    if (ev.type === 'ability' && ev.id === me) uses[ev.slot]++;
    on(ev, w);
  };
  return uses;
}
/** Whether the service would take it. */
const wrong = (match: SentMatch) =>
  wrongInUsage({ is_trial: true, visit: {}, match }).filter((c) => !c.startsWith('visit.'));
const each = <K extends keyof FightShipRow>(ships: FightShipRow[], column: K) => ships.map((s) => s[column]);

// ---------------------------------------------------------------- a duel

test('a duel is sent once, when it ends', async () => {
  const { p, sent } = await wonDuel();
  p.game.quitMatch();
  assert.deepEqual(
    sent.map((m) => m.was_finished),
    [true],
  );
});

test('nothing is sent before it ends', async () => {
  const { p, sent } = await duel();
  p.tick(60);
  assert.deepEqual(sent, []);
});

test('a rematch is another match', async () => {
  const { p, sent } = await wonDuel();
  p.game.startMatch();
  p.destroy(0);
  assert.equal(new Set(sent.map((m) => m.match_id)).size, 2);
});

test('an error during a match has the id that the match is sent with', async () => {
  const { p, sent } = await duel(),
    { match } = sentry.beforeSend({}).tags;
  p.destroy(0);
  assert.equal(match, sent[0].match_id);
});

test("an error on the result screen still has the match's id", async () => {
  const { match } = await wonDuel();
  assert.equal(sentry.beforeSend({}).tags.match, match.match_id);
});

test("an error while the result's replay plays has the match's id too", async () => {
  const { p, match } = await wonDuel();
  p.game.rewatch.watch();
  p.tickUntil(() => !!p.game.resultWorld, 600);
  assert.equal(sentry.beforeSend({}).tags.match, match.match_id);
});

test('an error back on the menu has no match', async () => {
  const { p } = await wonDuel();
  p.game.showMenu();
  assert.ok(!('match' in sentry.beforeSend({}).tags));
});

test("an error as a rematch is set up does not have the last match's id", async () => {
  const { p } = await wonDuel();
  let tags = {};
  const { resolveShips } = p.game;
  p.game.resolveShips = () => {
    tags = sentry.beforeSend({}).tags;
    return resolveShips.call(p.game);
  };
  p.game.startMatch();
  assert.ok('state' in tags && !('match' in tags), JSON.stringify(tags));
});

test("an error on the campaign's map does not have the last fight's id", async () => {
  const { p } = await planetWon();
  p.game.startMatch();
  assert.equal(p.game.state, 'between');
  assert.ok(!('match' in sentry.beforeSend({}).tags));
});

test('an error as the next fight of a gauntlet is built has the id of its match', async () => {
  const { p } = await opened(),
    { game } = p;
  game.setMode('gauntlet');
  game.startMatch({ seed: 1 });
  const { id } = game.usage!;
  game.newWorld([{ ship: game.config.ships[0], human: true }, { ship: game.config.ships[1] }], 2);
  assert.equal(sentry.beforeSend({}).tags.match, id);
});

test('a duel says who played it, and that it is one', async () => {
  const { match: m } = await wonDuel();
  assert.deepEqual(
    [m.mode, m.melee_sides, m.browser_role, m.shared_online_match_id, m.human_count, m.computer_count],
    ['melee', 'duel', 'local', null, 1, 1],
  );
});

test('options that a duel does not have are not applicable', async () => {
  const { match: m } = await wonDuel();
  assert.deepEqual(
    [m.team_goal, m.difficulty, m.fights[0].mission_id, m.fights[0].gauntlet_stop_kind],
    Array(4).fill('not-applicable'),
  );
});

test('each ship of a fight is told by its id and its score', async () => {
  const { p, ships } = await wonDuel();
  assert.deepEqual(each(ships, 'ship_id'), [EXPLORER, TALON]);
  assert.deepEqual(
    each(ships, 'ship_score'),
    [EXPLORER, TALON].map((id) => p.game.ship(id).score),
  );
});

test('each ship of a fight says who flew it, a computer with its skill', async () => {
  const { p, sent } = await opened();
  p.game.picks[1].skill = 'hard';
  p.game.startMatch();
  p.destroy(1);
  assert.deepEqual(each(sent[0].fights[0].ships, 'pilot_kind'), ['human', 'computer-hard']);
});

test('the ship that is left has won, and the other lost', async () => {
  assert.deepEqual(each((await wonDuel()).ships, 'fight_result'), ['won', 'lost']);
});

test('a fight that nobody survived is a draw for both', async () => {
  const { p, sent } = await duel();
  p.destroy(0, 1);
  assert.deepEqual(each(sent[0].fights[0].ships, 'fight_result'), ['draw', 'draw']);
});

test('each ship has the crew that it began and ended with, in percent', async () => {
  const { p, sent } = await duel(),
    [me] = p.game.world!.ships;
  me.crew = me.cfg.crew / 4;
  unhurt([me]);
  p.destroy(1);
  assert.deepEqual(
    [each(sent[0].fights[0].ships, 'crew_percent_at_start'), each(sent[0].fights[0].ships, 'crew_percent_at_end')],
    [
      [100, 100],
      [25, 0],
    ],
  );
});

test('a ship is alive until it is destroyed, and no longer', async () => {
  const o = await melee('free'),
    { p } = o,
    { world } = p.game;
  p.tickUntil(() => world!.time > 3, 400);
  p.strike(1);
  p.tickUntil(() => world!.time > 9, 600);
  const [first, next] = quit(o).fights[0].ships.filter((s) => s.seat_number === 1);
  assert.equal(first.seconds_alive, 3);
  assert.ok(next.seconds_alive >= 1 && next.seconds_alive <= 6, `${next.seconds_alive}`);
});

test('a fight names what its arena is round', async () => {
  const o = await opened();
  o.p.game.setArena({ hazards: { ...NORMAL_CUSTOM, centre: 'star' } });
  o.p.game.startMatch();
  assert.equal(quit(o).fights[0].central_body_kind, 'star');
});

test('the uses of both abilities are counted, by ship', async () => {
  const { p, sent } = await opened(),
    { game } = p;
  game.choose(PLAYER_1, TALON);
  game.startMatch();
  const uses = countUses(game),
    { primary, secondary } = game.config.controls.players[0];
  pastCountdown(p);
  p.holdFor(primary, 60);
  p.holdFor(secondary, 60);
  game.quitMatch();
  const [mine] = sent[0].fights[0].ships;
  assert.ok(uses.primary > 0 && uses.secondary > 0, JSON.stringify(uses));
  assert.deepEqual([mine.primary_ability_uses, mine.special_ability_uses], [uses.primary, uses.secondary]);
});

test('an ability that is held on counts once each time', async () => {
  const { p, sent } = await duel(),
    { game } = p,
    { primary } = game.config.controls.players[0]; // (the Explorer's Lance Beam)
  pastCountdown(p);
  for (let i = 0; i < 2; i++) {
    p.holdFor(primary, 30);
    p.tick(5);
  }
  game.quitMatch();
  assert.equal(sent[0].fights[0].ships[0].primary_ability_uses, 2);
});

test('a burst counts once, however many volleys it has', async () => {
  const { p, sent } = await opened(),
    { game } = p,
    { primary } = game.config.controls.players[0];
  game.choose(PLAYER_1, 'torch_corvette');
  game.startMatch();
  pastCountdown(p);
  p.holdFor(primary, 3);
  p.tick(60);
  game.quitMatch();
  assert.equal(sent[0].fights[0].ships[0].primary_ability_uses, 1);
});

test('a ship that flew into something is told what that was', async () => {
  const { p, sent } = await duel(),
    [me] = p.game.world!.ships;
  pastCountdown(p);
  p.game.world!.damageShip(me, 999, { crash: { what: 'asteroid', speed: 99 } });
  p.tickUntil(() => sent.length > 0, 600);
  assert.equal(sent[0].fights[0].ships[0].destroyed_by, 'asteroid');
});

test('a ship that shot another down is named as what destroyed it', async () => {
  const { p, sent } = await duel(),
    w = p.game.world!;
  w.damage(w.ships[1], 10_000, { at: { x: 0, y: 0 }, from: w.ships[0] });
  p.tickUntil(() => sent.length > 0, 600);
  assert.deepEqual(each(sent[0].fights[0].ships, 'destroyed_by'), ['nothing', EXPLORER]);
});

// ---------------------------------------------------------------- matches that are left

test('a duel that is quit was not finished, and its fight has no result', async () => {
  const o = await duel();
  o.p.tick(120);
  const m = quit(o);
  assert.deepEqual([m.was_finished, each(m.fights[0].ships, 'fight_result')], [false, ['unfinished', 'unfinished']]);
});

test('a duel is sent when the page closes', async () => {
  const { p, sent } = await duel();
  p.tick(120);
  p.leave();
  assert.deepEqual(
    sent.map((m) => [m.was_finished, m.seconds_played]),
    [[false, 2]],
  );
});

test('closing the page on a result sends nothing more', async () => {
  const { p, sent } = await wonDuel();
  p.leave();
  assert.equal(sent.length, 1);
});

test('a gauntlet that Back brings back is told once, as it was when the page went', async () => {
  const { p, sent } = await opened(),
    { game } = p;
  game.setMode('gauntlet');
  game.startMatch();
  p.destroy(1);
  p.leave(true);
  onToTheNextFight(p);
  p.destroy(0);
  assert.deepEqual(
    sent.map((m) => m.fights.length),
    [1],
  );
});

test('the menu, with its demo fight, is no match', async () => {
  const { p, sent } = await opened();
  p.tick(120);
  p.leave();
  assert.deepEqual(sent, []);
});

// ---------------------------------------------------------------- options, settings and tweaks

test('the hazards of the menu are sent as they are picked', async () => {
  const o = await opened();
  o.p.game.setArena({ hazards: 'high' });
  o.p.game.startMatch();
  assert.equal(quit(o).hazard_level, 'high');
});

test('a game without tweaks names none', async () =>
  assert.deepEqual((await wonDuel()).match.tweaked_field_names_json, []));

test('tweaks are sent by the names of their fields, without their values', async () => {
  const { match } = await wonDuel({ tweaks: { 'config/game.json': { physics: { absoluteMaxSpeed: 899 } } } });
  assert.deepEqual(match.tweaked_field_names_json, ['game.physics.absoluteMaxSpeed']);
});

test('more tweaks than there is room for are cut off', async () => {
  const { p, sent } = await opened();
  p.game.usageFromPage = () => ({
    changed_settings_json: {},
    tweaked_field_names_json: Array(400).fill('ships/concord_explorer.primary.damage'),
  });
  p.game.startMatch();
  p.destroy(0);
  assert.deepEqual(wrong(sent[0]), []);
  assert.ok(sent[0].tweaked_field_names_json.length > 100);
});

test('the names that players give their own ships are not sent', async () => {
  const { p, sent } = await duel();
  setOwnShips([TALON]);
  p.game.startMatch();
  p.destroy(0);
  const { ships } = sent.at(-1)!.fights[0];
  assert.deepEqual(
    [each(ships, 'ship_id'), each(ships, 'ship_score')],
    [
      ['custom', TALON],
      [null, p.game.ship(TALON).score],
    ],
  );
});

test('the special rule is sent', async () => {
  const o = await opened();
  o.p.game.setArena({ rule: 'slippery' });
  o.p.game.startMatch();
  assert.equal(quit(o).special_rule, 'slippery');
});

test('in a tweaked game, the name of a special rule is not sent', async () => {
  const {
      game: { arenaRules },
    } = shipped,
    own = { ...arenaRules[0], id: 'my_secret' };
  const o = await opened({ tweaks: { 'config/game.json': { arenaRules: [...arenaRules, own] } as never } });
  o.p.game.setArena({ rule: 'my_secret' });
  o.p.game.startMatch();
  assert.equal(quit(o).special_rule, 'tweaked');
});

test('a saved choice of a rule whose tweak is gone counts as none', async () => {
  const o = await opened();
  o.p.game.arena.rule = 'my_secret';
  o.p.game.startMatch();
  assert.equal(quit(o).special_rule, 'none');
});

test("hazards of a player's own are sent as those that are not as usual", async () => {
  const o = await opened();
  o.p.game.setArena({ hazards: { ...NORMAL_CUSTOM, asteroids: 'many' } });
  o.p.game.startMatch();
  const m = quit(o);
  assert.deepEqual(
    [m.hazard_level, m.other_changed_options_json],
    ['custom', { customHazards: { asteroids: 'many' } }],
  );
});

test('a planet that changes is told of', async () => {
  const m = quit(await melee('free', (p) => p.game.setArena({ changing: true })));
  assert.equal(m.has_changing_central_body, true);
});

for (const [what, change, name] of [
  ['a budget', (p) => p.game.seating.stepBudget(PLAYER_1, 1), 'budgets'],
  ['a ship that is kept', (p) => p.game.seating.toggleKeep(PLAYER_1, 0), 'shipsKept'],
] as [string, (p: BareGame) => void, string][]) {
  test(`${what} that was changed in a free-for-all is told of`, async () => {
    assert.deepEqual(Object.keys(quit(await melee('free', change)).other_changed_options_json), [name]);
  });
}

test('a wingman in the gauntlet is told of, with how well it flies', async () => {
  const o = await opened();
  o.p.game.setMode('gauntlet');
  o.p.game.coop.addWingman();
  o.p.game.setSkill(PLAYER_2, 'hard');
  o.p.game.startMatch();
  assert.deepEqual(quit(o).other_changed_options_json, { wingman: 'hard' });
});

test('extra points of a team are told of', async () => {
  const m = quit(await melee('teams', (p) => p.game.seating.stepSideBudget(BLUE_TEAM, 1)));
  const { extraPoints } = m.other_changed_options_json as { extraPoints: number[] };
  assert.ok(extraPoints[0] > 0 && !extraPoints[1], `${extraPoints}`);
});

test('the volume and a muted sound are sent as settings', async () => {
  const { p, sent } = await duel();
  p.game.sound.volume = 0.504;
  p.game.sound.muted = true;
  p.game.startMatch();
  p.destroy(0);
  assert.deepEqual(sent.at(-1)!.changed_settings_json, { volume: 0.5, muted: true });
});

test('a setting that is not as it comes is sent, and others are not', async (t) => {
  const { setSetting } = await import('../../src/settings/settings.ts');
  const { p, sent } = await duel();
  t.after(() => setSetting('jokes', true));
  setSetting('jokes', false);
  p.game.startMatch();
  p.destroy(0);
  assert.deepEqual(sent.at(-1)!.changed_settings_json, { jokes: false });
});

// ---------------------------------------------------------------- the other ways to play

test('practice names no target, only the ship that is flown', async () => {
  const { p, sent } = await opened();
  p.game.choose(PLAYER_1, EXPLORER);
  p.game.setTarget();
  p.game.startMatch();
  p.tick(60);
  p.game.quitMatch();
  assert.deepEqual(
    [sent[0].mode, sent[0].melee_sides, sent[0].computer_count, each(sent[0].fights[0].ships, 'ship_id')],
    ['practice', 'not-applicable', 0, [EXPLORER]],
  );
});

test('a ship that was swapped for another in practice was flown until then', async () => {
  const o = await opened(),
    { p } = o;
  p.game.setTarget();
  p.game.startMatch();
  p.tickUntil(() => p.game.world!.time > 2, 400);
  p.press('KeyN');
  p.tickUntil(() => p.game.world!.time > 7, 400);
  assert.deepEqual(each(quit(o).fights[0].ships, 'seconds_alive'), [2, 5]);
});

test('the service would take a very long practice, without its last ships', async () => {
  const o = await opened(),
    { p } = o;
  p.game.setTarget();
  p.game.startMatch();
  for (let i = 0; i < 405; i++) p.press('KeyN');
  const m = quit(o);
  assert.deepEqual([m.fights[0].ships.length, wrong(m)], [400, []]);
});

test('a free-for-all has a seat for each player, on a team of its own', async () => {
  const o = await melee('free'),
    seats = o.p.game.seating.crowd.length,
    m = quit(o),
    { ships } = m.fights[0];
  assert.deepEqual([m.mode, m.melee_sides, m.human_count + m.computer_count], ['melee', 'free', seats]);
  assert.equal(new Set(each(ships, 'team_number')).size, seats);
});

test('the ship that a player gets after a loss is their second', async () => {
  const o = await melee('free'),
    { p } = o;
  pastCountdown(p);
  p.strike(1);
  p.tickUntil(() => !p.game.world!.ships[1].alive, 60);
  p.tickUntil(() => p.game.world!.ships[1].alive, 1200);
  const { ships } = quit(o).fights[0];
  assert.deepEqual(
    ships.filter((s) => s.seat_number === 1).map((s) => [s.ship_number_in_seat, s.crew_percent_at_end > 0]),
    [
      [0, false],
      [1, true],
    ],
  );
});

test('two teams say what they fight for', async () => {
  const m = quit(await melee('teams'));
  assert.deepEqual(
    [m.melee_sides, m.team_goal, new Set(each(m.fights[0].ships, 'team_number')).size],
    ['teams', 'last', 2],
  );
});

for (const kind of ['tug', 'convoy', 'tow'] as const) {
  test(`two teams with the goal ${kind} say so`, async () => {
    assert.equal(quit(await melee('teams', (p) => p.game.seating.setGoal({ kind }))).team_goal, kind);
  });
}

test('a duel has no team goal, though two teams had one before it', async () => {
  const o = await opened(),
    { game } = o.p;
  game.setMode('melee');
  game.seating.setSides('teams');
  game.setMode('duel');
  game.startMatch();
  assert.equal(quit(o).team_goal, 'not-applicable');
});

test('a mission whose ship to protect was destroyed is lost, not drawn', async () => {
  const { p, sent } = await melee('pve', (g) => g.game.seating.setMission({ id: 'jump-ship' })),
    world = p.game.world!;
  world.wards = [];
  p.tickUntil(() => sent.length > 0, 900);
  assert.deepEqual([...new Set(each(sent[0].fights[0].ships, 'fight_result'))], ['lost']);
});

test('a mission against the computer says which, and how hard', async () => {
  const o = await melee('pve'),
    { mission } = o.p.game.seating,
    m = quit(o);
  assert.deepEqual(
    [m.melee_sides, m.difficulty, m.fights[0].mission_id],
    ['pve', mission.level, o.p.game.melee.mission?.id ?? mission.id],
  );
});

test('in tweaked missions, the name of the one that is flown is not sent', async () => {
  const o = await opened({ tweaks: { 'config/missions.json': { wards: { hp: 9 } } as never } });
  o.p.game.setMode('melee');
  o.p.game.seating.setSides('pve');
  o.p.game.startMatch();
  assert.equal(quit(o).fights[0].mission_id, 'tweaked');
});

test('a fight that the computer flies alone says so', async () => {
  const { p, sent } = await opened();
  p.game.startMatch({ ships: [EXPLORER, TALON], humans: [false, false], seed: 1 });
  p.destroy(1);
  assert.deepEqual([sent[0].human_count, sent[0].computer_count], [0, 2]);
});

test('an upgrade is named from the fight after it was taken on', async () => {
  const { p, sent } = await opened(),
    { game } = p;
  game.setMode('gauntlet');
  game.startMatch();
  p.destroy(1);
  const { offers } = game.gauntlet.run!,
    at = offers.findIndex((o) => 'upgrade' in o),
    taken = offers[at];
  game.gauntlet.choose(at);
  onToTheNextFight(p);
  p.destroy(0);
  assert.ok('upgrade' in taken);
  assert.deepEqual(
    sent[0].fights.map((f) => f.ships[0].upgrade_ids_json),
    [[], [taken.upgrade.id]],
  );
});

test('a gauntlet says what each stop is', async () => {
  const { p, sent } = await opened(),
    { game } = p;
  game.setMode('gauntlet');
  game.startMatch();
  const { stop } = game.gauntlet.run!;
  game.quitMatch();
  assert.equal(sent[0].fights[0].gauntlet_stop_kind, stop.kind);
});

test('a mission on the way of a gauntlet is named', async () => {
  const o = await opened(),
    { game } = o.p,
    { gauntlet } = game.config,
    [mission] = gauntlet.missions;
  gauntlet.missions = [mission];
  gauntlet.fights[0].stops = ['mission'];
  game.setMode('gauntlet');
  game.startMatch();
  assert.equal(quit(o).fights[0].mission_id, mission.id);
});

test('in a tweaked game, the names of upgrades are not sent', async () => {
  const o = await opened({ tweaks: { 'config/game.json': { physics: { absoluteMaxSpeed: 899 } } } }),
    { game } = o.p;
  game.setMode('gauntlet');
  game.startMatch();
  game.gauntlet.run!.upgrades.push(graftOf(game.ship('iron_swarm'))!);
  o.p.destroy(1);
  onToTheNextFight(o.p);
  const names = quit(o).fights[1].ships[0].upgrade_ids_json;
  assert.ok(names.length > 0);
  assert.deepEqual([...new Set(names)], ['tweaked']);
});

test('of several grafts, only the one that is on the ship is named', async () => {
  const { p, sent } = await opened(),
    { game } = p;
  game.setMode('gauntlet');
  game.startMatch();
  const { run } = game.gauntlet,
    graft = (id: string) => graftOf(game.ship(id))!;
  run!.upgrades.push(graft('iron_swarm'), graft('chrome_raider'));
  p.destroy(1);
  onToTheNextFight(p);
  game.quitMatch();
  const on = sent[0].fights[1].ships[0].upgrade_ids_json;
  assert.deepEqual([on.includes('graft:iron_swarm'), on.includes('graft:chrome_raider')], [false, true]);
});

test('in a gauntlet for two as well, only the graft that is on the ship is named', async () => {
  const o = await opened(),
    { game } = o.p;
  game.setMode('gauntlet');
  game.coop.setTogether(true);
  game.startMatch();
  const grafts = ['iron_swarm', 'chrome_raider'].map((id) => graftOf(game.ship(id))!);
  game.coop.run!.runs[1].upgrades.push(...grafts);
  assert.deepEqual(game.coop.upgradesOf(shipNumber(1)), [grafts[1].id]);
});

test('the service would take a match with a graft', async () => {
  const { p, sent } = await wonDuel(),
    [match] = sent;
  match.fights[0].ships[0].upgrade_ids_json = [graftOf(p.game.ship('iron_swarm'))!.id];
  assert.deepEqual(wrong(match), []);
});

test('of a match with very many fights, the service gets the first hundred', async () => {
  const { p, sent } = await duel(),
    { game } = p;
  for (let i = 0; i < 101; i++) {
    game.newWorld([EXPLORER, TALON].map((id) => ({ ship: game.ship(id) })));
    game.usage!.nextFight();
  }
  game.quitMatch();
  assert.equal(sent[0].fights.length, 100);
});

test('a gauntlet for two has both players and their enemies in a fight', async () => {
  const o = await opened(),
    { game } = o.p;
  game.setMode('gauntlet');
  game.coop.setTogether(true);
  game.choose(PLAYER_1, EXPLORER);
  game.startMatch();
  const [{ gauntlet_stop_kind, ships }] = quit(o).fights;
  assert.equal(gauntlet_stop_kind, 'ship');
  assert.equal(ships[0].ship_id, EXPLORER);
  assert.deepEqual(each(ships, 'team_number'), [0, 0, 1, 1]);
});

test('the ships of a campaign have their improvements', async () => {
  const { p, c } = await campaign(),
    sent = sentBy(p),
    [first] = c.state.fleet;
  c.state.improved = { [first.id]: ['reactor'] };
  fightTheFlagship(p, c);
  p.game.quitMatch();
  const { ships } = sent[0].fights[0];
  assert.deepEqual(ships.find((s) => s.team_number === 0 && s.ship_id === first.id)!.upgrade_ids_json, ['reactor']);
});

// (A ship of the player's own may have the name of something that every object has.)
test('a ship called "constructor" has no improvements in a campaign that has improved another', async () => {
  const { p, c } = await campaign({ tweaks: ODD_SHIP }),
    sent = sentBy(p);
  c.state.fleet[0].id = 'constructor';
  c.state.improved = { chrome_raider: ['reactor'] };
  fightTheFlagship(p, c);
  p.game.quitMatch();
  const { ships } = sent[0].fights[0];
  assert.deepEqual(ships.find((s) => s.ship_id === 'constructor')!.upgrade_ids_json, []);
});

test("the Dominion's flagship has no score", async () => {
  const { p, c } = await campaign(),
    sent = sentBy(p);
  fightTheFlagship(p, c);
  p.game.quitMatch();
  assert.equal(sent[0].fights[0].ships.find((s) => s.ship_id === 'flagship')!.ship_score, null);
});

/** Play this many frames in which the game finds nobody at the keys. */
function tickWithNobodyThere(p: BareGame, frames: number): void {
  const { people } = p.game;
  p.game.people = () => [];
  p.tick(frames);
  p.game.people = people;
}
/** A fight with one enemy, which has half its crew left. Nobody was there to fly the player's ship for the first five seconds, and now the player does. */
async function backAtTheKeys() {
  const { p, c } = await campaign(),
    sent = sentBy(p),
    planet = arkAt(p, c, 'planet');
  const theirs = shipped.ships.find((s) => !c.state.fleet.some((own) => own.id === s.id))!.id;
  planet.guards[0] = [theirs];
  c.state.improved = { [theirs]: ['reactor'] };
  equip(c, { codes: 1 });
  p.press('Space');
  const world = p.game.world!,
    enemy = world.ships.find((s) => s.side === THEIRS)!;
  p.game.startsIn = 0;
  unhurt(world.ships);
  tickWithNobodyThere(p, 300);
  enemy.crew = enemy.cfg.crew / 2;
  return { p, sent, enemy, theirs };
}
/** That enemy came over to the player's side, and the fight was quit when it had one left of its crew: what was sent, and its rows from before and after. */
async function quitAfterTurncoat() {
  const { p, sent, enemy, theirs } = await backAtTheKeys();
  p.press('KeyE');
  p.press('Digit4');
  assert.equal(enemy.side, OURS);
  p.tick(60);
  enemy.crew = 1;
  p.game.quitMatch();
  const { ships } = sent[0].fights[0];
  return { match: sent[0], ships, both: ships.filter((s) => s.ship_id === theirs) };
}

test('a ship that changes sides is told of once for each side', async () =>
  assert.deepEqual(each((await quitAfterTurncoat()).both, 'team_number'), [1, 0]));

test('a ship that changes sides takes the crew along that it had then', async () => {
  const {
    both: [before, after],
  } = await quitAfterTurncoat();
  assert.deepEqual(
    [before.crew_percent_at_start, before.crew_percent_at_end, after.crew_percent_at_start],
    [100, 50, 50],
  );
  assert.ok(after.crew_percent_at_end < 50);
});

test("a ship that came over does not have the improvements of the player's own", async () =>
  assert.deepEqual(each((await quitAfterTurncoat()).both, 'upgrade_ids_json'), [[], []]));

test('who flew a ship for most of its time is told right after another changed sides too', async () =>
  assert.equal((await quitAfterTurncoat()).ships[0].pilot_kind, 'computer-normal'));

test('the service would take a fight in which a ship changed sides', async () =>
  assert.deepEqual(wrong((await quitAfterTurncoat()).match), []));

test("a fight of the campaign is a match, with the campaign's difficulty", async () => {
  const { p, c } = await campaign(),
    sent = sentBy(p);
  c.state.difficulty = 'hard';
  fightTheFlagship(p, c);
  p.tick(60);
  p.game.quitMatch();
  const [m] = sent;
  assert.deepEqual([m.mode, m.difficulty, m.melee_sides], ['campaign', 'hard', 'not-applicable']);
});

test('a gauntlet is one match with a fight for each stop', async () => {
  const { p, sent } = await opened(),
    { game } = p;
  game.setMode('gauntlet');
  game.choose(PLAYER_1, EXPLORER);
  game.startMatch();
  p.destroy(1);
  onToTheNextFight(p);
  p.destroy(0);
  assert.deepEqual(
    sent.map((m) => [m.mode, m.was_finished, m.fights.map((f) => f.fight_number_in_match)]),
    [['gauntlet', true, [1, 2]]],
  );
  assert.deepEqual(
    sent[0].fights.map((f) => f.ships[0].fight_result),
    ['won', 'lost'],
  );
});

// ---------------------------------------------------------------- the service takes it

const STARTS: Record<string, () => Promise<{ p: BareGame; sent: SentMatch[] }>> = {
  'a fight of a campaign': async () => {
    const { p, c } = await campaign(),
      sent = sentBy(p);
    fightTheFlagship(p, c);
    return { p, sent };
  },
  'a duel': duel,
  'a free-for-all': () => melee('free'),
  'a fight of two teams': () => melee('teams'),
  'a mission against the computer': () => melee('pve'),
  'a gauntlet': async () => {
    const o = await opened();
    o.p.game.setMode('gauntlet');
    o.p.game.startMatch();
    return o;
  },
  'a gauntlet for two': async () => {
    const o = await opened();
    o.p.game.setMode('gauntlet');
    o.p.game.coop.setTogether(true);
    o.p.game.startMatch();
    return o;
  },
};
for (const [name, start] of Object.entries(STARTS)) {
  test(`the service would take ${name}`, async () => {
    const o = await start();
    o.p.tick(300);
    assert.deepEqual(wrong(quit(o)), []);
  });
}
