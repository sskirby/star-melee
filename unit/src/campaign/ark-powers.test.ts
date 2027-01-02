import test from 'node:test';
import assert from 'node:assert/strict';
import type { ArkModLevel } from '../../../src/config/campaign-types.ts';
import { ArkPowers } from '../../../src/campaign/ark-powers.ts';
import { shipped } from './campaign.set-up.ts';

/** What mods come to that each do one of these. */
const powers = (...mods: Omit<ArkModLevel, 'description'>[]): ArkPowers =>
  new ArkPowers(mods.map((m) => ({ description: '', ...m })));

const NONE = powers();
const { help } = shipped;

/** What comes of two mods that do the same, and of none: its name, two mods, both together, and nothing. */
const TOGETHER: [string, ArkPowers, (p: ArkPowers) => unknown, unknown, unknown][] = [
  ['moves add up', powers({ adds: { moves: 1 } }, { adds: { moves: 2 } }), (p) => p.added('moves'), 3, 0],
  ['what hides the ark adds up', powers({ unseen: 1 }, { unseen: 1 }), (p) => p.unseen, 2, 0],
  ['wins that an ace needs less add up', powers({ soonerAces: 1 }, { soonerAces: 1 }), (p) => p.soonerAces, 2, 0],
  ['enemies fewer add up', powers({ fewerProbed: 1 }, { fewerProbed: 1 }), (p) => p.fewerProbed, 2, 0],
  ['crew saved adds up', powers({ saves: 0.25 }, { saves: 0.5 }), (p) => p.saves, 0.75, 0],
  ['no more than all of the crew is saved', powers({ saves: 0.75 }, { saves: 0.75 }), (p) => p.saves, 1, 0],
  ['chances of a pod add up', powers({ pods: 0.5 }, { pods: 0.5 }), (p) => p.pods, 1, 0],
  ['metal out of wrecks adds up', powers({ scrap: 0.25 }, { scrap: 0.5 }), (p) => p.scrap, 0.75, 0],
  ['no more than all of its metal comes out of a wreck', powers({ scrap: 1 }, { scrap: 0.5 }), (p) => p.scrap, 1, 0],
  ['crew that joins adds up', powers({ recruits: 0.25 }, { recruits: 0.5 }), (p) => p.recruits, 0.75, 0],
  ['no more than all of a crew joins', powers({ recruits: 1 }, { recruits: 0.5 }), (p) => p.recruits, 1, 0],
  ['chances of a tow add up', powers({ tows: 0.25 }, { tows: 0.5 }), (p) => p.tows, 0.75, 0],
  [
    'the one that takes back most often counts',
    powers({ takesBack: 9 }, { takesBack: 5 }),
    (p) => p.takesBackEvery,
    5,
    Infinity,
  ],
  ['each makes ships cheaper by its part', powers({ shipMetal: 0.5 }, { shipMetal: 0.5 }), (p) => p.shipMetal, 0.25, 1],
  ['each slows the alarm by its part', powers({ alarm: 0.5 }, { alarm: 0.5 }), (p) => p.alarm, 0.25, 1],
  ['the one that lets it jump most often counts', powers({ jumps: 5 }, { jumps: 3 }), (p) => p.jumpsEvery, 3, Infinity],
  ['the bigger surprise counts', powers({ surprise: 0.8 }, { surprise: 0.6 }), (p) => p.surprise, 0.6, 1],
  ['the better phoenix counts', powers({ phoenix: 0.5 }, { phoenix: 0.75 }), (p) => p.phoenix, 0.75, 0],
  [
    'the longer guard counts',
    powers({ guardSeconds: 2 }, { guardSeconds: 4 }),
    (p) => p.gates,
    { guardSeconds: 4 },
    {},
  ],
];
for (const [name, two, read, both, none] of TOGETHER)
  test(`of two mods, ${name}`, () => {
    assert.deepEqual([read(two), read(NONE)], [both, none]);
  });

test('a ship that fights alone gets what each of two mods gives it', () => {
  const two = powers({ lone: { multiply: { crew: 2 } } }, { lone: { multiply: { crew: 3 }, perksTwice: true } });
  assert.deepEqual([two.loneShips, two.perksTwice], [[{ crew: 2 }, { crew: 3 }], true]);
});

test('the calls of two mods for the same help add up', () => {
  const two = powers({ help: { kind: 'crate', calls: 1 } }, { help: { kind: 'crate', calls: 2 } });
  assert.deepEqual(two.help(help, { turncoats: true })?.calls, { crate: 3 });
});

test('each mod makes the volley stronger by its part', () => {
  const volley = { kind: 'volley', calls: 1, damage: 2 } as const;
  const { damage } = powers({ help: volley }, { help: volley }).help(help, { turncoats: true })!.volley;
  assert.equal(damage, help.volley.damage * 4);
});

test('codes are no help where no ship would listen', () => {
  const codes = powers({ help: { kind: 'turncoat', calls: 1 } });
  assert.equal(codes.help(help, { turncoats: false }), undefined);
});

test('where no ship would listen to codes, the ark still has its other help', () => {
  const both = powers({ help: { kind: 'turncoat', calls: 1 } }, { help: { kind: 'volley', calls: 2 } });
  assert.deepEqual(both.help(help, { turncoats: false })?.calls, { volley: 2 });
});

test('of several kinds of help, one is enough to make up for losses or to fill the energy', () => {
  const both = powers(
    { help: { kind: 'volley', calls: 1, forLosses: true } },
    { help: { kind: 'crate', calls: 1, energy: true } },
  ).help(help, { turncoats: true })!;
  assert.deepEqual([both.avenges, both.energy], [true, true]);
});
