#!/usr/bin/env node
// Model-check the online protocol with TLC, the TLA+ model checker.
//
// tla/HostTicks.tla models how every screen plays the same ticks, src/online/host-ticks.ts (and the spectator feed
// in src/online/spectators.ts); tla/Match.tla how a match ends and the next one starts
// (src/online/online.ts with the files that its header names, src/online/online-gauntlet.ts). Each tla/<Module>.<name>.cfg is one model of tla/<Module>.tla
// to check: its sizes and which properties must hold.
//
//   node tools/testing/tla.ts                      # check every tla/*.cfg
//   node tools/testing/tla.ts Match                # every model of tla/Match.tla
//   node tools/testing/tla.ts HostTicks.Spectator   # just tla/HostTicks.Spectator.cfg
//
// TLC needs Java (`mise run tla` brings it). Its jar is downloaded once, at a
// pinned version checked by hash, into node_modules/.cache/tla/.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const SPEC = join(ROOT, 'tla');
const TLA_VERSION = '1.7.4';
const JAR_URL = `https://github.com/tlaplus/tlaplus/releases/download/v${TLA_VERSION}/tla2tools.jar`;
const JAR_SHA256 = '936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88';
const CACHE = join(ROOT, 'node_modules', '.cache', 'tla');
const JAR = join(CACHE, `tla2tools-${TLA_VERSION}.jar`);

async function jar(): Promise<string> {
  if (existsSync(JAR) && sha256(readFileSync(JAR)) === JAR_SHA256) return JAR;
  console.log(`Downloading TLA+ tools ${TLA_VERSION}...`);
  const res = await fetch(JAR_URL);
  if (!res.ok) throw new Error(`${JAR_URL}: HTTP ${res.status}`);
  const data = new Uint8Array(await res.arrayBuffer());
  if (sha256(data) !== JAR_SHA256) throw new Error(`${JAR_URL} is not the file expected (sha256 differs)`);
  mkdirSync(CACHE, { recursive: true });
  writeFileSync(JAR, data);
  return JAR;
}

const sha256 = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');

const java = spawnSync('java', ['-version'], { encoding: 'utf8' });
if (java.error) {
  console.error('TLC needs Java. Run this as `mise run tla`, which installs it.');
  process.exit(1);
}

const only = process.argv.slice(2);
const models = readdirSync(SPEC)
  .filter((f) => f.endsWith('.cfg'))
  .map((f) => f.slice(0, -4))
  .filter((m) => !only.length || only.some((o) => m === o || m.startsWith(`${o}.`)))
  .sort();
if (!models.length) {
  console.error(`No model ${only.join(', ')} in tla/.`);
  process.exit(1);
}

const tools = await jar();
let failed = 0;
for (const model of models) {
  const meta = mkdtempSync(join(tmpdir(), 'tlc-'));
  const start = performance.now();
  const run = spawnSync(
    'java',
    [
      '-XX:+UseParallelGC',
      '-cp',
      tools,
      'tlc2.TLC',
      '-config',
      join(SPEC, `${model}.cfg`),
      '-workers',
      'auto',
      '-metadir',
      meta,
      join(SPEC, `${model.split('.')[0]}.tla`),
    ],
    { cwd: SPEC, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 },
  );
  rmSync(meta, { recursive: true, force: true });
  const out = `${run.stdout}${run.stderr}`;
  const states = [...out.matchAll(/([\d,]+) distinct states found/g)].at(-1)?.[1] ?? '?';
  const secs = ((performance.now() - start) / 1000).toFixed(0);
  if (run.status === 0) {
    console.log(`✔ ${model}: no errors in ${states} states (${secs}s)`);
  } else {
    failed++;
    // TLC's report: which property failed, and the steps that lead there.
    const from = out.search(/^Error:/m);
    console.log(`✖ ${model}\n${from >= 0 ? out.slice(from) : out}`);
  }
}
process.exit(failed ? 1 : 0);
