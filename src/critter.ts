/** Turns a design spec into sculpting primitives for the two printed parts. */
import type { FidgetSpec, PartId, Slot } from './spec.ts';
import { CAP_Z, CHAMBER_DEPTH } from './switch.ts';
import { add, blend, compile, frame, gradient, lerp, march, mul, norm, sub, type Compiled, type Prim, type Sdf, type V3 } from './geom-math.ts';

export interface Detail { color: Slot; prims: Prim[] }
export class Part {
  prims: Compiled[] = [];
  private raw: { p: Prim; k: number }[] = [];
  details: Detail[] = [];
  private detailC: Compiled[] = [];
  center: V3 = [0, 0, 0];
  id: PartId;
  color: Slot;
  constructor(id: PartId, color: Slot) { this.id = id; this.color = color; }
  blend(p: Prim, k = 2) { this.raw.push({ p, k }); this.prims.push(compile(p, this.prims.length ? k : 0)); }
  detail(color: Slot, ...prims: Prim[]) {
    this.details.push({ color, prims });
    for (const p of prims) this.detailC.push(compile(p));
  }
  /** The same part, resized from sculpting units to millimetres. */
  scaled(s: number): Part {
    const out = new Part(this.id, this.color);
    out.center = mul(this.center, s);
    for (const { p, k } of this.raw) out.blend(scalePrim(p, s), k * s);
    for (const d of this.details) out.detail(d.color, ...d.prims.map((p) => scalePrim(p, s)));
    return out;
  }
  /** The smooth body only. */
  get skin(): Sdf { return blend(this.prims); }
  /** The body plus everything stuck on it. */
  get all(): Sdf { return blend([...this.prims, ...this.detailC]); }
}
export interface Critter { cap: Part; base: Part; ground: number; scale: number }

/** Resize a primitive, but never below what a 0.4 mm nozzle can print. */
function scalePrim(p: Prim, s: number): Prim {
  const v = (a: V3) => mul(a, s);
  switch (p.k) {
    case 'ell': return { ...p, c: v(p.c), r: v(p.r) };
    case 'box': return { ...p, c: v(p.c), h: v(p.h), r: p.r * s };
    case 'tri': return { ...p, a: v(p.a), b: v(p.b), c: v(p.c), r: Math.max(0.8, p.r * s) };
    case 'cone': return { ...p, a: v(p.a), b: v(p.b), ra: Math.max(0.6, p.ra * s), rb: Math.max(0.6, p.rb * s) };
  }
}

/** Half widths in mm of the solid blocks that guarantee walls around the switch. */
const CAP_CORE = 9.8, BASE_CORE = 10.8;
const FLOOR = 1.2;
export const SIZE_STEP = 1.15;

/** The smallest scale at which this design still wraps the switch in solid walls. */
export function smallestScale(s: FidgetSpec): number {
  const need = [(BASE_CORE + 0.7) * 2 / Math.min(s.body.width, s.body.depth)];
  if (s.press === 'head') need.push((CAP_CORE + 2.4) * 2 / Math.min(s.head.width, s.head.depth));
  let k = Math.max(...need);
  if (s.press === 'back') {
    // The dome must still clear the corners of the switch cavity at roof height.
    const half = Math.min(s.back.width, s.back.depth) / 2, h = s.back.height, roof = 5.6;
    const reach = (x: number) => { const t = Math.max(0, roof - 0.1 * h * x) / (0.9 * h * x); return t >= 1 ? 0 : half * x * Math.sqrt(1 - t * t); };
    while (reach(k) < 12.3) k += 0.005;
  }
  return k;
}
export const scaleFor = (s: FidgetSpec) => smallestScale(s) * SIZE_STEP ** ['small', 'medium', 'large'].indexOf(s.size);

const ell = (c: V3, r: V3, axes?: [V3, V3, V3], n = 2): Prim => ({ k: 'ell', c, r, n, axes });
const ball = (c: V3, r: number): Prim => ell(c, [r, r, r]);
const cone = (a: V3, b: V3, ra: number, rb: number, flat?: { n: V3; s: number }): Prim => ({ k: 'cone', a, b, ra, rb, flat });
const chain = (pts: V3[], r: number | number[]): Prim[] => pts.slice(1).map((p, i) =>
  cone(pts[i], p, Array.isArray(r) ? r[i] : r, Array.isArray(r) ? r[i + 1] : r));
const rad = (d: number) => d * Math.PI / 180;
const SIDES = [-1, 1] as const;

interface Hit { p: V3; n: V3 }
/** Touch the surface looking straight at the face. x, z in mm. */
function front(f: Sdf, x: number, z: number): Hit {
  for (let s = 1; s > 0.15; s -= 0.12) {
    const p = march(f, [x * s, -90, z], [0, 1, 0]);
    if (p) return { p, n: gradient(f, p) };
  }
  return { p: [0, 0, z], n: [0, -1, 0] };
}
/** Touch the surface from outside along a direction through c. */
function outside(f: Sdf, c: V3, dir: V3): Hit {
  const d = norm(dir);
  const p = march(f, add(c, mul(d, 70)), mul(d, -1)) ?? c;
  return { p, n: gradient(f, p) };
}
/** A flat oval stuck on the surface, standing proud by `out` mm. */
const sticker = (h: Hit, rx: number, ry: number, out: number, thick = 1.6, roll = 0): Prim => {
  let [u, v, n] = frame(h.n);
  if (roll) {
    const c = Math.cos(roll), s = Math.sin(roll);
    [u, v] = [add(mul(u, c), mul(v, s)), add(mul(v, c), mul(u, -s))];
  }
  return ell(add(h.p, mul(n, out - thick)), [rx, ry, thick], [u, v, n]);
};

export function buildCritter(s: FidgetSpec): Critter {
  const onHead = s.press === 'head';
  const cap = new Part('cap', s.capColor);
  const base = new Part('base', s.baseColor);
  const scale = scaleFor(s);
  // One real millimetre in sculpting units, for everything tied to the switch or a keyring.
  const mm = 1 / scale, capZ = CAP_Z * mm;
  const H = Math.max(s.body.height, (CHAMBER_DEPTH + FLOOR) * mm), g = -H;
  const bw = s.body.width / 2, bd = s.body.depth / 2;
  const contrast = (slot: Slot): Slot => (slot === 'light' ? 'main' : 'light');

  // --- Body, with a solid core that always leaves walls around the switch ---
  const topZ = (onHead ? 11 : 3.5) * mm;
  const bhz = (topZ - g) / 2 + 2.2;
  const bc: V3 = [0, 0, (topZ + g) / 2 - 0.8];
  const bodyR: V3 = [bw, bd, bhz];
  base.center = bc;
  base.blend(ell(bc, bodyR, undefined, s.body.boxy));
  // Hips, so sitting animals are widest near the table instead of at the neck.
  if (onHead) base.blend(ell([0, 0, g + H * 0.3], [bw * 1.04, bd * 1.04, H * 0.52], undefined, 2.3), 6);
  base.blend({ k: 'box', c: [0, 0, (g + 1.6 * mm) / 2 - 1], h: [BASE_CORE * mm, BASE_CORE * mm, (1.6 * mm - g) / 2 + 1], r: 3 * mm }, 1.5);

  // --- Head ---
  const head = onHead ? cap : base;
  const hw = s.head.width / 2, hd = s.head.depth / 2;
  const hh = onHead ? s.head.height / 1.74 : s.head.height / 2;
  const hc: V3 = onHead
    ? [0, 0, capZ + 0.74 * hh]
    : [0, -(Math.max(s.back.depth / 2, bd) + hd * 0.25), Math.max(-1, g + hh * 0.8)];
  if (onHead) cap.center = hc;
  head.blend(ell(hc, [hw, hd, hh], undefined, s.head.boxy), 3);
  if (!onHead) base.blend(cone([0, -bd * 0.4, g + 8], [0, hc[1] + 2, Math.max(hc[2] - 3, g + 7)], 7, Math.min(7, hh * 0.7)), 4);

  if (onHead) {
    // Shoulders that rise around the bottom of the head, so the switch never shows.
    // Sized from the head as it is when fully pressed; the sweep then carves the seat.
    const f = blend([...head.prims]);
    const rx = Math.abs((march(f, [90, 0, capZ + 2.6 * mm], [-1, 0, 0]) ?? [16, 0, 0])[0]);
    const ry = Math.abs((march(f, [0, 90, capZ + 2.6 * mm], [0, -1, 0]) ?? [0, 16, 0])[1]);
    const wide = (x: number) => Math.max(x, CAP_CORE * mm) + 4.2 * mm;
    base.blend(ell([0, 0, 0], [wide(rx), wide(ry), 10.5 * mm], undefined, 3.2), 7);
  }

  // --- The pressed back, for low animals ---
  if (!onHead) {
    const h = s.back.height;
    cap.center = [0, 0, capZ + 0.1 * h];
    cap.blend(ell(cap.center, [s.back.width / 2, s.back.depth / 2, 0.9 * h], undefined, 2.2));
  }
  cap.blend({ k: 'box', c: [0, 0, capZ + 3.4 * mm], h: [CAP_CORE * mm, CAP_CORE * mm, 3.4 * mm], r: 3.4 * mm }, 3);

  const headCore = blend([...head.prims]);
  const onSkull = (dir: V3) => outside(headCore, hc, dir);

  // --- Ears ---
  const es = s.ears.size;
  if (s.ears.type !== 'none') {
    for (const side of SIDES) {
      const a = rad(s.ears.spread);
      const dir: V3 = [side * Math.sin(a), 0.05, Math.cos(a)];
      const { p } = onSkull(dir);
      const inner = (prim: Prim) => { if (s.ears.inner) head.detail('accent', prim); };
      const fwd: V3 = [0, -1, 0];
      if (s.ears.type === 'round') {
        const c = add(p, mul(dir, es * 0.4));
        head.blend(ell(c, [es, Math.max(2, es * 0.42), es]), 1.5);
        inner(ell(add(c, mul(fwd, Math.max(2, es * 0.42) * 0.62)), [es * 0.62, Math.max(1.2, es * 0.2), es * 0.62]));
      } else if (s.ears.type === 'pointy' || s.ears.type === 'tufts') {
        const small = s.ears.type === 'tufts' ? 0.6 : 1;
        const up = norm(add(dir, [side * 0.12, 0, 0.5]));
        const A = sub(p, mul(up, es * 0.35)), B = add(p, mul(up, es * 1.15));
        head.blend(cone(A, B, es * 0.78 * small, 1.7, { n: [0, 1, 0], s: 0.6 }), 1.5);
        if (small === 1) inner(cone(add(add(A, mul(up, es * 0.35)), mul(fwd, es * 0.26)), add(sub(B, mul(up, es * 0.3)), mul(fwd, 0.75)), es * 0.46, 1, { n: [0, 1, 0], s: 0.6 }));
      } else if (s.ears.type === 'long') {
        const up = norm(add(dir, [0, 0.12, 1.2]));
        const A = sub(p, mul(up, 2)), B = add(p, mul(up, es * 2.3));
        const r0 = es * 0.46, r1 = es * 0.52;
        head.blend(cone(A, B, r0, r1, { n: [0, 1, 0], s: 0.7 }), 2);
        inner(cone(add(lerp(A, B, 0.25), mul(fwd, r0 * 0.45)), add(lerp(A, B, 0.96), mul(fwd, r1 * 0.45)), r0 * 0.55, r1 * 0.55, { n: [0, 1, 0], s: 0.7 }));
      } else {
        // Floppy: hangs from the top corner of the head down its side.
        const q = onSkull([side, -0.05, 0.1]).p;
        const A = add(p, [side * 0.5, 0, 0]);
        const B: V3 = [q[0] + side * es * 0.25, q[1] - 0.5, Math.max((onHead ? capZ : g) + es * 0.5 + 0.5, q[2] - es * 0.45)];
        head.blend(cone(A, B, es * 0.42, es * 0.62, { n: [1, 0, 0], s: 0.7 }), 1.2);
      }
    }
  }

  // --- Skin shapes that belong to the face but blend into it ---
  const sn = s.snout.size;
  const snoutFloor = onHead ? capZ : g;
  const sz = hc[2] + s.snout.height * hh;
  const ex = s.eyes.spacing * hw, ez = hc[2] + s.eyes.height * hh, er = s.eyes.size;
  if (s.snout.type === 'long') {
    const z = Math.max(sz, snoutFloor + 6 * sn);
    head.blend(cone([0, hc[1] - hd * 0.45, z], [0, hc[1] - hd - 5 * sn, z - 0.5], Math.min(9 * sn, hw * 0.7), 6.4 * sn), 4);
  } else if (s.snout.type === 'trunk') {
    const y = front(headCore, 0, sz).p[1];
    const low = Math.max(sz - 4 * sn, snoutFloor + 3.6 * sn);
    const pts: V3[] = [[0, y + 3, sz], [0, y - 4 * sn, sz - 1], [0, y - 9 * sn, low], [0, y - 13.5 * sn, low + 1.5], [0, y - 15 * sn, low + 6 * sn]];
    chain(pts, [5 * sn, 4.4 * sn, 3.8 * sn, 3.3 * sn, 3 * sn]).forEach((c) => head.blend(c, 1.5));
  }
  const bulges: V3[] = [];
  if (s.eyes.type === 'bulge') {
    for (const side of SIDES) {
      const top = outside(headCore, hc, [side * s.eyes.spacing * 1.5, -0.35, 1]).p;
      const c = add(top, [0, 0, er * 0.6]);
      bulges.push(c);
      head.blend(ball(c, er * 1.75), 2);
    }
  }

  const dress = s.markings.outfit === 'dress' && onHead;
  // A skirt that flares out to the table, before the arms so its seams can follow the cloth alone.
  if (dress) base.blend(cone([0, 0, g + H * 0.5], [0, 0, g - 2], bw * 0.8, bw * 1.16, { n: [0, 1, 0], s: Math.min(1, bd / bw) }), 3);
  const cloth = blend([...base.prims]);

  // --- Limbs and tail on the body ---
  const paw = contrast(s.baseColor);
  if (s.limbs.feet === 'four') {
    for (const sx of SIDES) for (const sy of SIDES) base.blend(cone([sx * bw * 0.6, sy * bd * 0.62, g + H * 0.5], [sx * bw * 0.78, sy * bd * 0.78, g + 3.5], 5, 4.6), 2);
  } else if (s.limbs.feet !== 'none') {
    for (const side of SIDES) {
      const x = side * bw * 0.52, y = -bd * 0.82;
      if (s.limbs.feet === 'claws') {
        base.blend(ell([x, y, g + 3.2], [6.2, 7.4, 4.8]), 2);
        base.detail('accent', ...[-0.6, 0, 0.6].map((a) => {
          const d: V3 = [Math.sin(a), -Math.cos(a), 0];
          return cone([x + d[0] * 4.6, y + d[1] * 5.6, g + 2.4], [x + d[0] * 8, y + d[1] * 9.2, g + 1.4], 2.1, 1.3);
        }));
      } else if (s.limbs.feet === 'paws') base.detail(paw, ell([x, y, g + 3], [5.6, 6.4, 4.4]));
      else if (s.limbs.feet === 'hooves') base.detail('dark', ell([x, y, g + 2.6], [5, 5.6, 4.4], undefined, 3));
      else {
        const toes = [-0.45, 0, 0.45].map((a) => cone([x, y + 4, g + 1.6], [x + Math.sin(a + side * 0.2) * 9.5, y + 4 - Math.cos(a) * 9.5, g + 1.4], 3, 2.1));
        base.detail('accent', ...toes);
      }
    }
  }
  for (const side of SIDES) {
    if (s.limbs.arms === 'sides') {
      const wrist: V3 = [side * (bw + 3.5), -bd * 0.12, g + H * 0.42];
      const shoulder: V3 = [side * (bw + 0.5), 0, -5];
      base.blend(cone(shoulder, wrist, 5, 4.4), 1);
      if (dress) {
        // The top underneath shows from the elbow down, and ends in a ruffle.
        const ruffle = Array.from({ length: 9 }, (_, i) => { const a = rad(i * 40); return ball(add(wrist, [Math.cos(a) * 3.7, Math.sin(a) * 3.7, -1.4]), 1.7); });
        base.detail('accent', cone(lerp(shoulder, wrist, 0.62), wrist, 4.9, 4.6), ...ruffle);
      }
      base.detail(paw, cone(add(wrist, [0, 0, -2]), add(wrist, [side * 0.3, -0.6, -5.5]), 3.5, 3.1));
    } else if (s.limbs.arms === 'arms') {
      if (onHead) base.blend(cone([side * bw * 1.0, -bd * 0.3, -5], [side * bw * 0.62, -bd * 1.02, -H * 0.5], 4.4, 4), 0.8);
      else base.blend(cone([side * bw * 0.7, -bd * 0.6, -6], [side * (bw + 3), -bd * 0.95, g + 3.4], 4.4, 3.8), 2);
    } else if (s.limbs.arms === 'wings') {
      base.blend(cone([side * (bw + 0.8), -bd * 0.2, -5.5], [side * (bw + 2.6), bd * 0.45, -H * 0.62], 6, 3.6, { n: [1, 0, 0], s: 0.6 }), 1);
    } else if (s.limbs.arms === 'flippers') {
      if (onHead) base.blend(cone([side * bw * 0.9, -bd * 0.1, -5], [side * (bw + 4), -bd * 0.2, g + H * 0.3], 4.6, 3.4, { n: [1, 0, 0], s: 0.6 }), 1.5);
      else base.blend(cone([side * bw * 0.75, -bd * 0.55, g + 6], [side * (bw + 8), -bd * 0.8, g + 3], 6.5, 4.6, { n: [0, 0, 1], s: 0.5 }), 2);
    }
  }
  const t = s.tail.size;
  const back = bd;
  if (s.tail.type === 'stub') base.detail(s.press === 'head' ? contrast(s.baseColor) : s.baseColor, ball([0, back + 0.5, g + 6.5 * t], 5.2 * t));
  else if (s.tail.type === 'long') {
    chain([[0, back - 4, g + 5], [0, back + 5 * t, g + 4.2], [0, back + 11 * t, g + 7 * t], [0, back + 13 * t, g + 14 * t], [0, back + 11 * t, g + 19 * t]], [4, 3.4, 3, 2.8, 3]).forEach((c) => base.blend(c, 1.5));
  } else if (s.tail.type === 'curl') {
    const pts: V3[] = Array.from({ length: 11 }, (_, i) => {
      const a = rad(-90 + i * 42), r = 3.7 * t;
      return [Math.cos(a) * r, back + i * 0.55 * t - 0.5, -H * 0.45 + Math.sin(a) * r];
    });
    chain([[0, back - 4, -H * 0.45 - 2], ...pts], 1.7).forEach((c) => base.blend(c, 0.6));
  } else if (s.tail.type === 'fluffy') {
    const A: V3 = [0, back - 2, g + 6], B: V3 = [0, back + 8 * t, g + 10 * t], C: V3 = [0, back + 10 * t, g + 19 * t], D: V3 = [0, back + 8 * t, g + 27 * t];
    chain([A, B, C, D], [4, 7 * t, 7 * t, 2.2]).forEach((c) => base.blend(c, 2));
    base.detail(contrast(s.baseColor), cone(lerp(C, D, 0.42), D, 5.3 * t, 2.7));
  } else if (s.tail.type === 'fluke') {
    const tip: V3 = [0, back + 9 * t, g + 8 * t];
    base.blend(cone([0, back - 6, g + 6], tip, 6.5, 2.8), 3);
    for (const side of SIDES) base.blend(cone(tip, add(tip, [side * 9 * t, 4.5 * t, 2.5 * t]), 3.6 * t, 2.8 * t, { n: [0, 0, 1], s: 0.6 }), 1.2);
  } else if (s.tail.type === 'dino') {
    chain([[0, back - 7, g + 8], [0, back + 5 * t, g + 5], [0, back + 13 * t, g + 3], [3 * t, back + 19 * t, g + 2.6]], [8.5, 5.5, 3.6, 2.2]).forEach((c) => base.blend(c, 3));
  }
  let tailSpikes: V3[] = [];
  if (s.tail.type === 'dragon') {
    const pts: V3[] = [[0, back - 7, g + 8.5], [1, back + 6 * t, g + 6], [9 * t, back + 13 * t, g + 5], [20 * t, back + 11 * t, g + 4.2], [bw + 9 * t, back - 1, g + 3.4], [bw + 8 * t, -bd * 0.3, g + 2.8]];
    const r = [8.5, 6.4, 5, 4.1, 3.2, 1.8];
    chain(pts, r).forEach((c) => base.blend(c, 2.5));
    tailSpikes = pts.slice(1, 5).map((p, i): V3 => [p[0], p[1], p[2] + r[i + 1] * 0.8]);
  }
  if (s.loop) {
    const side = s.tail.type !== 'none';
    const c: V3 = side ? [bw + 3.4 * mm, bd * 0.2, -H * 0.42] : [0, bd + 3.4 * mm, -H * 0.42];
    const pts: V3[] = Array.from({ length: 13 }, (_, i) => {
      const a = i / 12 * Math.PI * 2, q = Math.cos(a) * 4.2 * mm, z = Math.sin(a) * 4.2 * mm;
      return side ? [c[0] + q, c[1], c[2] + z] : [c[0], c[1] + q, c[2] + z];
    });
    chain(pts, 1.8 * mm).forEach((x) => base.blend(x, 0.5));
  }

  // --- Everything below is coloured detail stuck on the finished skins ---
  const faceSkin = head.skin;
  const bodySkin = base.skin;

  if (s.markings.belly && onHead) {
    // A banded belly is a taller bib, reaching up to the neck.
    const mid = g + H * (s.markings.bands ? 0.55 : 0.47), tall = H * (s.markings.bands ? 0.72 : 0.56);
    const bellyY = front(bodySkin, 0, mid).p[1];
    base.detail(contrast(s.baseColor), ell([0, bellyY - 1.3 + bd * 0.5, mid], [bw * 0.74, bd * 0.5, tall]));
  }
  if (s.markings.belly && s.markings.bands && onHead) {
    const f = base.all, patch = base.details.at(-1)!.prims.map((p) => compile(p).f);
    for (const k of [0.2, 0.4, 0.6, 0.8]) {
      const pts = Array.from({ length: 9 }, (_, i): V3 => { const u = -1 + i / 4; return add(front(f, u * bw * 0.6, g + H * k + u * u * 1.4).p, [0, 0.2, 0]); })
        .filter((p) => patch.some((d) => d(...p) < 0.6));
      if (pts.length > 1) base.detail(s.baseColor, ...chain(pts, 0.8));
    }
  }
  if (s.markings.outfit === 'suit' && onHead) addSuit(base, g, H, bw);
  if (dress) addDress(base, cloth, g, H);
  if (s.tail.type === 'dragon') {
    base.detail('accent', ...tailSpikes.map((p, i) => cone(p, add(p, [0, 0, (5 - i * 0.6) * t]), (2.8 - i * 0.25) * t, 1.2)));
    if (onHead) for (const z of [0.15, 0.62]) {
      const h = outside(bodySkin, [0, 0, g + H * (0.35 + z * 0.6)], [0, 1, 0]);
      base.detail('accent', cone(sub(h.p, [0, 1, 0]), add(h.p, [0, 4, 2.6]), 3, 1.3, { n: [1, 0, 0], s: 0.75 }));
    }
  }
  if (s.limbs.wings === 'bat') {
    // Kept behind the head, so the button can still move and lift off.
    const y = Math.max(bd * 1.04, onHead ? hd : s.back.depth / 2) + 3.5;
    for (const side of SIDES) {
      const at = (x: number, dy: number, z: number): V3 => [side * x, y + dy, z];
      const root = at(5, -5, g + H * 0.62), low = at(7, -4, g + H * 0.42);
      const wrist = at(bw * 0.9, 3, 13);
      const tips = [at(bw + 24, 7, 31), at(bw + 22, 7, 13), at(bw + 10, 5, -1)];
      const edge = [...tips, low];
      const skin: Prim[] = [{ k: 'tri', a: root, b: wrist, c: low, r: 1.2 }];
      for (let i = 1; i < edge.length; i++) {
        // Pull the middle of each edge in, for the scalloped bat outline.
        const m = lerp(lerp(edge[i - 1], edge[i], 0.5), wrist, 0.22);
        skin.push({ k: 'tri', a: wrist, b: edge[i - 1], c: m, r: 1.2 }, { k: 'tri', a: wrist, b: m, c: edge[i], r: 1.2 });
      }
      base.detail(contrast(s.baseColor), ...skin);
      base.detail(s.baseColor, cone(root, wrist, 3, 2.3), ball(wrist, 2.6), ...tips.map((p) => cone(wrist, p, 2.1, 1.5)));
    }
  }
  addMarkings(s, { cap, base, head, hc, faceSkin, bodySkin, ex, ez, er });

  // Topper
  const k = s.topper.size;
  const top = onSkull([0, -0.15, 1]).p;
  switch (s.topper.type) {
    case 'horn': head.detail('accent', cone(sub(top, [0, 0, 1.5]), add(top, [0, -3.5 * k, 13 * k]), 3.6 * k, 1.3)); break;
    case 'horns': for (const side of SIDES) {
      const p = onSkull([side * 0.5, -0.1, 1]).p;
      head.detail('light', ...chain([sub(p, [0, 0, 1]), add(p, [side * 3 * k, 0, 4 * k]), add(p, [side * 3 * k, -1 * k, 9 * k])], [3, 2.5, 1.4]));
    } break;
    case 'hair': {
      // A slightly bigger head set up and back, so it only shows above the hairline and behind the ears.
      const slot: Slot = head.color === 'dark' ? 'accent' : 'dark';
      head.detail(slot, ell(add(hc, [0, hd * 0.1, hh * 0.2]), [hw * 1.03, hd, hh * (0.9 + 0.05 * k)], undefined, s.head.boxy));
      // The fringe, swept across from a side parting.
      const sweep = [[0.5, 0.66], [0.25, 0.8], [-0.05, 0.82], [-0.35, 0.74], [-0.6, 0.6]].map(([x, z]) => sub(onSkull([x * hw, -0.62 * hd, z * hh]).p, [0, -1, 0]));
      head.detail(slot, ...chain(sweep, [1.4, 2.1, 2.4, 2.1, 1.3].map((r) => r * k)));
    } break;
    case 'pigtails': {
      const slot: Slot = head.color === 'dark' ? 'accent' : 'dark';
      head.detail(slot, ell(add(hc, [0, hd * 0.13, hh * 0.17]), [hw * 1.03, hd, hh * 0.97], undefined, s.head.boxy));
      const flowers: Prim[] = [];
      for (const side of SIDES) {
        const p = onSkull([side, 0.12, 0.62]).p, r = 5.2 * k;
        // The ends rest on the print bed, level with the bottom of the head.
        const low = capZ + r * 0.62;
        // Out from the tie, over, and down to a full, rounded end that flicks outwards.
        const path = Array.from({ length: 13 }, (_, i): V3 => {
          const t = i / 12, drop = t * t * (1.6 - 0.6 * t);
          return [p[0] + side * k * (-2 + 9.5 * Math.sin(Math.min(1, t * 1.7) * Math.PI / 2) + 1.5 * t * t), p[1] + 1.5 * Math.sin(t * Math.PI), p[2] + (low - p[2]) * drop];
        });
        head.detail(slot, ...chain(path, path.map((_, i) => r * (0.55 + 0.5 * Math.sin(Math.PI * Math.min(1, i / 12 * 0.95)) + 0.07 * i / 12))));
        const n = norm([side * 0.55, -0.55, 0.62]), [u, v] = frame(n), c = add(p, [side * 1.5, -1.5, 2.2 * k]);
        flowers.push(ball(add(c, mul(n, 2.4 * k)), 1.6 * k), ...[[6, 2.2, 1.6], [10, 4, 0]].flatMap(([count, wide, up]) => Array.from({ length: count }, (_, i) => {
          const a = rad((i + up / 4) * 360 / count);
          return ball(add(add(c, mul(n, up * k)), add(mul(u, Math.cos(a) * wide * k), mul(v, Math.sin(a) * wide * k))), 1.6 * k);
        })));
      }
      // The centre parting, from the hairline over the crown.
      const f = head.all;
      head.detail(head.color, ...chain([-48, -36, -24, -12, 0, 12].map((d) => { const h = outside(f, hc, [0, Math.sin(rad(d)), Math.cos(rad(d))]); return sub(h.p, mul(h.n, 0.45)); }), 0.8));
      head.detail('accent', ...flowers);
    } break;
    case 'crest': {
      for (const side of SIDES) {
        const p = onSkull([side * 0.62, -0.1, 1]).p, d = norm([side * 0.32, -0.05, 1]);
        const at = (h: number) => add(p, mul(d, h * k));
        // Stacked rings, like the ridges on a real horn.
        head.detail('light', cone(at(-1.5), at(3.2), 3.3 * k, 3 * k), cone(at(3.2), at(6), 2.7 * k, 2.4 * k), cone(at(6), at(9), 2.1 * k, 1.4));
      }
      head.detail('accent', cone(add(top, [0, -2.5, -1.5]), add(top, [0, 1.5 * k, 6.5 * k]), 4.4 * k, 1.8, { n: [1, 0, 0], s: 0.6 }));
    } break;
    case 'antennae': for (const side of SIDES) {
      const p = onSkull([side * 0.42, -0.35, 1]).p, q = add(p, [side * 3 * k, -2 * k, 8 * k]);
      head.detail(s.capColor === 'dark' || !onHead ? s.baseColor : 'dark', cone(sub(p, [0, 0, 1]), q, 1.8, 1.6));
      head.detail('accent', ball(q, 3 * k));
    } break;
    case 'mane': {
      const prims: Prim[] = [];
      for (let i = 0; i < 13; i++) {
        const a = rad(-118 + i * (236 / 12));
        const p = onSkull([Math.sin(a), 0.12, Math.cos(a)]).p;
        prims.push(ell(add(p, [0, 1.5, 0]), [5.8 * k, 5 * k, 5.8 * k]));
      }
      head.detail('accent', ...prims);
    } break;
    case 'spikes': {
      if (onHead) {
        const skin = cap.skin;
        for (let i = 0; i < 4; i++) {
          const a = rad(-14 + i * 28), d: V3 = [0, Math.sin(a), Math.cos(a)];
          const p = outside(skin, hc, d).p;
          cap.detail('accent', cone(sub(p, mul(d, 1.5)), add(p, mul(d, 5.5 * k)), 3.6 * k, 1.3, { n: [1, 0, 0], s: 0.75 }));
        }
      } else {
        const skin = cap.skin;
        for (const x of [-0.62, 0, 0.62]) for (const y of [-0.75, -0.25, 0.25, 0.75]) {
          const d = norm([x, y + (x ? 0.12 : 0), 0.62]);
          const p = outside(skin, cap.center, d).p, out = norm(add(d, [0, 0.35, 0.2]));
          cap.detail('accent', cone(sub(p, mul(out, 1.5)), add(p, mul(out, 6 * k)), 3.4 * k, 1.3));
        }
      }
    } break;
    case 'tuft': head.detail('accent', ...[-1, 0, 1].map((i) => cone(sub(top, [0, 0, 1.5]), add(top, [i * 4.2 * k, -2 * k, (i ? 5.5 : 8) * k]), 2.8 * k, 1.4))); break;
    case 'bow': {
      const p = onSkull([0.45, -0.5, 1]).p;
      head.detail('accent', ...SIDES.map((side) => cone(p, add(p, [side * 6.5 * k, 0, side * -1.8 * k + 1]), 1.8 * k, 4 * k, { n: [0, 1, 0], s: 0.6 })), ball(add(p, [0, -0.8, 0.3]), 2.5 * k));
    } break;
    case 'comb': head.detail('accent', ...[-0.35, 0, 0.35].map((y, i) => ball(add(onSkull([0, y - 0.05, 1]).p, [0, 0, 1.2]), (i === 1 ? 3.6 : 3) * k))); break;
  }

  addFace(s, { head, hc, hh, hw, faceSkin, bulges, ex, ez, er, sz, snoutFloor });

  // Freeform parts
  for (const e of s.extras) {
    const part = e.on === 'head' ? head : base;
    const c = e.on === 'head' ? hc : bc;
    const skin = e.on === 'head' ? faceSkin : bodySkin;
    for (const side of e.mirror ? [1, -1] : [1]) {
      const h = outside(skin, c, len3(e.x, e.y, e.z) < 0.05 ? [0, 0, 1] : [side * e.x, e.y, e.z]);
      const d = norm(len3(e.dx, e.dy, e.dz) < 0.05 ? h.n : [side * e.dx, e.dy, e.dz]);
      if (e.shape === 'ball') part.detail(e.color, ball(add(h.p, mul(h.n, e.size * 0.35)), e.size));
      else if (e.shape === 'disc') part.detail(e.color, sticker(h, e.size, e.size, 0.8, 1.8));
      else part.detail(e.color, cone(sub(h.p, mul(d, e.size * 0.4)), add(h.p, mul(d, Math.max(2, e.length))), e.size, e.shape === 'rod' ? e.size : Math.max(1.3, e.size * 0.3)));
    }
  }
  return { cap: cap.scaled(scale), base: base.scaled(scale), ground: g * scale, scale };
}
/** Tailoring drawn as raised lines that follow the body, plus a tie. */
function addSuit(base: Part, g: number, H: number, bw: number) {
  const f = base.skin;
  const ink: Slot = base.color === 'dark' ? 'light' : 'dark';
  const at = (x: number, z: number) => front(f, x, z).p;
  const line = (...pts: [number, number][]) => {
    const path: V3[] = [];
    pts.slice(1).forEach(([x, z], i) => {
      const [x0, z0] = pts[i], n = Math.max(1, Math.ceil(Math.hypot(x - x0, z - z0) / 1.6));
      for (let j = i ? 1 : 0; j <= n; j++) path.push(at(x0 + (x - x0) * j / n, z0 + (z - z0) * j / n));
    });
    base.detail(ink, ...chain(path, 0.7));
  };
  const top = 1.5, vee = g + H * 0.52, hem = g + H * 0.26;
  for (const side of SIDES) {
    line([side * 4.2, top], [side * 0.8, vee]);
    line([side * 7, top], [side * bw * 0.6, top - 5.5], [side * bw * 0.47, top - 6.8], [side * 0.8, vee]);
    line([side * bw * 0.4, g + H * 0.4], [side * bw * 0.74, g + H * 0.42]);
    line([side * 1, hem], [side * bw * 0.85, hem + 0.8]);
  }
  line([bw * 0.52, -H * 0.36], [bw * 0.74, -H * 0.34]);
  line([0, vee], [0, g + 1]);
  base.detail(ink, sticker(front(f, 1.8, vee - 2.6), 1.5, 1.5, 0.9));
  const blade = [top - 2.5, top - 6, vee + 3.6].map((z) => at(0, z));
  const flat = { n: [0, 1, 0] as V3, s: 0.55 };
  base.detail('accent', cone(blade[0], blade[1], 1.3, 2, flat), cone(blade[1], blade[2], 2, 1.6, flat), ell(add(at(0, top - 1), [0, -0.3, 0]), [2.3, 1.5, 1.9]));
}

/** A button-front dress: a collar, a stitched placket and waist, gathers and a hem. */
function addDress(base: Part, cloth: Sdf, g: number, H: number) {
  const thread: Slot = base.color === 'main' ? 'light' : 'main';
  const button: Slot = base.color === 'dark' ? 'light' : 'dark';
  const waist = g + H * 0.43, neck = 1.5;
  /** Follow the cloth round the front or back at one height. The sides are under the arms. */
  const arc = (z: number, r: number, slot: Slot, from: number, to: number) => base.detail(slot, ...chain(Array.from({ length: 15 }, (_, i) => {
    const a = rad(from + (to - from) * i / 14);
    return outside(cloth, [0, 0, z], [Math.cos(a), Math.sin(a), 0]).p;
  }), r));
  const at = (x: number, z: number) => front(cloth, x, z).p;
  for (const mid of [-90, 90]) {
    arc(waist, 0.75, thread, mid - 58, mid + 58);
    arc(g + 2.6, 0.75, thread, mid - 64, mid + 64);
    // Gathers falling from the waist, in the dress's own colour.
    for (const da of [-50, -34, -18, 18, 34, 50]) {
      const a = rad(mid + da), pts = [0.9, 0.7, 0.5].map((t) => outside(cloth, [0, 0, g + (waist - g) * t], [Math.cos(a), Math.sin(a), 0]).p);
      base.detail(base.color, ...chain(pts, [1.1, 0.9, 0.5]));
    }
  }
  const seam = (x: number) => Array.from({ length: 12 }, (_, i) => at(x, neck - 2 + (g + H * 0.2 - neck + 2) * i / 11));
  for (const side of SIDES) base.detail(thread, ...chain(seam(side * 2.9), 0.7));
  for (const t of [0.12, 0.38, 0.64, 0.9]) base.detail(button, sticker(front(cloth, 0, neck - 2 + (g + H * 0.2 - neck + 2) * t), 1.6, 1.6, 0.9));
  arc(neck - 0.5, 0.75, thread, -150, -30);
  // The ruffled collar of the top underneath, all the way round the neck.
  // A solid band: the moving head then carves its seat out of it.
  const reach = (dir: V3) => Math.hypot(...outside(cloth, [0, 0, 4.6], dir).p.slice(0, 2));
  const rx = reach([1, 0, 0]), ry = reach([0, 1, 0]);
  base.detail('accent', ell([0, 0, 7], [rx + 0.5, ry + 0.5, 6], undefined, 3.2), ...Array.from({ length: 44 }, (_, i) => {
    const a = rad(i * 360 / 44), h = outside(cloth, [0, 0, 4.6], [Math.cos(a), Math.sin(a), 0]);
    return ell(add(sub(h.p, mul(h.n, 0.5)), [0, 0, i % 2 ? 0.9 : 0]), [1.7, 1.7, 3.2]);
  }));
}

const len3 = (x: number, y: number, z: number) => Math.hypot(x, y, z);

function addMarkings(s: FidgetSpec, o: { cap: Part; base: Part; head: Part; hc: V3; faceSkin: Sdf; bodySkin: Sdf; ex: number; ez: number; er: number }) {
  const { cap, base } = o;
  const onHead = s.press === 'head';
  const capSkin = cap.skin;
  const ink = (slot: Slot): Slot => (slot === 'dark' ? 'light' : 'dark');
  const line = (f: Sdf, c: V3, dirs: V3[], r: number) => chain(dirs.map((d) => { const h = outside(f, c, d); return sub(h.p, mul(h.n, r * 0.45)); }), r);
  switch (s.markings.type) {
    case 'eyepatch':
      for (const side of SIDES) o.head.detail('dark', sticker(front(o.faceSkin, side * o.ex * 1.04, o.ez - o.er * 0.25), o.er * 1.75, o.er * 2.1, 0.7, 2.2, side * -0.45));
      break;
    case 'stripes': {
      const tilts = onHead ? [-28, 6, 40] : [-50, -17, 17, 50];
      for (const tilt of tilts) {
        const a = rad(tilt), wide = onHead ? 27 : 62;
        const dirs = Array.from({ length: 9 }, (_, i): V3 => { const b = rad(-wide + i * wide / 4); return [Math.sin(b), Math.sin(a) * Math.cos(b), Math.cos(a) * Math.cos(b)]; });
        cap.detail(ink(cap.color), ...line(capSkin, cap.center, dirs, 1.5));
      }
      if (onHead) for (const side of SIDES) for (const z of [-0.35, 0.1]) {
        const dirs = Array.from({ length: 6 }, (_, i): V3 => { const b = rad(5 + i * 13); return [side * Math.cos(b), Math.sin(b), z]; });
        base.detail(ink(base.color), ...line(o.bodySkin, base.center, dirs, 1.5));
      }
    } break;
    case 'spots': {
      const onCap: [number, number, number, number][] = [[-0.5, 0.2, 1, 3.6], [0.55, 0.5, 0.8, 4.2], [0.1, 0.8, 0.9, 3.2], [-0.6, 0.9, 0.35, 4], [0.9, 0.35, 0.15, 3], [-0.95, 0.1, 0.3, 3], [0.3, 1, 0.2, 3.4]];
      for (const [x, y, z, r] of onCap) cap.detail(ink(cap.color), sticker(outside(capSkin, cap.center, [x, y, z]), r, r * 0.88, 0.6));
      if (onHead) for (const [x, y, z, r] of [[1, 0.3, 0, 3.4], [-1, 0.5, -0.3, 3], [-0.7, 0.9, 0.2, 3.2], [0.6, 1, -0.3, 3]]) base.detail(ink(base.color), sticker(outside(o.bodySkin, base.center, [x, y, z]), r, r * 0.88, 0.6));
    } break;
    case 'plates': {
      const c: Slot = cap.color === 'light' ? 'main' : 'light';
      const R = Math.min(s.press === 'back' ? Math.min(s.back.width, s.back.depth) : Math.min(s.head.width, s.head.depth), 60) * 0.145;
      cap.detail(c, sticker(outside(capSkin, cap.center, [0, 0, 1]), R, R, 0.8, 2));
      for (let i = 0; i < 6; i++) {
        const a = rad(30 + i * 60);
        cap.detail(c, sticker(outside(capSkin, cap.center, [Math.cos(a), Math.sin(a), 0.72]), R * 0.92, R * 0.82, 0.8, 2));
      }
    } break;
    case 'ladybug': {
      const dirs = Array.from({ length: 13 }, (_, i): V3 => { const b = rad(-78 + i * 13); return [0, Math.sin(b), Math.cos(b)]; });
      cap.detail(ink(cap.color), ...line(capSkin, cap.center, dirs, 1.3));
      for (const side of SIDES) for (const [x, y, z, r] of [[0.55, -0.6, 0.8, 3.6], [0.75, 0.15, 0.62, 4.2], [0.5, 0.8, 0.6, 3.4]]) cap.detail(ink(cap.color), sticker(outside(capSkin, cap.center, [side * x, y, z]), r, r, 0.7));
    } break;
  }
}

function addFace(s: FidgetSpec, o: { head: Part; hc: V3; hh: number; hw: number; faceSkin: Sdf; bulges: V3[]; ex: number; ez: number; er: number; sz: number; snoutFloor: number }) {
  const { head, hw, hh, hc, er, sz } = o;
  const sn = s.snout.size;
  const dark: Slot = head.color === 'dark' ? 'light' : 'dark';

  if (s.face.cheeks) for (const side of SIDES) {
    head.detail('accent', sticker(front(o.faceSkin, side * hw * 0.64, hc[2] - hh * 0.2), 3.1, 2.3, 0.6));
  }

  // Snout pieces in their own colour
  let mouthZ = sz - 3.4 * sn;
  const at = front(o.faceSkin, 0, sz);
  switch (s.snout.type) {
    case 'nose':
      head.detail(head.color === 'dark' ? 'accent' : 'dark', ell(add(at.p, [0, -0.3, 0]), [2.5 * sn, 1.6 * sn, 1.8 * sn]));
      break;
    case 'muzzle': {
      const z = Math.max(sz, o.snoutFloor + 4.6 * sn), p = front(o.faceSkin, 0, z).p;
      head.detail(head.color === 'light' ? 'main' : 'light', ell(add(p, [0, 0.8, 0]), [7.6 * sn, 4.6 * sn, 5.6 * sn]));
      const q = front(head.all, 0, z + 2.6 * sn).p;
      head.detail('dark', ell(add(q, [0, -0.2, 0]), [2.7 * sn, 1.7 * sn, 1.9 * sn]));
      mouthZ = z - 1.6 * sn;
    } break;
    case 'human': {
      const nose = add(at.p, [0, 0.6, 0]);
      head.detail(head.color, cone(add(front(o.faceSkin, 0, sz + 7 * sn).p, [0, 0.9, 0]), nose, 1.5 * sn, 2.6 * sn), ball(add(nose, [0, -1.2 * sn, 0]), 2.9 * sn), ...SIDES.map((side) => ball(add(nose, [side * 2.6 * sn, 0, -0.4]), 2 * sn)));
      mouthZ = sz - 5.8 * sn;
    } break;
    case 'pig': {
      head.detail('accent', ell(add(at.p, [0, -0.6 * sn, 0]), [6.2 * sn, 3.2 * sn, 4.7 * sn], undefined, 3));
      for (const side of SIDES) head.detail('dark', sticker(front(head.all, side * 2.3 * sn, sz), 1.05 * sn, 1.6 * sn, 0.5));
      mouthZ = sz - 6.6 * sn;
    } break;
    case 'beak':
      head.detail('accent', cone(add(at.p, [0, 1.5, 0]), add(at.p, [0, -6 * sn, -1.2 * sn]), 3.7 * sn, 1.3));
      break;
    case 'bill': {
      const c = add(at.p, [0, -2.6 * sn, 0]);
      head.detail('accent', ell(add(c, [0, 0, 0.6 * sn]), [7.6 * sn, 7 * sn, 2.5 * sn], undefined, 2.3), ell(add(c, [0, 1.2, -1.8 * sn]), [6 * sn, 5.4 * sn, 2 * sn]));
    } break;
    case 'long': {
      const z = Math.max(sz, o.snoutFloor + 6 * sn);
      for (const side of SIDES) head.detail(dark, sticker(front(o.faceSkin, side * 2.8 * sn, z + 2.6 * sn), 1, 1.4, 0.5));
      mouthZ = z - 2.4 * sn;
    } break;
  }

  // Mouth: a raised line that follows whatever is underneath it
  if (s.face.mouth !== 'none' && !['beak', 'bill', 'trunk'].includes(s.snout.type)) {
    const f = head.all, z0 = Math.max(mouthZ, o.snoutFloor + 3);
    const human = s.snout.type === 'human';
    const w = (human ? 6 : s.snout.type === 'none' || s.snout.type === 'nose' ? 4.4 : 3.5) * Math.max(0.8, sn);
    const path = (fx: (t: number) => number, fz: (t: number) => number, n = 8) =>
      chain(Array.from({ length: n + 1 }, (_, i) => { const t = -1 + i * 2 / n; return add(front(f, fx(t), fz(t)).p, [0, 0.15, 0]); }), 0.75);
    if (s.face.mouth === 'smile') head.detail(dark, ...path((t) => t * w, (t) => z0 + (t * t - 0.6) * w * (human ? 0.27 : 0.5)));
    else head.detail(dark, ...SIDES.flatMap((side) => path((t) => side * (t + 1) * w * 0.42, (t) => z0 + (t * t - 1) * w * 0.4 + 0.6, 6)));
  }
  if (s.face.whiskers) for (const side of SIDES) for (const i of [-1, 1]) {
    const pts = [0.56, 0.7, 0.82].map((x) => add(front(o.faceSkin, side * hw * x, sz - 2.4 + i * 1.7 + i * (x - 0.56) * 5).p, [0, 0.1, 0]));
    head.detail(dark, ...chain(pts, 0.75));
  }

  if (s.face.brows) for (const side of SIDES) {
    const pts = [-1, -0.4, 0.3, 1].map((t, i) => add(front(o.faceSkin, side * (o.ex + t * er * 1.6), o.ez + er * 2 + [0, 0.5, 0.6, -0.5][i]).p, [0, 0.3, 0]));
    // A child's eyebrows are much finer.
    const fine = s.topper.type === 'pigtails' ? 0.6 : 1;
    head.detail(dark, ...chain(pts, [1.2, 1.35, 1.15, 0.8].map((r) => r * fine)));
  }

  // Eyes
  for (const side of SIDES) {
    if (s.eyes.type === 'bulge') {
      const c = o.bulges[side < 0 ? 0 : 1];
      const d = norm([side * 0.12, -1, 0.12]);
      head.detail('light', ball(add(c, mul(d, er * 0.75)), er * 1.25));
      head.detail('dark', sticker({ p: add(c, mul(d, er * 2)), n: d }, er * 0.72, er * 0.85, 0.35, 1.3));
      continue;
    }
    const h = front(o.faceSkin, side * o.ex, o.ez);
    if (s.eyes.type === 'sleepy' || s.eyes.type === 'happy') {
      const dir = s.eyes.type === 'happy' ? -1 : 1;
      const f = head.all;
      head.detail(dark, ...chain(Array.from({ length: 7 }, (_, i) => {
        const t = -1 + i / 3;
        return add(front(f, h.p[0] + t * er * 1.15, o.ez + dir * (t * t - 0.5) * er * 0.9).p, [0, 0.15, 0]);
      }), 0.85));
      continue;
    }
    const n = norm(add(h.n, [0, -0.8, 0]));
    const eye = (r: number, out: number): Prim => { const [u, v] = frame(n); return ell(add(h.p, mul(n, out - r * 0.7)), [r, r * 1.08, r * 0.7], [u, v, n]); };
    let r = er, out = er * 0.42 + (s.markings.type === 'eyepatch' ? 0.6 : 0);
    if (s.eyes.type === 'big' || head.color === 'dark' || s.markings.type === 'eyepatch') {
      head.detail('light', eye(er, out));
      r = er * 0.72; out += 0.45;
    }
    head.detail('dark', eye(r, out));
    const [u, v] = frame(n);
    // A dark 'light' colour, such as denim, would hide the sparkle.
    const glint: Slot = parseInt(s.colors.light.slice(3, 5), 16) < 110 && head.color !== 'dark' ? head.color : 'light';
    if (r > 1.6) head.detail(glint, ball(add(h.p, add(mul(n, out - r * 0.12), add(mul(u, -r * 0.34), mul(v, r * 0.4)))), Math.max(0.6, r * 0.27)));
  }
}
