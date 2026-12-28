---
paths:
  - "config/**"
  - "src/abilities/**"
  - "src/sim/**"
  - "src/sim.ts"
  - "src/ai/**"
  - "src/audio.ts"
  - "src/campaign*"
  - "src/gauntlet.ts"
  - "src/goals.ts"
  - "src/missions.ts"
  - "src/quests.ts"
---

# How the game should play and sound

The owner's standing choices. Something new keeps to them; if it can't, ask first. How it should look is in `drawing.md`, screens in `ui.md`.

## Fights

- No ability has a cooldown: energy and how fast it comes back are the only limits, besides the shared repeat rates in `game.json` (`combat`).
- An ability that lasts a while (a shield, a cloak) is never renewed early. A held key fires it again once it has ended.
- Crew drones can be shot down, and can dock again to bring their crew back.
- A solar flare or a jet disables or throws a ship, but never takes crew itself. Leeches drain through shields.
- Beams destroy the shots and drones they touch. Only a piercing beam goes on through them.
- A ship's score follows its measured win rate, not a feeling.

## Campaign and missions

- A signature changes how its ship plays, and never makes the ship's special pointless.
- What a place on the map gives stays hidden until it is visited. A quest pays more than a single encounter.
- A mission with two fleets of ships belongs in the two-team melee, not among the missions against the computer.

## Sound

- Events come several times a second: a shot must be recognisable in its first 125 ms, an ability in about 250 ms. A longer, lighter finish is fine.
- A shot that runs out without hitting anything or going off is silent.
