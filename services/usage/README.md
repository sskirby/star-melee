# How the game is played

The live site sends each visit, each match and what happens in online games here, so that the owner can see which modes, options and settings people use, and
how each ship really does. It says nothing about who played: no name, no address, and no id that lasts longer than the page is open, but for that of an online room, which
goes on when the host reloads.

| Part | Where |
|---|---|
| What is sent, and what each column may hold | `src/telemetry/usage-rows.ts` |
| What the game tells of a match: its options, its fights, and how each ship did | `src/match/match-usage.ts` |
| What happened in its online games, step by step | `src/online/online-log.ts` |
| What it tells of the visit, and sending it all | `src/app/usage-sender.ts` |
| The service that takes it, a Cloudflare Worker | `services/usage/cloudflare/worker.ts` |
| The totals that it counts for the page | `services/usage/cloudflare/totals.ts` |
| The page, at https://sskirby.github.io/star-melee/tools/usage.html | `src/pages/tools/usage.html`, `src/pages/tools/usage.tsx`, and `src/pages/shared/usage-figures.ts` for the numbers and when one is enough to act on |
| Its database, Cloudflare's D1, with what each column means | `services/usage/cloudflare/migrations/` |
| Deploying it | `.github/workflows/usage-deploy.yml`, once the account is set up (`services/README.md`) |

## The tables

| Table | A row is |
|---|---|
| `visits` | One page that was opened, with the versions of the game and its balance, and the device |
| `matches` | One match as one browser saw it, with the options it was played with. An online match has a row from each player's browser |
| `fights` | One fight of a match: a run of the gauntlet has up to eight, any other match one |
| `fight_ships` | One ship in a fight, with who flew it and how it did |
| `online_steps` | One thing that happened in an online game, as one browser saw it |

Rows are only added, never changed, but for `rows_written_by_day`, by which the service stops in time (Limits, below), and `kept_totals`. Ids are made in the browser, so what is sent twice is kept once. The visit goes along with
each of its matches, in case its own message was lost.

A page tells of a match once: when it ends, is left, or the page goes. An online host who reloads gives the match a second row, with the same `shared_online_match_id`,
and the fight that was on is only in the first, as `unfinished`. When a host leaves a gauntlet for two and the guest flies on alone, nobody tells of those fights.

A column that doesn't apply says `not-applicable`. It is NULL only where a word would give wrong answers: `ship_score`, `shared_online_match_id` and `shared_online_room_id`.

A spectator's `browser_role` in `matches` is `watching` in the oldest rows, from 31 December 2026, and `spectator` since.

`is_trial` is for copies of the game other than the live site and for browsers that a test drives: such a message is checked, but not kept.

## Online games, step by step

Everyone in a room tells of what they see under the same `shared_online_room_id`, a random number that the host's page makes up (not the room code). So this lays
the two sides of a game beside each other:

```sql
SELECT datetime(happened_at / 1000, 'unixepoch') AS at, browser_role, step_number_in_visit, step_name, step_reason, other_game_version, game_version
FROM online_steps JOIN visits USING (visit_id) WHERE shared_online_room_id = '...' 
ORDER BY max(happened_at) OVER (PARTITION BY visit_id ORDER BY step_number_in_visit), visit_id, step_number_in_visit; -- (what one browser saw, in its own order: times are only to about a second)
```

| `step_name` | What happened | `step_reason` |
|---|---|---|
| `room-opened` | The host has a room code to share | `new`, `after-reload`, `after-reload-new-code` |
| `joined` | Connected to the other side | `new`, `came-back` |
| `connecting-failed` | Hosting or joining didn't work, or pressing Join to get back in | The step it was at (`JoinStage`, `src/online/net.ts`), and what went wrong |
| `connecting-given-up` | The player gave up hosting or joining before anyone was connected | The step it was at, `waiting` (a host whose room was open), or `page-closed`, which may be a reload |
| `knock-failed` | Host: someone tried to join, but the connection never opened | What went wrong |
| `versions-differ` | The two have different copies of the game, so one has to reload. `other_game_version` is the other's | `own-copy-older`, `own-copy-newer`, `unclear` |
| `match-began`, `match-went-on` | A match starts, or goes on for a player who had been lost, or who comes to watch in the middle of it | |
| `stuck`, `unstuck` | It has stood still for 15 seconds though both are there, or goes on again. Also an error in Sentry | `fight`, `start` (both are ready, but no match begins: only the host tells, and not in a melee) |
| `connection-lost` | The other side is gone without a word | `closed-` or `silent-`, then `in-match` or `between-matches`. |
| `coming-back` | Guest: trying to get back in | |
| `not-back` | Somebody who was lost did not get back in | `guest-gone`, `given-up` or `page-closed` (by this player), `host-page-closed`, `host-not-reloaded`, or what went wrong |
| `stopped-waiting` | The host did not want to wait for them any longer | |
| `broke-down` | What the other side sent could not be played | `play`, `load-match`, `load-ending`, `flooded` |
| `other-left` | The other side said goodbye | `left-`, `page-closed-` or `stopped-waiting-`, then as for `connection-lost` |
| `left` | This player left | `page-closed`, which may be a reload, `to-take-a-seat` (a spectator who joins again to play) |

In a melee the host tells of each player who goes. Each step is sent as it happens. One that does not get through goes along with the next message, if there is one. A page that crashes tells of nothing more: then the other side's steps say so. A page tells of 300 an hour at most, which only a bug can reach: that is an error in Sentry, and the numbers of the steps skip those left out.

## The page

It asks for a key, once in each browser, and without the key the service gives nothing out. It gets totals only, never a row of one visit or match. They leave out bots and visits to the pilot arena.
Scores are judged by fights between two people with ships of the game, without tweaks or a special rule.
Anyone can send the service made-up matches, so look twice at an odd jump.

An online game is a room that somebody got into, or a try to join one that never came to it (another one after each reload). It went wrong if no match began or went on after its last trouble: different versions,
a connection lost in a match, no connection at all, a game that stood still, or one that broke down. One player of a melee who is lost for good is enough. A wrong code is no trouble, and neither is a room that could not be opened.
What spectators meet is left out, and so is a third player with another version, who can't be told from one.

The key is the secret `USAGE_PAGE_KEY` of the GitHub repository (Settings, Secrets and variables, Actions): a long random one, as from a password manager.
The deploy hands it on to the service, so run the workflow "Deploy the usage service" after setting or changing it. Whoever reads the totals without the page sends it along:
`GET /totals` with the header `authorization: Bearer <key>`.

A new option gets a line in `OPTIONS` (`services/usage/cloudflare/totals.ts`) and a name in `src/pages/shared/usage-figures.ts`; a new setting only the name.

## Another column

Add it to `src/telemetry/usage-rows.ts` and in a new file in `services/usage/cloudflare/migrations/`, with a default for the rows there are. A page may stay open for days, so
the service must go on taking messages without the new column, with a value that says it isn't known.

## Another word in a column

Many columns take only the words that `src/telemetry/usage-rows.ts` lists (`oneOf`). The service refuses a whole match for one word that it doesn't know, and a page that
is open keeps the words of its own release until it is loaded again. So the service has to know every word that any open page may send:

- **A new word** is listed in a PR of its own, which is live before the one by which the game sends it: the two deploy apart, in no fixed order.
- **A word that the game no longer sends**, as it was renamed or removed, stays listed for at least a month, with a comment that names the last release that sent it. Take it out once no match
  of the last month came from that release or an older one: `matches` has the time (`ended_at`) and `visits` the `game_version`, joined by `visit_id`. (`visits` alone won't do, as a page that
  was opened long ago may still send matches.)
- **A renamed word** is stored by its new name, whichever arrives: the PR that renames it also has `services/usage/cloudflare/worker.ts` change the old one before it is kept. The rows from before keep the old one,
  as rows are never changed, so what counts them takes both.

What comes from `config/` (`ship_id`, `special_rule`, `mission_id`...) is any `word`, so that a new ship needs no new service. A renamed one has rows by both names, too: the page adds up those of a ship (`src/config/old-ship-ids.ts`).

A page whose words are refused reports it to Sentry: "The usage service did not take what we sent".

## Limits

An address can send 20 messages a minute. The free plan allows the whole account, so the leaderboard too, 100,000 rows written a day and 5 million read, and
refuses everything beyond until midnight UTC. So this service takes 50,000 rows a day, and leaves the rest to the leaderboard. A match of two ships is 6.
Nothing is ever charged.

Counting the totals reads each visit, match, fight and ship some 20 times, so they are kept for an hour, and for longer once that would come to more than 2 million rows a day.
From 125,000 rows on (some 20,000 duels, or fewer with much online play, as the steps of online games count there too) they are counted no more, and the page keeps showing the last ones. Then delete old rows, and those of `rows_written_by_day` too, as these say how many there are. Or make counting cheaper, and raise `MOST_TO_COUNT` (`services/usage/cloudflare/totals.ts`).

The database holds 500 MB. Once it is full, nothing more is kept until old rows are deleted by hand.

## When something goes wrong

Sentry hears of it. The service says each thing once in ten minutes at most, from each copy of it that Cloudflare runs.

| What | Said by | In Sentry's environment |
|---|---|---|
| The service broke down over a message or the totals, with the error's stack (in the bundle that `wrangler` made) | the service (`services/shared/report.ts`) | `usage` |
| The service was deployed without the page's key, and somebody asked for the totals | the service | `usage` |
| It has too many rows to count (Limits, above), or can't keep its totals | the service | `usage` |
| A message would have taken it over its rows for the day (Limits, above) | the service | `usage` |
| The service refused a message, as something in it was wrong | the page that sent it | `production` |

A page says nothing when it can't reach the service, sends too often, or is told that the service has a trouble of its own (any 5xx): its match is then lost.
Nobody hears of a service that can't even start, as Cloudflare answers for it: that shows in the matches that stop coming.

`services/README.md` says how to try it locally. The unit tests (`unit/services/usage/cloudflare/worker.test.ts`) run the service in Node on a SQLite database.
