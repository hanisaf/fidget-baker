import { expect, test } from 'vitest';
import { PRESETS } from '../src/presets.ts';
import { SWITCHES } from '../src/switch.ts';
import { COSTS, isSpecial, mailto, orderEmail, quote } from '../src/order/quote.ts';
import { FILAMENTS, filamentOf } from '../src/order/colours.ts';
import { OFFERED, restore } from '../src/order/saved.ts';
import { ACROSS, SETS } from '../src/order/sets.ts';

const cat = { ...PRESETS.find((p) => p.id === 'cat')!.spec, counter: 'inside' as const };

test('the price covers the circuit and the work, and grows with size and quantity', () => {
  const one = quote({ ...cat, size: 'small' }, 1), medium = quote({ ...cat, size: 'medium' }, 1), large = quote({ ...cat, size: 'large' }, 1);
  expect(one.low).toBeGreaterThan(COSTS.board + COSTS.workHours * COSTS.workPerHour);
  expect(one.high).toBeGreaterThan(one.low);
  expect(medium.low).toBeGreaterThan(one.low); expect(medium.high).toBeGreaterThan(one.high);
  expect(large.low).toBeGreaterThan(medium.low); expect(large.high).toBeGreaterThan(medium.high);
  expect(quote({ ...cat, size: 'small' }, 3)).toEqual({ low: one.low * 3, high: one.high * 3 });
});

test('only the axolotl and the dragon are special editions, and they cost more at every size', () => {
  expect(PRESETS.filter((p) => isSpecial(p.spec)).map((p) => p.id).sort()).toEqual(['axolotl', 'dragon']);
  const dragon = PRESETS.find((p) => p.id === 'dragon')!.spec;
  const axolotl = PRESETS.find((p) => p.id === 'axolotl')!.spec;
  for (const size of ['small', 'medium', 'large'] as const) {
    expect(quote({ ...dragon, size }, 1).low).toBeGreaterThan(quote({ ...cat, size }, 1).low);
    expect(quote({ ...axolotl, size }, 1)).toEqual(quote({ ...dragon, size }, 1));
  }
  const m = orderEmail({ spec: { ...dragon, name: 'Bob' }, kind: SWITCHES[0], quantity: 1, customer: 'Zoë', note: '', price: quote(dragon, 1), size: [30, 31, 50] });
  expect(m.body).toContain('Bob the dragon (special edition)');
});

test('every character but the pig is in one row that fits, with the special editions last of all', () => {
  expect(SETS.flatMap((s) => s.ids).sort()).toEqual(PRESETS.map((p) => p.id).filter((id) => id !== 'pig').sort());
  for (const s of SETS) expect(s.ids.length).toBeLessThanOrEqual(ACROSS);
  expect(SETS.filter((s) => !s.title)).toEqual([{ ids: ['professor', 'girl', 'axolotl', 'dragon'] }]);
  expect(SETS.at(-1)!.ids.at(-1)).toBe('dragon');
});

test('the email holds everything needed to make it, and survives odd characters', () => {
  const m = orderEmail({ spec: { ...cat, name: 'Tom & "Co" 100%?' }, kind: SWITCHES[3], quantity: 2, customer: 'Zoë', note: 'Line one\nline two #2', price: { low: 50, high: 70 }, size: [30, 31, 50] });
  for (const t of ['Zoë', 'Quantity: 2', 'Box White', 'medium', cat.colors.main, 'screw-on base', '$50 to $70', 'line two #2']) expect(m.body).toContain(t);
  const url = new URL(mailto('orders@example.com', m));
  expect(url.pathname).toBe('orders@example.com');
  expect([...url.searchParams.keys()]).toEqual(['subject', 'body']);
  expect(url.searchParams.get('subject')).toBe(m.subject);
  expect(url.searchParams.get('body')).toBe(m.body);
});

test('a returning customer keeps their choices but gets the character as it is now', () => {
  const now = OFFERED.find((p) => p.id === 'snake')!.spec;
  const old = structuredClone(now);
  old.snout.height = -0.12; old.extras[0].z = -0.3;
  Object.assign(old, { name: 'Sid', size: 'large', loop: true }); old.colors.main = FILAMENTS.Blue; old.colors.accent = '#112233';
  const { preset, spec } = restore({ preset: 'snake', spec: old });
  expect(preset).toBe('snake');
  expect(spec).toEqual({ ...now, name: 'Sid', size: 'large', loop: true, colors: { ...now.colors, main: FILAMENTS.Blue } });
  for (const bad of [null, {}, { preset: 'gone' }, { preset: 'pig' }]) expect(restore(bad).preset).toBe('cat');
  expect(restore({ preset: 'snake' }).spec).toEqual(now);
});

test('everything on offer is made from the short list of filaments, and the email names them', () => {
  expect(Object.keys(FILAMENTS).length).toBeLessThanOrEqual(14);
  for (const { id, spec } of OFFERED) for (const hex of Object.values(spec.colors)) expect(filamentOf(hex), `${id} ${hex}`).toBeTruthy();
  const { spec } = OFFERED.find((p) => p.id === 'whale')!;
  const m = orderEmail({ spec, kind: SWITCHES[0], quantity: 1, customer: 'Zoë', note: '', price: quote(spec, 1), size: [30, 31, 50] });
  expect(m.body).toContain('Filament: main Blue, light White, accent Light blue, dark Black');
});
