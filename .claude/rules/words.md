---
paths:
  - "src/**"
  - "unit/src/**"
---

# One word, one meaning

Within an area a word means one thing, and a thing has one word, in names and in comments. It is the same word in the code, on the screen and in saved data.
Never tell two concepts apart by two words that mean the same (a "battle" beside a "fight"): nobody can remember which is which. Say what differs ("final fight"). Another area may use the word for something else, where the context leaves no doubt
(to draw is to put on the screen in `src/render/`). A new word for something that has one is a fault, and so is an old word with a second meaning. When you settle on one, add it here.
`mise run lint` finds the words that were given up, if they hardly ever mean something else: add such a word to `RETIRED` in `tools/lint/retired-words.ts` too.

Words that stay as they are, also where the lists say otherwise: fields of `config/`, as players' tweaks name them (`everyShot`, `piercesRocks`), what copies such a field, the kinds of
events that the config is looked up by (`explosion.shot`), and what pilots written by others see (`pilots/PILOTS.md`).
Only the owner decides to rename one all the same, as with what is now a teleport: that takes a migration (`src/config/migrations.ts`).

## Everywhere

| Write | For | Not |
|---|---|---|
| fight | From the first step to the result | battle, or match, which can be several fights |
| match | What players start and get the result of (`MatchFlow`, `MatchUsage`, and what a browser knows of one online: `OnlineMatch`): a whole run of the gauntlet, with all its fights, or in any other mode one fight. A campaign isn't one: each of its fights is | fight, which is what goes on in the arena |
| side | Who fights together (`Side`, `src/sim/world/sides.ts`). Against what the game sends they are `OURS` and `THEIRS`, in a melee the `BLUE_TEAM` and the `ORANGE_TEAM`, and nobody's is `NO_SIDE` | a bare 0, 1 or -1 |
| roll | To pick by chance (`rollByWeight`, `rollTeam`) | draw, which puts something on the screen. (One use of chance is a draw, as a noun: `modDraws`, `drawAttempts`) |
| gamble | The ability that does one of several things by chance (the Chance Engine), its event and its sound | improbability, but in the campaign's "Improbable cargo" |
| vanish, asteroid, refill | What a gamble can do: the enemy's projectiles are gone, a big asteroid comes at the enemy, the battery is full again | petunias, whale, tea |
| subverter, sheathed, claw, psychic | The ability that subverts, the beam in a thick sheath, what the Grabber Claw throws, the Storm Herald's arcs and storm | effector, phaser, klaw, psionic: other universes' names |

## The simulation (`src/sim/`)

| Write | For | Not |
|---|---|---|
| asteroid | What drifts and breaks | rock |
| projectile | What a weapon fires and is then in the world | shot, which is the act of firing ("its own shot", "shot down", "bank shot") |
| thing | Anything in the world (`thingCount`) | body |
| body | Anything round that collides (`Body`) | |
| solid body | The central body or a singularity: what stops ships and projectiles. An asteroid isn't one. "The body" alone is fine where only the central body can be meant | body, for either of the two |
| zone | A round area that lingers (`Zone`): a storm, a flak cloud, fire, a tear, the way back from a teleport. A light wall isn't one | field, for a zone. (There are an asteroid field, a mine field, a mirage field, and the directory for zones, walls and singularities) |
| wreck | A ship that is lost, or that is towed | hulk |
| task | What a fight is about besides beating the others (`Task`): a convoy, a wreck, a ship to protect, a time to hold out | mission, which is a fight that is picked or met, with or without a task |
| enemy | Whoever is on another side | foe |
| salvo | Several volleys by one press | burst, round |
| burst | What a projectile does that comes apart: into shards or a flak cloud | |
| destroy | To end a drone, a limpet or a projectile. A drone that is destroyed explodes | kill, drop |
| fizzle | To go out without exploding (`fizzleDrone`, the event `fizzle`) | end, for a drone |
| run out | For its time to be up | spend, for a drone |
| subvert | To take over an enemy's projectiles and drones | turn |
| half width | How wide a beam is to each side | reach, which is how far it gets |
| teleport | To be suddenly somewhere else, whoever does it, and however (`TELEPORT_WARNING`, the event `teleport`). An ability of type `blink` is one to straight ahead, at once | jump, fold, blink. (The ark's jump, a protected ship's jump drive, and lightning that jumps on are something else) |
| spool | What a teleport drive does before it goes, for `spoolTime` seconds | |
| way back | The zone where a ship that teleported may go back to (`wayBack`) | fold |
| held | Of a key that is down, and of what goes on while it is: a held beam | For a fight: **decided** (`World.decided`). For an asteroid or power-up on a claw: **carried** |

What players read about a ship may say jump or fold, for flavour.

## Online play (`src/online/`, and what the other directories say of it)

| Write | For | Not |
|---|---|---|
| ruleset | What is played by, with the tweaks in it and whose it is (`Ruleset`, `src/match/ruleset.ts`): `game.ruleset`. `config` is all of the files, a player's own sound and connection too | |
| player | Who plays, by number (`PlayerNumber`, `src/config/players.ts`): `PLAYER_1`, `PLAYER_2`. Which ship of a fight is a `ShipNumber` (`src/sim/world/seats.ts`), though what is saved and sent calls it `player` too (`Ship.player`) | a bare 0 or 1 |
| host, guest, spectator | Who opened the room, who came to play in it, and who only watches: `isHost`, `isGuest`, `watching`. Nobody at all is `NO_PLAYER` | `me === 0` |
| peer | Whoever is at the other end of a connection, as this page knows them: the guest and every spectator for the host, the host for them (`Peer`, `src/online/peer.ts`). Not their connection, which is a `Channel`. (In `net.ts` a `Peer` is PeerJS's: this browser, as the matchmaking server knows it) | |
| flyers | Who flies in the fight on screen, ship by ship, with what they are called and what they picked (`Flyers`, `src/match/flyers.ts`): `game.flyers`. Not "crew", who are the people aboard a ship | |
| away | Their page is out of sight, or they look elsewhere | |
| lost | They are no longer connected, whatever the reason: they may come back, or have quit | absent, gone |
| quit | Lost for good: they left, or were put out of the room (`hasQuit`, `whyQuit`). Players read "left" | left, in names |
| covered | The computer flies for them meanwhile | lost, gone |
| stranded | What a player is whose other side is lost or has quit, with the fight or its result still on screen | parted |
| kept | Of a seat that waits for a guest who is lost (`KeptSeat`), and of a run that waits for its player's name (`KeptRuns`) | held |

What the matchmaking server is (`BrokerState`), and the names under which events are counted (`online/held`, `online/dropped`), keep their words.

## The campaign (`src/campaign/`)

| Write | For | Not |
|---|---|---|
| ours | Of a place that the player has taken (`place.ours`) | held, but in what players read |

## Tweaks (`src/config/`, `src/editor/`)

| Write | For | Not |
|---|---|---|
| conflict | What the player and a file they import both changed, each to something else | clash |
| version | What one side makes of it (`Versions`) | |
| waiting | Of an import whose conflicts are not settled yet (`WaitingImport`) | |

## Drawing (`src/render/`)

| Write | For | Not |
|---|---|---|
| scene | A three.js `Scene` | A staged fight, which is a scenario |
| draw | To put on the screen, or a function that does | To move the picture on (`withWorldAt`), or settings (`quality`) |
