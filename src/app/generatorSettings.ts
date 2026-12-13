// Generator settings — how the Generate buttons (and any later automated
// generator) choose what to make. Pure module: no DOM, GL or storage (AD-9).
//
// These are the user's preferences, NOT image state: they are never part of a
// FractalPreset, never serialized into a design file, and never in RuntimeState.
// They persist through the GeneratorSettingsStore port.

export type GeneratorSettings = {
  /**
   * Families Generate Fractal may draw from. `null` = every family — the
   * default, and it stays "every family" when a later version adds one.
   */
  fractalFamilies: string[] | null;
  /** Families Generate Flame may draw from. `null` = every family. */
  flameFamilies: string[] | null;
};

export const DEFAULT_GENERATOR_SETTINGS: GeneratorSettings = {
  fractalFamilies: null,
  flameFamilies:   null,
};

function parseFamilyList(raw: unknown): string[] | null {
  if (!Array.isArray(raw)) return null;
  const ids = [...new Set(raw.filter((v): v is string => typeof v === 'string' && v.length > 0))];
  return ids.length > 0 ? ids : null;
}

/**
 * Read settings from untrusted input (storage). Anything unrecognisable becomes
 * the default, field by field, so damaged storage can only ever widen the
 * selection back to "every family" — never break generation.
 */
export function parseGeneratorSettings(raw: unknown): GeneratorSettings {
  if (typeof raw !== 'object' || raw === null) return { ...DEFAULT_GENERATOR_SETTINGS };
  const obj = raw as Record<string, unknown>;
  return {
    fractalFamilies: parseFamilyList(obj['fractalFamilies']),
    flameFamilies:   parseFamilyList(obj['flameFamilies']),
  };
}

/**
 * The stored selection as ids the running generator actually knows, in `known`
 * order. Unknown ids (a family renamed or removed since it was saved) are
 * dropped; if nothing usable is left the answer is every family.
 */
export function resolveFamilies<Id extends string>(
  stored: readonly string[] | null,
  known: readonly Id[],
): Id[] {
  if (!stored) return [...known];
  const picked = known.filter(id => stored.includes(id));
  return picked.length > 0 ? picked : [...known];
}

/** The value to store for a selection: `null` when it is every family. */
export function familiesToStore<Id extends string>(
  selected: readonly Id[],
  known: readonly Id[],
): string[] | null {
  const picked = known.filter(id => selected.includes(id));
  return picked.length === 0 || picked.length === known.length ? null : picked;
}
