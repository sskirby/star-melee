// JSON Merge Patches (RFC 7386), the form a player's tweaks are kept in (src/config/tweaks.ts): only the fields that changed, with null
// meaning "removed". The migrations of old tweaks (src/config/migrations.ts) make them too.

import type { Json } from './types.ts';

/** Is it a plain object, and no list? */
export const isObj = (v: unknown): v is Record<string, Json> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Apply a JSON Merge Patch: objects merge, null deletes, anything else replaces. */
export function mergePatch(target: Json, patch: Json): Json {
  if (!isObj(patch)) return structuredClone(patch);
  const out: Record<string, Json> = isObj(target) ? structuredClone(target) : {};
  for (const [k, v] of Object.entries(patch)) {
    if (k === '__proto__') continue; // see deepMerge
    if (v === null) delete out[k];
    else out[k] = mergePatch(out[k], v);
  }
  return out;
}

/** The smallest merge patch that turns `base` into `edited` (undefined when they are equal). */
export function diffPatch(base: Json, edited: Json): Json {
  if (!isObj(base) || !isObj(edited)) return sameJson(base, edited) ? undefined : structuredClone(edited);
  const patch: Record<string, Json> = {};
  for (const k of Object.keys(base)) if (!(k in edited)) patch[k] = null;
  for (const [k, v] of Object.entries(edited)) {
    if (k === '__proto__') continue; // see deepMerge
    if (!(k in base)) {
      patch[k] = structuredClone(v);
      continue;
    }
    const d = diffPatch(base[k], v);
    if (d !== undefined) patch[k] = d;
  }
  return Object.keys(patch).length ? patch : undefined;
}

/** Do they come to the same text as JSON? (Which also minds the order of an object's fields.) */
export function sameJson(a: Json, b: Json): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
