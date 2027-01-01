// The ways to play (src/match/modes/), whichever they are. What each does is tested in its own files.
import test from 'node:test';
import { execFile } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { promisify } from 'node:util';

const folder = new URL('../../../../src/match/modes/', import.meta.url);

test("each mode's file can be the first that is loaded, though the rules of matches load it and it is about them", async () => {
  await Promise.all(
    readdirSync(folder).map((file) =>
      promisify(execFile)(process.execPath, [
        '--input-type=module',
        '-e',
        `await import(${JSON.stringify(new URL(file, folder).href)})`,
      ]),
    ),
  );
});
