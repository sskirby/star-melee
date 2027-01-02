// The JSON schemas that are made from the config types (tools/config-schemas.ts).
import '../support/no-network.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { configSchemas } from '../../tools/config-schemas.ts';

const SCHEMAS = new URL('../../schemas/', import.meta.url);

test('schemas/ is up to date with the config types (mise run docs)', () => {
  for (const [file, text] of Object.entries(configSchemas()))
    assert.equal(readFileSync(new URL(file, SCHEMAS), 'utf8'), text, file);
});

test('schemas/ has no schema that nothing makes', () =>
  assert.deepEqual(readdirSync(SCHEMAS).sort(), Object.keys(configSchemas()).sort()));
