// The workshop, where AI models build pilots with tools (pilots/workshop/): the bench with the tools, the talk with the model,
// and grading. The model is a stand-in here, so nothing is paid for.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { loadRoster } from '../../../tools/fights.ts';
import { flyAll, type Limits } from '../../../pilots/pool.ts';
import { COMPUTERS, flyBout, type Bout, type Entrant, type Result } from '../../../pilots/bouts.ts';
import { CONTESTANTS, costOf } from '../../../pilots/authors/contestants.ts';
import { Failed, type Answer, type Call } from '../../../pilots/authors/models.ts';
import { apart, contenders, startBench, Workbench, type Remote } from '../../../pilots/workshop/bench.ts';
import { brief } from '../../../pilots/workshop/brief.ts';
import { grade, theField } from '../../../pilots/workshop/grade.ts';
import { replay } from '../../../pilots/workshop/replay.ts';
import { scoreOf, seatOf } from '../../../pilots/workshop/score.ts';
import { CHECK_SHIPS, HELD_BACK_SHIPS, PRACTICE_SHIPS } from '../../../pilots/workshop/ships.ts';
import { CHECKS, FIGHTS, MOST_ANSWERS } from '../../../pilots/workshop/terms.ts';
import { build, loadTalk, spentBy, type Ask, type Talk } from '../../../pilots/workshop/talk.ts';
import { CHECK_FIGHTS, RIVALS, wrongWith } from '../../../pilots/workshop/tools.ts';
import '../../support/chance.ts';
import { withFolder } from '../authors.ts';

// ---------------------------------------------------------------- the ships

test('no ship is both for practice, for checks or held back', () => {
  assert.deepEqual([PRACTICE_SHIPS.length, new Set([...PRACTICE_SHIPS, ...CHECK_SHIPS, ...HELD_BACK_SHIPS]).size], [18, 36]);
});

test('every kind of ability of the ships held back and those for checks can be practised, and so can keys that have to be let go', async () => {
  const { ships } = loadRoster(), kinds = (ids: readonly string[]) => new Set(ids.flatMap((id) => {
    const { primary, secondary } = ships.find((s) => s.id === id)!;
    return [primary, secondary].flatMap((a) => (!a ? [] : [a.type, ...('burstOnRelease' in a && a.burstOnRelease ? ['let go'] : [])]));
  }));
  const practised = kinds(PRACTICE_SHIPS);
  for (const kind of kinds([...HELD_BACK_SHIPS, ...CHECK_SHIPS])) assert.ok(practised.has(kind), kind);
});

test('an author is told of the practice ships, but not which ships are held back or for checks', async () => {
  const text = await brief(5);
  for (const id of PRACTICE_SHIPS) assert.ok(text.includes(`"id":"${id}"`), id);
  for (const id of [...HELD_BACK_SHIPS, ...CHECK_SHIPS]) assert.ok(!text.includes(id), id);
});

// ---------------------------------------------------------------- the bench

const THRUSTS = 'function think() { return { thrust: true }; }', LOGS = 'function think() { log("here"); return {}; }';
const HANGS = 'function think() { return [].indexOf.call({ length: 2 ** 53 - 1 }, 1); }';

/** Programs for made-up fights (`madeUp`), which go by the strength alone. All others count as even. */
const STRONG = '// strength 2', EVEN = '// strength 1', WEAK = '// strength 0';
const strengthOf = ({ code }: Entrant) => Number(/^\/\/ strength (\d)/.exec(code ?? '')?.[1] ?? 1);
/**
 * Stands in for the fights, for tests of what the bench does with their results: the stronger of two wins, and equals draw.
 * `strength` can say who is how strong, against whom and where, and `hangs` who runs for far too long.
 */
const madeUp = (strength: (e: Entrant, foe: Entrant, bout: Bout) => number = strengthOf, hangs: (e: Entrant) => boolean = () => false): typeof flyAll => async (entrants, bouts) => {
  const out = new Set(bouts.flatMap((b) => b.seats).filter((n) => hangs(entrants[n])));
  const results = bouts.filter((b) => !b.seats.some((n) => out.has(n))).map((bout): Result => {
    const [a, b] = bout.seats.map((n) => entrants[n]), points = (Math.sign(strength(a, b, bout) - strength(b, a, bout)) + 1) / 2;
    const end = (lost: boolean) => (lost ? { crew: 0, killer: 'combat' as const } : { crew: 5, killer: null }), fine = () => ({ count: 0, first: null, grounded: false });
    return { ...bout, points, seconds: 20 + bout.arena, body: 'planet', ends: [end(points === 0), end(points === 1)], faults: [fine(), fine()], logs: [[], []] };
  });
  return { results, disqualified: [...out].sort((a, b) => a - b) };
};

/** Uses tools one after the other, and gives what each answered. */
let asked = 0;
const use = (b: Workbench, ...calls: [string, unknown][]) => b.answer(calls.map(([tool, input]) => ({ id: `call-${asked++}`, tool, input })));
const withBench = (what: (b: Workbench, folder: string) => Promise<void>, fly = madeUp()) => withFolder(async (folder) => what(await Workbench.open(folder, 'one', {}, fly), folder));

/**
 * Really flies the fights, for tests of what a program does in them. Without a thread for each, as starting one takes longer than such a fight:
 * that is only for a program that hangs (`onThreads`), and to see that a fight recorded there can be played again.
 */
const flyHere = (seconds: number): typeof flyAll => async (entrants, bouts, limits) => {
  const roster = loadRoster(), results: Result[] = [];
  for (const bout of bouts) results.push(await flyBout(roster, entrants, bout, undefined, limits?.seconds ?? seconds));
  return { results, disqualified: [] };
};
const withFights = (what: (b: Workbench, folder: string) => Promise<void>, seconds = 2) => withBench(what, flyHere(seconds));
const onThreads = (what: (b: Workbench) => Promise<void>, limits: Limits) => withFolder(async (folder) => what(await Workbench.open(folder, 'one', limits)));

test('a program that can\'t be loaded is said to be wrong, and can\'t be saved', () => withFights(async (b) => {
  const [written, saved] = await use(b, ['write_program', { code: 'function think( {' }], ['save_version', {}]);
  assert.ok(written.includes('SyntaxError'), written);
  assert.ok(saved.includes('isn\'t saved'), saved);
  assert.deepEqual(b.state.versions, []);
}));

test('a piece of a program is replaced only if it is there exactly once', () => withBench(async (b) => {
  b.state.code = THRUSTS;
  const [twice, none, once] = await use(b, ['edit_program', { old: 't', new: 'x' }], ['edit_program', { old: 'nowhere', new: 'x' }], ['edit_program', { old: 'true', new: 'false' }]);
  assert.ok(twice.includes('more than once'), twice);
  assert.ok(none.includes('isn\'t in the program'), none);
  assert.ok(once.includes('can be loaded'), once);
  assert.equal(b.state.code, THRUSTS.replace('true', 'false'));
}));

test('a dollar sign in a new piece of a program stays one', () => withBench(async (b) => {
  b.state.code = THRUSTS;
  await use(b, ['edit_program', { old: 'function', new: 'const $a = "$&"; function' }]);
  assert.equal(b.state.code, `const $a = "$&"; ${THRUSTS}`);
}));

test('an older version can be made the program again', () => withBench(async (b) => {
  b.state.code = THRUSTS;
  await use(b, ['save_version', {}]);
  b.state.code = LOGS;
  await use(b, ['restore_version', { version: 'v1' }]);
  assert.equal(b.state.code, THRUSTS);
}));

test('in mixed fights both pilots fly each ship of an arena', () => withBench(async (b) => {
  b.state.code = THRUSTS;
  await use(b, ['fly', { against: ['easy'], fights: 4 }]);
  const mine = b.state.fights.map(({ bout, mine: seat }) => [bout.arena, [bout.ship, bout.otherShip][seat]]);
  assert.deepEqual(b.state.fights.map((f) => f.mine), [0, 1, 0, 1]);
  assert.notEqual(mine[0][1], mine[1][1]);
}));

test('with ships of its choice a pilot keeps its ship, and changes places only', () => withBench(async (b) => {
  b.state.code = THRUSTS;
  await use(b, ['fly', { against: ['easy'], fights: 4, ships: ['tomb_scythe'], enemy_ships: ['bastion_carrier'] }]);
  assert.deepEqual(b.state.fights.map(({ bout, mine }) => [mine, [bout.ship, bout.otherShip][mine], [bout.ship, bout.otherShip][1 - mine]]),
    [0, 1, 0, 1].map((seat) => [seat, 'tomb_scythe', 'bastion_carrier']));
}));

test('fights are in new arenas each time, unless old ones are asked for', () => withBench(async (b) => {
  b.state.code = THRUSTS;
  const fly = (more: object): [string, unknown] => ['fly', { against: ['easy'], fights: 2, ...more }];
  await use(b, fly({}), fly({}), ['write_program', { code: LOGS }], fly({ first_arena: 0 }), fly({}));
  assert.deepEqual(b.state.fights.map((f) => f.bout.arena), [0, 0, 1, 1, 0, 0, 2, 2]);
}));

test('a fight that the same programs had before costs nothing, and comes out the same', () => withBench(async (b) => {
  b.state.code = WEAK;
  const fly: [string, unknown] = ['fly', { against: ['easy'], fights: 4, first_arena: 0 }], [before, again] = await use(b, fly, fly);
  assert.equal(again, before);
  assert.equal(b.fightsLeft, FIGHTS - 4);
}));

test('a fight that counts again names its enemy as it is called now', () => withBench(async (b) => {
  b.state.code = THRUSTS;
  const fly = (against: string): [string, unknown] => ['fly', { against: [against], fights: 2, first_arena: 0 }];
  await use(b, fly('current'), ['save_version', {}]);
  const [, , first] = await use(b, ['write_program', { code: LOGS }], ['restore_version', { version: 'v1' }], fly('v1'), ['write_program', { code: LOGS }]);
  assert.ok(first.includes(' against v1 in '), first);
  assert.ok(!first.includes('against current'), first);
}));

test('of a comparison only the fights that weren\'t flown before count', () => withBench(async (b) => {
  b.state.code = FIRES;
  await use(b, ['save_version', {}], ['fly', { version: 'v1', against: ['easy'], fights: 4 }], ['write_program', { code: THRUSTS }],
    ['compare', { a: 'v1', b: 'current', against: ['easy'], fights: 4, first_arena: 0 }]);
  assert.equal(b.fightsLeft, FIGHTS - 8);
}));

test('with no fights left, those flown before can still be asked for', () => withBench(async (b) => {
  b.state.code = THRUSTS;
  const fly: [string, unknown] = ['fly', { against: ['easy'], fights: 2, first_arena: 0 }];
  await use(b, fly);
  b.state.fights.push(...Array.from({ length: FIGHTS - 2 }, () => b.state.fights[0]));
  const [again] = await use(b, fly);
  assert.ok(again.startsWith('current got'), again);
}));

test('a pilot can fight its author\'s older versions', () => withBench(async (b) => {
  b.state.code = THRUSTS;
  await use(b, ['save_version', {}]);
  b.state.code = LOGS;
  const [flown] = await use(b, ['fly', { against: ['v1'], fights: 2 }]);
  assert.ok(flown.includes('| v1 | '), flown);
}));

test('a pilot can fight the rivals, and its author isn\'t given their code', () => withFights(async (b) => {
  b.state.code = THRUSTS;
  const [flown, read, copied] = await use(b, ['fly', { against: ['rival_1', 'rival_2'], fights: 4 }], ['read_program', { version: 'rival_1' }], ['restore_version', { version: 'rival_1' }]);
  assert.ok(flown.includes('| rival_1 | ') && flown.includes(' against rival_2 in '), flown);
  assert.ok(read.includes('There is no version rival_1'), read);
  assert.ok(copied.includes('There is no version rival_1'), copied);
}));

test('if it isn\'t said whom to fight, it is the hard computer pilot and the rivals', () => withBench(async (b) => {
  b.state.code = THRUSTS;
  await use(b, ['fly', { fights: 6 }]);
  assert.deepEqual([...new Set(b.state.fights.map((f) => f.seats[1 - f.mine].name))], ['hard', 'rival_1', 'rival_2']);
}));

test('no rival is one of those that grade', async () => {
  const graders = (await theField()).map((f) => f.code);
  for (const r of RIVALS) assert.ok(!graders.includes(await readFile(`pilots/workshop/rivals/${r}.js`, 'utf8')), r);
});

test('only arenas that were flown before can be asked for, or the next', () => withBench(async (b) => {
  b.state.code = THRUSTS;
  const [flown] = await use(b, ['fly', { against: ['easy'], fights: 2, first_arena: 1 }]);
  assert.ok(flown.includes('the next new one, 0'), flown);
}));

test('in fights of the same ship both pilots fly it', () => withBench(async (b) => {
  b.state.code = THRUSTS;
  await use(b, ['fly', { against: ['easy'], fights: 2, ships: ['bastion_carrier'], same_ship: true }]);
  assert.deepEqual(b.state.fights.map(({ bout }) => [bout.ship, bout.otherShip]), [['bastion_carrier', 'bastion_carrier'], ['bastion_carrier', 'bastion_carrier']]);
}));

test('no more than 480 fights are flown at once', () => withBench(async (b) => {
  b.state.code = THRUSTS;
  const [flown] = await use(b, ['fly', { fights: 484 }]);
  assert.ok(flown.includes('480 are the most at once'), flown);
}));

test('fights with a pilot that hangs don\'t count for anybody, and it is named', () => onThreads(async (b) => {
  b.state.code = HANGS;
  b.state.programs.hangs = b.state.code;
  b.state.versions.push({ name: 'v1', hash: 'hangs', note: '' });
  b.state.code = THRUSTS;
  const [flown] = await use(b, ['fly', { against: ['easy', 'v1'], fights: 4 }]);
  assert.ok(flown.includes('v1 ran for far too long'), flown);
  assert.equal(b.fightsLeft, FIGHTS);
}, { seconds: 2, threads: 1, patience: 1000 }));

test('nobody can fly more fights than are left', () => withBench(async (b) => {
  b.state.code = THRUSTS;
  await use(b, ['fly', { against: ['easy'], fights: 2 }]);
  b.state.fights.push(...Array.from({ length: FIGHTS - 3 }, () => b.state.fights[0]));
  const [flown] = await use(b, ['fly', { fights: 48 }]);
  assert.ok(flown.includes('you have 1 left'), flown);
}));

const FIRES = 'function think() { return { primary: true }; }';

test('two programs are compared in the same arenas', () => withBench(async (b) => {
  b.state.code = FIRES;
  await use(b, ['save_version', {}]);
  b.state.code = THRUSTS;
  await use(b, ['compare', { a: 'v1', b: 'current', against: ['easy'], fights: 4 }]);
  const flown = b.state.fights.map(({ bout, mine }) => [bout.seed, bout.ship, mine]);
  assert.deepEqual(flown.slice(4), flown.slice(0, 4));
}));

test('the key of an ability can be switched off for one of two programs', () => withFights(async (b) => {
  b.state.code = FIRES;
  const [, plain, muted] = await use(b, ['compare', { a: 'current', b: 'current', b_without: 'primary', against: ['easy'], fights: 2 }], ['inspect_fight', { fight: 1 }], ['inspect_fight', { fight: 3 }]);
  assert.ok(plain.includes('you used primary'), plain);
  assert.ok(!muted.includes('you used primary'), muted);
}));

/** Compares a weak program with one that is as good as its foe, as `a` and `b`, in so many fights. */
const weakAndEven = (fights: number, what: (compared: string) => void, fly = madeUp()) => withBench(async (b) => {
  b.state.code = WEAK;
  await use(b, ['save_version', {}]);
  b.state.code = EVEN;
  const [compared] = await use(b, ['compare', { a: 'v1', b: 'current', against: ['easy'], fights }]);
  what(compared);
}, fly);

test('a comparison says which program did better, if it did so in enough arenas', () => weakAndEven(16, (compared) => {
  assert.match(compared, /The difference is \+\d.* for current\. That is more than luck explains/);
  assert.match(compared, /current did better in \d+ fights .* and worse in no fight/);
}));

test('a comparison says with which ships a program did better', () => weakAndEven(16, (compared) => assert.match(compared, /gained or lost by your ship: \w+ \+\d/)));

test('a comparison that comes out better here and worse there says that it can be luck', () => weakAndEven(16, (compared) => assert.ok(compared.includes('That can be luck'), compared),
  madeUp((e, _foe, { arena }) => (e.code !== EVEN ? 1 : arena < 5 ? 2 : 0))));

test('a comparison in a few arenas says that it can\'t tell', () => weakAndEven(4, (compared) => assert.ok(compared.includes('too few arenas to tell'), compared)));

test('a fight can be looked into second by second, with what the pilot logged', () => withFights(async (b) => {
  b.state.code = LOGS;
  const [, seen] = await use(b, ['fly', { against: ['easy'], fights: 2 }], ['inspect_fight', { fight: 2 }]);
  assert.ok(seen.includes('| 0 | ') && seen.includes('| 1 | '), seen);
  assert.ok(seen.endsWith('here'), seen);
}));

test('a part of a fight can be looked into', () => withFights(async (b) => {
  b.state.code = LOGS;
  const [, start, end] = await use(b, ['fly', { against: ['easy'], fights: 2 }], ['inspect_fight', { fight: 1, to: 0.5 }], ['inspect_fight', { fight: 1, from: 1 }]);
  const rows = (seen: string) => seen.split('\n').filter((l) => /^\| \d/.test(l)).map((l) => l.split(' | ')[0]);
  assert.deepEqual([rows(start), rows(end)[0]], [['| 0'], '| 1']);
}));

test('a look at a time after the end of a fight says how long that was', () => withFights(async (b) => {
  b.state.code = LOGS;
  const [, seen] = await use(b, ['fly', { against: ['easy'], fights: 2 }], ['inspect_fight', { fight: 1, from: 100 }]);
  assert.ok(seen.includes('drawn after 2 s') && seen.includes('the fight lasted 2 s'), seen);
}));

test('an ability that is held shows as used', () => withFights(async (b) => {
  b.state.code = 'function think() { return { secondary: true }; }';
  const [, seen] = await use(b, ['fly', { against: ['easy'], fights: 2, ships: ['stasis_warden'] }], ['inspect_fight', { fight: 1 }]);
  assert.ok(seen.includes('you held secondary (channel)'), seen);
}));

const DIVES = 'function think({ me, body }) { const to = Math.atan2(body.y - me.y, body.x - me.x) - me.angle; return { turn: Math.atan2(Math.sin(to), Math.cos(to)), thrust: true }; }';

test('a moment after a ship is lost shows the last that its pilot was told', () => withFights(async (b) => {
  b.state.code = DIVES;
  const [, seen] = await use(b, ['fly', { against: ['easy'], fights: 2 }], ['inspect_moment', { fight: 1, time: 100 }]);
  assert.ok((JSON.parse(seen.slice(seen.indexOf('{'))) as { me: { crew: number } }).me.crew > 0, seen);
}, 15));

test('a moment of a fight shows what the pilot was told then, and what it pressed', () => withFights(async (b) => {
  b.state.code = THRUSTS;
  const [, seen] = await use(b, ['fly', { against: ['easy'], fights: 2 }], ['inspect_moment', { fight: 1, time: 1.05 }]);
  assert.ok(seen.startsWith('At 1.00 s you pressed thrust'), seen);
  assert.equal((JSON.parse(seen.slice(seen.indexOf('{'))) as { time: number }).time, 1);
}));

test('a fight that is played again goes as it went', async () => {
  const seats = [{ name: 'a', code: await readFile('pilots/examples/hunter.js', 'utf8') }, COMPUTERS[1]];
  const { results: [result] } = await flyAll(seats, [{ seats: [0, 1], ship: 'talon_interceptor', otherShip: 'golden_improbability', seed: 5, arena: 0, record: true }], { threads: 1 });
  const world = replay(loadRoster(), { result, seats }, () => {});
  assert.deepEqual([world.time, ...world.ships.map((s) => Math.max(0, s.crew))], [result.seconds, ...result.ends.map((e) => e.crew)]);
});

test('who asks again after a crash gets the same answers, and nothing is done twice', () => withBench(async (b, folder) => {
  const calls = [{ id: 'a', tool: 'write_program', input: { code: THRUSTS } }, { id: 'b', tool: 'save_version', input: {} }];
  const first = await b.answer(calls), again = await Workbench.open(folder, 'one', {}, madeUp());
  assert.deepEqual(await again.answer(calls), first);
  assert.equal(again.state.versions.length, 1);
}));

const isAside = (ship: string) => (CHECK_SHIPS as readonly string[]).includes(ship);
/** Wins in the practice ships, and loses in those for checks. */
const TUNED = 'tuned to the practice ships';
const tuned = madeUp((e, _foe, { ship, otherShip }) => (e.code === TUNED ? (isAside(ship) && isAside(otherShip!) ? 0 : 2) : strengthOf(e)));

test('a check tells how a program does in ships set aside and in the practice ships', () => withBench(async (b) => {
  b.state.code = TUNED;
  const [checked] = await use(b, ['check', {}]);
  assert.ok(checked.includes('| current (this one) | 0% ± 0 | 100% ± 0 | no |'), checked);
}, tuned));

test('a check doesn\'t say which ships were set aside', () => withBench(async (b) => {
  b.state.code = TUNED;
  const [checked, inspected] = await use(b, ['check', {}], ['inspect_fight', { fight: 1 }]);
  for (const id of CHECK_SHIPS) assert.ok(!checked.includes(id), checked);
  assert.ok(inspected.includes('There is no fight 1'), inspected);
}, tuned));

test('a check shows the earlier ones too', () => withBench(async (b) => {
  await use(b, ['write_program', { code: WEAK }], ['save_version', {}], ['check', {}]);
  const [, checked] = await use(b, ['write_program', { code: STRONG }], ['check', {}]);
  assert.ok(checked.includes('| 1 | v1 | 0% ± 0 |') && checked.includes('| 2 | current (this one) | 100% ± 0 |'), checked);
}));

test('a check costs fights, but not for a program that was checked before', () => withBench(async (b) => {
  b.state.code = EVEN;
  const [first, again] = await use(b, ['check', {}], ['check', {}]);
  assert.equal(again, first);
  assert.equal(b.fightsLeft, FIGHTS - CHECK_FIGHTS);
}));

test('a check flies as many fights as it is said to cost', () => {
  let flown = 0;
  return withBench(async (b) => {
    b.state.code = EVEN;
    await use(b, ['check', {}]);
    assert.equal(flown, CHECK_FIGHTS);
  }, (entrants, bouts, limits) => { flown += bouts.length; return madeUp()(entrants, bouts, limits); });
});

test('there are only so many checks', () => withBench(async (b) => {
  saved(b, ...Array.from({ length: CHECKS + 1 }, (_, n) => `${EVEN}, ${n}`));
  const checked = await use(b, ...b.state.versions.map((v): [string, unknown] => ['check', { version: v.name }]));
  assert.ok(checked.at(-2)!.includes('0 checks left'), checked.at(-2));
  assert.ok(checked.at(-1)!.includes('You have used all your'), checked.at(-1));
}));

test('a check says how far the scores moved since the earlier ones', () => withBench(async (b) => {
  await use(b, ['write_program', { code: WEAK }], ['check', {}]);
  const [, , checked] = await use(b, ['save_version', {}], ['write_program', { code: TUNED }], ['check', {}]);
  assert.ok(checked.includes('From check 1 (v1) to this one: +0.0 ± 0.0, which can be luck, in the ships set aside. +100.0 ± 0.0, in the practice ships.'), checked);
}, tuned));

test('a check compares two programs arena by arena, so what an arena does to both isn\'t taken for luck', () => withBench(async (b) => {
  await use(b, ['write_program', { code: `${EVEN}, one` }], ['check', {}]);
  const [, checked] = await use(b, ['write_program', { code: `${EVEN}, two` }], ['check', {}]);
  assert.ok(checked.includes('| 49% ± 15 |') && checked.includes('to this one: +0.0 ± 0.0'), checked);
}, madeUp((e, _foe, { arena }) => (e.code?.startsWith(EVEN) ? (arena % 2) * 2 : 1))));

test('a check with a program that hangs is used up, as it would tell about the ships for nothing', () => withBench(async (b) => {
  b.state.code = STRONG;
  const [checked] = await use(b, ['check', {}]);
  assert.ok(checked.includes('current (this one) | ran for far too long | | ? |'), checked);
  assert.ok(checked.includes(`${CHECKS - 1} checks left`), checked);
  assert.equal(b.fightsLeft, FIGHTS - CHECK_FIGHTS);
}, madeUp(strengthOf, (e) => e.code === STRONG)));

test('a check says that the code went wrong, but not how often or in which ships', () => withBench(async (b) => {
  b.state.code = EVEN;
  const [checked] = await use(b, ['check', {}]);
  assert.ok(checked.includes('| yes |'), checked);
  assert.ok(!checked.includes('37'), checked);
}, async (...a) => {
  const flown = await madeUp()(...a), r = flown.results[0];
  r.faults[seatOf(r, 0)] = { count: 37, first: 'at 3 s', grounded: false };
  return flown;
}));

test('a pilot begun before ships were set aside can\'t be gone on with', () => withFolder(async (folder) => {
  await writeFile(path.join(folder, 'one.bench.json'), JSON.stringify({ code: null, versions: [], programs: {}, fights: [], nextArena: 0, answers: {} }));
  await assert.rejects(Workbench.open(folder, 'one', {}, madeUp()), /begun before ships were set aside/);
}));

test('a rival can\'t be checked', () => withBench(async (b) => assert.ok((await use(b, ['check', { version: 'rival_1' }]))[0].includes('Give one of your versions'))));

test('in the end a version that is tuned to the practice ships counts for less than one that does well in others too', () => withBench(async (b) => {
  saved(b, `${STRONG}, but only against easy`, TUNED);
  assert.equal((await b.choose())!.name, 'v1');
}, madeUp((e, foe, { ship }) => (e.code === TUNED ? (isAside(ship) ? 0 : 2) : e.code?.startsWith(STRONG) ? (foe.skill === 'hard' ? 0 : 2) : 1))));

test('the best of the saved versions counts, not the last', () => withBench(async (b, folder) => {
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

test('of two versions that did as well the later counts', () => withBench(async (b) => {
  saved(b, EVEN, `${EVEN}, again`);
  assert.equal((await b.choose())!.name, 'v2');
}));

const isComputer = (e: Entrant) => e.skill !== undefined;
test('a version that beats the rivals counts for more than one that beats the computer pilots', () => withBench(async (b) => {
  saved(b, 'beats rivals', 'beats computers');
  assert.equal((await b.choose())!.name, 'v1');
}, madeUp((e, foe) => (e.code === (isComputer(foe) ? 'beats computers' : 'beats rivals') ? 2 : 1))));

test('a version that only did best in the first round doesn\'t count', () => withBench(async (b) => {
  saved(b, 'best later', 'best at first');
  assert.equal((await b.choose(4))!.name, 'v1');
}, madeUp((e, _foe, { arena }) => (e.code === (arena < 4 ? 'best at first' : 'best later') ? 2 : 1))));

test('a version that ran for far too long isn\'t chosen', () => withBench(async (b) => {
  saved(b, WEAK, STRONG);
  assert.equal((await b.choose())!.name, 'v1');
}, madeUp(strengthOf, (e) => e.code === STRONG)));

test('work that goes on after the choice leads to a new one', () => withBench(async (b) => {
  await use(b, ['write_program', { code: WEAK }]);
  await b.choose();
  await use(b, ['write_program', { code: EVEN }]);
  assert.equal((await b.choose())!.name, 'v2');
}));

test('only the last twelve versions are compared in the end', () => withBench(async (b) => {
  saved(b, STRONG, ...Array.from({ length: 12 }, (_, n) => `${WEAK}, ${n}`));
  assert.notEqual((await b.choose())!.name, 'v1');
}));

test('a program that was saved more than once is compared once, and takes no place of another', () => {
  const version = (name: string, hash: string) => ({ name, hash, note: '' }), others = Array.from({ length: 11 }, (_, n) => version(`v${n + 2}`, `other ${n}`));
  assert.deepEqual(contenders([version('v1', 'same'), ...others, version('v13', 'same')]).map((v) => v.name), [...others.map((v) => v.name), 'v13']);
});

test('the best versions fly three times as many more fights, and all of them count', () => withBench(async (b) => {
  b.state.code = THRUSTS;
  assert.equal((await b.choose(1))!.arenas, 4);
}));

test('no version is chosen if a rival\'s program ran for far too long', async () => {
  const rival = await readFile('pilots/workshop/rivals/rival_2.js', 'utf8');
  await withBench(async (b) => {
    b.state.code = THRUSTS;
    await assert.rejects(b.choose(), /rival_2 ran for far too long/);
  }, madeUp(strengthOf, (e) => e.code === rival));
});

test('a program that was never saved is one of those compared in the end', () => withBench(async (b) => {
  b.state.code = THRUSTS;
  assert.equal((await b.choose(1))!.name, 'v1');
}));

test('an author with no program that flies has no pilot', () => withBench(async (b) => assert.equal(await b.choose(), null)));

const ASKS: [string, string, unknown, string][] = [
  ['an unknown tool', 'shell', {}, 'There is no tool called shell'],
  ['no input', 'fly', null, 'has to be an object'],
  ['a missing field', 'edit_program', { old: 'a' }, '`new` is missing'],
  ['an unknown field', 'fly', { arenas: 3 }, 'There is no `arenas` here'],
  ['a ship held back', 'fly', { ships: [HELD_BACK_SHIPS[0]] }, 'can\'t have'],
  ['text for a number', 'fly', { fights: '48' }, 'has to be a number'],
  ['a number below 0', 'inspect_fight', { fight: -1 }, '0 or more'],
  ['an ability that isn\'t one', 'compare', { a: 'v1', b: 'v1', b_without: 'third' }, 'one of primary, secondary'],
];
for (const [what, tool, input, says] of ASKS) test(`a tool turns down ${what}`, () => assert.ok(wrongWith(tool, input)?.includes(says), String(wrongWith(tool, input))));

test('the bench is a program of its own that does what the tools say', () => withFolder(async (folder) => {
  const bench = startBench(folder, 'one');
  try {
    const { texts, fightsLeft } = await bench.answer([{ id: 'a', tool: 'write_program', input: { code: THRUSTS } }]);
    assert.ok(texts[0].includes('can be loaded'), texts[0]);
    assert.equal(fightsLeft, FIGHTS);
  } finally { bench.close(); }
}));

test('the bench is given none of our keys, and no files but the game\'s and the run\'s', () => withFolder(async (folder) => {
  const { env, execArgv } = apart(folder);
  assert.deepEqual(Object.keys(env), ['PATH']);
  const tries = `const { readFileSync } = require('node:fs');
    const may = (f) => { try { readFileSync(f); return true; } catch (e) { return e.code; } };
    console.log(JSON.stringify([may('package.json'), may('/etc/hosts'), process.permission.has('child')]));`;
  const { stdout } = spawnSync(process.execPath, [...execArgv, '-e', tries], { env, encoding: 'utf8' });
  assert.deepEqual(JSON.parse(stdout), [true, 'ERR_ACCESS_DENIED', false]);
}));

// ---------------------------------------------------------------- the talk

const haiku = CONTESTANTS.find((c) => c.id === 'claude-haiku-5.5')!, opus = CONTESTANTS.find((c) => c.id === 'claude-opus-5.6')!;

/** An answer that uses these tools, or none. */
const wants = (tools: string[], more: Partial<Answer> = {}): Answer => {
  const calls = tools.map((tool, n): Call => ({ id: `${tool}-${n}`, tool, input: {} }));
  return { text: 'ok', cut: null, message: { role: 'assistant', content: calls.map(({ id, tool, input }) => ({ type: 'tool_use', id, name: tool, input })) }, dollars: 0.01, written: 100, calls, length: 1000, ...more };
};
interface Turn { role: string; content: { type: string; text?: string; content?: string }[] }
/** What the author was told last, as one text. */
const heard = (messages: readonly unknown[]) => (messages.at(-1) as Turn).content.map((c) => c.content ?? c.text).join('\n');

/** A bench that only notes what it is asked to do. */
function noted(fights = 7): Remote & { done: string[] } {
  const done: string[] = [];
  return { done, answer: async (calls) => { done.push(...calls.map((c) => c.tool)); return { texts: calls.map((c) => `did ${c.tool}`), fightsLeft: fights }; }, choose: async () => null, close: () => {} };
}

/** Talks with an author who gives these answers, and then has nothing more to say. */
async function talkWith(answers: (Answer | Error)[], { c = haiku, budget = 1, fights = 7 } = {}): Promise<{ t: Talk; seen: string[]; done: string[]; most: number[] }> {
  const seen: string[] = [], most: number[] = [], bench = noted(fights);
  const ask: Ask = async (_c, messages, manner) => {
    seen.push(heard(messages));
    most.push(manner.most!);
    const next = answers.shift() ?? wants([]);
    if (next instanceof Error) throw next;
    return next;
  };
  let t!: Talk;
  await withFolder(async (folder) => { t = await build(folder, 'one', c, budget, bench, { ask, wait: 0 }); });
  return { t, seen, done: bench.done, most };
}

test('an author hears what its tools did, and what it has left', async () => {
  const { seen } = await talkWith([wants(['fly', 'save_version'])]);
  assert.equal(seen[1], 'did fly\ndid save_version\nYou have $0.99 of $1, 7 fights and 299 answers left.');
});

test('an author that stops with plenty left is sent back to work, until it has said three times running that it is done', async () => {
  const { t, seen } = await talkWith([wants([]), wants([]), wants(['fly']), wants([]), wants([]), wants([])]);
  assert.ok(seen[1].includes('You have used 1% of your money'), seen[1]);
  assert.deepEqual([seen.length, t.ended], [6, 'done']);
});

test('an author that stops again and again is sent back to work six times in all', async () => {
  const { t, seen } = await talkWith(Array.from({ length: 20 }, (_, n) => wants(n % 2 ? ['fly'] : [])));
  assert.equal(seen.filter((s) => s.includes('of your money')).length, 6);
  assert.equal(t.ended, 'done');
});

test('an author with no fights left isn\'t sent back to work', async () => {
  const { t, seen } = await talkWith([wants(['fly']), wants([])], { fights: 0 });
  assert.deepEqual([seen.length, t.ended], [2, 'done']);
});

test('an author that stops with little left is done', async () => {
  const { t, seen } = await talkWith([wants([], { dollars: 0.7 })]);
  assert.deepEqual([seen.length, t.ended], [1, 'done']);
});

test('tools of an answer that was cut off aren\'t used', async () => {
  const { seen, done } = await talkWith([wants(['write_program'], { cut: 'length' })]);
  assert.deepEqual(done, []);
  assert.ok(seen[1].startsWith('Your answer was cut off'), seen[1]);
});

test('an author with nearly nothing left is told to save', async () => {
  const { seen } = await talkWith([wants(['fly'], { dollars: 0.9 })]);
  assert.ok(seen[1].includes('save your best version now'), seen[1]);
});

test('the talk ends when the money can\'t pay for another answer', async () => {
  const { t } = await talkWith(Array.from({ length: 9 }, () => wants(['fly'], { dollars: 0.32 })), { c: opus, budget: 1 });
  assert.equal(t.ended, 'money');
});

/** Talks with an author that writes as much as it may, up to so many tokens, for what the service would charge: the new part of the talk is stored, the rest was. */
const charged = async (budget: number, tokens: number): Promise<Talk> => {
  let stored = 0, talk = 20_000, t!: Talk;
  await withFolder(async (folder) => { t = await build(folder, 'one', opus, budget, noted(), { ask: async (_c, _messages, { most }) => {
    const written = Math.min(tokens, most!), dollars = costOf(opus, { read: 0, stored: talk - stored, cached: stored, written });
    stored = talk;
    // (What the tools say comes to some 50 tokens.)
    talk += written + 50;
    return wants(['fly'], { written, length: stored + written, dollars });
  } }); });
  return t;
};
for (const [budget, tokens] of [[2, 30_000], [5, 30_000], [5, 64_000]]) test(`an author that writes ${tokens} tokens at a time doesn't spend more than its $${budget}`, async () => {
  const t = await charged(budget, tokens);
  assert.equal(t.ended, 'money');
  assert.ok(spentBy(t) <= budget, String(spentBy(t)));
});

test('an author that has had nearly all its answers is told so, and gets no more than there are', async () => {
  const { t, seen } = await talkWith(Array.from({ length: MOST_ANSWERS + 5 }, () => wants(['fly'], { dollars: 0 })));
  assert.deepEqual([t.ended, seen.length], ['long', MOST_ANSWERS]);
  assert.ok(seen.at(-1)!.includes('1 answers left. The end is near'), seen.at(-1));
});

test('a refusal ends the talk, and what was saved stays', async () => assert.equal((await talkWith([wants(['save_version']), wants([], { cut: 'refused', message: null })])).t.ended, 'refused'));

test('a question that broke off is asked again, and counts for all it can have cost', async () => {
  const { t, seen } = await talkWith([new Failed('gone', { charged: true })]);
  assert.equal(seen[1], seen[0]);
  assert.ok(t.lost > 0.01, String(t.lost));
});

test('after a second question running that broke off the talk stops, to go on later', async () => {
  const gone = () => new Failed('gone', { charged: true });
  await assert.rejects(talkWith([gone(), gone()]), /gone/);
});

test('a question is noted down before it is asked, with all that it can cost', () => withFolder(async (folder) => {
  let before: Talk | null = null;
  await build(folder, 'one', haiku, 1, noted(), { ask: async () => { before ??= await loadTalk(folder, 'one'); return wants([]); } });
  assert.ok(before!.out > 0.01, String(before!.out));
}));

test('a talk that ran out of money goes on when it is given more', () => withFolder(async (folder) => {
  const seen: string[] = [], ask: Ask = async (_c, messages) => { seen.push(heard(messages)); return wants([], { dollars: 1 }); };
  assert.equal((await build(folder, 'one', haiku, 0.001, noted(), { ask })).ended, 'money');
  await build(folder, 'one', haiku, 2, noted(), { ask });
  assert.ok(seen[0].startsWith('You now have $2 in all'), seen[0]);
}));

test('a talk that stopped goes on where it was', () => withFolder(async (folder) => {
  const bench = noted(), answers = [wants(['fly']), new Failed('no credit', { charged: false })];
  const first: Ask = async () => { const next = answers.shift()!; if (next instanceof Error) throw next; return next; };
  await assert.rejects(build(folder, 'one', haiku, 1, bench, { ask: first }), /no credit/);
  const before = (await loadTalk(folder, 'one'))!;
  const t = await build(folder, 'one', haiku, 1, bench, { ask: async () => wants([]) });
  assert.deepEqual(t.messages.slice(0, before.messages.length), before.messages);
  assert.deepEqual(bench.done, ['fly']);
}));

test('an author is asked to think as hard as was said, and otherwise medium', () => withFolder(async (folder) => {
  const asked: unknown[] = [], ask: Ask = async (_c, _messages, { effort }) => { asked.push(effort); return wants([], { dollars: 0.9 }); };
  await build(folder, 'one', haiku, 1, noted(), { ask });
  await build(folder, 'two', haiku, 1, noted(), { ask, effort: 'high' });
  assert.deepEqual(asked, ['medium', 'high']);
}));

test('a talk that was begun with one effort doesn\'t go on with another', () => withFolder(async (folder) => {
  const ask: Ask = async () => wants([]);
  await build(folder, 'one', haiku, 1, noted(), { ask, effort: 'high' });
  await assert.rejects(build(folder, 'one', haiku, 1, noted(), { ask }), /begun with high thinking, not medium/);
}));

test('a question that was out when its asker died counts for all it can have cost', () => withFolder(async (folder) => {
  await build(folder, 'one', haiku, 1, noted(), { ask: async () => { throw new Failed('x', { charged: false }); } }).catch(() => {});
  const file = path.join(folder, 'one.talk.json'), t = JSON.parse(await readFile(file, 'utf8')) as Talk;
  await writeFile(file, JSON.stringify({ ...t, out: 0.2 }));
  assert.equal((await build(folder, 'one', haiku, 1, noted(), { ask: async () => wants([]) })).lost, 0.2);
}));

// ---------------------------------------------------------------- scores and grades

test('a score says how far luck may have moved it', () => {
  const { share, range } = scoreOf([1, 0, 1, 0]);
  assert.equal(share, 0.5);
  assert.ok(Math.abs(range - 3.18 * Math.sqrt(1 / 3 / 4)) < 1e-9, String(range));
});

test('pilots are graded in the ships held back and in the others, against each of the field', async () => {
  const [g] = await grade([{ name: 'mine', code: EVEN }], [{ name: 'weak', code: WEAK }, { name: 'even', code: EVEN }], { pairs: 2 },
    madeUp((e, _foe, { ship }) => (e.name === 'mine' && !(HELD_BACK_SHIPS as readonly string[]).includes(ship) ? 2 : strengthOf(e))));
  assert.deepEqual([g.heldBack!.share, g.practised!.share, g.against], [0.75, 1, { weak: 1, even: 0.5 }]);
});

test('the grade in the others is in all 24 ships that aren\'t held back, as before some were set aside', async () => {
  const ships = new Set<string>();
  await grade([{ name: 'mine', code: EVEN }], [{ name: 'even', code: EVEN }], {}, (entrants, bouts, limits) => { for (const b of bouts) ships.add(b.ship).add(b.otherShip!); return madeUp()(entrants, bouts, limits); });
  assert.deepEqual([...ships].sort(), [...PRACTICE_SHIPS, ...CHECK_SHIPS, ...HELD_BACK_SHIPS].sort());
});

test('no grade is given if one of the field ran for far too long', async () => {
  await assert.rejects(grade([{ name: 'mine', code: EVEN }], [{ name: 'slow', code: EVEN }], { pairs: 1 }, madeUp(strengthOf, (e) => e.name === 'slow')), /slow, of the field/);
});
