// What the game counts and reports as it is played (src/telemetry/telemetry.ts): matches, how a match went
// and whether it was tweaked. Of the Play online dialog: integration/online/dialog.test.ts. That it really reaches GoatCounter
// and Sentry, and what is kept out of it: e2e/telemetry/telemetry.spec.ts.
import {
  clearReports,
  counted,
  device,
  logs,
  options,
  sent,
  spans,
  trail,
} from '../../unit/src/telemetry/fakes/reports.ts'; // (first: see there)
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame } from '../support/bare-game.ts';
import { browser, meet, room } from '../../unit/src/online/room.ts';
import { readJson } from '../../unit/support/helpers.ts';
import { equip } from '../../unit/src/campaign/equipped.ts';
import { MatchStats, NetStats, sendAnyway, setOwnShips, warnOnlyHere } from '../../src/telemetry/telemetry.ts';
import { goalOf } from '../../src/sim/tug.ts';
import type { GoalKind } from '../../src/melee/goals.ts';
import type { MatchFlow } from '../../src/match/match-flow.ts';
import type { Fight } from '../../src/sim/fight.ts';
import type { Channel } from '../../src/online/net.ts';
import type { NetMessage, StartInfo } from '../../src/online/protocol.ts';

// As src/pages/index.ts does.
const { ships: SHIPPED } = readJson('config/ships/index.json') as { ships: string[] };
setOwnShips(SHIPPED);
beforeEach(clearReports);

test('a match is counted as it starts, by who plays it', async () => {
  const { game } = await openGame();
  game.startMatch({ humans: [true, false], seed: 1 });
  assert.deepEqual(counted, ['match/duel/vs-ai']);
});

test('a duel that was fought to the end leaves nothing in the logs: the usage service keeps it', async () => {
  const p = await openGame();
  p.game.startMatch({ humans: [true, false], seed: 1 });
  p.destroy(1);
  assert.deepEqual([p.game.state, logs], ['over', []]);
});

test('a battle of the campaign is counted by who really flies in it', async () => {
  for (const [fleet, who, players] of [
    [3, 'one', 'vs-ai'],
    [3, 'two', 'two-players'],
    [1, 'two', 'vs-ai'],
    [3, 'crew', 'ai-vs-ai'],
  ] as const) {
    const { game } = await openGame();
    game.setMode('campaign');
    game.campaign.startNew(7);
    const c = game.campaign.run!;
    c.state.fleet = Array.from({ length: fleet }, () => ({ id: 'iron_swarm', crew: 8 }));
    c.state.ark = { ...c.state.flagship };
    game.campaign.setWhoFlies(who);
    game.campaign.onMap((x) => x.attackFlagship());
    assert.equal(counted.filter((x) => x.startsWith('match/')).at(-1), `match/campaign/${players}`);
  }
});

test('a new campaign is counted with the start it sets off from', async () => {
  const {
    game: { campaign },
  } = await openGame({ saved: { 'starMelee.campaignStarts': '{"unlocked":["deserters"]}' } });
  campaign.pickStart('deserters');
  campaign.startNew(7);
  assert.deepEqual(counted, ['campaign/start', 'campaign/from/deserters', 'campaign/on/normal']);
});

test('with a tweak to the campaign the start is not counted, as a player may have named it', async () => {
  const {
    game: { campaign },
  } = await openGame({ tweaks: { 'config/campaign.json': { start: { metal: 200 } } } });
  campaign.startNew(7);
  assert.deepEqual(counted, ['campaign/start', 'campaign/on/normal']);
});

test('a start is counted when it is unlocked, once', async () => {
  const {
    game: { campaign },
  } = await openGame();
  campaign.startNew(7);
  equip(campaign.run!, { bays: 1, guns: 1 }).state.metal = 200;
  for (const mod of ['bays', 'guns']) campaign.raiseMod(mod);
  assert.deepEqual(
    counted.filter((x) => x.startsWith('campaign/unlocked/')),
    ['campaign/unlocked/wing-leaders'],
  );
});

test('a melee at one keyboard is counted too', async () => {
  const { game } = await openGame();
  game.setMode('melee');
  game.startMatch({ seed: 1 });
  assert.deepEqual(counted, ['match/melee/vs-ai']);
  game.showMenu();
  game.seating.setSides('teams');
  game.startMatch({ seed: 1 });
  assert.equal(counted.at(-1), 'match/melee-teams/vs-ai');
});

/** A mission of the melee that player 1 and two computers have flown to its end: the Kraken is dead, or else they are. */
async function flownMission(won: boolean) {
  const p = await openGame(),
    { game } = p;
  game.setMode('melee');
  game.seating.setSides('pve');
  game.seating.setMission({ id: 'kraken', level: 'hard' });
  game.startMatch({ seed: 1 });
  const { ships, fleets } = game.world!;
  for (const s of ships)
    if ((s.side === 1) === won) {
      (fleets[s.player] as unknown[]).length = s.nth + 1;
      s.crew = 0;
      s.alive = false;
    }
  p.tickUntil(() => game.state === 'over', 600);
}

test('a mission of the melee is counted apart from a melee of two teams', async () => {
  await flownMission(true);
  assert.equal(counted[0], 'match/melee-pve/vs-ai');
});

for (const [won, how] of [
  [true, 'won'],
  [false, 'lost'],
] as const)
  test(`a mission that is ${how} is counted so, once, by its kind and how hard it was`, async () => {
    await flownMission(won);
    assert.deepEqual(
      counted.filter((x) => x.startsWith('mission/')),
      [`mission/monster/hard/${how}`],
    );
  });

test('a melee under tweaked missions is reported as tweaked only with a mission', async () => {
  const { game } = await openGame({ tweaks: { 'config/campaign.json': { flagship: { name: 'Mine' } } } });
  game.setMode('melee');
  assert.equal(game.fightTweaked, 'no');
  game.seating.setSides('pve');
  assert.equal(game.fightTweaked, 'yes');
});

test('a mission is not reported as tweaked when only the rest of the campaign is', async () => {
  const { game } = await openGame({ tweaks: { 'config/campaign.json': { wing: 2 } } });
  game.setMode('melee');
  game.seating.setSides('pve');
  assert.equal(game.fightTweaked, 'no');
});

/** A melee between two teams about this, which ends as `how` has it. */
async function flownGoal(kind: GoalKind, how: (w: Fight) => void) {
  const p = await openGame(),
    { game } = p;
  game.setMode('melee');
  game.seating.setSides('teams');
  game.seating.setGoal({ kind });
  game.startMatch({ seed: 1 });
  how(game.world!);
  p.tickUntil(() => game.state === 'over', 600);
}
const ENDS: [GoalKind, string, (w: Fight) => void][] = [
  [
    'convoy',
    'stopped',
    (w) => {
      w.convoys[0].caught = 3;
    },
  ],
  [
    'convoy',
    'got-away',
    (w) => {
      w.convoys[0].away = 3;
    },
  ],
  [
    'tow',
    'saved',
    (w) => {
      w.towed = [1];
      const [h] = w.hulks,
        g = goalOf(w, 1)!;
      w.arena.place(h, g.x, g.y);
    },
  ],
  [
    'tow',
    'burned',
    (w) => {
      w.towed = [0];
      w.arena.place(w.hulks[0], w.centralBody.x, w.centralBody.y);
    },
  ],
  [
    'tug',
    'towed',
    (w) => {
      w.towed = [0];
      const [h] = w.hulks,
        g = goalOf(w, 0)!;
      w.arena.place(h, g.x, g.y);
    },
  ],
  [
    'tug',
    'fleet-lost',
    ({ ships, fleets }) => {
      for (const s of ships)
        if (s.side) {
          (fleets[s.player] as unknown[]).length = s.nth + 1;
          s.crew = 0;
          s.alive = false;
        }
    },
  ],
];
for (const [kind, how, ends] of ENDS)
  test(`a ${kind} of two teams is counted by what it is about, and once by how it ended: ${how}`, async () => {
    await flownGoal(kind, ends);
    assert.equal(counted[0], `match/melee-${kind}/vs-ai`);
    assert.deepEqual(
      counted.filter((x) => x.startsWith('goal/')),
      [`goal/${kind}/${how}`],
    );
  });

/** Two people online have fought a melee, set up by the host, to its end. */
async function flownOnline(setUp: (host: MatchFlow) => void, ends: (w: Fight) => void) {
  const r = await room(),
    both = [r.host, r.guest];
  r.host.setMode('melee');
  setUp(r.host);
  r.settle();
  for (const g of both) g.online!.setReady();
  r.settle();
  for (const g of both) ends(g.world!);
  for (let i = 0; i < 1000 && both.some((g) => g.state !== 'over'); i++) r.run(1);
  assert.deepEqual(
    both.map((g) => g.state),
    ['over', 'over'],
  );
}

test('how a goal ended is counted once for everyone who plays online', async () => {
  await flownOnline(
    (host) => {
      host.seating.setSides('teams');
      host.seating.setGoal({ kind: 'convoy' });
    },
    (w) => {
      w.convoys[0].caught = 3;
    },
  );
  assert.deepEqual(
    counted.filter((x) => x.startsWith('goal/')),
    ['goal/convoy/stopped'],
  );
});

test('how a mission ended is counted once for everyone who plays online', async () => {
  await flownOnline(
    (host) => {
      host.seating.setSides('pve');
      host.seating.setMission({ id: 'kraken' });
    },
    (w) => {
      for (const s of w.ships)
        if (s.side === 1) {
          (w.fleets[s.player] as unknown[]).length = s.nth + 1;
          s.crew = 0;
          s.alive = false;
        }
    },
  );
  assert.deepEqual(
    counted.filter((x) => x.startsWith('mission/')),
    ['mission/monster/normal/won'],
  );
});

for (const [what, tweak, tweaked] of [
  ['convoys', { convoys: { speed: 90 } }, 'yes'],
  ['wrecks to tow', { tugs: { mass: 20 } }, 'yes'],
  ['ships to protect', { wards: { hp: 300 } }, 'yes'],
  ['goals for two teams', { goals: { tug: { wrecks: 1 } } }, 'no'],
] as const) {
  test(`a campaign under tweaked ${what} is reported as ${tweaked === 'yes' ? 'tweaked' : 'not tweaked'}`, async () => {
    const { game } = await openGame({ tweaks: { 'config/missions.json': tweak } });
    game.setMode('campaign');
    assert.equal(game.fightTweaked, tweaked);
  });
}

test('a melee of two teams under a tweaked convoy is reported as tweaked only with a goal', async () => {
  const { game } = await openGame({ tweaks: { 'config/missions.json': { convoys: { speed: 90 } } } });
  game.setMode('melee');
  game.seating.setSides('teams');
  assert.equal(game.fightTweaked, 'no');
  game.seating.setGoal({ kind: 'convoy' });
  assert.equal(game.fightTweaked, 'yes');
});

test('a gauntlet is counted as one, whoever is picked for a duel', async () => {
  const { game } = await openGame();
  game.setHuman(1, true); // of the duel, who has no part in this
  game.setMode('gauntlet');
  game.startMatch({ seed: 1 });
  assert.ok(counted.includes('match/gauntlet/vs-ai'));
});

test("a fight with a ship of the player's own is reported as tweaked, and the ship as custom", async () => {
  const mine = readJson('config/ships/talon_interceptor.json') as object;
  const p = await openGame({
      tweaks: {
        'config/ships/my_ship.json': { ...mine, id: 'my_ship' },
        'config/ships/index.json': { ships: [...SHIPPED, 'my_ship'] },
      },
    }),
    { game } = p;
  game.startMatch({ ships: ['my_ship', 'talon_interceptor'], humans: [true, true], seed: 1 });
  for (let i = 0; i < 40; i++) game.matchStats!.frame(16);
  p.destroy(1);
  game.endTracking('finished');
  const [{ attributes }] = spans;
  assert.deepEqual([attributes.tweaked, attributes.ships], ['yes', 'custom vs talon_interceptor']);
});

/** What is reported of a match with 30 quick frames and 10 slow ones, that was left. */
async function reportedOf(net?: NetStats) {
  const { game } = await openGame(),
    stats = new MatchStats({ mode: 'melee' }, net);
  for (let i = 0; i < 40; i++) stats.frame(i < 30 ? 16 : 60);
  game.matchStats = stats;
  game.endTracking('quit');
  return spans[0];
}

test('a match is reported with how smoothly it drew, for how long, and how it ended', async () => {
  const { op, attributes } = await reportedOf();
  assert.equal(op, 'game.match');
  assert.deepEqual(attributes, {
    mode: 'melee',
    how: 'quit',
    fps: 37,
    slow_frame_share: 0.25,
    worst_frame_ms: 60,
    play_seconds: 1,
  });
});

test('an online match is reported with how its connection held up', async () => {
  const net = new NetStats();
  net.measured(42, 50);
  const { attributes } = await reportedOf(net);
  assert.deepEqual([attributes.online_ping_ms, attributes.online_delay_ms], [42, 50]);
});

test("a battle under tweaked campaign rules is reported as tweaked, a duel beside them isn't", async () => {
  const { game } = await openGame({ tweaks: { 'config/campaign.json': { wing: 2 } } });
  assert.ok(game.gauntlet.keepsRuns);
  assert.equal(game.fightTweaked, 'no');
  game.setMode('campaign');
  assert.equal(game.fightTweaked, 'yes');
});

/** A connection with nobody at the other end. */
const nobody = (): Channel => ({ send() {}, close() {}, onMessage() {}, onClose() {} });

test('online, the config in use says whether a fight is tweaked, whatever its player has saved', async () => {
  const own = { 'config/game.json': { combat: { repeatsPerSecond: 5 } } },
    { game } = await openGame({ tweaks: own });
  game.connectOnline(nobody(), 1, 'TEST');
  for (const [files, tweaked] of [
    [own, 'yes'],
    [{ 'config/controls.json': { mute: 'KeyN' } }, 'no'],
  ] as const) {
    game.online!.playWith(structuredClone(game.config), 'hash', files, false);
    assert.equal(game.fightTweaked, tweaked);
  }
  game.leaveOnline({ quiet: true });
  assert.equal(game.fightTweaked, 'yes');
});

test('online games that go over a limit, in what they ask of the page or in time, are counted once each', async (t) => {
  t.mock.method(console, 'error', () => {}); // (each is also written there)
  const p = await openGame(),
    { game } = p,
    ships = game.config.ships.slice(0, 2).map((s) => s.id) as [string, string];
  const match = () => {
    game.connectOnline(nobody(), 1, 'TEST');
    game.online!.beginMatch({
      seed: 1,
      mode: 'duel',
      ships,
      teams: null,
      arena: { hazards: 'normal', rule: null },
      delayTicks: 6,
      hashEvery: 60,
      countdown: 0,
      tune: {
        adaptiveDelay: false,
        minInputDelayMs: 50,
        maxInputDelayMs: 300,
        delayMarginMs: 30,
        delayWindowSeconds: 10,
      },
    } satisfies StartInfo);
    game.online!.hostTicks!.takeTick(0, 0); // as the host played it
    game.online!.hostTicks!.takeTick(0, 0);
  };
  // Too much in the world. Without tweaks, and then with.
  match();
  game.tweaksInUse = 0;
  game.world!.theme.asteroidCount = 1e9;
  p.tick();
  // A world that takes too long to catch up from.
  match();
  game.tweaksInUse = 1;
  p.tick();
  const { world } = game,
    hostTicks = game.online!.hostTicks!;
  const s = {
    ships: world!.ships.map(({ id, player, nth, side }) => ({ id, player, nth, side })),
    projectiles: [],
    drones: [],
    asteroids: [],
    wells: [],
    zones: [],
    walls: [],
    hazards: [],
    powerUps: [],
    gates: [],
    platforms: [],
    mines: [],
    convoys: [],
    transports: [],
    hulks: [],
    wards: [],
    parts: [],
    asteroidRespawnTimers: [],
    orphans: [],
    leaving: null,
    towedBy: null,
    towed: [],
    winner: null,
  };
  world!.step = () => {}; // (its ships are empty, and it is the catching up that counts here)
  hostTicks.resyncLeft = -1e9;
  hostTicks.awaitingSnapshot = true;
  game.online!.receive({ type: 'snap', n: 0, s, p: false } as unknown as NetMessage);
  assert.equal(game.online, null);
  const over = sent.filter((m) => m.name === 'match.online.over_limit').map((m) => m.attributes);
  assert.deepEqual(
    over.map((a) => [a.limit, a.role, a.kind, a.mode, a.tweaked]),
    [
      ['things', 'join', 'play', 'duel', 'no'],
      ['time', 'join', 'play', 'duel', 'yes'],
    ],
  );
  assert.ok(JSON.stringify(over[0]).includes(ships[0]));
});

test('a campaign is counted as it begins, and once as it ends', async () => {
  const p = await openGame(),
    { game } = p,
    about = () => counted.filter((c) => /campaign\/(start|won|lost)/.test(c));
  clearReports();
  game.setMode('campaign');
  for (const end of ['won', 'lost']) {
    game.campaign.startNew(7);
    const { state, rules } = game.campaign.run!,
      { row, col } = state.ark;
    Object.assign(state, {
      alarm: rules.alarm.max,
      fleet: end === 'won' ? state.fleet : [],
      places: [],
      terrain: [],
      escorts: state.escorts.slice(0, 2),
      flagship: { row, col: col + 1 },
      hunt: { goal: { row, col } },
    });
    game.campaign.onMap((c) => c.endTurn()); // (the flagship catches the ark)
    if (end === 'won') game.campaign.startBattle();
    if (end === 'won') p.destroy(...game.world!.sides.flatMap((side, i) => (side ? [i] : [])));
    assert.equal(game.state, 'over');
  }
  assert.deepEqual(about(), ['campaign/start', 'campaign/won', 'campaign/start', 'campaign/lost']);
});

test('once a player changes how finely to draw, reports say so, and a match drawn both ways counts as neither', async () => {
  const { game } = await openGame();
  game.startMatch({ seed: 1 });
  game.changeSetting('detail', 'low');
  assert.equal(game.matchStats!.info.quality, 'low', 'nothing was drawn before');
  assert.deepEqual([device.tags.quality, device.attributes.quality], ['low', 'low']);
  game.matchStats!.frame(16);
  game.changeSetting('detail', 'high');
  assert.equal(game.matchStats!.info.quality, 'mixed');
  assert.deepEqual([device.tags.quality, device.attributes.quality], ['high', 'high']);
  game.startMatch({ seed: 1 });
  assert.equal(game.matchStats!.info.quality, 'high');
});

test('a match drawn to save battery is told apart in the reports', async () => {
  const { game } = await openGame();
  game.changeSetting('detail', 'battery');
  game.startMatch({ seed: 1 });
  assert.equal(game.matchStats!.info.quality, 'saving battery');
});

test('a match in which a player stops saving battery counts as neither', async () => {
  const { game } = await openGame();
  game.changeSetting('detail', 'battery');
  game.startMatch({ seed: 1 });
  game.matchStats!.frame(16);
  game.changeSetting('detail', 'low');
  assert.equal(game.matchStats!.info.quality, 'mixed');
});

/** What the reports say of the arena of a duel that begins now: what is counted, and what goes with the match. */
function arenaReported({ game }: Awaited<ReturnType<typeof openGame>>) {
  game.startMatch({ seed: 1 });
  const { hazards, rule } = game.matchStats!.info;
  return { counted: counted.filter((x) => x.startsWith('arena/')), hazards, rule };
}

test('a match is reported with its hazard level, and nothing is counted of the usual arena', async () => {
  assert.deepEqual(arenaReported(await openGame()), { counted: [], hazards: 'normal', rule: 'none' });
});

test('hazards picked one by one are counted, and reported as custom', async () => {
  const p = await openGame();
  p.game.setArena({ hazards: { ...p.game.customHazards, centre: 'star' } });
  assert.deepEqual(arenaReported(p), { counted: ['arena/custom'], hazards: 'custom', rule: 'none' });
});

test('a special rule is counted and reported', async () => {
  const p = await openGame();
  p.game.setArena({ rule: 'slippery' });
  assert.deepEqual(arenaReported(p), { counted: ['arena/rule/slippery'], hazards: 'normal', rule: 'slippery' });
});

test('a melee with a changing centre is counted', async () => {
  const p = await openGame();
  p.game.setMode('melee');
  p.game.setArena({ changing: true });
  assert.deepEqual(arenaReported(p).counted, ['arena/changing']);
});

test('a surprise is counted as that, not as the rule that is drawn', async () => {
  const p = await openGame();
  p.game.setArena({ rule: 'surprise' });
  assert.deepEqual(arenaReported(p).counted, ['arena/rule/surprise']);
});

test('a rule that a player made up is never named in the reports', async () => {
  const p = await openGame({
    tweaks: {
      'config/game.json': { arenaRules: [{ id: 'my secret', name: 'Mine', text: 'Fast.', multiply: { thrust: 3 } }] },
    },
  });
  p.game.setArena({ rule: 'my secret' });
  const { counted, rule } = arenaReported(p);
  assert.deepEqual([p.game.fightRule!.id, counted, rule], ['my secret', ['arena/rule/tweaked'], 'tweaked']);
});

test('nor is it once the tweak is gone, though it is still remembered', async () => {
  const p = await openGame({ saved: { 'starMelee.arena': '{"hazards":"normal","rule":"my secret"}' } });
  assert.equal(p.game.arena.rule, 'my secret');
  assert.deepEqual(arenaReported(p), { counted: [], hazards: 'normal', rule: 'none' });
});

/** This browser, as a guest in a duel under way, and what an error now would say of the game. */
async function dueling() {
  const { game } = await openGame(),
    r = await meet(await browser(), game);
  r.ready();
  r.run(10);
  return { r, says: () => options.beforeSend({}) };
}

test("an error online says the player's part, and that both play the same release", async () => {
  const { tags, contexts } = (await dueling()).says();
  assert.deepEqual([tags.online, contexts.game.other_release], ['join', 'the same']);
});

test("a pause of the other player's is on the trail, and in what an error says", async () => {
  const { r, says } = await dueling();
  assert.equal(says().contexts.game.paused, 'no');
  r.host.togglePause();
  r.run(30);
  assert.equal(says().contexts.game.paused, 'yes');
  assert.ok(trail.includes('paused'), trail.join());
});

test('an error in an online room, before any match, still says what the game was doing', async () => {
  const { game } = await openGame();
  game.connectOnline(nobody(), 1, 'TEST');
  const { tags, contexts } = options.beforeSend({});
  assert.deepEqual([tags.online, contexts.game.paused], ['join', 'no']);
});

test('an error during a replay says so', async () => {
  const p = await openGame(),
    { game } = p;
  game.startMatch({ humans: [true, false], seed: 1 });
  p.destroy(1);
  game.rewatch.watch();
  assert.equal(options.beforeSend({}).contexts.game.watching, 'a replay');
});

/** What is asked of the browser to send one report, by whether it should outlive the page. `refuses`: which of those it refuses. */
async function sending(
  keepalive: boolean,
  refuses: boolean[],
): Promise<{ asked: (boolean | undefined)[]; arrived: boolean }> {
  const asked: (boolean | undefined)[] = [];
  const send = sendAnyway(async (_, how) => {
    asked.push(how?.keepalive);
    if (refuses.includes(!!how?.keepalive)) throw new TypeError('Failed to fetch');
    return new Response('');
  });
  const arrived = await send('https://sentry.example', { body: 'report', keepalive }).then(
    () => true,
    () => false,
  );
  return { asked, arrived };
}

test("a report that the browser won't send past the page's end is sent all the same", async () => {
  assert.deepEqual(await sending(true, [true]), { asked: [true, false], arrived: true });
});

test('Sentry sends its reports in that way', () =>
  assert.equal(options.transport({}).toString(), sendAnyway(fetch).toString()));

test('a report is sent once if the browser takes it', async () => {
  assert.deepEqual(await sending(true, []), { asked: [true], arrived: true });
});

test('without a connection a report is not tried for ever', async () => {
  assert.deepEqual(await sending(true, [true, false]), { asked: [true, false], arrived: false });
});

test('what was typed is said in full in the console, and on the trail of an error only without it', (t) => {
  const crumbs: unknown[] = [];
  const said = t.mock.method(console, 'warn', () => {
    crumbs.push(options.beforeBreadcrumb({ category: 'console' }));
  }); // (as Sentry does with every line)
  warnOnlyHere('typed words', '(typed text)');
  console.warn('another line');
  assert.deepEqual(said.mock.calls[0].arguments, ['typed words']);
  assert.deepEqual(crumbs, [null, { category: 'console' }]);
  assert.equal(trail.at(-1), '(typed text)');
});
