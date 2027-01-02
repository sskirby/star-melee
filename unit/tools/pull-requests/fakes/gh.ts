// Runs tools/pull-requests/pr.ts with a stand-in for GitHub's `gh`, whose answers come from the test, and one for the `curl` it asks Sentry with.
//
// pr.ts asks gh dozens of times for one merge. A stand-in written in JavaScript took most of these tests' time to
// start up, so this one is a few lines of shell that pass the question on to a server in the test's own process.
// They use bash's own connections, as starting curl takes longer than all the rest.

import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import type { AddressInfo, Socket } from 'node:net';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const PR = fileURLToPath(new URL('../../../../tools/pull-requests/pr.ts', import.meta.url));

/** Sends the server how many arguments it got, and each of them. The answer's first line says if it is an error, which goes to stderr. (The real one
 * finds out which repository is meant from the folder it runs in, which so has to be the tool's own, not wherever that was started.) */
const gh = (port: number) => `#!/bin/bash
[ "$PWD" -ef '${path.dirname(PR)}' ] || { echo "gh was run in $PWD" >&2; exit 1; }
exec 3<>/dev/tcp/127.0.0.1/${port} || exit 1
printf '%s\\0' "$#" "$@" >&3
read -r status <&3
[ "$status" = ok ] && exec cat <&3
cat <&3 >&2
exit 1
`;

/** The arguments that the fake gh sends: how many there are, then each, each followed by \0. */
async function argsSent(socket: Socket): Promise<string[]> {
  let asked: string[] = [''];
  for await (const some of socket.setEncoding('utf8').iterator({ destroyOnReturn: false })) {
    asked = (asked.join('\0') + some).split('\0');
    if (asked.length > 1 && asked.length === Number(asked[0]) + 2) break; // (what follows the last \0 is empty)
  }
  return asked.slice(1, -1);
}

/** A curl in the folder by which Sentry, asked for the issues of production, answers `says`. */
function fakeSentry(folder: string, says: string): void {
  writeFileSync(path.join(folder, 'sentry'), says);
  writeFileSync(
    path.join(folder, 'curl'),
    `#!/bin/bash\n[[ "$*" == *' https://us.sentry.io/api/0/projects/'*'/issues/?'*'&environment=production' ]] && exec cat '${path.join(folder, 'sentry')}'\nprintf '[]\\n404'\n`,
    { mode: 0o755 },
  );
}

/**
 * Runs `pr.ts` with these arguments, using `folder` for the stand-in's files. `answer` gets gh's arguments and returns what it
 * prints, or throws what it complains about. What changes something on GitHub happens `slow` milliseconds later, so that a
 * request that pr.ts doesn't wait for comes too late. `sentry` is what curl prints: Sentry's answer, and its status on a line of its own. Returns whether pr.ts succeeded, and what it printed.
 */
export async function runPr(
  folder: string,
  answer: (args: string[]) => string,
  args: string[],
  {
    cwd = fileURLToPath(new URL('../../../../', import.meta.url)),
    env = process.env,
    slow = 0,
    sentry = '[]\n200',
  } = {},
): Promise<{ ok: boolean; said: string }> {
  const server = createServer(async (socket) => {
    socket.on('error', () => {}); // (pr.ts was stopped meanwhile)
    const args = await argsSent(socket);
    if (slow && args.some((a) => ['POST', 'PATCH', 'PUT', 'DELETE'].includes(a))) await sleep(slow); // lint-ok sleep: a slow GitHub
    try {
      socket.end(`ok\n${answer(args)}`);
    } catch (e) {
      socket.end(`error\n${(e as Error).message}\n`);
    }
  });
  await once(server.listen(0, '127.0.0.1'), 'listening');
  writeFileSync(path.join(folder, 'gh'), gh((server.address() as AddressInfo).port), { mode: 0o755 });
  fakeSentry(folder, sentry);
  try {
    return await new Promise((resolve) => {
      execFile(
        process.execPath,
        [PR, ...args],
        {
          cwd,
          env: { ...env, PATH: `${folder}${path.delimiter}${process.env.PATH}`, PR_POLL_SECONDS: '0.01' },
          timeout: 40_000,
        },
        (error, out, err) => resolve({ ok: !error, said: out + err }),
      );
    });
  } finally {
    server.close();
  }
}
