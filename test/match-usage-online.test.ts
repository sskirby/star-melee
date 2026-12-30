// What the browsers of an online match tell the usage service (src/match-usage.ts), each of its own part. Rooms as in test/online.test.ts;
// the rest of what is told: test/match-usage.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { room } from './room.ts';

/** A duel between two browsers that has begun. */
async function online() {
  const r = await room();
  r.ready();
  r.run(60);
  return r;
}
/** ...and that the guest has lost. */
async function wonOnline() {
  const r = await online();
  r.host.world!.ships[1].invuln = 0;
  r.all((g) => { const w = g.world!; w.damage(w.ships[1], 10_000); });
  r.run(400);
  return [r.host.usages[0], r.guest.usages[0]];
}

test('both players of an online match send it, by a name that they share', async () => {
  const [host, guest] = await wonOnline();
  assert.ok(host.shared_online_match_id);
  assert.equal(host.shared_online_match_id, guest.shared_online_match_id);
  assert.deepEqual([host.browser_role, guest.browser_role], ['host', 'guest']);
});

test('only the host of an online match sends its fights', async () => {
  const [host, guest] = await wonOnline();
  assert.deepEqual([host.fights.length, guest.fights.length], [1, 0]);
});

test('both ships of an online duel are flown by people', async () => {
  const [host] = await wonOnline();
  assert.deepEqual([host.human_count, host.fights[0].ships.map((s) => s.pilot_kind)], [2, ['human', 'human']]);
});
