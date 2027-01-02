// A git repository for a test, by itself: no user of this machine, and nothing signed (not a test file itself).
import { execFileSync } from 'node:child_process';

/** What git needs to commit as nobody in particular. */
export const AS_NOBODY = ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false'];

/** Runs git in this folder, and returns what it prints. */
export const gitIn = (folder: string, ...args: string[]): string =>
  execFileSync('git', [...AS_NOBODY, ...args], {
    cwd: folder,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
