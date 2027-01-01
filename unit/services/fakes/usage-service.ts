// The usage service (services/usage/worker.ts) with an empty database, and what the game may send it.
import { newId } from '../../../src/maths/util.ts';
import assert from 'node:assert/strict';
import { mock } from 'node:test';
import worker from '../../../services/usage/worker.ts';
import type { FightShipRow, MatchRow, SentUsage, VisitRow } from '../../../src/telemetry/usage-rows.ts';
import { usageDatabase } from './d1.ts';

export const VISIT: VisitRow = {
  visit_id: newId(),
  page_name: 'game',
  game_version: 'a'.repeat(40),
  balance_version: 61,
  matches_played_before_at_least: 2,
  browser: 'mobile-safari',
  operating_system: 'iOS',
  screen_width: 844,
  screen_height: 390,
  window_width: 756,
  window_height: 308,
  pixel_density: 2.625,
  has_touch_screen: true,
  referring_site: 'news.ycombinator.com',
};
export const MATCH: MatchRow = {
  match_id: newId(),
  shared_online_match_id: null,
  browser_role: 'local',
  mode: 'melee',
  melee_sides: 'duel',
  team_goal: 'not-applicable',
  difficulty: 'not-applicable',
  human_count: 1,
  computer_count: 1,
  hazard_level: 'normal',
  special_rule: 'none',
  has_changing_central_body: false,
  was_finished: true,
  seconds_played: 70,
  changed_settings_json: { cameraShake: 0.5, jokes: false },
  tweaked_field_names_json: ['ships/talon_interceptor.primary.damage'],
  other_changed_options_json: { custom: { asteroids: 'many' } },
};
export const SHIP: FightShipRow = {
  seat_number: 0,
  ship_number_in_seat: 0,
  team_number: 0,
  ship_id: 'talon_interceptor',
  ship_score: 20,
  pilot_kind: 'human',
  fight_result: 'won',
  crew_percent_at_start: 100,
  crew_percent_at_end: 40,
  seconds_alive: 65,
  destroyed_by: 'nothing',
  primary_ability_uses: 31,
  special_ability_uses: 4,
  upgrade_ids_json: ['gyros'],
};
export const FIGHT = {
  fight_number_in_match: 1,
  gauntlet_stop_kind: 'not-applicable',
  mission_id: 'not-applicable',
  central_body_kind: 'planet',
  seconds_fought: 65,
} as const;

export const opened = (visit: object = {}): SentUsage => ({
  is_trial: false,
  visit: { ...VISIT, seconds_since_opened: 0, ...visit },
  match: null,
});
/** A match of one fight between a player's ship and the computer's. */
export const played = (match: object = {}): SentUsage => ({
  ...opened({ seconds_since_opened: 90 }),
  match: {
    ...MATCH,
    ...match,
    fights: [
      {
        ...FIGHT,
        ships: [
          SHIP,
          {
            ...SHIP,
            seat_number: 1,
            team_number: 1,
            ship_id: 'custom',
            ship_score: null,
            fight_result: 'lost',
            destroyed_by: 'talon_interceptor',
          },
        ],
      },
    ],
  },
});

/** The key that opens the totals. */
export const KEY = 'open-sesame';

/** The service with an empty database. `limit`: how many messages it takes from each address. `rowsRead`: what the database says that each statement read. `key`: what opens the totals. `reports`: what Sentry has heard from it. */
export function service({ limit = Infinity, rowsRead = 0, key = KEY as string | undefined } = {}) {
  const { db, query } = usageDatabase({ rowsRead }),
    asked = new Map<string, number>(),
    work: Promise<unknown>[] = [];
  const reports: {
    message: string;
    environment: string;
    release: string;
    fingerprint: string[];
    exception?: { values: { value: string }[] };
  }[] = [];
  mock.method(console, 'error', () => {}); // (it logs there, too)
  mock.method(globalThis, 'fetch', async (_: string, { body }: RequestInit) => {
    reports.push(JSON.parse((body as string).split('\n')[2]));
    return new Response('{}');
  });
  const SENDING = {
    limit: async ({ key }: { key: string }) => {
      asked.set(key, (asked.get(key) ?? 0) + 1);
      return { success: asked.get(key)! <= limit };
    },
  };
  const ask = async (at: string, init?: RequestInit) => {
    const res = await worker.fetch(
      new Request(`https://usage.test${at}`, init),
      { DB: db, SENDING, PAGE_KEY: key, VERSION: { id: 'abc', timestamp: '2026-12-31T00:00:00Z' } },
      {
        waitUntil: (w) => {
          work.push(w);
        },
      },
    );
    await Promise.all(work);
    assert.equal(res.headers.get('access-control-allow-origin'), '*', 'the game may read every answer');
    return {
      status: res.status,
      body: (res.status === 204 ? null : await res.json()) as { error?: string; wrong?: string[]; kept?: boolean },
    };
  };
  const send = (body: unknown, headers: Record<string, string> = {}) =>
    ask('/usage', {
      method: 'POST',
      body: typeof body === 'string' ? body : JSON.stringify(body),
      headers: { 'cf-connecting-ip': '1.2.3.4', 'cf-ipcountry': 'CA', ...headers },
    });
  const rows = async () =>
    Object.fromEntries(
      await Promise.all(
        ['visits', 'matches', 'fights', 'fight_ships'].map(async (t) => [
          t,
          (await query(`SELECT COUNT(*) AS n FROM ${t}`))[0].n,
        ]),
      ),
    );
  return { db, query, ask, send, rows, reports };
}

/** A match of a gauntlet: this many fights of a few ships. */
export const gauntlet = (fights: number, ships = 2): SentUsage => ({
  ...opened(),
  match: {
    ...MATCH,
    mode: 'gauntlet',
    fights: Array.from({ length: fights }, (_, i) => ({
      ...FIGHT,
      fight_number_in_match: i + 1,
      ships: Array.from({ length: ships }, (_, seat) => ({ ...SHIP, seat_number: seat })),
    })),
  },
});
