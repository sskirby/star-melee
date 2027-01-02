import '../../support/chance.ts';
import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { fingerprintOf, rulesetOf } from '../../../src/match/ruleset.ts';
import { Peer, SILENT_SECONDS } from '../../../src/online/peer.ts';
import type { Channel } from '../../../src/online/net.ts';
import type { NetMessage } from '../../../src/online/protocol.ts';
import { shipped } from './room.ts';

const ours = rulesetOf(shipped),
  tweaked = rulesetOf({ ...shipped, ships: shipped.ships.slice(1) }, { 'config/ships/index.json': ['a'] });

/** Somebody who has just come, and what they have been sent. */
function newcomer() {
  const sent: NetMessage[] = [],
    peer = new Peer({ send: (msg: NetMessage) => sent.push(msg) } as unknown as Channel);
  return { peer, sent };
}

/** They say that they play by this, and how many times they have been sent tweaks. */
const says = (peer: Peer, ruleset: typeof ours, n: number): void =>
  peer.helloCame({ type: 'hello', config: fingerprintOf(ruleset), n });

test('nobody plays by our rules before they say so', () => {
  const { peer } = newcomer();
  assert.equal(peer.playsBy(ours), false);
  says(peer, ours, 0);
  assert.equal(peer.playsBy(ours), true);
});

test('somebody who is sent tweaks plays by them once they say that they have those', () => {
  const { peer } = newcomer();
  peer.sendNewTweaks(tweaked);
  says(peer, tweaked, 0); // (from before they came)
  assert.equal(peer.playsBy(tweaked), false);
  says(peer, tweaked, 1);
  assert.equal(peer.playsBy(tweaked), true);
});

test('somebody who is sent tweaks no longer plays by what they had', () => {
  const { peer } = newcomer();
  says(peer, ours, 0);
  peer.sendNewTweaks(tweaked);
  assert.equal(peer.playsBy(ours), false);
});

test('tweaks that are on their way are not sent again', () => {
  const { peer, sent } = newcomer();
  peer.sendNewTweaks(tweaked);
  peer.sendNewTweaks(tweaked);
  assert.equal(sent.length, 1);
});

test('tweaks go out with their files, what they lead to, and how many have gone before', () => {
  const { peer, sent } = newcomer();
  peer.sendNewTweaks(tweaked);
  peer.sendNewTweaks(ours);
  assert.deepEqual(
    sent.map((m) => m.type === 'tweaks' && [m.n, m.config, m.files]),
    [
      [1, fingerprintOf(tweaked), tweaked.files],
      [2, fingerprintOf(ours), {}],
    ],
  );
});

/** Somebody who came `seconds` ago. */
function cameAgo(t: TestContext, seconds: number): Peer {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const { peer } = newcomer();
  now = seconds * 1000;
  return peer;
}

test('somebody is not silent for what may be a mere hiccup', (t) => {
  assert.equal(cameAgo(t, SILENT_SECONDS - 0.1).isSilent, false);
});

test('somebody is silent once nothing has come from them for longer than a hiccup', (t) => {
  assert.equal(cameAgo(t, SILENT_SECONDS).isSilent, true);
});

test('somebody we have just heard from is not silent', (t) => {
  const peer = cameAgo(t, SILENT_SECONDS);
  peer.heardNow();
  assert.equal(peer.isSilent, false);
});
