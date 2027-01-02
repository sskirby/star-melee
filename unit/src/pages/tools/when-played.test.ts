// What the sound board says of when each sound plays (src/pages/tools/when-played.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EVENT_WORDS, whenPlayed } from '../../../../src/pages/tools/when-played.ts';
import { loadConfig } from '../../../../src/config/config.ts';
import { fakeSound } from '../../sound/fakes/synth.ts';
import { readJson } from '../../../support/helpers.ts';
import type { Ability, ShipConfig, SoundConfig } from '../../../../src/config/types.ts';

const { sound: shipped, ships } = loadConfig(readJson);

/** What the board says with the shipped sounds, but for these changes. */
const said = (change: Partial<SoundConfig> = {}, fleet = ships) =>
  whenPlayed(fakeSound({ ...shipped, ...change }).sound, fleet);
/** The shipped ships, with these fields in this one's main gun. */
const withPrimary = (id: string, change: Partial<Ability>): ShipConfig[] =>
  ships.map((s) => (s.id === id ? { ...s, primary: { ...s.primary, ...change } as Ability } : s));

test('every event that can play a sound is put in words', () => {
  const events = Object.keys(shipped.events).filter((event) => !event.startsWith('ability.'));
  assert.deepEqual(Object.keys(EVENT_WORDS).sort(), events.sort());
});

/** What is said to cause each event that is told by its abilities, with the shipped ships. A new ship that does one of these goes in here. */
const CAUSED_BY: Record<string, string> = {
  charge: "the Veiled Crescent's Neutron Lance, the Red Marlin's Plasma Cannon, the Dawnstar Battleship's Wave Cannon",
  teleport:
    'Jump Drive, Strong-Interaction Dive, Rewind, Improbability Drive, Fold Space, Phase Shift, Transporter Charge',
  cloak: "the Kharr Raptor's Cloak",
  pulse: 'Deflector Pulse, Shutdown Field, Effector, Transporter Charge with Flak charge',
  spool: "the Chrome Raider's Jump Drive, the Fold Navigator's Fold Space",
  heal: "the Mire Leech's Siphon Tendril",
  'explosion.blast': 'Blast Shells, Molecular Disruptor, Transporter Charge, Nova Bomb',
  tractor: "the Dominion Wedge's Tractor Beam, the Stasis Warden's Stasis Webifier",
  channelBeam: "the Concord Explorer's Lance Beam, the Zealot Lantern's Energy Projector",
  lightWall: "the Grid Light-Jet's Light Wall",
  phase: "the Wraithsong Corsair's Holo-field",
  drain: "the Tomb Scythe's Gauss Flayer, the Hex Bloom's Caustic Missiles",
  tether: "the Scrap Krusha's Grabba Klaw",
  snap: "the Scrap Krusha's Grabba Klaw",
  ram: "the Basilica Dreadnought's Ramming Prow",
  well: "the Singularity Frigate's Singularity Charge",
  improbable: "the Golden Improbability's Improbability Drive",
  'status.invert': "the Golden Improbability's Point-of-View Gun",
  'status.scramble': "the Golden Improbability's Point-of-View Gun with Crossed wires",
  'status.freeze': "the Formic Breaker's Flash Rifle",
  'status.shutdown': "the Hex Bloom's Shutdown Field, the Veiled Crescent's Neutron Lance with Neutron shock",
  zone: "the Psion Arbiter's Psionic Storm",
  flak: "the Bastion Carrier's Flak Screen",
  subvert: "the Polite Disagreement's Effector, the Concord Explorer's Deflector Pulse with Reflector",
  catch: "the Grid Light-Jet's Identity Disc",
  launch: "the Polite Disagreement's Knife Missiles",
  board: "the Ravager Hulk's Boarding Harpoons",
};

test('every event that abilities cause is in the table of what causes it', () => {
  const told = Object.keys(EVENT_WORDS).filter((event) => typeof EVENT_WORDS[event] !== 'string');
  assert.deepEqual(Object.keys(CAUSED_BY).sort(), told.sort());
});

/** The abilities that a sound's line names: what comes after its first colon, up to the end of that sentence. */
const abilitiesNamed = (line: string) => line.split(': ')[1].split('. ')[0].replace(/\.$/, '');

for (const [event, by] of Object.entries(CAUSED_BY)) {
  test(`"${event}" names the abilities that cause it, and no others`, () => {
    const { mine } = said({ events: { [event]: 'mine' } });
    assert.equal(abilitiesNamed(mine), by);
  });
}

test('every sound of the game has a line, but for the mines, which are laid in silence', () => {
  const silent = Object.entries(said()).filter(([, line]) => line === 'Nothing plays it at the moment.');
  assert.deepEqual(
    silent.map(([name]) => name),
    ['mine'],
  );
});

test('the sound of a shot names the ship and its gun', () => {
  assert.equal(said().shellThump, "Fired: the Chrome Raider's Blast Shells.");
});

test('a sound that many ships share names only their abilities', () => {
  assert.equal(
    said().launch,
    'Used: Limpets, Leech Drone, Chaff Decoy, Boarding Harpoons, Launch Strike Fighters, Spore Brood.',
  );
});

test('a sound that a ship names itself is told by that ship', () => {
  assert.equal(said().afterburner, "Used: the Iron Swarm's Afterburner, the Basilica Dreadnought's Ramming Prow.");
});

test("a beam's own sound is told by its ship", () => {
  assert.equal(said({}, withPrimary('tomb_scythe', { sound: 'mine' })).mine, "Fired: the Tomb Scythe's Gauss Flayer.");
});

test('a sound that starts another is told by when that one plays', () => {
  assert.equal(said().flameIgnite, "Once, as flameRoar starts. Fired: the Ravager Hulk's Reactor Spew.");
});

test('an event that abilities cause names them, and then what else causes it', () => {
  assert.equal(
    said().snap,
    "A claw lets go of the ship it caught: the Scrap Krusha's Grabba Klaw. The line to a towed wreck breaks.",
  );
});

test('an event that no ship can cause is left out', () => {
  const clawless = ships.filter((s) => s.id !== 'scrap_krusha');
  assert.equal(said({}, clawless).snap, 'The line to a towed wreck breaks.');
});

test('a sound that several events play tells them all', () => {
  assert.equal(
    said().blip,
    "Sound comes on, or you change the volume. A ship catches its shot again: the Grid Light-Jet's Identity Disc.",
  );
});

test('a tweak that gives an event another sound moves its words there', () => {
  const lines = said({ events: { ...shipped.events, snap: 'mine' } });
  assert.equal(lines.snap, 'Nothing plays it at the moment.');
  assert.ok(lines.mine.startsWith('A claw lets go'), lines.mine);
});

for (const event of ['hit.claw', 'constructor']) {
  test(`an event that a tweak adds, such as "${event}", is named`, () => {
    assert.equal(
      said({ events: { ...shipped.events, [event]: 'mine' } }).mine,
      `On the event ${event}, which a tweak added.`,
    );
  });
}

/** The words of an event that a tweak takes out go to the one that the game plays in its place. */
const TAKEN_OUT: [event: string, plainer: string, words: string][] = [
  ['explosion.mine', 'explosion', 'A mine goes off.'],
  ['hit.kinetic', 'hit', 'A ship loses crew to a solid shot, a flamethrower, a blast or flak.'],
  ['impact.kinetic', 'impact', 'A solid shot, a blast or flak hits something other than a ship.'],
  ['over.draw', 'over', 'A match ends in a draw.'],
];
for (const [event, plainer, words] of TAKEN_OUT) {
  test(`without "${event}", its words go to "${plainer}"`, () => {
    const { [event]: _, ...events } = shipped.events;
    const { mine } = said({ events: { ...events, [plainer]: 'mine' } });
    assert.ok(mine.includes(words), mine);
  });
}

test('without a sound of their own, beams that hit are heard as energy weapons, if a tweak gives those one', () => {
  const { 'hit.beam': _, ...events } = shipped.events;
  const lines = said({ events: { ...events, 'hit.energy': 'mine' } });
  assert.ok(lines.mine.startsWith('A ship loses crew to a beam.'), lines.mine);
  assert.ok(!lines.hit.includes('to a beam'), lines.hit);
});

test("a held ability's own sound is not said to be used, as the game never plays it", () => {
  assert.equal(said({}, withPrimary('concord_explorer', { sound: 'mine' })).mine, 'Nothing plays it at the moment.');
});

test('an ability that a tweak leaves without a name goes by its type', () => {
  assert.equal(
    said({}, withPrimary('chrome_raider', { name: '' })).shellThump,
    "Fired: the Chrome Raider's projectile.",
  );
});

/** The shipped sounds, with this one's recipe changed. */
const withRecipe = (name: string, change: object) => ({
  sounds: { ...shipped.sounds, [name]: { ...shipped.sounds[name], ...change } },
});

test('a loop that starts itself is told once', () => {
  assert.equal(
    said(withRecipe('flameRoar', { start: 'flameRoar' })).flameRoar,
    "Fired: the Ravager Hulk's Reactor Spew.",
  );
});

test('a sound that starts a loop that nothing plays is not played either', () => {
  const hulkless = ships.filter((s) => s.id !== 'ravager_hulk');
  assert.equal(said({}, hulkless).flameIgnite, 'Nothing plays it at the moment.');
});

test('only a loop has a sound that starts it', () => {
  assert.equal(said(withRecipe('flameRoar', { loop: false })).flameIgnite, 'Nothing plays it at the moment.');
});
