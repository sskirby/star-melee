// What every ability type module (src/config/abilities/<type>.ts) provides, so that all
// there is to know about one ability type lives in one file: its config shape,
// its defaults, what each field does, and how the ship's stat card words it.
// The simulation carries out what they do (useAbility in src/sim/abilities/use.ts).

import type { AbilityBase, StatusConfig, StatusKind } from '../types.ts';

/** One line of a ship's stat card: [label, value, unit]. */
export type CardRow = [label: string, value: unknown, unit?: string];

/** What one config field of an ability is for. */
export interface FieldInfo<A, V> {
  /** What the field does, for people editing the config (shown in the config editor). */
  doc: string;
  /**
   * Show the value on the ship's stat card under this label. Hidden when it is
   * off (false, 0, or a multiplier of 1). Only for plain values: use `card` for objects.
   */
  label?: string;
  unit?: string;
  /** The stat card's lines for a setting that is not one plain value (or that needs words). */
  card?: (value: NonNullable<V>, ab: A) => CardRow[];
}

/** Every field of ability type A (except `type`) must be described: the type checker enforces it. */
export type FieldDocs<A> = { [K in Exclude<keyof A, 'type'>]-?: FieldInfo<A, A[K]> };

export interface AbilityKind<A extends { type: string }> {
  type: A['type'];
  /** What this kind of ability does, in a sentence or two. */
  doc: string;
  /** Filled in for any field a ship's config leaves out (see normalizeShip in src/config/config.ts). */
  defaults: Omit<A, 'type'>;
  fields: FieldDocs<A>;
}

/** The fields every ability has. */
export const BASE_FIELDS: FieldDocs<AbilityBase> = {
  name: { doc: "The name shown on the ship's stat card." },
  energyCost: { doc: 'Energy each use takes. A use that would leave less than zero does nothing.' },
  color: { doc: 'Main colour of its shots, beams and effects (#hex).' },
  sound: {
    doc: 'Sound to play: a name from config/sound.json, or false for silence. Unset picks one from the ability type.',
  },
};

const STATUS_WORDS: Readonly<Record<StatusKind, string>> = {
  invert: 'Swaps their left/right',
  scramble: 'Swaps their left/right and abilities',
  freeze: 'Locks their helm',
  shutdown: 'Shuts them down',
};

/** A status effect put on enemy ships it hits (shared by projectiles, beams and pulses). */
export const STATUS_FIELD: FieldInfo<unknown, StatusConfig | undefined> = {
  doc: 'A status effect on enemy ships it hits: { kind, duration (s) }. kind "invert" swaps their left and right, "scramble" their two abilities too, "freeze" stops them turning, "shutdown" cuts all their controls.',
  card: (st) => [[STATUS_WORDS[st.kind] ?? st.kind, st.duration, 's']],
};

/** Effects multiplied onto the ship while a buff or a transformed mode is on. */
export const MULTIPLIER_FIELDS = {
  thrustMultiplier: { doc: "Multiplies the ship's thrust.", label: 'Thrust ×' },
  maxSpeedMultiplier: { doc: "Multiplies the ship's top speed (under thrust).", label: 'Top speed ×' },
  turnMultiplier: { doc: "Multiplies the ship's turn rate.", label: 'Turn ×' },
  damageMultiplier: { doc: "Multiplies the damage of the ship's abilities.", label: 'Damage ×' },
} satisfies Record<string, FieldInfo<unknown, number | undefined>>;

/** Fill in the bits every kind shares. */
export function defineAbility<A extends AbilityBase & { type: string }>(kind: {
  type: A['type'];
  doc: string;
  defaults: Omit<A, 'type'>;
  fields: Omit<FieldDocs<A>, keyof AbilityBase>;
}): AbilityKind<A> {
  return { ...kind, fields: { ...BASE_FIELDS, ...kind.fields } as unknown as FieldDocs<A> };
}
