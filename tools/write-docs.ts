#!/usr/bin/env node
// Writes what is made from the config types and field descriptions in the code: docs/config-reference.md
// (src/config/config-docs.ts) and the JSON schemas in schemas/ (tools/config-schemas.ts). Tests fail while either is out of date.
import { mkdir, writeFile } from 'node:fs/promises';
import { configReference } from '../src/config/config-docs.ts';
import { configSchemas } from './config-schemas.ts';

await writeFile(new URL('../docs/config-reference.md', import.meta.url), configReference());
console.log('Wrote docs/config-reference.md');
await mkdir(new URL('../schemas/', import.meta.url), { recursive: true });
for (const [file, text] of Object.entries(configSchemas()))
  await writeFile(new URL(`../schemas/${file}`, import.meta.url), text);
console.log('Wrote schemas/');
