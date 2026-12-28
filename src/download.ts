// Downloads a JSON file that is served beside the page, and tries again if it does not arrive.

import type { Json } from './types.ts';

/** A file did not arrive, which says nothing about whether the game has it: the connection dropped, or the server is in trouble. */
export class DownloadError extends Error {}

/** How long to wait before each new try at a file that did not arrive, in milliseconds. */
const RETRY_WAITS = [500, 1500];

/** The JSON file at this path. */
export async function downloadJson(path: string): Promise<Json> {
  for (const wait of RETRY_WAITS) {
    try {
      return await fetchOnce(path);
    } catch (e) {
      if (!(e instanceof DownloadError)) throw e;
    }
    await new Promise((resolve) => setTimeout(resolve, wait));
  }
  return fetchOnce(path);
}

async function fetchOnce(path: string): Promise<Json> {
  try {
    const res = await fetch(path, { cache: 'no-cache' });
    if (res.status >= 500 || res.status === 408 || res.status === 429) throw new Error(String(res.status)); // the server is too busy, or broken
    if (!res.ok) throw new MissingError(`Could not load ${path} (${res.status})`);
    return await res.json();
  } catch (e) {
    if (e instanceof MissingError) throw e;
    if (e instanceof SyntaxError) throw new Error(`${path} is not valid JSON: ${e.message}`);
    throw new DownloadError(`Could not download ${path} (${(e as Error).message})`);
  }
}

/** The server answered that it has no such file, or won't give it. */
class MissingError extends Error {}
