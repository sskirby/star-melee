# Our services

Two small services on Cloudflare: Workers, each with a D1 database of its own. The game goes on without them if they can't be reached.

| Folder | What is in it |
|---|---|
| `services/leaderboard/` | The shared gauntlet leaderboard ([how it works](leaderboard/README.md)) |
| `services/usage/` | How the game is played ([how it works](usage/README.md)) |
| `services/<service>/cloudflare/` | What runs on Cloudflare: the Worker, its database's migrations, and `wrangler.json`. `.github/workflows/<service>-deploy.yml` puts it there |
| `services/<service>/github-actions/` | What runs on GitHub, for the service's other workflows, `.github/workflows/<service>-*.yml`. Each says at its top where its code is. Only the leaderboard has any |
| `services/shared/` | What any service may use: reading what was sent, asking Cloudflare about our databases from GitHub's jobs, telling the owner of trouble through Sentry, and telling senders apart for the limit on how much each may send |
| `services/deploy.ts` | What a deploy does before wrangler: make the database and the web address, if there are none |
| `services/package.json` | wrangler, which deploys them all. Apart from the game's packages, which every CI job installs |

A service never imports from another's folder. What two of them need goes in `services/shared/`, and what the game needs too in `src/`. (The usage page, `src/pages/tools/usage.html`, is not part of the game, and takes the shape of its totals from `services/usage/cloudflare/totals.ts`.)

## Setting up the account

They need a free Cloudflare account, and two settings in the GitHub repository (Settings, Secrets and variables, Actions).
Without them the jobs do nothing.

- The secret `CLOUDFLARE_API_TOKEN`: an account API token that may edit Workers Scripts and D1, and nothing else.
- The variable `CLOUDFLARE_ACCOUNT_ID`.

Then run the workflow that deploys the service (`.github/workflows/<service>-deploy.yml`). It makes the database, and claims a `workers.dev` address if the account
has none. After that, each push to `main` that changes the service deploys it.

The free plan allows the account 100,000 requests a day, and 100,000 rows written and 5 million read. The services share that: the usage service takes up to half
of the rows written (`services/usage/README.md`, Limits). Beyond the limits they answer with errors until midnight UTC, and nothing is charged.

## Trying one locally

From this folder, after `npm ci`, with `usage` in place of `leaderboard` for the other one:

```sh
npx wrangler d1 migrations apply star-melee-leaderboard --local --config leaderboard/cloudflare/wrangler.json
npx wrangler dev --config leaderboard/cloudflare/wrangler.json
```
