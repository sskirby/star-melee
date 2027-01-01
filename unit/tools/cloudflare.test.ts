// What the deploys of our services do on Cloudflare first (tools/cloudflare.ts).
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { prepare } from '../../tools/cloudflare.ts';

for (const service of ['leaderboard', 'usage'])
  test(`the first deploy of the ${service} service claims an address and makes the database, and the next ones leave both as they are`, async (t) => {
    const file = path.join(mkdtempSync(path.join(os.tmpdir(), 'star-wrangler-')), 'wrangler.json'),
      asked: string[] = [];
    let error = { code: 10001, message: 'busy' };
    after(() => rmSync(path.dirname(file), { recursive: true, force: true }));
    copyFileSync(new URL(`../../services/${service}/wrangler.json`, import.meta.url), file);
    let subdomain = '',
      databases = ['star-melee-leaderboard', 'star-melee-usage', 'star-melee-leaderboard-2']
        .filter((name) => name !== `star-melee-${service}`)
        .map((name) => ({ uuid: `that of ${name}`, name }));
    t.mock.method(globalThis, 'fetch', async (url: string, { method, body }: RequestInit) => {
      const at = url.split('/accounts/acc')[1],
        sent = body ? JSON.parse(body as string) : null;
      if (method !== 'GET') asked.push(`${method} ${at}`);
      if (at === '/workers/subdomain' && method === 'GET' && !subdomain)
        return Response.json({ success: false, errors: [error] }, { status: 500 });
      if (at === '/workers/subdomain' && method === 'PUT') subdomain = sent.subdomain;
      if (at === '/d1/database') databases = [...databases, { uuid: 'ours', name: sent.name }];
      return Response.json({
        success: true,
        errors: [],
        result: at === '/workers/subdomain' ? { subdomain } : method === 'POST' ? databases.at(-1) : databases,
      });
    });
    Object.assign(process.env, { CLOUDFLARE_API_TOKEN: 'token', CLOUDFLARE_ACCOUNT_ID: 'acc' });
    t.after(() => {
      delete process.env.CLOUDFLARE_API_TOKEN;
      delete process.env.CLOUDFLARE_ACCOUNT_ID;
    });
    await assert.rejects(prepare(file), /busy/, 'which says nothing about the address');
    assert.deepEqual(asked, []);
    error = { code: 10007, message: 'no subdomain' };
    for (const round of ['first', 'second']) {
      await prepare(file);
      assert.deepEqual(asked, ['PUT /workers/subdomain', 'POST /d1/database'], round);
      assert.equal(JSON.parse(readFileSync(file, 'utf8')).d1_databases[0].database_id, 'ours');
    }
  });
