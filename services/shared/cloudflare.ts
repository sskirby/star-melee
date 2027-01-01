// Asks Cloudflare's own API about our account, and its databases, from GitHub's jobs. (A Worker has its database at hand.)

type Row = Record<string, string | number | null>;
/** Asks a database something. */
export type Query = (sql: string, ...params: (string | number | null)[]) => Promise<Row[]>;

/** Asks Cloudflare for something, or to change it. It needs $CLOUDFLARE_API_TOKEN and $CLOUDFLARE_ACCOUNT_ID. */
export async function cloudflare<T>(method: 'GET' | 'POST' | 'PUT', at: string, body?: unknown): Promise<T> {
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

/** The id of the database of this name, if there is one. */
export const databaseId = async (name: string): Promise<string | undefined> =>
  (await cloudflare<{ uuid: string; name: string }[]>('GET', `/d1/database?name=${name}`)).find((d) => d.name === name)
    ?.uuid;

/** The database of this name. */
export async function connectTo(name: string): Promise<Query> {
  const id = await databaseId(name);
  if (!id) throw new Error(`there is no database ${name} yet: deploy its service first`);
  return async (sql, ...params) =>
    (await cloudflare<{ results: Row[] }[]>('POST', `/d1/database/${id}/query`, { sql, params }))[0].results;
}
