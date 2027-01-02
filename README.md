# Star Melee

**[Play it in your browser: sskirby.github.io/star-melee](https://sskirby.github.io/star-melee/)**

[Watch AI models fight each other](https://sskirby.github.io/star-melee/arena.html) with pilots that they wrote ([how it works](pilots/README.md)).

A browser-based, top-down 3D space duel. Two ships, human or computer controlled,
fight around a planet in a frictionless arena that wraps at the edges.

- **Crew** is health. It never regenerates; at zero the ship explodes.
- **Energy** regenerates at a different rate per ship and powers both abilities.
- Every ship has its own **thrust**, **turn rate**, top speed, mass and two abilities.
- The **planet** is indestructible and pulls on ships, asteroids and kinetic shots
  (inverse-square gravity). Energy weapons ignore gravity. Inside the dashed ring around it,
  a ship that dives falls faster, and its engine is stronger and can push it past its top speed, more the closer it gets: dive in and burn to slingshot out.
  A ship too deep to climb out gets an arrow showing which way to burn: mostly sideways, to spiral out.
- **Asteroids** orbit and collide. Shooting one flashes and darkens it; enough damage breaks it into smaller rocks that can be destroyed too. Destroyed rocks come back `asteroids.respawnDelay` seconds later (set `asteroids.respawn` to `false` to keep them gone).
  Each match has 10 to 20 of them, laid out one of two ways: a **belt** (a ring round the
  planet at a distance rolled per match, all orbiting the same way; ships that would start
  in it start just inside or outside it instead) or a
  **meteor shower** (rocks crossing the arena, all heading roughly the same way until the planet bends their course, with a new
  one coming in at the edge as each leaves; shot ones come back there too).
- Some matches are fought round a **star** or a **black hole** instead: denser than a planet,
  so they pull harder without being bigger, and each has a hazard you can see coming a few
  seconds ahead: the area it will hit is marked, and fills outward as a countdown. A star's
  solar flare swells on its surface, then erupts and disables every ship its front catches
  (a shield keeps it out). A black hole's ion jets point both ways along a slowly turning axis,
  and push ships, asteroids and kinetic shots away along them. Both burn up the drones they touch, and
  every homing missile, mine and nova bomb, whoever's they are, so a pilot
  in trouble can lose them there. A drone or limpet on your hull can also be
  scraped off on an asteroid: turn so that the rock hits it, and it takes the blow in your ship's place.
- About every second planet has a **defense platform** circling it, which is nobody's. When a ship comes inside its ring,
  it draws a line at it for a second and then fires a heavy beam down it, so fly out of the line, or lead your enemy in. It can be shot down.
- Three planets in ten have a **minefield**: a belt of mines that circle them and are nobody's. One goes off half a second after a ship comes
  inside its ring, which costs 3 crew to everybody close by and sets off the mines next to it. Shoot one from afar to clear the way, or as an enemy passes it.
- **Power-ups** drift in close to the planet, about as far from one ship as from the other: the first about
  10 seconds into a fight, and each one after that 30 seconds after the last is taken or gone. They circle
  slowly, move toward the nearest ship once one comes close, and leave if nobody takes them for 20 seconds.
  The first ship to touch one has it: a quarter of its crew back, a full battery that refills twice as fast,
  a shield, double damage or a burst of speed. A closing ring shows where one is about to be, and an arrow
  at the edge of the screen points to one that is out of view. Computer pilots go for them too. `powerUps`
  in `config/game.json` sets how often they come, how long they last and what each kind does; set `enabled`
  to `false` for a fight without them.
- **Every match looks different**: a new planet (rocky, ocean, ice, magma or gas giant), star or black hole,
  up to 25% bigger or smaller with gravity to match, a different asteroid field and a
  new sky. It all comes from the match seed, so a replay or an online match shows the
  same arena to both players.
- The camera follows the fight, zooming out as the ships separate.
- Two humans can share one keyboard; either side can be the computer.
- Every fight that you fly counts down 3, 2, 1, Go! first, out of your ship (with two at the keyboard, out of both), and again when it goes on after a pause, or once you take over another ship in the campaign. That goes for online matches too, for everyone at once. Meanwhile your keys are shown by your ship. Press one that flies and one that fires, one with each hand, and you skip the countdown: the fight starts as soon as everyone has. (By touch, push the stick and press a weapon's button.) `countdown` in `config/campaign.json` says for how long: 0 is not at all.

## Running it

The game is built with [Vite](https://vite.dev). The tools need Node, pinned in
`mise.toml`; with [mise](https://mise.jdx.dev) installed, `mise install` gets it.
The mise tasks that need packages run `npm ci` for you when `package-lock.json` has changed.

```sh
mise run serve      # dev server; or: npm start, or: node tools/serve.ts
# prints: Star Melee (<branch>) at http://localhost:8000/
```

`tools/serve.ts` takes the first free port from 8000 up, so each git worktree
can run its own copy at the same time (8000, 8001, 8002, ...). It prints the
branch with the URL so you can tell them apart. Pass a port to pin one
(`node tools/serve.ts 8005`). Caching is off, so a plain reload picks up
new commits after a `git pull`. To try it on a phone on the same Wi-Fi,
`mise run serve --lan` also listens on the local network and prints the
address to open (anyone on that network can reach it while it runs).

`mise run build` writes the finished site to `dist/`: the page, the game's script,
`config/`, three.js and React in a file each (which players keep from most releases to the
next), PeerJS, Sentry and the tweaks editor with its CodeMirror in files of their own
that are fetched when needed, and the stylesheet. Any static web server can
serve `dist/`; `mise run preview` (or `node tools/serve.ts --built`) builds and
serves it. Browsers won't load the scripts of a `file://` page.

All libraries come from npm at the exact versions in `package-lock.json`
and are bundled into the build, so the game never loads code from a CDN.
A new version has to have been out for a week before npm installs it here (`.npmrc`), and CI
checks that (`tools/library-age.ts`), so that a hijacked one is likely to be found first.

`mise run test` and `mise run simulate` match `npm test` and `npm run simulate`.
`mise run untested` breaks what a branch changed in `src/` in many small ways, one at a time, and
lists what the tests about those files don't notice (`tools/testing/untested.ts`, with [StrykerJS](https://stryker-mutator.io)).
`mise run e2e` builds the game and runs the browser UI tests on that build with
Playwright (run `npx playwright install chromium` once first). `mise run
typecheck` (or `npm run typecheck`) checks the TypeScript. `mise run lint` finds
what goes against the rules of the code that a program can check, such as maths
and colours written out by hand, files that are too long and unused code, and
with `--fix` rewrites the simple ones. `mise run format` lays out the code with
[Biome](https://biomejs.dev). `mise run explore`
tries the unit tests that use random cases on many new ones. `mise run tla`
model-checks the online protocol (see `tla/README.md`). GitHub Actions runs the
type check, `lint`, the check of the format, unit tests and browser tests on every PR, and the models when something
they are checked with changed. It deploys `main` to GitHub Pages, sends Sentry the source maps, and then plays the
live site (`live/`).

The code is TypeScript. Nothing compiles it to JavaScript files: Node runs the
`.ts` files directly (tests and tools) and Vite bundles them for the browser,
both by stripping the types, so `tsc` only checks them. That is why the code
sticks to syntax that can simply be erased (no `enum` or `namespace`).

### Controls (each player can change them under **Settings**, **Change keys**)

| | Turn | Thrust | Primary | Special |
|---|---|---|---|---|
| Player 1 | A / D | W | F | G |
| Player 2 | J / L | I | ; | ' |

Both players fly with the left hand and fire with the right. The Keys page has three other layouts: **Far apart** (player 1 flies with Q, 2 and E and fires with R and T; player 2 flies with `,`, L and `/` and fires with ↓ and →; Change mode moves to Y, Watch replay to V, Call the ark to A and Retreat to B), **With number pad** (player 2 has the arrows, and 1 and 2 on the number pad)
and **Custom**, for which you click a key and press another. It draws the keys on a keyboard, and they are remembered between visits. Keys keep their places on every
keyboard and are named after what is printed on them: Chrome and Edge know that by themselves, and elsewhere you can pick AZERTY or QWERTZ. The arrows that no player uses also move the highlight in the pause menu, among a lone player's upgrades in the gauntlet and on the campaign's map.

In the ship picker each player uses their own keys: thrust (W / I) or left moves up
the list, down (S / K) or right moves down, and special switches between human and computer (and for player 2 in a duel, a target). In a melee, whose seats have buttons, it switches sides between two teams. Holding an up or down key repeats it, at your system's key-repeat delay and rate.
Enter starts the match.
Each ship list sorts by score or name, and its filter box finds ships by name, role or ability (Enter picks the first one found).
The picked ship's stat card stands beside its player's column, in one narrow column of its own in a smaller window. In a window less than 960 px wide, point at a ship for its card. On a touch screen, tap one.
T switches the menu between the **Melee**, the **Gauntlet** and the **Campaign** (the campaign isn't played online; `mode` in `controls.json`).
Tab moves between the buttons outside a fight, and Enter or Space presses the one it is on.
Each computer player has its own **Skill**: Easy, Normal or Hard. `ai.skillLevels` in `config/game.json` says what they do. A new player starts in the Concord Explorer, and the computer they meet in a duel on Easy.
The tab of the mode that is on opens its options: how many play (the gauntlet), or for a melee its **Sides** (a **Duel** with one picked ship each, or up to four players), what two teams fight for, how many hazards there are, or exactly which, and a special rule for every ship. The tab says what is picked.

The menu remembers its settings between visits: the mode, the arena, the seats of a melee and what they may spend, and each player's ship, human, computer or target, skill, and how their ship list is sorted.
**Target**, beside Human and Computer for player 2 in a duel, is for practising: it drifts and never shoots, and when it is destroyed
another comes through a gate, as you do if you lose your own ship. N and B, or the buttons on the screen, change to the next ship of your list and the one before. Quit to menu on the pause screen (Esc) leaves.
**Settings**, the gear beside the speaker in the corner or F10 (`settings` in `controls.json`), is there on every screen but a fight. (The campaign's map leaves the gear and the speaker to the menu; F10 works there too.) It opens a page with what each player sets for themselves
and nobody else's game notices: your name, your keys, the volume, camera shake (off to start with if your system asks for reduced motion), how finely to draw (**Detail**: Auto is
high on computers and low on phones and tablets, and Save battery is low with 30 pictures a second and fewer pixels, `render.batterySaver` in `game.json`), the frame rate in a fight, the arcs of crew and energy around ships, the rings showing gravity, the arrow out of deep gravity, and the jokes told in the highlights.
They are remembered between visits. `?quality=low`, `?quality=high` and `?fps` in the address set the detail and the frame rate for one visit.
**How to play**, in the top left corner of the menu and the pause screen, opens a screen with the keys and the basics; the menu points it out on a browser's first visit.
Esc pauses; in the pause menu either player's up / down keys pick Resume or Quit to menu
and Enter confirms. A local match that someone is flying in also pauses by itself when you
switch to another window or tab, or turn a phone upright. Enter rematches, and the result
screen of a duel or a melee keeps score from match to match: for each player, or for each of two teams. The count is kept when a player
changes ships, and starts again with a match between others: someone has switched between human and computer, changed sides, joined or left. M toggles sound (`mute` in `controls.json`). The
speaker button in the corner shows a volume slider while the mouse is over it, also on the pause screen. Some keyboards can't register many keys at once
(ghosting); if one player's keys stop responding, try another layout, or a second keyboard for player 2.

**Highlights** play before the result of a fight that had any: ships that flew themselves to death, with a joke about each, long shots, two ships that destroyed each other, one that
destroyed several enemies, one that never got to hit back, and a win with next to no crew left. Enter, Esc or Skip goes on to the result. **Watch highlights** on the
result screen (or H) plays them again. **Highlights afterwards** in the settings stops them from playing by themselves, and `highlights` in `config/game.json` has their lines and what counts as one. There are none where Watch replay isn't offered.

**Watch replay** on the result screen (or R, `replay` in `controls.json`) shows the last seconds of the fight again (`match.replaySeconds` in
`config/game.json`, 10 to start with), and dragging
its timeline goes to any other moment of the fight. Space pauses it, H plays it at half speed and Esc goes back.
Online each player can watch on their own, but not if their copy of
the fight had to be corrected from the host's on the way, or if they arrived in the middle of it.

### Touch screens

On a phone or tablet, your left thumb flies with an aiming stick and your
right thumb has the two ability buttons; the II button at the top pauses.
Touch anywhere in the lower left and drag: the ship turns toward where you
point, at its own turn rate, and stops when it faces that way. Push past the
dashed inner ring to thrust as well; lift your thumb to coast. The stick only
ever presses the same turn and thrust keys a keyboard player has (one tick at
a time, like the computer pilot), so it can't turn a ship faster, and online
play and replays are unchanged; what it adds is exact aim, to make up for a
small screen and thumbs covering it. Holding an ability button repeats it like
holding its key. The stick flies the first human player (online: your ship),
so one phone is one player: player 2 of a duel is the computer or a target.
Two people can share a tablet that has a keyboard: press any key on it, and both
can be human.

Play with the phone held sideways. Phones sold since 2022 are supported, down to the size of an iPhone SE.
The first tap asks for full screen where
the browser allows it (Android, iPads), and a button on the menu and the pause screen asks
again after you leave it; on an iPhone, Share → Add to Home Screen
(in Safari 26 and later, Share is usually behind the ••• button) opens it full screen. On a phone the settings leave out the tweaks editor, which needs a bigger screen, unless you have tweaks, and on most phones the ship lists' sort and filter box too.
The controls show after a touch and hide again when a key is
pressed, so a laptop with a touch screen keeps the keyboard.

## Modding

Everything about combat lives in JSON under `config/`, which is built into the game. Players change it with
tweaks: in the browser, from an imported file, or from the host of an online game. In a checkout, edit the files themselves:
`mise run serve` shows the change, and a built copy needs another build.

### Tweaking config in the browser

**Open the tweaks editor**, at the bottom of the settings (the gear on the main menu), edits any of these files as JSON right in the
page, no server access needed (so it also works on the GitHub Pages copy).
**Save & reload** checks that the game can load the result, then restarts with it.

- Tweaks are saved in the browser (`localStorage`), not in the files. Each one is
  stored as a [JSON Merge Patch](https://www.rfc-editor.org/rfc/rfc7386) of just the
  fields you changed, so updates to the game's own config still come through for
  everything you didn't touch. Arrays are replaced whole, except the lists that grow with the game (ships, quests,
  ark mods, places, upgrades...: `NAMED_LISTS` in `src/config/list-tweaks.ts`). Of those, a tweak says what you did to each entry, by its name:
  `{ "entries": { "reactor": { "limit": 5 }, "mine": { "id": "mine", ... }, "gone": null }, "order": [...] }`, so what the game adds later still shows up.
- A setting the game needs comes back with its default if you delete it (not inside a list,
  though, and an ability always needs its `type`). To turn something off, set it to `false` or `0`.
- Tweaked files are highlighted in the file list with a count of changed values.
  Inside a file, the gutter marks lines that differ from the default (yellow),
  edits not saved yet (blue) and removed lines (red); hover a marker to see the default, and click its ↺ to put just that change back.
  A ruler on the right shows every change in the file; click a mark to jump to it.
- **Copy ship** (on a ship's page) adds a new ship based on that one.
- **Restore default** undoes your changes to one file; **Reset all tweaks**, held for a second, undoes all of them.
- **Export tweaks** downloads them as one JSON file, and **Export this ship**, beside a ship, only that ship, to share; **Import tweaks** adds such a file to yours. If both changed the same thing, a dialog lists each conflict, for you to pick your version or theirs.
- Online, the host's config wins: when you join a game, the host's tweaks are sent
  to you and you play with them until you leave (your own saved tweaks are not
  changed). Your controls and sound settings stay your own. Only the host has
  the tweaks editor online: there its button reads **Save & apply**, which keeps the game
  going and sends the new tweaks to the other player and anyone watching, in time
  for the next match.
- Saved and exported tweaks record the config format version. When an update
  renames or moves config fields, old tweaks are carried over automatically
  (`src/config/migrations.ts`); any that no longer have a place are dropped with a
  message saying which. Those from before its `FIRST_VERSION` are removed. If you change the format in a fork, add a
  migration step there.
- Saving and importing check the result against the schemas in `schemas/`, and say what
  is wrong: a setting that is missing, of the wrong type or out of range, or one the game
  doesn't know. What the game can be played with all the same (an unknown setting or hull, a
  key name no keyboard has, a key used twice) can be saved anyway.
  A setting that starts with `_` is a note to yourself, allowed anywhere.
- In the text, Tab types an indent and Shift+Tab moves out to the buttons before it. From there
  Tab goes back in, and a second Tab goes on to the buttons after it.
- If a tweak stops the game from starting anyway, the error screen offers to start without
  tweaks (or add `?notweaks` to the URL) or to delete them. If it hangs the page, reload
  (once the browser says the page is unresponsive, exit it first): the game offers the same
  before it tries again.

**[docs/config-reference.md](docs/config-reference.md)** says what every field in every
file does (the tweaks editor shows the same note for the field under the cursor):

- `config/game.json`: the arena, physics and gravity, the central body (a planet, star or
  black hole) and its hazards, asteroids, power-ups, collision damage, start positions, the computer
  pilot, the highlights of a fight and their jokes, and how it all looks (`render`). `variety` rolls
  each match's central body, asteroid colours and sky from its seed, and `hazardMultipliers`
  sets what the Hazards switch among the options of a duel or a melee (low, normal, high) multiplies. `customHazards`
  sets what its words for each hazard picked on its own come to, and `arenaRules` lists its special rules.
- `config/controls.json`: the keys players have until they pick others (`KeyboardEvent.code` names), including `pause`, `mute` and `mode`. It isn't among the tweaks.
- `config/teams.json`: the budgets of a melee's teams, and how they are drawn (see [Melee](#melee)).
- `config/gauntlet.json`: the gauntlet's fights, upgrades and points (see [Gauntlet](#gauntlet)).
- `config/campaign.json`: the campaign's map, places, flagship and what things cost. (See [Campaign](#campaign).)
- `config/missions.json`: the missions and goals of a [melee](#melee), and the convoys, wrecks to tow and ships to protect that they and the campaign's fights have.
- `config/sound.json`: sound effects (see [Sound](#sound)).
- `config/ships/index.json`: which ships appear in the picker.
- `config/ships/<id>.json`: one file per ship.

Any field you leave out of a ship falls back to a default (all but `id` and `name`).

The other files in `config/` are themselves the defaults, so keep every file and setting there.

`schemas/` has a [JSON Schema](https://json-schema.org/) for each kind of file, made from the
types in `src/config/types.ts` (and `campaign-types.ts` and `mission-types.ts` there), `src/config/abilities/` and `src/config/sound-recipe.ts` (`mise run docs`). The game checks
every file it loads against them (`src/config/schema.ts`), and VS Code uses them to complete and check
the files as you type (`.vscode/settings.json`).

### Ships and abilities

**[docs/config-reference.md](docs/config-reference.md)** lists every ship field and,
for each of the 14 ability types, every field with its default and what it does.

Holding a key repeats an ability at a rate every ship shares
(`combat.repeatsPerSecond` in `config/game.json` for the primary, and the slower
`combat.secondaryRepeatsPerSecond` for the secondary, so one press doesn't use it
twice), so energy capacity and regen are
what limit how long a ship can keep firing; there are no per-ability cooldowns. An
ability that lasts a while (shield, buff, cloak, a grapple's hold) can't be renewed
while it is still on: pressing or holding does nothing until it runs out, and a held
key fires it again the moment it does, if there is energy. An ability that works
while its key is held (tractor beam, stasis web, held beam, light wall) cuts out on an
empty battery until it has charged up a little (`combat.heldRestartSeconds`).

Everything about one ability type is in `src/config/abilities/<type>.ts`: its config shape,
defaults, a description of each field (the type checker insists every field has one)
and how the stat card words it. The reference is generated from those files
(`mise run docs`; a test fails while it is out of date). The simulation in
`useAbility()` in `src/sim/abilities/use.ts` carries them out, and the ability type's file in `src/ai/` decides when the
computer pilot uses them.

### The roster

Each ship is one file in `config/ships/`, and that file is the whole ship: stats,
abilities, AI hints and its model (hull type and colours). To add a ship, copy a
file, name the file and its `id` the same, and add the id to
`config/ships/index.json` and the file to `src/config/shipped-config.ts`. `docs/config-reference.md` explains every field.

### Sound

Sounds are synthesized live with the Web Audio API, without audio files:
each sound in `config/sound.json` is a small recipe, and `events` says which one plays
when something happens. Browsers only allow audio after a key press or click, so the
game is silent until then. The speaker button in the bottom-right corner shows whether
sound is on, muted, or waiting for a key press, and toggles mute when clicked.

The music is recorded: a piece each for the menu, the map (and between the fights of a gauntlet) and the fights, in
`src/sound/music/`. None is downloaded before it is first heard, so the game starts as fast without it, and players can turn it
off in Settings. `music` in `config/sound.json` says which piece plays where and how loud: `anthem`, `voyage` or `stations`,
the address of a sound file of your own, or `false`. The instruments are those of the
[FluidR3 soundfont](public/fluidr3-license.txt).

Preview the music and every recipe on the [sound board](https://sskirby.github.io/star-melee/tools/sound-board.html), which the
Settings page and the tweaks editor link to (locally `/tools/sound-board.html`): it says when each sound plays,
plays it, your saved tweaks included, draws its waveform and compares it with the game's own (on the dev server,
`mise run serve`, with `main`'s).

Every `config/sound.json` setting outside the recipes, including every event name, is in
[docs/config-reference.md](docs/config-reference.md#configsoundjson).

- `sounds` holds the recipes. Fields:

| Field | Meaning |
|---|---|
| `wave` | `sine`, `square`, `sawtooth`, `triangle`, or noise: `noise` (white, hissy), `pink` (fuller) or `brown` (deep rumble) |
| `freq` | Pitch in Hz, or `[start, end]` for a sweep (exponential, like the filter's) |
| `sweep` | Seconds the `freq` sweep takes, then it holds (default: the whole layer). A fast drop (0.03 to 0.08) makes a "pew" |
| `duration` | Seconds, or `"time"` to last as long as what it is of (a charge-up, a jump spool, a warning, jets that fire) |
| `attack`, `hold`, `volume` | Fade-in seconds, seconds held at full volume before the fade-out, and peak volume (0 to 1) |
| `fadeOut` | In place of `hold`: seconds the fade-out takes. It stays at full volume until then, however long it lasts |
| `delay` | Seconds after the sound starts before this layer starts |
| `unison`, `spread`, `width` | Play `unison` copies detuned across `spread` cents (default 15) and spread across the stereo field by `width` (0 to 1, default 0.5): thick, chorused tones |
| `fm` | `{ "ratio": 2, "depth": Hz or [start, end] }`: a second oscillator at `ratio` x the pitch (or at `"freq"`) bends the pitch by up to `depth` Hz. Whole ratios sound bright, odd ones (1.41, 2.76) metallic; sweep `depth` to 0 for a bell or clang |
| `filter` | `{ "type": "lowpass"/"highpass"/"bandpass", "freq": Hz or [start, end], "q": 1 }`, plus `sweep` (seconds the cutoff sweep takes) and `lfo: { "rate": Hz, "depth": cents }` to wobble the cutoff (wah, pulsing force fields) |
| `resonate` | `{ "freqs": [Hz, ...], "q": 40 }`: narrow filters that ring at those frequencies. Run a short noise layer through odd-spaced ones (420, 1130, 1870) for struck metal, glass or stone |
| `ring` | `{ "freq": Hz or [start, end], "ratio": 1.5, "mix": 1 }`: ring modulation, multiplying the layer by an oscillator at `freq` (or `ratio` x the pitch). Metallic, robotic, bell-like; a few Hz gives a throb |
| `crush` | Bitcrush: round the wave to this many bits (2 harsh, 4 retro, 6 light grit) |
| `drive` | Saturation: 0 is clean, around 0.5 gritty, more is fuzz |
| `vibrato` | `{ "rate": Hz, "depth": Hz }` pitch wobble |
| `tremolo` | `{ "rate": Hz, "depth": 0 to 1 }` volume wobble |
| `pan` | Stereo offset of a layer, -1 (left) to 1 (right) |
| `repeat` | `{ "count": 12, "every": 0.04, "jitter": 0.7, "decay": 0.9, "detune": 600 }`: play the layer `count` times, `every` seconds apart (randomized by `jitter`, 0 to 1), each `decay` x as loud and up to `detune` cents off: crackles, debris, rattles |
| `reverb` | How much of the sound goes into the space reverb, 0 to 1 (default `master.reverb.send`) |
| `layers` | List of recipes played together (e.g. a boom plus a crackle) |
| `sequence`, `step` | List of recipes played one after another, `step` seconds apart |
| `detune` | Random pitch variation in cents, so repeats don't sound identical |
| `vary` | `{ "pitch": 0.06, "filter": 0.1, "volume": 0.08 }`: each play picks a factor within ± these fractions, so rapid fire doesn't sound robotic. The top-level `vary` is the default for every one-shot; a recipe's own replaces it, and `false` turns it off (chimes, jingles) |
| `minInterval` | Minimum seconds between plays of this sound |
| `loop`, `fade` | Marks a recipe for a held state; `fade` is the seconds it takes to fade in and out. Loops can have `layers` too |
| `holdFor`, `start` | A loop can be an ability's sound (the Ravager's flamethrower, `flameRoar`): it then runs while the trigger keeps firing and stops `holdFor` seconds (default 0.3) after the last shot. `start` names a one-shot to play as any loop starts (`flameIgnite`) |
| `sizePitch` | Loops: the pitch follows the ship's size, (30 / radius) ^ `sizePitch`, so small ships' engines whine and big ones rumble |
| `positional` | `false` to keep it centred instead of panned toward its source |

## Melee

A match in which two to four players all fight at once, or one to four against a mission. Pick other **Sides** than **Duel** among the options that the **Melee** tab opens.

At one keyboard it is you, one other person at most (**Add player 2**) and computer pilots in the other seats (**Add computer**).
On a phone or tablet it is you against computers.

Online any player can pick it once someone has joined. The first three people to join have a seat beside the host, and whoever comes after them watches until one is free.
The host can give an open seat to a computer pilot with **Add computer**, which makes room again for a person who comes.

Everyone gets a random team of ships whose balance scores add up to no more than their **budget** (`defaultBudget` in `config/teams.json`, 60 to start with).
There is no set team size: it follows from the budget, about one ship per 20 points (scores run 14 to 28). A team can hold the same ship
twice, but never with fewer than 3 other ships between the copies. A stronger player can take a smaller budget as a handicap.
Click the ships you want to keep (on a touch screen, tap Keep on them), and New redraws only the others.
With the keys, thrust (W / I) and down (S / K) move over your ships, fire (F / .) keeps the one you
are on, and left or right draws a new team. Go up from the first ship to your budget, which left lowers and right raises.
Every `config/teams.json` setting is in [docs/config-reference.md](docs/config-reference.md#configteamsjson).

Any player can change the mode, and online only the host the budgets and the arena. An online match starts once everyone is ready.
When a ship is lost, its player's next one comes in through a gate, and the last player with ships left wins.

**Sides**, among the options that the Melee tab opens, makes it a fight of **Two teams**, in any split, instead of a **Free for all**. Each team has one
list of ships and one budget, the same for both whatever their sizes: `defaultBudget` for each player of the larger team, or what you set by hand.
Each player starts in one of the first ships, and whoever loses theirs flies the next one that nobody has flown. The last team with ships left wins.
Shots go through partners, but a hard bump still hurts. The blue team starts on the left and its ships have round rings, the orange team starts on the right and has diamonds
(`render.teamColors`, `match.teamStartPositions`). The special key, or ⇄, takes a player over to the other team. Online everyone changes their own side and may draw or keep
their team's ships, and the host moves the computers.

Two teams can also fight about something else than to be the last one flying (**Goal**). A team that runs out of ships has lost either way.

- **Tug of war:** a wreck drifts round the middle. A ship that comes close hooks it on a line, and tows it to its team's gate. The first team to bring in two wins.
- **Convoy:** five transports of one team cross the arena. The other wins by stopping three of them, and loses once three have got away. The menu says who attacks, and **Swap** turns that round.
- **Tow job:** wrecks fall at the middle, one after the other. One team tows them out through its gate and wins once two are saved. The other wins if two burn up.

Each is a mission in `config/missions.json`: its numbers are in `tasks` there, and those of every wreck and transport in `tugs` and `convoys`.

**PvE** puts everyone on one team, against a mission instead of other players. Pick one, and Easy, Normal or Hard, on the right of the menu (online any player can):

- **The flagship** and **The Kraken** have to be destroyed.
- **Protect the jump ship** from the rocks that are headed for it, until its drive is ready.
- **Hold out** while enemies keep coming, or **Ride out the storm**.

There can be one player to four, and computers can fly with you. The more there are, the harder the mission gets. The team shares one list of ships, as above, and has failed once it is out of them.
The numbers are in `config/missions.json`, where you can also add missions of your own to `list`. The jump ship is `wards` there, and the flagship's parts are `flagship` in `config/campaign.json`.

In a melee of three or four, your camera shows everyone up to a limit (`render.camera.maxViewHeight`). Past that it stays with your own ship, and arrows at the edge
point to the others. Two people at one screen, and whoever is out of ships, or watches, see everyone.

An online match never waits for a guest. The computer flies for whoever loses the connection or has the game out of sight, until they are
back: whoever reloads the page gets the same ships again with the same link. Those who are still gone at the end lose their seat.
Esc pauses for everyone, as does the host's game going out of sight.

## Gauntlet

Pick **Gauntlet** at the top of the menu. One player flies one ship over a map of eight stops, each
harder than the last: at first light ships with easy pilots, at the end the strongest ships with hard ones, and more
hazards. The whole map is there from the start, and other every time. Its paths part and meet again, and after each stop you choose your way on it:

- **A ship**: a fight one against one. A win brings one pick (below).
- **An ace**: a ship that comes nowhere else on the map, with a pilot a level better than the others there. Two picks.
- **A mission**: raid a convoy, win a tug of war, protect a jump ship, ride out a storm, or hold out until a gate opens and fly into it. One pick, with your ship's signature always on offer.
  A mission that fails brings nothing, but the run goes on as long as you still have your ship.
- **The repair dock**: more than half of your crew back, without a fight or points.
- **The bosses**: the Kraken at stop 4 and the flagship at stop 8. All paths lead to them. The Kraken brings two picks.

The crew you have left goes on to the next stop, and a fifth of the full crew comes back
after each win. Then you pick: a repair, or an upgrade that lasts for the whole run. Most make the ship better at something; five change how it plays:
a cheaper main gun that swings from side to side, shots that bounce off rocks at the enemy, mines, burning exhaust, and a ram on the nose. Now and then your ship's **signature** is among them, the same as in the [Campaign](#campaign).
Instead of any of these you can take the special of the ship you have just beaten (the Kraken's too), which replaces your own (a later one replaces that). It isn't offered if your battery can't hold the energy for it, or once
your signature has changed your own special. When your ship is lost the
run is over, even if it takes the other one along.

A win is worth 100 points against an easy pilot, 200 against a normal one and 300 against a hard one, times the
opponent's balance score over your ship's (without its upgrades), and up to half as much again for the crew you
have left. Missions and bosses have a score of their own for this. Between two fights, a line under the points says how much came from each. The leaderboard has the best ten runs played in this browser beside everyone's; press one to see the upgrades and repairs picked in it. Each ship's card shows the best points you have made with it,
and a tick once it has cleared the gauntlet, with how many ships have beside **Your ship**. Runs with tweaked rules or ships are not kept.

The Gauntlet tab opens a choice of two: a **Custom run**, with a ship of your own, and **Today's run**, which is the same for everyone: the ship, the map, the opponents and the upgrades on offer. A new one comes every day at midnight in Toronto
(05:00 UTC). Fly it as often as you like. It has leaderboards of its own with each player's best run, and the arrows above them lead to the six days before.

**Leaderboard**, beside **Fight!**, opens over the menu on the list of what is picked there. There are four, for one or two players and for today's or custom runs, and the switches above them lead from one to another without changing what is picked. Each has the best hundred runs of all players. A big change to the rules starts a new season with an empty list, and the arrows
above it lead to the seasons before. When a run with at least one win ends, the result screen says where it would stand on the list, and it is
sent by itself under your name, which everyone sees. Without a name, the result screen asks for one first: type it and press **Send to the leaderboard**.
A run you don't send is kept in the browser for a week, and goes under the name you give later, above the leaderboard or before your next run.
Change or clear the name above the leaderboard (it is the one you have in online play too). GitHub plays the run again from its keys, and lists it if that comes to
the same points, usually within a few minutes ([how it works](services/leaderboard/README.md)). Only runs on the live site can be sent, and one you leave halfway can't.
Below the leaderboard it says how many runs were sent from that browser: hold **Delete my runs** for a second to erase them. Once the browser's data is cleared, or on another device, the button can't find them.

**Two players** can fly it side by side at one keyboard: press **Add player 2** in the open seat beside your ship, or player 2's special key, and ✕ or that key again to send them off. Computer ships and aces come in pairs,
both of a pair from the scores of that stop, or the nearest if those ships have all come, and missions and bosses are made for two. Each player keeps their own crew and picks their own repairs and upgrades: between fights each chooses with their own up and
down keys and settles it with their fire key, and it goes on once both have. They fly the same way over the map: if they settle on two, chance decides. Their shots pass through each other, but hard bumps hurt. A ship that is lost
while its partner's isn't is towed home with about a quarter of its crew (`towedCrew` and `crewBackPerWin`). With both lost the run is over. The two have one score, the points of both together, and best
runs, a daily run (the same two ships for everyone) and leaderboards of their own. On a touch screen without a keyboard they need a device each, online.

**A computer wingman** can take that seat instead, also on a touch screen: press **Add computer**, and pick its ship and how well it flies (Easy, Normal or Hard). You pick the repairs and upgrades of both ships: left and right go from one to the other, up and down through what each is offered, and your fire key or Enter settles it
(on a phone, tap, and a button leads to the other ship). It flies the way that you pick. These runs go on the lists for two, as "Ann + Easy AI". Online there is none to add.

**Online** the gauntlet is always the one for two: pick it in the room, and each flies from their own device, by keys or touch, and picks their own repairs and upgrades. Either player can switch to today's run. The host's browser sends the run to the leaderboard, under both names, and either player can rename or delete it there. It can't be sent if the host's page was reloaded halfway.
If the other player loses the connection or leaves, the run waits for them for as long as you like. You can also carry on with a computer wingman, who flies and picks for them, or end the run.
A guest who comes back gets their ship back, also from the computer. A guest whose host is gone carries on alone.

`config/gauntlet.json` sets what there can be at each stop, the bosses and missions, the upgrades, how often signatures and specials of beaten ships are offered, and the points. Each ship's signature is in its own file, `config/ships/<id>.json`. Every setting is in
[docs/config-reference.md](docs/config-reference.md#configgauntletjson).

## Campaign

Pick **Campaign** at the top of the menu to lead an ark ship through a galaxy that the Dominion holds, turn by turn. Every
campaign has a new map. It is saved in the browser after every step, and goes on from there; there is one at a time.

You pick how to set off. At first there is one way, with three small ships. The others begin with other ships or with mods in the ark's slots, and each
has a weak side too: little metal, few ships, or an alarm that has begun to rise. You unlock them by what you do in a campaign, also in
one that you lose, such as winning five fights with one ship or finishing a quest; the menu says what each asks for and how far you have come. That is kept
in the browser. With tweaks to the rules or ships in use, nothing is unlocked. The ways to set off are `start` and `starts` in `config/campaign.json`.

Five of them have a faction behind them, one for each faction. You get three of its ships and no metal, and its homeworld is on the map from the
first turn. It trusts you a step already, so the ship that others give you to begin with doesn't come on top. The other factions take more trust for each step. You unlock such a start by all three steps of trust with that faction in one campaign.

**Easy**, **Normal** and **Hard** are beside the start that you pick. On Easy the enemies fly a level worse and the alarm rises half as fast by itself; on Hard they fly a level better and it
rises half as fast again (`difficulty` in `config/campaign.json`). Wins on any of them unlock starts. A start that you have won with says so, with the hardest of them that it was on, and in how few turns you did it.

- **The map** is dark where the ark hasn't been. A **?** is a signal: something is there. Click a hex, or move over the map with your flying keys, to read what
  is known of it: who guards a place you can see from afar, what it gives only once the ark has been there. Space or the big button does what can be done there, and Enter ends the turn: while the ark could still move, or do something where it is, only holding Enter or the End turn button does. The ark goes a few hexes a turn and works at one place a turn.
- **Terrain** lies between the places. The ark swings past a star for more hexes, comes out of another black hole than it went in, feels its way through asteroid belts, and hides from the Dominion in
  nebulas and in the ion storm that drifts across the map. Lie low in a nebula for a whole turn and the alarm falls. Fights there have flares, jets, more rocks or less energy. The Dominion's patrols go in at one gate and
  come out at the other, until you capture one: then the ark does. A **probe** uncovers a straight line of hexes until it hits something, and the ark builds a new one every few turns.
- **Metal and crew** pay for ships. Hold a ship's Build button for a second to build it. Where the ark has too few people for a full crew, it flies with those there are, and you can send it more later. Wrecks, derelicts and mines hold some, and a planet or mine that you take from its guards brings more every turn. Every ship of the Dominion that you
  destroy gives a **scan** of it, and two scans of a kind are a blueprint to build it from. Derelicts have whole blueprints aboard.
- **Factions** hold most of the galaxy: three of five in each one, every one with the space around its homeworld, which the map shows in their colour. Win fights there, finish calls for help that you heard there and free their
  homeworld, and they trust you more. At three steps of trust they share a ship, a small one first, then a middle one, and a great one once their homeworld is free. You choose which, wherever the ark is, and can build it from then on; the first one
  joins your fleet. If the Dominion takes their homeworld back, they trust you a little less. Plans that you find in their space are of their ships.
- **Improvements** come from research stations. Pick one of three, and the blueprint that gets it: every ship of that kind has it from then on, those in your
  fleet too. They are the gauntlet's upgrades, two that make a ship cheaper to build, and **signatures**: each teaches one kind of ship something new, and no other can have it. A blueprint has room for three.
- **The ark's mods** make your campaign unlike the one before. The ark has three slots, and two more with the Dominion's worlds freed. Before the first turn you pick one of three mods, for nothing, or take a little metal in place of them. More
  come from the Dominion's worlds, old shipyards, the smugglers' market and the tournament. Each has three levels, and metal raises it at any time (the **Improve the ark** button): launch bays, a dry dock, main guns, a faster drive, stealth plating, a salvage yard and others.
  Some go well together, which the list says, and some switch each other off: the **champion's cradle** makes ships that fight one at a time stronger, and does nothing beside launch bays or a scramble, nor for two players. Hold **Take out** to free a slot: the mod is gone, and half of what its levels cost comes back.
  In half of all campaigns, one of the three is **rare**, the first time that you find a mod on the right half of the map (your last ark's wreck has none): it has a single level, and changes a rule. A **phoenix core** brings back the first ship you lose in a fight, with half its crew. **Turncoat codes** make the nearest enemy ship fight for you, once in a fight.
  A **hive mind** gives the first perk of your best ace to the whole fleet. A **time core** takes back a fight you lost, before the turn ends, once every ten turns. A **wormhole drive** jumps to any hex you have uncovered, once every five turns. A **graft lab** gives every blueprint room for a fourth improvement.
- **The ark helps** in the fights that you fly, with what you have the mods for, each once or twice. E, or the button, shows what it can do while the fight goes on: a repair crate beside your ship, a volley that flies past you at the nearest enemy,
  the next ship of your reserve early, as one more than your launch bays let fight, or an enemy ship that comes over to you. A crew that flies by itself uses the codes, or a crate, or what else you have, when your lead ship has lost half its people. In a duel that a quest asks for, you are on your own.
- **Relay stations** pass on every report about you. Knock one out, and the alarm falls by 3.
- **Rare places** are different in every galaxy, which has only some of them. A **listening post** is won in a duel, your first ship against theirs: it uncovers all that lies around it, and while you hold it you hear
  every ship of the Dominion that goes about. A **refugee fleet** has many people for your crews, but the ark waits for them for three turns. A **beast's nest** has a Hive Kraken with twice its usual crew, and you pick what you fight it for.
- **The smugglers' market** is in some galaxies, always open, and trading there takes none of your turn. It has one deal a turn, better or worse. You can always swap metal for crew, crew for metal, and a blueprint of yours
  for one on the table. The shop sells one each of a few goods for metal, such as blueprints and a mod for the ark, and has new ones every five turns.
- **A rival captain** is in some galaxies: an ace with a ship of their own, who isn't the Dominion's. Do one of three things, once. Talk, and they mark three places on your map. Trade a ship of yours for theirs, captain and all.
  Or fight a duel, your first ship against theirs, without the ark's help: the loser joins the winner.
- **A vault** is in some galaxies, older than the Dominion. It lends you a ship for one duel with another just like it, so none of yours is at stake. Pass, and you pick an improvement
  for a blueprint: a signature that only its ship can have, or another that changes how a ship plays. Fail, and it shuts for good.
- **Your last ark** is somewhere on the map if you lost the campaign before this one, broken, in the place of a field of wrecks. Drive the scavengers off, and save one thing from it: its best ace with their first perk, the plans of the best ship
  that you can't build yet, or one of its mods. If it had none of these, there is still its metal. It is there for that one campaign, and only after a loss.
- **Aces** are ships that have been in three fights you won. They get a name of their own, and you pick one of three perks for them, another at six wins and a third at ten.
  All that is lost with the ship, unless the ark's **flight school** gives them escape pods: then an ace has an even chance to get home, or always does at its highest level, and takes over a ship without one.
- **Quests** come from calls for help on the map. Go there to hear what it is about, and take it on if you like: a hex to reach, a duel, a ship to lend, a choice at the end.
  You can have two at a time, and each has to be done within a few turns. Its hex is marked **!** on the map.
- **Fights** begin with one ship of your fleet at a time, the first of it, which you fly yourself unless you leave it to your crew. **Launch bays**, one of the ark's mods,
  let two and then three fight side by side. So it is with the Dominion: it has one ship at a time in a fight near where you set off, two further on, and three towards the far side. The rest of the fleet comes in as ships are lost. A ship that is lost is gone, and crew stays lost until you send more from the ark.
  Two **beam platforms** circle most of the Dominion's planets. Each draws a line at one of your ships for a second and then fires down it, so fly out of the line. Shoot them down or leave them: only the ships have to be beaten.
  At a research station you only have to **hold out**: the Dominion's ships come in one after the other through gates, and once the clock at the top has run out, those that are left fly off. Beating them all wins it too.
  If your ship is lost and there is none in reserve for you, you take over one that the crew flies. It flies on until the ship is out of danger, such as a fall into the planet, and then the fight stands still for a countdown.
  A fight that you leave halfway begins again.
- **Two can fly**: with **Two fly** under the fleet, a second player at the same keyboard flies along with the keys of player 2, and the P1 and P2 buttons say who has which ship. The fleet, the metal and the map stay shared. In a duel, which is for one ship, only player 1 flies. Two ships fight at a time then, also without launch bays. Either of you can call the ark or a retreat, for both.
- **The Dominion moves too.** Its patrols go one hex a turn. Where the map is uncovered you see them, and dots show where they are headed. With more alarm, raiders
  set out to take back places you hold, and later the patrols come for the ark. If they catch it, you have to fight them. Meet raiders on their way, or be at the place with your fleet.
  The ark can't slip past any of these ships either, nor past the flagship: moving onto them starts a fight, and without a ship in your fleet it can't go there at all.
- **The flagship** waits at the far side with far more crew and energy than any other ship. Some planets weaken it once they are free. The **alarm** rises a little every
  turn, and more for most places you take: once the ark has been to one, its panel says by how much. Marks on the alarm's bar show from when raiders and patrols come. When it is full, the flagship leaves home, one hex a turn, and all patrols with it: they go where the Dominion last saw the ark, and then look elsewhere.
  You can go on as before, for as long as you keep out of their way. Dots show where the flagship is headed. If it catches the ark, or you attack it, that is the final fight, and
  the ark is lost if your whole fleet is. It never goes home again, even if the alarm falls. Won or lost, the result sums up the whole campaign, beside the map as it was at the end.

A campaign that doesn't fit your tweaks any more, such as one with a ship you took out, stays kept until you undo them or give it up.

`config/campaign.json` sets the map, the places, the guards and what things cost. A new quest is a card in its `quests.list`: up to three steps, each one of go, track, give, fight, lend, hold and choose. Every setting is in
[docs/config-reference.md](docs/config-reference.md#configcampaignjson). The campaign isn't played online.

## Online play

Two people on different computers can fight each other, up to four in a [Melee](#melee), or two side by side in the [Gauntlet](#gauntlet). Click **Play online**, then
**Host a game** and send your friend the six-letter room code or the invite link
(`?join=CODE`). They type the code under **join a friend's game**, or just open the link.
The host is Player 1. Each of you picks your own ship (either set of keys works) and
presses **Ready!** (or Enter); the match starts when you both have. Press it again, or change your pick, to take it back. Either of you can press Esc to pause
the match for both players, and either of you can resume it (or leave the game). Putting the
game out of sight, with another tab in front or your phone asleep, pauses it too: your opponent is told why, and
either of you can go on once you are back. A sleeping phone is waited for up to `awaySeconds`.

You can give yourself a name of up to 16 characters, in the Play online dialog or above your own ship list. Your
opponent and anyone watching see it in the menu, the fight and the result, in place of "Your opponent" or "Player 1".
Your browser remembers it. Names aren't unique, and nobody checks who uses one.

If your page reloads or your connection drops in the middle of a match you joined, you get back into it: the
host's game stands still, keeps your seat for `rejoinSeconds` (30), and goes on from the same spot, paused, once you
are back. A page that only lost touch tries by itself; otherwise open the invite link again in the same browser. The host can stop
waiting sooner.

The host's page can reload too: it opens the same room again, with the match that was on in it, and the others join
again by themselves (they wait `rejoinSeconds`, as they can't tell a reload from a tab closed for good). If the match can't go on, because
the game was updated in a way that changes fights, only the room comes back.

While your tab is hidden, its title says when your opponent joins (with a chime for the host) or is ready.

Anyone else who opens the same code or link after your opponent has joined watches as a
spectator, up to `maxSpectators`. They see the ship picker and every match live, can join in the middle of one,
and stay through rematches, but they can't pick, pause or play. The players see how many people are watching.

If your opponent leaves, reloads the page or loses the connection, the match ends without a winner, and
the fight, or the result you were reading, stays on screen until you move on. The host's room stays open:
**Wait for someone else** goes back to the dialog with the same code, and whoever opens it next is the new
opponent (the old one too, with the same link). Spectators stay and watch the next match, and any
of them can take the free place with a button. When the host leaves, the game ends for everyone.

If your opponent goes silent in the middle of a match (their browser crashed, say), the match stands
still while a countdown shows how long until it ends. After two seconds the host can end it at once, with
"Stop waiting" or by holding Esc for a second. A tap of Esc opens a box to leave the game from.

How it works: the two browsers talk directly over WebRTC. A signalling broker only
introduces them; by default that's the free public [PeerJS](https://peerjs.com) cloud
server, and the PeerJS library loads (from the game's own site) the first time you go online.
Only key presses cross the network. Both browsers run the same simulation from the
same seed. The host sets the pace: it plays on with the keys it has, never waiting for the
guest's, and tells the guest which keys counted, so the fight is identical everywhere. Each key press
takes effect a moment later (the input delay). The host's delay is always short. The guest's covers
the way to the host and back, as measured over the last ten seconds, but the guest doesn't see it:
its screen shows the fight that far ahead of the host's word, played with its own keys and a guess that the host holds
on to the same ones. After a wrong guess the ships glide to where they really are, and a ship is only seen to
blow up once the host says so. A key that still comes too late counts as soon as it is there. The bottom of the
screen shows the ping, and the host's delay. Once a second the
two sides compare a fingerprint of the world; if they disagree (different browsers
can round floating-point maths differently) the host's world is copied to the guest.
Both players need the same release of the game and the same config files, or the game refuses to start and
offers whoever has the older copy a reload, which leads back into the same room: a host's opens it again with the
same code, and the others join by themselves. (A guest who comes back to a match with a newer copy
still plays that one to its end, unless the update changed the config files or the rules of a fight.)

Every `config/net.json` setting is in [docs/config-reference.md](docs/config-reference.md#confignetjson).

Some networks (strict corporate firewalls, some mobile carriers) block direct
connections; the PeerJS defaults include a TURN relay that usually gets around that.

If joining doesn't work, the Play online dialog says which step failed and what to try:
a mistyped or expired code, the matchmaking server out of reach, or a network that
blocks direct connections. The host's dialog says when someone tried to join but couldn't
get through, and when its own link to the matchmaking server drops (nobody can join until
it is back; if it doesn't come back, the code stops working and the host hosts again). If
you loaded the page at different times and the site was updated in between, the one with
the older copy is told so and offered a reload. The live site reports each failure, without
the room code, to Sentry: in its logs if players can mend it themselves, or else as an error (see `src/telemetry/telemetry.ts`).

## Balancing

`npm run simulate` flies computer-against-computer fights with the real simulation and no graphics.
For each ship it prints the win rate and its error, the score that goes with it (a straight line
fitted through the whole roster), how the ship dies, how it does round planets, stars and black holes,
and how often it never uses its special.

```sh
node tools/fights/simulate.ts                                     # every pair of ships, 20 fights each
node tools/fights/simulate.ts 40 stasis_warden                    # one ship against all the others, 40 fights each
node tools/fights/simulate.ts talon_interceptor bastion_carrier   # these ships against each other
```

`--against-all` flies several ships each against the whole roster, `--pairings` lists every pairing when
the whole roster flies, `--seed 5000` plays other fights, and `--threads 2` leaves cores free. (npm needs
`--` before them: `npm run simulate -- --seed 5000`.) The same seed always plays the same fights, so to see what a change
to a ship does, run the same command before and after it.

`node tools/pictures/record-reel.ts reel.mp4` records real AI-vs-AI matches from the game
page into a video (needs Playwright and ffmpeg).

## Code layout

The comment at the top of each file in `src/` says what it is for.

| Folder | Holds |
|---|---|
| `src/` | The game, in a directory for each subject: `CLAUDE.md` lists them (The directories of `src/`) |
| `src/pages/` | The site's pages, each at its address: the game, the pilot arena, the model gallery (`/tools/model-gallery.html`), the sound board and the usage page |
| `config/`, `schemas/` | The JSON the game loads, and the JSON schemas made from its types |
| `docs/` | The config reference (`mise run docs` writes it) |
| `unit/` | Unit tests, each at the path of the file it is about: `unit/src/sim/claw/claw.test.ts` for `src/sim/claw/claw.ts` |
| `integration/` | Tests that play the whole game without a browser (`mise run test` runs both) |
| `e2e/`, `live/` | Browser tests of the built game (`mise run e2e`), and of the live site |
| `services/` | Our services on Cloudflare ([what they share](services/README.md)): the shared gauntlet leaderboard ([how it works](services/leaderboard/README.md)), and how the game is played ([how it works](services/usage/README.md)). Of each, `cloudflare/` is what runs there, and `github-actions/`, where there is one, what GitHub's jobs run |
| `tools/` | Dev server, balance simulator and other scripts |
| `patrols/`, `.claude/skills/` | The AI agents that look after the game every night or week, [what each does and what it did](patrols/README.md), and the skills by which agents review, verify and merge |
| `tla/` | TLA+ models of online play (see `tla/README.md`) |
| `public/` | Files copied into the build as they are |
