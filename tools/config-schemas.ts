// Makes the JSON schemas in schemas/ from the config types in src/, so the types are the
// only place that says what a config file may hold. The game checks every file it loads
// against them (src/config/schema.ts), and editors use them for autocomplete (.vscode/settings.json).
// tools/write-docs.ts writes them; unit/tools/config-schemas.test.ts fails while they are out of date.
import { fileURLToPath } from 'node:url';
import { createGenerator } from 'ts-json-schema-generator';
import { ABILITY_DEFAULTS, BURST_DEFAULTS, SHIP_DEFAULTS } from '../src/config/config-defaults.ts';
import type { Schema } from '../src/config/schema.ts';

const root = fileURLToPath(new URL('..', import.meta.url));

/** schemas/<name>: the type of the file it describes. */
const FILES = {
  'campaign.json': 'CampaignConfig',
  'controls.json': 'ControlsConfig',
  'game.json': 'GameConfig',
  'gauntlet.json': 'GauntletConfig',
  'missions.json': 'MissionsConfig',
  'net.json': 'NetConfig',
  'ship.json': 'ShipConfig',
  'ship-list.json': 'ShipList',
  'sound.json': 'SoundConfig',
  'teams.json': 'TeamsConfig',
};

/** What the code has a default for, by type: a ship's file may leave these out. */
const DEFAULTS: Record<string, object> = {
  ShipConfig: SHIP_DEFAULTS,
  BurstConfig: BURST_DEFAULTS,
  ...Object.fromEntries(
    Object.entries(ABILITY_DEFAULTS).map(([type, defaults]) => [
      `${type[0].toUpperCase()}${type.slice(1)}Ability`,
      defaults,
    ]),
  ),
};

/** Every schema file's name and text. */
export function configSchemas(): Record<string, string> {
  const generator = createGenerator({
    path: `${root}src/config/types.ts`,
    tsconfig: `${root}tsconfig.json`,
    skipTypeCheck: true,
    topRef: false,
  });
  return Object.fromEntries(
    Object.entries(FILES).map(([file, type]) => {
      const schema = generator.createSchema(type) as Schema;
      const definitions = schema.definitions ?? {};
      for (const [name, defaults] of Object.entries(DEFAULTS)) {
        if (name === type) allowLeavingOut(schema, defaults, definitions);
        else if (definitions[name]) allowLeavingOut(definitions[name], defaults, definitions);
      }
      allowNotes(schema);
      return [file, `${JSON.stringify(schema, null, 1)}\n`];
    }),
  );
}

/** A field with a default isn't required. */
function allowLeavingOut(schema: Schema, defaults: object, definitions: Record<string, Schema>): void {
  const s = schema.$ref ? definitions[schema.$ref.replace('#/definitions/', '')] : schema;
  s.required = s.required?.filter((key) => !Object.hasOwn(defaults, key));
  if (!s.required?.length) delete s.required;
  for (const [key, value] of Object.entries(defaults)) {
    if (typeof value === 'object' && !Array.isArray(value) && s.properties?.[key])
      allowLeavingOut(s.properties[key], value, definitions);
  }
}

/** Keys that start with an underscore are the author's notes, allowed in any object: the game ignores them. */
function allowNotes(schema: Schema): void {
  if (schema.additionalProperties !== undefined) schema.patternProperties = { '^_': {} };
  for (const part of [
    ...Object.values(schema.definitions ?? {}),
    ...Object.values(schema.properties ?? {}),
    ...(schema.anyOf ?? []),
    schema.items,
    schema.additionalProperties,
  ]) {
    if (part) allowNotes(part);
  }
}
