// Explains a config field: what the config editor shows for the field under
// the cursor, and what docs/config-reference.md is generated from.
// Every field is described in code: ship fields in src/config/ship-fields.ts,
// abilities in src/config/abilities/, and the other files in src/config/config-fields/.

import { ABILITIES, ABILITY_TYPES, abilityField } from './abilities/index.ts';
import { SHIP_ABOUT, SHIP_FIELDS, SHIP_SUBFIELDS } from './ship-fields.ts';
import { FILE_DOCS, describeField, pathLabel } from './config-fields/index.ts';
import type { Json } from './types.ts';

export interface FieldHelp {
  /** The field, as a dotted path ("primary.homing"). */
  field: string;
  doc: string;
}

/**
 * What the field at `path` in config file `file` is for. `value` is the file's
 * content (to tell which type an ability is), or undefined if it doesn't parse.
 */
export function fieldHelp(file: string, path: (string | number)[], value: Json): FieldHelp | null {
  const docs = Object.hasOwn(FILE_DOCS, file) ? FILE_DOCS[file] : null;
  if (isShipFile(file)) return path.length ? shipHelp(path, value) : { field: file, doc: SHIP_ABOUT };
  if (!docs) return null;
  const tasks = changedTasksIn(file, path);
  if (tasks > 0 && path.length > tasks + 1) return taskHelp(path, tasks);
  return path.length ? describeField(docs, path) : { field: file, doc: docs.about };
}

/** Where in this path the numbers begin that a mode has in place of those of a mission's tasks. -1 if it isn't about them. */
const changedTasksIn = (file: string, path: (string | number)[]): number =>
  ['config/gauntlet.json', 'config/campaign.json'].includes(file) ? path.indexOf('tasks') : -1;

/** What one of those is for, which is described where the mission is. `tasks`: where they begin in the path. */
function taskHelp(path: (string | number)[], tasks: number): FieldHelp | null {
  const inMission = ['list', 0],
    help = describeField(FILE_DOCS['config/missions.json'], [...inMission, ...path.slice(tasks)]);
  return help && { ...help, field: help.field.replace(pathLabel(inMission), pathLabel(path.slice(0, tasks))) };
}

const isShipFile = (file: string) => /^config\/ships\/(?!index\.json$)[^/]+\.json$/.test(file);

function shipHelp(path: (string | number)[], ship: Json): FieldHelp | null {
  const [top, field] = path;
  if (typeof top !== 'string') return null;
  if (!Object.hasOwn(SHIP_FIELDS, top)) return { field: top, doc: 'Not a ship setting: the game ignores it.' };
  if ((top === 'primary' || top === 'secondary') && typeof field === 'string')
    return { field: `${top}.${field}`, doc: aboutAbility(own(own(ship, top), 'type'), field) };
  const sub = typeof field === 'string' ? SHIP_SUBFIELDS[`${top}.${field}`] : undefined;
  if (sub) return { field: `${top}.${field}`, doc: sub };
  return { field: top, doc: SHIP_FIELDS[top as keyof typeof SHIP_FIELDS] };
}

const own = (obj: Json, k: string | number): Json =>
  obj !== null && typeof obj === 'object' && Object.hasOwn(obj, k) ? obj[k] : undefined;

/** What a field of an ability is for, if it is of this type. */
function aboutAbility(type: Json, field: string): string {
  const named = typeof type === 'string' ? type : undefined;
  if (field === 'type') return aboutType(named);
  if (named === undefined) return "Set this ability's type first.";
  return abilityField(named, field)?.doc ?? `Not a ${named} setting: the game ignores it.`;
}

/** What this type of ability does, if there is such a type, and which there are. */
function aboutType(type: string | undefined): string {
  const kind =
    type !== undefined && Object.hasOwn(ABILITIES, type) ? ABILITIES[type as keyof typeof ABILITIES] : undefined;
  return `${kind ? `${kind.type}: ${kind.doc} ` : ''}One of ${ABILITY_TYPES.join(', ')}.`;
}

/** The reference for every config file as Markdown (docs/config-reference.md; `mise run docs` writes it). */
export function configReference(): string {
  const esc = (s: string) => s.replace(/\|/g, '\\|');
  const out: string[] = [
    '# Config reference',
    '',
    '<!-- Generated from src/config/ship-fields.ts, src/config/abilities/ and src/config/config-fields/ by `mise run docs`. Edit those, not this file. -->',
    '',
    'What every field in `config/` does. The in-game tweaks editor (opened from the settings) shows these notes for the field under the cursor.',
    "In a field's name, `[]` stands for any item of a list and `*` for any key.",
    '',
    '- [Ship fields](#ship-fields) and [abilities](#abilities): `config/ships/<id>.json`',
    ...Object.keys(FILE_DOCS).map((file) => `- [\`${file}\`](#${file.replace(/[^a-z0-9-]/g, '')})`),
    '',
    '## Ship fields',
    '',
    `${SHIP_ABOUT} Each ship is one file, \`config/ships/<id>.json\`.`,
    '',
    '| Field | What it does |',
    '|---|---|',
  ];
  for (const [k, doc] of Object.entries(SHIP_FIELDS)) out.push(`| \`${k}\` | ${esc(doc)} |`);
  for (const [k, doc] of Object.entries(SHIP_SUBFIELDS)) out.push(`| \`${k}\` | ${esc(doc)} |`);
  out.push(
    '',
    '## Abilities',
    '',
    "A ship's `primary` and `secondary` are abilities, each with a `type`. Holding a key repeats an ability at a rate",
    'every ship shares (`combat.repeatsPerSecond` for primaries and the slower `combat.secondaryRepeatsPerSecond` for',
    'secondaries, in `config/game.json`), so energy is what limits it. An ability that lasts',
    "a while (shield, buff, cloak, a grapple) can't be renewed while it is on; a held key fires it again once it runs out.",
  );
  for (const type of ABILITY_TYPES) {
    const kind = ABILITIES[type];
    const defaults = kind.defaults as Record<string, unknown>;
    out.push('', `### \`${type}\``, '', kind.doc, '', '| Field | Default | What it does |', '|---|---|---|');
    for (const [k, info] of Object.entries(kind.fields) as [string, { doc: string }][]) {
      const d = defaults[k];
      out.push(`| \`${k}\` | ${d === undefined ? '' : `\`${esc(JSON.stringify(d))}\``} | ${esc(info.doc)} |`);
    }
  }
  for (const [file, docs] of Object.entries(FILE_DOCS)) {
    out.push('', `## \`${file}\``, '', docs.about, '', '| Field | What it does |', '|---|---|');
    for (const [k, doc] of Object.entries(docs.fields)) out.push(`| \`${k}\` | ${esc(doc)} |`);
  }
  return out.join('\n') + '\n';
}
