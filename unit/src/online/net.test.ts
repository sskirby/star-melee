// What is said of hosting and joining (src/online/net.ts): which failures are the player's to mend, what an invite
// link gives, and that neither it nor a ship of one's own gets into a report. Joining: net.joining.test.ts. The room and
// its code: net.hosting.test.ts. Who gets in: net.seat.test.ts. Once connected: net.channels.test.ts.
import '../../support/chance.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { joinError, playersCanMend, linkCode } from '../../../src/online/net.ts';
import type { NetConfig } from '../../../src/config/types.ts';
import { withoutInviteCode, withoutPrivateNames, setOwnShips } from '../../../src/telemetry/telemetry.ts';
import { readJson } from '../../support/helpers.ts';
import { assertSays } from '../../support/says.ts';

test('anything else PeerJS throws keeps its own words', () => {
  const e = joinError('server', { type: 'invalid-key', message: 'API KEY "x" is invalid' });
  assert.deepEqual([e.stage, e.kind], ['server', 'invalid-key']);
  assertSays(e.message, 'API KEY');
  assert.equal(joinError('connect', new Error('boom')).kind, 'error');
});

const THEIRS = [
  'peer-unavailable',
  'full',
  'timeout',
  'older',
  'newer',
  'version',
  'load',
  'lost',
  'network',
  'socket-closed',
  'disconnected',
  'closed',
  'negotiation-failed',
  'connection-closed',
  'browser-incompatible',
];
const OURS = [
  'server-error',
  'socket-error',
  'codes-taken',
  'config',
  'tweaks',
  'webrtc',
  'message-too-big',
  'not-open-yet',
  'invalid-key',
  'error',
];

test('what players can mend themselves, such as a wrong code or an old copy, is told apart from errors', () => {
  assert.deepEqual(
    [...THEIRS, ...OURS].filter((kind) => playersCanMend(kind)),
    THEIRS,
  );
});

// Until the matchmaking server is reached, it may be down. After that, it is the connection that dropped.
for (const kind of ['timeout', 'network', 'socket-closed', 'disconnected']) {
  test(`${kind}: an error while reaching the matchmaking server, and the player's to mend once it has been reached`, () => {
    assert.deepEqual(
      ['server', 'connect', 'answer'].map((stage) => playersCanMend(kind, stage)),
      [false, true, true],
    );
  });
}

test('a host that loses a matchmaking server it had reached can mend that itself', () => {
  assert.equal(playersCanMend('lost', 'server'), true);
});

for (const [what, sent, kept] of [
  ['an address', 'https://x/star-melee/?join=ABCDE', 'https://x/star-melee/'],
  ['the first of two settings', 'https://x/?join=ABCDE&telemetry', 'https://x/?telemetry'],
  ['a setting among others, with a fragment', 'https://x/?a=1&join=AB&b=2#h', 'https://x/?a=1&b=2#h'],
  ['an address without one', 'https://x/?quality=low', 'https://x/?quality=low'],
  ['two codes', 'https://x/?join=AB&join=CD&b=2', 'https://x/?b=2'],
  [
    "an error's text, where what follows the address stays",
    'Failed https://x/?a=1&join=ABCDE\n  at f (a.js:1)',
    'Failed https://x/?a=1&\n  at f (a.js:1)',
  ],
] as const) {
  test(`invite codes stay out of reports: ${what}`, () => {
    assert.equal(withoutInviteCode(sent), kept);
  });
}

test('the shipped room prefix is one that reports leave the code out of', () => {
  const net = readJson('config/net.json') as NetConfig;
  assert.equal(withoutPrivateNames(`${net.roomPrefix}ABCDE`), `${net.roomPrefix}(room)`);
});

test("the names of a player's own ships stay out of reports", () => {
  setOwnShips(['iron_swarm']);
  assert.deepEqual(
    withoutPrivateNames({
      a: 'GET https://x/config/ships/my_ship.json (404)',
      b: ['config/ships/iron_swarm.json: crew', 'config/ships/index.json'],
    }),
    {
      a: 'GET https://x/config/ships/custom.json (404)',
      b: ['config/ships/iron_swarm.json: crew', 'config/ships/index.json'],
    },
  );
});

test('invite codes stay out of everything else in a report, however deep', () => {
  const span = {
    name: '/',
    attributes: { 'url.full': { value: 'https://x/?join=ABCDE' } },
    breadcrumbs: [{ message: 'Could not connect to peer star-melee-ABCDE' }],
    release: 'star-melee-tweaks',
  };
  assert.deepEqual(withoutPrivateNames(span), {
    name: '/',
    attributes: { 'url.full': { value: 'https://x/' } },
    breadcrumbs: [{ message: 'Could not connect to peer star-melee-(room)' }],
    release: 'star-melee-tweaks',
  });
});

test('an invite link gives its code', () => {
  assert.equal(linkCode('https://x.io/star-melee/?join=QWXYZ'), 'QWXYZ');
  assert.equal(linkCode('Join me: http://localhost:8000/?quality=low&Join=qwxyz&telemetry#top now'), 'QWXYZ');
});

for (const after of ['.', ', come', '](https://x.io/?join=QWXYZ)', '">play</a>']) {
  test(`an invite link's code ends before ${JSON.stringify(after)}`, () => {
    assert.equal(linkCode(`https://x.io/?join=QWXYZ${after}`), 'QWXYZ', after);
  });
}

test('a text without an invite code gives none', () => {
  assert.equal(linkCode('qw-xyz'), null);
  assert.equal(linkCode('https://x.io/?join='), null);
});
