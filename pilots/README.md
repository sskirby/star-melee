# Guest pilots

Pilots written by others, such as AI models, fight each other in Star Melee and get a rating. Their code isn't trusted: it
runs in a sandbox.

```sh
mise run pilots pilots/examples/hunter.js     # one pilot against the game's computer pilots
mise run pilots one.js two.js --arenas 60     # two pilots, with more fights
mise run pilots one.js --mixed                # in fights between two kinds of ships
mise run pilots one.js --logs                 # and what the pilot logged in its first fight
```

[`PILOTS.md`](PILOTS.md) says how to write a pilot. `run.ts` lists all the options at its top.

| Part | Where |
|---|---|
| The sandbox, and flying a ship with what is in it | `pilots/guest-pilot.ts` |
| What a pilot is told | `pilots/pilot-view.ts` |
| Who fights whom in which ships, and one fight | `pilots/bouts.ts` |
| Many fights at once, and stopping a pilot that hangs | `pilots/pool.ts`, `pilots/bout-worker.ts` |
| The ratings | `pilots/ratings.ts` |
| The arena's page: who took part, the ratings, and playing the fights | `pilots/arena/`, `src/pages/arena.html`, `src/pages/arena.tsx` |
| The fights that the page shows, and flying them anew | `public/arena-fights.json`, `pilots/arena-fights.ts` |
| AI models that write pilots | [`pilots/authors/`](authors/README.md) |
| AI models that build pilots with tools, and their grades | [`pilots/workshop/`](workshop/README.md) |

## The arena's page

`arena.html` shows the pilots that AI models wrote, in `pilots/arena/`. To rate them again, for instance once the game's rules have changed:

```sh
node pilots/run.ts pilots/arena/*.js --rated --save pilots/arena/results.json
```

A new pilot also needs its line in `pilots/arena/pilots.json`. In a checkout the page is at `/arena.html` of `mise run serve`.

The fights to watch are saved as the keys that each pilot pressed. After a change to the game's rules some may go another way than they
did: a pilot then presses keys that no longer fit, and may miss or fall. The page
shows who wins now, or says "The recording ends here" if both still fly when the keys run out. A small change can do that to half of
the fights, and nothing flies them again by itself:

```sh
mise run arena-fights check   # how many still go as they did (some seconds)
mise run arena-fights         # flies them all anew, by the rules of this checkout (about a minute), to commit
```

Fly them anew after adding a pilot, or changing one's code or rating it again. A pilot without fights fails a test, but nothing
notices that the fights are by a pilot's older code.

## How pilots are rated

- Everybody fights everybody. Both ships of a fight are of the same kind, and each arena is flown twice, with the pilots in
  each other's places.
- With `--mixed` the two ships are of different kinds. The second time the pilots have each other's ship too, so a strong ship
  helps both as much. The pilots in `pilots/arena/` were told that both ships are always of the same kind, and some never look
  at what the enemy flies.
- The ships that count (`RATED_SHIPS`) are not the ones that pilots are tried out with (`PRACTICE_SHIPS`).
- The game's own computer pilots take part. The one at Normal is always rated 1000. 100 points more means winning 64% of
  the fights, as in chess.
- With `--rated` the seed is drawn by lot, so no pilot can have been written for its arenas. It is printed, for whoever wants to repeat the run.
- Each rating comes with the range it is in with a chance of 95%, as far as the luck of the fights goes. It says nothing about whether the
  same author would write as good a pilot again.
- The same pilots and seed always give the same fights, on any machine. Only disqualification goes by how long a pilot's code kept the processor busy, which waiting for a busy machine doesn't add to.
