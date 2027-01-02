// What the usage page makes of the service's totals (src/pages/shared/usage-figures.ts).
import '../../../support/chance.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changedSettings, settings } from '../../../../src/settings/settings.ts';
import {
  chanceRange,
  EVERYTHING,
  figuresOf,
  headline,
  percent,
  SETTING_LABELS,
  versionsIn,
  type Picked,
} from '../../../../src/pages/shared/usage-figures.ts';
import type { OnlineOutcome, OnlineTrouble, Slice, Totals } from '../../../../services/usage/cloudflare/totals.ts';

const SLICE: Slice = { age: 0, balance_version: 61, is_new: 0, has_touch_screen: 0 };
const NONE: Totals = {
  counted_at: Date.UTC(2026, 11, 30, 12),
  visits: [],
  days: [],
  modes: [],
  ships: [],
  specials: [],
  options: [],
  values: [],
  online: [],
};
const VISITS = { ...SLICE, visits: 10, played: 8, browser_matches: 20, started: 7, finished: 6, again: 4 };
const figures = (totals: Partial<Totals>, picked: Partial<Picked> = {}) =>
  figuresOf({ ...NONE, ...totals }, { ...EVERYTHING, ...picked });

/** A ship of score 20 that met ships of its own score, so that it should win half its fights. */
const SHIP = {
  ...SLICE,
  ship_id: 'a',
  fights: 100,
  won: 50,
  drawn: 0,
  scores: 2000,
  opponent_scores: 2000,
  visits: 20,
};
const ship = (of: Partial<typeof SHIP>) => figures({ ships: [{ ...SHIP, ...of }] }).ships[0];

const PICKS: [string, Partial<Picked>, number][] = [
  ['everything', {}, 1111],
  ['the last 30 days', { days: 30 }, 11],
  ['one balance version', { balance: 60 }, 100],
  ['new players', { players: 'new' }, 1000],
  ['players who came back', { players: 'back' }, 111],
  ['touch screens', { device: 'touch' }, 10],
  ['computers', { device: 'computer' }, 1101],
];
for (const [what, picked, visits] of PICKS)
  test(`the visits of ${what} are added up`, () => {
    const slices: [Partial<Slice>, number][] = [
      [{}, 1],
      [{ age: 1, has_touch_screen: 1 }, 10],
      [{ age: 2, balance_version: 60 }, 100],
      [{ age: 3, is_new: 1 }, 1000],
    ];
    assert.equal(
      figures({ visits: slices.map(([slice, n]) => ({ ...VISITS, ...slice, visits: n })) }, picked).visits,
      visits,
    );
  });

const VERDICTS: [string, Partial<typeof SHIP>, string][] = [
  ['wins as often as its score predicts', {}, 'as its score says'],
  ['wins 12 points more', { fights: 200, won: 124, scores: 4000, opponent_scores: 4000 }, 'too strong'],
  ['wins 12 points less', { fights: 200, won: 76, scores: 4000, opponent_scores: 4000 }, 'too weak'],
  [
    'wins 9 points more over very many fights',
    { fights: 10_000, won: 5900, scores: 200_000, opponent_scores: 200_000 },
    'as its score says',
  ],
  [
    'wins a quarter of its fights against ships of 5 points more',
    { won: 25, opponent_scores: 2500 },
    'as its score says',
  ],
  ['wins half its fights against ships of 5 points more', { opponent_scores: 2500 }, 'too strong'],
  ['wins 80 of 99 fights', { fights: 99, won: 80 }, 'not sure yet'],
  ['wins 80 of 100 fights in 19 visits', { won: 80, visits: 19 }, 'not sure yet'],
];
for (const [what, of, verdict] of VERDICTS)
  test(`a ship that ${what} is judged "${verdict}"`, () => assert.equal(ship(of).verdict, verdict));

test('a draw counts as half a win', () => assert.equal(ship({ won: 40, drawn: 20 }).won, 50));

test('a ship is held against the mean of its scores, and of those of the ships it met', () => {
  const { score, opponents, predicted } = ship({ scores: 1770, opponent_scores: 2260 });
  assert.deepEqual([score, opponents, Math.round(predicted)], [17.7, 22.6, 25]);
});

test('the ships furthest from their scores come first', () => {
  const ships = [
    ['near', 55],
    ['far', 20],
    ['middle', 70],
  ].map(([ship_id, won]) => ({ ...SHIP, ship_id: ship_id as string, won: won as number }));
  assert.deepEqual(
    figures({ ships }).ships.map((s) => s.id),
    ['far', 'middle', 'near'],
  );
});

test('ships that can be judged come before those that can not', () => {
  const ships = [
    { ...SHIP, ship_id: 'new', fights: 1, won: 1 },
    { ...SHIP, ship_id: 'judged' },
  ];
  assert.deepEqual(
    figures({ ships }).ships.map((s) => s.id),
    ['judged', 'new'],
  );
});

test('the range that chance allows a ship is in percent', () =>
  assert.deepEqual([ship({}).low, ship({}).high].map(Math.round), [40, 60]));

test("a visit from a browser that can not tell what it played is neither a new player's nor of one who came back", () => {
  const visits = [{ ...VISITS, is_new: null }];
  assert.deepEqual(
    (['all', 'new', 'back'] as const).map((players) => figures({ visits }, { players }).visits),
    [10, 0, 0],
  );
});

test('chance could put 5 of 10 anywhere from 24% to 76%', () =>
  assert.deepEqual(
    chanceRange(0.5, 10).map((v) => Math.round(100 * v)),
    [24, 76],
  ));

const optionOf = ({ options }: ReturnType<typeof figures>, id: string) => options.find((o) => o.id === id)!;
const hazards = (visits: number, changed: number, values: Record<string, number>) =>
  optionOf(
    figures({
      options: [{ ...SLICE, option: 'hazards', visits, changed }],
      values: Object.entries(values).map(([value, matches]) => ({ ...SLICE, option: 'hazards', value, matches })),
    }),
    'hazards',
  );

test('an option that fewer than 2 in 100 visits change is hardly used', () =>
  assert.equal(hazards(200, 3, { normal: 300, high: 3 }).verdict, 'hardly used'));
test('an option that 2 in 100 visits change earns its place', () =>
  assert.equal(hazards(200, 4, { normal: 300, high: 4 }).verdict, 'earns its place'));
test('an option is not judged from fewer than 150 visits', () => {
  const { verdict, says } = hazards(149, 0, { normal: 300 });
  assert.deepEqual([verdict, says], ['not sure yet', 'Only 149 visits so far']);
});
test('what more than half of the matches are set to is suggested as the default', () => {
  assert.equal(hazards(30, 20, { normal: 24, high: 26 }).says, 'Most matches have "high", so try that as the default');
});
test('two other values with more than half between them are no better default', () =>
  assert.equal(hazards(30, 20, { normal: 20, high: 20, low: 20 }).verdict, 'not sure yet'));
test('no default is suggested from fewer than 50 matches', () =>
  assert.equal(hazards(30, 20, { normal: 9, high: 40 }).verdict, 'not sure yet'));

test('the most common other value is the one that is suggested', () => {
  assert.equal(
    hazards(30, 20, { low: 5, high: 50, custom: 5 }).says,
    'Most matches have "high", so try that as the default',
  );
});
for (const value of ['mixed', 'custom', 'tweaked'])
  test(`"${value}" is never suggested as the default`, () =>
    assert.equal(hazards(200, 180, { normal: 20, [value]: 180 }).verdict, 'earns its place'));
for (const id of ['daily_run', 'tweaks', 'budgets', 'extra_points', 'ships_kept'])
  test(`${id}, which is for one match, is never suggested as the default`, () => {
    const told = figures({
      options: [{ ...SLICE, option: id, visits: 200, changed: 180 }],
      values: [{ ...SLICE, option: id, value: 'on', matches: 180 }],
    });
    assert.equal(optionOf(told, id).verdict, 'earns its place');
  });
test('an option is judged by its own values alone', () => {
  const values = [
    { ...SLICE, option: 'hazards', value: 'high', matches: 60 },
    { ...SLICE, option: 'team_goal', value: 'tug', matches: 90 },
  ];
  assert.deepEqual(
    figures({ values })
      .options.filter((o) => o.verdict === 'another default')
      .map((o) => [o.label, o.says])
      .sort(),
    [
      ['Hazards', 'Most matches have "high", so try that as the default'],
      ['What two teams fight about', 'Most matches have "tug", so try that as the default'],
    ],
  );
});
test('the options to act on come first, and of these the least used', () => {
  const options = Object.entries({ hazards: 100, tweaks: 2, special_rule: 0 }).map(([option, changed]) => ({
    ...SLICE,
    option,
    visits: 200,
    changed,
  }));
  assert.deepEqual(
    figures({ options })
      .options.slice(0, 3)
      .map((o) => o.label),
    ['Special rules', 'Tweaks', 'Hazards'],
  );
});

test('a setting could be changed in every visit with a match', () => {
  const told = figures({ visits: [VISITS], options: [{ ...SLICE, option: 'setting.jokes', visits: 2, changed: 2 }] }),
    jokes = optionOf(told, 'setting.jokes');
  assert.deepEqual([jokes.visits, jokes.changed], [8, 25]);
});

test('a setting that most turn off is suggested as off', () => {
  const values = [{ ...SLICE, option: 'setting.jokes', value: '0', matches: 40 }];
  const told = figures({ visits: [{ ...VISITS, browser_matches: 60 }], values });
  assert.equal(optionOf(told, 'setting.jokes').says, 'Most matches have "off", so try that as the default');
});

test('every setting that the game tells of has a name on the page', () => {
  assert.deepEqual(changedSettings(), {});
  assert.deepEqual(
    Object.keys(settings()).filter((key) => key !== 'customKeys' && !Object.hasOwn(SETTING_LABELS, key)),
    [],
  );
});

test('a day without a visit is there with none', () => {
  const today = Math.floor(NONE.counted_at / (24 * 60 * 60_000)),
    { age: _, ...slice } = SLICE,
    { days } = figures({ days: [{ ...slice, day: today, visits: 3 }] }, { days: 7 });
  assert.deepEqual([days.length, days[0], days[13]], [14, { day: today - 13, visits: 0 }, { day: today, visits: 3 }]);
});

test('hours are added up by mode, and by the sides of a melee', () => {
  const mode = { ...SLICE, mode: 'melee', melee_sides: 'free', matches: 1, seconds: 3600 };
  assert.deepEqual(
    figures({
      modes: [mode, { ...mode, age: 1 }, { ...mode, mode: 'gauntlet', melee_sides: 'not-applicable', seconds: 9000 }],
    }).modes,
    [
      { label: 'Gauntlet', hours: 2.5 },
      { label: 'Free for all', hours: 2 },
    ],
  );
});

test('the matches, hours and fights between people are those of all modes and ships', () => {
  const mode = { ...SLICE, mode: 'gauntlet', melee_sides: 'not-applicable', matches: 2, seconds: 5400 };
  const { matches, hours, fightsBetweenPeople } = figures({
    modes: [mode, { ...mode, mode: 'campaign', matches: 3 }],
    ships: [SHIP, { ...SHIP, ship_id: 'b' }],
  });
  assert.deepEqual([matches, hours, fightsBetweenPeople], [5, 3, 100]);
});

test('how far visits get is told step by step', () => {
  assert.deepEqual(
    figures({ visits: [VISITS] }).steps.map((s) => [s.label, s.visits]),
    [
      ['Opened the page', 10],
      ['Started a match', 7],
      ['Finished one', 6],
      ['Started another', 4],
    ],
  );
});

test('a special is told of from 30 fights on, the most unused first', () => {
  const special = (ship_id: string, fights: number, unused: number) => ({ ...SLICE, ship_id, fights, unused });
  assert.deepEqual(
    figures({ specials: [special('few', 29, 29), special('used', 40, 10), special('ignored', 40, 30)] }).specials.map(
      (s) => [s.id, s.unused],
    ),
    [
      ['ignored', 75],
      ['used', 25],
    ],
  );
});

test('the balance versions to pick from are those known, the newest first', () => {
  assert.deepEqual(
    versionsIn({ ...NONE, visits: [0, 60, 62, 60].map((balance_version) => ({ ...VISITS, balance_version })) }),
    [62, 60],
  );
});

const HEADLINES: [string, Partial<Totals>][] = [
  ['No visits to show', {}],
  ['Too few matches to judge anything yet', { visits: [VISITS] }],
  ['Nothing stands out so far', { visits: [VISITS], ships: [SHIP] }],
  ['1 ship is far from what the score predicts', { visits: [VISITS], ships: [{ ...SHIP, won: 90 }] }],
  [
    '2 ships are far from what the score predicts',
    {
      visits: [VISITS],
      ships: [
        { ...SHIP, won: 90 },
        { ...SHIP, ship_id: 'b', won: 10 },
      ],
    },
  ],
  [
    '1 option needs another default',
    { visits: [VISITS], values: [{ ...SLICE, option: 'hazards', value: 'high', matches: 60 }] },
  ],
  [
    '1 ship is far from what the score predicts, 1 option is hardly used, and 1 option needs another default',
    {
      visits: [VISITS],
      ships: [{ ...SHIP, won: 90 }],
      options: [{ ...SLICE, option: 'tweaks', visits: 200, changed: 0 }],
      values: [{ ...SLICE, option: 'hazards', value: 'high', matches: 60 }],
    },
  ],
  [
    '1 option is hardly used',
    { visits: [VISITS], options: [{ ...SLICE, option: 'hazards', visits: 200, changed: 0 }] },
  ],
];
for (const [says, totals] of HEADLINES)
  test(`the page can begin with "${says}"`, () => assert.equal(headline(figures(totals)), says));

const online = (outcome: OnlineOutcome, trouble: OnlineTrouble | null, games: number, slice: Partial<Slice> = {}) => ({
  ...SLICE,
  ...slice,
  outcome,
  trouble,
  games,
});

test('online games are those in which somebody tried to join, by how they went', () => {
  const { troubles: _, ...f } = figures({
    online: [
      online('went-well', null, 71),
      online('played-on', 'versions', 6),
      online('went-wrong', 'versions', 2),
      online('went-wrong', 'lost', 3),
      online('nobody-came', null, 31),
    ],
  }).online;
  assert.deepEqual(f, { games: 82, wentWell: 71, playedOn: 6, wentWrong: 5, nobodyCame: 31 });
});

test('each trouble says how many online games it spoiled, and how many got over it', () => {
  const { troubles } = figures({
    online: [online('played-on', 'versions', 6), online('went-wrong', 'versions', 2)],
  }).online;
  assert.deepEqual(
    troubles.filter((t) => t.wentWrong || t.playedOn),
    [{ label: 'Different versions of the game, after a release', wentWrong: 2, playedOn: 6 }],
  );
});

for (const [n, all, says] of [
  [3, 1296, 'under 1%'],
  [1290, 1296, 'over 99%'],
  [0, 9, '0%'],
  [9, 9, '100%'],
  [1, 3, '33%'],
] as const) {
  test(`${n} of ${all} is ${says}`, () => assert.equal(percent(n, all), says));
}

test('online games go by what is picked', () => {
  assert.equal(
    figures(
      { online: [online('went-well', null, 3), online('went-well', null, 4, { has_touch_screen: 1 })] },
      { device: 'touch' },
    ).online.games,
    4,
  );
});

test('the fights of a ship from before it was renamed count with those since', () => {
  const ships = ['formic_breaker', 'chain_breaker'].map((ship_id) => ({ ...SHIP, ship_id }));
  assert.deepEqual(
    figures({ ships }).ships.map((s) => [s.id, s.fights]),
    [['chain_breaker', 200]],
  );
});

test('the unused specials of a ship from before it was renamed count with those since', () => {
  const specials = ['formic_breaker', 'chain_breaker'].map((ship_id) => ({
    ...SLICE,
    ship_id,
    fights: 100,
    unused: 50,
  }));
  assert.deepEqual(figures({ specials }).specials, [{ id: 'chain_breaker', fights: 200, unused: 50 }]);
});
