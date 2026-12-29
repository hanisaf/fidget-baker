import { expect, test } from 'vitest';
import { wasm } from './helpers.ts';
import { PRESETS } from '../src/presets.ts';
import { buildSolids } from '../src/engine.ts';
import { inspect } from '../src/checks.ts';
import { DEFAULT_FIT } from '../src/switch.ts';

const CASES = (['small', 'medium', 'large'] as const).flatMap((size) => PRESETS.map((p) => ({ id: p.id, spec: { ...p.spec, size } })));

/** Cases are split over files so vitest runs them in parallel. */
export async function suite(part: number, of: number) {
  const w = await wasm();
  for (const { id, spec } of CASES.filter((_, i) => i % of === part)) test(`${id} is printable at ${spec.size} size`, () => {
    const s = buildSolids(w, { ...spec, loop: spec.size === 'small', counter: spec.size === 'large' ? 'inside' : 'base' }, DEFAULT_FIT, 'draft');
    const r = inspect(w, s);
    if (process.env.SHOW) console.log('#', id, spec.size, r.size.map((x) => x.toFixed(0)).join('x'), `${(r.grams.cap + r.grams.base).toFixed(0)}g`, r.checks.filter((c) => c.level !== 'pass').map((c) => `${c.level.toUpperCase()} ${c.id}: ${c.value}`).join(' | '), 'walls', r.checks.find((c) => c.id === 'walls')!.value);
    expect(r.checks.filter((c) => c.level === 'fail')).toEqual([]);
    expect(s.cap.droppedVolume + s.base.droppedVolume).toBeLessThan(1);
    // Colour regions must add up to the whole part, with nothing lost or doubled.
    for (const p of [s.cap, s.base]) expect(p.regions.reduce((a, x) => a + x.solid.volume(), 0)).toBeCloseTo(p.whole.volume(), 0);
    s.dispose();
  });
}
