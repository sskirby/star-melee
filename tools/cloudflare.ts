#!/usr/bin/env node
// Our services on Cloudflare (services/), from GitHub's jobs:
//
//   node tools/cloudflare.ts prepare <folder>   make what the account lacks for the service of that folder (its database, a web address), and tell wrangler which database it is
//
// It needs $CLOUDFLARE_API_TOKEN and $CLOUDFLARE_ACCOUNT_ID.

import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

type Row = Record<string, string | number | null>;
/** Asks a database something. */
export type Query = (sql: string, ...params: (string | number | null)[]) => Promise<Row[]>;

/** The account's part of its services' web addresses (<service>.<this>.workers.dev), if it has none yet. */
const SUBDOMAIN = 'star-melee-game';
/** Cloudflare's error for an account without an address. */
const NO_ADDRESS = 10007;

async function cloudflare<T>(method: 'GET' | 'POST' | 'PUT', at: string, body?: unknown): Promise<T> {
  const { CLOUDFLARE_API_TOKEN: token, CLOUDFLARE_ACCOUNT_ID: account } = process.env;
  if (!token || !account) throw new Error('CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID must be set');
  const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}${at}`, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    signal: AbortSignal.timeout(30_000),
  });
  const said = (await res.json().catch(() => null)) as {
    success: boolean;
    errors: { code: number; message: string }[];
    result: T;
  } | null;
  if (!said?.success)
    throw Object.assign(new Error(`Cloudflare: ${said?.errors.map((e) => e.message).join('; ') || res.status}`), {
      codes: said?.errors.map((e) => e.code) ?? [],
    });
  return said.result;
}

const databaseId = async (name: string): Promise<string | undefined> =>
  (await cloudflare<{ uuid: string; name: string }[]>('GET', `/d1/database?name=${name}`)).find((d) => d.name === name)
    ?.uuid;

/** The database of this name. */
export async function connectTo(name: string): Promise<Query> {
  const id = await databaseId(name);
  if (!id) throw new Error(`there is no database ${name} yet: deploy its service first`);
  return async (sql, ...params) =>
    (await cloudflare<{ results: Row[] }[]>('POST', `/d1/database/${id}/query`, { sql, params }))[0].results;
}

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
  if (command !== 'prepare' || !folder) throw new Error('node tools/cloudflare.ts prepare <folder>');
  await prepare(path.join(folder, 'wrangler.json'));
}
