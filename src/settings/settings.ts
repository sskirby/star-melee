// What a player sets for themselves on the Settings page (src/ui/settings-ui.tsx): how the game looks to them and which keys they use, never how it
// plays, which is the config's (config/, and the tweaks to it). Online everyone has their own. Remembered in this browser.
// (The name and the volume are on that page too, but have homes of their own: Game.myName and src/sound/audio.ts.)

import { type KeyLayout, type Letters, isKeyLayout, isLetters } from './key-layouts.ts';
import { type OwnKeys, checkKeys } from '../config/key-names.ts';
import { keep, readKept } from '../browser/storage.ts';
import type { MovedSettings } from '../config/migrations.ts';

export type Detail = 'auto' | 'high' | 'low' | 'battery';
export const DETAILS: readonly Detail[] = ['auto', 'high', 'low', 'battery'];

/** When ships carry their markers. 'auto': only in a fight that two or more people fly in, who may want to call a ship out to each other. */
export type ShipMarks = 'auto' | 'on' | 'off';
export const SHIP_MARKS_SHOWN: readonly ShipMarks[] = ['auto', 'on', 'off'];

export interface Settings {
  /** Explosions shake the camera. */
  cameraShake: boolean;
  /** Music on the menu, the map and in fights. */
  music: boolean;
  /** How finely to draw: game.json render.quality.high or .low, or whichever suits the device. 'battery': low, with fewer frames a second and fewer pixels (render.batterySaver). */
  detail: Detail;
  /** Show the frames drawn a second. */
  frameRate: boolean;
  /** Crew and energy as arcs around each ship. */
  shipGauges: boolean;
  /** A symbol on each ship and in its player's box, to call it out by (src/render/ship-marks.ts). */
  shipMarks: ShipMarks;
  /** Faint rings around the central body that hint at its pull. */
  gravityRings: boolean;
  /** The arrow that shows a ship too deep in the central body's pull the way out. */
  wayOut: boolean;
  /** What is said of the moments in the highlights, such as a joke about a ship that flew itself to death. */
  jokes: boolean;
  /** The best moments of a fight, played again before its result. */
  highlights: boolean;
  /** Which set of keys is in use (src/settings/key-layouts.ts). */
  keyLayout: KeyLayout;
  /** The keys of the 'custom' layout, kept while another is in use. */
  customKeys: OwnKeys | null;
  /** The letters printed on this keyboard, for the names of keys. */
  letters: Letters;
}

const lessMotion = typeof window === 'undefined' ? null : window.matchMedia('(prefers-reduced-motion: reduce)');

const SETTINGS_KEY = 'starMelee.settings';
/** Where the camera shake was kept (on / off) before there was a Settings page. */
const SHAKE_KEY = 'starMelee.cameraShake';

/** What the player has set, here or on an earlier visit. */
let picked: Partial<Settings> = loadSettings();
/** The part of it that couldn't be saved. It counts until the page closes. */
let here: Partial<Settings> = {};

/** What the address asks for (?quality=low, ?fps), until the player sets it otherwise. */
function asked(): Partial<Settings> {
  if (typeof location === 'undefined') return {};
  const q = new URLSearchParams(location.search),
    quality = q.get('quality');
  return {
    ...(quality ? { detail: quality === 'low' ? 'low' : 'high' } : {}),
    ...(q.has('fps') ? { frameRate: true } : {}),
  };
}
let address = asked();

/** What is set for whoever sets nothing. */
const USUAL: Omit<Settings, 'cameraShake'> = {
  music: true,
  detail: 'auto',
  frameRate: false,
  shipGauges: true,
  shipMarks: 'auto',
  gravityRings: true,
  wayOut: true,
  jokes: true,
  highlights: true,
  keyLayout: 'any',
  customKeys: null,
  letters: 'auto',
};

const worked = (): Settings => ({
  ...USUAL,
  ...picked,
  ...address,
  /** Unless the player says so, not for one whose system asks for less motion, which can change at any time. */
  get cameraShake() {
    return picked.cameraShake ?? !lessMotion?.matches;
  },
});
let now = worked();

/** The settings as they are now. (Asked for every frame.) */
export const settings = (): Readonly<Settings> => now;

/** The settings that this player has otherwise than they come, for the reports. Of keys of their own, only that they have them. */
export function changedSettings(): { [key: string]: string | boolean } {
  const { customKeys: _, cameraShake, ...others } = now,
    usual: Record<string, unknown> = USUAL;
  const changed = Object.entries(others).filter(([key, value]) => value !== usual[key]);
  return Object.fromEntries([
    ...changed,
    ...(cameraShake === !lessMotion?.matches ? [] : [['cameraShake', cameraShake] as const]),
  ]);
}

export function setSetting<K extends keyof Settings>(key: K, value: Settings[K]): void {
  here = { ...here, [key]: value };
  picked = { ...picked, ...loadSettings() /* the game may be open in another tab, which has set others */, ...here };
  delete address[key];
  now = worked();
  if (saveSettings(picked)) here = {};
}

/** Take over what was set in the config tweaks while these were still there, but for what the player has set since. (The type check fails here if a migration moves out what is no setting any more.) */
export function adoptSettings(tweaked: Partial<Pick<Settings, keyof MovedSettings>>): void {
  if (!Object.keys(tweaked).length) return;
  picked = { ...tweaked, ...picked };
  now = worked();
  saveSettings(picked);
}

/** Read them again, as a page that opens does. (For the unit tests, where one follows another.) */
export function rereadSettings(): void {
  here = {};
  picked = loadSettings();
  address = asked();
  now = worked();
}

/** Do ships carry their markers? `severalFly`: whether two or more people fly in the fight. */
export const marksShown = (severalFly: boolean): boolean => {
  const { shipMarks } = settings();
  return shipMarks === 'auto' ? severalFly : shipMarks === 'on';
};

/** Draw fewer frames a second, and fewer pixels, for a battery's sake? */
export const savingBattery = (): boolean => settings().detail === 'battery';

/** Draw as for a phone or tablet, whose GPUs are much slower? */
export function lowDetail(): boolean {
  const { detail } = settings();
  return detail === 'auto' ? window.matchMedia('(pointer: coarse)').matches : detail !== 'high';
}

/** What the player has set on the Settings page. */
function loadSettings(): Partial<Settings> {
  let saved: any;
  try {
    saved = JSON.parse(readKept(SETTINGS_KEY) ?? 'null');
  } catch {
    saved = null;
  }
  const shake = readKept(SHAKE_KEY),
    out: Partial<Settings> = shake === 'on' || shake === 'off' ? { cameraShake: shake === 'on' } : {};
  saved = { jokes: saved?.roasts, ...saved }; // (they were called roasts until December 2026)
  for (const key of [
    'cameraShake',
    'music',
    'frameRate',
    'shipGauges',
    'gravityRings',
    'wayOut',
    'jokes',
    'highlights',
  ] as const)
    if (typeof saved[key] === 'boolean') out[key] = saved[key];
  if (['auto', 'high', 'low', 'battery'].includes(saved.detail)) out.detail = saved.detail;
  if (typeof saved.shipMarks === 'boolean')
    out.shipMarks = saved.shipMarks ? 'on' : 'off'; // (as it was until the end of December 2026)
  else if (['auto', 'on', 'off'].includes(saved.shipMarks)) out.shipMarks = saved.shipMarks;
  if (isLetters(saved.letters)) out.letters = saved.letters;
  const own = checkKeys(saved.customKeys);
  if (own) out.customKeys = own;
  if (isKeyLayout(saved.keyLayout) && (own || saved.keyLayout !== 'custom')) out.keyLayout = saved.keyLayout;
  return out;
}

/** False if the browser keeps nothing for us. */
export function saveSettings(set: Partial<Settings>): boolean {
  const saved = JSON.stringify(set);
  keep(SETTINGS_KEY, saved);
  return readKept(SETTINGS_KEY) === saved;
}
