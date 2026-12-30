# How the game is played

The live site sends each visit and each match here, so that the owner can see which modes, options and settings people use, and
how each ship really does. It says nothing about who played: no name, no address, and no id that lasts longer than the page is open.

| Part | Where |
|---|---|
| What is sent, and what each column may hold | `src/usage-rows.ts` |
| What the game tells of a match: its options, its fights, and how each ship did | `src/match-usage.ts` |
| What it tells of the visit, and sending both | `src/usage-sender.ts` |
| The service that takes it, a Cloudflare Worker | `usage/worker.ts` |
| Its database, Cloudflare's D1, with what each column means | `usage/migrations/` |
| Deploying it | `.github/workflows/usage-deploy.yml`, with the account and the wrangler of the leaderboard (`leaderboard/README.md`, Setting it up) |

## The tables

| Table | A row is |
|---|---|
| `visits` | One page that was opened, with the versions of the game and its balance, and the device |
| `matches` | One match as one browser saw it, with the options it was played with. An online match has a row from each player's browser |
| `fights` | One fight of a match: a run of the gauntlet has up to eight, any other match one |
| `fight_ships` | One ship in a fight, with who flew it and how it did |

Rows are only added, never changed, but for `rows_written_by_day`, by which the service stops in time (Limits, below). Ids are made in the browser, so what is sent twice is kept once. The visit goes along with
each of its matches, in case its own message was lost.

A page tells of a match once: when it ends, is left, or the page goes. An online host who reloads gives the match a second row, with the same `shared_online_match_id`,
and the fight that was on is only in the first, as `unfinished`. When a host leaves a gauntlet for two and the guest flies on alone, nobody tells of those fights.

A column that doesn't apply says `not-applicable`. It is NULL only where a word would give wrong answers: `ship_score` and `shared_online_match_id`.

`is_trial` is for copies of the game other than the live site and for browsers that a test drives: such a message is checked, but not kept.

## Another column

Add it to `src/usage-rows.ts` and in a new file in `usage/migrations/`, with a default for the rows there are. A page may stay open for days, so
the service must go on taking messages without the new column, with a value that says it isn't known.

## Limits

An address can send 20 messages a minute. The free plan allows the whole account, so the leaderboard too, 100,000 rows written a day and 5 million read, and
refuses everything beyond until midnight UTC. So this service takes 50,000 rows a day, and leaves the rest to the leaderboard. A match of two ships is 6.
Nothing is ever charged.

The database holds 500 MB. Once it is full, nothing more is kept until old rows are deleted by hand.

## Trying it locally

```sh
cd leaderboard && npm ci
npx wrangler d1 migrations apply star-melee-usage --local --config ../usage/wrangler.json
npx wrangler dev --config ../usage/wrangler.json
```

The unit tests (`test/usage.test.ts`) run the service in Node on a SQLite database.
