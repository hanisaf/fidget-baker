import { expect, test } from 'vitest';
import { wasm } from './helpers.ts';
import { FIELDS, SLOTS, normalizeSpec, setPath } from '../src/spec.ts';
import { buildSolids } from '../src/engine.ts';
import { inspect } from '../src/checks.ts';
import { DEFAULT_FIT } from '../src/switch.ts';

/** Whatever the sliders or Claude come up with, the socket and travel must still work. */
export async function fuzz(seed: number, count: number) {
  const w = await wasm();
  let a = seed * 7919 + 1;
  const rnd = () => { a = (a * 1664525 + 1013904223) >>> 0; return a / 2 ** 32; };
  const pick = <T,>(x: readonly T[]) => x[Math.floor(rnd() * x.length)];
  for (let n = 0; n < count; n++) {
    const raw: any = {};
    const extreme = n % 2 === 0;
    for (const f of FIELDS) setPath(raw, f.path, f.kind === 'num' ? (extreme ? pick([f.min, f.max]) : f.min + rnd() * (f.max - f.min)) : f.kind === 'enum' ? pick(f.options) : rnd() < 0.5);
    const r1 = () => rnd() * 2 - 1;
    raw.extras = Array.from({ length: 3 }, () => ({ label: 'x', on: pick(['head', 'body']), shape: pick(['ball', 'cone', 'rod', 'disc']), x: r1(), y: r1(), z: r1(), dx: r1(), dy: r1(), dz: r1(), size: 1.5 + rnd() * 8, length: rnd() * 26, color: pick(SLOTS), mirror: rnd() < 0.5 }));
    test(`random design ${seed}.${n} still clicks`, () => {
      const s = buildSolids(w, normalizeSpec(raw), DEFAULT_FIT, 'thumb');
      const by = Object.fromEntries(inspect(w, s).checks.map((c) => [c.id, c]));
      for (const id of ['solid', 'travel', 'socket']) expect(by[id].level, `${by[id].title}: ${by[id].value} ${JSON.stringify(raw)}`).not.toBe('fail');
      s.dispose();
    });
  }
}
