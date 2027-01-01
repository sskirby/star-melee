// What the tests of tweaks share.
import { readFileSync } from 'node:fs';

export const fsRead = (path: string) => {
  let text: string;
  try {
    text = readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');
  } catch {
    throw new Error(`Could not load ${path} (404)`);
  }
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new Error(`${path} is not valid JSON: ${(e as Error).message}`);
  }
};
