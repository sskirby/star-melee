// One font for every page of the browser tests and the /verify kit, so that a layout is the same on CI, in the cloud and wherever else it is tried
// (e2e/support/fonts.conf says which). Only Linux takes fonts from such a file: on a Mac the pages have the Mac's own.
import { fileURLToPath } from 'node:url';

/** For the `env` of Playwright's launch options. */
export const FONTS_ENV: Record<string, string | undefined> = {
  ...process.env,
  FONTCONFIG_FILE: fileURLToPath(new URL('fonts.conf', import.meta.url)),
};
