// The config for the pages beside the game (tools/model-gallery.html, tools/sound-board.html): the game's own files
// with the player's saved tweaks on top, as the game reads them. It changes nothing in the tweaks: updating old ones,
// and telling the player about it, is left to the game (src/pages/index.ts).

import { loadConfig } from '../../config/config.ts';
import { readShipped } from '../../config/shipped-config.ts';
import { browserStorage } from '../../browser/storage.ts';
import { TweakStore, tweakedReadJson, type TweakStorage } from '../../config/tweaks.ts';
import type { Config } from '../../config/types.ts';

export interface PageConfig {
  config: Config;
  /** Whether any saved tweak is in it. */
  tweaked: boolean;
  /** What is wrong with the saved tweaks: why they were left out, or what an update of them had to drop. */
  problem?: string;
}

/** `search`: the page's query, where ?notweaks leaves the tweaks out. */
export function pageConfig(search: string, storage: TweakStorage | null = browserStorage()): PageConfig {
  const readOnly: TweakStorage = {
    getItem: (key) => storage?.getItem(key) ?? null,
    setItem: () => {},
    removeItem: () => {},
  };
  const store = new TweakStore(readOnly);
  const files = new URLSearchParams(search).has('notweaks') ? {} : store.load();
  try {
    const problem = store.warnings.join(' ') || undefined;
    return { config: loadConfig(tweakedReadJson(readShipped, files)), tweaked: Object.keys(files).length > 0, problem };
  } catch (e) {
    return {
      config: loadConfig(readShipped),
      tweaked: false,
      problem: `Your saved tweaks are left out: ${(e as Error).message}`,
    };
  }
}
