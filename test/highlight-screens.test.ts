// The highlights of a fight, played before its result: when, what is on the screen meanwhile, and how to get past them.
// Which moments they are: test/highlights.test.ts. How they look: e2e/highlights.spec.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openGame, type BareGame } from './bare-game.ts';

const CRASH = { what: 'centralBody', speed: 9999 } as const;

/** A fight between the first two ships, which are flown by nobody. `lost`: the second flew itself to death, or was just shot down. */
async function over(lost: 'crash' | 'shot' = 'crash', set: (p: BareGame) => void = () => {}) {
  const p = await openGame({ highlights: true }), { game } = p;
  set(p);
  game.startMatch({ ships: game.config.ships.slice(0, 2).map((s) => s.id), humans: [true, true], seed: 1 });
  p.tick(300);
  const [, s] = game.world!.ships;
  Object.assign(s, { arriving: 0, shield: 0, invuln: 0 });
  game.world!.damageShip(s, 999, s.x, s.y, lost === 'crash' ? CRASH : undefined);
  p.tickUntil(() => game.state === 'over', 300);
  return p;
}

/** The first highlight is on screen, before its ship is lost. */
async function watching() {
  const p = await over();
  p.tickUntil(() => p.game.world === p.game.replay?.world, 200);
  return p;
}

test('the highlights of a fight come before its result', async () => {
  const p = await over();
  assert.ok(p.shows('highlights'));
  assert.ok(!p.shows('over'));
});

test('a fight with nothing special goes straight to its result', async () => {
  assert.ok((await over('shot')).shows('over'));
});

test('the joke is told once the ship is lost, not before', async () => {
  const p = await watching(), [joke] = p.game.highlight!.lines;
  p.assertNeverSays('highlights', joke, 'Crash');
  p.tickUntil(() => p.game.highlightTold, 300);
  p.assertSays('highlights', 'Crash', '1 of 1', joke);
});

test('the result follows by itself', async () => {
  const p = await watching(), fought = p.game.resultWorld;
  p.tickUntil(() => p.shows('over'), 600);
  assert.equal(p.game.world, fought);
  assert.equal(p.game.replay, null);
});

test('the result has the joke too', async () => {
  const p = await watching(), [joke] = p.game.highlight!.lines;
  p.tickUntil(() => p.shows('over'), 600);
  p.assertSays('over', joke);
});

for (const key of ['Enter', 'Escape']) {
  test(`${key} skips to the result, and does nothing else`, async () => {
    const p = await watching();
    p.press(key);
    assert.ok(p.shows('over'));
    assert.equal(p.game.state, 'over');
  });
}

test('they can be skipped while the replay is still getting ready', async () => {
  const p = await over();
  p.game.skipHighlights();
  assert.ok(p.shows('over'));
});

test('the result is heard as it comes, not over the highlights', async () => {
  const heard: string[] = [];
  const p = await over('crash', ({ game }) => { game.playResult = (cue) => { heard.push(cue); }; });
  assert.deepEqual(heard, []);
  p.game.skipHighlights();
  assert.equal(heard.length, 1);
});

test('who looked away meanwhile finds the result', async () => {
  const p = await watching();
  p.blur();
  p.tickUntil(() => p.shows('over'), 600);
});

test('a player can switch them off', async () => {
  assert.ok((await over('crash', ({ game }) => game.changeSetting('highlights', false))).shows('over'));
});

test('without jokes, the highlights are only named', async () => {
  const p = await over('crash', ({ game }) => game.changeSetting('roasts', false)), [joke] = p.game.highlight!.lines;
  p.tickUntil(() => p.game.highlightTold, 600);
  p.assertSays('highlights', 'Crash');
  p.assertNeverSays('highlights', joke);
});

test('the replay can be watched after them', async () => {
  const p = await over();
  p.game.skipHighlights();
  p.game.watchReplay();
  p.tickUntil(() => p.shows('replay'), 200);
  assert.equal(p.game.highlight, null);
});

/** The first ship of computer 2 has crashed in a melee, and later the last one of each computer, which ends it. */
async function melee() {
  const p = await openGame({ highlights: true }), { game } = p;
  game.setMode('melee');
  game.startMatch();
  const w = game.world!, crash = (seat: number, last: boolean) => {
    if (last) w.ships[seat].nth = w.fleets[seat].length - 1;
    Object.assign(w.ships[seat], { arriving: 0, shield: 0, invuln: 0 });
    w.damageShip(w.ships[seat], 999, 0, 0, CRASH);
  };
  crash(1, false);
  p.tick(400); // (long enough for the next moment to be one of its own)
  crash(1, true);
  crash(2, true);
  p.tickUntil(() => game.state === 'over', 600);
  return p;
}

test('one highlight follows another', async () => {
  const p = await melee(), { game } = p;
  assert.equal(game.reel?.clips.length, 2);
  p.tickUntil(() => game.reel?.at === 1, 900);
  assert.ok(p.shows('highlights'));
  p.tickUntil(() => p.shows('over'), 900);
});

test('the result of a melee has the jokes of ships that others took the place of', async () => {
  const p = await melee(), [first] = p.game.reel!.clips[0].lines;
  p.game.skipHighlights();
  p.assertSays('over', first);
});
