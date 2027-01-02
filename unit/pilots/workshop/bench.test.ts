// The bench on which an author of a pilot works (pilots/workshop/bench.ts): its versions, practice fights, checks and the choice in the end.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { loadConfig } from '../../../src/config/config.ts';
import { readJson } from '../../support/read-json.ts';
import { flyAll, type Limits } from '../../../pilots/pool.ts';
import { flyBout, type Entrant, type Result } from '../../../pilots/bouts.ts';
import { apart, contenders, startBench, Workbench } from '../../../pilots/workshop/bench.ts';
import { seatOf } from '../../../pilots/workshop/score.ts';
import { CHECK_SHIPS } from '../../../pilots/workshop/ships.ts';
import { CHECKS, FIGHTS } from '../../../pilots/workshop/terms.ts';
import { CHECK_FIGHTS } from '../../../pilots/workshop/tools.ts';
import '../../support/chance.ts';
import { withFolder } from '../authors.ts';
import { strengthOf, madeUp, use, withBench } from './bench.set-up.ts';

// ---------------------------------------------------------------- the bench

const THRUSTS = 'function think() { return { thrust: true }; }',
  LOGS = 'function think() { log("here"); return {}; }';
const HANGS = 'function think() { return [].indexOf.call({ length: 2 ** 53 - 1 }, 1); }';

/** Each fight's place of the program, the ship it flew, and the enemy's. */
const sides = (b: Workbench) =>
  b.state.fights.map(({ bout, mine }) => {
    const ships = [bout.ship, bout.otherShip];
    return [mine, ships[mine], ships[1 - mine]] as const;
  });
/** Makes it as if all but `left` of the fights had been flown. */
function leaveFights(b: Workbench, left: number): void {
  b.state.fights.push(...Array.from({ length: b.fightsLeft - left }, () => b.state.fights[0]));
}
/** What `inspect_moment` shows the pilot to have been told. */
const toldIn = (seen: string) => JSON.parse(seen.slice(seen.indexOf('{'))) as { time: number; me: { crew: number } };

/** Programs for made-up fights (`madeUp`), which go by the strength alone. All others count as even. */
const STRONG = '// strength 2',
  EVEN = '// strength 1',
  WEAK = '// strength 0';

/**
 * Really flies the fights, for tests of what a program does in them. Without a thread for each, as starting one takes longer than such a fight:
 * that is only for a program that hangs (`onThreads`), and to see that a fight recorded there can be played again.
 */
const flyHere =
  (seconds: number): typeof flyAll =>
  async (entrants, bouts, limits) => {
    const roster = loadConfig(readJson),
      results: Result[] = [];
    for (const bout of bouts)
      results.push(await flyBout(roster, entrants, bout, undefined, limits?.seconds ?? seconds));
    return { results, disqualified: [] };
  };
const withFights = (what: (b: Workbench, folder: string) => Promise<void>, seconds = 2) =>
  withBench(what, flyHere(seconds));
const onThreads = (what: (b: Workbench) => Promise<void>, limits: Limits) =>
  withFolder(async (folder) => what(await Workbench.open(folder, 'one', limits)));

test("a program that can't be loaded is said to be wrong, and can't be saved", () =>
  withFights(async (b) => {
    const [written, saved] = await use(b, ['write_program', { code: 'function think( {' }], ['save_version', {}]);
    assert.ok(written.includes('SyntaxError'), written);
    assert.ok(saved.includes("isn't saved"), saved);
    assert.deepEqual(b.state.versions, []);
  }));

test('a piece of a program is replaced only if it is there exactly once', () =>
  withBench(async (b) => {
    b.state.code = THRUSTS;
    const [twice, none, once] = await use(
      b,
      ['edit_program', { old: 't', new: 'x' }],
      ['edit_program', { old: 'nowhere', new: 'x' }],
      ['edit_program', { old: 'true', new: 'false' }],
    );
    assert.ok(twice.includes('more than once'), twice);
    assert.ok(none.includes("isn't in the program"), none);
    assert.ok(once.includes('can be loaded'), once);
    assert.equal(b.state.code, THRUSTS.replace('true', 'false'));
  }));

test('a dollar sign in a new piece of a program stays one', () =>
  withBench(async (b) => {
    b.state.code = THRUSTS;
    await use(b, ['edit_program', { old: 'function', new: 'const $a = "$&"; function' }]);
    assert.equal(b.state.code, `const $a = "$&"; ${THRUSTS}`);
  }));

test('an older version can be made the program again', () =>
  withBench(async (b) => {
    b.state.code = THRUSTS;
    await use(b, ['save_version', {}]);
    b.state.code = LOGS;
    await use(b, ['restore_version', { version: 'v1' }]);
    assert.equal(b.state.code, THRUSTS);
  }));

test('in mixed fights both pilots fly each ship of an arena', () =>
  withBench(async (b) => {
    b.state.code = THRUSTS;
    await use(b, ['fly', { against: ['easy'], fights: 4 }]);
    const flown = sides(b);
    assert.deepEqual(
      flown.map(([place]) => place),
      [0, 1, 0, 1],
    );
    assert.notEqual(flown[0][1], flown[1][1]);
  }));

test('with ships of its choice a pilot keeps its ship, and changes places only', () =>
  withBench(async (b) => {
    b.state.code = THRUSTS;
    await use(b, ['fly', { against: ['easy'], fights: 4, ships: ['tomb_scythe'], enemy_ships: ['bastion_carrier'] }]);
    assert.deepEqual(
      sides(b),
      [0, 1, 0, 1].map((place) => [place, 'tomb_scythe', 'bastion_carrier']),
    );
  }));

test('fights are in new arenas each time, unless old ones are asked for', () =>
  withBench(async (b) => {
    b.state.code = THRUSTS;
    const fly = (more: object): [string, unknown] => ['fly', { against: ['easy'], fights: 2, ...more }];
    await use(b, fly({}), fly({}), ['write_program', { code: LOGS }], fly({ first_arena: 0 }), fly({}));
    assert.deepEqual(
      b.state.fights.map((f) => f.bout.arena),
      [0, 0, 1, 1, 0, 0, 2, 2],
    );
  }));

test('a fight that the same programs had before costs nothing, and comes out the same', () =>
  withBench(async (b) => {
    b.state.code = WEAK;
    const fly: [string, unknown] = ['fly', { against: ['easy'], fights: 4, first_arena: 0 }],
      [before, again] = await use(b, fly, fly);
    assert.equal(again, before);
    assert.equal(b.fightsLeft, FIGHTS - 4);
  }));

test('a fight that counts again names its enemy as it is called now', () =>
  withBench(async (b) => {
    b.state.code = THRUSTS;
    const fly = (against: string): [string, unknown] => ['fly', { against: [against], fights: 2, first_arena: 0 }];
    await use(b, fly('current'), ['save_version', {}]);
    const [, , first] = await use(
      b,
      ['write_program', { code: LOGS }],
      ['restore_version', { version: 'v1' }],
      fly('v1'),
      ['write_program', { code: LOGS }],
    );
    assert.ok(first.includes(' against v1 in '), first);
    assert.ok(!first.includes('against current'), first);
  }));

test("of a comparison only the fights that weren't flown before count", () =>
  withBench(async (b) => {
    b.state.code = FIRES;
    await use(
      b,
      ['save_version', {}],
      ['fly', { version: 'v1', against: ['easy'], fights: 4 }],
      ['write_program', { code: THRUSTS }],
      ['compare', { a: 'v1', b: 'current', against: ['easy'], fights: 4, first_arena: 0 }],
    );
    assert.equal(b.fightsLeft, FIGHTS - 8);
  }));

test('with no fights left, those flown before can still be asked for', () =>
  withBench(async (b) => {
    b.state.code = THRUSTS;
    const fly: [string, unknown] = ['fly', { against: ['easy'], fights: 2, first_arena: 0 }];
    await use(b, fly);
    leaveFights(b, 0);
    const [again] = await use(b, fly);
    assert.ok(again.startsWith('current got'), again);
  }));

test("a pilot can fight its author's older versions", () =>
  withBench(async (b) => {
    b.state.code = THRUSTS;
    await use(b, ['save_version', {}]);
    b.state.code = LOGS;
    const [flown] = await use(b, ['fly', { against: ['v1'], fights: 2 }]);
    assert.ok(flown.includes('| v1 | '), flown);
  }));

test("a pilot can fight the rivals, and its author isn't given their code", () =>
  withFights(async (b) => {
    b.state.code = THRUSTS;
    const [flown, read, copied] = await use(
      b,
      ['fly', { against: ['rival_1', 'rival_2'], fights: 4 }],
      ['read_program', { version: 'rival_1' }],
      ['restore_version', { version: 'rival_1' }],
    );
    assert.ok(flown.includes('| rival_1 | ') && flown.includes(' against rival_2 in '), flown);
    assert.ok(read.includes('There is no version rival_1'), read);
    assert.ok(copied.includes('There is no version rival_1'), copied);
  }));

test("if it isn't said whom to fight, it is the hard computer pilot and the rivals", () =>
  withBench(async (b) => {
    b.state.code = THRUSTS;
    await use(b, ['fly', { fights: 6 }]);
    assert.deepEqual([...new Set(b.state.fights.map((f) => f.seats[1 - f.mine].name))], ['hard', 'rival_1', 'rival_2']);
  }));

test('only arenas that were flown before can be asked for, or the next', () =>
  withBench(async (b) => {
    b.state.code = THRUSTS;
    const [flown] = await use(b, ['fly', { against: ['easy'], fights: 2, first_arena: 1 }]);
    assert.ok(flown.includes('the next new one, 0'), flown);
  }));

test('in fights of the same ship both pilots fly it', () =>
  withBench(async (b) => {
    b.state.code = THRUSTS;
    await use(b, ['fly', { against: ['easy'], fights: 2, ships: ['bastion_carrier'], same_ship: true }]);
    assert.deepEqual(
      b.state.fights.map(({ bout }) => [bout.ship, bout.otherShip]),
      [
        ['bastion_carrier', 'bastion_carrier'],
        ['bastion_carrier', 'bastion_carrier'],
      ],
    );
  }));

test('no more than 480 fights are flown at once', () =>
  withBench(async (b) => {
    b.state.code = THRUSTS;
    const [flown] = await use(b, ['fly', { fights: 484 }]);
    assert.ok(flown.includes('480 are the most at once'), flown);
  }));

test("fights with a pilot that hangs don't count for anybody, and it is named", () =>
  onThreads(
    async (b) => {
      saved(b, HANGS);
      b.state.code = THRUSTS;
      const [flown] = await use(b, ['fly', { against: ['easy', 'v1'], fights: 4 }]);
      assert.ok(flown.includes('v1 ran for far too long'), flown);
      assert.equal(b.fightsLeft, FIGHTS);
    },
    { seconds: 2, threads: 1, patience: 1000 },
  ));

test('nobody can fly more fights than are left', () =>
  withBench(async (b) => {
    b.state.code = THRUSTS;
    await use(b, ['fly', { against: ['easy'], fights: 2 }]);
    leaveFights(b, 1);
    const [flown] = await use(b, ['fly', { fights: 48 }]);
    assert.ok(flown.includes('you have 1 left'), flown);
  }));

const FIRES = 'function think() { return { primary: true }; }';

test('two programs are compared in the same arenas', () =>
  withBench(async (b) => {
    b.state.code = FIRES;
    await use(b, ['save_version', {}]);
    b.state.code = THRUSTS;
    await use(b, ['compare', { a: 'v1', b: 'current', against: ['easy'], fights: 4 }]);
    const flown = b.state.fights.map(({ bout, mine }) => [bout.seed, bout.ship, mine]);
    assert.deepEqual(flown.slice(4), flown.slice(0, 4));
  }));

test('the key of an ability can be switched off for one of two programs', () =>
  withFights(async (b) => {
    b.state.code = FIRES;
    const [, plain, muted] = await use(
      b,
      ['compare', { a: 'current', b: 'current', b_without: 'primary', against: ['easy'], fights: 2 }],
      ['inspect_fight', { fight: 1 }],
      ['inspect_fight', { fight: 3 }],
    );
    assert.ok(plain.includes('you used primary'), plain);
    assert.ok(!muted.includes('you used primary'), muted);
  }));

/** The second at the start of each row of what `inspect_fight` shows. */
const secondsShown = (seen: string) =>
  seen
    .split('\n')
    .filter((l) => /^\| \d/.test(l))
    .map((l) => l.split(' | ')[0]);

/** Compares a weak program with one that is as good as its foe, as `a` and `b`, in so many fights. */
const weakAndEven = (fights: number, what: (compared: string) => void, fly = madeUp()) =>
  withBench(async (b) => {
    b.state.code = WEAK;
    await use(b, ['save_version', {}]);
    b.state.code = EVEN;
    const [compared] = await use(b, ['compare', { a: 'v1', b: 'current', against: ['easy'], fights }]);
    what(compared);
  }, fly);

test('a comparison says which program did better, if it did so in enough arenas', () =>
  weakAndEven(16, (compared) => {
    assert.match(compared, /The difference is \+\d.* for current\. That is more than luck explains/);
    assert.match(compared, /current did better in \d+ fights .* and worse in no fight/);
  }));

test('a comparison says with which ships a program did better', () =>
  weakAndEven(16, (compared) => assert.match(compared, /gained or lost by your ship: \w+ \+\d/)));

test('a comparison that comes out better here and worse there says that it can be luck', () =>
  weakAndEven(
    16,
    (compared) => assert.ok(compared.includes('That can be luck'), compared),
    madeUp((e, _foe, { arena }) => {
      if (e.code !== EVEN) return 1;
      return arena < 5 ? 2 : 0;
    }),
  ));

test("a comparison in a few arenas says that it can't tell", () =>
  weakAndEven(4, (compared) => assert.ok(compared.includes('too few arenas to tell'), compared)));

test('a fight can be looked into second by second, with what the pilot logged', () =>
  withFights(async (b) => {
    b.state.code = LOGS;
    const [, seen] = await use(b, ['fly', { against: ['easy'], fights: 2 }], ['inspect_fight', { fight: 2 }]);
    assert.ok(seen.includes('| 0 | ') && seen.includes('| 1 | '), seen);
    assert.ok(seen.endsWith('here'), seen);
  }));

test('a part of a fight can be looked into', () =>
  withFights(async (b) => {
    b.state.code = LOGS;
    const [, start, end] = await use(
      b,
      ['fly', { against: ['easy'], fights: 2 }],
      ['inspect_fight', { fight: 1, to: 0.5 }],
      ['inspect_fight', { fight: 1, from: 1 }],
    );
    assert.deepEqual([secondsShown(start), secondsShown(end)[0]], [['| 0'], '| 1']);
  }));

test('a look at a time after the end of a fight says how long that was', () =>
  withFights(async (b) => {
    b.state.code = LOGS;
    const [, seen] = await use(
      b,
      ['fly', { against: ['easy'], fights: 2 }],
      ['inspect_fight', { fight: 1, from: 100 }],
    );
    assert.ok(seen.includes('drawn after 2 s') && seen.includes('the fight lasted 2 s'), seen);
  }));

test('an ability that is held shows as used', () =>
  withFights(async (b) => {
    b.state.code = 'function think() { return { secondary: true }; }';
    const [, seen] = await use(
      b,
      ['fly', { against: ['easy'], fights: 2, ships: ['stasis_warden'] }],
      ['inspect_fight', { fight: 1 }],
    );
    assert.ok(seen.includes('you held secondary (channel)'), seen);
  }));

const DIVES =
  'function think({ me, body }) { const to = Math.atan2(body.y - me.y, body.x - me.x) - me.angle; return { turn: Math.atan2(Math.sin(to), Math.cos(to)), thrust: true }; }';

test('a moment after a ship is lost shows the last that its pilot was told', () =>
  withFights(async (b) => {
    b.state.code = DIVES;
    const [, seen] = await use(
      b,
      ['fly', { against: ['easy'], fights: 2 }],
      ['inspect_moment', { fight: 1, time: 100 }],
    );
    assert.ok(toldIn(seen).me.crew > 0, seen);
  }, 15));

test('a moment of a fight shows what the pilot was told then, and what it pressed', () =>
  withFights(async (b) => {
    b.state.code = THRUSTS;
    const [, seen] = await use(
      b,
      ['fly', { against: ['easy'], fights: 2 }],
      ['inspect_moment', { fight: 1, time: 1.05 }],
    );
    assert.ok(seen.startsWith('At 1.00 s you pressed thrust'), seen);
    assert.equal(toldIn(seen).time, 1);
  }));

test('who asks again after a crash gets the same answers, and nothing is done twice', () =>
  withBench(async (b, folder) => {
    const calls = [
      { id: 'a', tool: 'write_program', input: { code: THRUSTS } },
      { id: 'b', tool: 'save_version', input: {} },
    ];
    const first = await b.answer(calls),
      again = await Workbench.open(folder, 'one', {}, madeUp());
    assert.deepEqual(await again.answer(calls), first);
    assert.equal(again.state.versions.length, 1);
  }));

const isAside = (ship: string) => (CHECK_SHIPS as readonly string[]).includes(ship);
/** Wins in the practice ships, and loses in those for checks. */
const TUNED = 'tuned to the practice ships';
const tuned = madeUp((e, _foe, { ship, otherShip }) => {
  if (e.code !== TUNED) return strengthOf(e);
  return isAside(ship) && isAside(otherShip!) ? 0 : 2;
});

test('a check tells how a program does in ships set aside and in the practice ships', () =>
  withBench(async (b) => {
    b.state.code = TUNED;
    const [checked] = await use(b, ['check', {}]);
    assert.ok(checked.includes('| current (this one) | 0% ± 0 | 100% ± 0 | no |'), checked);
  }, tuned));

test("a check doesn't say which ships were set aside", () =>
  withBench(async (b) => {
    b.state.code = TUNED;
    const [checked, inspected] = await use(b, ['check', {}], ['inspect_fight', { fight: 1 }]);
    for (const id of CHECK_SHIPS) assert.ok(!checked.includes(id), checked);
    assert.ok(inspected.includes('There is no fight 1'), inspected);
  }, tuned));

test('a check shows the earlier ones too', () =>
  withBench(async (b) => {
    await use(b, ['write_program', { code: WEAK }], ['save_version', {}], ['check', {}]);
    const [, checked] = await use(b, ['write_program', { code: STRONG }], ['check', {}]);
    assert.ok(
      checked.includes('| 1 | v1 | 0% ± 0 |') && checked.includes('| 2 | current (this one) | 100% ± 0 |'),
      checked,
    );
  }));

test('a check costs fights, but not for a program that was checked before', () =>
  withBench(async (b) => {
    b.state.code = EVEN;
    const [first, again] = await use(b, ['check', {}], ['check', {}]);
    assert.equal(again, first);
    assert.equal(b.fightsLeft, FIGHTS - CHECK_FIGHTS);
  }));

test('there are only so many checks', () =>
  withBench(async (b) => {
    saved(b, ...Array.from({ length: CHECKS + 1 }, (_, n) => `${EVEN}, ${n}`));
    const checked = await use(b, ...b.state.versions.map((v): [string, unknown] => ['check', { version: v.name }]));
    assert.ok(checked.at(-2)!.includes('0 checks left'), checked.at(-2));
    assert.ok(checked.at(-1)!.includes('You have used all your'), checked.at(-1));
  }));

test('a check says how far the scores moved since the earlier ones', () =>
  withBench(async (b) => {
    await use(b, ['write_program', { code: WEAK }], ['check', {}]);
    const [, , checked] = await use(b, ['save_version', {}], ['write_program', { code: TUNED }], ['check', {}]);
    assert.ok(
      checked.includes(
        'From check 1 (v1) to this one: +0.0 ± 0.0, which can be luck, in the ships set aside. +100.0 ± 0.0, in the practice ships.',
      ),
      checked,
    );
  }, tuned));

test("a check compares two programs arena by arena, so what an arena does to both isn't taken for luck", () =>
  withBench(
    async (b) => {
      await use(b, ['write_program', { code: `${EVEN}, one` }], ['check', {}]);
      const [, checked] = await use(b, ['write_program', { code: `${EVEN}, two` }], ['check', {}]);
      assert.ok(checked.includes('| 49% ± 15 |') && checked.includes('to this one: +0.0 ± 0.0'), checked);
    },
    madeUp((e, _foe, { arena }) => (e.code?.startsWith(EVEN) ? (arena % 2) * 2 : 1)),
  ));

test('a check with a program that hangs is used up, as it would tell about the ships for nothing', () =>
  withBench(
    async (b) => {
      b.state.code = STRONG;
      const [checked] = await use(b, ['check', {}]);
      assert.ok(checked.includes('current (this one) | ran for far too long | | ? |'), checked);
      assert.ok(checked.includes(`${CHECKS - 1} checks left`), checked);
      assert.equal(b.fightsLeft, FIGHTS - CHECK_FIGHTS);
    },
    madeUp(strengthOf, (e) => e.code === STRONG),
  ));

/** Made-up fights, in the first of which the first program's code went wrong 37 times. */
const faultyFirst: typeof flyAll = async (...a) => {
  const flown = await madeUp()(...a),
    r = flown.results[0];
  r.faults[seatOf(r, 0)] = { count: 37, first: 'at 3 s', grounded: false };
  return flown;
};

test('a check says that the code went wrong, but not how often or in which ships', () =>
  withBench(async (b) => {
    b.state.code = EVEN;
    const [checked] = await use(b, ['check', {}]);
    assert.ok(checked.includes('| yes |'), checked);
    assert.ok(!checked.includes('37'), checked);
  }, faultyFirst));

test("a pilot begun before ships were set aside can't be gone on with", () =>
  withFolder(async (folder) => {
    await writeFile(
      path.join(folder, 'one.bench.json'),
      JSON.stringify({ code: null, versions: [], programs: {}, fights: [], nextArena: 0, answers: {} }),
    );
    await assert.rejects(Workbench.open(folder, 'one', {}, madeUp()), /begun before ships were set aside/);
  }));

test("a rival can't be checked", () =>
  withBench(async (b) =>
    assert.ok((await use(b, ['check', { version: 'rival_1' }]))[0].includes('Give one of your versions')),
  ));

test('in the end a version that is tuned to the practice ships counts for less than one that does well in others too', () =>
  withBench(
    async (b) => {
      saved(b, `${STRONG}, but only against easy`, TUNED);
      assert.equal((await b.choose())!.name, 'v1');
    },
    madeUp((e, foe, { ship }) => {
      if (e.code === TUNED) return isAside(ship) ? 0 : 2;
      if (e.code?.startsWith(STRONG)) return foe.skill === 'hard' ? 0 : 2;
      return 1;
    }),
  ));

test('the best of the saved versions counts, not the last', () =>
  withBench(async (b, folder) => {
    b.state.code = STRONG;
    await use(b, ['save_version', {}]);
    b.state.code = WEAK;
    assert.equal((await b.choose())!.name, 'v1');
    assert.equal(await readFile(path.join(folder, 'final', 'one.js'), 'utf8'), STRONG);
  }));

/** Saves these programs as v1, v2... */
function saved(b: Workbench, ...codes: string[]): void {
  for (const [n, code] of codes.entries()) {
    b.state.programs[n] = code;
    b.state.versions.push({ name: `v${n + 1}`, hash: String(n), note: '' });
  }
}

test('of two versions that did as well the later counts', () =>
  withBench(async (b) => {
    saved(b, EVEN, `${EVEN}, again`);
    assert.equal((await b.choose())!.name, 'v2');
  }));

const isComputer = (e: Entrant) => e.skill !== undefined;
test('a version that beats the rivals counts for more than one that beats the computer pilots', () =>
  withBench(
    async (b) => {
      saved(b, 'beats rivals', 'beats computers');
      assert.equal((await b.choose())!.name, 'v1');
    },
    madeUp((e, foe) => (e.code === (isComputer(foe) ? 'beats computers' : 'beats rivals') ? 2 : 1)),
  ));

test("a version that only did best in the first round doesn't count", () =>
  withBench(
    async (b) => {
      saved(b, 'best later', 'best at first');
      assert.equal((await b.choose(4))!.name, 'v1');
    },
    madeUp((e, _foe, { arena }) => (e.code === (arena < 4 ? 'best at first' : 'best later') ? 2 : 1)),
  ));

test("a version that ran for far too long isn't chosen", () =>
  withBench(
    async (b) => {
      saved(b, WEAK, STRONG);
      assert.equal((await b.choose())!.name, 'v1');
    },
    madeUp(strengthOf, (e) => e.code === STRONG),
  ));

test('work that goes on after the choice leads to a new one', () =>
  withBench(async (b) => {
    await use(b, ['write_program', { code: WEAK }]);
    await b.choose();
    await use(b, ['write_program', { code: EVEN }]);
    assert.equal((await b.choose())!.name, 'v2');
  }));

test('only the last twelve versions are compared in the end', () =>
  withBench(async (b) => {
    saved(b, STRONG, ...Array.from({ length: 12 }, (_, n) => `${WEAK}, ${n}`));
    assert.notEqual((await b.choose())!.name, 'v1');
  }));

test('a program that was saved more than once is compared once, and takes no place of another', () => {
  const version = (name: string, hash: string) => ({ name, hash, note: '' }),
    others = Array.from({ length: 11 }, (_, n) => version(`v${n + 2}`, `other ${n}`));
  assert.deepEqual(
    contenders([version('v1', 'same'), ...others, version('v13', 'same')]).map((v) => v.name),
    [...others.map((v) => v.name), 'v13'],
  );
});

test('the best versions fly three times as many more fights, and all of them count', () =>
  withBench(async (b) => {
    b.state.code = THRUSTS;
    assert.equal((await b.choose(1))!.arenas, 4);
  }));

test("no version is chosen if a rival's program ran for far too long", async () => {
  const rival = await readFile('pilots/workshop/rivals/rival_2.js', 'utf8');
  await withBench(
    async (b) => {
      b.state.code = THRUSTS;
      await assert.rejects(b.choose(), /rival_2 ran for far too long/);
    },
    madeUp(strengthOf, (e) => e.code === rival),
  );
});

test('a program that was never saved is one of those compared in the end', () =>
  withBench(async (b) => {
    b.state.code = THRUSTS;
    assert.equal((await b.choose(1))!.name, 'v1');
  }));

test('an author with no program that flies has no pilot', () =>
  withBench(async (b) => assert.equal(await b.choose(), null)));

test('the bench is a program of its own that does what the tools say', () =>
  withFolder(async (folder) => {
    const bench = startBench(folder, 'one');
    try {
      const { texts, fightsLeft } = await bench.answer([{ id: 'a', tool: 'write_program', input: { code: THRUSTS } }]);
      assert.ok(texts[0].includes('can be loaded'), texts[0]);
      assert.equal(fightsLeft, FIGHTS);
    } finally {
      bench.close();
    }
  }));

/**
 * What a program started like the bench for `folder` may do: read a file of the game's, read one of the machine's, and
 * start programs.
 */
function mayApart(folder: string): unknown {
  const { env, execArgv } = apart(folder);
  const tries = `const { readFileSync } = require('node:fs');
  const may = (f) => { try { readFileSync(f); return true; } catch (e) { return e.code; } };
  console.log(JSON.stringify([may('package.json'), may('/etc/hosts'), process.permission.has('child')]));`;
  const { stdout } = spawnSync(process.execPath, [...execArgv, '-e', tries], { env, encoding: 'utf8' });
  return JSON.parse(stdout);
}

test("the bench is given none of our keys, and no files but the game's and the run's", () =>
  withFolder(async (folder) => {
    assert.deepEqual(Object.keys(apart(folder).env), ['PATH']);
    assert.deepEqual(mayApart(folder), [true, 'ERR_ACCESS_DENIED', false]);
  }));
