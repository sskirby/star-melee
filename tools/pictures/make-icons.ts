#!/usr/bin/env node
// Draw the PNG icons in public/:
// - icon-32.png, the tab icon for browsers that won't show the SVG one
//   (some Safari versions), drawn from public/icon.svg;
// - icon-180/192/512.png, the home-screen and splash-screen icons
//   (apple-touch-icon on iOS, the manifest's icons on Android): the Talon
//   Interceptor's own model over a starfield, rendered by tools/pictures/icon.html.
//
//   node tools/pictures/make-icons.ts
//
// Run it after changing icon.svg, tools/pictures/icon.html, tools/pictures/icon-backdrop.svg or
// the Talon's model, and bump the ?v= on the icon links in index.html so
// browsers that cached the old icons fetch the new ones.

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const PUBLIC = ROOT + 'public/';
const LARGE = [180, 192, 512];

const server = await createServer({ root: ROOT, logLevel: 'warn', server: { port: 0, host: '127.0.0.1' } });
await server.listen();
const base = server.resolvedUrls!.local[0];
// Software WebGL, so it renders the same with or without a GPU.
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const tab = await browser.newPage({ viewport: { width: 32, height: 32 } });
  await tab.setContent(
    `<style>html,body{margin:0;background:transparent}svg{display:block;width:32px;height:32px}</style>${readFileSync(PUBLIC + 'icon.svg', 'utf8')}`,
  );
  save('icon-32.png', await tab.screenshot({ omitBackground: true }));

  for (const size of LARGE) {
    const page = await browser.newPage({ viewport: { width: size, height: size } });
    page.on('pageerror', (e) => {
      throw e;
    });
    await page.goto(`${base}tools/pictures/icon.html?size=${size}`);
    await page.waitForFunction(() => (window as { iconReady?: boolean }).iconReady, null, { timeout: 30_000 });
    save(`icon-${size}.png`, await page.locator('canvas').screenshot());
    await page.close();
  }
} finally {
  await browser.close();
  await server.close();
}

function save(name: string, png: Buffer) {
  writeFileSync(PUBLIC + name, png);
  console.log(`public/${name}`);
}
