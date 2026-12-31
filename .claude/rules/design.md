---
paths:
  - "config/**"
  - "src/abilities/**"
  - "src/sim/**"
  - "src/sim.ts"
  - "src/ai.ts"
  - "src/ai/**"
  - "src/audio.ts"
  - "src/synth.ts"
  - "src/sound-recipe.ts"
  - "src/campaign*"
  - "src/dominion.ts"
  - "src/factions.ts"
  - "src/fight-cues.ts"
  - "src/gauntlet.ts"
  - "src/goals.ts"
  - "src/improvements.ts"
  - "src/last-ark.ts"
  - "src/market.ts"
  - "src/missions.ts"
  - "src/modes/campaign.ts"
  - "src/quests.ts"
  - "src/rival.ts"
  - "src/upgrades.ts"
  - "src/vault.ts"
---

# How the game should play and sound

The owner's standing choices. Something new keeps to them; if it can't, ask first. How it should look is in `drawing.md`, screens in `ui.md`.

## Fights

- No ability has a cooldown of its own: energy limits it, with the repeat rates that all ships share (`combat` in `game.json`).
- An ability that lasts a while (a shield, a cloak) is never renewed early. A held key fires it again once it has ended.
- Crew drones can be shot down on their way, and can dock again to bring their crew back. A drone that has latched on to a hull is safe from all that ships do: only a solar flare, an ion jet or an asteroid gets it off, limpets too. A rock has to hit the drone itself, hard; the drone is destroyed and takes the whole blow, so the ship loses no crew.
- A solar flare or a jet disables or throws a ship, but never takes crew itself. Leeches drain through shields.
- Beams hit shots and drones too, and destroy them unless they take several hits (`hitPoints`). Only a piercing beam goes on through them.
- A ship's score follows its measured win rate, not a feeling.

## Campaign and missions

- A signature changes how its ship plays, and never makes the ship's special pointless.
- What a place on the map gives stays hidden until it is visited. A quest pays more than a single encounter.
- A goal that two sides contest, each with a fleet of its own (tug of war, convoy), belongs in the two-team melee (`src/goals.ts`), not among the
  missions against the computer (`src/missions.ts`).

## Sound

- Events come several times a second: a shot must be recognisable in its first 125 ms, an ability in about 250 ms. A longer, lighter finish is fine.
- A shot that runs out without hitting anything or going off is silent.
