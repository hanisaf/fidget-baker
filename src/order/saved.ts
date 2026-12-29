/** What the order page remembers between visits. */
import { PRESETS } from '../presets.ts';
import { SLOTS, normalizeSpec, type FidgetSpec } from '../spec.ts';
import { filamentOf, stocked } from './colours.ts';
import { SETS } from './sets.ts';

/** The characters that can be ordered, in colours we stock. */
export const OFFERED = PRESETS.filter((p) => SETS.some((s) => s.ids.includes(p.id))).map((p) => ({ id: p.id, spec: { ...p.spec, colors: stocked(p.id) } }));

/**
 * Bring back the character with the customer's own choices: name, colours, size and loop.
 * A colour we do not stock goes back to the character's own.
 * The shape always comes from the character as it is now, so improving a character reaches everyone who had already picked it.
 */
export function restore(saved: any): { preset: string; spec: FidgetSpec } {
  const p = OFFERED.find((x) => x.id === saved?.preset);
  if (!p) return { preset: OFFERED[0].id, spec: structuredClone(OFFERED[0].spec) };
  const { name, colors: old, size, loop } = { ...p.spec, ...saved.spec }, colors = { ...p.spec.colors };
  for (const k of SLOTS) if (filamentOf(String(old?.[k]))) colors[k] = old[k];
  return { preset: p.id, spec: normalizeSpec({ ...structuredClone(p.spec), name, colors, size, loop }) };
}
