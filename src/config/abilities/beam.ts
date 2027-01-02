// Instant hit-scan beams: lasers, lances, sweeping blades, chain lightning.

import { degrees, type Degrees } from '../../maths/angles.ts';
import { defineAbility, STATUS_FIELD } from './kind.ts';
import type { AbilityBase, Count, NonNegative, StatusConfig } from '../types.ts';

export interface BeamAbility extends AbilityBase {
  type: 'beam';
  range: NonNegative;
  damage: number;
  duration: NonNegative;
  width: NonNegative;
  chargeTime: NonNegative;
  firesOnRelease: boolean;
  glowRadius: NonNegative;
  glowCost: NonNegative;
  sweepArc: Degrees;
  sweepTime: NonNegative;
  pierces: boolean;
  crewStolen: NonNegative;
  energyDrain: NonNegative;
  scalesWithEnergy: boolean;
  status?: StatusConfig;
  chain?: { jumps: Count; range: NonNegative; rangeFactor?: NonNegative };
  autoAim?: boolean;
  everyShot?: boolean;
  everyAsteroid?: boolean;
  look?: string;
}

export const beam = defineAbility<BeamAbility>({
  type: 'beam',
  doc: "An instant beam along the ship's nose that hits the first thing in its way (or everything, if it pierces). An enemy shot or drone that it hits is destroyed.",
  defaults: {
    energyCost: 2,
    range: 250,
    damage: 1,
    duration: 0.1,
    width: 3,
    color: '#ffffff',
    chargeTime: 0,
    firesOnRelease: false,
    glowRadius: 0,
    glowCost: 0,
    sweepArc: degrees(0),
    sweepTime: 0.5,
    pierces: false,
    crewStolen: 0,
    energyDrain: 0,
    scalesWithEnergy: false,
  },
  fields: {
    damage: { doc: 'Crew it kills on a hit.', label: 'Damage' },
    range: { doc: 'How far it reaches.', label: 'Range' },
    chargeTime: { doc: 'Seconds it charges after the key press before it fires.', label: 'Charge', unit: 's' },
    firesOnRelease: {
      doc: 'Charges (for chargeTime) only while the key is held. Letting go fires it, or, before chargeTime is up, fires nothing. The energy goes evenly over the charge, so a short one costs little and holding a charged one nothing (but see glowCost); with too little left the charge is lost. The other ability can be used meanwhile.',
      label: 'Hold to charge',
    },
    glowRadius: {
      doc: 'With chargeTime: the glow at the nose destroys every enemy shot and drone that touches it. It grows to this radius as the beam charges. 0 = only a light.',
      card: (r) => (r ? [['Glow destroys shots and drones', true]] : []),
    },
    glowCost: {
      doc: "With glowRadius: energy the glow takes to destroy a shot, for each crew that its hit would have cost (corrosion included), or a drone, for each of its crew (a swarmer: for its damage). A shot that does no damage of its own, such as one that only opens a harmful cloud, counts as 1 crew, and one that takes several hits to shoot down costs this for each. Bombs and flak shells go off in the glow and cost nothing, and a ship behind a shield pays nothing. What there isn't the energy for gets through. With firesOnRelease, the glow of a beam that still charges can use up energy that the rest of the charge needs, and the charge is lost. 0 = free.",
      card: (c, ab) => (c && ab.glowRadius ? [['Glow uses', `${c} energy per crew saved`]] : []),
    },
    sweepArc: {
      doc: 'Degrees the beam sweeps across over sweepTime, hitting each target once. 0 = a straight shot.',
      label: 'Sweep',
      unit: '°',
    },
    pierces: { doc: 'Goes through everything in its path instead of stopping at the first hit.', label: 'Pierces' },
    crewStolen: {
      doc: 'Crew the ship gains for each hit on an enemy ship (up to its maximum), unless a shield or invulnerability stops it.',
      label: 'Crew stolen',
    },
    energyDrain: {
      doc: 'Energy the target ship loses on a hit, unless a shield or invulnerability stops it.',
      label: 'Drains energy',
    },
    autoAim: {
      doc: 'Fires at the nearest enemy shot, drone or ship in range, whichever way the ship faces.',
      label: 'Aims itself',
    },
    everyShot: {
      doc: 'With autoAim: fires a beam at every enemy shot in range at once, each for that shot alone, all for one energyCost. With no shots in range it fires one beam, at a drone or ship.',
      label: 'A beam for every shot',
    },
    everyAsteroid: {
      doc: 'With autoAim: also fires a beam at every asteroid in range, for the same energyCost, on top of whatever else it fires at.',
      label: 'And for every asteroid',
    },
    status: STATUS_FIELD,
    chain: {
      doc: 'Arcs on from the first thing it hits, whatever that is, to the nearest other target, and on from there: { jumps, range, rangeFactor }. range is how far the first arc leaps, from hull to hull; each one after it leaps rangeFactor times as far as the one before (0.5 halves it; unset, all leap as far).',
      card: (c) => [['Arcs on', `${c.jumps} times`]],
    },
    duration: { doc: 'Seconds the beam stays on screen (it hits only once).' },
    width: {
      doc: 'How thick the beam is drawn. Most beams hit only along their centre line; a "tendril" look hits anything its whole writhing band touches, which is much wider.',
    },
    sweepTime: { doc: 'With sweepArc: seconds the sweep takes.' },
    scalesWithEnergy: { doc: 'Pours the whole battery in: damage × (energy spent / energyCost).' },
    look: {
      doc: 'How it is drawn: laser (default), sheathed, pulsar, ion, frost, helix, gauss, tracer, lightning, tendril or slice.',
    },
  },
});
