#!/usr/bin/env node
// What the deploys of our services do on Cloudflare before wrangler (.github/workflows/<service>-deploy.yml):
//
//   node services/deploy.ts prepare <folder>   make what the account lacks for the service of that folder (its database, a web address), and tell wrangler which database it is
//
// It needs $CLOUDFLARE_API_TOKEN and $CLOUDFLARE_ACCOUNT_ID.

import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { cloudflare, databaseId } from './shared/cloudflare.ts';

/** The account's part of its services' web addresses (<service>.<this>.workers.dev), if it has none yet. */
const SUBDOMAIN = 'star-melee-game';
/** Cloudflare's error for an account without an address. */
const NO_ADDRESS = 10007;

/** `wranglerConfig`: the service's wrangler.json, which gets the id of the database it names. */
export async function prepare(wranglerConfig: string): Promise<void> {
  const address = await cloudflare<{ subdomain?: string } | null>('GET', '/workers/subdomain').catch(
    (e: Error & { codes?: number[] }) => {
      if (e.codes?.includes(NO_ADDRESS)) return null;
      throw e;
    },
  );
  if (!address?.subdomain) await cloudflare('PUT', '/workers/subdomain', { subdomain: SUBDOMAIN });
  const config = JSON.parse(readFileSync(wranglerConfig, 'utf8')),
    [database] = config.d1_databases,
    name: string = database.database_name;
  database.database_id =
    (await databaseId(name)) ?? (await cloudflare<{ uuid: string }>('POST', '/d1/database', { name })).uuid;
  writeFileSync(wranglerConfig, JSON.stringify(config, null, 2));
}

if (import.meta.main) {
  const [command, folder] = process.argv.slice(2);
  if (command !== 'prepare' || !folder) throw new Error('node services/deploy.ts prepare <folder>');
  await prepare(path.join(folder, 'wrangler.json'));
}
