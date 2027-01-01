// The joke about a crash into a singularity (src/replay/joke.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { run } from '../sim/arena.ts';
import { jokes } from './jokes.ts';
import { scene } from '../sim/field/singularity.set-up.ts';

/** A ship down to one crew has flown into a singularity. */
function swallowed() {
  const { w, s, well } = scene();
  Object.assign(s, { crew: 1, x: well.x - 80, vx: s.cfg.maxSpeed * 0.9 });
  run(w, 0.5);
  return { w, s };
}

test('a fast fatal crash into one gets a joke, by a name of its own', () => {
  const { w, s } = swallowed();
  assert.equal(s.crashedInto?.what, 'singularity');
  assert.deepEqual(jokes(w, { ...w.game.jokes, centralBody: ['{body} 1, {ship} 0.'] }), [
    `The singularity 1, ${s.cfg.name} 0.`,
  ]);
  assert.deepEqual(jokes(w, { ...w.game.jokes, centralBody: ['{ship} met {body}. {body} won.'] }), [
    `${s.cfg.name} met the singularity. The singularity won.`,
  ]);
  assert.deepEqual(jokes(w, { ...w.game.jokes, centralBody: [''] }), [''], "an empty line of a mod's");
});
