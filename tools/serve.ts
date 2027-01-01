#!/usr/bin/env node
// Serve the game from this checkout on the first free port.
//
// Every git worktree can run its own copy side by side: the first one gets
// port 8000, the next 8001, and so on. Pass a port (or set PORT) to pin one.
//
//   node tools/serve.ts          # Vite dev server, first free port from 8000
//   node tools/serve.ts 8005     # exactly this port
//   node tools/serve.ts --built  # build dist/ first and serve that instead
//   node tools/serve.ts --lan    # also on the local network, to try it on a phone
//
// The dev server sends everything with caching off and rebuilds modules on
// request, so a plain reload always shows the files currently on disk.

import { execFileSync } from 'node:child_process';
import { connect } from 'node:net';
import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';
import { build, createServer, preview } from 'vite';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const CONFIG = `${ROOT}vite.config.ts`;
const FIRST_PORT = 8000;
const PORTS_TO_TRY = 100;

const args = process.argv.slice(2);
const built = args.includes('--built');
const lan = args.includes('--lan');
const pinned = args.find((a) => !a.startsWith('--')) ?? process.env.PORT;

function branchName() {
  try {
    return execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
}

// Node binds with SO_REUSEADDR, so on macOS a listen() on 127.0.0.1 can
// succeed even when another server holds the port on all interfaces. Ask
// first: if anything answers on the port, it's taken.
function answers(port: number, host: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ port, host });
    socket.setTimeout(300);
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('timeout', () => {
      socket.destroy();
      resolve(false);
    });
    socket.once('error', () => resolve(false));
  });
}

async function isTaken(port: number): Promise<boolean> {
  return (await answers(port, '127.0.0.1')) || (await answers(port, '::1'));
}

async function pickPort(): Promise<number> {
  if (pinned) {
    if (await isTaken(Number(pinned))) {
      console.error(`Can't use port ${pinned}: it's taken. Leave the port out to take the first free one.`);
      process.exit(1);
    }
    return Number(pinned);
  }
  for (let port = FIRST_PORT; port < FIRST_PORT + PORTS_TO_TRY; port++) {
    if (!(await isTaken(port))) return port;
  }
  console.error(`No free port between ${FIRST_PORT} and ${FIRST_PORT + PORTS_TO_TRY - 1}`);
  process.exit(1);
}

const port = await pickPort();
// Only this machine, unless asked: --lan lets a phone on the same Wi-Fi open it
// (and anyone else on that network, so use it at home, not on public Wi-Fi).
const options = { port, strictPort: true, host: lan ? '0.0.0.0' : '127.0.0.1' };
if (built) {
  await build({ configFile: CONFIG, logLevel: 'warn' });
  await preview({ configFile: CONFIG, preview: options });
} else {
  const server = await createServer({ configFile: CONFIG, server: options });
  await server.listen();
}
console.log(`Star Melee (${branchName()}${built ? ', built' : ''}) at http://localhost:${port}/`);
if (lan) {
  const addresses = Object.values(networkInterfaces())
    .flat()
    .filter((a) => a && a.family === 'IPv4' && !a.internal)
    .map((a) => a!.address);
  for (const a of addresses) console.log(`  on the local network: http://${a}:${port}/`);
}
