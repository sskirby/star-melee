// What each field of a ship file (config/ships/<id>.json) is for, outside its
// abilities (those are in src/config/abilities/). Shown in the config editor, and in
// docs/config-reference.md.

import type { ShipConfig } from './types.ts';

/** What a ship file is. */
export const SHIP_ABOUT =
  'One ship: how it flies, fights and looks. Any field it leaves out takes its default, but for id and name.';

/** Every top-level ship field must be described: the type checker enforces it. */
export const SHIP_FIELDS: Record<keyof ShipConfig, string> = {
  id: "The ship's id: lowercase letters, digits, _ and -. Must match the file name and its entry in config/ships/index.json.",
  name: 'The name shown in the picker and on the HUD.',
  inspiration: 'The universe and ship that inspired it (shown on the stat card).',
  role: 'A few words on how it fights (shown on the stat card).',
  description: 'A sentence or two for the stat card.',
  score: 'Balance score: the teams of a melee fill a budget with these, so a stronger ship should cost more.',
  crew: 'Crew the ship starts with: its hit points. At 0 it explodes.',
  crewMax: 'Most crew it can hold (crew stealing and docking drones refill up to this). Defaults to crew.',
  energy: 'The battery: { max, regenPerSecond }. Abilities spend energy; it is the only thing limiting them.',
  mass: 'Mass, for collisions and for how hard kinetic shots and pulses shove it.',
  radius: 'Collision size. The model is scaled to it.',
  thrust: "Acceleration under thrust, in units per second². It is more in the central body's slingshot zone.",
  maxSpeed: "Top speed under thrust. Gravity (and thrust in the central body's slingshot zone) can take it faster.",
  turnRate: 'Turn rate, in degrees per second.',
  model:
    'How it looks: { type (the hull; every one is in the hull gallery, tools/ship-gallery.html), color (hull), accent (trim and glowing details), engine (flames), windows (optional), scale }.',
  ai: 'Settings for the computer pilot: { preferredRange (the distance it tries to fight at), longestShot (optional) }.',
  primary: 'The first ability: { type, ... }. Its fields depend on its type.',
  secondary: 'The second (special) ability: { type, ... }. Its fields depend on its type.',
  signature:
    'An improvement that only this ship can get, in the campaign and the gauntlet: something new that it can do. In the campaign it takes the room of 1. Leave it out for a ship without one.',
};

/** Fields inside the ship's objects, by dotted path. */
export const SHIP_SUBFIELDS: Record<string, string> = {
  'energy.max': 'Battery size.',
  'energy.regenPerSecond': 'Energy regained per second.',
  'model.type':
    'Which hull to build. The hull gallery (the link above a ship file in the editor, or tools/ship-gallery.html) shows every one by this name.',
  'model.color': 'Hull colour (#hex).',
  'model.accent': 'Trim and glowing details (#hex).',
  'model.engine': 'Engine flames and glow (#hex).',
  'model.windows': 'Lit window colour (#hex), optional.',
  'model.scale': 'Extra size multiplier for the model only (not the collision size).',
  'ai.preferredRange': 'The distance the computer pilot tries to fight at.',
  'ai.longestShot':
    'The computer pilot fires a plain shot of the first ability from no further than this, also when an upgrade has it fly further. For a ship that needs its energy for when the fight gets close. Leave it out for a ship that fires from as far as its shots are worth it.',
  'signature.name': 'What it is called.',
  'signature.description': 'What the player reads about it.',
  'signature.change':
    "What is different about the ship: the settings that change of its first ability (`primary`) or its special (`secondary`), or something new built into it (`gear`). The other settings stay as they are. `type` says which kind of ability they are for: if the ship's ability is of another type, or a setting doesn't go with it, the ship has no signature. `gear` is { maw: { crew, arc } }, a maw that eats an asteroid whole if it touches the front of the ship, within so many degrees (half to each side of the nose). That doesn't hurt or stop the ship, which gets back so many crew for each health the asteroid had left.",
};
