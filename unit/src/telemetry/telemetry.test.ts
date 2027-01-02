import '../../support/chance.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MatchStats, NetStats, onlineNumbers, telemetryOn, whoReports } from '../../../src/telemetry/telemetry.ts';
import { HOST, PLAYER_2 } from '../../../src/config/players.ts';

test('only the live site reports, unless the address says otherwise', () => {
  const at = (hostname: string, search = '') => ({ hostname, search });
  assert.equal(telemetryOn(at('sskirby.github.io'), false), true);
  assert.equal(telemetryOn(at('localhost'), false), false);
  assert.equal(telemetryOn(at('sskirby.github.io'), true), false, 'browser tests and bots stay out');
  assert.equal(telemetryOn(at('localhost', '?telemetry'), true), true);
  assert.equal(telemetryOn(at('sskirby.github.io', '?notelemetry'), false), false);
});

test("reports from the check of the live site are kept apart from players'", () => {
  assert.equal(whoReports('sskirby.github.io', false), 'production');
  assert.equal(whoReports('sskirby.github.io', true), 'live-check');
  assert.equal(whoReports('localhost', true), 'dev');
});

test('match stats count drawn frames and stutter, not hidden-tab gaps', () => {
  const s = new MatchStats({ mode: 'duel' });
  for (let i = 0; i < 60; i++) s.frame(1000 / 60);
  s.frame(50); // a stutter
  s.frame(5000); // the tab was hidden: not a frame
  assert.equal(s.frames, 61);
  assert.equal(s.slow, 1);
  assert.equal(s.worst, 50);
  assert.ok(Math.abs(s.seconds - 1.05) < 1e-9);
  assert.ok(Math.abs(s.fps - 61 / 1.05) < 1e-9);
});

/** An online gauntlet of two duels as the host has it: a few waits, a while away, and changes of delay. */
function twoOnlineDuels(): MatchStats {
  const net = new NetStats();
  const s = new MatchStats({ mode: 'gauntlet', players: 'online' }, net);
  const duel1 = { me: HOST, flownTicks: 1000, resyncs: 0, lateTicks: 10 },
    duel2 = { me: HOST, flownTicks: 3000, resyncs: 0, lateTicks: 50 }; // the host's
  // Frames of 20 ms that play `played` ms of the match; short of 20 means it waited.
  let delay = 50;
  const play = (frames: number, played: number, duel: typeof duel1) => {
    for (let i = 0; i < frames; i++) {
      s.frame(20);
      net.frame(20, played, played < 20, delay, duel);
    }
  };
  play(50, 20, duel1);
  play(3, 0, duel1); // a 60 ms wait: not a hitch
  play(10, 20, duel1);
  play(8, 10, duel1); // 160 ms of half-speed play (80 ms lost): a hitch
  duel1.resyncs = 2;
  delay = 100; // 100 ms is not over 100 ms
  play(10, 20, duel2); // the next duel's HostTicks counts from 0 again
  delay = 117;
  play(250, 0, duel2); // 5 s with nothing played: the other player is away, not lagging
  play(5, 20, duel2);
  play(6, 0, duel2); // 120 ms, still going when the match ends: a hitch
  duel2.resyncs = 1;
  for (const [ping, delay] of [
    [40, 50],
    [172, 117],
    [60, 50],
  ])
    net.measured(ping, delay);
  return s;
}

test('online match stats: play lost waiting on the other player, hitches, ping, delay and resyncs over every duel', () => {
  assert.deepEqual(onlineNumbers(twoOnlineDuels()), {
    wait_share: Math.round((260 / (92 * 20)) * 1000) / 1000, // of the 92 frames the other player was there for
    wait_seconds: 0.3,
    hitches: 2,
    worst_wait_ms: 160,
    ping_ms: 60,
    worst_ping_ms: 172,
    delay_ms: 50,
    worst_delay_ms: 117,
    resyncs: 3,
    aways: 1,
    late_keys_share: 0.015, // 60 of 4000 ticks
    high_delay_share: Math.round((11 / 92) * 1000) / 1000, // 11 of them with a delay of 117 ms
  });
});

test('only the host knows what share of the keys came late', () => {
  const guest = new NetStats();
  guest.frame(20, 20, false, 50, { me: PLAYER_2, flownTicks: 100, resyncs: 0, lateTicks: 0 });
  assert.ok(!('late_keys_share' in onlineNumbers(new MatchStats({ mode: 'duel' }, guest))!));
});

test('only online matches have online numbers', () => {
  assert.equal(onlineNumbers(new MatchStats({ mode: 'duel' })), null);
});

// (Read as text: these start as they load.)
for (const page of [
  'src/pages/index.ts',
  'src/pages/arena.tsx',
  'src/pages/tools/model-gallery.tsx',
  'src/pages/tools/sound-board.ts',
  'src/pages/tools/usage.tsx',
]) {
  test(`${page} has its reports say the protocol version`, () => {
    const text = readFileSync(new URL(`../../../${page}`, import.meta.url), 'utf8');
    assert.ok(/start(Telemetry|ErrorReporting)\(sentry, PROTOCOL_VERSION\);/.test(text));
  });
}
