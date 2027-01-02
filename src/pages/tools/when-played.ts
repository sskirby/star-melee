// When each sound plays, in words for the sound board (src/pages/tools/sound-board.ts). It goes by the events of config/sound.json,
// the ships' abilities and the sounds that start with another, so what a player's tweaks change there is in it. An event that a tweak adds is only named: the words of the others don't make way for it. What plays a sound: src/sound/audio.ts.

import type { Sound } from '../../sound/audio.ts';
import { SLOTS } from '../../config/abilities/index.ts';
import { improved, signatureOf } from '../../fight-setup/improvements.ts';
import type { Ability, ShipConfig, StatusKind } from '../../config/types.ts';

/** Up to this many abilities are listed with their ships, and more by their own names alone. */
const MOST_WITH_SHIPS = 3;

/** An ability, and the ship that has it. `changed`: as the ship's signature makes it. */
interface Use {
  ship: ShipConfig;
  ab: Ability;
  changed: Ability;
}

/** What an event is, in words. With `of`, it is about these abilities, which are listed after it, and `also` is what else it is about. */
type Words = string | { say: string; of: (ab: Ability) => boolean; also?: string };

/** Whether an ability puts that status effect on what it hits. */
const puts = (ab: Ability, kind: StatusKind) =>
  (ab.type === 'beam' || ab.type === 'projectile' || ab.type === 'area') && ab.status?.kind === kind;

const isHeld = (ab: Ability) => ab.type === 'channel' && !ab.trail;

/** Every event of config/sound.json but the "ability." ones, for which the abilities themselves are listed. '' is never heard in the game as it comes. */
export const EVENT_WORDS: Record<string, Words> = {
  beam: 'A ship, a gun platform or the Dominion flagship fires a beam, but not one that is held on.',
  charge: {
    say: 'While a shot charges up',
    of: (ab) =>
      (ab.type === 'beam' && (ab.chargeTime > 0 || !!ab.firesOnRelease)) ||
      (ab.type === 'projectile' && !!ab.holdCharge),
  },
  teleport: {
    say: 'A ship teleports, or beams a bomb over',
    of: (ab) =>
      ab.type === 'blink' ||
      ab.type === 'teleport' ||
      ab.type === 'rewind' ||
      (ab.type === 'projectile' && ab.spawnAt === 'enemy') ||
      (ab.type === 'improbability' && ab.effects.some(({ kind }) => kind === 'teleport' || kind === 'swap')),
  },
  moved: "The ark moves on a campaign's map.",
  turnEnded: 'A turn of a campaign ends.',
  bought: "Something is bought or swapped at a campaign's market.",
  questDone: 'A quest of a campaign is finished.',
  upgraded: "An upgrade is taken: in a gauntlet, or for a campaign's ark, ships or aces.",
  cloak: { say: 'A ship cloaks', of: (ab) => ab.type === 'cloak' },
  decloak: 'A cloaked ship can be seen again.',
  pulse: {
    say: 'A pulse goes out all round a ship',
    of: (ab) => ab.type === 'area' || (ab.type === 'projectile' && !!ab.flakAtHome),
    also: 'The Dominion flagship gets more dangerous.',
  },
  spool: { say: 'While a teleport drive spools up', of: (ab) => ab.type === 'teleport' },
  heal: { say: 'A beam brings back stolen crew', of: (ab) => ab.type === 'beam' && ab.crewStolen > 0 },
  dock: 'A drone docks with its ship. A ship with Rock eater eats an asteroid.',
  hit: 'A ship loses crew to an energy shot, a storm, a crash, a dive, a mine, a drone, acid, burning exhaust or a light wall.',
  'hit.kinetic': 'A ship loses crew to a solid shot, a flamethrower, a blast or flak.',
  'hit.beam': 'A ship loses crew to a beam.',
  deflect: "A ship is hit while it has a shield up, or can't be hurt.",
  impact:
    'An energy shot hits something other than a ship, or a beam hits a gun platform. A ship crashes into the planet, launches drones, pivots or hits a light wall. A drone latches on.',
  'impact.kinetic': 'A solid shot, a blast or flak hits something other than a ship. A crystal bursts into shards.',
  fizzle:
    "A blast or a pulse wipes out a shot. A drone goes, as its work is done or its ship is lost. A decoy's time runs out.",
  explosion: '', // (each kind has its own, below)
  'explosion.ship':
    'A ship blows up, or something as big: a gun platform, a towed wreck, a part of the Dominion flagship.',
  'explosion.drone': 'A drone is destroyed.',
  'explosion.mine': 'A mine goes off.',
  'explosion.shot': "A star's flare or a black hole's jets burn up a missile or a bomb.",
  'explosion.asteroid': 'An asteroid breaks up.',
  'explosion.blast': { say: 'A bomb or a shell explodes', of: (ab) => ab.type === 'projectile' && !!ab.explode },
  over: 'You win a match, or one that you only watched has a winner.',
  'over.loss': 'You lose a match.',
  'over.draw': 'A match ends in a draw.',
  'over.duel': 'A fight of a gauntlet is over, with more to come.',
  refused: 'You use an ability without the energy for it.',
  shieldDown: "A ship's shield runs out.",
  lowCrew: "Your ship's crew falls below a quarter.",
  unlock: 'Sound comes on, or you change the volume.',
  joined: 'Someone joins your online room.',
  bump: 'Ships or asteroids bump into each other, or a ship into a gun platform.',
  thrust: "While a ship's engine burns, unless the ship is cloaked.",
  tractor: { say: 'While it is held on', of: (ab) => ab.type === 'channel' && isHeld(ab) && !(ab.damagePerSecond > 0) },
  channelBeam: {
    say: 'While it is held on',
    of: (ab) => ab.type === 'channel' && isHeld(ab) && ab.damagePerSecond > 0,
  },
  lightWall: { say: 'While a wall is laid', of: (ab) => ab.type === 'channel' && !!ab.trail },
  phase: {
    say: 'A shot or a beam passes through a ship',
    of: (ab) => ab.type === 'buff' && ab.evadeChance > 0,
  },
  drain: {
    say: 'A beam takes energy, or acid eats away crew',
    of: (ab) => (ab.type === 'beam' && ab.energyDrain > 0) || (ab.type === 'projectile' && !!ab.corrode),
  },
  tether: {
    say: 'A claw catches a ship',
    of: (ab) => ab.type === 'projectile' && !!ab.tether,
    also: 'A ship takes a wreck in tow.',
  },
  snap: {
    say: 'A claw lets go of the ship it caught',
    of: (ab) => ab.type === 'projectile' && !!ab.tether,
    also: 'The line to a towed wreck breaks.',
  },
  ram: {
    say: 'A ship rams another',
    of: (ab) => ab.type === 'buff' && ab.ramDamage > 0,
    also: 'So does one with a Battering ram or Kamikaze, or the Dominion flagship in a rage.',
  },
  well: { say: 'A singularity opens', of: (ab) => ab.type === 'projectile' && !!ab.well },
  collapse: 'A singularity closes.',
  improbable: { say: 'Something improbable happens', of: (ab) => ab.type === 'improbability' },
  'status.invert': { say: 'A ship is reversed', of: (ab) => puts(ab, 'invert') },
  'status.scramble': { say: 'A ship is scrambled', of: (ab) => puts(ab, 'scramble') },
  'status.freeze': { say: 'A ship is frozen', of: (ab) => puts(ab, 'freeze') },
  'status.shutdown': {
    say: 'A ship is shut down',
    of: (ab) => puts(ab, 'shutdown'),
    also: "A star's flare does it too.",
  },
  zone: { say: 'A storm opens where the shot ends', of: (ab) => ab.type === 'projectile' && !!ab.zone },
  flak: { say: 'A flak shell bursts', of: (ab) => ab.type === 'projectile' && !!ab.flak },
  subvert: {
    say: 'An enemy shot or drone changes sides',
    of: (ab) => ab.type === 'area' && ab.subvert,
    also: 'So does a ship, in a campaign.',
  },
  catch: { say: 'A ship catches its shot again', of: (ab) => ab.type === 'projectile' && !!ab.returns },
  launch: {
    say: 'A shot that circles its ship sets off at an enemy',
    of: (ab) => ab.type === 'projectile' && !!ab.orbit,
    also: 'Your ark fires a volley to help, in a campaign.',
  },
  board: { say: 'Boarders latch on to a ship', of: (ab) => ab.type === 'summon' && ab.drone === 'boarder' },
  'hazard.flare.warning': 'While a star is about to flare.',
  'hazard.flare.firing': 'A star flares.',
  'hazard.jets.warning': "While a black hole's jets are about to fire.",
  'hazard.jets.firing': "While a black hole's jets fire.",
  'powerUp.arriving': 'A power-up, or a crate from your ark, drifts in.',
  'powerUp.taken': 'A ship takes a power-up or a crate.',
  'powerUp.gone': 'A power-up vanishes, as nobody took it.',
  'gate.opening': 'While a gate opens.',
  'gate.arrived': 'A ship, a transport or a towed wreck goes through a gate.',
  built: 'Your ark builds a ship, in a campaign.',
};

/** Events with a plainer one that is heard in their place if they aren't listed. */
const FALLS_BACK = ['hit', 'impact', 'explosion', 'over'];

/** These abilities by name. `signed`: those that only a signature makes do it. */
function listed(uses: readonly Use[], signed: readonly Use[] = []): string {
  const withShips = uses.length + signed.length <= MOST_WITH_SHIPS;
  const named = (use: Use) => (withShips ? `the ${use.ship.name}'s ${nameOf(use)}` : nameOf(use));
  return [...uses.map(named), ...signed.map((use) => `${named(use)} with ${use.ship.signature!.name}`)].join(', ');
}

const nameOf = ({ ab }: Use): string => ab.name || ab.type;

/** When each sound of these settings plays. One that nothing plays says so. */
export function whenPlayed(
  sound: Pick<Sound, 'cfg' | 'abilitySound'>,
  ships: readonly ShipConfig[],
): Record<string, string> {
  const { events, sounds } = sound.cfg;
  const uses = usesOf(ships);
  /** (A beam is heard as it fires, also with a sound of its own. What is held on has only its event's.) */
  const ownSound = ({ ab }: Use) => {
    if (ab.type === 'channel') return null;
    return ab.type === 'beam' ? ab.sound : sound.abilitySound(ab);
  };
  const lines = (name: string): string[] => {
    const plays = (event: string) => events[event] === name;
    const its = uses.filter((use) => ownSound(use) === name);
    const shots = its.filter(({ ab }) => ab.type === 'projectile' || ab.type === 'beam');
    const others = its.filter((use) => !shots.includes(use));
    return [
      shots.length ? `Fired: ${listed(shots)}.` : '',
      others.length ? `Used: ${listed(others)}.` : '',
      ...Object.keys(EVENT_WORDS)
        .filter((event) => plays(heardAs(event, events)))
        .map((event) => eventWords(EVENT_WORDS[event], uses)),
      ...Object.keys(events)
        .filter((event) => plays(event) && !event.startsWith('ability.') && !Object.hasOwn(EVENT_WORDS, event))
        .map((event) => `On the event ${event}, which a tweak added.`),
    ].filter(Boolean);
  };
  const startedBy = (name: string): string[] =>
    Object.keys(sounds).filter((loop) => {
      const { loop: loops, start } = sounds[loop];
      return loops && start === name && loop !== name && lines(loop).length;
    });
  return Object.fromEntries(
    Object.keys(sounds).map((name) => {
      const starts = startedBy(name).map((loop) => `Once, as ${loop} starts. ${lines(loop).join(' ')}`);
      return [name, [...lines(name), ...starts].join(' ') || 'Nothing plays it at the moment.'];
    }),
  );
}

/** Every ability of these ships, in every slot. */
function usesOf(ships: readonly ShipConfig[]): Use[] {
  return ships.flatMap((ship): Use[] => {
    const signature = signatureOf(ship);
    const signed = signature ? improved(ship, [signature]) : ship;
    return SLOTS.flatMap((slot) => {
      const ab = ship[slot];
      return ab ? { ship, ab, changed: signed[slot] ?? ab } : [];
    });
  });
}

/** The event that is heard when this one happens, with these events given a sound. (A beam is an energy weapon too.) */
function heardAs(event: string, events: Sound['cfg']['events']): string {
  const plain = event.split('.')[0];
  if (event in events || !FALLS_BACK.includes(plain)) return event;
  return event === 'hit.beam' && 'hit.energy' in events ? 'hit.energy' : plain;
}

/** What an event is that the game comes with, or '' if no ship can cause it. */
function eventWords(words: Words, uses: readonly Use[]): string {
  if (typeof words === 'string') return words;
  const by = uses.filter(({ ab }) => words.of(ab));
  const signed = uses.filter(({ ab, changed }) => !words.of(ab) && words.of(changed));
  return [by.length || signed.length ? `${words.say}: ${listed(by, signed)}.` : '', words.also ?? '']
    .filter(Boolean)
    .join(' ');
}
