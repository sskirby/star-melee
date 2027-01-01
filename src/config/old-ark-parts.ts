// What an ark had before its slots and mods came: parts, each bought once. Campaigns and tweaks from then are read by this.

/** The parts (ids) that an ark could have before there were slots, and what each comes to: a mod, and the level of it that does what the part did. */
const PARTS: Record<string, [mod: string, level: number]> = {
  'bay-2': ['bays', 1],
  'bay-3': ['bays', 2],
  crates: ['crates', 1],
  guns: ['guns', 1],
  scramble: ['scramble', 1],
  sensors: ['sensors', 1],
  probe: ['sensors', 1],
  docks: ['docks', 1],
  drive: ['drive', 1],
  sickbay: ['sickbay', 1],
  school: ['school', 1],
  pods: ['school', 2],
  smelter: ['salvage', 1],
  plating: ['stealth', 1],
  jammer: ['stealth', 2],
};

/** This one let the ark be called twice. */
const TWICE = 'standby',
  CALLED = ['crates', 'guns', 'scramble'];

/** The parts that every campaign had from before they were bought. */
export const GIVEN_PARTS = ['bay-2', 'bay-3', ...CALLED];

/** The mods that an ark with these parts has now. */
export function fromParts(kept: readonly string[] = []): { id: string; level: number }[] {
  const has = kept.flatMap((part) => (Object.hasOwn(PARTS, part) ? [PARTS[part]] : []));
  return [...new Set(has.map(([id]) => id))].map((id) => ({
    id,
    level:
      CALLED.includes(id) && kept.includes(TWICE)
        ? 2
        : Math.max(...has.filter(([mod]) => mod === id).map(([, level]) => level)),
  }));
}
