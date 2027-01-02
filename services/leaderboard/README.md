# The shared gauntlet leaderboard

One list of the best gauntlet runs, which every player sees. Each run on it was played again from the keys its player
pressed, and came to the points it shows.

| Part | Where |
|---|---|
| The run as it is sent | `src/leaderboard/sent-run.ts`, with its keys from `src/replay/run-keys.ts` |
| The game's side: loading the list, sending a run, and the service's address | `src/leaderboard/leaderboard.ts` |
| The runs that were sent and haven't arrived | `src/leaderboard/unsent-runs.ts` |
| The runs finished with no name, which wait for one | `src/leaderboard/kept-runs.ts` |
| The secrets with which a browser can delete the runs it sent | `src/leaderboard/sent-runs.ts` |
| The service that takes runs and gives out the list, a Cloudflare Worker | `services/leaderboard/cloudflare/worker.ts` |
| Its database, Cloudflare's D1 | `services/leaderboard/cloudflare/migrations/` |
| The days of the daily run | `src/leaderboard/day.ts`, and in the game `src/leaderboard/daily.ts` |
| The ships and fights it is drawn from | `services/leaderboard/cloudflare/roster.ts` |
| Playing a run again | `src/leaderboard/gauntlet-replay.ts`, and for two players `src/leaderboard/coop-replay.ts`, started by `services/leaderboard/github-actions/replay-run.ts` |
| What GitHub's jobs do with the database and the replays | `services/leaderboard/github-actions/runs.ts`, which reaches the database with `services/shared/cloudflare.ts` |
| The words that no name may have | `src/leaderboard/rude-names.ts` |
| Having Claude judge the names | `services/leaderboard/github-actions/rude-names/check.ts`, with the prompt from `services/leaderboard/github-actions/rude-names/judge.ts` |
| How well it judges them | `services/leaderboard/github-actions/rude-names/evals/` ([how to run them](github-actions/rude-names/evals/README.md)) |
| Which balance version a release has | `src/leaderboard/balance-version.ts` |
| The jobs: what puts the service on Cloudflare | `.github/workflows/leaderboard-deploy.yml`, with `services/deploy.ts` |
| What plays the runs again, judges their names and puts them on the list | `.github/workflows/leaderboard-check.yml` |
| What takes an entry off | `.github/workflows/leaderboard-remove.yml` |
| What tests the judging of names, started by hand | `.github/workflows/leaderboard-rude-names-evals.yml` |
| Reports to Sentry when something is wrong | `services/shared/report.ts` |

## How a run gets on the list

1. The game sends it to the service with a name: by itself as the run ends if the player has one, or else once they
   type one and press the button. A run finished with no name is kept for a week, and goes once one is given on the gauntlet's menu, or as the next run starts. The service stores it as `unchecked` if it could be a run, its name
   is fit to show and it wasn't sent before. The same run under the same name gets the same answer again, as the
   first may have got lost, but is stored once. The game keeps the run in the browser until the service has answered,
   and tries again by itself, on later visits too (`src/leaderboard/unsent-runs.ts`). After three failed tries it shows a button
   that sends every such run again.
2. If no other new run was waiting, it starts the job `leaderboard-check.yml`, which takes up to 200 of the unchecked
   runs. Every five minutes the service starts it again if any still wait and no check is under way, but only on the
   hour if the last check failed. Only one check runs at a time, on one machine, however many runs are sent. GitHub
   has a timer for the job too, but that can be hours late. The job plays each run with the code and config of the
   commit it was played on, which has to be on `main` and not have been replaced more than 7 days before.
3. If the replay comes to the same points, the run is `shown`. If not, it is `failed`, with the reason in `problem`.
   The newest 1,000 failed runs are kept whole, to look at, and older ones are deleted.
4. If the replay crashes or takes too long, that may be the machine's fault, so the run is tried again an hour later,
   and fails the third time. If a whole job dies, its runs wait too, however often that happens. As one of them may be
   the cause, they are then checked apart from new ones, a random half at a time.

The replay is all that counts: it says which upgrades were picked and how many fights were won, not the player. The job
that plays runs has no access to the token, since the runs come from strangers.

If a release's game can't be started at all, all its runs break down. Once the
cause is fixed they can be checked again. In the database's console on Cloudflare:

```sql
UPDATE runs SET status = 'unchecked', taken = 0, breakdowns = 0, retry_at = 0 WHERE status = 'failed' AND breakdowns >= 3;
```

A replay can't tell who pressed the keys, or how fast the game ran while they did.

## Rude names

1. The service refuses a name that has one of the most blatant words in it (`src/leaderboard/rude-names.ts`), and the game says so while it is typed.
2. Before the check puts a run on the list, it asks Claude whether the name is rude. Claude gets the name and nothing else. A
   name that was judged before isn't asked about again. `services/leaderboard/github-actions/rude-names/evals/README.md` says how well this works, and what it costs.
3. A run whose name is rude is listed as "Pilot" and a number. On the list, its player sees a mark beside it, with a note that says why.
4. Players can give any run they sent from the same browser the name they have now, in its line on the list. That name is judged
   before anyone sees it, in a check that the service starts for it. A rude one gets a stand-in too.

A name that Claude won't talk about at all counts as rude. If it gives no answer, the run goes on the list as it is, Sentry hears of it (below), and the name is judged an hour later.

The refused name stays in the database (`refused`), to see what Claude gets wrong. To let one through after all, for later runs too (as long as a run on the list has it):

```sql
UPDATE runs SET name = CASE WHEN stand_in THEN refused ELSE name END, refused = NULL, stand_in = 0 WHERE refused = 'the name';
```

Claude knows the job by the token that GitHub gives it, so there is no key. In the Claude Console it has a workspace, a service account
and a federation rule of its own, whose ids are in the workflow. The workspace's limit is the most that this can cost. Once it is reached, names are listed unjudged.

## The daily run

`GET /runs/daily` says what everyone flies today, and gives the day's list: the best run of each name. The first to ask on a
day has the service draw its seed, its ship (none of the last week's) and its opponents, which stay in the table `days`. So a release halfway through the day
changes nobody's opponents, though a ship whose stats changed flies with its new ones. Each run is checked with the release it
was played on, as any other. A ship that was renamed keeps its old id in the tables, as the replay on an older release needs it. Whoever reads them looks it up (`src/config/old-ship-ids.ts`).

A day begins at 05:00 UTC, midnight in Toronto (1 AM in summer). Daily runs are sent, checked and deleted like others, but have a `day`, and are not
on the list of all runs. As everyone has the same seed, a daily run's `seed` is only a number that tells one try from another, and the same keys are taken once a day, also after that run was erased: their hash stays until the day goes. A release from before there were daily runs can't send one.

## Runs of two

Runs for two players have a list of their own (`/runs?players=2`), and a daily run of their own (`/runs/daily?players=2`, kept in the table `days_of_two`). They are sent, checked,
named, kept and deleted as those of one are, in the same table, where `partner` has the second player's ship, choices and keys and `partner_result` what the replay made of them.

- At one keyboard a run goes under the names that the two typed on the menu, and this browser can change either. Online the host's browser sends it, with the guest's name as `beside`, and the run is listed as "Ann & Ben". Claude judges the two as one name.
- The guest's browser gets the run's secret from the host as the run ends, so either player can rename or delete it. Only once it has said so does their name go on the
  run: a guest who is gone by then has none on it. A host without a name can send the run later, and the guest's still goes along.
- Each of them renames only their own part: the other's stays as the list has it. If Claude refuses the pair, whichever of them has the rude name has to change it.
- Online the computers draw their chance apart from the fight's, so a run says if it was played there (`online`), and the replay does the same.
- With a computer as wingman, `partner` says how well that flew (`computer`: `easy`, `normal` or `hard`) and has no keys: the replay flies it again. There is no second name on the run, and the page lists it as "Ann + Easy AI".
- A release from before there were runs of two can't send one (`fileOf`, `services/leaderboard/github-actions/release-files.ts`).

## What is kept

- **Daily runs**: today's and those of the six days before (`DAYS_KEPT`). Older ones are deleted every hour.
- **Runs that passed their check**: the best 500 of each season, and the best 500 on its newest balance version, each for one player and for two. The others are deleted 30 days
  after they were sent, once a day.
- **Runs that failed it**: the newest 1,000.
- **Deleted runs**: their ship and seed (below).

## The balance version

Each run on the list shows the balance version it was flown on. Runs on older versions than the game's are dimmed, and
can be left out. The version is counted from the history of `main`: one more for each commit that changed the recorded
fights (whole gauntlet runs among them), the code of runs and upgrades (`src/gauntlet/gauntlet.ts`, `src/fight-setup/upgrades.ts`, `src/fight-setup/improvements.ts`) and of the map (`src/gauntlet/gauntlet-map.ts`, `src/gauntlet/gauntlet-fights.ts`, `src/fight-setup/mission-plans.ts`), or a setting of the ships, the game, the gauntlet, its missions or the signatures that is more than looks. So nobody has to
raise it. The site's build and the job that checks runs both count it, which takes a clone with the whole history.

## When something is wrong

The owner hears of it from Sentry (project `star-melee`, environment `leaderboard`):

| Report | The check |
|---|---|
| The replay of some runs broke down | stays green, and the other runs are saved |
| Runs came to other points than they were sent with: somebody cheats, or our replay differs from the game | stays green |
| Claude gave no verdict on some names: it can't be reached, the workspace's limit is reached, or the sign-in is wrong | stays green, and the runs are saved |
| The check itself failed | is red, and the next starts on the hour. No run is held to blame |
| GitHub doesn't start the check, for example because the token has run out. Looked at once an hour, while runs wait | |
| The service's timer can't start the check, delete old runs or count them. Said once an hour | |
| The service broke down over a request, such as one for the list. Said once in ten minutes by each copy of the service that Cloudflare runs, with the error's stack (in the bundle that `wrangler` made) | |
| As many runs wait for their check as may, so the service takes no more. Said as often as the last | |

To tell the runs' faults from its own, the check also replays `services/leaderboard/github-actions/good-run.json`, a run that is known to be good,
whenever a run doesn't pass. If that one doesn't pass either, the check itself has failed.

A report names what sent it as its release: the commit of the check, or the service's version at Cloudflare, with the time it was deployed.
Why Claude gave no verdict is a short code there (`codeOf`, `services/leaderboard/github-actions/rude-names/check.ts`), and as `reasonOf` puts it in the job's log.

The game reports none of the 5xx answers, as the service does. But the service says nothing when it can't start at all, or when Cloudflare stops it for taking too long,
and Cloudflare answers in its place. A browser may not let the game read such an answer: then it looks like a service out of reach, which the game only logs, but for a run that failed to be sent three times.

Sentry keeps each kind in one issue. Resolve it when it is dealt with, and it comes back when it happens again.

## How it is doing

`GET /runs/health` answers in numbers, and names nobody. It is for what Sentry doesn't say: that a run only waits,
that it failed for another reason than those above, or that old ones aren't deleted. The service's timer counts them on the hour, so asking costs next to nothing.
The nightly health check reads it (`patrols/README.md`).

| Part | What it says | Normal |
|---|---|---|
| `runs.at` | When the rest of `runs` was counted, in ms since 1970 | In the last hour or so |
| `runs.waiting` | Runs not checked yet, and the seconds the oldest has waited | None, or a few minutes |
| `runs.retrying` | The same for runs whose replay broke down | None, or up to three hours |
| `runs.live` | Runs that went live in the last 24 hours, how many of those after a replay that broke down, and the seconds the others took: the middle one and the slowest | About a minute |
| `runs.failed` | Runs that failed their check in the last 24 hours, by reason | None |
| `runs.stored` | All runs by status, how many of them are daily ones, and the size of their keys in bytes | At most about 1,000 `failed`, and 500 `unchecked` |
| `runs.overdue` | Daily runs and days that should have been deleted | 0 |
| `cleanUp` | When the runs on no list were last deleted, and how many went | At the last midnight UTC |

Runs that were deleted or taken off since count only in `stored`. Those that the owner has checked again (the SQL above) count from when they were first sent.

## A new list

Raise `SEASON` in `src/leaderboard/sent-run.ts` when a change to the balance or the points makes new runs unfair to compare with
old ones, and say what changed in `SEASON_NEWS` beside it: players read that for as long as the new list is empty. Runs played on that
release or a later one go on the new list. The best runs of the old lists stay in the database, and players go back to them with the
arrows above the list (`/runs?season=1`).

## Taking an entry off

On GitHub, open Actions, then "Remove a leaderboard entry", then Run workflow, and give the name and points as the list
shows them. In the database, that erases the run as a player's own deletion does.

## A player deletes their runs

There are no accounts. The game makes a random secret for each run it sends, keeps it in the browser, and sends it along.
The database has only the secret's SHA-256 hash. **Delete my runs** sends the secrets, and the service erases the runs whose
hashes match: everything but the ship and seed, which stop the same run from being sent again, and a daily run's day and the hash of its keys, which do the same for that. Runs that are waiting or
failed go too, and those that haven't arrived aren't sent any more.

The list gives out the first 16 characters of each run's hash (`mark`), by which the browser that has the secret knows the
run as its own, whatever name it was sent under. It can't delete anything, and as each run has its own secret, it doesn't
say that two runs are one player's.

- The service may still give a deleted run out for up to a minute.
- Cloudflare can bring the database back as it was on any of the last 7 days (30 on the paid plan), deleted runs too. That can't
  be turned off. After doing so, delete those runs again.
- The job that checks runs keeps its files on GitHub for a day, where anyone can download them. They hold keys and seeds, but no names. Its log,
  which GitHub keeps for longer, has each run's number and points.
- Without the secret, because the browser was cleared or the run was sent before there were any, only the owner can take
  a run off.

## Setting it up

Set up the account as for any of our services (`services/README.md`), and run the workflow "Deploy the leaderboard".

One more secret is optional, and without it a run may wait for hours until GitHub's timer starts the check:

- The secret `LEADERBOARD_GITHUB_TOKEN`: a fine-grained GitHub token for this repository alone, with read and write access to
  Actions, and nothing else. The deploy hands it on to the service, and goes red if GitHub refuses it. Run the deploy again
  after changing or deleting it. It runs out on the date it was made with.

After 60 days without a commit, GitHub disables the check altogether, so the service can't start it either. The Actions
page has a button to enable it again, and the runs that were waiting are then checked.

The account has limits (`services/README.md`). A full list is up to 200 rows, the best 100 of all and
the best 100 on the newest balance version, so
the service gives the same answer out again for a minute. A day's list reads all runs of that day, for each name's best.

`services/README.md` says how to try it locally. The unit tests (`unit/services/leaderboard/cloudflare/worker.test.ts`; of the job: `unit/services/leaderboard/github-actions/runs.test.ts`) run the service in Node on a SQLite database.
