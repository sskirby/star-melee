---
paths:
  - "src/**"
  - "unit/src/**"
---

# One word, one meaning

Within an area a word means one thing, and a thing has one word, in names and in comments. It is the same word in the code, on the screen and in saved data.
Never tell two concepts apart by two words that mean the same (a "battle" beside a "fight"): nobody can remember which is which. Say what differs ("final fight"). Another area may use the word for something else, where the context leaves no doubt
(to draw is to put on the screen in `src/render/`). A new word for something that has one is a fault, and so is an old word with a second meaning. When you settle on one, add it here.
`mise run lint` finds the words that were given up, if they hardly ever mean something else: add such a word to `RETIRED` in `tools/retired-words.ts` too.

Words that stay as they are, also where the lists say otherwise: fields of `config/`, as players' tweaks name them (`everyShot`, `piercesRocks`), what copies such a field, the kinds of
events that the config is looked up by (`explosion.shot`), and what pilots written by others see (`pilots/PILOTS.md`).

## Everywhere

| Write | For | Not |
|---|---|---|
| fight | From the first step to the result | battle |
| roll | To pick by chance (`rollByWeight`, `rollTeam`) | draw, which puts something on the screen. (One use of chance is a draw, as a noun: `modDraws`, `drawAttempts`) |

## The simulation (`src/sim/`)

| Write | For | Not |
|---|---|---|
| asteroid | What drifts and breaks | rock |
| projectile | What a weapon fires and is then in the world | shot, which is the act of firing ("its own shot", "shot down", "bank shot") |
| thing | Anything in the world (`thingCount`) | body |
| body | Anything round that collides (`Body`) | |
| solid body | The central body or a singularity: what stops ships and projectiles. An asteroid isn't one. "The body" alone is fine where only the central body can be meant | body, for either of the two |
| zone | A round area that lingers (`Zone`): a storm, a flak cloud, fire, a tear, a fold. A light wall isn't one | field, for a zone. (There are an asteroid field, a mine field, a holo-field, and the directory for zones, walls and singularities) |
| wreck | A ship that is lost, or that is towed | hulk |
| task | What a fight is about besides beating the others (`Task`): a convoy, a wreck, a ship to protect, a time to hold out | mission, which is a fight that is picked or met, with or without a task |
| enemy | Whoever is on another side | foe |
| fight | From the first step to the result | match, which can be several |
| salvo | Several volleys by one press | burst, round |
| burst | What a projectile does that comes apart: into shards or a flak cloud | |
| destroy | To end a drone, a limpet or a projectile. A drone that is destroyed explodes | kill, drop |
| fizzle | To go out without exploding (`fizzleDrone`, the event `fizzle`) | end, for a drone |
| run out | For its time to be up | spend, for a drone |
| subvert | To take over an enemy's projectiles and drones | turn |
| half width | How wide a beam is to each side | reach, which is how far it gets |

## Drawing (`src/render/`)

| Write | For | Not |
|---|---|---|
| scene | A three.js `Scene` | A staged fight, which is a scenario |
| draw | To put on the screen, or a function that does | To move the picture on (`withWorldAt`), or settings (`quality`) |
