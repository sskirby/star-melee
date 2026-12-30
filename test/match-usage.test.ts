// What the usage service is told of a match (src/match-usage.ts), from the real game in Node.
// Online: test/match-usage-online.test.ts. How it is sent: test/usage-sender.test.ts. What the service does with it: test/usage.test.ts.
import './chance.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, type BareGame } from './bare-game.ts';
import { campaign, fightTheFlagship } from './campaign-game.ts';
import { wrongInUsage, type FightShipRow } from '../src/usage-rows.ts';
import { setOwnShips } from '../src/telemetry.ts';
import type { SentMatch } from '../src/match-usage.ts';

// ---------------------------------------------------------------- situations

type Options = Parameters<typeof openGame>[0];
/** What this game says of each match from now on. */
function sentBy(p: BareGame): SentMatch[] {
  const sent: SentMatch[] = [];
  p.game.sendUsage = (match) => { sent.push(match); };
  setOwnShips(p.game.config.ships.map((s) => s.id)); // (as the page does)
  return sent;
}
/** The game, and what it says of each match. */
async function opened(options?: Options): Promise<{ p: BareGame; sent: SentMatch[] }> {
  const p = await openGame(options);
  return { p, sent: sentBy(p) };
}
const EXPLORER = 'concord_explorer', TALON = 'talon_interceptor';
/** A duel against the computer that has begun, between ships that were chosen. */
async function duel(options?: Options) {
  const o = await opened(options), { game } = o.p;
  game.choose(0, EXPLORER);
  game.choose(1, TALON);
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
/** Whether the service would take it. */
const wrong = (match: SentMatch) => wrongInUsage({ is_trial: true, seconds_since_opened: 1, visit: {}, match }).filter((c) => !c.startsWith('visit.'));
const each = <K extends keyof FightShipRow>(ships: FightShipRow[], column: K) => ships.map((s) => s[column]);

// ---------------------------------------------------------------- a duel

test('a duel is sent once, when it ends', async () => {
  const { p, sent } = await wonDuel();
  p.game.quitMatch();
  assert.deepEqual(sent.map((m) => m.was_finished), [true]);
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

test('a duel says who played it, and that it is one', async () => {
  const { match: m } = await wonDuel();
  assert.deepEqual([m.mode, m.melee_sides, m.browser_role, m.shared_online_match_id, m.human_count, m.computer_count], ['melee', 'duel', 'local', null, 1, 1]);
});

test('options that a duel does not have are not applicable', async () => {
  const { match: m } = await wonDuel();
  assert.deepEqual([m.team_goal, m.difficulty, m.fights[0].mission_id, m.fights[0].gauntlet_stop_kind], Array(4).fill('not-applicable'));
});

test('each ship of a fight has its score, its pilot and how it did', async () => {
  const { p, ships } = await wonDuel();
  assert.deepEqual(each(ships, 'ship_id'), [EXPLORER, TALON]);
  assert.deepEqual(each(ships, 'ship_score'), [EXPLORER, TALON].map((id) => p.game.ship(id).score));
  assert.deepEqual(each(ships, 'pilot_kind'), ['human', `computer-${p.game.picks[1].skill}`]);
  assert.deepEqual(each(ships, 'fight_result'), ['won', 'lost']);
  assert.deepEqual(each(ships, 'crew_percent_at_end'), [100, 0]);
});

test('a ship that Random gave is not one that was chosen', async () => {
  const { p, sent } = await opened();
  p.game.choose(0, EXPLORER);
  p.game.choose(1, 'random');
  p.game.startMatch();
  p.destroy(1);
  assert.deepEqual(each(sent[0].fights[0].ships, 'how_ship_was_picked'), ['chosen', 'random']);
});

test('the uses of both abilities are counted, by ship', async () => {
  const { p, sent } = await opened(), { game } = p;
  game.choose(0, TALON);
  game.startMatch();
  const uses = { primary: 0, secondary: 0 }, me = game.world!.ships[0].id, on = game.world!.onEvent!;
  game.world!.onEvent = (ev, w) => { if (ev.type === 'ability' && ev.id === me) uses[ev.slot]++; on(ev, w); };
  const { primary, secondary } = game.config.controls.players[0];
  p.tickUntil(() => game.startsIn <= 0, 200);
  p.down(primary); p.tick(60); p.up(primary);
  p.down(secondary); p.tick(60); p.up(secondary);
  game.quitMatch();
  const [mine] = sent[0].fights[0].ships;
  assert.ok(uses.primary > 0 && uses.secondary > 0, JSON.stringify(uses));
  assert.deepEqual([mine.primary_ability_uses, mine.special_ability_uses], [uses.primary, uses.secondary]);
});

test('an ability that is held on counts once each time', async () => {
  const { p, sent } = await duel(), { game } = p, { primary } = game.config.controls.players[0]; // (the Explorer's Lance Beam)
  p.tickUntil(() => game.startsIn <= 0, 200);
  for (let i = 0; i < 2; i++) { p.down(primary); p.tick(30); p.up(primary); p.tick(5); }
  game.quitMatch();
  assert.equal(sent[0].fights[0].ships[0].primary_ability_uses, 2);
});

test('a ship that shot another down is named as what destroyed it', async () => {
  const { p, sent } = await duel(), w = p.game.world!;
  w.damage(w.ships[1], 10_000, 0, 0, w.ships[0]);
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
  assert.deepEqual(sent.map((m) => [m.was_finished, m.seconds_played]), [[false, 2]]);
});

test('closing the page on a result sends nothing more', async () => {
  const { p, sent } = await wonDuel();
  p.leave();
  assert.equal(sent.length, 1);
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

test('a game without tweaks names none', async () => assert.deepEqual((await wonDuel()).match.tweaked_field_names_json, []));

test('tweaks are sent by the names of their fields, without their values', async () => {
  const { match } = await wonDuel({ tweaks: { 'config/net.json': { delay: { max: 9 } } } as never });
  assert.ok(match.tweaked_field_names_json.every((n) => n.startsWith('net.')) && match.tweaked_field_names_json.length === 1, JSON.stringify(match.tweaked_field_names_json));
});

test('a setting that is not as it comes is sent, and others are not', async (t) => {
  const { setSetting } = await import('../src/settings.ts');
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
  p.game.choose(0, EXPLORER);
  p.game.setTarget();
  p.game.startMatch();
  p.tick(60);
  p.game.quitMatch();
  assert.deepEqual([sent[0].mode, sent[0].melee_sides, sent[0].computer_count, each(sent[0].fights[0].ships, 'ship_id')], ['practice', 'not-applicable', 0, [EXPLORER]]);
});

test('a free-for-all has a seat for each player, on a team of its own', async () => {
  const o = await melee('free'), seats = o.p.game.seating.crowd.length, m = quit(o), { ships } = m.fights[0];
  assert.deepEqual([m.mode, m.melee_sides, m.human_count + m.computer_count], ['melee', 'free', seats]);
  assert.equal(new Set(each(ships, 'team_number')).size, seats);
});

test('the ships of a melee are drawn, not chosen', async () => {
  const m = quit(await melee('free'));
  assert.deepEqual([...new Set(each(m.fights[0].ships, 'how_ship_was_picked'))], ['drawn']);
});

test('the ship that a player gets after a loss is their second', async () => {
  const o = await melee('free'), { p } = o;
  p.tickUntil(() => p.game.startsIn <= 0, 200);
  p.strike(1);
  p.tickUntil(() => !p.game.world!.ships[1].alive, 60);
  p.tickUntil(() => p.game.world!.ships[1].alive, 1200);
  const { ships } = quit(o).fights[0];
  assert.deepEqual(ships.filter((s) => s.seat_number === 1).map((s) => [s.ship_number_in_seat, s.crew_percent_at_end > 0]), [[0, false], [1, true]]);
});

test('two teams say what they fight for', async () => {
  const m = quit(await melee('teams'));
  assert.deepEqual([m.melee_sides, m.team_goal, new Set(each(m.fights[0].ships, 'team_number')).size], ['teams', 'last', 2]);
});

test('a mission against the computer says which, and how hard', async () => {
  const o = await melee('pve'), { mission } = o.p.game.seating, m = quit(o);
  assert.deepEqual([m.melee_sides, m.difficulty, m.fights[0].mission_id], ['pve', mission.level, o.p.game.melee.mission?.id ?? mission.id]);
});

test('a fight that the computer flies alone says so', async () => {
  const { p, sent } = await opened();
  p.game.startMatch({ ships: [EXPLORER, TALON], humans: [false, false], seed: 1 });
  p.destroy(1);
  assert.deepEqual([sent[0].human_count, sent[0].computer_count], [0, 2]);
});

test('an upgrade is named from the fight after it was taken on', async () => {
  const { p, sent } = await opened(), { game } = p;
  game.setMode('gauntlet');
  game.startMatch();
  p.destroy(1);
  const { offers } = game.gauntlet.run!, at = offers.findIndex((o) => 'upgrade' in o), taken = offers[at];
  game.gauntlet.choose(at);
  while (game.state === 'between') game.gauntlet.choose(0);
  p.destroy(0);
  assert.ok('upgrade' in taken);
  assert.deepEqual(sent[0].fights.map((f) => f.ships[0].upgrade_ids_json), [[], [taken.upgrade.id]]);
});

test('a battle of the campaign is a match, with the campaign\'s difficulty', async () => {
  const { p, c } = await campaign(), sent = sentBy(p);
  c.state.difficulty = 'hard';
  fightTheFlagship(p, c);
  p.tick(60);
  p.game.quitMatch();
  const [m] = sent, [{ ships }] = m.fights;
  assert.deepEqual([m.mode, m.difficulty, m.melee_sides], ['campaign', 'hard', 'not-applicable']);
  assert.ok(ships.some((s) => s.ship_id === 'flagship' && s.ship_score === null), JSON.stringify(ships));
  assert.deepEqual(wrong(m), []);
});

test('a gauntlet is one match with a fight for each stop', async () => {
  const { p, sent } = await opened(), { game } = p;
  game.setMode('gauntlet');
  game.choose(0, EXPLORER);
  game.startMatch();
  p.destroy(1);
  while (game.state === 'between') game.gauntlet.choose(0); // (a repair or an upgrade, and the way on)
  p.destroy(0);
  assert.deepEqual(sent.map((m) => [m.mode, m.was_finished, m.fights.map((f) => f.fight_number_in_match)]), [['gauntlet', true, [1, 2]]]);
  assert.deepEqual(sent[0].fights.map((f) => f.ships[0].fight_result), ['won', 'lost']);
});

// ---------------------------------------------------------------- the service takes it

const STARTS: Record<string, () => Promise<{ p: BareGame; sent: SentMatch[] }>> = {
  'a duel': duel,
  'a free-for-all': () => melee('free'),
  'a battle of two teams': () => melee('teams'),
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
