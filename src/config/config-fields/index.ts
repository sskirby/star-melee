// What each field of the config files other than ships is for: one file each
// here (ships and abilities are in src/config/ship-fields.ts and src/config/abilities/).
// The config editor shows these for the field under the cursor, and
// docs/config-reference.md lists them (`mise run docs`).
//
// Fields are named by dotted paths. `[]` stands for any item of a list
// ('players[].thrust') and `*` for any key of an object whose keys are free
// ('events.*'). A field with no description of its own shows its parent's.

import { GAME_DOCS } from './game.ts';
import { CONTROLS_DOCS } from './controls.ts';
import { SOUND_DOCS } from './sound.ts';
import { NET_DOCS } from './net.ts';
import { TEAMS_DOCS } from './teams.ts';
import { GAUNTLET_DOCS } from './gauntlet.ts';
import { CAMPAIGN_DOCS } from './campaign.ts';
import { MISSIONS_DOCS } from './missions.ts';
import { SHIP_LIST_DOCS } from './ship-list.ts';

export interface FileDocs {
  /** What the whole file is for. */
  about: string;
  /** Every field, by path: what it does. */
  fields: Record<string, string>;
}

/** By file, in the order the config editor lists them. */
export const FILE_DOCS: Record<string, FileDocs> = {
  'config/game.json': GAME_DOCS,
  'config/controls.json': CONTROLS_DOCS,
  'config/sound.json': SOUND_DOCS,
  'config/net.json': NET_DOCS,
  'config/teams.json': TEAMS_DOCS,
  'config/gauntlet.json': GAUNTLET_DOCS,
  'config/campaign.json': CAMPAIGN_DOCS,
  'config/missions.json': MISSIONS_DOCS,
  'config/ships/index.json': SHIP_LIST_DOCS,
};

export type JsonPath = (string | number)[];

/** 'players[].thrust' -> ['players', '[]', 'thrust'] */
export function patternSegments(pattern: string): string[] {
  return pattern.split('.').flatMap((part) => {
    const name = part.replace(/(\[\])+$/, '');
    return [name, ...Array<string>((part.length - name.length) / 2).fill('[]')];
  });
}

const matchesSegment = (seg: string, key: string | number) =>
  seg === '[]' ? typeof key === 'number' : typeof key === 'string' && (seg === '*' || seg === key);

const matches = (segs: string[], path: JsonPath) =>
  segs.length === path.length && segs.every((s, i) => matchesSegment(s, path[i]));

/** 'variety.centralBodyTypes[2].look' */
export function pathLabel(path: JsonPath): string {
  return path
    .map((k) => (typeof k === 'number' ? `[${k}]` : `.${k}`))
    .join('')
    .replace(/^\./, '');
}

/**
 * What the field at `path` is for: its own description, or the nearest one
 * above it (an item of a list, a colour in a palette). A key the descriptions
 * don't know, where its neighbours are described, is one the game ignores.
 */
export function describeField(docs: FileDocs, path: JsonPath): { field: string; doc: string } | null {
  const list = patterns(docs);
  const unknown = firstUnknown(list, path);
  if (unknown) return { field: pathLabel(unknown), doc: 'Not a setting the game knows: it ignores it.' };
  for (let n = path.length; n > 0; n--) {
    const at = path.slice(0, n);
    const hit = list.find(([segs]) => matches(segs, at));
    if (hit) return { field: pathLabel(at), doc: hit[1] };
  }
  return null;
}

const compiled = new Map<FileDocs, [string[], string][]>();
function patterns(docs: FileDocs): [string[], string][] {
  let list = compiled.get(docs);
  if (!list) {
    // Named keys before '*', so a field described on its own wins over the catch-all.
    list = Object.entries(docs.fields)
      .map(([p, doc]): [string[], string] => [patternSegments(p), doc])
      .sort(([a], [b]) => a.filter((s) => s === '*').length - b.filter((s) => s === '*').length);
    compiled.set(docs, list);
  }
  return list;
}

/** The way to the first key along `path` that the descriptions don't know, though they know its neighbours. */
function firstUnknown(list: [string[], string][], path: JsonPath): JsonPath | undefined {
  for (let k = 0; k < path.length; k++) {
    if (typeof path[k] !== 'string') continue;
    const parent = path.slice(0, k),
      here = path.slice(0, k + 1);
    if (
      list.some(([segs]) => extends_(segs, parent)) &&
      !list.some(([segs]) => matches(segs.slice(0, k + 1), here) && segs.length > k)
    )
      return here;
  }
  return undefined;
}

/** Does a pattern start like `prefix`, and go deeper than it? */
const extends_ = (segs: string[], prefix: JsonPath) =>
  segs.length > prefix.length && prefix.every((k, i) => matchesSegment(segs[i], k));
