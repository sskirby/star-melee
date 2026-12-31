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

## Another word in a column

Many columns take only the words that `src/usage-rows.ts` lists (`oneOf`). The service refuses a whole match for one word that it doesn't know, and a page that
is open keeps the words of its own release until it is loaded again. So the service has to know every word that any open page may send:

- **A new word** is listed in a PR of its own, which is live before the one by which the game sends it: the two deploy apart, in no fixed order.
- **A word that the game no longer sends**, as it was renamed or removed, stays listed for at least a month, with a comment that names the last release that sent it. Take it out once no match
  of the last month came from that release or an older one: `matches` has the time (`ended_at`) and `visits` the `game_version`, joined by `visit_id`. (`visits` alone won't do, as a page that
  was opened long ago may still send matches.)
- **A renamed word** is stored by its new name, whichever arrives: the PR that renames it also has `usage/worker.ts` change the old one before it is kept. The rows from before keep the old one,
  as rows are never changed, so what counts them takes both.

What comes from `config/` (`ship_id`, `special_rule`, `mission_id`...) is any `word`, so that a new ship needs no new service. A renamed one has rows by both names, too.

A page whose words are refused reports it to Sentry: "The usage service did not take what we sent".

## Limits

An address can send 20 messages a minute. The free plan allows the whole account, so the leaderboard too, 100,000 rows written a day and 5 million read, and
refuses everything beyond until midnight UTC. So this service takes 50,000 rows a day, and leaves the rest to the leaderboard. A match of two ships is 6.
Nothing is ever charged.

The database holds 500 MB. Once it is full, nothing more is kept until old rows are deleted by hand.

## When something goes wrong

Sentry hears of it. The service says each thing once in ten minutes at most, from each copy of it that Cloudflare runs.

| What | Said by | In Sentry's environment |
|---|---|---|
| The service broke down over a message, with the error's stack (in the bundle that `wrangler` made) | the service (`leaderboard/report.ts`) | `usage` |
| A message would have taken it over its rows for the day (Limits, above) | the service | `usage` |
| The service refused a message, as something in it was wrong | the page that sent it | `production` |

A page says nothing when it can't reach the service, sends too often, or is told that the service has a trouble of its own (any 5xx): its match is then lost.
Nobody hears of a service that can't even start, as Cloudflare answers for it: that shows in the matches that stop coming.

## Trying it locally

```sh
cd leaderboard && npm ci
npx wrangler d1 migrations apply star-melee-usage --local --config ../usage/wrangler.json
npx wrangler dev --config ../usage/wrangler.json
```

The unit tests (`test/usage.test.ts`) run the service in Node on a SQLite database.
