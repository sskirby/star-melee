// What the deploys of our services do on Cloudflare first (services/deploy.ts).
import '../support/no-network.ts';
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { prepare } from '../../services/deploy.ts';

const NO_ADDRESS = { code: 10007, message: 'no subdomain' };

/**
 * Cloudflare's account as the first deploy of `service` finds it: without an address, and with the databases of others.
 * `asked`: what it was asked to change. `refusal`: what it says to who asks for the address while there is none.
 */
function account(t: TestContext, service: string) {
  const file = path.join(mkdtempSync(path.join(os.tmpdir(), 'star-wrangler-')), 'wrangler.json'),
    it = { file, asked: [] as string[], refusal: NO_ADDRESS };
  t.after(() => rmSync(path.dirname(file), { recursive: true, force: true }));
  copyFileSync(new URL(`../../services/${service}/cloudflare/wrangler.json`, import.meta.url), file);
  let subdomain = '',
    databases = ['star-melee-leaderboard', 'star-melee-usage', 'star-melee-leaderboard-2']
      .filter((name) => name !== `star-melee-${service}`)
      .map((name) => ({ uuid: `that of ${name}`, name }));
  t.mock.method(globalThis, 'fetch', async (url: string, { method, body }: RequestInit) => {
    const at = url.split('/accounts/acc')[1],
      sent = body ? JSON.parse(body as string) : null;
    if (method !== 'GET') it.asked.push(`${method} ${at}`);
    if (at === '/workers/subdomain' && method === 'GET' && !subdomain)
      return Response.json({ success: false, errors: [it.refusal] }, { status: 500 });
    if (at === '/workers/subdomain' && method === 'PUT') subdomain = sent.subdomain;
    if (at === '/d1/database') databases = [...databases, { uuid: 'ours', name: sent.name }];
    const ofDatabases = method === 'POST' ? databases.at(-1) : databases;
    return Response.json({
      success: true,
      errors: [],
      result: at === '/workers/subdomain' ? { subdomain } : ofDatabases,
    });
  });
  Object.assign(process.env, { CLOUDFLARE_API_TOKEN: 'token', CLOUDFLARE_ACCOUNT_ID: 'acc' });
  t.after(() => {
    delete process.env.CLOUDFLARE_API_TOKEN;
    delete process.env.CLOUDFLARE_ACCOUNT_ID;
  });
  return it;
}
const databaseIn = (file: string) => JSON.parse(readFileSync(file, 'utf8')).d1_databases[0].database_id;

const CLAIMED = ['PUT /workers/subdomain', 'POST /d1/database'];

for (const service of ['leaderboard', 'usage']) {
  test(`an answer that says nothing about the address stops the deploy of the ${service} service`, async (t) => {
    const cloudflare = account(t, service);
    cloudflare.refusal = { code: 10001, message: 'busy' };
    await assert.rejects(prepare(cloudflare.file), /busy/);
    assert.deepEqual(cloudflare.asked, []);
  });

  test(`the first deploy of the ${service} service claims an address and makes the database`, async (t) => {
    const { file, asked } = account(t, service);
    await prepare(file);
    assert.deepEqual(asked, CLAIMED);
    assert.equal(databaseIn(file), 'ours');
  });

  test(`the next deploy of the ${service} service leaves the address and the database as they are`, async (t) => {
    const { file, asked } = account(t, service);
    await prepare(file);
    await prepare(file);
    assert.deepEqual(asked, CLAIMED);
    assert.equal(databaseIn(file), 'ours');
  });
}
