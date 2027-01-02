#!/usr/bin/env node
// Refuses library versions that came out too recently. Most hijacked npm packages are found and taken down within days,
// so a version has to have been out for as long as `min-release-age` in .npmrc says before we use it.
//
//   node tools/library-age.ts <commit>   # what the lockfiles have now that they didn't have in that commit
//
// npm keeps to .npmrc by itself when it picks versions, but only from npm 11.10 on (the one that comes with the Node of
// mise.toml does). So CI runs this whenever a lockfile changes, on all it names: the libraries of our libraries too.
//
// A fix for a critical security hole needn't wait: name its package in `min-release-age-exclude[]` in the same .npmrc,
// in the same pull request (.claude/rules/libraries.md). npm then takes any version of it, but here the line only counts
// for the pull request that adds it, so one that is left behind lets nothing more in.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
/** The folders with a lockfile and an .npmrc of their own. */
export const FOLDERS = ['', 'services/', 'tools/testing/stryker/'];
const REGISTRY = 'https://registry.npmjs.org/';
const DAY = 24 * 60 * 60 * 1000;

interface Locked {
  name?: string;
  version?: string;
  resolved?: string;
  integrity?: string;
  inBundle?: boolean;
}
export interface Library {
  name: string;
  version: string;
  resolved: string;
  integrity: string;
  bundled: boolean;
}
export interface Rules {
  days: number;
  exempt: string[];
}

/** The days a version waits, and the packages that don't, from an .npmrc. It may set nothing else: another registry, for one, would make npm's dates worthless. */
export function rules(npmrc: string): Rules {
  let days = 0;
  const exempt: string[] = [];
  for (const line of npmrc.split(/[\r\n]+/).filter((l) => l && !l.startsWith('#'))) {
    const age = /^min-release-age=(\d+)$/.exec(line),
      name = /^min-release-age-exclude\[\]=([\w@/.-]+)$/.exec(line);
    if (age) days = Number(age[1]);
    else if (name) exempt.push(name[1]);
    else
      throw new Error(
        `.npmrc may only have min-release-age=<days> and min-release-age-exclude[]=<one package's name>, without spaces, not "${line}"`,
      );
  }
  if (!days) throw new Error('.npmrc has no min-release-age');
  return { days, exempt };
}

/** The rules for a change to an .npmrc: an exemption that was there before it no longer counts. */
export function rulesFor(before: string | undefined, after: string): Rules {
  const { days, exempt } = rules(after),
    stale = before ? rules(before).exempt : [];
  return { days, exempt: exempt.filter((name) => !stale.includes(name)) };
}

/** What a lockfile installs that an earlier one didn't. */
export function added(before: string | undefined, after: string): Library[] {
  const libraries = (lock: string) =>
    Object.entries((JSON.parse(lock) as { packages: Record<string, Locked> }).packages)
      .filter(([path]) => path)
      .map(([path, p]) => ({
        name: p.name ?? path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length),
        version: p.version ?? '',
        resolved: p.resolved ?? '',
        integrity: p.integrity ?? '',
        bundled: p.inBundle === true,
      }));
  const id = (l: Library) => `${l.name} ${l.version} ${l.resolved} ${l.integrity}`;
  const known = new Set(before ? libraries(before).map(id) : []);
  return [
    ...new Map(
      libraries(after)
        .filter((l) => !known.has(id(l)))
        .map((l) => [id(l), l]),
    ).values(),
  ];
}

/** Why a library can't be used yet, or undefined if it can. `published` is when npm says each of its versions came out. */
export function problem(
  { name, version, resolved, bundled }: Library,
  published: Record<string, string>,
  { days, exempt }: Rules,
  now: number,
): string | undefined {
  const what = `${name} ${version}`;
  if (!isNameAndVersion(name, version)) return `${what} isn't a name and a version`;
  // From anywhere else, npm's date would be about another file. What comes inside another package's file has no address. If it
  // only claims to, npm downloads this version of it, so either way the date is the right one.
  if (!(bundled && !resolved) && resolved !== addressOnNpm(name, version))
    return `${what} doesn't come from its place on npm, but from ${resolved || 'nowhere'}`;
  if (!published[version]) return `${what} isn't on npm (any more)`;
  const ready = Date.parse(published[version]) + days * DAY;
  if (!(now >= ready) && !exempt.includes(name))
    return `${what} is less than ${days} days old: it can be used from ${new Date(ready).toISOString()}`;
}

/** (npm would take an address in either of them.) */
const isNameAndVersion = (name: string, version: string): boolean =>
  /^(@[\w.-]+\/)?[\w.-]+$/.test(name) && /^\d+\.\d+\.\d+(-[\w.-]+)?(\+[\w.-]+)?$/.test(version);

const addressOnNpm = (name: string, version: string): string =>
  `${REGISTRY}${name}/-/${name.slice(name.indexOf('/') + 1)}-${version}.tgz`;

async function publishedVersions(name: string): Promise<Record<string, string>> {
  for (let tries = 1; ; tries++) {
    try {
      const res = await fetch(REGISTRY + name.replace('/', '%2f'), { signal: AbortSignal.timeout(20_000) });
      if (res.status === 404) return {};
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const { time, versions } = (await res.json()) as {
        time: Record<string, string>;
        versions: Record<string, unknown>;
      };
      return Object.fromEntries(Object.entries(time).filter(([v]) => v in versions)); // (`time` keeps versions that were taken down)
    } catch (e) {
      if (tries === 3) throw e;
      await sleep(tries * 3000);
    }
  }
}

type Files = { lockfile: string; npmrc: string };

/** What is wrong with the new libraries of a folder, whose files were `before` (as far as they existed), and a line on them all. */
export async function check(
  before: Partial<Files>,
  after: Files,
  ask: typeof publishedVersions,
  now: number,
): Promise<{ problems: string[]; summary: string }> {
  const rule = rulesFor(before.npmrc, after.npmrc),
    libraries = added(before.lockfile, after.lockfile);
  const answers = await Promise.all(
    libraries.map(async (l) => {
      try {
        return problem(l, await ask(l.name), rule, now);
      } catch (e) {
        return `npm doesn't say how old ${l.name} ${l.version} is (${e}). Try again`;
      }
    }),
  );
  const problems = answers.filter((p) => p !== undefined);
  return {
    problems,
    summary: `${libraries.length} new versions, ${problems.length} refused${rule.exempt.length ? ` (needn't wait: ${rule.exempt.join(', ')})` : ''}`,
  };
}

if (import.meta.main) {
  const commit = process.argv[2];
  if (!commit) throw new Error('Say which commit to compare the lockfiles with');
  const git = (...args: string[]) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 1e8 });
  const then = (file: string) =>
    git('ls-tree', '--name-only', commit, file) ? git('show', `${commit}:${file}`) : undefined;
  const now = (file: string) => readFileSync(ROOT + file, 'utf8');
  for (const folder of FOLDERS) {
    const lockfile = `${folder}package-lock.json`,
      npmrc = `${folder}.npmrc`;
    const { problems, summary } = await check(
      { lockfile: then(lockfile), npmrc: then(npmrc) },
      { lockfile: now(lockfile), npmrc: now(npmrc) },
      publishedVersions,
      Date.now(),
    );
    for (const p of problems) console.error(`${lockfile}: ${p}`);
    console.log(`${lockfile}: ${summary}`);
    if (problems.length) process.exitCode = 1;
  }
}
