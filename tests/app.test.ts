import { expect, test } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import { wasm } from './helpers.ts';
import { PRESETS } from '../src/presets.ts';
import { normalizeSpec, specJsonSchema } from '../src/spec.ts';
import { counterOf, scaleFor } from '../src/critter.ts';
import { buildFitTest, buildSolids } from '../src/engine.ts';
import { stl, stlZip, threeMf } from '../src/export.ts';
import { inspect } from '../src/checks.ts';
import { DEFAULT_FIT, CAP_Z } from '../src/switch.ts';
import { paletteFromPixels, reviseOffline } from '../src/offline.ts';
import { checkKey, design, keyClient } from '../src/claude.ts';

const w = await wasm();
const cat = PRESETS[0].spec;

/** Every edge must be shared by exactly two triangles, in opposite directions. */
function watertight(t: ArrayLike<number>) {
  const e = new Map<string, number>();
  for (let i = 0; i < t.length; i += 3) for (let k = 0; k < 3; k++) { const a = t[i + k], b = t[i + (k + 1) % 3]; const key = a < b ? `${a},${b}` : `${b},${a}`; e.set(key, (e.get(key) ?? 0) + (a < b ? 1 : -1)); }
  return [...e.values()].every((v) => v === 0);
}

test('3MF parts are closed, coloured and sit on the bed', () => {
  const s = buildSolids(w, cat, DEFAULT_FIT, 'thumb');
  const xml = strFromU8(unzipSync(threeMf(s, cat))['3D/3dmodel.model']);
  const objects = [...xml.matchAll(/<object id="(\d+)"[^>]*pindex="(\d)"[^>]*><mesh>(.*?)<\/mesh>/gs)];
  expect(objects.length).toBe(s.cap.regions.length + s.base.regions.length);
  for (const o of objects) expect(watertight([...o[3].matchAll(/v1="(\d+)" v2="(\d+)" v3="(\d+)"/g)].flatMap((m) => [+m[1], +m[2], +m[3]]))).toBe(true);
  expect([...xml.matchAll(/<item /g)].length).toBe(2);
  expect(s.cap.whole.boundingBox().min[2]).toBeCloseTo(CAP_Z, 3);
  s.dispose();
});

test('STL files start at the bed and match the solid', () => {
  const s = buildSolids(w, cat, DEFAULT_FIT, 'thumb');
  const b = stl(s.base.whole, s.ground), d = new DataView(b.buffer);
  const n = d.getUint32(80, true);
  expect(b.length).toBe(84 + n * 50);
  let min = Infinity;
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) min = Math.min(min, d.getFloat32(84 + i * 50 + 12 + k * 12 + 8, true));
  expect(min).toBeCloseTo(0, 3);
  expect(Object.keys(unzipSync(stlZip(s, cat, b)))).toContain('marmalade-body.stl');
  s.dispose();
});

test('fit test is a frame and three bridges, all on the bed', () => {
  const t = buildFitTest(w, DEFAULT_FIT);
  expect(t.solid.status()).toBe('NoError');
  const parts = t.solid.decompose();
  expect(parts.length).toBe(4);
  for (const p of parts) { expect(p.boundingBox().min[2]).toBeCloseTo(-6, 3); p.delete(); }
  t.dispose();
});

test('the button grips the stem with a split post', () => {
  const s = buildSolids(w, cat, DEFAULT_FIT, 'thumb');
  const solidAt = (x: number, y: number, z: number) => { const c = w.Manifold.cube([0.02, 0.02, 0.02], true).translate([x, y, z]), i = c.intersect(s.cap.whole), v = i.volume(); c.delete(); i.delete(); return v > 0; };
  for (const z of [CAP_Z + 0.1, 8.6, 10.5]) {
    // Room for the 4.0 mm cross, and a slot right through to the outside.
    for (const [x, y] of [[0, 0], [2, 0.6], [-2, -0.6], [0.5, 2], [0, 2.6], [0, -2.6]]) expect(solidAt(x, y, z)).toBe(false);
    for (const [x, y] of [[2.6, 0], [-2.6, 0], [1.3, 1.5], [-1.3, -1.5]]) expect(solidAt(x, y, z)).toBe(true);
  }
  s.dispose();
});

test('normalizeSpec survives junk and clamps', () => {
  for (const x of [null, 5, 'x', [], { head: 7, colors: { main: 'red' }, extras: [null, 3, { size: 1e9 }] }]) expect(() => normalizeSpec(x)).not.toThrow();
  expect(normalizeSpec({ body: { width: 9999 } }).body.width).toBe(60);
  expect(normalizeSpec(cat)).toEqual(cat);
});

test('offline requests', () => {
  const r = reviseOffline(cat, 'Bigger ears, a sleepy face with sleepy eyes, and make it blue')!.design;
  expect(r.ears.size).toBeGreaterThan(cat.ears.size);
  expect(r.eyes.type).toBe('sleepy');
  expect(r.colors.main).toBe('#4a8ed6');
  expect(reviseOffline(cat, 'make it a bunny with a green belly')!.design).toMatchObject({ species: 'bunny', colors: { light: '#62b55a' } });
  expect(reviseOffline(cat, 'remove the tail')!.design.tail.type).toBe('none');
  expect(reviseOffline(cat, 'Add a keyring loop')!.design.loop).toBe(true);
  expect(reviseOffline(cat, 'quantum flux')).toBeNull();
});

test('palette ignores the background', () => {
  const n = 80, px = new Uint8ClampedArray(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const r = Math.hypot(x - 40, y - 40);
    const c = r < 8 ? [250, 240, 220] : r < 26 ? [60, 120, 210] : [90, 200, 90];
    px.set([...c, 255], (y * n + x) * 4);
  }
  const { colors } = paletteFromPixels(px, n, n);
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(colors.main.slice(i, i + 2), 16));
  expect(b).toBeGreaterThan(r); expect(b).toBeGreaterThan(g);
});

test('schema has no keywords the API rejects', () => {
  const text = JSON.stringify(specJsonSchema());
  for (const bad of ['minimum', 'maximum', 'maxItems', 'nullable']) expect(text).not.toContain(`"${bad}"`);
  const walk = (s: any) => { if (s.type === 'object') { expect(s.additionalProperties).toBe(false); expect(s.required).toEqual(Object.keys(s.properties)); Object.values(s.properties).forEach(walk); } if (s.items) walk(s.items); };
  walk(specJsonSchema());
});

test('Claude answers are read, retried and sanitised', async () => {
  const calls: any[] = [];
  const replies = [
    { stop_reason: 'schema_enforcement_failed', content: [] },
    { stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: JSON.stringify({ reply: 'Hi', design: { ...cat, body: { ...cat.body, width: 500 } } }) }] },
  ];
  const fake: any = { beta: { messages: { stream: (p: any) => { calls.push(p); return { finalMessage: async () => replies[calls.length - 1] }; } } } };
  const out = await design(fake, { photo: 'data:image/jpeg;base64,AAAA', request: 'like my cat' });
  expect(calls.length).toBe(2);
  expect(calls[0].messages[0].content.some((b: any) => b.type === 'image')).toBe(true);
  expect(out.design.body.width).toBe(60);
  await expect(design(fake, {})).rejects.toThrow('Add a photo');
});

test('each size step is 15% bigger, and the smallest still holds the switch', () => {
  for (const { spec } of PRESETS) {
    const [a, b, c] = (['small', 'medium', 'large'] as const).map((size) => scaleFor({ ...spec, size }));
    expect(b / a).toBeCloseTo(1.15, 6); expect(c / b).toBeCloseTo(1.15, 6);
    expect(a).toBeLessThan(0.8);
  }
  const width = (size: 'small' | 'medium') => { const s = buildSolids(w, { ...cat, size }, DEFAULT_FIT, 'thumb'); const b = s.cap.whole.boundingBox(); s.dispose(); return b.max[0] - b.min[0]; };
  expect(width('medium') / width('small')).toBeCloseTo(1.15, 1);
});

test('a plain request can change the overall size', () => {
  expect(reviseOffline(cat, 'make it smaller')!.design.size).toBe('small');
  expect(reviseOffline(cat, 'Large size')!.design.size).toBe('large');
  expect(reviseOffline(cat, 'bigger ears')!.design.size).toBe('medium');
  expect(reviseOffline({ ...cat, size: 'small' }, 'make it a bunny')!.design.size).toBe('small');
});

test('a key typed into the page goes to Anthropic only, and bad keys are explained', async () => {
  const seen: { url: string; key: string | null; direct: string | null }[] = [];
  const answer = (status: number, body: unknown) => (async (url: any, init: any) => {
    const head = new Headers(init.headers);
    seen.push({ url: String(url), key: head.get('authorization'), direct: head.get('anthropic-dangerous-direct-browser-access') });
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  const error = (type: string) => ({ type: 'error', error: { type, message: type } });
  await checkKey(keyClient('sk-ant-test', { fetch: answer(200, { id: 'x', type: 'model' }) }));
  expect(seen).toHaveLength(1);
  expect(new URL(seen[0].url).origin).toBe('https://api.anthropic.com');
  expect(seen[0]).toMatchObject({ key: 'Bearer sk-ant-test', direct: 'true' });
  await expect(checkKey(keyClient('sk-ant-test', { fetch: answer(401, error('authentication_error')) }))).rejects.toThrow('did not accept that key');
  await expect(checkKey(keyClient('sk-ant-test', { fetch: answer(404, error('not_found_error')) }))).rejects.toThrow('cannot use');
});

test('the counter base goes under any animal and leaves the rest alone', () => {
  for (const id of ['cat', 'turtle'] as const) {
    const spec = PRESETS.find((p) => p.id === id)!.spec;
    const plain = buildSolids(w, spec, DEFAULT_FIT, 'thumb'), s = buildSolids(w, { ...spec, counter: 'base' }, DEFAULT_FIT, 'thumb');
    const report = inspect(w, s);
    expect(report.checks.filter((c) => c.level === 'fail')).toEqual([]);
    expect(report.checks.find((c) => c.id === 'counter')!.level).toBe('pass');
    expect(plain.cup).toBeNull();
    expect(s.cap.whole.volume()).toBeCloseTo(plain.cap.whole.volume(), 3);
    expect(s.cup!.whole.boundingBox().max[2]).toBeCloseTo(s.base.whole.boundingBox().min[2], 3);
    expect(s.cup!.whole.boundingBox().min[2]).toBeCloseTo(s.ground, 3);
    // Colours still add up, and each part is one piece.
    for (const p of [s.base, s.cup!]) {
      expect(p.regions.reduce((a, r) => a + r.solid.volume(), 0)).toBeCloseTo(p.whole.volume(), 0);
      const pieces = p.whole.decompose(); expect(pieces.length).toBe(1); pieces.forEach((m) => m.delete());
    }
    const zip = Object.keys(unzipSync(stlZip(s, { ...spec, counter: 'base' }, new Uint8Array())));
    expect(zip.filter((f) => f.endsWith('-counter-base.stl')).length).toBe(1);
    const xml = strFromU8(unzipSync(threeMf(s, spec))['3D/3dmodel.model']);
    expect([...xml.matchAll(/<item /g)].length).toBe(3);
    plain.dispose(); s.dispose();
  }
});

test('the counter goes inside large, tall animals and under the rest', () => {
  const spec = (id: string, size: 'medium' | 'large') => ({ ...PRESETS.find((p) => p.id === id)!.spec, size, counter: 'inside' as const });
  expect(counterOf(spec('cat', 'large'))).toBe('inside');
  expect(counterOf(spec('cat', 'medium'))).toBe('base');
  expect(counterOf(spec('turtle', 'large'))).toBe('base');
  const s = buildSolids(w, spec('professor', 'large'), DEFAULT_FIT, 'thumb');
  expect(s.counter).toBe('inside');
  const checks = inspect(w, s).checks;
  expect(checks.filter((c) => c.level === 'fail')).toEqual([]);
  expect(checks.find((c) => c.id === 'counter')!.level).toBe('pass');
  // Body and lid meet flat, and each is one piece.
  expect(s.base.whole.boundingBox().min[2]).toBeCloseTo(s.bed, 3);
  expect(s.cup!.whole.boundingBox().max[2]).toBeCloseTo(s.bed, 3);
  for (const p of [s.base, s.cup!]) { const pieces = p.whole.decompose(); expect(pieces.length).toBe(1); pieces.forEach((m) => m.delete()); }
  expect(Object.keys(unzipSync(stlZip(s, spec('professor', 'large'), new Uint8Array())))).toContain('professor-safadi-lid.stl');
  s.dispose();
});
