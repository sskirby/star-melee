# Writing a pilot

A pilot is a JavaScript file that flies one ship in a duel. Its code decides ten times a second what the ship does. You
win if the enemy ship runs out of crew and yours is still there `match.endDelay` seconds later, so keep flying until then: `view.enemy` is
`null` by that time. If you are both destroyed, or nobody has won after `match.seconds`, it is a draw.

```js
let ship;

// Called once, before the fight. Optional.
function start(match) { ship = match.ship; }

// Called ten times a second. Answers with what to do until the next time.
function think(view) {
  const { me, enemy } = view;
  if (!enemy) return {};
  const aim = Math.atan2(enemy.y - me.y, enemy.x - me.x);
  const turn = Math.atan2(Math.sin(aim - me.angle), Math.cos(aim - me.angle));
  return { turn, thrust: true, primary: Math.abs(turn) < 0.05 };
}
```

`think` returns an object. What it leaves out counts as 0 or false:

| Field | What it does |
|---|---|
| `turn` | How far to turn, in radians: above 0 is counter-clockwise. The ship turns as far as it can until the next decision (`me.turnRate / 10`), and stops turning once it is there |
| `thrust` | Burn the engine, which pushes the ship the way its nose points |
| `primary`, `secondary` | Hold the key of that ability until the next decision |

## The rules of the fight

- x goes right and y goes up. Angles are in radians: 0 is along x, and they grow counter-clockwise. Units of length are the game's own, and times are in seconds.
- There is no friction: a ship keeps its speed and direction until something pushes it. The engine can't push it past `maxSpeed`, but gravity can. Nothing goes faster than `match.absoluteMaxSpeed`, and shots that would are slowed to it.
- The arena has no walls. A ship that leaves at one edge comes back at the opposite one. Everything in `view` is given at its copy nearest to your ship, so you can subtract places as if there were no edges.
- The planet, star or black hole in the middle (`view.body`) can't be destroyed. It pulls on ships, rocks and shots with `gravity`: the acceleration at a distance d is `gm * d / (d² + gravitySoftening²)^1.5`. Hitting it costs crew, often all of it.
- Near the body, inside `match.slingshot.radiusMultiplier` times its radius, engines are stronger and may go past top speed. The effect grows from nothing at that distance to `thrustMultiplier` and `maxSpeedMultiplier` at the surface. A ship that dives is also pulled harder there, up to `fallMultiplier` times.
- Ships start in orbit round the body, on opposite sides of it.
- Crew is a ship's health, and doesn't grow back by itself. Energy does.
- Using an ability costs its `energyCost`, and one that is held costs its `drainPerSecond` too. There is a short time between two uses. Some have more limits: `maxActive` is the most shots or drones you can have out at once, drones with `crewFromShip` take their crew from yours, and a shield or a buff can't be renewed while it lasts.
- Holding an ability's key uses most abilities again and again, but some differ. Type `channel` works only while its key is held. A beam with `firesOnRelease` and a shot with `holdCharge` charge while it is held, and go off when it is let go (a beam only if it is fully charged, or else nothing happens). A shot with `burstOnRelease` is fired once for each press, flies while the key is held, and opens when it is let go. Type `transform` works once for each press.
- Some abilities take aim by themselves, but most guns fire where the nose points.
- Rocks hurt ships that run into them, and stop shots. Power-ups help whoever touches them first.
- A star sends out flares: a wedge whose front moves outward and shuts down each ship it passes over, unless a shield or invulnerability is on. A black hole has two opposite jets, which push ships away. Both give a warning first (`view.hazards`). `match.flares` and `match.jets` say how large and strong they are.
- Some planets have an armed platform circling them, which belongs to nobody. It draws a line at the nearest ship within its range for a moment, and then fires a beam down it: get out of the line (`view.platforms`). You can shoot it down, but that doesn't win the fight. `match.platforms` says how far and hard it shoots.
- Some planets have a belt of mines circling them, which belong to nobody (`view.mines`). One is set off by any ship that comes within `match.mines.trigger` of it, and blows up `fuseSeconds` later. The blast hurts every ship within `blast`, and sets off the mines there. Shooting one blows it up at once, and so does an asteroid that hits it.

The two ships of a fight can be of the same kind or of two different kinds. Your pilot is tried out with some ships and then rated with **others**, so read
what your ship does from `match.ship`, and what the enemy's does from `match.enemyShip`. What each field of an ability means is in
[the config reference](../docs/config-reference.md#abilities), but for one name: the type that it calls `gamble` is `improbability` to a pilot. Angles in a ship's config are in **degrees**.

## What `start` is told: `match`

| Field | What it is |
|---|---|
| `ship`, `enemyShip` | The config of the two ships, as in `config/ships/`: `crew`, `energy` (`max`, `regenPerSecond`), `mass`, `radius`, `thrust`, `maxSpeed`, `turnRate`, `primary`, `secondary`... |
| `arena` | Its `width` and `height` |
| `step`, `stepsPerDecision` | How many seconds one step of the simulation takes, and how many of them go by between two decisions |
| `seconds`, `endDelay` | How long the fight may last, and how long you have to outlive the enemy |
| `gravitySoftening`, `slingshot`, `absoluteMaxSpeed` | See the rules above |
| `flares` | A star's flares: `spreadDegrees` (the whole width of the wedge), `reach` (from the middle of the star), `speed` and `thickness` of the front, `warning` (seconds), `disableSeconds` |
| `jets` | A black hole's jets: `width`, `reach` (from the middle), `push` (the acceleration at the start of a jet, which falls to 0 at its end), `warning` and `duration` (seconds), `precessionDegreesPerSecond` (how fast they turn) |
| `platforms` | A planet's armed platforms: `range` (it aims at a ship whose middle is nearer than this to its own; the beam goes as far from the muzzle, which is `r` ahead) and `width` of the beam, `damage`, `aimSeconds` (how long one aims before it fires), `aimTurnRate` (degrees a second that its gun still turns while it aims), `restSeconds` (between two shots) |
| `mines` | A planet's mines: `trigger` (how near a ship's hull has to come to set one off), `fuseSeconds` (how long until it then blows up), `blast` (how near a ship's hull has to be to be hurt), `damage` |

## What `think` sees: `view`

| Field | What it is |
|---|---|
| `time` | Seconds since the start |
| `me`, `enemy` | The two ships. `enemy` is `null` while it is cloaked and not close to you, and once it is destroyed |
| `body` | What is in the middle: `kind` (`planet`, `star` or `blackHole`), `x`, `y`, `r`, `gm` |
| `rocks` | The asteroids that can be hit: place, speed, `r`, and `hp`, the damage they take before they break |
| `shots` | All shots in flight: `id`, `mine`, place, speed, `r`, `damage`, `left` (seconds until it is gone, `null` if it stays until it hits something), `gravity` (does it pull on this shot?), `homing`, `shootable` (can it be shot down?) |
| `drones` | Fighters, leeches, boarders and the like: `id`, `mine`, `type`, place, speed, `r`, `crew`, `left` (seconds, or 0 once it is overdue; stands still for a leech on a hull), `returning` (is it on its way home?), `on` (the ship it is clamped to: `'me'`, `'enemy'` or `null`; nothing you fire touches it then, but a rock that hits it hard destroys it, and spares the ship) |
| `zones` | Fields that hurt or slow the enemies of whoever made them: `mine`, `look`, place, speed, `r`, `left` |
| `wells` | Small black holes made by an ability: `mine`, place, speed, `r` (what hits this is crushed), `gm`, `reach` (how far it pulls), `left` |
| `walls` | Pieces of a light wall: `mine`, from `x`, `y` along `dx`, `dy`, `left` |
| `hazards` | A star's flare or a black hole's jets, from the middle of the body. Empty while they are calm. `type` (`flare` or `jets`), `phase` (`warning` or `firing`), `left` (seconds of this phase), `angle` (the middle of the flare, or one of the two opposite jets), `front` (how far out a firing flare has come, or else 0) |
| `platforms` | Armed platforms round a planet, which fire at both ships: place, speed, `r`, `hp`, `angle` (where the gun points), `aim` (seconds until it fires, or 0 while it doesn't aim) |
| `mines` | A planet's mines, which go off at both ships: place, speed, `r`, `hp`, `fuse` (seconds until it blows up, or 0 while nothing has set it off) |
| `powerUps` | `name`, place, speed, `r`, `left` (seconds until it goes), `arriving` (seconds until it can be taken, 0 once it can) |

Place is `x` and `y`, speed is `vx` and `vy`, and `r` is the radius. `mine` says whether it belongs to you.

A ship has these besides its place, speed and `r`:

| Field | What it is |
|---|---|
| `angle` | Where its nose points |
| `crew`, `energy` | What it has left |
| `thrust`, `maxSpeed`, `turnRate` | What it can do right now, with all that changes them but the slingshot. `turnRate` is in radians a second |
| `ready` | `{ primary, secondary }`: has it been long enough since the last use? (It says nothing about energy.) |
| `shield`, `invulnerable`, `cloak`, `buff` | Seconds that each of these still lasts, or 0 |
| `boost` | The power-up that is still working for it: `{ name, left }`, or `null` |
| `charging` | Seconds until the beam it is charging is ready, or `null` |
| `charged` | How many seconds it has been charging a shot, or `null` |
| `channelling` | Is it using an ability of type `channel`? |
| `mode` | For a ship that transforms: 0 or 1 |
| `inverted`, `scrambled`, `frozen`, `shutdown` | Seconds that a weapon's effect still lasts, or 0. Inverted: left and right are swapped. Scrambled: so are the two abilities. Frozen: it can't turn. Shutdown: nothing works |

## What the code may do

It runs in an engine of its own, with plain JavaScript and nothing else: no network, files, timers, modules or page, and
no `Date`, `Promise`, `Proxy` or regular expressions. What it keeps in variables is there at the next decision, and gone
after the fight. `Math.random()` gives the same numbers in every fight.

- A decision may use 250,000 units of work, and loading and `start` ten times that. A function call takes one unit, and one round of a loop takes one or two, and each branch in it (`if`, `&&`, `||`, `?`) about one more. So a plain `for` loop gets about 125,000 rounds, and one that calls a function each round about 80,000. Functions can call each other about 150 deep. Async functions, generators, `import` and `export` don't work. It has 32 MB of memory, the engine's own included, and the code may have a million characters.
- If loading the code or `start` fails, the ship does nothing for the whole fight.
- If a decision fails or goes over a limit, the ship does nothing until the next one. (Code that crashes the engine itself flies nothing for the rest of the fight.) The result counts how often that happened.
- `log(...)` (or `console.log`) keeps up to 60 lines a fight, for you to read afterwards.
- A pilot is disqualified if its code runs for more than 15 minutes of processor time in all in one fight. The limit on work keeps you far from that, unless you have built-in functions go through huge arrays over and over.
