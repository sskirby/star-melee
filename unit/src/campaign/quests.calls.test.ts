// The campaign's quests (src/campaign/quests.ts): who calls, about what, and what a call brings on a small map.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Campaign } from '../../../src/campaign/campaign.ts';
import { hexDistance, sameHex, type Hex } from '../../../src/maths/hex.ts';
import { choose, lend, stepOf } from '../../../src/campaign/quests.ts';
import { shipById } from '../../support/helpers.ts';
import type { CampaignQuest } from '../../../src/config/campaign-types.ts';
import { arkAt } from './ark.set-up.ts';
import { answerCall, callOf, draw, moveOnto, on, shipped, ships, start } from './quests.set-up.ts';
import { placeOf } from './state.set-up.ts';
import type { Call, QuestState } from '../../../src/campaign/quest-state.ts';

/**
 * The ark has answered one call for each quest there is, moving there each time. `each` looks after every answer. `ids`:
 * the quests, in the order they came.
 */
function everyCall(each: (c: Campaign, call: ReturnType<typeof callOf>) => void = () => {}) {
  const c = start(),
    call = callOf(c),
    ids: string[] = [];
  c.state.terrain = [
    { kind: 'black-hole', hexes: [{ row: call.row, col: call.col > 6 ? call.col - 5 : call.col + 5 }] },
  ]; // (for the egg)
  for (let i = 0; i < shipped.quests.list.length; i++) {
    Object.assign(c.state, { wrecked: ['mire_leech'], quests: [], turn: i + 1 });
    if (!c.state.places.includes(call)) {
      delete call.quest;
      c.state.places.push(call);
    }
    moveOnto(c, call);
    ids.push(call.quest!.id);
    assert.ok(c.act(0), ids.join());
    each(c, call);
  }
  return { c, call, ids };
}

test('a call has no quest before the ark is there', () => {
  assert.equal(callOf(start()).quest, undefined);
});

test('an answered call is over', () => {
  everyCall((c, call) => assert.equal(c.placeAt(call), undefined));
});

test("answering a call takes none of the ark's time", () => {
  everyCall((c) => assert.equal(c.state.acted, false));
});

test('calls bring every quest, and never the same one twice', () => {
  assert.deepEqual([...everyCall().ids].sort(), shipped.quests.list.map((q) => q.id).sort());
});

test('once every quest has been called for, nobody calls', () => {
  const { c, call } = everyCall();
  delete call.quest;
  c.state.places.push(call);
  moveOnto(c, call);
  assert.equal(call.quest, undefined);
  assert.equal(c.act(0), null);
});

const noChange: (c: Campaign) => void = () => {};
for (const [what, comes, id, over, change] of [
  ["old friends don't call while no ship was wrecked", false, 'old-friends', {}, noChange],
  [
    'old friends call once a ship was wrecked',
    true,
    'old-friends',
    {},
    (c: Campaign) => {
      c.state.wrecked = ['iron_swarm'];
    },
  ],
  ['the last duel comes up while its ship is new to you', true, 'last-duel', {}, noChange],
  [
    "the last duel doesn't come up once you have the blueprint of its ship",
    false,
    'last-duel',
    {},
    (c: Campaign) => {
      c.state.blueprints.push('kharr_raptor');
    },
  ],
  ['the trojan freighter comes up while a place has guards', true, 'trojan-freighter', {}, noChange],
  [
    "the trojan freighter doesn't come up once every place is held",
    false,
    'trojan-freighter',
    {},
    (c: Campaign) => {
      for (const p of c.state.places) p.ours = p.kind !== 'call';
    },
  ],
  [
    "the trojan freighter doesn't come up where the guards are weak already",
    false,
    'trojan-freighter',
    {},
    (c: Campaign) => {
      for (const p of c.state.places) p.weak = 0.5;
    },
  ],
  ['borrowed wings come up while there is a ship to lend', true, 'borrowed-wings', {}, noChange],
  [
    "borrowed wings don't come up with no ship of their score",
    false,
    'borrowed-wings',
    { score: [900, 901] },
    noChange,
  ],
  [
    "the smuggler's run comes up while there is a ship to learn",
    true,
    'smugglers-run',
    {},
    (c: Campaign) => {
      c.state.blueprints = ships.slice(1).map((s) => s.id);
    },
  ],
  [
    "the smuggler's run doesn't come up once you can build every ship",
    false,
    'smugglers-run',
    {},
    (c: Campaign) => {
      c.state.blueprints = ships.map((s) => s.id);
    },
  ],
  ["a quest about a ship that isn't there doesn't come up", false, 'last-duel', { ship: 'nobody' }, noChange],
  ["a duel without a ship to be about doesn't come up", false, 'last-duel', { ship: undefined }, noChange],
  ["a quest with nothing to do doesn't come up", false, 'lifeboat', { steps: [{ text: 'nothing to do' }] }, noChange],
  [
    "a quest with two things to do in its last step doesn't come up",
    false,
    'lifeboat',
    {
      steps: [
        { text: 'hold', hold: 1 },
        { text: 'hold and lend', hold: 1, lend: 1 },
      ],
    },
    noChange,
  ],
  [
    'a quest with one thing to do in each step comes up',
    true,
    'lifeboat',
    {
      steps: [
        { text: 'hold', hold: 1 },
        { text: 'lend', lend: 1 },
      ],
    },
    noChange,
  ],
] as const) {
  test(what, () => {
    const card = { ...shipped.quests.list.find((q) => q.id === id)!, ...over } as CampaignQuest;
    assert.equal(!!draw([card], change).quest, comes);
  });
}

/** A place where somebody calls for this quest, as the campaign keeps it. */
const callAt = ({ row, col }: Hex, quest: Call) => ({
  row,
  col,
  kind: 'call',
  name: '',
  guards: [[]],
  ours: false,
  quest,
});

test('no more quests than the ark may have', () => {
  const { c } = on('lifeboat'),
    one = c.state.quests![0];
  c.state.quests = [one, { ...one, id: 'smugglers-run' }];
  c.state.places.push(callAt(c.state.ark, { id: 'last-duel', ship: 'kharr_raptor' }));
  assert.equal(c.act(0), null);
  c.state.quests = [one];
  assert.ok(c.act(0));
});

/**
 * In campaigns of several seeds, the ark answers two calls from one hex, for quests that have somewhere to go.
 * `each` looks after each answer.
 */
function twoQuestsPerSeed(each: (c: Campaign, q: QuestState, from: Hex, seed: number) => void = () => {}) {
  return Array.from({ length: 30 }, (_, seed) => {
    const c = start(undefined, seed),
      call = callOf(c);
    arkAt(c, call);
    c.state.wrecked = ['iron_swarm'];
    for (const id of seed % 2 ? ['smugglers-run', 'lifeboat'] : ['last-duel', 'old-friends']) {
      if (!c.state.places.includes(call)) c.state.places.push(call);
      call.quest = { id, ...(seed % 2 ? {} : { ship: 'iron_swarm' }) };
      c.act(0);
      each(c, c.state.quests!.at(-1)!, call, seed);
    }
    return c;
  });
}

test('a hex to go to is as far as the card says', () => {
  twoQuestsPerSeed((c, q, from, seed) => {
    const [least, most] = stepOf(c, q).go!.distance,
      n = hexDistance(q.at, from);
    assert.ok(n >= least && n <= most, `${q.id}: ${n}, seed ${seed}`);
  });
});

test("a hex to go to is free, and not the flagship's", () => {
  twoQuestsPerSeed((c, q) => assert.ok(!sameHex(q.at, c.state.flagship) && !c.placeAt(q.at)));
});

test('a hex to go to is another than that of another quest', () => {
  for (const c of twoQuestsPerSeed()) assert.ok(!sameHex(c.state.quests![0].at, c.state.quests![1].at));
});

test('a smuggler who calls already is gone once you can build every ship', () => {
  const { quest } = draw(undefined, (c) => {
    callOf(c).quest = { id: 'smugglers-run' };
    c.state.blueprints = ships.map((s) => s.id);
  });
  assert.notEqual(quest?.id, 'smugglers-run');
});

/** What somebody who calls for this quest calls for by the time the ark gets there. `change`: what happens until then. */
const heard = (quest: Call, change: (c: Campaign) => void = () => {}) =>
  draw(undefined, (c) => {
    callOf(c).quest = quest;
    change(c);
  }).quest;

test('what somebody calls for is another quest once the player has done without it', () => {
  const mine = placeOf(start(), 'mine'),
    target = { row: mine.row, col: mine.col },
    trojan = { id: 'trojan-freighter', target },
    wings = { id: 'borrowed-wings', ship: 'mire_leech' },
    friend = { id: 'old-friends', ship: 'mire_leech' };
  assert.deepEqual(heard(trojan), trojan);
  assert.notDeepEqual(
    heard(trojan, (c) => {
      c.placeAt(target)!.ours = true;
    }),
    trojan,
  );
  assert.deepEqual(heard(wings), wings);
  assert.notDeepEqual(
    heard(wings, (c) => {
      c.state.blueprints.push('mire_leech');
    }),
    wings,
  );
  assert.deepEqual(
    heard(friend, (c) => {
      c.state.wrecked = ['mire_leech'];
      c.state.blueprints.push('mire_leech');
    }),
    friend,
  );
});

// ---------------------------------------------------------------- what a call is about

const [duelCard, secondCard] = shipped.quests.list,
  wingsCard = { ...secondCard, score: [20, 22] as [number, number] };
const cardOf = (id: string) => shipped.quests.list.find((q) => q.id === id)!;

test('a quest about a ship picks one whose score is in its range', () => {
  for (let seed = 0; seed < 20; seed++) {
    const { ship } = draw([wingsCard], undefined, seed).quest!,
      { score } = shipById(ships, ship!);
    assert.ok(score >= 20 && score <= 22, `${ship}: ${score}`);
  }
});

test('of two cards with one id, a call is about the first', () => {
  for (let seed = 0; seed < 20; seed++)
    assert.equal(draw([duelCard, { ...wingsCard, id: duelCard.id }], undefined, seed).quest?.ship, duelCard.ship);
});

test('old friends call about the ship that was wrecked last', () => {
  assert.equal(
    draw([cardOf('old-friends')], (c) => {
      c.state.wrecked = ['iron_swarm', 'mire_leech'];
    }).quest!.ship,
    'mire_leech',
  );
});

test('no call is about a quest that waits at another call already', () => {
  assert.equal(
    draw([wingsCard], (c) => {
      c.state.places.push(callAt({ row: 0, col: 9 }, { id: wingsCard.id, ship: 'mire_leech' }));
    }).quest,
    undefined,
  );
});

const otherPlaces = (c: Campaign) => c.state.places.filter((p) => p.kind !== 'call');
/** Put one place 6 hexes from the call, and another 2 from it. */
function farAndNear(c: Campaign) {
  const [a, b] = otherPlaces(c),
    { row, col } = callOf(c);
  Object.assign(a, { row, col: col + 6 });
  Object.assign(b, { row, col: col + 2, ours: false });
  return [a, b];
}

test('the trojan freighter is about the nearest place', () => {
  const { c, quest } = draw([cardOf('trojan-freighter')], farAndNear);
  assert.ok(sameHex(quest!.target!, otherPlaces(c)[1]));
});

test('the trojan freighter is about a place that has guards', () => {
  const { c, quest } = draw([cardOf('trojan-freighter')], (c) => {
    for (const g of farAndNear(c)[1].guards) g.length = 0;
  });
  assert.ok(!sameHex(quest!.target!, otherPlaces(c)[1]));
});

// ---------------------------------------------------------------- from afar, and the alarm

/** The trojan freighter was taken on, and the ark has gone far off. */
function farFromTheCall() {
  const at = on('trojan-freighter');
  arkAt(at.c, { row: 0, col: 7 });
  return at;
}

test('nothing is lent from afar', () => {
  const { c, q } = farFromTheCall();
  assert.ok(!lend(c, q, 'chrome_raider'));
});

test('nothing is chosen from afar', () => {
  const { c, q } = farFromTheCall();
  Object.assign(q, { id: 'lifeboat', step: 1, at: { row: 2, col: 2 } });
  assert.equal(choose(c, q, 0), null);
});

test('a call can alarm the Dominion', () => {
  const c = start();
  Object.assign(c.rules.places.find((p) => p.id === 'call')!, { alarm: 3 });
  answerCall(c, { id: 'lifeboat' });
  assert.equal(c.state.alarm, 3);
});
