# Config reference

<!-- Generated from src/config/ship-fields.ts, src/config/abilities/ and src/config/config-fields/ by `mise run docs`. Edit those, not this file. -->

What every field in `config/` does. The in-game tweaks editor (opened from the settings) shows these notes for the field under the cursor.
In a field's name, `[]` stands for any item of a list and `*` for any key.

- [Ship fields](#ship-fields) and [abilities](#abilities): `config/ships/<id>.json`
- [`config/game.json`](#configgamejson)
- [`config/controls.json`](#configcontrolsjson)
- [`config/sound.json`](#configsoundjson)
- [`config/net.json`](#confignetjson)
- [`config/teams.json`](#configteamsjson)
- [`config/gauntlet.json`](#configgauntletjson)
- [`config/campaign.json`](#configcampaignjson)
- [`config/missions.json`](#configmissionsjson)
- [`config/ships/index.json`](#configshipsindexjson)

## Ship fields

One ship: how it flies, fights and looks. Any field it leaves out takes its default, but for id and name. Each ship is one file, `config/ships/<id>.json`.

| Field | What it does |
|---|---|
| `id` | The ship's id: lowercase letters, digits, _ and -. Must match the file name and its entry in config/ships/index.json. |
| `name` | The name shown in the picker and on the HUD. |
| `role` | A few words on how it fights (shown on the stat card). |
| `description` | A sentence or two for the stat card. |
| `score` | Balance score: the teams of a melee fill a budget with these, so a stronger ship should cost more. |
| `crew` | Crew the ship starts with: its hit points. At 0 it explodes. |
| `crewMax` | Most crew it can hold (crew stealing and docking drones refill up to this). Defaults to crew. |
| `energy` | The battery: { max, regenPerSecond }. Abilities spend energy; it is the only thing limiting them. |
| `mass` | Mass, for collisions and for how hard kinetic shots and pulses shove it. |
| `radius` | Collision size. The model is scaled to it. |
| `thrust` | Acceleration under thrust, in units per second². It is more in the central body's slingshot zone. |
| `maxSpeed` | Top speed under thrust. Gravity (and thrust in the central body's slingshot zone) can take it faster. |
| `turnRate` | Turn rate, in degrees per second. |
| `model` | How it looks: { type (the hull; every one is in the model gallery, tools/model-gallery.html), color (hull), accent (trim and glowing details), engine (flames), windows (optional), scale }. |
| `ai` | Settings for the computer pilot: { preferredRange (the distance it tries to fight at), savesLongShots (optional) }. |
| `primary` | The first ability: { type, ... }. Its fields depend on its type. |
| `secondary` | The second (special) ability: { type, ... }. Its fields depend on its type. |
| `signature` | An improvement that only this ship can get, in the campaign and the gauntlet: something new that it can do. In the campaign it takes the room of 1. Leave it out for a ship without one. |
| `energy.max` | Battery size. |
| `energy.regenPerSecond` | Energy regained per second. |
| `model.type` | Which hull to build. The model gallery (the link above a ship file in the editor, or tools/model-gallery.html) shows every one by this name. |
| `model.color` | Hull colour (#hex). |
| `model.accent` | Trim and glowing details (#hex). |
| `model.engine` | Engine flames and glow (#hex). |
| `model.windows` | Lit window colour (#hex), optional. |
| `model.scale` | Extra size multiplier for the model only (not the collision size). |
| `ai.preferredRange` | The distance the computer pilot tries to fight at. |
| `ai.savesLongShots` | Whether the computer pilot fires the first ability from no further off once an upgrade has it reach further, as the energy is worth more when the fight gets close. Leave it out for a ship that gains by the longer shots. |
| `signature.name` | What it is called. |
| `signature.description` | What the player reads about it. |
| `signature.change` | What is different about the ship: the settings that change of its first ability (`primary`) or its special (`secondary`), or something new built into it (`gear`). The other settings stay as they are. `type` says which kind of ability they are for: if the ship's ability is of another type, or a setting doesn't go with it, the ship has no signature. `gear` is { maw: { crew, arc } }, a maw that eats an asteroid whole if it touches the front of the ship, within so many degrees (half to each side of the nose). That doesn't hurt or stop the ship, which gets back so many crew for each health the asteroid had left. |

## Abilities

A ship's `primary` and `secondary` are abilities, each with a `type`. Holding a key repeats an ability at a rate
every ship shares (`combat.repeatsPerSecond` for primaries and the slower `combat.secondaryRepeatsPerSecond` for
secondaries, in `config/game.json`), so energy is what limits it. An ability that lasts
a while (shield, buff, cloak, a grapple) can't be renewed while it is on; a held key fires it again once it runs out.

### `projectile`

Fires shots that fly on their own. Shots are energy bolts unless they have mass and gravity.

| Field | Default | What it does |
|---|---|---|
| `name` |  | The name shown on the ship's stat card. |
| `energyCost` | `1` | Energy each use takes. A use that would leave less than zero does nothing. |
| `color` | `"#ffffff"` | Main colour of its shots, beams and effects (#hex). |
| `sound` |  | Sound to play: a name from config/sound.json, or false for silence. Unset picks one from the ability type. |
| `damage` | `1` | Crew each shot kills on a hit. A shot with `explode` does only its blast's damage, unless a mine's `triggerRadius` sets it off. |
| `count` |  | Shots per use, fanned out over `spread` or side by side `spacing` apart. |
| `salvo` |  | Fires a burst: { count, interval (s), turn (°) }. One use fires `count` volleys, one after another, each wherever the nose points by then, whether or not the key is still held. With `turn`, the guns swivel that far to the left after each volley (to the right if negative), which draws a spiral, and start again from the front with the next use. All of them do the damage the first did, and last as long, even if the ship transforms or came out of a cloak. The next use waits for the burst to end; a cloak, a teleport, a beam that charges up or a shutdown ends it early. |
| `speed` | `500` | Launch speed, added to the ship's own velocity when inheritVelocity is on. |
| `lifetime` | `1` | Seconds a shot lasts before it fizzles (or bursts, explodes, opens its well or zone, or turns into flak). 0 = it lasts until something destroys it. |
| `homing` |  | Steers toward the enemy (or a decoy): { turnRate (°/s), acceleration, maxSpeed }. |
| `drift` |  | Steers toward the enemy (or a decoy) by pushing itself that way: { acceleration, maxSpeed }. The push never takes it past maxSpeed; a faster launch keeps its speed only while it already heads for the enemy. |
| `gravity` | `false` | The central body's and wells' gravity pulls the shot. |
| `pierces` |  | Passes through everything it hits, hitting each thing once. |
| `piercesRocks` |  | Passes through asteroids, hitting each once. |
| `bounces` |  | Ricochets off the central body, singularities and asteroids this many times. |
| `sides` |  | Fire the volley in each of these directions, in degrees off the nose: [90, -90] are broadsides, [180] fires backwards. |
| `burst` |  | Breaks into shards at the end of its life (or on release, with burstOnRelease): { count, damage, speed, lifetime }. |
| `well` |  | Opens a gravity well where it stops (or on release, with burstOnRelease): { strength, radius, duration (s), softening, coreRadius }. In its middle is a black hole of coreRadius, which ships, shots, beams, rocks and drones hit as they do the central body (none if left out: everything flies through). |
| `tether` |  | A claw on a chain, which goes out for `lifetime`, or until it catches something, and comes back: { duration (s), reelSpeed, minLength, returnSpeed, spin: { turns, radius, degPerSecond }, crushEnergy }. An enemy ship it catches on either way it holds for `duration`, reeled in at reelSpeed to minLength. Rocks come home with it, are whirled round the ship by `spin`, and then crushed at the hull for crushEnergy each. Pressing the key again during the spins lets them fly. A power-up it brings to the ship. Enemy shots and drones it touches it destroys. It comes back at returnSpeed (as fast as it went out, if left out). |
| `status` |  | A status effect on enemy ships it hits: { kind, duration (s) }. kind "invert" swaps their left and right, "scramble" their two abilities too, "freeze" stops them turning, "shutdown" cuts all their controls. |
| `flak` |  | Bursts into a cloud of shrapnel at the end of its life, or as soon as it touches something: { radius, damage, duration (s), shellScale }. shellScale draws the shell at that share of the shot's `radius` (1 if left out); what it hits doesn't change. The cloud hangs where it burst for `duration` seconds, hits each enemy ship, drone or rock that touches it once for `damage`, and shreds the enemy shots that fly into it. |
| `corrode` |  | Keeps eating the hull after a hit: { damage, ticks, interval (s) }. |
| `explode` |  | Blows up on contact, or at the end of its life: { radius, damage, push, hurtsOwner, proximity, chain: { radiusPerSize } }. With proximity, also when an enemy ship, drone or platform comes this close, but with hurtsOwner not while its owner is in the blast. With chain, every rock, drone, ship and solid shot (with mass and gravity, `shootable`, `returns` or an ordinary bomb) that the blast destroys blows up in turn with the same blast, a rock's being its size times radiusPerSize if that is bigger. One shot hurts each ship once, however many of them reach it. |
| `spawnAt` |  | "enemy" beams the shot in right beside the enemy (if it is within `range`), drifting with it. |
| `zone` |  | Leaves a damaging field where it stops (or on release, with burstOnRelease): { radius, damagePerSecond, duration (s) }. |
| `orbit` |  | Circles the ship until an enemy (or its decoy, while it has one out) comes close, then homes in: { radius, degPerSecond, strikeRange, strikeTime (s) }. It homes in for strikeTime, or for what is left of its `lifetime` since it was thrown if that is less, or if strikeTime is 0 or left out. One that an enemy turns round (`subvert`) has at least half its lifetime left again, whatever strikeTime is. |
| `returns` |  | Flies back after `after` seconds (or a hit) and refunds energy when caught: { after, refund, turnRate }. |
| `holdCharge` |  | Charges while the key is held and fires on release, damage and size scaled by charge: { maxTime (s), drainPerSecond, maxMultiplier }. |
| `inheritVelocity` | `true` | Shots start with the ship's velocity added to their own. |
| `inheritFraction` |  | With inheritVelocity, how much of the ship's velocity: 1 = all of it, 0.8 = 80%. |
| `radius` | `3` | Size of each shot, for hits and drawing. |
| `mass` | `0` | Mass of each shot: how hard it shoves what it hits, and the recoil it gives. |
| `look` | `"bolt"` | How the shot is drawn: bolt, slug, shell, missile, crystal, mine, claw, spit, plasma, singularity, shard, knife, needle, disc, caustic, bomb, nova, storm, disruptor or flame. |
| `spread` |  | Degrees the shots of one volley fan out over (360 fires a ring). |
| `spacing` |  | With count > 1 and no spread, how far apart the side-by-side shots fly. |
| `jitter` |  | Random aim error, in degrees either way. |
| `recoil` |  | 1 = the shots' momentum pushes the ship back (needs mass). |
| `muzzles` |  | Where shots leave the ship, as [{ x, y }] in ship units (x forward, y left). Default: the nose. |
| `alternateMuzzles` |  | Fire from one muzzle at a time, in turn. |
| `flakAtHome` |  | With spawnAt "enemy" and no enemy in range: a new press sets the shot off beside the ship instead, which destroys the enemy shots and drones within this distance of its hull, but not the drones on it. Left out, it does nothing then. |
| `aimsItself` |  | The shots leave the ship toward the nearest enemy (or its decoy), whichever way the nose points. Straight ahead if there is none to see. |
| `spawnOffset` |  | With spawnAt "enemy": how far outside the enemy's hull the shot appears. |
| `range` |  | With spawnAt "enemy": how close the enemy must be. |
| `shootable` |  | Enemy shots can shoot it down, and are used up doing it unless they pierce, are flak, come back, or go off by a fuse or a trigger. Solar flares and ion jets burn it up, whoever's it is. (Beams hit every shot, with or without this.) |
| `hitPoints` |  | How many hits it takes to shoot it down (1 if left out), by shots or beams. A held beam or a cloud of flak hits it many times a second. What destroys all shots alike still does at once: a blast, a claw, a pulse, a solar flare or an ion jet. |
| `stoppedByShots` |  | Enemy shots can shoot it down, as with `shootable`, but solar flares and ion jets don't burn it up. |
| `destroysProjectiles` |  | Destroys the enemy shots it touches (flak). |
| `triggerRadius` |  | A mine: goes off when an enemy comes this close or an asteroid hits it, hurting every enemy within this distance, and that asteroid. |
| `maxActive` |  | Most of these shots the ship can have out at once. A volley fires only as many as there is room for, at full price, and none when all are out. 0 for no limit. Shots it stole from an enemy don't count, and stolen ones it turns back can take it past the limit. |
| `burstOnRelease` |  | With burst, well or zone: one shot per press, which flies on while the key is held (for its `lifetime` at most). Letting go bursts it, or opens its well or zone, where it is. Letting go does nothing with holdCharge, explode or flak. |
| `fuse` |  | With explode: goes off only at the end of its life, not on contact. |

### `beam`

An instant beam along the ship's nose that hits the first thing in its way (or everything, if it pierces). An enemy shot or drone that it hits is destroyed.

| Field | Default | What it does |
|---|---|---|
| `name` |  | The name shown on the ship's stat card. |
| `energyCost` | `2` | Energy each use takes. A use that would leave less than zero does nothing. |
| `color` | `"#ffffff"` | Main colour of its shots, beams and effects (#hex). |
| `sound` |  | Sound to play: a name from config/sound.json, or false for silence. Unset picks one from the ability type. |
| `damage` | `1` | Crew it kills on a hit. |
| `range` | `250` | How far it reaches. |
| `chargeTime` | `0` | Seconds it charges after the key press before it fires. |
| `firesOnRelease` | `false` | Charges (for chargeTime) only while the key is held. Letting go fires it, or, before chargeTime is up, fires nothing. The energy goes evenly over the charge, so a short one costs little and holding a charged one nothing (but see glowCost); with too little left the charge is lost. The other ability can be used meanwhile. |
| `glowRadius` | `0` | With chargeTime: the glow at the nose destroys every enemy shot and drone that touches it. It grows to this radius as the beam charges. 0 = only a light. |
| `glowCost` | `0` | With glowRadius: energy the glow takes to destroy a shot, for each crew that its hit would have cost (corrosion included), or a drone, for each of its crew (a swarmer: for its damage). A shot that does no damage of its own, such as one that only opens a harmful cloud, counts as 1 crew, and one that takes several hits to shoot down costs this for each. Bombs and flak shells go off in the glow and cost nothing, and a ship behind a shield pays nothing. What there isn't the energy for gets through. With firesOnRelease, the glow of a beam that still charges can use up energy that the rest of the charge needs, and the charge is lost. 0 = free. |
| `sweepArc` | `0` | Degrees the beam sweeps across over sweepTime, hitting each target once. 0 = a straight shot. |
| `pierces` | `false` | Goes through everything in its path instead of stopping at the first hit. |
| `crewStolen` | `0` | Crew the ship gains for each hit on an enemy ship (up to its maximum), unless a shield or invulnerability stops it. |
| `energyDrain` | `0` | Energy the target ship loses on a hit, unless a shield or invulnerability stops it. |
| `autoAim` |  | Fires at the nearest enemy shot, drone or ship in range, whichever way the ship faces. |
| `everyShot` |  | With autoAim: fires a beam at every enemy shot in range at once, each for that shot alone, all for one energyCost. With no shots in range it fires one beam, at a drone or ship. |
| `everyAsteroid` |  | With autoAim: also fires a beam at every asteroid in range, for the same energyCost, on top of whatever else it fires at. |
| `status` |  | A status effect on enemy ships it hits: { kind, duration (s) }. kind "invert" swaps their left and right, "scramble" their two abilities too, "freeze" stops them turning, "shutdown" cuts all their controls. |
| `chain` |  | Arcs on from the first thing it hits, whatever that is, to the nearest other target, and on from there: { jumps, range, rangeFactor }. range is how far the first arc leaps, from hull to hull; each one after it leaps rangeFactor times as far as the one before (0.5 halves it; unset, all leap as far). |
| `duration` | `0.1` | Seconds the beam stays on screen (it hits only once). |
| `width` | `3` | How thick the beam is drawn. Most beams hit only along their centre line; a "tendril" look hits anything its whole writhing band touches, which is much wider. |
| `sweepTime` | `0.5` | With sweepArc: seconds the sweep takes. |
| `scalesWithEnergy` | `false` | Pours the whole battery in: damage × (energy spent / energyCost). |
| `look` |  | How it is drawn: laser (default), sheathed, pulsar, ion, frost, helix, gauss, tracer, lightning, tendril or slice. |

### `channel`

Works while the key is held, draining energy every second, and cuts out when the battery is empty until it has charged up a little (`combat.heldRestartSeconds` in `config/game.json`). It locks on to the enemy in range to pull it in (pullForce) and/or slow it (drag); with damagePerSecond it is a beam that burns whatever is in front, and with trackArc too it swings to stay on an enemy there; with trail it lays a light wall behind the ship. A ship with one in each slot works one at a time: the primary's, while both keys are held.

| Field | Default | What it does |
|---|---|---|
| `name` |  | The name shown on the ship's stat card. |
| `energyCost` | `0` | Energy each use takes. A use that would leave less than zero does nothing. |
| `color` | `"#9fe0ff"` | Main colour of its shots, beams and effects (#hex). |
| `sound` |  | Sound to play: a name from config/sound.json, or false for silence. Unset picks one from the ability type. |
| `drainPerSecond` | `5` | Energy it uses per second while held. |
| `range` | `350` | How far it reaches. |
| `damagePerSecond` | `0` | Makes it a held beam that burns whatever is in front of the ship, this much per second. |
| `trackArc` | `0` | With damagePerSecond: the beam swings to stay on the nearest enemy ship or decoy (or else drone) in range within this many degrees at the front of the ship, half to each side of the nose. Something in between still stops it. 0 = always straight ahead. |
| `pullForce` | `8000` | How hard it pulls the locked-on enemy toward the ship. |
| `drag` | `0` | How much of the locked-on enemy's speed it bleeds off. |
| `trail` |  | Lays a light wall behind the ship instead: { duration (s), damage, spacing }. |
| `width` | `4` | How thick it is drawn. |
| `look` |  | How it is drawn: tractor, web, projector or sheathed. |

### `shield`

A bubble that stops all damage for a while. Holding the key raises it again once it runs out.

| Field | Default | What it does |
|---|---|---|
| `name` |  | The name shown on the ship's stat card. |
| `energyCost` | `6` | Energy each use takes. A use that would leave less than zero does nothing. |
| `color` | `"#88bbff"` | Main colour of its shots, beams and effects (#hex). |
| `sound` |  | Sound to play: a name from config/sound.json, or false for silence. Unset picks one from the ability type. |
| `duration` | `1.5` | Seconds it lasts. |

### `blink`

Teleports the ship straight ahead in an instant.

| Field | Default | What it does |
|---|---|---|
| `name` |  | The name shown on the ship's stat card. |
| `energyCost` | `6` | Energy each use takes. A use that would leave less than zero does nothing. |
| `color` | `"#ffffff"` | Main colour of its shots, beams and effects (#hex). |
| `sound` |  | Sound to play: a name from config/sound.json, or false for silence. Unset picks one from the ability type. |
| `distance` | `300` | How far it teleports. |
| `invulnerableTime` | `0` | Seconds the ship can't be hurt after it lands. |
| `pathDamage` | `0` | Makes it a dive: everything the ship passes through on the way takes this much, and enemy shots in the way are destroyed. |

### `teleport`

Spools up a teleport drive, then teleports.

| Field | Default | What it does |
|---|---|---|
| `name` |  | The name shown on the ship's stat card. |
| `energyCost` | `10` | Energy each use takes. A use that would leave less than zero does nothing. |
| `color` | `"#ffffff"` | Main colour of its shots, beams and effects (#hex). |
| `sound` |  | Sound to play: a name from config/sound.json, or false for silence. Unset picks one from the ability type. |
| `spoolTime` | `0.5` | Seconds between the key press and the teleport. The ship can't use abilities meanwhile. |
| `destination` | `"random"` | "random" (somewhere at least minDistanceFromEnemy from the enemy) or "behindEnemy". Either way the ship keeps its own velocity and facing. "behindEnemy" lands as "random" does if the spot is too near the central body. While the enemy is cloaked, both land anywhere. |
| `minDistanceFromEnemy` | `500` | How far from the enemy a random landing is at least, unless the enemy is cloaked. |
| `wayBack` | `0` | For this long after a teleport, pressing the key again spools the drive up once more and teleports back to where the ship came from, for no energy. 0: it can't. |
| `behindDistance` | `220` | With destination "behindEnemy": how far behind the enemy it lands. |

### `rewind`

Puts the ship back where it was a few seconds ago: place, speed and heading.

| Field | Default | What it does |
|---|---|---|
| `name` |  | The name shown on the ship's stat card. |
| `energyCost` | `10` | Energy each use takes. A use that would leave less than zero does nothing. |
| `color` | `"#ffffff"` | Main colour of its shots, beams and effects (#hex). |
| `sound` |  | Sound to play: a name from config/sound.json, or false for silence. Unset picks one from the ability type. |
| `seconds` | `3` | How far back in time it goes. |
| `invulnerableTime` | `0` | Seconds the ship can't be hurt afterwards. |

### `summon`

Launches drones. A "fighter" circles the enemy and shoots, a "leech" latches on and drains energy, a "swarmer" rams and bursts, a "boarder" latches on and kills crew, a "limpet" clamps on to the hull until a flare, an ion jet or an asteroid takes it off, and weighs the ship down, a "decoy" looks like the ship, and homing shots, mines that chase and drones go for it instead of that ship while it lasts. Drones can be shot down, die on the central body and bounce off asteroids. An asteroid that hits one on a hull hard destroys it, and that ship isn't hurt.

| Field | Default | What it does |
|---|---|---|
| `name` |  | The name shown on the ship's stat card. |
| `energyCost` | `10` | Energy each use takes. A use that would leave less than zero does nothing. |
| `color` | `"#ffd27a"` | Main colour of its shots, beams and effects (#hex). |
| `sound` |  | Sound to play: a name from config/sound.json, or false for silence. Unset picks one from the ability type. |
| `drone` | `"fighter"` | Which drone: fighter, leech, swarmer, boarder, limpet or decoy. |
| `count` | `1` | Drones per launch. |
| `maxActive` | `4` | Most drones out at once. A launch sends only as many as there is room for, at full price, and none when all are out. 0 for no limit. Drones it stole from an enemy don't count, and stolen ones it turns back can take it past the limit. |
| `droneCrew` | `2` | Crew on each drone: the damage it takes to destroy. (A beam destroys it at a touch, whatever its crew. No ship can hit one that has latched on to a hull.) |
| `damage` | `1` | A fighter's shot damage, or a swarmer's ramming damage. |
| `droneLifetime` | `15` | Seconds a drone lasts. (A leech or limpet on a hull stays on past it.) |
| `crewFromShip` | `false` | The drones' crew comes off the ship, and comes back if a drone docks again. The ship won't launch its last hands. |
| `crewPerSecond` | `1` | Boarders: crew killed per second while latched on. |
| `captives` | `false` | Boarders: they carry off the crew they would kill, who join their ship's crew when the drone docks, as far as it has room. Shoot the drone down on its way home, and they are lost. |
| `limpet` |  | Limpets: what each one on a hull does to the ship, until a flare or an ion jet burns it off or an asteroid hits it: { turnMultiplier, thrustMultiplier, maxSpeedMultiplier, most }. They multiply, up to `most` on one ship; any more fall off. A shield keeps them off. |
| `recall` | `false` | Fighters: with no more to launch, the key calls those that are out back to circle the ship, where they shoot down missiles and drones that come near, and sends them at the enemy again. That costs no energy. |
| `droneRadius` | `7` | Size of each drone. |
| `speed` | `260` | Drone flying speed (a decoy's launch speed). |
| `turnRate` | `180` | Drone turn rate, in degrees per second. |
| `sides` |  | Where drones leave the ship, and the way they set off, in degrees anticlockwise from the nose: [90, -90] is left and right, [180] the back. They take turns. Without it they leave beside the nose, straight ahead. (A decoy always flies off ahead.) |
| `fireCooldown` | `0.7` | Fighters: seconds between shots. |
| `drainPerSecond` | `4` | Leeches: energy drained per second while latched on, even through a shield. |
| `drainTotal` | `24` | Leeches: energy each one drains once it has latched on, before it lets go. It stays on until it has, past its lifetime too, so it waits for an empty battery to fill. |
| `boardTime` | `4` | Boarders: most seconds they stay latched on. They leave sooner if the ship blows up or their lifetime ends. |

### `buff`

Changes the ship for a while. Pressing again does not renew it early; holding the key starts it again once it runs out.

| Field | Default | What it does |
|---|---|---|
| `name` |  | The name shown on the ship's stat card. |
| `energyCost` | `5` | Energy each use takes. A use that would leave less than zero does nothing. |
| `color` | `"#ffffff"` | Main colour of its shots, beams and effects (#hex). |
| `sound` |  | Sound to play: a name from config/sound.json, or false for silence. Unset picks one from the ability type. |
| `duration` | `1.5` | Seconds it lasts. |
| `thrustMultiplier` | `1` | Multiplies the ship's thrust. |
| `maxSpeedMultiplier` | `1` | Multiplies the ship's top speed (under thrust). |
| `ramDamage` | `0` | The next hard collision with a ship deals this much; the rammer takes none, and the buff ends. |
| `evadeChance` | `0` | Chance (0 to 1) that each enemy shot or beam hit passes through harmlessly. |
| `kamikaze` | `0` | If a collision with an enemy ship destroys this one, that ship takes this much more damage. So too while the buff is off. |
| `ignoreGravity` | `false` | The central body's gravity doesn't pull the ship. |
| `zeroVelocity` | `false` | Stops the ship dead when it starts. |
| `turnMultiplier` | `1` | Multiplies the ship's turn rate. |
| `damageMultiplier` |  | Multiplies the damage of the ship's abilities. |

### `area`

A pulse around the ship that pushes things away. It can also wipe out enemy energy shots, put a status on enemy ships, or turn enemy shots and drones to its side.

| Field | Default | What it does |
|---|---|---|
| `name` |  | The name shown on the ship's stat card. |
| `energyCost` | `8` | Energy each use takes. A use that would leave less than zero does nothing. |
| `color` | `"#9fd0ff"` | Main colour of its shots, beams and effects (#hex). |
| `sound` |  | Sound to play: a name from config/sound.json, or false for silence. Unset picks one from the ability type. |
| `radius` | `160` | How far the pulse reaches. |
| `push` | `300` | How hard it shoves ships, drones, rocks and shots away. |
| `destroysEnergyProjectiles` | `false` | Wipes out enemy energy shots in range (not mass shots). |
| `subvert` | `false` | Turns enemy shots and drones in range to this ship's side, but no drone that has latched on to a hull. |
| `throwsKnives` | `false` | Every shot that circles the ship (`orbit`) breaks off at the enemy at once, however far away that is. |
| `status` |  | A status effect on enemy ships it hits: { kind, duration (s) }. kind "invert" swaps their left and right, "scramble" their two abilities too, "freeze" stops them turning, "shutdown" cuts all their controls. |
| `look` |  | How it is drawn: deflector, emp, glyphs or plain. Unset follows what it does. |

### `cloak`

Invisible until it attacks, gets hit, or runs out.

| Field | Default | What it does |
|---|---|---|
| `name` |  | The name shown on the ship's stat card. |
| `energyCost` | `6` | Energy each use takes. A use that would leave less than zero does nothing. |
| `color` | `"#88ffcc"` | Main colour of its shots, beams and effects (#hex). |
| `sound` |  | Sound to play: a name from config/sound.json, or false for silence. Unset picks one from the ability type. |
| `duration` | `6` | Seconds it lasts at most. |
| `firstShotMultiplier` | `1` | Damage multiplier for the attack that ends the cloak. |
| `beamsPass` | `false` | Beams, held ones too, go through the ship while it is cloaked. |

### `maneuver`

An instant turn, such as a 180° flip, or an instant reversal of course.

| Field | Default | What it does |
|---|---|---|
| `name` |  | The name shown on the ship's stat card. |
| `energyCost` | `2` | Energy each use takes. A use that would leave less than zero does nothing. |
| `color` | `"#ffffff"` | Main colour of its shots, beams and effects (#hex). |
| `sound` |  | Sound to play: a name from config/sound.json, or false for silence. Unset picks one from the ability type. |
| `rotate` | `180` | Degrees it turns the ship (counterclockwise). |
| `velocity` | `"keep"` | "keep" drifts on as before, "rotate" turns the velocity with the ship (a 180 reverses course), "reverse" flies back the way it came whatever the ship's turn (with a turn of 0 the nose stays put), "stop" stops dead. |
| `tear` |  | What it leaves where it was used: a tear in spacetime, { radius, duration, most, pace, color }. Enemy ships, shots and drones in it move at `pace` times their speed, for `duration` seconds. With `most` of them open, the oldest closes as another opens. Leave out for none. |

### `transform`

Flips between two modes on each press. The second mode multiplies thrust, top speed, turning, and the other ability's damage and how long its shots last.

| Field | Default | What it does |
|---|---|---|
| `name` |  | The name shown on the ship's stat card. |
| `energyCost` | `4` | Energy each use takes. A use that would leave less than zero does nothing. |
| `color` | `"#ffffff"` | Main colour of its shots, beams and effects (#hex). |
| `sound` |  | Sound to play: a name from config/sound.json, or false for silence. Unset picks one from the ability type. |
| `turnMultiplier` | `1` | Multiplies the ship's turn rate. |
| `thrustMultiplier` | `1` | Multiplies the ship's thrust. |
| `maxSpeedMultiplier` | `1` | Multiplies the ship's top speed (under thrust). |
| `damageMultiplier` | `1` | Multiplies the damage of the ship's abilities. |
| `lifetimeMultiplier` | `1` | Multiplies the `lifetime` of the shots the ship fires in the second mode, and so how far they fly. |
| `modes` | `["Fighter","Guardian"]` | The names of the two modes: [first, second]. |
| `sideShield` |  | A shield on the left and right sides of the ship in the second mode: { soaks, arc }. The two together soak up that much damage from what hits them, with whatever else a hit it soaks up whole would do, and are whole again each time the ship changes to that mode. `arc` is how far round the ship each goes, in degrees: 120 leaves 60 open at the nose and 60 at the tail. Blasts, lightning that leaps on to the ship, fire and crashes get round them. Leave out for none. |

### `gamble`

One random effect per use, picked by weight.

| Field | Default | What it does |
|---|---|---|
| `name` |  | The name shown on the ship's stat card. |
| `energyCost` | `10` | Energy each use takes. A use that would leave less than zero does nothing. |
| `color` | `"#ffffff"` | Main colour of its shots, beams and effects (#hex). |
| `sound` |  | Sound to play: a name from config/sound.json, or false for silence. Unset picks one from the ability type. |
| `effects` | `[{"kind":"swap","weight":1},{"kind":"refill","weight":1}]` | The effects it picks from, as [{ kind, weight }]: "swap" swaps places with the enemy, "vanish" makes every enemy shot vanish, "asteroid" sends a big asteroid at the enemy, "refill" refills energy, "spin" turns the enemy round and reverses its course, "teleport" teleports the ship away. The ones that need an enemy become "refill" while it is cloaked. |
| `asteroidRadius` | `40` | "asteroid": its radius. |
| `asteroidDistance` | `260` | "asteroid": how far ahead of the enemy it appears. |
| `teleportDistance` | `600` | "teleport": the least distance from the enemy it lands, unless the enemy is cloaked. |

## `config/game.json`

The rules of the fight and how the arena looks. Units: distance in arena units, time in seconds, angles in degrees.

| Field | What it does |
|---|---|
| `physics` | The simulation's step and its gravity. |
| `physics.timestep` | Seconds of game time per simulation step (0.008333 is 120 steps a second). Smaller is more precise and costs more. |
| `physics.gravitationalConstant` | Gravity's strength: the central body's pull is this times its mass, over the distance squared. |
| `physics.gravitySoftening` | Softens gravity close to the centre: the pull is worked out as if the distance were √(distance² + this²), so nothing gets an endless kick passing through the middle. |
| `physics.absoluteMaxSpeed` | Nothing moves faster than this, whatever gravity, thrust or the slingshot zone do, but for a claw on its chain and a shot whose own `speed` is higher, which goes no faster than that. |
| `arena` | The arena's size. It wraps around: fly off one edge and you come back on the opposite one. |
| `arena.width` | Arena width. |
| `arena.height` | Arena height. |
| `centralBody` | The planet, star or black hole in the middle: where it sits, how hard it pulls and hits, and the hazards a star or black hole throws. Each match rolls its type, look and size from variety (see there); radius and mass here are for a size of 1. |
| `centralBody.radius` | Its radius (variety multiplies it by centralBodyRadiusMultiplier). |
| `centralBody.mass` | Its mass, which sets how hard it pulls (variety scales it with the size and the type's densityMultiplier). |
| `centralBody.x` | Where its centre is, across. |
| `centralBody.y` | Where its centre is, up. |
| `centralBody.restitution` | How bouncy it is when a ship hits it (or the black hole of a singularity): 0 = dead stop, 1 = no speed lost. |
| `centralBody.damagePerSpeed` | Crew a ship loses per unit of speed it hits the central body, or a singularity, at. |
| `centralBody.minDamage` | The least crew a ship loses when it hits the central body, or a singularity, hard enough to hurt. |
| `centralBody.slingshot` | The dashed ring around the central body: inside it, a ship falls faster, and its engine is stronger and may push it past its own top speed, so a dive and a burn at the bottom flings it out. |
| `centralBody.slingshot.radiusMultiplier` | The zone's size, in central-body radii (1 or less = off; the ring is drawn for anything above 0). |
| `centralBody.slingshot.maxSpeedMultiplier` | How far past its top speed thrust may push a ship at the surface. It falls in a straight line to 1x (no boost) at the zone's edge, so the closer you dive, the faster you leave. |
| `centralBody.slingshot.thrustMultiplier` | How much stronger a ship's engine is at the surface, falling to 1x at the zone's edge in the same way. A dive is over in a second or two, so without this few ships get near the speed that maxSpeedMultiplier allows. |
| `centralBody.slingshot.fallMultiplier` | How much harder the central body pulls a ship that falls straight at it anywhere in the zone. The more sideways the ship moves, the less of this there is, and there is none on the way out, so a dive keeps the speed it gains. A ship that circles, even unevenly, gets none either (1 = plain gravity). |
| `centralBody.solarFlares` | What a star throws at ships. After a calm spell, a flare builds on the star's surface where everyone can see it, then erupts outward and disables any ship it catches. A shield or invulnerability keeps it out. It also burns up every drone it catches, on a hull or not, and every missile, mine or bomb that can be shot down (shootable). |
| `centralBody.solarFlares.interval` | Seconds of calm between one flare and the next warning: [min, max]. |
| `centralBody.solarFlares.warning` | Seconds a flare builds, as a growing glow and a faint wedge showing where it will go, before it erupts. The wedge fills outward as the time runs out. |
| `centralBody.solarFlares.spreadDegrees` | How wide the flare's wedge is, edge to edge. |
| `centralBody.solarFlares.reach` | How far from the star's centre the flare's front travels (never past the arena's nearer edges). |
| `centralBody.solarFlares.speed` | How fast the front rolls outward, units per second. |
| `centralBody.solarFlares.thickness` | How deep the front is: a ship, a drone or a shot that can be shot down inside this band behind it is caught. |
| `centralBody.solarFlares.disableSeconds` | Seconds a caught ship is disabled: no steering, thrust or weapons. |
| `centralBody.solarFlares.color` | The flare's colour (#hex). |
| `centralBody.ionJets` | What a black hole throws at ships: jets both ways along a slowly turning axis that push anything that falls in gravity (ships, asteroids, kinetic shots) outward. They also burn up every drone they touch, on a hull or not, and every missile, mine or bomb that can be shot down (shootable). |
| `centralBody.ionJets.interval` | Seconds of calm between one burst and the next warning: [min, max]. |
| `centralBody.ionJets.warning` | Seconds the jets glow along their axis, between faint bands showing where they will go, before they fire. The bands fill outward as the time runs out. |
| `centralBody.ionJets.duration` | Seconds the jets fire. |
| `centralBody.ionJets.width` | How wide each jet is. |
| `centralBody.ionJets.reach` | How far from the centre each jet reaches (never past the arena's nearer edges). |
| `centralBody.ionJets.push` | Push at the base of a jet, units per second per second. It falls in a straight line to nothing at the far end. |
| `centralBody.ionJets.precessionDegreesPerSecond` | How fast the jets' axis turns, degrees per second. |
| `centralBody.ionJets.color` | The jets' colour (#hex). |
| `centralBody.defensePlatforms` | Armed platforms that circle some planets and are nobody's. When a ship comes within range, the platform draws a line at it for a while, and then fires a heavy beam down it. Shots, beams and blasts wear it down. Stars, black holes, the campaign (which has platforms of its own) and the practice range have none. |
| `centralBody.defensePlatforms.perPlanet` | How many a planet has on average, times the hazard level's multiplier: 0.5 is one round every second planet, 1.5 is one or two round each. |
| `centralBody.defensePlatforms.radius` | How big one is. |
| `centralBody.defensePlatforms.hp` | How much damage it takes. |
| `centralBody.defensePlatforms.height` | How far above the surface they circle. |
| `centralBody.defensePlatforms.orbitSpeed` | Degrees a second that they go round. Below 0 is the other way. |
| `centralBody.defensePlatforms.turnRate` | Degrees a second that the gun turns to find a ship. |
| `centralBody.defensePlatforms.aimTurnRate` | Degrees a second that it still turns while it aims. The lower, the easier it is to fly out of the line. |
| `centralBody.defensePlatforms.aimSeconds` | How long it aims before it fires. |
| `centralBody.defensePlatforms.restSeconds` | How long it waits after a shot before it aims again. At the start of a match it waits as long; if a planet has several, only the last one does, and the others start earlier, one by one. |
| `centralBody.defensePlatforms.range` | How near a ship has to come before it takes aim, drawn as a ring. The beam reaches just as far, but from the muzzle, so a little past the ring. |
| `centralBody.defensePlatforms.damage` | Crew that the beam costs. |
| `centralBody.defensePlatforms.width` | How wide the beam is. |
| `centralBody.defensePlatforms.color` | Colour of the beam, the lights and the ring (#hex). |
| `centralBody.minefield` | A belt of mines that circles some planets and is nobody's. A mine blows up on any ship that comes close, and when it is shot or an asteroid hits it. Stars, black holes, the campaign (which has minefields of its own) and the practice range have none. |
| `centralBody.minefield.share` | Which part of the planets have one, times the hazard level's multiplier: 0.3 is three in ten, 1 is all of them. |
| `centralBody.minefield.count` | How many mines there are in it. None is laid where a ship starts. |
| `centralBody.minefield.radius` | How big one is. |
| `centralBody.minefield.hp` | How much damage it takes before it blows up. |
| `centralBody.minefield.height` | How far above the surface the belt begins. |
| `centralBody.minefield.width` | How wide the belt is from there. |
| `centralBody.minefield.orbitSpeed` | Degrees a second that they go round. Below 0 is the other way. |
| `centralBody.minefield.trigger` | How close a ship has to come to set one off, drawn as a ring. |
| `centralBody.minefield.fuseSeconds` | How long after that it blows up. |
| `centralBody.minefield.blast` | How far the blast reaches. It sets off other mines, too. |
| `centralBody.minefield.damage` | Crew that it costs each ship in the blast. An asteroid that hit it loses as many hit points. |
| `centralBody.minefield.color` | Colour of its lights (#hex). |
| `centralBody.change` | How the central body turns into another in a melee whose Rules panel says it changes whenever a ship is lost. |
| `centralBody.change.delaySeconds` | How long after the loss it starts. |
| `centralBody.change.seconds` | How long it takes. Its size and its pull go from the old one's to the new one's meanwhile, and it hurts no ship that touches it. |
| `asteroids` | The rocks: how many, how big, how tough, and how they are laid out. |
| `asteroids.count` | How many rocks a match starts with: a [min, max] range rolled per match ([n, n] for exactly n). |
| `asteroids.minRadius` | Smallest rock radius. |
| `asteroids.maxRadius` | Largest rock radius. |
| `asteroids.density` | A rock's mass is this times its radius squared: heavier rocks shove ships harder and hurt more. |
| `asteroids.hpPerRadius` | A rock's hit points per unit of radius, before healthMultiplier, so big rocks take more shooting. |
| `asteroids.healthMultiplier` | Multiplies every rock's hit points: 0.5 halves them, 2 doubles them. The result is rounded up to a whole number, and is at least 1. |
| `asteroids.splitMinRadius` | A destroyed rock at least this big breaks into fragments. |
| `asteroids.fragments` | How many smaller rocks a big one breaks into (0 = none). |
| `asteroids.respawnDelay` | Seconds before a destroyed rock comes back (with respawn on). |
| `asteroids.spawnMinDistanceFromCentralBody` | A shower's rocks start the match at least this far from the central body. |
| `asteroids.respawn` | Whether destroyed rocks come back, respawnDelay seconds later. |
| `asteroids.layout` | How they are laid out: belt, shower, or "random" to roll one of layouts per match by weight. |
| `asteroids.bend` | How they go over from a belt to a shower, or back, when the central body changes into one whose asteroids are laid out the other way. |
| `asteroids.bend.acceleration` | How hard a rock is steered at most (units per second, each second). Higher is quicker, and harder to dodge. |
| `asteroids.bend.waveSpeed` | How fast the change spreads out from the central body: a rock is steered once it has got there. |
| `asteroids.layouts` | The settings of each layout. |
| `asteroids.layouts.belt` | A ring round the central body, all orbiting the same way. Its reach stays 100 inside the arena's nearer edges and outside the biggest central body's slingshot ring; an arena with no room for one gets a shower. A ship whose start position the belt would cover starts just inside or outside it instead. |
| `asteroids.layouts.belt.weight` | How often "random" picks the belt, against the other layouts' weights. |
| `asteroids.layouts.belt.radius` | Distance of the ring's middle from the central body's centre: a [min, max] range rolled per match. |
| `asteroids.layouts.belt.width` | How wide the ring is. |
| `asteroids.layouts.belt.orbitalFraction` | Each rock's speed as a share of a circular orbit's there: [min, max]. Under 1 drifts inward, over 1 outward. |
| `asteroids.layouts.shower` | Rocks crossing the arena, all heading roughly the same way until the central body bends their course (the slower they are, the more). Rocks wrap round the edges like everything else; once one has, it shrinks away where no player can see it and a new one grows in at the upwind edge, out of sight where it can; shot rocks come back there too, following respawn and respawnDelay. |
| `asteroids.layouts.shower.weight` | How often "random" picks the shower, against the other layouts' weights. |
| `asteroids.layouts.shower.speed` | How fast the rocks fly: a [min, max] range. |
| `asteroids.layouts.shower.spread` | How far, in degrees, each rock's course may stray from the shower's heading, either way. |
| `variety` | Every match rolls a new look from its seed (online, both players get the same one): a central body type, its size and gravity, the asteroid colours and the sky. For the same kind, size and pull every match, leave one type in centralBodyTypes (or give the others weight 0) and set centralBodyRadiusMultiplier to [1, 1]; give that type one name and one palette for the same look too. |
| `variety.centralBodyRadiusMultiplier` | The central body's radius multiplier: a [min, max] range. |
| `variety.massExponent` | mass = centralBody.mass x radius multiplier ^ massExponent x the type's densityMultiplier. 3 keeps the same density at every size, so bigger bodies pull harder. |
| `variety.nebulaPalettes` | How many of render.nebulaPalettes each match's sky mixes, picked at random: up to 3, as a sky has three parts to colour (0 = 3 neighbours in the list). |
| `variety.centralBodyTypes` | The kinds of central body a match can roll. One is picked per match by weight. |
| `variety.centralBodyTypes[].type` | The type's name (and its look, when it has no look of its own). |
| `variety.centralBodyTypes[].kind` | planet (the default), star or blackHole. Stars fire centralBody.solarFlares, black holes centralBody.ionJets, and both are drawn their own way. |
| `variety.centralBodyTypes[].densityMultiplier` | Multiplies the mass (and so the density) at the same size: a denser body pulls harder without being bigger (default 1). The computer pilot keeps further from it too. |
| `variety.centralBodyTypes[].look` | Which texture generator draws a planet: terran, water, ice, magma or gas (default: the type's name). |
| `variety.centralBodyTypes[].weight` | How often this type comes up, against the others' weights (default 1). |
| `variety.centralBodyTypes[].names` | Names to pick from, for the jokes ({body}) (default: the type's name). |
| `variety.centralBodyTypes[].palettes` | Colour sets, one picked per match: [low, mid, high, accent] for a planet, and for a gas giant three more: [great spot, warm belts, cool belts] (default: a red spot, and belts of high and low), [deep, mid, bright, sunspot] for a star, and a black hole's accretion disc [hot, warm, cool, photon ring] (default: greys). |
| `variety.centralBodyTypes[].atmosphereColors` | Glow colours (#hex): the one at the same position as the picked palette is used (wrapping round; default white). |
| `variety.centralBodyTypes[].cloudColor` | Cloud colour (#hex, default white). |
| `variety.centralBodyTypes[].clouds` | How cloudy, 0 to 1 (default 0.75). |
| `variety.centralBodyTypes[].land` | Shifts the coastline of terran and water planets: higher is more land. |
| `variety.centralBodyTypes[].iceCaps` | Where polar ice starts on terran and water planets, as the sine of the latitude (1 = none). |
| `variety.centralBodyTypes[].glow` | How brightly a magma planet's lava glows. |
| `variety.centralBodyTypes[].rings` | How likely a planet is to have rings, 0 to 1 (default 0; looks only: ships and shots pass over them). |
| `variety.centralBodyTypes[].rotationSpeed` | How fast it spins, degrees per second (default 6; looks only). |
| `variety.centralBodyTypes[].asteroidColors` | Rock colours to pick one from per match (#hex, default grey). |
| `powerUps` | Something to fight over: every so often one power-up drifts in on an orbit close to the central body, about as far from one ship as from the other, and the first ship to touch it has it. |
| `powerUps.enabled` | false turns them off. |
| `powerUps.firstInterval` | Seconds from the start of a duel until the first one starts to arrive: [min, max]. |
| `powerUps.interval` | Seconds from when the last one was taken or left until the next starts to arrive: [min, max]. |
| `powerUps.arrivalSeconds` | Seconds it takes to arrive. Everyone can see it, and nobody can take it yet. |
| `powerUps.lifetime` | Seconds it then stays before it is gone. |
| `powerUps.radius` | Its size: a ship takes it by touching it. |
| `powerUps.orbitRadii` | How far from the central body's centre it orbits, in central-body radii: [min, max]. The nearer, the more dangerous to fetch. |
| `powerUps.orbitSpeedMultiplier` | How fast it circles, next to anything else in orbit there: 1 is as fast as gravity asks, 0.5 half as fast. The slower, the easier to catch. |
| `powerUps.pullRange` | How near a ship has to come, from hull to power-up, for the power-up to move toward it. If both ships are that near, it goes to the nearer. 0: it never does. |
| `powerUps.pullSpeed` | How fast it then moves toward the ship: this much as they touch, less the further off, down to nothing at pullRange. |
| `powerUps.kinds` | The kinds of power-up. One is picked at random each time. |
| `powerUps.kinds[].name` | Shown under the energy bar of a ship it is still working for. |
| `powerUps.kinds[].weight` | How often it comes up, next to the others. 0: never. |
| `powerUps.kinds[].color` | Its colour (#hex). |
| `powerUps.kinds[].crewShare` | Crew it gives, as a share of the ship's full crew: 0.25 = a quarter (at least 1, and never past crewMax). |
| `powerUps.kinds[].energyShare` | Energy it gives, as a share of a full battery: 1 fills it. |
| `powerUps.kinds[].shieldSeconds` | Seconds of shield it gives, which stops all damage. |
| `powerUps.kinds[].seconds` | How long the multipliers last. |
| `powerUps.kinds[].regenMultiplier` | Meanwhile the battery fills this many times as fast. |
| `powerUps.kinds[].thrustMultiplier` | Meanwhile multiplies the ship's thrust. |
| `powerUps.kinds[].maxSpeedMultiplier` | Meanwhile multiplies its top speed (under thrust). |
| `powerUps.kinds[].turnMultiplier` | Meanwhile multiplies its turn rate. |
| `powerUps.kinds[].damageMultiplier` | Meanwhile multiplies the damage of its shots and beams (not of its drones). |
| `hazardMultipliers` | The Hazards switch among the options of a duel or a melee on the menu (online, both players share one): each level's multiplier m on the arena's hazards for a match. Stars' and black holes' weights (variety.centralBodyTypes) and the asteroid count are multiplied by m; solar flares and ion jets come m times as often (their calm spell shrinks or grows to fit; the warning and the flare or jets themselves last as long as ever); a planet has m times as many defense platforms on average, and m times as many planets have a minefield; asteroids.respawnDelay is divided by m; and how far variety.centralBodyRadiusMultiplier reaches past 1x is multiplied by the square root of m (gravity grows with the cube of the size). At 1 a match is the config as written. |
| `hazardMultipliers.low` | The multiplier for low hazards. |
| `hazardMultipliers.normal` | The multiplier for normal hazards (1: the config as written). |
| `hazardMultipliers.high` | The multiplier for high hazards. |
| `customHazards` | What the words mean when each hazard is picked on its own (Custom, among the options of a duel or a melee on the menu). Whatever is left at Any, Maybe or Normal is as the rest of this file has it. |
| `customHazards.asteroidMultipliers` | How many times as many asteroids there are, which also come back that many times as fast. |
| `customHazards.asteroidMultipliers.few` | For Few. |
| `customHazards.asteroidMultipliers.many` | For Many. |
| `customHazards.asteroidMultipliers.packed` | For Packed. |
| `customHazards.flareMultipliers` | How many times as often solar flares and ion jets come. |
| `customHazards.flareMultipliers.rare` | For Rare. |
| `customHazards.flareMultipliers.often` | For Often. |
| `customHazards.powerUpMultiplier` | How many times as soon the next power-up comes, for Many. |
| `arenaRules` | The special rules behind Rules, among the options of a duel or a melee on the menu. The one that is picked goes for every ship. "Surprise me" draws one of them for each fight. |
| `arenaRules[].id` | What saved choices and online games call it. "surprise" is taken. |
| `arenaRules[].name` | What it is called. |
| `arenaRules[].text` | What it does, in a few words. |
| `arenaRules[].multiply` | What the stats of every ship are multiplied by. |
| `arenaRules[].multiply.*` | Multiplies this stat. |
| `collisions` | Bumps between ships, asteroids and drones. |
| `collisions.restitution` | How bouncy: 0 = dead stop, 1 = no speed lost. |
| `collisions.damagePerSpeed` | Ship against ship: crew lost = closing speed (how fast the two come together, along the line between their centres) x this, at least 1. |
| `collisions.minDamageSpeed` | Nothing is hurt when the closing speed is under this. |
| `collisions.asteroidDamagePerImpulse` | Ship against asteroid: crew lost (and rock hit points lost) = closing speed x reduced mass x this, where reduced mass = shipMass x rockMass / (shipMass + rockMass), so light ships and small rocks hurt less. Rounded, so a knock worth under half a crew does nothing. |
| `jokes` | A joke told in the highlights of a fight about a ship that flew itself to death into the central body, a singularity or an asteroid. One line is picked at random per crashed ship; {ship}, {body} and {speed} are filled in. |
| `jokes.topSpeedFraction` | Only a crash at this share of the ship's own top speed (maxSpeed) or faster gets a joke, counting only the speed straight into what it hit: 0.5 = half. |
| `jokes.centralBody` | Lines for crashing into the central body, or into a singularity: {body} is then "the singularity". |
| `jokes.asteroid` | Lines for crashing into an asteroid. |
| `highlights` | The best moments of a fight, played again before its result: crashes that get a joke, kills from far away, ships that took each other out, one that destroyed several enemies, one that never got to hit back, a narrow win, and the last blow. |
| `highlights.most` | How many moments are played at most. 0 = none, for everyone. |
| `highlights.secondsBefore` | How many seconds before a ship is lost each one starts. |
| `highlights.secondsAfter` | How many seconds after it each one ends. Its line is up for that long. |
| `highlights.tradeSeconds` | Two ships that destroyed each other no more than this many seconds apart are a double loss. |
| `highlights.streak` | How many enemies a ship has to destroy for the last of them to be a highlight. |
| `highlights.closeCrewShare` | A win by a last ship with this share of its crew left, or less, is a narrow one: 0.15 = 15%. |
| `highlights.snipeDistance` | A ship destroyed by an enemy this far away, or further, in arena units, is a long shot. |
| `highlights.mismatch` | When a loss is one-sided: the ship took much from its enemies and gave next to nothing back. |
| `highlights.mismatch.takenShare` | How much of its full crew the ship has to have lost to enemies at least: 0.8 = 80%. |
| `highlights.mismatch.dealtShare` | How much of that it may have cost its enemies at most: 0.1 = 10%. |
| `highlights.lines` | What is said of each kind of moment. One line is picked at random. (Crashes have those of `jokes`.) |
| `highlights.lines.trade` | Lines for two ships that took each other out: {ship} and {other}. |
| `highlights.lines.streak` | Lines for a ship that destroyed several enemies: {ship} and {count}. |
| `highlights.lines.close` | Lines for a narrow win: {ship} won with {crew} crew left. |
| `highlights.lines.snipe` | Lines for a long shot: {killer} destroyed {ship} from {distance} km away. |
| `highlights.lines.mismatch` | Lines for a one-sided loss: {ship} lost {taken} crew to its enemies, {killer} struck the last blow, and it cost them {dealt}. |
| `highlights.lines.final` | Lines for the last blow of a fight: {ship} was lost to it. |
| `combat` | Rules every ship fights by. |
| `combat.ownShotsHurt` | Whether a ship's own shots can hit it (once they are projectileArmTime old). A blast that hurts its owner (explode.hurtsOwner) does so either way. |
| `combat.projectileArmTime` | Seconds before a shot can hit the ship that fired it. A bomb's proximity trigger arms after this too, and mines after twice this. |
| `combat.repeatsPerSecond` | The most times a second a ship can use its primary ability, held down or tapped, the same for every ship. Energy is the only other limit: there are no per-ability cooldowns. |
| `combat.secondaryRepeatsPerSecond` | The same for the secondary ability. Keep it low: a press that lasts longer than one turn of it uses the ability twice. A transformation flips once per press, at up to repeatsPerSecond. |
| `combat.heldRestartSeconds` | An ability that works while its key is held (tractor beam, stasis web, held beam, light wall) cuts out when the battery is empty. With the key still down, it comes back once the battery holds this many seconds of its drain, or is full. Pressing the key again brings it back at once, for as long as the energy lasts. The ship's other ability uses the same battery, so holding a gun down too can keep it from ever charging that far. At 0 it flickers on every bit of regen. |
| `match` | How a match starts and ends. |
| `match.startPositions` | Where each player starts: one { x, y, angle } per player. With more players than places, two start in the same one. |
| `match.startPositions[].x` | Start position, across. |
| `match.startPositions[].y` | Start position, up. |
| `match.startPositions[].angle` | Which way the ship faces at the start, in degrees (0 = right, counter-clockwise). |
| `match.teamStartPositions` | Where the players start in a melee of two teams: each team has a side of the central body. |
| `match.teamStartPositions.blue` | The blue team's places, one per player, as in startPositions. |
| `match.teamStartPositions.blue[].x` | Start position, across. |
| `match.teamStartPositions.blue[].y` | Start position, up. |
| `match.teamStartPositions.blue[].angle` | Which way the ship faces at the start, in degrees (0 = right, counter-clockwise). |
| `match.teamStartPositions.orange` | The orange team's places, one per player, as in startPositions. |
| `match.teamStartPositions.orange[].x` | Start position, across. |
| `match.teamStartPositions.orange[].y` | Start position, up. |
| `match.teamStartPositions.orange[].angle` | Which way the ship faces at the start, in degrees (0 = right, counter-clockwise). |
| `match.startOrbiting` | Ships start on a circular orbit round the central body (counter-clockwise), so nobody falls straight in. |
| `match.endDelay` | Seconds the match keeps running after the loss that decides it, before the result shows. |
| `match.replaySeconds` | How long before that loss "Watch replay" on the result screen starts, in seconds. Its timeline goes back to the rest of the fight. |
| `match.gate` | How a player's next ship comes into a fight that goes on, when each player brings several: a gate opens somewhere clear, away from the other ships, and the ship shoots out of it towards the nearest enemy in sight. |
| `match.gate.waitSeconds` | Seconds from losing a ship until the next one comes. |
| `match.gate.openSeconds` | How many of those the gate is open for everyone to see before the ship comes through. |
| `match.gate.topSpeedFraction` | How fast the ship comes out of the gate, as a share of its own top speed (maxSpeed): 0.5 = half. |
| `match.gate.guardSeconds` | Seconds the new ship can't be hurt, unless it uses an ability first. |
| `ai` | The computer pilot. |
| `ai.aimErrorDegrees` | How far off its aim wanders, re-rolled every reactionTime seconds. |
| `ai.reactionTime` | Seconds between its decisions: how often it re-plans and re-rolls its aim error. |
| `ai.centralBodySafetyMargin` | How much room beyond the central body's surface it wants, multiplied by its type's densityMultiplier, so it keeps further from a star or black hole that pulls harder. |
| `ai.lookAheadTime` | How many seconds ahead it looks for a crash into the central body if it flew straight on. It looks for gravity pulling it in as well, further ahead for ships that turn slowly; that is not a setting. |
| `ai.superweaponCharge` | How full the battery must be (0 to 1) before it fires a beam that drains the battery. |
| `ai.minimumAimToleranceDegrees` | How far off its aim is always allowed to be when it fires, per kind of weapon. A big or close target already allows more, and homing shots, all-round bursts and sweeping beams have their own rules. Raise a number and it fires more loosely at small or distant targets; lower it and it holds fire until it is lined up. |
| `ai.minimumAimToleranceDegrees.shot` | A plain shot, before any spread is added. |
| `ai.minimumAimToleranceDegrees.chargedShot` | Letting go of a held charge. |
| `ai.minimumAimToleranceDegrees.beam` | A straight beam. |
| `ai.minimumAimToleranceDegrees.burn` | A held close-range burn. |
| `ai.minimumAimToleranceDegrees.dive` | A damaging blink. |
| `ai.skillLevels` | The Skill switch on the menu, one for each computer player: what Easy and Hard do to the settings above. Normal is those settings as they are. |
| `ai.skillLevels.easy` | The easy pilot: it thinks less often, aims worse and spares its energy. |
| `ai.skillLevels.hard` | The hard pilot: it thinks more often, aims better and leads its target exactly. |
| `ai.skillLevels.easy.reactionTimeMultiplier` | ai.reactionTime is multiplied by this. Well above 1, a ship that turns fast swings past its target and wobbles. |
| `ai.skillLevels.easy.aimErrorMultiplier` | ai.aimErrorDegrees is multiplied by this. |
| `ai.skillLevels.easy.energyShare` | The share of the energy its battery takes in that it lets itself use, from 0 to 1. Below 1 it attacks in bursts and holds its fire in between, and meanwhile doesn't shield or dodge shots, though it still uses abilities that get it clear of the central body, its hazards and asteroids. It never makes up for more than half a battery, so a beam that takes the whole battery goes over the share. This weakens every ship; slower and worse aim do little to ships with homing shots or drones. |
| `ai.skillLevels.easy.leadsExactly` | true: it aims each gun at where its shot and the target will meet, if both fly straight on (homing shots aside), and turns to a second gun that reaches the target when its main gun doesn't. false: it goes by how long a shot takes to where the target is now, which falls short of one that flies away, and fires most second guns by the aim of the first. |
| `ai.skillLevels.hard.reactionTimeMultiplier` | ai.reactionTime is multiplied by this. Well above 1, a ship that turns fast swings past its target and wobbles. |
| `ai.skillLevels.hard.aimErrorMultiplier` | ai.aimErrorDegrees is multiplied by this. |
| `ai.skillLevels.hard.energyShare` | The share of the energy its battery takes in that it lets itself use, from 0 to 1. Below 1 it attacks in bursts and holds its fire in between, and meanwhile doesn't shield or dodge shots, though it still uses abilities that get it clear of the central body, its hazards and asteroids. It never makes up for more than half a battery, so a beam that takes the whole battery goes over the share. This weakens every ship; slower and worse aim do little to ships with homing shots or drones. |
| `ai.skillLevels.hard.leadsExactly` | true: it aims each gun at where its shot and the target will meet, if both fly straight on (homing shots aside), and turns to a second gun that reaches the target when its main gun doesn't. false: it goes by how long a shot takes to where the target is now, which falls short of one that flies away, and fires most second guns by the aim of the first. |
| `render` | How the arena is drawn: camera, sky, glow and effects. Looks only, but for `camera`. |
| `render.cameraFov` | The camera's field of view, in degrees (smaller is flatter, more like a map). |
| `render.starCount` | Background stars. |
| `render.playerColors` | Each player's colour (#hex): their ring, their panel, their name, the lights of their drones, the exhaust of homing shots that have one, and the ring round shots with the look `mine`. |
| `render.teamColors` | The colours of the players in a melee of two teams, used wherever playerColors are in other fights. The orange team's rings are diamonds, too. |
| `render.teamColors.blue` | The blue team's colours, one per player. |
| `render.teamColors.orange` | The orange team's colours, one per player. |
| `render.rebelColor` | The colour of the rebels who join in the campaign's final fight. |
| `render.showPlayerRings` | The coloured ring under each ship that shows whose it is. In a campaign fight that you fly, your own ship has a bright one besides, and the others' are dimmed. |
| `render.startHighlightSeconds` | At the start of each duel the player ring starts wide and closes in onto the ship, trailing fading copies of itself, so players can find their ships: how many seconds that takes (0 turns it off). Only ships that people fly have it, not the computer's. In a campaign fight it plays during the countdown. Needs showPlayerRings. |
| `render.camera` | How the camera follows the fight. In a meteor shower, rocks that have crossed the arena leave where no camera sees them, so this can change those fights. |
| `render.camera.minViewHeight` | The camera never zooms in closer than this much arena showing, top to bottom. |
| `render.camera.maxViewHeight` | With more than two ships in a fight, a player's camera never zooms out further than this much arena showing, top to bottom: it then stays with their own ship, and arrows point to the others. |
| `render.camera.margin` | Room kept round the ships at the edge of the view. |
| `render.camera.followSpeed` | How quickly the camera catches up with the ships (higher is snappier). |
| `render.camera.swingSpeed` | How fast the camera may move past the ships when they are suddenly to another side of one another, such as across the edge of the arena, in arena units a second. Lower is calmer. |
| `render.camera.zoomSpeed` | How fast the camera may zoom, in or out: at 0.25 the view grows by about a quarter in a second. It zooms out faster only when a ship would be lost from view. |
| `render.bloom` | The glow round bright things. |
| `render.bloom.strength` | How strong the glow is (0 = none). |
| `render.bloom.radius` | How far the glow spreads. |
| `render.bloom.threshold` | How bright something must be to glow (0 to 1). |
| `render.quality` | How the arena is drawn on desktops and laptops (high) and on phones and tablets (low), whose GPUs are much slower. Each player can pick either on the Settings page, whatever the device. |
| `render.quality.high` | Settings for desktops and laptops. |
| `render.quality.low` | Settings for phones and tablets (touch screens). |
| `render.quality.high.maxPixelRatio` | The most screen pixels drawn per page pixel. |
| `render.quality.high.bloom` | The glow: a few full-screen blurs every frame (strength and look in render.bloom). |
| `render.quality.high.multisample` | A 4x multisampled HDR buffer, for smooth edges. |
| `render.quality.low.maxPixelRatio` | The most screen pixels drawn per page pixel. |
| `render.quality.low.bloom` | The glow: a few full-screen blurs every frame (strength and look in render.bloom). |
| `render.quality.low.multisample` | A 4x multisampled HDR buffer, for smooth edges. |
| `render.batterySaver` | How the arena is drawn for a player who picks Save battery as the Detail on the Settings page, on top of render.quality.low. |
| `render.batterySaver.maxFramesPerSecond` | The most pictures drawn a second, or up to a tenth more if that suits the screen. The fight itself, and the keys, go as fast as ever. |
| `render.batterySaver.maxPixelRatio` | The most screen pixels drawn per page pixel, if render.quality allows more. |
| `render.galaxyCount` | Galaxies in the sky. |
| `render.distantGalaxyCount` | Small, faint, far-off galaxies in the sky. |
| `render.nebulaPalettes` | Colour sets for the nebula clouds, each [darkest .. brightest] (#hex). variety.nebulaPalettes of them are picked per match: the first colours the main nebula, the second the gas nearest its stars, the third a fainter cloud across the sky. |
| `render.explosion` | How a ship explodes. |
| `render.explosion.maxPieces` | The biggest parts of the ship that fly off. |
| `render.explosion.extraShards` | Extra jagged hull fragments. |
| `render.explosion.debrisSpeed` | Outward speed of the pieces, a [min, max] range, added to the ship's own velocity. |
| `render.explosion.debrisSpin` | How fast the pieces tumble, a [min, max] range in radians per second. |
| `render.explosion.debrisLife` | Seconds before a piece burns out, a [min, max] range. |
| `render.explosion.fireballPuffs` | Puffs of flame in the fireball. |
| `render.explosion.secondaryBlasts` | Smaller blasts that follow the first one. |
| `render.explosion.sparks` | Sparks thrown out. |
| `render.explosion.smoke` | Whether burning pieces trail smoke. |

## `config/controls.json`

The keyboard keys a player has until they pick others on the Settings page's Keys page. Key codes are KeyboardEvent.code values, like "KeyW", "ArrowUp" or "Period" (https://developer.mozilla.org/docs/Web/API/UI_Events/Keyboard_event_code_values).

| Field | What it does |
|---|---|
| `players` | Each player's keys, Player 1 first. Online, either set flies your ship. |
| `players[].thrust` | Fire the engine. In the menu: pick the previous ship (in a melee, go up to the ship before, and from the first to your budget). |
| `players[].down` | Only used in the menu: pick the next ship (in a melee, go down to the next ship). Optional: right also picks the next ship. |
| `players[].left` | Turn left (counter-clockwise). In the menu: pick the previous ship (in a melee, draw a new team, or lower your budget when you are on it). |
| `players[].right` | Turn right (clockwise). In the menu: pick the next ship (in a melee, draw a new team, or raise your budget when you are on it). |
| `players[].primary` | Use the ship's first ability. In the menu, in a melee: keep a ship when a new team is drawn, or let go of it (not with Enter, which starts the match). |
| `players[].secondary` | Use the ship's second (special) ability. In the menu: switch the player between human and computer, or in the gauntlet between today's run and a custom run (player 2's brings that player in, or sends them off). |
| `pause` | Pause and resume the match (online, for both players); after a match, back to the menu. Between two fights of a gauntlet or a campaign, holding it for a second leaves (online: the game). Also closes the tweaks editor and the online dialog. Key codes are KeyboardEvent.code values, like "KeyW", "ArrowUp" or "Period" (https://developer.mozilla.org/docs/Web/API/UI_Events/Keyboard_event_code_values). |
| `mute` | Turn sound off and on. Key codes are KeyboardEvent.code values, like "KeyW", "ArrowUp" or "Period" (https://developer.mozilla.org/docs/Web/API/UI_Events/Keyboard_event_code_values). |
| `mode` | In the menu: go on to the next way to play. Key codes are KeyboardEvent.code values, like "KeyW", "ArrowUp" or "Period" (https://developer.mozilla.org/docs/Web/API/UI_Events/Keyboard_event_code_values). |
| `replay` | On the result screen: watch the end of the fight again. Key codes are KeyboardEvent.code values, like "KeyW", "ArrowUp" or "Period" (https://developer.mozilla.org/docs/Web/API/UI_Events/Keyboard_event_code_values). |
| `ark` | In a fight of the campaign: call the ark for help, and then 1, 2 or 3 for which (4, 5 or 6 if one of those has another use). Key codes are KeyboardEvent.code values, like "KeyW", "ArrowUp" or "Period" (https://developer.mozilla.org/docs/Web/API/UI_Events/Keyboard_event_code_values). |
| `retreat` | In a fight of the campaign: held for a second, a gate opens some way off for your ships to leave it through (campaign.json `retreat`). Key codes are KeyboardEvent.code values, like "KeyW", "ArrowUp" or "Period" (https://developer.mozilla.org/docs/Web/API/UI_Events/Keyboard_event_code_values). |
| `settings` | On every screen but a fight: open the Settings page, and close it again. Key codes are KeyboardEvent.code values, like "KeyW", "ArrowUp" or "Period" (https://developer.mozilla.org/docs/Web/API/UI_Events/Keyboard_event_code_values). |

## `config/sound.json`

Sound effects, synthesized live with Web Audio (only the music is recorded). Preview every sound and the music on the sound board (the link above this file in the editor, or tools/sound-board.html). Browsers only allow audio after a key press or click, so the game is silent until then.

| Field | What it does |
|---|---|
| `enabled` | false turns all sound off. |
| `masterVolume` | Overall volume, 0 to 1, with the player's own volume slider all the way up. |
| `menuVolume` | The computer demo behind the menu plays at this share of masterVolume. |
| `stereoWidth` | How far a sound pans toward the side of the screen it comes from, 0 (centred) to 1. |
| `master` | Shapes everything that plays. |
| `master.lowpass` | Cuts frequencies above this (Hz) to tame harsh highs (0 = off). |
| `master.bassBoost` | Boost, in dB, below 200 Hz for body (0 = off). |
| `master.compressor` | Keeps stacked explosions from clipping. |
| `master.reverb` | Gives every sound a tail in a big, dark space (false turns it off). |
| `master.reverb.seconds` | How long the tail lasts. |
| `master.reverb.damping` | How dark the tail is: frequencies above this (Hz) fade faster. |
| `master.reverb.send` | How much of each sound goes into the reverb, 0 to 1, unless its recipe says otherwise. |
| `master.reverb.volume` | How loud the reverb is. |
| `music` | The music, for players who have it on (the Settings page). Each piece is downloaded when it is first heard. |
| `music.volume` | How loud the music is next to everything else, 0 to 1. |
| `music.menu` | Plays on the menu: anthem, voyage or stations, the address of a sound file of your own (https://..., on a site that lets other pages read it), or false for none. |
| `music.map` | Plays on the campaign's map and between the fights of a gauntlet. See music.menu. |
| `music.fight` | Plays in a fight, until it is decided. See music.menu. |
| `bumpMaxVolumeSpeed` | A collision at this closing speed or faster plays the bump at full volume; slower ones are quieter. |
| `hitMaxVolumeDamage` | A shot doing this much damage plays its hit at full volume. |
| `hitMinVolume` | The volume of a hit that does no damage (0 to 1); hits in between scale up to full. |
| `vary` | Each play picks a factor within ± these fractions, so rapid fire doesn't sound robotic. The default for every one-shot; a recipe's own vary replaces it, and false turns it off. |
| `vary.pitch` | How far the pitch may vary, as a fraction. |
| `vary.filter` | How far the filter cutoffs may vary, as a fraction. |
| `vary.volume` | How far the volume may vary, as a fraction. |
| `events` | Which sound (a name from sounds, or false for silence) plays when something happens. ability.<type> plays when a ship uses an ability, or ability.projectile.<look> for a kind of shot (ability.projectile.missile); a ship's ability can override it with "sound". Abilities whose noise comes later than the key press are covered by world events instead (beams use the beam event, charge-ups the charge event, teleport drives the spool event). Being struck: hit (crew lost), deflect (a shield or invulnerability took it) and impact (a shot hitting a rock, a drone or another shot) can each be split by weapon, and the most specific one listed plays: hit.<look> for a kind of shot (hit.claw), hit.beam, hit.blast (explosions) or hit.flak (flak clouds), then hit.kinetic for shots with mass or hit.energy for massless ones, then plain hit. Other world events: beam, charge, teleport, cloak, decloak, spool, over (a match won, or a finished one nobody at this screen flew in; over.loss when everyone at this screen lost, over.draw when nobody won and over.duel for each fight won in a gauntlet but the last play that instead if listed), refused (an ability pressed without the energy for it; only the ships flown from this screen), shieldDown (a shield ran out), lowCrew (crew fell below a quarter; only the ships flown from this screen), phase (a shot passing through a mirage field), drain, tether and snap (a grapple hooks and lets go), ram, well and collapse (a gravity well opens and closes), flak (a flak shell bursts into its cloud), explosion (or by what blew up: explosion.ship, explosion.drone, explosion.mine, explosion.shot (burnt up by a flare or a jet), explosion.blast, explosion.asteroid), bump for collisions, unlock for the blip when sound turns on, joined for someone joining your online room, hazard.flare.warning, hazard.flare.firing, hazard.jets.warning, hazard.jets.firing, gate.opening (a gate starts to open for a player's next ship), gate.arrived (the ship shoots out of it), built (the ark has built a ship, in a campaign), moved (the ark has moved on the map), turnEnded (a turn of the campaign), bought (at a market), questDone (a quest is finished) and upgraded (an improvement, a part of the ark or a gauntlet's upgrade is taken), and more. Held states play as loops while they last: thrust while a ship's engine burns (silent while cloaked), tractor while a tractor beam or stasis web is held, channelBeam while a held beam burns, and lightWall while a light wall is laid. |
| `events.*` | The sound (a name from sounds, or false for silence) for this event. See events for how the names work. |
| `sounds` | The recipes, by name: layers of oscillators or noise with filters, envelopes and effects. Every field is in the README's Sound section. |

## `config/net.json`

Online play: two browsers, peer to peer over WebRTC. Only key presses cross the network, and both run the same simulation. The host plays on time with the keys it has, and never waits for a late one. Each press takes effect a moment later (the input delay).

| Field | What it does |
|---|---|
| `peerjs` | Options for new Peer() (PeerJS). Empty uses the free PeerJS cloud broker and its STUN/TURN servers. Set host, port, path and secure to use your own PeerServer, and config.iceServers for your own STUN/TURN servers. |
| `peerjs.*` | An option for new Peer() (PeerJS): host, port, path, secure, or config (with iceServers). |
| `roomPrefix` | Put before the room code to make the broker id, keeping this game apart from other PeerJS apps. Both players need the same one. |
| `roomCodeLength` | How many characters a room code has. |
| `roomCodeAlphabet` | The characters a room code is made of (by default only letters, as phones hide the digits behind another key, and neither vowels nor Y, so that no code spells a word). Use only capital letters and digits: a typed code loses anything else. |
| `inputDelayMs` | How long after a key press it takes effect, at the start of a match before the ping is known (and always, for both players, with adaptiveDelay off). Higher hides more lag but feels softer; if the guest's ping is more than this, less some 30 ms, its keys come too late and count when they reach the host. |
| `adaptiveDelay` | The guest's delay follows the lag: just enough for its keys to reach the host in time, going by the slowest second but one of the last delayWindowSeconds. It grows at once and shrinks smoothly. The host's own is minInputDelayMs. Online, the host's settings for this and the four below apply to both players. |
| `minInputDelayMs` | The least the guest's adaptive delay goes down to, and what the host's keys wait, so that it has less of an edge. |
| `maxInputDelayMs` | The most the adaptive delay goes up to. With a longer round trip than this, the guest's keys count when they reach the host. |
| `delayMarginMs` | Added to the round trip for the guest's delay as a match starts, for the frames messages wait to be sent and read, and for jitter. (After that it is measured.) |
| `delayWindowSeconds` | How far back, in seconds, the slowest round trip or second counts. |
| `hashCheckSeconds` | How often the two sides compare a fingerprint of the world. If they disagree, the host's world is copied to the guest. The host's setting counts for everyone in the match. |
| `waitingNoticeSeconds` | Show "Waiting for opponent...", and silence the ships, after the game has stalled this long. |
| `connectTimeoutSeconds` | Give up connecting after this long. |
| `pingSeconds` | How often to measure the round trip (shown with the online status, and setting the delay). |
| `awaySeconds` | A player whose tab or app is hidden, such as on a phone gone to sleep, is waited for this long after the last word from them, where others are given up on after half of connectTimeoutSeconds. |
| `rejoinSeconds` | When the other player's page reloads or their connection is lost in the middle of a match, the host keeps the match and their seat for this long, and a player who lost touch goes on trying to get back in for as long. So does everyone when the host's page closes, as it may only be reloading. 0 ends the match at once. (A player who had switched away is given awaySeconds, if that is longer.) |
| `maxSpectators` | How many people can watch a game. Each one costs the host a little upload. |

## `config/teams.json`

The teams of a melee: each player, or each of two teams, gets random ships whose balance scores add up to at most their budget. They come into the fight one after another, as ships are lost.

| Field | What it does |
|---|---|
| `defaultBudget` | The budget each player starts with, in balance-score points. It can be changed for each of them, or for each of two teams, in the menu, online by the host. |
| `minBudget` | The smallest budget a player can pick. |
| `maxBudget` | The largest budget a player can pick. |
| `budgetStep` | How far one key press moves the budget. |
| `allowDuplicates` | true lets a team hold more than one of the same ship. |
| `duplicateGap` | With duplicates allowed, at least this many other ships fight between two copies of the same ship. |
| `drawAttempts` | Random teams tried per draw. Which one is kept depends on drawSlack. |
| `drawSlack` | The team kept is the first one tried that comes within this many points of the one that spends the most of the budget. 0 always keeps the fullest, which gives small budgets the same few ships every time. |

## `config/gauntlet.json`

The gauntlet: one player finds a way for one ship over a map of ever stronger computer ships, missions and bosses, or two players do so side by side against pairs of ships. Crew carries over from fight to fight, and after each win each player picks a repair or an upgrade. Then the way goes on.

| Field | What it does |
|---|---|
| `fights` | The map of a run, column by column. Getting past the last one clears the gauntlet. |
| `fights[].score` | [min, max] balance score of the ship that comes to a fight there, with a convoy or for a wreck, or for two players of both ships. One is drawn at random from those that have not come yet in this run. If none is left in this range, the nearest score comes. |
| `fights[].skill` | How well the computer flies it: "easy", "normal" or "hard" (game.json ai.skillLevels). An ace flies one better. It counts for the points of a mission or a boss there too. |
| `fights[].hazards` | How many hazards the arena has: "low", "normal" or "high" (game.json hazardMultipliers). What is picked for duels and melees does not apply to a gauntlet. |
| `fights[].stops` | What there is in this column, each kind at most once, in an order drawn for each run: "ship" is a fight, "ace" one with a better pilot, "mission" one of `missions`, "boss" its `boss`, and "dock" a repair dock, which is no fight. Ways lead from each stop to some of the next column. Of the first column only the first counts. Leave it out for only a fight. |
| `fights[].boss` | The boss of this column, if it has one: a mission, with the same settings as those in `missions`. |
| `fights[].boss.id` | The mission: one with a monster or the flagship (missions.json list[].id). |
| `fights[].boss.worth` | What beating it is worth, as the balance score of a ship is in a fight (points). |
| `fights[].boss.crew` | What its crew is multiplied by, in place of what the mission has: `one` for one player, and `more` on top for a second. |
| `fights[].boss.power` | What its battery is multiplied by, and how fast that refills: with less it fires less often. |
| `fights[].boss.*.one` | For one player. |
| `fights[].boss.*.more` | On top for the second player. |
| `crewBackPerWin` | Share of the ship's full crew that comes back after every win, whatever is picked (0 to 1). |
| `towedCrew` | For two players: a ship that is lost while its partner's is not is towed home with this share of its full crew (0 to 1), and at least one. What every win brings (crewBackPerWin) comes on top, for a towed ship after a failed mission too. For the points of that fight, this is its crew left. |
| `repair` | Share of the ship's full crew that picking the repair brings back, on top of crewBackPerWin (0 to 1). |
| `choices` | How many choices there are after a win: the repair and upgrades drawn at random (graft comes on top). A ship with all its crew is offered an upgrade in place of the repair. |
| `signature` | How likely each win is to have the ship's signature (`signature` in its file) among its choices, until it is picked (0 to 1). A repair has the first place, so `choices` has to be 2 or more for a damaged ship to be offered it. |
| `graft` | How likely each win is to offer the special of the ship just beaten too, beside the other choices, to fly with in place of your own (0 to 1). Not if your battery can't hold the energy for it, or once you have a signature that changes your own special. |
| `picks` | How many times each kind of stop lets the player pick from what it offers, once it is won. |
| `picks.ship` | A fight. |
| `picks.ace` | An ace. |
| `picks.mission` | A mission. The ship's signature is always among the first choices, until it is picked. |
| `picks.boss` | A boss. |
| `dock` | Share of the ship's full crew that a repair dock brings back (0 to 1). |
| `missions` | The missions that a map can have: each comes once before any comes again. Failing one brings no points and nothing to pick, but the run goes on if the ship is still there. |
| `missions[].id` | Which of the missions in missions.json (list[].id). It is as hard as `skill` says of its column. One that brings no enemies has the ship that would come in a fight there, or two for two players. |
| `missions[].name` | What it is called here, if not as in missions.json. |
| `missions[].worth` | What it is worth, as the balance score of a ship is in a fight (points). |
| `missions[].tasks` | The numbers that its tasks have here, in place of those in missions.json (list[].tasks). Write only what differs. |
| `missions[].tasks.tugOfWar` | A tug of war. |
| `missions[].tasks.tugOfWar.wrecks` | How many wrecks a side has to tow through its gate to win. |
| `missions[].tasks.convoy` | A convoy to stop. |
| `missions[].tasks.convoy.transports` | How many transports come. |
| `missions[].tasks.convoy.stop` | How many of them have to be stopped. Beating the escort does it too. |
| `missions[].tasks.holdOut` | A time to last. |
| `missions[].tasks.holdOut.seconds` | How long it lasts. |
| `missions[].tasks.holdOut.toTheEnd` | false: it is also won by beating all the enemies. |
| `missions[].tasks.holdOut.exit` | true: once the time is up a gate opens, and it still has to be reached. |
| `missions[].ships` | How many enemies there are, in place of what the mission has: `one` for one player, and `more` on top for a second. |
| `missions[].atOnce` | How many of them fight at the same time. |
| `missions[].rocks` | How many times as many rocks there are. |
| `missions[].*.one` | For one player. |
| `missions[].*.more` | On top for the second player. |
| `points` | What a win is worth: win × skill × (the opponent's balance score, or `worth` / your ship's) × (1 + crewLeft × the share of your crew left). |
| `points.win` | Points for beating an easy pilot in a ship as strong as yours, before the bonus for crew. |
| `points.crewLeft` | Bonus for a win with all your crew, as a share of its points. 0.5 is half as many again. |
| `points.skill` | What the points are multiplied by for each skill of pilot. |
| `points.skill.easy` | For an easy pilot. |
| `points.skill.normal` | For a normal pilot. |
| `points.skill.hard` | For a hard pilot. |
| `upgrades` | The upgrades a win can offer. Each lasts until the run ends. |
| `upgrades[].id` | A name for the game to tell it by: every upgrade needs its own. |
| `upgrades[].name` | What the player sees it called. |
| `upgrades[].icon` | Its picture, as an SVG path (what goes in d="...") in a square 24 wide. It is filled, and a shape inside another cuts a hole. |
| `upgrades[].description` | What it does, for the player. |
| `upgrades[].limit` | How many times it can be picked in one run. |
| `upgrades[].multiply` | What it multiplies. A stat left out stays as it is. An upgrade needs this, `fit` or both. |
| `upgrades[].multiply.crew` | The ship's full crew. Those added come aboard at once. |
| `upgrades[].multiply.energy` | The most energy the ship holds. |
| `upgrades[].multiply.regen` | How fast energy comes back. |
| `upgrades[].multiply.thrust` | Engine thrust. |
| `upgrades[].multiply.maxSpeed` | Top speed. |
| `upgrades[].multiply.turnRate` | How fast the ship turns. |
| `upgrades[].multiply.abilityCost` | The energy both abilities take, for a use and while held, and what a caught disc gives back. Below 1 is cheaper. A cannon that pours in the whole battery (scalesWithEnergy) still does, and does more damage for it. |
| `upgrades[].multiply.primaryCost` | The same for the main gun alone. With abilityCost too, both count. |
| `upgrades[].multiply.primaryRange` | How far the main gun reaches: its beam, how long its shots fly, or how near an enemy its circling knives strike at. |
| `upgrades[].fit` | What it builds into the ship that changes how it plays. A ship it would do nothing for is never offered it, and picking the same one twice adds nothing, so give it a limit of 1. |
| `upgrades[].fit.swing` | The aim of the main gun swings from side to side in a sine wave, a step with each volley. The first goes straight. An upgrade with it isn't offered to a ship whose main gun has no aim to swing, such as knives that circle the ship. |
| `upgrades[].fit.swing.angle` | How far to each side it swings, in degrees. |
| `upgrades[].fit.swing.shots` | How many volleys (or beams) it takes to swing to both sides and back. |
| `upgrades[].fit.bankShot` | Shots and beams bounce off asteroids, the central body and singularities and turn on the enemy, if nothing but the way there is in between. Shells and bombs bounce too, rather than blow up. What goes through rocks (piercing shots and beams) still does, and a bomb with `explode.chain` still breaks them, so those bounce only off the central body and singularities. A shot that has bounced can't hurt the ship that fired it. Mines, tractor beams, and shots that open a storm or a gravity well do not. |
| `upgrades[].fit.bankShot.bounces` | How many times a shot can do that. A beam does it once, a held one for as long as it is held. |
| `upgrades[].fit.bankShot.damageMultiplier` | How much harder a shot or beam hits once it has bounced, however often. Left out, no harder. |
| `upgrades[].fit.mineLayer` | Using the special leaves a mine behind the ship, which hangs where it was laid until an enemy comes near or an asteroid hits it. |
| `upgrades[].fit.mineLayer.damage` | Crew a mine kills on each enemy ship or drone near it when it goes off. An asteroid that hit it loses as many hit points. |
| `upgrades[].fit.mineLayer.triggerRadius` | How near an enemy sets it off, and how far it reaches. |
| `upgrades[].fit.mineLayer.lifetime` | Seconds until it fizzles out. |
| `upgrades[].fit.mineLayer.every` | The least time between two mines, in seconds. A special that is held lays one this often. |
| `upgrades[].fit.hotExhaust` | The engine leaves a trail of fire, which burns enemy ships and drones that fly through it. |
| `upgrades[].fit.hotExhaust.damage` | Crew a ship in the fire loses with each burn, about three a second for as long as it stays in. |
| `upgrades[].fit.hotExhaust.radius` | How wide the trail is, from its middle to its edge. |
| `upgrades[].fit.hotExhaust.lifetime` | Seconds each bit of it burns. |
| `upgrades[].fit.hotExhaust.every` | Seconds between two bits of it. Too long leaves gaps. |
| `upgrades[].fit.ram` | A ram on the nose: what the front of the ship hits at speed takes damage, and the ship takes none, not even from another ship's ramming. Its sides, its tail and the central body hurt as before. |
| `upgrades[].fit.ram.damage` | Crew a rammed ship loses, or health an asteroid does, on top of the knock itself. |
| `upgrades[].fit.ram.arc` | How much of the ship's outline the ram covers, in degrees, half to each side of the nose. |

## `config/campaign.json`

The campaign: an ark ship explores a map of hexes turn by turn, takes places from the Dominion, builds a fleet with what it finds, and beats the flagship.

| Field | What it does |
|---|---|
| `map` | The map. It is drawn anew for each campaign. |
| `map.width` | How many hexes wide it is. |
| `map.height` | How many hexes high it is. |
| `map.spacing` | The least number of hexes from one place to the next, where there is room. |
| `map.rare` | How many kinds of rare places (places[].rare) it has. |
| `map.worlds` | How many of the kinds of places that weaken the flagship (places[].weakens and places[].finalFight) it has. |
| `ark` | What the ark can do. |
| `ark.ship` | The ship whose hull it has, on the map. |
| `ark.moves` | How many hexes it can go in a turn. |
| `ark.sight` | How many hexes around it are uncovered. |
| `ark.signals` | How many hexes away it notices that something is there, without seeing what. |
| `ark.docks` | How many ships the ark can build a fleet up to. A ship that joins it, or that comes back from a quest, comes along even without a dock. |
| `ark.eachTurn` | What comes in every turn by itself, so that nobody is ever stuck. |
| `ark.eachTurn.metal` | Metal. |
| `ark.eachTurn.crew` | People who find their way to the ark. |
| `start` | What a campaign starts with, unless the player picks another start that they have unlocked (starts). |
| `start.name` | What this start is called. |
| `start.description` | What the player reads about it. |
| `start.metal` | Metal, which builds ships. |
| `start.crew` | People aboard the ark, who crew new ships and take the place of those lost. |
| `start.ships` | The ships of the fleet. Their blueprints are known too, so more of them can be built. |
| `starts` | Other ways to set off, each unlocked by something that the player does in a campaign. |
| `starts[].id` | A name for the game to tell it by: every one needs its own. Players who have unlocked it keep it by this. |
| `starts[].name` | What it is called. |
| `starts[].description` | What the player reads about it. |
| `starts[].metal` | Metal, as start.metal. |
| `starts[].crew` | People aboard the ark, as start.crew. |
| `starts[].ships` | The ships of the fleet, as start.ships. |
| `starts[].ace` | The first of these ships has an ace pilot, who has a perk to choose. Not so if left out. |
| `starts[].mods` | The mods that the ark has from the start, at their first level: the `id` of each (arkMods.list[]). |
| `starts[].alarm` | How high the alarm is at the start. 0 if left out. |
| `starts[].patron` | The faction (`id` of one of factions.list) that is behind the ark. It is always in the galaxy, its homeworld is on the map from the first turn, and its first step of trust is done, without a ship to choose. The others take more trust for each step (factions.wary). Nobody if left out. Without this faction, or without homeworlds, the start is left out. |
| `starts[].unlock` | What the player has to do first. Open to everybody if left out. |
| `starts[].unlock.by` | What is counted: launch "bays", levels of the ark's "mods" that it didn't set off with, "wins" of one ship, "aces" at the same time, "quests" that were finished, or "worlds" of the Dominion that are free, or steps of "trust" of the start's own `patron`, each in one campaign, won or lost. Or "starts": from how many different ones a campaign was won. |
| `starts[].unlock.count` | How many it takes. |
| `starts[].unlock.text` | What the player reads about that, such as "Finish a quest". |
| `wing` | How many of your ships fight at the same time, before the ark has more launch bays (arkMods.list[].levels[].adds.wing). The others wait in reserve. With two players there are always at least two, and never more than three. |
| `enemyWing` | How many ships the enemies have in a fight at a time: one near the left edge of the map, and more further to the right. The flagship always has three. |
| `enemyWing.two` | How far across the map (0 is the left edge, 1 the right) they begin to have two. |
| `enemyWing.three` | How far across the map they begin to have three. |
| `retreat` | Leaving a fight, once in each: a gate opens some way off, and the ships that reach it get away. The reserve stays at home, and the ark falls back. Not in a duel with a captain (`joins`) or a trial (`lends`). |
| `retreat.away` | How far from the ark's first ship the gate is. |
| `retreat.openSeconds` | How long it takes to open. Then it stands open until the fight is over. |
| `retreat.radius` | How big it is. |
| `countdown` | How many seconds are counted down before a fight that you fly begins, and before it goes on after a pause, to get your fingers to its keys (0: at once). That goes for every mode, not just the campaign. Online it is the host's that counts, for everyone. It ends early once every player has pressed a key with each hand. There is none if your crew, or only computers, fly. |
| `alarm` | How alarmed the Dominion is. When the alarm is full, the flagship leaves home and goes after the ark, like the patrols: to where it was last seen. |
| `alarm.max` | When it is full. |
| `alarm.eachTurn` | How much it rises every turn. |
| `difficulty` | What a campaign on Easy or Hard changes. Normal is everything else in this file as it is. |
| `difficulty.easy` | Easy. |
| `difficulty.easy.enemySkill` | How many levels better computers fly the enemies: 1 makes easy ones normal and normal ones hard, -1 the other way round. None is better than hard or worse than easy. |
| `difficulty.easy.alarmMultiplier` | Multiplies how much the alarm rises by itself every turn (alarm.eachTurn). What places add to it stays the same. |
| `difficulty.hard` | Hard. |
| `difficulty.hard.enemySkill` | As for easy. |
| `difficulty.hard.alarmMultiplier` | As for easy. |
| `patrols` | How the Dominion's ships that go about the map (places[].moves) look for the ark. |
| `patrols.sight` | How many hexes away they see it. |
| `patrols.huntFrom` | With at least this much alarm they go where the ark was last seen. Before that they go their own ways. They always do once the flagship has left home. |
| `raids` | How the Dominion takes back what you hold. |
| `raids.from` | It sends raiders with at least this much alarm. |
| `raids.every` | How many turns there are from one raid to the next. |
| `raids.by` | Who comes: the `id` of one of the places, one with `moves`. There are more of them the fuller the alarm is. |
| `probes` | Probes that the ark sends out on one of six straight ways. Each uncovers the hexes it crosses until it runs into a place, or into terrain that nobody just flies through. |
| `probes.carried` | How many the ark has at most, and at the start. |
| `probes.every` | How many turns it takes to build the next one, while there are fewer. |
| `terrain` | What lies between the places. |
| `terrain[].id` | A name for the game to tell it by: every kind needs its own. |
| `terrain[].look` | How it looks on the map: "star", "blackHole", "nebula", "belt" (of asteroids) or "storm". |
| `terrain[].name` | What it is called. |
| `terrain[].description` | What the player reads about it. |
| `terrain[].count` | How many of them a map has, or how many pairs, with `leads`. |
| `terrain[].hexes` | How many hexes each covers. It is always 1 with `blocks`, and one at each end with `leads`. |
| `terrain[].where` | [nearest, furthest] they can be, as places[].where. |
| `terrain[].blocks` | Nobody can enter it. |
| `terrain[].leads` | There are two of it, and whatever enters one comes out of the other. The Dominion's ships keep away. |
| `terrain[].swing` | The ark can go this many hexes more in a turn in which it stops beside it, once a turn. |
| `terrain[].stops` | The ark goes no further in the turn in which it comes here. |
| `terrain[].sight` | How many hexes around it the ark uncovers from here, if that is fewer than ark.sight. |
| `terrain[].hides` | The Dominion can't see the ark here, and passes it by. Raiders still have to fight it at the place they are headed for. |
| `terrain[].calms` | If the ark does nothing for a whole turn here, the alarm falls by this much in place of rising, and nothing comes in: neither from the ark itself (ark.eachTurn) nor from places it holds. |
| `terrain[].keepsOut` | Patrols go around it. Raiders on their way to a place don't. |
| `terrain[].drifts` | How many hexes it goes every turn, to the left or to the right. Nothing for what blocks or leads elsewhere. Once it is off the map it comes in on the other side. |
| `terrain[].fight` | What fights are like in it, and beside it if nobody can stay in it (`blocks`, `leads`). As anywhere else, if left out. |
| `terrain[].fight.body` | What they are fought around: a "star", a "blackHole" or a "planet". |
| `terrain[].fight.asteroids` | Multiplies how many asteroids there are. |
| `terrain[].fight.regen` | Multiplies how fast energy comes back, for every ship. |
| `terrain[].fight.ambush` | Every fight for a place is an ambush (`ambushes`), unless it has platforms, mines, a convoy, a wreck to tow or a time to hold out. |
| `terrain[].fight.hazards` | How many hazards there are, in place of what the guards say: "low", "normal" or "high". |
| `blueprints` | How the ark learns to build ships, and builds them better. |
| `blueprints.scans` | How many ships of a kind have to be beaten before the ark can build it: each gives one scan. |
| `blueprints.room` | How many improvements a blueprint has room for. |
| `blueprints.choices` | How many improvements there are to choose from each time. |
| `blueprints.signatures` | How many of those are the signature (`signature` in its file) of a ship that the ark can build, if there are any left to get. The others never are, except where the improvement is a rare one (`gives.rareImprovements`). |
| `blueprints.grafts` | A graft puts the special of a ship that the ark can build on another, in place of its own. |
| `blueprints.grafts.chance` | How often one of the improvements to choose from is a graft: 1 is always, if the signatures leave a place for it. The rare ones never are. |
| `blueprints.grafts.room` | How much of a blueprint's room a graft takes: other improvements take 1. A blueprint can have one. |
| `blueprints.grafts.does` | What the special of each ship does, by the id of the ship. A special that is not here goes without. |
| `blueprints.grafts.does.*` | What the special of the ship with this id does, in a few words for the offer of a graft. |
| `blueprints.upgrades` | The gauntlet's upgrades that a blueprint can get: the `id` of each (gauntlet.json upgrades[]). One that isn't there is never offered. |
| `blueprints.rare` | What a rare improvement is one of when there are too few signatures (`signature` in a ship's file) to choose from: the `id` of each, as in `upgrades`. One that isn't in there either is never offered. |
| `improvements` | More improvements, which only the campaign has. |
| `improvements[].id` | A name for the game to tell it by: every improvement needs its own. |
| `improvements[].name` | What it is called. |
| `improvements[].icon` | Its picture, as an SVG path in a square 24 wide, as in gauntlet.json upgrades[].icon. |
| `improvements[].description` | What the player reads about it. |
| `improvements[].build` | What it takes to build a ship is multiplied by this. |
| `improvements[].build.metal` | The metal. |
| `improvements[].build.crew` | The crew. The ship still flies with all of its own, or with as large a part as the ark has people for. |
| `improvements[].room` | How much of a blueprint's room it takes: other improvements take 1. |
| `arkMods` | The mods of the ark. Each takes one of its slots and has a few levels. Nobody sells them one by one: now and then the player picks one of a few, for the first time as the campaign begins, and metal raises their levels. |
| `arkMods.slots` | How many mods the ark has room for. |
| `arkMods.slots.start` | At first. There is one more for each Dominion world that is free (a place with `weakens` or `finalFight`). |
| `arkMods.slots.most` | With all of those worlds. |
| `arkMods.choices` | How many there are to pick from. |
| `arkMods.instead` | The metal for whoever takes none of them. |
| `arkMods.refund` | The part of what a mod's levels cost that comes back when it is taken out (0.5 is half), also for levels that were a pick. |
| `arkMods.rare` | When there is a rare one (arkMods.list[].rare) among those to pick from: once at most in a campaign. |
| `arkMods.rare.from` | Only once the ark is this far across the map: 0 is its left edge, 0.5 the middle and 1 its right edge. |
| `arkMods.rare.chance` | How many campaigns have one: 0.5 is half of them. In those it is there the first time that the ark finds a mod after coming so far, but for those in the wreck of the last one. |
| `arkMods.list` | All the mods. |
| `arkMods.list[].id` | A name for the game to tell it by: every one needs its own. |
| `arkMods.list[].name` | What it is called. |
| `arkMods.list[].icon` | Its picture, as improvements[].icon. |
| `arkMods.list[].levels` | What it does at each level, the first one first. A level says all that the mod does then: nothing is added to what the one before it did. |
| `arkMods.list[].offWith` | It does nothing while the ark has one of these others (their `id`). |
| `arkMods.list[].rare` | It is only offered in some campaigns, once, and not before the ark has come far (arkMods.rare). No ark leaves it in its wreck. |
| `arkMods.list[].levels[].description` | What the player reads about it. |
| `arkMods.list[].levels[].metal` | The metal it costs to raise the mod to this level. The first one costs nothing, whatever this says. |
| `arkMods.list[].levels[].adds` | What the ark has more of, as in `ark` and `probes`. |
| `arkMods.list[].levels[].adds.moves` | Hexes that it goes in a turn. |
| `arkMods.list[].levels[].adds.sight` | Hexes around it that it uncovers. |
| `arkMods.list[].levels[].adds.signals` | Hexes from which it notices that something is there. |
| `arkMods.list[].levels[].adds.docks` | Docks. |
| `arkMods.list[].levels[].adds.probes` | Probes that it carries. |
| `arkMods.list[].levels[].adds.metal` | Metal that comes in every turn. |
| `arkMods.list[].levels[].adds.wing` | Ships that fight at the same time (wing), up to three. |
| `arkMods.list[].levels[].adds.room` | Room in every blueprint for improvements (blueprints.room). What a blueprint has already stays in it, also without the mod. |
| `arkMods.list[].levels[].atOnce` | A ship of the fleet that is lost has the next one in its place at once: its gate opens without the usual wait (game.json match.gate.waitSeconds). |
| `arkMods.list[].levels[].guardSeconds` | For how many seconds nothing hurts a ship of the fleet that has come through a gate, in place of game.json match.gate.guardSeconds. |
| `arkMods.list[].levels[].help` | What the ark can do in a fight when you call it (help). |
| `arkMods.list[].levels[].help.kind` | "crate", "volley", "reserve", the next ship of the reserve early, or "turncoat": the nearest enemy ship but the flagship fights for you from then on, until it is lost or the fight over. For the enemies it is as good as lost. |
| `arkMods.list[].levels[].help.calls` | How often in a fight. |
| `arkMods.list[].levels[].help.damage` | Multiplies the damage of a volley (help.volley.damage). |
| `arkMods.list[].levels[].help.forLosses` | The ark fires a volley by itself for each ship of the fleet that is lost, on top of those that you call for. |
| `arkMods.list[].levels[].help.energy` | A crate fills the energy of all your ships in the fight, too. |
| `arkMods.list[].levels[].lone` | What it does for the ships of the fleet. It is meant for one that fights alone: `offWith` has the mods that put others beside it. |
| `arkMods.list[].levels[].lone.multiply` | Multiplies these stats of theirs, as in gauntlet.json upgrades[].multiply. |
| `arkMods.list[].levels[].lone.multiply.*` | Multiplies this stat. |
| `arkMods.list[].levels[].lone.perksTwice` | The perks of aces count twice. |
| `arkMods.list[].levels[].shipMetal` | Multiplies the metal that building a ship takes. |
| `arkMods.list[].levels[].movesOn` | The ark can still move in a turn in which it has done something at a place. |
| `arkMods.list[].levels[].fewerProbed` | How many ships fewer the enemies have in a fight at a time, but always one, on a hex that a probe has crossed. |
| `arkMods.list[].levels[].unseen` | The Dominion's ships see the ark from this many hexes less, but always from beside it (patrols.sight). |
| `arkMods.list[].levels[].alarm` | Multiplies how much the alarm rises by itself every turn. |
| `arkMods.list[].levels[].surprise` | How much of their crew the first ships of a place that the ark attacks start with (0.5 is half), as long as the Dominion doesn't know where it is. |
| `arkMods.list[].levels[].soonerAces` | How many wins less a ship needs to be an ace, but always one. |
| `arkMods.list[].levels[].pods` | How likely an ace whose ship is lost is to get home (0.5 is every other time). They keep their name, wins and perks, and take over a ship without an ace. |
| `arkMods.list[].levels[].saves` | The part of the crew lost in a fight that comes back to the ark (0.5 is half). |
| `arkMods.list[].levels[].recruits` | The part of a full crew of every ship that is beaten that joins the ark (0.2 is a fifth). |
| `arkMods.list[].levels[].scrap` | The part of the metal it takes to build a ship that comes back when it is lost (0.5 is half). |
| `arkMods.list[].levels[].tows` | How likely a fight that is won is to bring home one of the ships that were beaten, with half a crew, if a dock is free (0.25 is one in four). |
| `arkMods.list[].levels[].phoenix` | The first ship of the fleet that is lost in a fight comes back through a gate, with this much of its crew (0.5 is half). Not in a duel. |
| `arkMods.list[].levels[].sharesPerk` | The first perk of the ace with the most wins counts for every ship of the fleet that it suits and that has not got it. |
| `arkMods.list[].levels[].takesBack` | A fight that was lost can be taken back until the turn ends, and flown again: once in this many turns. |
| `arkMods.list[].levels[].jumps` | The ark can jump to any hex that is uncovered: once in this many turns. |
| `arkMods.pairs` | Mods that go well together, for the player to read. |
| `arkMods.pairs[].needs` | Which ones (their `id`), and from which level. |
| `arkMods.pairs[].needs.*` | The level that the mod with this id has to have. |
| `arkMods.pairs[].text` | Why. |
| `platforms` | Armed platforms that circle a world and fight for the guards of the Dominion (places[].options[].guards.platforms). They aim for a while, along a line that all can see, and then fire a heavy beam. A fight is won without beating them. |
| `platforms.radius` | How big one is. |
| `platforms.hp` | How much damage it takes. |
| `platforms.height` | How far above the surface they circle. |
| `platforms.orbitSpeed` | Degrees a second that they go round. Below 0 is the other way. |
| `platforms.turnRate` | Degrees a second that the gun turns to find an enemy. |
| `platforms.aimTurnRate` | Degrees a second that it still turns while it aims. |
| `platforms.aimSeconds` | How long it aims before it fires. |
| `platforms.restSeconds` | How long it waits after a shot before it aims again. |
| `platforms.range` | How near a ship has to come before it takes aim. The beam reaches just as far, but from the muzzle. |
| `platforms.damage` | Crew that the beam costs. |
| `platforms.width` | How wide the beam is. |
| `platforms.color` | Colour of the beam and the lights. |
| `mines` | The mines of a minefield (places[].options[].guards.mines). They circle the planet, are nobody's, and blow up on any ship that comes close, or when they are shot or an asteroid hits them. |
| `mines.radius` | How big one is. |
| `mines.hp` | How much damage it takes before it blows up. |
| `mines.height` | How far above the surface the belt begins. |
| `mines.width` | How wide the belt is from there. |
| `mines.orbitSpeed` | Degrees a second that they go round. Below 0 is the other way. |
| `mines.trigger` | How close a ship has to come to set one off. |
| `mines.fuseSeconds` | How long after that it blows up. |
| `mines.blast` | How far the blast reaches. It sets off other mines, too. |
| `mines.damage` | Crew that it costs each ship in the blast. An asteroid that hit it loses as many hit points. |
| `mines.color` | Colour of its lights. |
| `ambushes` | How ships that lie in wait come in (places[].options[].guards.ambush, terrain[].fight.ambush). |
| `ambushes.after` | After how many seconds they come. |
| `ambushes.warning` | How many of those their gates are open for everyone to see before that. |
| `ambushes.away` | How far from the ark's first ship the gates are, at least. |
| `help` | What the ark can do for your ships when you call it in a fight, once it has the mods for that (arkMods.list[].levels[].help). |
| `help.crate` | A crate that appears by your ship. Whoever touches it first has it. |
| `help.crate.name` | What it is called. |
| `help.crate.crewShare` | How much crew it gives, as a share of a full crew. |
| `help.crate.seconds` | How long it stays. |
| `help.crate.color` | Its colour. |
| `help.volley` | Shells that fly past your ship from behind, towards the enemy nearest to it. They pass through your own ships. |
| `help.volley.rows` | How many rows of them. |
| `help.volley.shells` | How many side by side in a row. |
| `help.volley.spacing` | How far apart they are, and the rows. |
| `help.volley.behind` | How far behind your ship the first row starts. |
| `help.volley.damage` | Crew that one costs a ship it hits. |
| `help.volley.speed` | How fast they fly. |
| `help.volley.seconds` | How long they fly. |
| `help.volley.radius` | How big one is. |
| `help.volley.color` | Their colour. |
| `aces` | Ships of the fleet that have won fights, and get a name and a perk of their own for it. |
| `aces.wins` | How many fights a ship has to win, and to come home from. |
| `aces.ranks` | At how many wins an ace gets another perk, in order. |
| `aces.choices` | How many perks there are to choose from. |
| `aces.names` | The names that they get. |
| `aces.perks` | The gauntlet's upgrades that can be a perk: the `id` of each (gauntlet.json upgrades[]). One that isn't there is never offered. A perk comes on top of what the ship's blueprint has, beyond an upgrade's `limit` too. |
| `quests` | Short jobs for the ark, which calls on the map lead to (places[].options[].quest). |
| `quests.carried` | How many the player can have at once. |
| `quests.oddities` | Odd rules, for fights while a quest with `odd` is on. They take turns, in an order that is different in each campaign. They go for both sides. |
| `quests.oddities[].name` | What it is called. |
| `quests.oddities[].text` | What the player reads about it before the fight. |
| `quests.oddities[].multiply` | What the stats of every ship are multiplied by. |
| `quests.oddities[].multiply.*` | Multiplies this stat. |
| `quests.oddities[].setting` | What is special about the arena. This counts before what the terrain or the place makes of it. |
| `quests.oddities[].setting.body` | What is in the middle: "planet", "star" or "blackHole". |
| `quests.oddities[].setting.shower` | The rocks fly in from outside, all one way. |
| `quests.oddities[].setting.asteroids` | How many times as many rocks there are. |
| `quests.list` | The quests. Each comes up once in a campaign at most. |
| `quests.list[].id` | A name for the game to tell it by: every quest needs its own. |
| `quests.list[].name` | What it is called. |
| `quests.list[].text` | What the player reads before taking it on. In all of a quest's texts and buttons (not in its name) {ship} is the ship it is about, and {place} the place that it weakens. |
| `quests.list[].ship` | The ship it is about: the `id` of one, "new" for any that can't be built yet, or "lost" for the last one the fleet has lost. Without such a ship the quest doesn't come up, nor if a ship named here can be built already. None, if left out. |
| `quests.list[].score` | [min, max] balance score of a "new" ship. Any, if left out. |
| `quests.list[].turns` | How many turns there are for it. A ship that is lent, or something to hold on to, has as long as it takes. |
| `quests.list[].hunted` | Every patrol knows where the ark is until the quest is over. |
| `quests.list[].odd` | Every fight has one of the `oddities` until the quest is over. |
| `quests.list[].chased` | Others come up near the ark as the quest is taken on and while it lasts, and go after it wherever it hides. If they beat it, or find it without a ship, the quest is over. |
| `quests.list[].chased.by` | Who comes: the `id` of one of the places, one with `moves` and guards. |
| `quests.list[].chased.every` | After how many turns another one comes. |
| `quests.list[].steps` | What there is to do, one after the other. Each step has one of `go`, `track`, `give`, `fight`, `lend`, `hold` and `choose`. |
| `quests.list[].steps[].text` | What the player reads while this step is next. |
| `quests.list[].steps[].go` | Go to a hex, which is marked on the map. |
| `quests.list[].steps[].go.distance` | [nearest, furthest] it is, in hexes from the ark. |
| `quests.list[].steps[].go.terrain` | Go to terrain of this kind (the `id` of one of `terrain`), the nearest there is. If the first step needs some, the quest comes up only where there is some at that `distance`. Any free hex, if left out. |
| `quests.list[].steps[].track` | Find a hex that isn't marked. Taking on the step, and each reading that the ark takes after that, tells how many hexes away it is, and the map shows where it could be. |
| `quests.list[].steps[].track.distance` | [nearest, furthest] it is, in hexes from the ark. |
| `quests.list[].steps[].give` | Give something, where the quest is. |
| `quests.list[].steps[].give.name` | What the player reads on its button, in front of what it takes. |
| `quests.list[].steps[].give.metal` | How much metal. |
| `quests.list[].steps[].give.crew` | How many of the crew aboard the ark. |
| `quests.list[].steps[].fight` | Win a fight. |
| `quests.list[].steps[].fight.name` | What the player reads on its button. |
| `quests.list[].steps[].fight.foe` | What the others are called, after "The". The Dominion, if left out. |
| `quests.list[].steps[].fight.guards` | Who has to be beaten. |
| `quests.list[].steps[].fight.guards.chance` | How likely it is that they are there (0 to 1). Always, if left out. With nobody there the step is done without a fight. |
| `quests.list[].steps[].fight.guards.ships` | [how many there are while nobody is alarmed, how many when the alarm is full]. |
| `quests.list[].steps[].fight.guards.score` | [min, max] balance score of each. |
| `quests.list[].steps[].fight.guards.from` | The ships (ids) that they are drawn from. Those of the `dominion`, if left out. |
| `quests.list[].steps[].fight.guards.skill` | How well computers fly them: "easy", "normal" or "hard". |
| `quests.list[].steps[].fight.guards.hazards` | How many hazards and rocks the fight has: "low", "normal" or "high". |
| `quests.list[].steps[].fight.guards.holdOut` | The fight is won by lasting for a while: the guards come in one after another, and those who are left fly off when the time is up. Beating them all wins too. An ordinary fight, if left out. |
| `quests.list[].steps[].fight.guards.holdOut.seconds` | How long to last. |
| `quests.list[].steps[].fight.guards.holdOut.first` | After how many seconds the first of them comes. 0: it is there from the start. |
| `quests.list[].steps[].fight.guards.holdOut.every` | How many seconds later each of the others of the wing comes. The rest take the places of those that are destroyed. |
| `quests.list[].steps[].fight.guards.holdOut.toTheEnd` | It goes on until the time is up, even with none of them left. Otherwise beating them all wins it. |
| `quests.list[].steps[].fight.guards.ambush` | They lie in wait: they come in after a while, through gates on both sides of the ark's ships (`ambushes`). Not with `holdOut`, a convoy or `tug`. |
| `quests.list[].steps[].fight.guards.tug` | The fight is about a wreck (missions.json `tugs`): a ship hooks it on a line and tows it to a gate. Not with `holdOut` or a convoy. |
| `quests.list[].steps[].fight.guards.tug.falls` | The wreck comes down on the central body, and only the player is after it: beating the guards doesn't end the fight. Otherwise each side has a gate, and the wreck is whose gate it goes through. Beating the others wins too. |
| `quests.list[].steps[].fight.guards.ward` | There is a ship to protect (missions.json `wards`): rocks are on their way to it, and the fight is lost if it is. Needs `holdOut` with `toTheEnd`, which says how long. There may be no guards at all. |
| `quests.list[].steps[].fight.guards.setting` | What is special about the arena. |
| `quests.list[].steps[].fight.guards.setting.shower` | The rocks fly in from outside, all one way. |
| `quests.list[].steps[].fight.guards.setting.asteroids` | How many times as many rocks there are. |
| `quests.list[].steps[].fight.guards.setting.powerUps` | How many times as often power-ups come. |
| `quests.list[].steps[].fight.guards.setting.storm` | A shower that gets worse, evenly, from the start of the fight: more rocks, faster ones, and boulders among them. Leave it out for rocks that stay as they are. |
| `quests.list[].steps[].fight.guards.setting.storm.seconds` | How many seconds until it is at its worst. It stays so from then on. |
| `quests.list[].steps[].fight.guards.setting.storm.asteroids` | How many times as many rocks there are by then as an arena usually has, whatever else brings more of them. Destroyed ones come back sooner too. (With asteroids.respawn off in game.json, no more rocks come.) |
| `quests.list[].steps[].fight.guards.setting.storm.speed` | How many times as fast the rocks that arrive fly by then. |
| `quests.list[].steps[].fight.guards.setting.storm.boulders` | Some of the rocks that arrive are boulders. |
| `quests.list[].steps[].fight.guards.setting.storm.boulders.share` | The share of them that are by then, from none at the start: 0.1 is one in ten. |
| `quests.list[].steps[].fight.guards.setting.storm.boulders.radius` | How big a boulder is: a [min, max] range of its radius. |
| `quests.list[].steps[].fight.ship` | The ship that the quest is about is one of those to beat. |
| `quests.list[].steps[].fight.fly` | Who fights for the ark: only the "first" ship of the fleet, or only the "ship" that the quest is about. All of the fleet, if left out. |
| `quests.list[].steps[].fight.rounds` | More rounds after the first, each a fight of its own, for the same ship: it gets no new crew between them, but the player can walk away with it. Only with `fly` "first". One round, if left out. |
| `quests.list[].steps[].fight.rounds[].score` | [min, max] balance score of those to beat in this round. |
| `quests.list[].steps[].fight.rounds[].skill` | How well computers fly them: "easy", "normal" or "hard". |
| `quests.list[].steps[].lend` | Lend a ship for this many turns. |
| `quests.list[].steps[].hold` | Keep something aboard for this many turns, wherever the ark goes. |
| `quests.list[].steps[].choose` | Choose how the quest ends. This has to be the last step. |
| `quests.list[].steps[].choose[].name` | What the player reads on its button. |
| `quests.list[].steps[].choose[].text` | What the player reads about it. |
| `quests.list[].steps[].choose[].gives` | What it brings, as `gives` of a quest. |
| `quests.list[].steps[].choose[].gives.*` | See `gives` of a quest. |
| `quests.list[].gives` | What it brings after the last step, if that isn't `choose`. |
| `quests.list[].gives.*` | `metal`, `crew`, `blueprints` of ships that can't be built yet and `improvements` and picks of `mods` for the ark, as many as it says; with `ship` the ship that the quest is about joins the fleet; with `blueprint` that ship can be built, or another if it already can; `weakens` is how much of their crew the guards of the nearest place that can be held have in their next fight (0.5 is half); `alarm` is how much the alarm rises. |
| `quests.list[].failed` | What the player reads if the time is up or the fight is lost. |
| `dominion` | The ships the Dominion flies. |
| `sizes` | Middle and great ships are stronger in the campaign than anywhere else, whoever flies them, and dearer to build. Which those are, `factions.list[].ships` says, and for the Dominion's own the lists here. All others are small, and as they always are. |
| `sizes.middle` | The middle ones. |
| `sizes.middle.metal` | How many times as much metal one takes to build. |
| `sizes.middle.multiply` | What its stats are multiplied by, as in a gauntlet's upgrades (gauntlet.json upgrades[].multiply). |
| `sizes.middle.multiply.*` | Multiplies this stat. |
| `sizes.middle.dominion` | The ships (ids) of the Dominion that are of this size. |
| `sizes.great` | The great ones. |
| `sizes.great.metal` | How many times as much metal one takes to build. |
| `sizes.great.multiply` | What its stats are multiplied by, as in a gauntlet's upgrades (gauntlet.json upgrades[].multiply). |
| `sizes.great.multiply.*` | Multiplies this stat. |
| `sizes.great.dominion` | The ships (ids) of the Dominion that are of this size. |
| `factions` | Those whose space the galaxy is. Each new map draws as many of them as it has homeworlds (places[].homeworld), and what the ark does in their space earns their trust. At three steps of it they share a ship: the player picks one of theirs of that size, and can build it from then on. The first one also joins the fleet. |
| `factions.reach` | How many hexes around its homeworld are a faction's space. Where that is so for two, it belongs to the nearer world, and if they are as near, to one of them. |
| `factions.apart` | How many hexes there are between two homeworlds at least, if there is room. |
| `factions.steps` | How much trust each step takes. |
| `factions.steps.small` | For a small ship. |
| `factions.steps.middle` | For a middle one. |
| `factions.steps.great` | For a great one, which also takes that their homeworld is free. |
| `factions.trust` | What earns trust. |
| `factions.trust.fight` | A fight won in their space, or their homeworld freed again. The fight of a quest, a trial or a duel doesn't count. |
| `factions.trust.quest` | A quest done that was called for in their space. |
| `factions.trust.home` | Their homeworld freed for the first time. |
| `factions.trust.homeLost` | What it costs if the Dominion takes their homeworld back. |
| `factions.wary` | How much more trust each step takes with the other factions, if the ark set off with a patron (starts[].patron). |
| `factions.list` | The factions. With none, homeworlds are places like any other. |
| `factions.list[].id` | A short name of its own that saved campaigns know it by. |
| `factions.list[].name` | What it is called, with "The". |
| `factions.list[].description` | What the player reads about it. |
| `factions.list[].color` | The colour of its space on the map. |
| `factions.list[].homes` | Names for its homeworld, one of which is drawn. |
| `factions.list[].ships` | The ships it shares, by size. Plans that are found in its space are of its small and middle ones, as long as there are any that the ark can't build. |
| `factions.list[].ships.small` | The small ones. |
| `factions.list[].ships.middle` | The middle ones. |
| `factions.list[].ships.great` | The great ones. |
| `flagship` | The Dominion's flagship. Beating it wins the campaign. A mission of the melee has it too. |
| `flagship.ship` | The ship it is a stronger copy of. |
| `flagship.moves` | How many hexes a turn it goes once the alarm is full. |
| `flagship.name` | What it is called in a fight. |
| `flagship.fit` | What makes it more than a big ship: a hull in parts, each with armour and guns of its own, and a fight in three phases. First it is behind its shield for as long as it has escorts, and only its nose gun fires. Then the shield is down, and all its guns fire. Badly damaged, it launches fighters and tries to ram. |
| `flagship.fit.size` | How big its hull is: the nose is 1.25 times this far from the middle. |
| `flagship.fit.radius` | How big its middle is, which is hit when no part is in the way. |
| `flagship.fit.mass` | How heavy it is. |
| `flagship.fit.hp` | How much damage each part takes before it is shot off. The flagship is behind its shield in the first phase, and so are they. |
| `flagship.fit.hp.nose` | The nose, with its gun. |
| `flagship.fit.hp.battery` | Each of the two gun batteries on the stern corners. |
| `flagship.fit.hp.hangar` | The hangar. |
| `flagship.fit.hp.engines` | The engines. |
| `flagship.fit.crewPerPart` | How much crew it loses with each part. |
| `flagship.fit.nose` | The nose gun. It aims for a while, along a line that all can see, and then fires a heavy beam. It is silent in the last phase. |
| `flagship.fit.nose.arc` | How many degrees ahead of the ship it covers, both sides together. |
| `flagship.fit.nose.turnRate` | Degrees a second that it turns to find an enemy. |
| `flagship.fit.nose.aimTurnRate` | Degrees a second that it still turns while it aims. |
| `flagship.fit.nose.aimSeconds` | How long it aims before it fires. |
| `flagship.fit.nose.restSeconds` | How long it waits after a shot before it aims again. |
| `flagship.fit.nose.range` | How far the beam reaches. It aims at nobody further off. |
| `flagship.fit.nose.damage` | What the beam does to a ship it hits. |
| `flagship.fit.nose.width` | How wide the beam is. |
| `flagship.fit.nose.energyCost` | What a shot takes from the flagship's energy. |
| `flagship.fit.nose.color` | The colour of the beam and of the line it aims along. |
| `flagship.fit.battery` | The guns on each stern corner. They fire fans of bolts at whoever is on their side of the ship, and can't hit what is right behind it. |
| `flagship.fit.battery.every` | Seconds between two fans. |
| `flagship.fit.battery.shots` | How many bolts a fan has. |
| `flagship.fit.battery.spread` | How many degrees wide a fan is. |
| `flagship.fit.battery.damage` | What each bolt does. |
| `flagship.fit.battery.speed` | How fast the bolts are. |
| `flagship.fit.battery.range` | How far they fly. |
| `flagship.fit.battery.energyCost` | What a fan takes from the flagship's energy. |
| `flagship.fit.battery.color` | The colour of the bolts. |
| `flagship.fit.hangar` | The hangar, which launches fighters in the last phase. |
| `flagship.fit.hangar.every` | Seconds between two launches. |
| `flagship.fit.hangar.count` | How many fighters a launch has. |
| `flagship.fit.hangar.maxActive` | The most that are out at the same time. |
| `flagship.fit.hangar.crew` | How much damage a fighter takes. |
| `flagship.fit.hangar.seconds` | How long a fighter flies. |
| `flagship.fit.hangar.speed` | How fast a fighter is. |
| `flagship.fit.hangar.turnRate` | Degrees a second that a fighter turns. |
| `flagship.fit.hangar.damage` | What each of a fighter's shots does. |
| `flagship.fit.hangar.fireCooldown` | Seconds between a fighter's shots. |
| `flagship.fit.hangar.color` | The colour of the fighters' shots. |
| `flagship.fit.crippled` | What its flying is multiplied by once its engines are shot off. |
| `flagship.fit.crippled.thrust` | Its thrust. |
| `flagship.fit.crippled.turnRate` | How fast it turns. |
| `flagship.fit.rage` | The last phase, in which it is desperate. |
| `flagship.fit.rage.crewShare` | It begins with this share of the crew left (0 to 1). |
| `flagship.fit.rage.shieldSeconds` | For how long the shield comes back as it begins. |
| `flagship.fit.rage.thrust` | What its thrust is multiplied by, unless its engines are gone. |
| `flagship.fit.rage.maxSpeed` | What its top speed is multiplied by, unless its engines are gone. |
| `flagship.fit.rage.ramDamage` | What it does to a ship that it rams. |
| `flagship.multiply` | What the stats of its `ship` are multiplied by, on top of what the size of that one does (`sizes`), as in a gauntlet's upgrades (gauntlet.json upgrades[].multiply). |
| `flagship.multiply.*` | Multiplies this stat of the flagship. |
| `flagship.escorts` | The ships that fly with it. |
| `flagship.escorts.chance` | How likely it is that they are there at all (0 to 1). Always, if left out. |
| `flagship.escorts.ships` | How many ships: a random number between these two. |
| `flagship.escorts.score` | [min, max] balance score of each. |
| `flagship.escorts.skill` | How well computers fly them, and the flagship: "easy", "normal" or "hard". |
| `flagship.escorts.hazards` | How many hazards the final fight has: "low", "normal" or "high". |
| `places` | The kinds of places on the map. |
| `places[].id` | A name for the game to tell it by: every kind needs its own. |
| `places[].look` | How it looks on the map: "planet", "mine", "derelict", "wrecks", "station", "call", "patrol", "convoy", "gate", "shipyard", "listeningPost", "relay", "refugees", "nest", "market", "rival", "vault" or "lastArk". |
| `places[].planet` | Which kind of planet it is, if it looks like one: a `type` of game.json variety.centralBodyTypes. Any, if left out. |
| `places[].names` | Names for these places. Each is used once, until all have been. |
| `places[].fromAfar` | What the player reads about it until the ark has been there. What it gives is not told before that either. A general line, if left out. |
| `places[].description` | What the player reads about it once the ark has been there. |
| `places[].count` | How many of them a map has. |
| `places[].rare` | Only some maps have it: a few of the rare kinds are drawn for each (map.rare). |
| `places[].insteadOf` | It is the wreck of the player's last ark: there only if the campaign before was lost, in the place of one of the kind with this `id`. Its own `where` does nothing, and its `count` should be 0. Only for one kind of place. |
| `places[].where` | [nearest, furthest] they can be, as a share of the way from where the ark starts (0) to the flagship (1). |
| `places[].options` | What the ark can do there. Doing one of them uses up the place, or holds it. |
| `places[].options[].name` | What the player reads on its button. |
| `places[].options[].guards` | Who has to be beaten first. Nobody, if left out. |
| `places[].options[].guards.chance` | How likely it is that they are there (0 to 1), which the player is not told until they come. Always, if left out. |
| `places[].options[].guards.ships` | [how many there are near where the ark starts, how many near the flagship]. |
| `places[].options[].guards.score` | [min, max] balance score of each. |
| `places[].options[].guards.from` | The ids of the ships they are drawn from. Those of `dominion`, if left out. |
| `places[].options[].guards.multiply` | What their stats are multiplied by. As they are, if left out. |
| `places[].options[].guards.multiply.*` | Multiplies this stat of theirs. |
| `places[].options[].guards.duel` | The first ship of your fleet fights alone, without help from the ark, if there is one of them. If more have come there since, such as raiders, the whole fleet does. |
| `places[].options[].guards.joins` | They are no enemies, but one captain with a ship of their own, an ace by the name of the place. Whoever loses the duel joins the winner. Only with `duel` and one ship that is sure to be there, at a place that doesn't move, and without `same`, `holdOut` or `convoy`. |
| `places[].options[].guards.lends` | It is a trial: the player is lent a ship just like that of the guard, and loses none of their own. Whoever fails finds the place gone. Only with `duel` and one ship that is sure to be there, at a place that doesn't move, and without `holds`, `same`, `joins`, `multiply`, `platforms`, `ambush`, `holdOut` or `convoy`. |
| `places[].options[].guards.same` | They are the very ships that guard the option before this one: beating them for one is beating them for both. Their number, `score`, `from` and `chance` are that option's. |
| `places[].options[].guards.skill` | How well computers fly them: "easy", "normal" or "hard". |
| `places[].options[].guards.hazards` | How many hazards and rocks the fight has: "low", "normal" or "high". |
| `places[].options[].guards.platforms` | How many armed platforms circle the planet and fight on their side (`platforms`). None, if left out. |
| `places[].options[].guards.mines` | How many mines circle the planet (`mines`). None, if left out. |
| `places[].options[].guards.holdOut` | The fight is won by lasting for a while: the guards come in one after another, and those who are left fly off when the time is up. Beating them all wins too. An ordinary fight, if left out. |
| `places[].options[].guards.holdOut.seconds` | How long to last. |
| `places[].options[].guards.holdOut.first` | After how many seconds the first of them comes. 0: it is there from the start. |
| `places[].options[].guards.holdOut.every` | How many seconds later each of the others of the wing comes. The rest take the places of those that are destroyed. |
| `places[].options[].guards.holdOut.toTheEnd` | It goes on until the time is up, even with none of them left. Otherwise beating them all wins it. |
| `places[].options[].guards.convoy` | They escort transports (missions.json `convoys`) that nobody can hurt anyone with. The fight is about those: it is over once each has been stopped or has got away, and beating the escort doesn't end it. What the option `gives` is for each one that is stopped, also if no ship of the fleet is left at the end. An ordinary fight, if left out. |
| `places[].options[].guards.convoy.transports` | How many transports. |
| `places[].options[].guards.convoy.all` | What there is on top for stopping them all, as in `gives`. Nothing, if left out. |
| `places[].options[].guards.convoy.all.aces` | Ace pilots: each takes over a ship of the fleet that has none. |
| `places[].options[].guards.ambush` | They lie in wait: they come in after a while, through gates on both sides of the ark's ships (`ambushes`). Not with `holdOut`, a convoy or `tug`. |
| `places[].options[].guards.tug` | The fight is about a wreck (missions.json `tugs`): a ship hooks it on a line and tows it to a gate. Not with `holdOut` or a convoy. |
| `places[].options[].guards.tug.falls` | Does nothing at a place, only in a quest: there each side has a gate, and the wreck is whose gate it goes through. Beating the others wins too. |
| `places[].options[].guards.setting` | What is special about the arena. |
| `places[].options[].guards.setting.shower` | The rocks fly in from outside, all one way. |
| `places[].options[].guards.setting.asteroids` | How many times as many rocks there are. |
| `places[].options[].guards.setting.powerUps` | How many times as often power-ups come. |
| `places[].options[].gives` | What it brings, at once. |
| `places[].options[].gives.metal` | Metal. |
| `places[].options[].gives.crew` | People who come aboard the ark. |
| `places[].options[].gives.blueprints` | Blueprints of ships that can't be built yet. Guards that were beaten give away their own first. (Scans of them come on top.) |
| `places[].options[].gives.mods` | How often the player may pick one of a few mods for the ark (arkMods). |
| `places[].options[].gives.improvements` | Improvements for a blueprint. For each the player picks one of a few, and the blueprint that gets it. |
| `places[].options[].gives.rareImprovements` | The same, but signatures of ships that the ark can build, as far as there are any left to get, and then rare ones (blueprints.rare). |
| `places[].options[].left` | Something of the last ark's, in a place with `insteadOf`: "ace" is its best ace, with their first perk, "blueprint" the best ship that it could build and this one can't, and "mod" a pick of one of its mods, those of the highest level first, that this one hasn't. The option isn't there if there is none. "scrap" is there only if none of the others is, and brings what it `gives`. |
| `places[].options[].uncovers` | Everything within this many hexes of the place is uncovered. |
| `places[].options[].calms` | The alarm falls by this much, but not below 0. It doesn't bring the flagship back home. |
| `places[].options[].tells` | So many of the nearest places that the player hasn't seen are uncovered. |
| `places[].options[].trades` | Give a ship of the fleet, whichever the player picks, for that of the captain there (`guards.joins` of another option). |
| `places[].options[].slows` | The ark is slow for some turns after it. |
| `places[].options[].slows.moves` | The most hexes it can go in each of them, besides what a star gives it. |
| `places[].options[].slows.turns` | How many turns, after the one in which it is done. |
| `places[].options[].holds` | The place is yours from then on, and brings `eachTurn`. Otherwise it is gone. |
| `places[].options[].quest` | Take on one of the `quests`, a different one each time. It has no guards then, and takes none of the ark's time. |
| `places[].options[].market` | Trade there, as often as the player likes: it is always open, takes none of the ark's time and uses nothing up. It has no guards then. |
| `places[].options[].market.swaps` | What can be swapped, any number of times. |
| `places[].options[].market.swaps[].takes` | What the ark gives. |
| `places[].options[].market.swaps[].takes.*` | So much `metal` or `crew`. |
| `places[].options[].market.swaps[].gives` | What it gets for that. |
| `places[].options[].market.swaps[].gives.*` | So much `metal` or `crew`. |
| `places[].options[].market.table` | How many blueprints are on the table, each to be had for any one of the ark's. New ones come with the goods of the shop. |
| `places[].options[].market.shop` | What it sells, one of each. |
| `places[].options[].market.shop.stock` | How many of the `goods` it has at a time. |
| `places[].options[].market.shop.every` | After how many turns it has new ones. |
| `places[].options[].market.shop.goods` | What it may have. |
| `places[].options[].market.shop.goods[].takes` | The price. |
| `places[].options[].market.shop.goods[].takes.*` | So much `metal` or `crew`. |
| `places[].options[].market.shop.goods[].gives` | What it is. |
| `places[].options[].market.shop.goods[].gives.*` | `metal`, `crew`, `probes` and picks of `mods` for the ark, as many as it says, and with `blueprint` that of a ship that can't be built yet. |
| `places[].options[].market.deals` | What may be the deal of a turn. Each turn has one of them. |
| `places[].options[].market.deals[].takes` | What the ark gives. |
| `places[].options[].market.deals[].takes.*` | So much `metal` or `crew`. |
| `places[].options[].market.deals[].gives` | What it gets for that. |
| `places[].options[].market.deals[].gives.*` | As `gives` of the shop's goods. |
| `places[].eachTurn` | What the place brings every turn while you hold it. |
| `places[].eachTurn.metal` | Metal. |
| `places[].eachTurn.crew` | People who come aboard the ark. |
| `places[].alarm` | How much the alarm rises when something is done there. |
| `places[].moves` | How many hexes it goes each turn, for ships that go about. It stays where it is if left out. The ark can't go past them: moving onto them starts the fight of the first of their options that has guards. |
| `places[].peaceful` | They look for nobody: they neither tell where the ark is nor attack it, and wait if it is in their way. The ark can still attack them. |
| `places[].gate` | It is one end of a gate. The Dominion's ships go in at one end and come out at the other, until you hold one of them: then only the ark does, from the end that you hold. There should be two of these. |
| `places[].homeworld` | It is the homeworld of a faction, which gives it its name, as long as there are factions left. |
| `places[].hears` | While you hold it, the map shows a signal for each of the Dominion's ships that go about, however far away they are. |
| `places[].weakens` | What the flagship's stats are multiplied by while you hold the place. Below 1 makes it weaker. |
| `places[].weakens.*` | Multiplies this stat of the flagship. |
| `places[].finalFight` | What else is different in the fight against the flagship while you hold the place. |
| `places[].finalFight.fewerEscorts` | So many of its escorts stay away. |
| `places[].finalFight.noShield` | Its shield doesn't come back when it is badly damaged. |
| `places[].finalFight.rebels` | Two rebel ships fight on your side, one at a time: the second comes when the first is destroyed. Those that are destroyed are gone for good. |
| `places[].finalFight.rebels.score` | [min, max] balance score of each. They are two different ships of others than the Dominion, if there are as many. |
| `places[].finalFight.rebels.crew` | The share of its full crew that each comes with (up to 1). |
| `places[].finalFight.rebels.skill` | How well computers fly them: "easy", "normal" or "hard". |

## `config/missions.json`

The missions: what a fight can be about besides the last one flying. Each is here once, for every way to play. A melee has those that `playedBy` says, and the gauntlet those that it names (gauntlet.json missions), with numbers of its own for some. Then there are the convoys, wrecks and ships to protect that they have, and the fights of the campaign too.

| Field | What it does |
|---|---|
| `list` | All missions. The flagship of one is the campaign's (campaign.json `flagship`). |
| `list[].id` | A name for the game to tell it by: every mission needs its own. |
| `list[].name` | What it is called on the menu. |
| `list[].playedBy` | Who can pick it for a melee: "teams" (two teams against each other, for now only "tug", "convoy" and "tow"), "pve" (everyone together, against the enemies of `levels`) or "both". |
| `list[].text` | What to do in it, for the menu. |
| `list[].tasks` | What there is to do in it: one of `tugOfWar`, `towJob`, `convoy` and `holdOut`. With none it is about beating the enemies. A ship to protect (`ward`) goes with `holdOut`. |
| `list[].tasks.tugOfWar` | Both sides want the same wreck. The first to tow enough of them through its own gate wins. |
| `list[].tasks.tugOfWar.wrecks` | How many wrecks a side has to tow through its gate to win. |
| `list[].tasks.tugOfWar.wreck` | Whatever its wrecks have in place of `tugs`, such as { "mass": 60 }. |
| `list[].tasks.towJob` | Wrecks fall at the central body, one after the other. One side tows them out through its gate, and the other is there to stop it. |
| `list[].tasks.towJob.wrecks` | How many wrecks fall at most. |
| `list[].tasks.towJob.burned` | How many of them have to burn up for the attackers to win. Once too many have been saved for that, the others have won. |
| `list[].tasks.towJob.wreck` | Whatever its wrecks have in place of `tugs`, such as { "mass": 60 }. |
| `list[].tasks.convoy` | One side brings a convoy through, and the other attacks it. |
| `list[].tasks.convoy.transports` | How many transports it has. |
| `list[].tasks.convoy.stop` | How many of them the attackers have to stop to win. Once too many have got away for that, the others have won. |
| `list[].tasks.convoy.hp` | How much damage a transport takes, in place of `convoys.hp`. |
| `list[].tasks.convoy.hp.one` | With one player among the attackers. |
| `list[].tasks.convoy.hp.more` | How much more for each other attacker. |
| `list[].tasks.convoy.transport` | Whatever else its transports have in place of `convoys`, such as { "speed": 150 }. |
| `list[].tasks.ward` | A ship to protect until the time of `holdOut` is up. In the braces: whatever it has in place of `wards`, such as { "hp": 400 }. |
| `list[].tasks.holdOut` | Last for some time. |
| `list[].tasks.holdOut.seconds` | How long to last, in seconds. |
| `list[].tasks.holdOut.toTheEnd` | true: it goes on until the time is up, even with no enemy left. Otherwise it is also won by beating them all. |
| `list[].arena` | What is special about the arena. |
| `list[].arena.body` | What is in the middle: "planet", "star" or "blackHole". Any of them if left out. |
| `list[].arena.shower` | The rocks fly in from outside, all one way. |
| `list[].arena.storm` | The shower gets worse and worse. |
| `list[].arena.storm.seconds` | It is at its worst after so many seconds. |
| `list[].arena.storm.asteroids` | How many times the usual number of asteroids there are then. The `rocks` of a level multiply this. |
| `list[].arena.storm.speed` | How many times as fast they fly then. |
| `list[].arena.storm.boulders` | Some of them are huge. |
| `list[].arena.storm.boulders.share` | The share of them that are (0 to 1). |
| `list[].arena.storm.boulders.radius` | [min, max] radius of those. |
| `list[].foe` | What its enemies are called, with a number after it. |
| `list[].score` | [min, max] balance score of each enemy, drawn from all ships. |
| `list[].flagship` | true: the flagship is among the enemies. |
| `list[].monster` | A huge ship among the enemies. |
| `list[].monster.ship` | Which ship it is: its id. |
| `list[].monster.size` | How many times as large and as heavy it is. |
| `list[].first` | When the first enemy comes, in seconds from the start (0 if left out). Does nothing without `every`. |
| `list[].every` | Seconds from one enemy to the next. They are all there from the start if left out. |
| `list[].levels` | The enemies that it brings, and how hard it is: easy, normal and hard, in that order. Left out, a mode has its own enemies for it. |
| `list[].levels[].skill` | How well computers fly the enemies: "easy", "normal" or "hard". |
| `list[].levels[].ships` | How many enemies there are in all, besides the flagship or a monster. |
| `list[].levels[].atOnce` | How many of them fight at the same time. When one is destroyed, the next comes in. |
| `list[].levels[].crew` | What the crew of the flagship or the monster is multiplied by. |
| `list[].levels[].power` | ...and its battery, with how fast that refills: with less it fires less often. |
| `list[].levels[].rocks` | How many times as many rocks there are in a storm, or on their way to a ship to protect. |
| `list[].levels[].*.one` | With one player on the team. |
| `list[].levels[].*.more` | How much more for each other player. |
| `convoys` | The transports of a convoy (of a mission, or of the campaign: campaign.json places[].options[].guards.convoy): unarmed, they fly straight across the arena from one gate to another. Whoever shoots one's engines out has it. |
| `convoys.radius` | How big one is. |
| `convoys.hp` | How much damage it takes. |
| `convoys.speed` | How fast it flies. |
| `convoys.first` | After how many seconds the first one comes in. |
| `convoys.every` | How many seconds later each of the others comes. |
| `convoys.aside` | How far from the surface of the central body they pass it, if the arena has the room. |
| `convoys.color` | Colour of their load, their way and their gates. |
| `tugs` | A wreck to tow away (of a mission, or of the campaign: campaign.json places[].options[].guards.tug), the line and the gates. A ship that comes close to it hooks it on. |
| `tugs.radius` | How big the wreck is. |
| `tugs.mass` | How heavy it is. A ship that tows it has as much more to push: the lighter the ship, the slower it speeds up. |
| `tugs.height` | How far from the surface of the central body it drifts at the start. |
| `tugs.reach` | How close to it a ship has to come to hook it on. |
| `tugs.line` | How long the line is, from the edge of the ship. |
| `tugs.snaps` | The line snaps when the ship is further away than this, as after a jump. |
| `tugs.turnMultiplier` | How fast a ship turns while it tows, next to how it turns otherwise (0.05 to 1). |
| `tugs.gate` | How big the gates are. |
| `tugs.fallsFrom` | As `height`, for a wreck that falls (50 or more, or it burns up at once). |
| `tugs.drag` | How much of its speed a wreck that falls loses each second, while nobody tows it (0 to 1). The more, the sooner it is down. |
| `tugs.color` | Colour of its lights and of the arrow to it. |
| `wards` | A ship to protect until its jump drive is ready (of a mission, or of the campaign: campaign.json quests.list[].steps[].fight.guards.ward), and the rocks that are on their way to it. |
| `wards.ship` | The ship (id) that it looks like. It doesn't fly, and has no weapons. |
| `wards.radius` | How big it is. |
| `wards.hp` | How much damage it takes. Only rocks hurt it. |
| `wards.height` | How far from the surface of the central body it is. |
| `wards.damagePerRadius` | How much damage a rock does to it, for each unit of the rock's radius. The rock breaks up. |
| `wards.rocks` | The rocks that are sent at it, one after another, besides those that are there anyway. None comes while there are 500 in all. |
| `wards.rocks.first` | After how many seconds the first one comes in. |
| `wards.rocks.every` | [at the start, near the end] how many seconds there are between them. |
| `wards.rocks.away` | How far from it they come in. The further, the longer the warning. |
| `wards.rocks.speed` | [min, max] how fast they are. |
| `wards.rocks.radius` | [min, max] how big they are. |
| `wards.rocks.boulders` | Some of them are boulders. |
| `wards.rocks.boulders.share` | The share of them that are: 0.1 is one in ten. |
| `wards.rocks.boulders.radius` | [min, max] how big a boulder is. |
| `wards.color` | Colour of its ring, its bar and the arrow to it. |

## `config/ships/index.json`

Which ships appear in the ship picker.

| Field | What it does |
|---|---|
| `ships` | Ship ids, in picker order. To add a ship, add its file to config/ships/ (Copy ship on a ship's page does both) and its id here. |
