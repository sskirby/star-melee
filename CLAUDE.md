# Notes for Claude

## Tools

Node is pinned in `mise.toml` and managed with mise. Run Node tools through it
(`mise run <task>` or `mise exec -- node ...`) so you get the pinned version;
if Node is missing, `mise install` fetches it. **In the cloud** there is no mise, and its network keeps it out: run
`npm i --prefix /tmp/node node@<the version in mise.toml>`, put `/tmp/node/node_modules/node/bin` first in `PATH`, run `npm ci`, and then
what a task runs in `mise.toml` (`node tools/testing/test.ts` for `mise run test`). Tasks: `serve`, `build`,
`preview`, `test`, `unit`, `integration`, `untested`, `explore`, `typecheck`, `lint`, `format`, `simulate`, `pilots`, `arena-fights`, `bench`, `replay-fight`, `e2e`, `live`, `stamp`, `pr`, `before-after`, `tla`, `record-replays`, `rude-names-evals`, `code-stats`, `docs` (the ones that need packages run `npm ci`
first when the lockfile changed).

The game is built with Vite (`vite.config.ts`) into `dist/`, which GitHub
Actions deploys to GitHub Pages on every push to `main`. Libraries (three.js,
PeerJS) come from npm, pinned exactly in `package.json` and the lockfile, and
are bundled; nothing loads from a CDN. Add a library with
`npm install --save-exact`, any version only once it has been out for 7 days (`.claude/rules/libraries.md`). The JSON in `config/`
is bundled too: only `src/config/shipped-config.ts` imports it, and a new file there is added to its list. Whoever needs a file
reads it through a `ReadJson`, so that tweaks (`src/config/tweaks.ts`: a player's own, imported or an online host's) go on top. Those are the only way to mod the game: nobody edits the files of a built copy.

## Rules for some of the files

These are in `.claude/rules/`. Claude Code loads one by itself when you open a file it is about, but not when you only search or work in another checkout. So read
the one you need before you change such files, or review a change to them:

| Rule file | About |
|---|---|
| `browser-tests.md` | `e2e/`, `live/` |
| `config.md` | `config/`, `src/config/types.ts` and the other `-types.ts` there, `src/config/abilities/`: config files, their types and descriptions, abilities' fields. Renaming or removing a field needs a migration, or players lose their tweaks. |
| `design.md` | `src/sim/`, `src/config/abilities/`, `src/ai/`, `src/sound/audio.ts`, `src/sound/synth.ts`, the campaign and `config/`: how the owner wants the game to play and sound. Read it before proposing something new, too. |
| `drawing.md` | Anything with three.js: `src/render/fx/`, `src/render/views/`, `src/render/models/hulls/`, `src/render/render.ts` |
| `libraries.md` | `package.json`, lockfiles, `.npmrc`, workflows |
| `ui.md` | Menus, overlays, the HUD, `src/pages/` with its style sheets |
| `words.md` | `src/`, `unit/src/`: which word means what in each area, and words not to use for it |

## TypeScript

All code is strict TypeScript that Node and Vite run by stripping the types.
Use only erasable syntax (no `enum`, `namespace` or constructor parameter
properties) and import with the `.ts`/`.tsx` extension.

The comment at the top of each file in `src/` says what it is for. Read it before
adding to that file or writing a helper of your own.

### The directories of `src/`

In layers, listed here from the lowest to the highest: a file only imports from its own directory and from lower ones, which come before it in this list.
`mise run lint` refuses the rest. What a lower directory needs of a higher one it is given: `Game` hands the menu's `MatchFlow` an `OnlineRoom` (`src/match/online-room.ts`), and is itself handed its screens (`src/app/screens.ts`).
Where two directories need the same thing, it goes in one lower than both.

| Directory | Holds |
|---|---|
| `maths/` | Angles, curves, chance, hexes and small helpers that know nothing of the game |
| `browser/` | What the browser gives: storage, downloads, the screen, elements of the page |
| `config/` | The types of `config/`, loading and checking it, tweaks and migrations, abilities' fields, and what the config means by itself |
| `settings/` | A player's own preferences, keys and touch |
| `telemetry/` | Reports to GoatCounter and Sentry |
| `sim/` | The simulation of a fight |
| `ai/` | The computer pilot, and how the pilots written by others did |
| `fight-setup/` | What a fight of any mode is set up from: missions, teams, upgrades, where it is fought |
| `replay/` | Recording a fight, and playing it again |
| `render/` | Drawing with three.js: `views/` of what is in the world, `fx/`, `models/` with the `hulls/`, `textures/` |
| `sound/` | The synthesizer, which sound is played when, and the music |
| `campaign/`, `gauntlet/`, `leaderboard/`, `melee/` | The rules of these ways to play, with their screens in `ui/` |
| `match/` | From the menu to the result, whatever is played, and each mode's part of it (`modes/`) |
| `online/` | Playing over the network |
| `editor/` | The tweaks editor |
| `app/` | `Game`, which ties it all together |
| `ui/` | The menu, the HUD and the screens that all modes share. What such screens are made of: `ui/kit/` |
| `pages/` | Each page of the site and the code that starts it, laid out like the addresses (`/tools/usage.html`: `pages/tools/usage.html`, with `usage.tsx`), and what only these pages use (`shared/`, with `styles.css` and the theme of every page, `theme.css`). It is Vite's root |

The screens of a mode (`campaign/ui/`...) come between `ui/kit/` and `ui/`.

### The directories of `src/sim/`

In layers too, lowest first. What happens to a ship is below the projectiles and drones that do it, and what a ship does is above them.
Above them all, in `src/sim/` itself: `Fight`, saved worlds (`netstate.ts`) and `fight-cues.ts`.

| Directory | Holds |
|---|---|
| `space/` | Points, motion, straight paths and the arena that wraps round |
| `world/` | `World`, what is in it (`entities.ts`), and what all need to know: what anyone may ask of a thing (`bodies.ts`), who sits where, the plan of a fight, its theme and hazards, what waits for the end of a round (`turns.ts`), the camera (`framing.ts`) |
| `asteroid/` | Asteroids: where they come from, how they break |
| `ship/` | What a ship is, and what happens to it: its hull, engine, status effects, and what holds on to it |
| `projectile/` | Projectiles. Each way for one to behave has its file (`homing.ts`, `returning.ts`, `bomb.ts`...), and a projectile can have several |
| `drone/` | Drones: flying, fighting, boarding, docking |
| `field/` | Storms, light walls, singularities, tears |
| `beam/` | Beams and arcs |
| `hazards/` | What the arena throws at ships: flares and jets, mines, platforms, power-ups, a central body that changes |
| `claw/` | The claw on a chain, and what it carries |
| `gates/` | How ships come into a fight and leave it |
| `tasks/` | What a fight is about besides the others: a convoy, a wreck, a ship to protect, holding out |
| `abilities/` | What a ship does when its pilot presses a key: `use.ts`, and a file for each ability type that takes more than a line. What it leaves behind by itself: `gear.ts` |
| `turn/` | The ships' turns in a step, and how the flagship fights |
| `encounters/` | Everything that meets: bumps, projectiles that hit, and damage to any kind of thing |

A function lives with its subject, which comes first after the world: **the world, its subject, whoever else is involved, then settings and numbers** (`afflict(world, p, s)`). Whose doing it was, if that is only for the record, comes last.
Its subject is whoever acts, if one does something to another; the one it happens to, if anything could be the cause (`damageShip(world, s, amount, { from })`); and whoever makes it, for
what makes something new, which lives with what it makes (`spawnProjectile(world, owner, ...)`, in `projectile/`), or with what leaves it behind (`projectile/payloads.ts`, `abilities/gear.ts`).

### The directories of `tools/`

`tools/` is the outermost layer: what we run from a command line, for the game or for the project. It may use anything, and nothing else uses it: `mise run lint` refuses that
(but for tests about the tools and CI). When `src/`, `pilots/`, `services/`, a config file or any other test needs something from a tool, move that to where it belongs.
A test may be run by a tool, and a config file may start one.

| Directory | Holds |
|---|---|
| `fights/` | Fights without graphics: the balance simulator, the timing of a step, playing a reported fight again |
| `lint/` | The linter, and its larger rules |
| `patrols/` | What the patrols (below) choose their work with, renaming by type, and evals of the cold reader |
| `pictures/` | Stills and clips of the game: the `/verify` kit, before and after, the demo reel, the icons |
| `pull-requests/` | Stamps, waiting for CI, the merge queue, and what comes after a merge |
| `testing/` | Running the tests, sharing them out on CI, finding what they miss, the TLA+ models |

The dev server, the docs and the check of new libraries are in `tools/` itself. Their tests are at the same paths in `unit/tools/`.

### Where new code goes

- **Simulation step:** a plain function taking the world first
  (`advanceProjectile(world, p)`), in the directory of its subject (above). The `World` class
  (`src/sim/world/world.ts`) holds the state and what every body shares (gravity, movement).
  `Fight` (`src/sim/fight.ts`) extends it with how a fight starts, the order of a step and who wins:
  create a `Fight`, and take a `World`. What hurts any kind of thing (`Target`) calls `world.damage(...)`. Types of ships, projectiles, drones and events:
  `src/sim/world/entities.ts`.
- **Menu, matches and online play around the fights** (picks, who is ready, starting and ending matches, pausing, leaving):
  `MatchFlow` in `src/match/match-flow.ts`, which never touches the page. Going online and leaving: its `goingOnline` (`src/match/going-online.ts`). Who sits down for a melee, on which side and with which ships: its `seating` (`src/melee/melee-seating.ts`). What needs the page: `Game` (`src/app/main.ts`), which extends it.
- **What is played by, whose it is, how it is tweaked, and whether two players have the same:** the game's `ruleset` (`src/match/ruleset.ts`). Don't compare configs by hand.
- **Who flies in a fight, and what they are called:** the game's `flyers` (`src/match/flyers.ts`), set as the fight begins (`newWorld`). Don't write "P2" or "Player 2" for one of them by hand.
- **What only one mode does** (how it starts, what comes after a fight, who won, its own keys): its file in `src/match/modes/`, on `GameMode` (`mode.ts` there), not `MatchFlow`.
  How it looks (its part of the menu, the screen between two fights, the result and its buttons): `ModeScreens` (`src/ui/kit/mode-ui.ts`), in the `ui/` of its mode's directory.
- **New way to play:** those two files, a `ModeId` (`src/match/modes/mode.ts`), the object in `MatchFlow` and its line in `picked`, and its line in `src/ui/mode-screens.ts`. A tab of
  its own on the menu also takes a `Mode`, with its line in `ABOUT` and its place in `TABS` (`src/config/modes.ts`). Online, also a `MatchMode`
  (`src/config/modes.ts`) and what `beginMatch` (`src/online/online.ts`) does for it.
- **Something new for players to choose or change** is one of three things. What everyone in an online match must have the same is never a setting:
  - **A setting** is one player's own preference (camera shake, volume, keys, name). It is set directly on the Settings page or its Keys page, never in the tweaks editor, and online everyone has their own.
    A new one goes in `src/settings/settings.ts`. (What only sorts or filters a list stays beside that list.)
  - **A match option** is what to play next (a melee's sides, its hazards and special rule), picked on the menu and shared online (`src/melee/arena-choice.ts`, `src/melee/melee-seating.ts`).
  - **A tweak** changes the game's content and rules (ships, physics, costs, sounds): a field in `config/`, changed only in the tweaks editor, never on the Settings page.
    Online the host's count for everyone, but for `sound.json` and `net.json`, of which everyone keeps their own (what both need of the host's `net.json` comes with the start of a match: `pickTuning`).
- **A key on a screen** (not one that flies), and the button that does the same: `ScreenKeys` (`src/app/screen-keys.ts`), by `src/match/screen-keys.ts`. The button's label then shows the key by itself.
  Which of two uses of one key wins, and whether a use still has its key: `src/config/key-priority.ts`.
- **Watching a fight again** (the replay and the highlights): `Rewatch` in `src/app/rewatch.ts`, which `Game` has as `rewatch`.
- **HUD:** what it is made of in `src/ui/hud-ui.tsx`, and what changes on it every frame in `src/ui/hud.ts`, which writes to the page itself.
- **Campaign:** `Campaign` (`src/campaign/campaign.ts`) holds the state, the map and what is done at its places. What is about one subject is in a file of its own, as functions that
  take the campaign first (`wayOf(c, patrol)`): how the ark moves (`src/campaign/ark-moves.ts`), its ships (`src/campaign/fleet.ts`) and what an improvement, a perk or a mod changes about those there are (`src/campaign/refits.ts`), aces, blueprints and probes, its fights (`src/campaign/campaign-fight.ts`) and how they ended (`src/campaign/fight-result.ts`), how the Dominion's ships go about (`src/campaign/dominion.ts`), quests, factions, the market, rivals... What the screens say: `src/campaign/campaign-words.ts`, the buttons of the map, and why there is none: `src/campaign/map-actions.ts`, and of a fight `src/campaign/fight-words.ts`. Ask `c.powers` what the ark's working mods add up to (`ArkPowers`, `src/campaign/ark-powers.ts`).
- **Computer pilot:** `src/ai/ai.ts` for how it flies, `src/ai/<ability type>.ts` for when it uses each ability, and
  `src/ai/threats.ts` for what it sees coming. Give a new threshold a named constant at the top of the file.
- **Our services on Cloudflare** (the leaderboard, the usage database): each in its own folder in `services/`, which takes nothing from another's. In it, a folder says where the code runs: `cloudflare/` (the Worker and its database) or `github-actions/` (what its workflows start). What any of them may need goes in `services/shared/`: `services/README.md`.
- **Pilots written by others** (AI models): `pilots/README.md`. Their code only ever runs in the sandbox of `pilots/guest-pilot.ts`. A new kind of
  thing that they should know of goes in `pilots/pilot-view.ts` and `pilots/PILOTS.md`. The page where they fight: `src/pages/arena.tsx`.
- **New kind of thing in the world:** its type in `src/sim/world/entities.ts`, its list on `World`, its line in `THINGS` (`src/sim/world/things.ts`: what online play
  has to know of it), a view class in `src/render/views/` and its line in `VIEWS` (`src/render/views/index.ts`). Any other new field of `World` has a place in `FIELDS`
  (`src/sim/world/things.ts`), which says if a saved world has it: it must, if the fight goes on differently without it. The type check fails until all are there (but it can't see a private field).
- **Task** (what a fight is about besides beating the others): a file of its own in `src/sim/tasks/`, with its `Task` and a line in `TASKS` (`tasks.ts` there), its plan in `WorldOptions`, and its set-up
  and its turn in `Fight`. What is told over the fight: `TOLD` (`src/melee/goals.ts`) for a goal of a melee, and `TO_DO` (`src/campaign/fight-words.ts`) nearly anywhere else. Then how a mission has it: its numbers in `MissionTasks`
  (`src/config/mission-types.ts`), and the plan that they make in `missionPlans` (`src/fight-setup/mission-plans.ts`). A fight of the campaign is still set up by itself, in `specialRules` (`src/campaign/campaign-fight.ts`; how it went: `TASK_RESULTS` in `src/campaign/fight-result.ts`).
- **Mission:** an entry in `config/missions.json`, with its tasks and their numbers, for a melee as its `playedBy` says. The gauntlet names those it has, with the numbers it has differently, in `missions` of `config/gauntlet.json`.
  A mission of two teams also needs its id in `TEAM_MISSIONS` (`src/config/mission-rules.ts`), and the usage service has to know that word first (`services/usage/README.md`).
- **Ability type:** the steps at the top of `src/config/abilities/index.ts`.
- **Hull type:** the steps at the top of `src/render/models/hulls/index.ts`, with the parts in `src/render/models/parts.ts` and the curved shapes in `src/render/models/shapes.ts`.
- **Test:** `unit/`, `integration/` or `e2e/`, by the rules under "Where tests go" below.
- **Simulation test:** at the path of the file it is about, in `unit/src/sim/`. It may use all of the simulation. Set up worlds
  with `duel`, `run` and `hold` from `unit/src/sim/arena.ts`, and get an ability as its
  exact type with `ability(cfg, slot, type)` from `unit/support/helpers.ts`.
- **Online play** (`src/online/online.ts`, whose header says which file has each subject): `unit/src/online/online.test.ts`, and `online.<subject>.test.ts` beside it (leaving, lag...), or the file named after the one with that subject (`guest-seat.test.ts` for a lost guest), with a `room` of players from `unit/src/online/room.ts`,
  for the rules. What a player sees and presses, in `integration/online/screens.<subject>.test.ts`: the real `Game` in a room with
  stand-ins. What only one mode does online: `src/online/melee.ts` and
  `src/online/online-gauntlet.ts`, in `unit/src/online/melee.test.ts` and `unit/src/online/online-gauntlet.test.ts` (with `online-gauntlet.<subject>.test.ts` beside it), and on the screens in `integration/online/gauntlet.test.ts`. The Play online dialog (`src/online/online-lobby.ts`), and what is counted and reported (`unit/src/telemetry/fakes/reports.ts`), in `integration/online/dialog.<subject>.test.ts`.
  How both screens play the same match (`src/online/host-ticks.ts`), in `unit/src/online/host-ticks.test.ts` and `host-ticks.<subject>.test.ts` beside it. What another browser sent is checked in `src/online/received-checks.ts`.
  How fast a match plays when the network or a page lags: `src/online/pacing.ts`, in `unit/src/online/pacing.test.ts`.
  The host's config editor, in `integration/online/tweaks.test.ts`. Only what needs the page (layout, sound,
  touch, drawing) goes in `e2e/online/online.spec.ts`.
- **Test of what is in the 3D scene, and how it moves:** the real renderer runs in Node too, all but the drawing itself:
  `setRendering(true)` on the game of `integration/support/bare-game.ts`, in `integration/render/`, by subject. That
  the shaders compile: `e2e/render/effects.spec.ts`. In a browser: its pixels, and what only a real GL knows (draw calls, GPU memory, shaders).
- **Test of a menu, a result screen, the keys or the flow of a match:** the real `Game` runs in Node with
  `openGame` from `integration/support/bare-game.ts`, without a page or an imitation of one, in `integration/ui/menu.test.ts`, `integration/match/match-flow.test.ts`, `integration/match/results.test.ts`...

### Code that reads well

Somebody should follow a function without opening what it calls. The review holds new and changed code outside the tests to this (tests have rules of their own, below):

- **One level of abstraction:** a function either lists named steps or does the work of one step. What decides which effect an event gets doesn't also work out a spark's speed.
- **A name says what happens, and all of it:** `replaceLostAsteroids`, not `updateAsteroids`. If a function does something its name doesn't say (`pay`, which also refuses), rename or split it.
  A comment that has to explain a name asks for a better one.
- **A step gets a function of its own when its name says more than its code.** If readers have to open it to know what it does, mend the name or put the code back.
- **Don't bury the lede:** the caller comes first and its steps below it, in the order it calls them, so that a file reads from the top down. What a file is for comes before its helpers. A function that several others use may stand anywhere. `mise run lint --fix` moves those that only one uses.
- **No bare `true`, `false` or `null` among other arguments** (`destroyAsteroid(world, a, false)`): write two functions, or a named option (`{ canSplit: false }`).
  `mise run lint` finds those of our own functions.
- **At most six parameters.** Values that always travel together are a concept: name it.
- **One word, one meaning** within an area, and one word for one thing: `.claude/rules/words.md`.
- **Split a file before you add a new subject to it.**
- **Export only what another file uses.**

Older code breaks some of these. Keep to them in what you write or change, and leave the rest of the file for a change of its own.

### Habits

- A pattern is used everywhere it fits or nowhere.
- Look for a well-known library before writing a general-purpose helper.
- Docs say what something is and how to use it, not what was found broken.
- When you meet the same kind of mistake for the third time (in this PR, the backlog, the history or your notes), fix it, and propose a check that finds the next one (lint, a test, a type) rather than another written rule.

### Use these instead of writing the maths out

`mise run lint` finds the plain cases of full turns, degrees, speeds, ramps, waves over `time`, clamps between two numbers and `as Radians` written out by hand, and hex colours
in class names. It says what to write instead, and `--fix` does the simple ones. Where the plain sum says it better: `// lint-ok <rule>: <reason>`. What it can't see:

- **Angles** (`src/maths/angles.ts`) are `Radians` in the simulation and `Degrees` in config, converted with `toRadians`. Do arithmetic with the helpers (`turned`, `times`, `turnIn`...).
- **Moving bodies** (`src/sim/space/motion.ts`): `turnToward`, `kick`...
- **The side of a ship or of anything else** (`src/sim/world/sides.ts`): a `Side`, compared with `OURS`, `THEIRS`, `BLUE_TEAM`, `ORANGE_TEAM` or `NO_SIDE`, never with 0, 1 or -1, and never by its truth (`if (side)`). `mise run lint` finds those by the name of the value, here and for players.
- **Who plays** (`src/config/players.ts`): a `PlayerNumber`, compared with `PLAYER_1`, `PLAYER_2`, `HOST` or `SPECTATOR`, and the other one is `otherPlayer(p)`. Ask an online game `isHost`, `isGuest` or `watching`, and the menu `decides`: offline or the host.
- **Which ship of a fight** (`src/sim/world/seats.ts`): a `ShipNumber`, its place in any list that has one for each ship. Who flies it: `playerAt(ship)`. A player starts in `shipOf(player)`, and may take over another.
- **Distances and positions** (`world.arena`, `src/sim/space/arena.ts`): the arena wraps
  around, so never subtract coordinates or use its width and height yourself.
- **`sin`, `cos`, `atan2`, `exp` and `hypot` in the simulation and the computer pilot**
  (`src/maths/trig.ts`): `Math`'s round differently on other processors or browsers, which changes fights.
- **Chance outside a fight** (`src/maths/chance.ts`): `chance`, `newSeed`. `Math.random` is only for what looks or sounds random, and the simulation has `world.rng`.
- **Beams and other straight paths:** `Ray` (`src/sim/space/ray.ts`).
- **Clamps between named bounds:** `clamp` (`src/maths/util.ts`).
- **Pulses and smooth following** (`src/maths/curves.ts`): `wave`, `approach`..., not a bare `Math.sin(t * ...)`.

When you move simulation maths into a helper, keep the order of its
floating-point operations, or the saved fights change.

## Show options before building

Before building a new feature, or a change to look, sound, feel or how something plays, show the owner two or three options first,
as quick mockups, clips, sound samples or a short comparison, with one recommended, and build the one they pick.
Skip this when they have already said exactly what they want, and for routine tooling, docs, tests and bug fixes,
unless the fix itself needs such a choice.

## Changing the whole codebase

Before a clean-up that goes through most of the code:

1. List every rule it is to apply, and ask the owner if there are more, so that the same files aren't gone through twice.
2. Let a script or `mise run lint --fix` do what it can.
3. Do one directory first. Tell the owner what it cost (an estimate will do) and what the rest would, with the worst places first. Go on when they say so. Once all the code passes, turn on a lint rule for what should stay so.
4. If you use helper agents, give each a whole directory and all the rules, not one function or one rule: loading the code is much of what they cost.

Any other choice you offer that would probably cost over $50 says so, too. Stop and ask once it has cost twice what you said.

## Tests

Every bug you fix, whoever found it, needs a test that fails without the fix.
Changing an existing test is fine as long as it still covers what it did.

Cover all behaviour with tests, each at the lowest level that still covers it: a plain function, then a
`World`, then the whole game in Node (`integration/support/bare-game.ts`), and a browser (`e2e/`) last, as that costs CI by far the most.
A browser test is for what only a browser does (layout, styles, pixels, focus, touch, sound, loading the
page), and for one happy path through each screen, which shows that its buttons are connected. Don't add a DOM
emulator (jsdom, happy-dom): it is several times slower than testing without a page.

CI runs these on every PR, except where noted. In a new checkout, run `mise run install` first.

- `mise run typecheck`
- `mise run lint`: maths and colours written out by hand, tests that wait for time to pass, imports from a higher layer of `src/` or from `tools/`, and tests whose imports, or a unit test's name, go against "Where tests go" (`tools/lint/lint.ts`).
  Also words that have given way to another (`tools/lint/retired-words.ts`), functions above the only one that uses them (`tools/lint/callers-first.ts`; not in tests), a bare `true`, `false` or `null` among arguments (`tools/lint/bare-flags.ts`; not in tests), a side or a player compared with a bare number (`tools/lint/bare-numbers.ts`; not in browser tests), files of more than 1,500 lines (those in its `TOO_LONG` are to be split: take one off once it is, and add none), and, by Biome (`biome.json`), a parameter that is given another value, what is never used, a ternary inside another, a negation with an else,
  more than six parameters (but in models and textures) and a function of more than 60 lines (but in tests, models and textures).
- `mise run format`: [Biome](https://biomejs.dev) lays out the code (Prettier's style, 120 characters, single quotes: `biome.json`). Run it before each commit; CI only checks.
  It leaves the length of comments and strings to you. Pilots written by AI models stay as they came.
  To blame a line on whoever wrote it, not on the commit that first formatted it: `git blame --ignore-revs-file .git-blame-ignore-revs <file>`.
- `mise run test`: unit and integration tests, or those in the files and folders it is given (`mise run test unit/src/sim`). `mise run unit` and `mise run integration` run one kind. The browser tests are `mise run e2e`.
- `mise run untested`: not on CI. Breaks what your branch changed in `src/` in small ways, and lists what the tests about those files don't notice (`tools/testing/untested.ts`). The review runs it too, and
  records on the PR how much it found: `mise exec -- node tools/testing/untested-record.ts sum` adds that up.
- `mise run e2e`: browser tests (`e2e/<area>/*.spec.ts`, Playwright) on a build of
  their own. Run `npx playwright install chromium` once first. A server already on
  their port is tested instead, whatever it built, so set `E2E_PORT` to run them
  in two checkouts at once.
- `mise run live`: plays the live site, also as a player does (`live/as-a-player.ts`), and checks that Sentry and GoatCounter take its reports
  (`live/site.spec.ts`). CI runs it after each deploy, and on PRs that change it.
- `mise run tla`: checks the models of online play (`tla/README.md`). CI runs it only when
  the models or what checks them change (the `changes` job in `.github/workflows/test.yml`).

The owner wants the whole wait on CI under two minutes; it was about three in December 2026, so add nothing slow. Its browser tests are shared out by how long the slow ones take: when the `ui` jobs
end far apart, note the times again with `mise exec -- node tools/testing/e2e-part.ts times <ids of three green runs>`.
For the `unit` jobs it is `mise exec -- node tools/testing/unit-part.ts times`, on an otherwise idle Linux machine. To wait for a PR's CI, run `mise run pr ci <number>` instead of polling GitHub or
reading logs: it ends when CI does, and shows each failed test with its error, and whether it is flaky.

Whatever a command prints stays in an agent's context, so ours print little when all is well: the tests, only
their failures and totals. Keep new tools that way. If you don't know how much another command prints, send it to a file and read the end.

### Where tests go

| Directory | Holds |
|---|---|
| `unit/` | Tests of one file, at its path: `unit/src/sim/claw/claw.test.ts` for `src/sim/claw/claw.ts`, `unit/tools/pull-requests/pr.test.ts` for `tools/pull-requests/pr.ts`. More of them for one file have a subject after a dot: `online.leaving.test.ts`. (`unit/ci.test.ts` is about `.github/workflows/`.) |
| `integration/` | Tests that play the real `Game` without a browser (`openGame`), in areas named like the directories of `src/`, each file after what the player does |
| `e2e/` | Browser tests, in the same areas |

- **Helpers** (set-ups, stand-ins in a `fakes/`) are beside the tests that use them: `unit/src/sim/arena.ts`, or `<topic>.set-up.ts` for one topic, such as `unit/src/sim/tasks/wreck.set-up.ts` for fights over a wreck. Those that any test may use are in `unit/support/`, and those of the other two kinds in their own `support/`.
  Look there before writing one. Two that do the same job become one in the nearest place both may import from, but two that differ stay apart, rather than share a flag.
- **Imports go one way:** `e2e/` may use the helpers of `integration/` and `unit/`, and `integration/` those of `unit/`, never the reverse (but for the unit tests of such a helper, at its path: `unit/e2e/support/`). In `unit/src/` a test only imports what the file it is about may (the layers of `src/`, of which the simulation is one here), and helpers of its own directory or lower ones.
  A test that needs more is about a higher file, or an integration test. Areas of `integration/` and `e2e/` take nothing from each other.

### Tests that don't fail by chance

- What the game draws by chance (`src/maths/chance.ts`) comes out the same in every run (`unit/support/chance.ts`, and `openGame` in the browser), so a test may use what it draws.
  A test that would fail on another draw should still say what it needs (which ships, which seed), or the next change to what is drawn breaks it.
  `CHANCE_SEED=random mise run test` (or `e2e`) finds those, and names the seed.
- Wait for the state you need, never for time to pass: `mise run lint` finds the usual ways to write such a wait. The one good reason is to see that something does *not* happen
  (`// lint-ok sleep: <what should not come>`). In a browser test that has to play on meanwhile: `tickUntil` (`e2e/support/fixtures.ts`). To measure that something is quick, use `cpuTime` (`unit/support/helpers.ts`), not the clock.
- A stand-in answers by who asks and for what, not by the order of the calls.
- `fetch` reaches nothing but this computer in the unit and integration tests (`unit/support/no-network.ts`), or a test of broken code would report to the real Sentry. What needs an answer gets a stand-in. A program that a test starts isn't held back: see that it has nothing to send.
- Tell the owner (in a project, the coordinator) of any test that fails and then passes with no change, with a link to the run.

### Tests that are easy to read

- **One test, one behaviour, named in plain words.** Somebody who reads only the names should learn the rules. A name with a `;` or several
  "and"s is several tests. Most tests need one to three assertions; look twice at more than five.
- **Group checks only where the set-up is slow**, about a second or more (flying a whole gauntlet, a build, a real git repository), and say so in a comment.
  Opening the game (`openGame`) takes about 20 ms and a `World` less than one: start afresh for each test.
- **Name the situation, not the steps to it.** Set-up that a few tests share goes in a function named after what it leaves
  (`choosing()`: the first fight is won and the offers are up), so that each test begins where its behaviour does. See `integration/gauntlet/coop.test.ts`.
- **No logic in a test, and readable before short.** A helper doesn't branch on a flag to set up another situation: that is two helpers, or a line in one of the tests.
  Repeat the calls of high-level helpers in as many tests as need them. What a row or a helper takes has one shape, never "an id or a whole config".
- **Compare words with plain strings.** For the screens of the real game: `p.assertSays(id, ...parts)` (in that order), `p.assertStarts`, `p.assertNeverSays`, `p.title(id)`
  and `p.facts()` (`integration/support/bare-game.ts`). Elsewhere `assert.equal`, `assertSays` and `assertStarts` (`unit/support/says.ts`), or `includes` with the text as the message. A regex is for a real pattern, and short.
  Reading the HTML goes in a named helper (`highlighted(p)`).
- **The same check on many inputs** is a table and a loop that makes a test of each, with its own name (`ODD` in `unit/src/campaign/rival.test.ts`).
- When you split a test, keep every check it made. What gets lost easily: a value that was read *before* the event (points before the lost
  fight); what shows that nothing happened (`picked` is empty again once the next fight starts, so check that it hasn't); and which one of several
  was used (the second ship, where a mistake would take the first). If in doubt, break the code and see that the new test fails as the old one did.

### When a change needs more than a test

- **Fights go differently** (a rule, the AI, a ship's stats): run
  `mise run record-replays` and commit `unit/golden/replays.json`. If you
  meant to change no fight, the replay test failing means a bug, unless you added
  a ship or changed `hashWorld`.
- **An ability, a weapon or a rule** changes: try it on every ship it touches, flown by the computer, with `node tools/fights/simulate.ts 40 <ship>`, here and
  on `main`. Look at the win rate and at "special unused": the pilot often stops using an ability that has changed. If a balance shifts that nobody asked
  to change, ask the owner.
- **What a campaign keeps** changes (`src/campaign/campaign.ts`, `src/campaign/parse-campaign.ts`, `src/campaign/saved-campaign.ts`): one saved by an older release must still load, also in the middle
  of a fight. `unit/src/campaign/saved-campaign.test.ts` does that with real ones. The comment at its top says how to add one that has what is new. Never change the old ones.
- **Online messages** are sent, received or acted on differently (`src/online/net.ts`, `src/online/host-ticks.ts`, `src/replay/packed-input.ts`,
  `src/online/online.ts` and what its header says is in files of their own, `src/online/online-gauntlet.ts`, `src/online/kept-seat.ts`, `src/online/received-checks.ts`, `src/match/match-flow.ts`, `src/match/going-online.ts`, `src/melee/melee-seating.ts`): if `tla/README.md` says a model covers them, change the model
  to match and run it.
- **Messages, world snapshots or the simulation's rules** change: raise
  `PROTOCOL_VERSION` (`src/online/protocol.ts`). Players on different releases are told to reload anyway, but a guest
  who reloads mid-match into a newer one plays on with the host's older copy, unless the version differs. No test notices.

- **The gauntlet's balance or points** change so much that new runs can't be compared with old ones: raise `SEASON`
  (`src/leaderboard/sent-run.ts`), which starts a new shared leaderboard. A run on that list is played again by GitHub on the release it was
  played on, so whatever a gauntlet fight starts with has to come from `GauntletRun.start` (`services/leaderboard/README.md`).
  Smaller changes need nothing: the balance version on each run is counted from git (`src/leaderboard/balance-version.ts`).

### Random-case tests

A rule that must hold for any input (a round trip, both players ending in the same fight) can be a
property: `<file>.property.test.ts` beside the file's other tests, with `check` from `unit/support/property.ts` (fast-check). They
run with the unit tests, on the same cases every time. After changing what one covers, also run
`mise run explore`, which tries 50 times as many new ones. Keep a case it finds as an ordinary test.
What a player can do in the campaign is in `unit/src/campaign/random-player.ts`: add whatever is new there.
A rule about one situation is better as one from the start.

## Reviewing a change

Run the `/adversarial-review` skill (`.claude/skills/adversarial-review/SKILL.md`)
on every PR before reporting it ready, whatever it changes: independent reviewers
look for problems, other agents try to disprove each one, and the survivors are
posted on the PR and fixed. The skill says how many agents a change needs, and on which models.
Bugs that were already on `main` and aren't worth fixing in the PR go on the
backlog (GitHub issues labelled `backlog`) and are listed in the report.
Then run `/verify`, on the code as fixed.

## Verifying a change

Run the `/verify` skill (`.claude/skills/verify/SKILL.md`) on every PR before
reporting it ready: play the change in a real browser, look at it, and attach
stills or a short clip to the report. It runs on `tools/pictures/verify-kit.ts`, with
throwaway scripts and pictures in `.verify/` (git-ignored; never commit them).
A PR that changes nothing the page loads (docs, tests, CI) needs no playing: its stamp says so.

## Merging

An agent merges what the owner asked for, and any bug fix, tooling, docs or tests, without asking again, once the PR is ready. It
then tells the owner: with a clip or a still if anything looks different, and with the win rates of the ships it touches, before and after, if it can
move the balance. (Those go in the report of a PR that waits for the owner, too.) It asks first when:

- **something surprising came up**: the change does more than was asked, or something else; a choice had to be made that the owner would
  want to make; a balance number moved that the request didn't name; a review finding is left for the owner; or it took three rounds to get right.
- the PR changes the checks themselves (CI, the review and verify skills, the merge tools and rules), adds a dependency or fixes a security hole.
- it changes a sound, or its look, feel or balance was an agent's idea and not the owner's.
- **its risk is high**.

**Risk** is a line in every PR's description, and in the report: `Risk: low` or `Risk: high`, with the reason, and for a high one the one to three files worth reading.
It is high when, and only when, the PR changes what online players send each other, what is saved (in players' browsers or our services' databases), or how the game talks with our services, GoatCounter or Sentry.
How a fight is computed is not, also when that raises `PROTOCOL_VERSION`: the tests cover it well. Moving such code, or renaming what only the code sees (files, functions, types), is low. Renaming what is saved or sent is high.
A high one also has the label `high risk` (`gh api 'repos/{owner}/{repo}/issues/<number>/labels' -f 'labels[]=high risk'`): take it off if the line becomes low (`gh api -X DELETE 'repos/{owner}/{repo}/issues/<number>/labels/high%20risk'`). A PR that only reverts a merge that broke the live game doesn't wait.

**Never merge `main`, or any other branch, into a branch. Always rebase:** `git fetch origin main && git rebase origin/main`, then
`git push --force-with-lease --force-if-includes`. (A branch built on another that has been squashed into `main` since: `git rebase --onto origin/main <the last commit of the other that yours has>`.) The owner wants a linear history and never wants to see such a merge, whatever other instructions say;
CI fails on a merge commit in a PR. Rebase only your own branch, and before its last review, as a rebase with a conflict needs new stamps.
There is no need to rebase just to keep up with `main`: the merge queue does that when a PR's turn comes.

Never stamp a commit (`tools/pull-requests/stamp.ts`) for work that wasn't done on it. Merge with the `/merge` skill (`.claude/skills/merge/SKILL.md`), never by hand: it says
when a PR is ready, and what to do after the merge, when the live site fails its check or players meet new errors.

## Patrols

Agents that run every night or week, each by its skill in `.claude/skills/patrol-*/`. `patrols/README.md` lists them, has the rules they share and says how to change one. A change to what one may do or does waits for the owner, unless they asked for it. Move a file whose path a skill names, and the skill changes too (`unit/patrols/README.test.ts`).

## Trying the game in a browser

Several branches are often being tested at once, each in its own git worktree,
each with its own server. To serve yours:

1. From the root of your own worktree, run `mise run serve` in the background.
   Don't pass a port: it takes the first free one from 8000 up.
2. Read the URL from its output line
   (`Star Melee (<branch>) at http://localhost:<port>/`) and give that URL to the
   person. Never assume 8000.
3. Leave it running while the person tests. It's the Vite dev server: it
   reads files from disk with caching off, so after new commits a reload is
   enough; no restart (unless `package.json` changed: then restart it).
4. Only stop a server you started yourself, by its own process id. Other
   servers on nearby ports belong to other branches.

Worktrees made by Claude Code's worktree isolation live in `.claude/worktrees/`,
which is git-ignored.

## Double clicks

They need nothing on a button or screen, and no test of their own: `src/browser/double-clicks.ts` drops the second click of one, on the whole page,
unless what the first was on is still there. Only a button that stays but is then for something else (an ace's perk, for the next ace), **and does what can't be undone**, needs a
`data-for` that says for what. A double click that is easily undone (✕ on a computer in a melee, "Lead") is no bug: don't fix, report or test it. What can't be undone and is easily pressed by mistake is a `HoldButton`.
In browser tests every click counts, unless the test calls `doubleClicks(page)` before `openGame`.

## Supported screens

- **Computers:** screens of 1024x768 and up, in a window of at least 1024x650 (the browser's own bars take the rest).
- **Phones, held sideways:** those sold since 2022. Check at 667x311 (iPhone SE: the narrowest) and 756x308 (Android phones before they go full
  screen: the lowest), which is what their browsers leave. Upright, the game only asks to be turned.
  The iPhone SE is about 2.5% of phones in North America and Europe (2026). If keeping it working gets in the way, the owner would rather drop it: ask.
- **Tablets, held sideways:** all, as they are larger than those.

Check a layout with its longest texts: a line in `e2e/ui/layout.<part of the game>.spec.ts` does it for a whole screen, at all these sizes. A layout fault that only shows on a smaller screen or in a smaller window is not a bug: don't fix it, report it or put it on the backlog, and don't write
tests for such sizes. (Keep those there are, unless they get in the way.)

## Usage and error reports

`src/telemetry/telemetry.ts` counts visits and matches (GoatCounter) and reports errors,
load times and per-match frame rate (Sentry, project `star-melee`). Only the
live site reports, never under a test browser (`navigator.webdriver`); add
`?telemetry` to the address to try it elsewhere. The UI tests' `context`
fixture (`e2e/support/fixtures.ts`) answers every GoatCounter and Sentry request, so
no test sends a real report even with `?telemetry`. Only the check of the live site does, under
Sentry's environment `live-check`. Count a new kind of event with `countEvent(name)`.

How each match is played (its options, the settings and tweaks, every ship and how it did) goes to a database of our own: `services/usage/README.md`.
A new match option needs a place there, in `src/match/match-usage.ts`: a column, or a line in `otherOptions`. A new setting or tweak goes along by itself.
What happens in online games goes there too, step by step from both browsers: `note` (`src/online/online-log.ts`), next to the `countEvent` of a new way for one to fail.

The owner relies on these reports to see how the game does, so report whatever goes wrong, and keep the noise out:

- **An error** (`reportError`) is only for what we alone can mend, by changing code or configuration: a bug, a broken file,
  a matchmaking server that is down.
- **What a player can mend goes to Sentry's logs** (`reportPlayerProblem`): a wrong room code, an old copy of the game, a
  dropped connection, a browser without WebGL. Tell the player what to do, too. Kinds of online failure are sorted in
  `PLAYERS_TO_MEND` (`src/online/net.ts`).
- Not sure which? Report an error. Report a thing once, not every frame, and never what players typed or a room code.
- **What the game survives** (a picture that can't be made) is an error too, once a visit: `reportSurvived`. A new part that can break while the rest
  goes on gets a test in `integration/telemetry/broken-parts.test.ts`, which breaks it and looks at the report.
- **Every error says what the game was doing**: `nowIn` (`src/app/match-reports.ts`), with what led up to it: `leaveTrail`. Give both whatever would help to mend an error in something new.
  Its tags `visit` and `match` are `visit_id` and `match_id` in the usage service's database (`services/usage/README.md`).
- **An error in a fight brings its recording** (`src/replay/fight-report.ts`): `mise run replay-fight <issue, link or event id>` plays it again to the step that failed, by the release that sent it,
  or with `--here` by your code. Whatever else a fight comes to depend on besides `FightSetup` and what `Recording` takes down has to go in those, or it comes out otherwise.
  Fights by tweaked rules, and those that went on from a world the host sent, come without.
- **Before the game's code runs**, the page reports by itself: `src/pages/shared/page-start.js`, in plain old JavaScript.
- **Saving in the browser** goes through `keep` (`src/browser/storage.ts`), never `setItem`: it reports what the browser refuses.
