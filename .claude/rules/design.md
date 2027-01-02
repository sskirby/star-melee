---
paths:
  - "config/**"
  - "src/config/abilities/**"
  - "src/config/sound-recipe.ts"
  - "src/config/campaign-rules.ts"
  - "src/config/mission-rules.ts"
  - "src/sim/**"
  - "src/ai/**"
  - "src/sound/**"
  - "src/fight-setup/**"
  - "src/campaign/**"
  - "src/gauntlet/**"
  - "src/melee/**"
  - "src/match/modes/**"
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
- A goal that two sides contest, each with a fleet of its own (tug of war, convoy), belongs in the two-team melee (`src/melee/goals.ts`), not among the
  missions against the computer (`src/fight-setup/missions.ts`).

## Sound

- Events come several times a second: a shot must be recognisable in its first 125 ms, an ability in about 250 ms. A longer, lighter finish is fine.
- A shot that runs out without hitting anything or going off is silent.
- The menu, the map and the fights each have music written for them, not one piece that is sped up. It never makes the game start any later.
