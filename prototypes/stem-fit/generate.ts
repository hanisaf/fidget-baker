/**
 * Stem socket candidates to print and try on a real switch. Not used by the app.
 *   node prototypes/stem-fit/generate.ts
 *
 * Each token is a slice of a real button: same post height and cavity, printed
 * mouth down, so it meets the same first-layer squash as the button does.
 * z is measured from the top of the switch plate, as in src/switch.ts.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import Module, { type Manifold as M } from 'manifold-3d';
import { stl } from '../../src/export.ts';
import { CAP_Z, MX } from '../../src/switch.ts';

const w = await Module(); w.setup();
const { Manifold, CrossSection } = w;
const OUT = new URL('./', import.meta.url);

const Z0 = CAP_Z;                                  // mouth of the post, on the print bed
const ROOF = MX.housingTop + MX.travel + 0.6;      // cavity ceiling
const HOLE_TOP = CAP_Z + 4.1;
const EPS = 0.01;

const box = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): M =>
  Manifold.cube([x1 - x0, y1 - y0, z1 - z0]).translate([x0, y0, z0]);
const mid = (x: number, y: number, z0: number, z1: number) => box(-x / 2, x / 2, -y / 2, y / 2, z0, z1);
const round = (d: number, top = ROOF) => Manifold.cylinder(top - Z0 + EPS, d / 2, d / 2, 64).translate([0, 0, Z0]);
const rrect = (x: number, y: number, r: number, top = ROOF) =>
  CrossSection.square([x - 2 * r, y - 2 * r], true).offset(r, 'Round', 2, 32).extrude(top - Z0 + EPS).translate([0, 0, Z0]);

/** One slot of the cross, flared at the mouth to guide the stem and absorb first-layer squash. */
function slot(x: number, y: number, top = HOLE_TOP): M {
  // Barely flared lengthways: the end walls are only about one print line thick.
  const fx = x > y ? 0.1 : 0.6, fy = x > y ? 0.6 : 0.1;
  const flare = Manifold.hull([mid(x + fx, y + fy, Z0 - EPS, Z0 + 0.2), mid(x, y, Z0 + 0.2, Z0 + 0.7)]);
  return mid(x, y, Z0 - EPS, top).add(flare);
}
/** `c` is the total clearance added to the arm thickness; arm length gets 0.1 more, as it need not grip. */
const cross = (c: number, long = MX.crossLength + c + 0.1) => slot(long, MX.crossX + c).add(slot(MX.crossY + c, long));

interface Socket { post: M; roof: number; relief?: M }

/** A. Today's round post with real clearance and a flared mouth. */
const plain = (c: number): Socket => ({ post: round(5.6).subtract(cross(c)), roof: 1.8 });

/** B. Printed-keycap style: one slot runs right through, so the two halves spring apart. */
const split = (c: number): Socket => ({ post: rrect(6.5, 5, 1).subtract(cross(c)).subtract(slot(MX.crossY + c, 9)), roof: 1.8 });

/** C. Oversized hole; only eight thin ribs touch the stem, and they crush to size. */
function ribs(c: number): Socket {
  const wide = 0.5, half = 0.25, at = 1.45;
  let post = round(5.6).subtract(cross(wide, 4.4));
  const z0 = Z0 + 0.6, z1 = ROOF;
  const rib = (axis: 'x' | 'y', s: number, t: number): M => {
    const nom = axis === 'x' ? MX.crossX : MX.crossY;
    const face = (nom + c) / 2, back = (nom + wide) / 2 + 0.1;
    const slab = (f: number, a: number, b: number) => {
      const [u0, u1] = [s * at - half, s * at + half], [v0, v1] = t > 0 ? [f, back] : [-back, -f];
      return axis === 'x' ? box(u0, u1, v0, v1, a, b) : box(v0, v1, u0, u1, a, b);
    };
    return Manifold.hull([slab(back - 0.05, z0, z0 + 0.05), slab(face, z0 + 0.7, z1)]);
  };
  for (const axis of ['x', 'y'] as const) for (const s of [-1, 1]) for (const t of [-1, 1]) post = post.add(rib(axis, s, t));
  return { post, roof: 1.8 };
}

/** D. Two spring fingers with a bump that drops into the groove in the stem's arm. */
const SNAP = { finger: 1.3, inner: 2.15, outer: 2.8, gap: 0.5, relief: 1.5, bump: [7.9, 8.4, 8.8, 9.3] };
function snap(c: number, bumpGap: number): Socket {
  const top = ROOF + SNAP.relief;
  const { finger: f, inner, outer, gap } = SNAP;
  let post = rrect(6.5, 2 * outer, 1, top).subtract(slot(MX.crossLength + c + 0.1, MX.crossX + c)).subtract(slot(MX.crossY + c, 2 * inner));
  let relief: M | undefined;
  for (const s of [-1, 1]) {
    const side = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) => s > 0 ? box(x0, x1, y0, y1, z0, z1) : box(x0, x1, -y1, -y0, z0, z1);
    // A U-shaped gap frees the finger from the rest of the post.
    const moat = (g: number, z0: number, z1: number) => side(-f - g, f + g, inner - gap, outer + 1, z0, z1).subtract(side(-f, f, inner, outer + 2, z0 - 1, z1 + 1));
    // The rounded post corners must not thin the finger.
    post = post.subtract(moat(gap, Z0 - EPS, top)).subtract(moat(gap + 0.15, Z0 - EPS, Z0 + 0.4));
    const [a, b, d, e] = SNAP.bump, tip = bumpGap / 2, hw = 0.4;
    post = post.add(Manifold.hull([side(-hw, hw, inner - EPS, inner + 0.1, a, e), side(-hw, hw, tip, inner + 0.1, b, d)]));
    // The gap carries on into the roof, so the finger is long enough to bend without breaking.
    const r = side(-f - gap, f + gap, inner - gap, outer + gap, ROOF - EPS, top);
    relief = relief ? relief.add(r) : r;
  }
  return { post, roof: 3.2, relief };
}

/** Engraved labels from seven-segment strokes: no font needed. */
const SEGS: Record<string, string> = { A: 'abcefg', B: 'cdefg', C: 'adef', D: 'bcdeg', 1: 'bc', 2: 'abdeg', 3: 'abcdg' };
function glyph(ch: string, x: number, z0: number, z1: number): M {
  const W = 3.6, H = 6.4, t = 0.9;
  const at: Record<string, [number, number, number, number]> = {
    a: [0, W, H - t, H], g: [0, W, (H - t) / 2, (H + t) / 2], d: [0, W, 0, t],
    f: [0, t, H / 2, H], b: [W - t, W, H / 2, H], e: [0, t, 0, H / 2], c: [W - t, W, 0, H / 2],
  };
  return Manifold.union([...SEGS[ch]].map((k) => { const [x0, x1, y0, y1] = at[k]; return box(x0 + x, x1 + x, y0 - H / 2, y1 - H / 2, z0, z1); }));
}

const TW = 20, TD = 11, CAV = MX.flange + 1.4;
function token(name: string, s: Socket): M {
  const top = ROOF + s.roof;
  let body = mid(TW, TD, Z0, top).subtract(mid(CAV, TD + 1, Z0 - 1, ROOF));
  if (s.relief) body = body.subtract(s.relief);
  body = body.add(s.post);
  return body.subtract(glyph(name[0], -4.4, top - 0.6, top + 1)).subtract(glyph(name[1], 0.8, top - 0.6, top + 1));
}

/** Nominal stem, for checking. The groove is estimated from a photo. */
const GROOVE = { depth: 0.35, z0: 7.6, z1: 9.5 };
const stem = mid(MX.crossLength, MX.crossX, 6.6, MX.stemTop).add(mid(MX.crossY, MX.crossLength, 6.6, MX.stemTop));
const grooved = [-1, 1].reduce((m, s) => m.subtract(box(-1, 1, s > 0 ? 2 - GROOVE.depth : -3, s > 0 ? 3 : GROOVE.depth - 2, GROOVE.z0, GROOVE.z1)), stem);

const C = [0.2, 0.3, 0.4];
const designs: [string, string, Socket[]][] = [
  ['A', 'plain', C.map(plain)],
  ['B', 'split', [0.1, 0.2, 0.3].map(split)],
  ['C', 'ribs', [0, 0.1, 0.2].map(ribs)],
  ['D', 'snap', C.map((c, i) => snap(c, 3.6 + i * 0.1))],
];

mkdirSync(OUT, { recursive: true });
const all: M[] = [], report: Record<string, unknown>[] = [], sections: Record<string, unknown> = {};
designs.forEach(([id, label, sockets], row) => {
  const line = sockets.map((s, i) => {
    const name = `${id}${i + 1}`, t = token(name, s);
    const bodies = t.decompose().length;
    if (t.status() !== 'NoError' || bodies !== 1) throw new Error(`${name}: ${t.status()}, ${bodies} pieces`);
    const housing = mid(MX.flange, MX.flange, 0, MX.housingTop);
    report.push({ name, stemOverlap: +t.intersect(grooved).volume().toFixed(3), ungrooved: +t.intersect(stem).volume().toFixed(3), housing: +t.intersect(housing).volume().toFixed(3), grams: +(t.volume() * 0.00124).toFixed(2) });
    const yz = (m: M) => m.rotate([0, -90, 0]).slice(0).toPolygons(); // x' = -z, y' = y
    sections[name] = { label: t.slice(ROOF + s.roof - 0.3).toPolygons(), mouth: t.slice(Z0 + 0.05).toPolygons(), grip: t.slice(8.6).toPolygons(), side: yz(t), stem: grooved.slice(8.6).toPolygons(), stemSide: yz(grooved) };
    return t.translate([(i - 1) * (TW + 4), -row * (TD + 4), 0]);
  });
  all.push(...line);
  writeFileSync(new URL(`${id}-${label}.stl`, OUT), stl(Manifold.union(line), Z0));
});
writeFileSync(new URL('all-12.stl', OUT), stl(Manifold.union(all), Z0));
console.table(report);
if (process.argv[2]) writeFileSync(process.argv[2], JSON.stringify(sections));
