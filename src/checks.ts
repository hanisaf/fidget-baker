/** Workbench checks. Everything here is measured on the actual solids, not assumed from the spec. */
import type { Manifold as M, ManifoldToplevel, Vec3 } from 'manifold-3d';
import { CUP, INSIDE } from './counter.ts';
import { Bag, bedOf, partsOf, rawMesh, type Solids } from './engine.ts';
import { CAP_Z, MX, POST, SWITCHES } from './switch.ts';

export type Level = 'pass' | 'warn' | 'fail';
export interface Check { id: string; title: string; level: Level; value: string; detail: string }
export interface Report {
  checks: Check[];
  size: [number, number, number];
  grams: { cap: number; base: number; cup: number };
  metres: number;
  minutes: number;
  thinSpots: number[];
}

const PLA = 1.24e-3; // g per mm3
const INFILL = 0.15;
const WALL = 1.2;

type Mesh = { v: Float32Array; t: Uint32Array };

/** Smallest circle around 2D points (Ritter, then refined). Slightly generous, so results err on the safe side by <1%. */
function enclosingRadius(p: [number, number][]): number {
  let cx = 0, cy = 0;
  for (const [x, y] of p) { cx += x / p.length; cy += y / p.length; }
  let r = 0;
  for (let i = 0, step = 0.5; i < 160; i++, step *= 0.965) {
    let best = -1, bx = 0, by = 0;
    for (const [x, y] of p) { const d = (x - cx) ** 2 + (y - cy) ** 2; if (d > best) { best = d; bx = x; by = y; } }
    r = Math.sqrt(best);
    cx += (bx - cx) * step * 0.3; cy += (by - cy) * step * 0.3;
  }
  return r;
}

/** Could this part drop into the 31.7 mm small-parts cylinder in some orientation? */
export function fitsSmallPartsCylinder(m: Mesh): { fits: boolean; diameter: number } {
  const pts: Vec3[] = [];
  const stride = Math.max(1, Math.floor(m.v.length / 3 / 700));
  for (let i = 0; i < m.v.length; i += 3 * stride) pts.push([m.v[i], m.v[i + 1], m.v[i + 2]]);
  let best = Infinity;
  const N = 90;
  for (let i = 0; i < N; i++) {
    const z = 1 - (i + 0.5) / N, a = i * 2.39996, s = Math.sqrt(1 - z * z);
    const n: Vec3 = [Math.cos(a) * s, Math.sin(a) * s, z];
    const u: Vec3 = Math.abs(n[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1];
    const e1 = unit([u[1] * n[2] - u[2] * n[1], u[2] * n[0] - u[0] * n[2], u[0] * n[1] - u[1] * n[0]]);
    const e2: Vec3 = [n[1] * e1[2] - n[2] * e1[1], n[2] * e1[0] - n[0] * e1[2], n[0] * e1[1] - n[1] * e1[0]];
    let lo = Infinity, hi = -Infinity;
    const flat = pts.map((p): [number, number] => {
      const d = p[0] * n[0] + p[1] * n[1] + p[2] * n[2]; lo = Math.min(lo, d); hi = Math.max(hi, d);
      return [p[0] * e1[0] + p[1] * e1[1] + p[2] * e1[2], p[0] * e2[0] + p[1] * e2[1] + p[2] * e2[2]];
    });
    if (hi - lo > 57.1) continue; // sticks out of the cylinder this way up
    best = Math.min(best, enclosingRadius(flat) * 2);
  }
  return { fits: best <= 31.7, diameter: best };
}
const unit = (a: Vec3): Vec3 => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

function tri(m: Mesh, i: number) {
  const p = (k: number): Vec3 => { const j = m.t[i * 3 + k] * 3; return [m.v[j], m.v[j + 1], m.v[j + 2]]; };
  const a = p(0), b = p(1), c = p(2);
  const e: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], f: Vec3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const n: Vec3 = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]];
  const l = Math.hypot(...n);
  return { mid: [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3] as Vec3, n: unit(n), area: l / 2, vol: (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6 };
}

function centroid(m: Mesh): Vec3 {
  let V = 0; const c: Vec3 = [0, 0, 0];
  for (let i = 0; i < m.t.length / 3; i++) {
    const t = tri(m, i); V += t.vol;
    // Tetrahedron from the origin: its centroid is 3/4 of the way to the triangle's middle.
    for (let j = 0; j < 3; j++) c[j] += t.vol * t.mid[j] * 0.75;
  }
  return [c[0] / V, c[1] / V, c[2] / V];
}

function hull2d(pts: [number, number][]): [number, number][] {
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (q: [number, number][]) => {
    const h: [number, number][] = [];
    for (const c of q) {
      while (h.length > 1) {
        const a = h[h.length - 2], b = h[h.length - 1];
        if ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) > 0) break;
        h.pop();
      }
      h.push(c);
    }
    h.pop();
    return h;
  };
  return [...half(p), ...half(p.reverse())];
}

/** Count places where a layer begins with nothing underneath it. */
function islands(m: M, floor: number): number {
  const top = m.boundingBox().max[2];
  let below = m.slice(floor + 0.3), count = 0;
  for (let z = floor + 1.1; z < top; z += 0.8) {
    const here = m.slice(z), parts = here.decompose();
    for (const p of parts) {
      const common = p.intersect(below);
      if (p.area() > 0.4 && common.area() < 0.02) count++;
      common.delete(); p.delete();
    }
    below.delete(); below = here;
  }
  below.delete();
  return count;
}

export function inspect(w: ManifoldToplevel, s: Solids): Report {
  const bag = new Bag();
  const checks: Check[] = [];
  const cap = s.cap.whole, base = s.base.whole;
  const capMesh = rawMesh(cap), baseMesh = rawMesh(base);
  const parts = partsOf(s).map((p) => ({ id: p.id, m: p.whole, mesh: p.id === 'cap' ? capMesh : p.id === 'base' ? baseMesh : rawMesh(p.whole), bed: bedOf(s, p.id) }));
  const cup = parts.find((p) => p.id === 'cup');
  const f1 = (n: number) => n.toFixed(1);

  const sound = parts.every(({ m }) => m.status() === 'NoError' && m.volume() > 0);
  checks.push({ id: 'solid', title: 'Watertight parts', level: sound ? 'pass' : 'fail', value: sound ? `${parts.length} solids` : 'Broken', detail: 'All parts are closed solids, so any slicer can read them.' });

  // Press it for real, in half millimetre steps.
  let hit = 0, at = 0;
  for (let d = 0.5; d <= MX.travel; d += 0.5) {
    const v = bag.add(bag.add(cap.translate([0, 0, -d])).intersect(base)).volume();
    if (v > hit) { hit = v; at = d; }
  }
  checks.push({ id: 'travel', title: 'Button travel', level: hit < 0.05 ? 'pass' : 'fail', value: hit < 0.05 ? '4.0 mm, clear' : `Jams at ${f1(at)} mm`, detail: 'The button is pressed through its full travel to see whether it touches the body.' });

  // The switch housing must fit both parts, pressed or not.
  const upper = bag.add(w.Manifold.cube([MX.flange, MX.flange, MX.housingTop - 0.02], true).translate([0, 0, MX.housingTop / 2 + 0.01]));
  const lower = bag.add(w.Manifold.cube([13.9, 13.9, MX.below + MX.pins], true).translate([0, 0, -(MX.below + MX.pins) / 2]));
  const opening = bag.add(w.Manifold.cube([POST.x + 0.2, POST.y + 0.2, 20], true).translate([0, 0, 5]));
  const clash = bag.add(upper.add(lower)).intersect(base).volume()
    + bag.add(bag.add(bag.add(cap.translate([0, 0, -MX.travel])).subtract(opening)).intersect(upper)).volume();
  checks.push({ id: 'socket', title: 'Switch socket', level: clash < 0.05 ? 'pass' : 'fail', value: clash < 0.05 ? 'Fits' : 'Blocked', detail: 'Room for a standard MX-style switch, with a 1.5 mm clip-in plate and space for its pins.' });

  if (cup) {
    // Stand-ins for what goes inside: the round board with its cell, over a coin tag. The base also takes a XIAO with a battery on top.
    const built = s.counter === 'inside', height = built ? INSIDE.height : CUP.height, board = built ? INSIDE.board : 32;
    const shelf = built ? s.bed : s.bed - CUP.height, z = shelf + height / 2, tall = height - 0.1;
    const inside = [
      w.Manifold.cylinder(tall, board / 2, board / 2, 64, true).translate([0, 0, z]),
      ...(built ? [] : [w.Manifold.cube([21, 17.8, tall], true).translate([0, 0, z])]),
      w.Manifold.cylinder(1, 12.6, 12.6, 64).translate([0, 0, shelf - 1.1]),
    ].map((m) => bag.add(m));
    const blocked = inside.reduce((v, m) => v + bag.add(m.intersect(cup.m)).volume() + bag.add(m.intersect(base)).volume(), 0) + bag.add(cup.m.intersect(base)).volume();
    // The switch pins must be reachable from below.
    const way = bag.add(w.Manifold.cube([13, 13, 60], true).translate([0, 0, -36]));
    const open = bag.add(way.intersect(base)).volume() < 0.05;
    const ok = blocked < 0.05 && open;
    checks.push({ id: 'counter', title: built ? 'Counter inside' : 'Counter base', level: ok ? 'pass' : 'fail', value: ok ? 'Tag, board and battery fit' : 'Blocked',
      detail: `Room for a 25 mm coin tag, then ${height} mm of height for a ${board} mm board with a CR2032${built ? '' : ', or a XIAO without header pins and a thin battery'}. The tag sits ${CUP.floor} mm above the table.` });
  }

  // Wall thickness by shooting rays inwards.
  let thin = 0, n = 0; const thinSpots: number[] = [];
  for (const { m: solid, mesh: m } of parts) {
    const count = m.t.length / 3, stride = Math.max(1, Math.floor(count / 900));
    for (let i = 0; i < count; i += stride) {
      const t = tri(m, i);
      if (t.area < 0.02) continue;
      const o: Vec3 = [0, 1, 2].map((k) => t.mid[k] - t.n[k] * 0.02) as Vec3;
      const e: Vec3 = [0, 1, 2].map((k) => t.mid[k] - t.n[k] * 1.0) as Vec3;
      n++;
      const h = solid.rayCast(o, e).find((r) => r.normal[0] * t.n[0] + r.normal[1] * t.n[1] + r.normal[2] * t.n[2] < -0.5);
      if (h) { thin++; thinSpots.push(...t.mid); }
    }
  }
  const share = 100 * thin / n;
  checks.push({ id: 'walls', title: 'Thin walls', level: share < 1 ? 'pass' : share < 4 ? 'warn' : 'fail', value: share < 0.05 ? 'None under 1 mm' : `${share.toFixed(1)}% under 1 mm`, detail: 'Looks for anything thinner than about two nozzle widths, which could snap off.' });

  // Small parts.
  const c1 = fitsSmallPartsCylinder(capMesh), b1 = fitsSmallPartsCylinder(baseMesh);
  const bad = c1.fits || b1.fits;
  checks.push({ id: 'choke', title: 'Small parts', level: bad ? 'warn' : Math.min(c1.diameter, b1.diameter) < 33 ? 'warn' : 'pass',
    value: bad ? `${c1.fits ? 'Button' : 'Body'} is a choking hazard` : 'Too big to swallow',
    detail: 'Compares each printed part with the 31.7 mm small-parts cylinder. Anything that fits inside can choke a small child. The switch is always a small part, so no size is safe for children under 3.' });

  const volCap = cap.volume(), volBase = base.volume();
  const mass = (vol: number, area: number) => { const shell = Math.min(vol, area * WALL * 0.9); return (shell + (vol - shell) * INFILL) * PLA; };
  const gCap = mass(volCap, cap.surfaceArea()), gBase = mass(volBase, base.surfaceArea()), gCup = cup ? mass(cup.m.volume(), cup.m.surfaceArea()) : 0;

  // Balance: how far can it lean before it falls?
  const cc = centroid(capMesh), cb = centroid(baseMesh), gSwitch = 3.5, total = gCap + gBase + gCup + gSwitch, cu: Vec3 = cup ? centroid(cup.mesh) : [0, 0, 0];
  const com: Vec3 = [0, 1, 2].map((i) => (cc[i] * gCap + cb[i] * gBase + cu[i] * gCup + (i === 2 ? -0.5 * gSwitch : 0)) / total) as Vec3;
  const foot: [number, number][] = [];
  const { v: low } = cup?.mesh ?? baseMesh;
  for (let i = 0; i < low.length; i += 3) if (low[i + 2] < s.ground + 0.15) foot.push([low[i], low[i + 1]]);
  const h = hull2d(foot);
  let edge = Infinity;
  for (let i = 0; i < h.length; i++) {
    const a = h[i], b = h[(i + 1) % h.length], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l > 1e-6) edge = Math.min(edge, ((b[0] - a[0]) * (com[1] - a[1]) - (b[1] - a[1]) * (com[0] - a[0])) / l);
  }
  const lean = Math.atan2(edge, com[2] - s.ground) * 180 / Math.PI;
  checks.push({ id: 'balance', title: 'Stands up', level: lean > 18 ? 'pass' : lean > 10 ? 'warn' : 'fail', value: lean > 0 ? `Leans ${lean.toFixed(0)}° before tipping` : 'Falls over', detail: 'Uses the weight of the printed parts and the switch over the footprint of the body.' });

  // Does the spring hold the button up?
  const lightest = Math.min(...SWITCHES.map((k) => k.down[0][1]));
  checks.push({ id: 'spring', title: 'Button weight', level: gCap < lightest * 0.6 ? 'pass' : gCap < lightest * 0.9 ? 'warn' : 'fail', value: `${f1(gCap)} g on a ${lightest} g spring`, detail: 'A heavy button would sag on a light switch. Lower the infill or shrink it if this fails.' });

  // Overhangs, ignoring the switch cavity (those are short bridges).
  let over = 0, all = 0;
  for (const { mesh: m, bed: floor } of parts) for (let i = 0; i < m.t.length / 3; i++) {
    const t = tri(m, i); all += t.area;
    if (Math.abs(t.mid[0]) < 8.7 && Math.abs(t.mid[1]) < 8.7) continue;
    if (t.n[2] < -0.77 && t.mid[2] > floor + 0.6) over += t.area;
  }
  const op = 100 * over / all;
  const floating = parts.reduce((n, p) => n + islands(p.m, p.bed), 0);
  const support = op >= 3 || floating > 0;
  checks.push({ id: 'overhang', title: 'Supports', level: support ? 'warn' : 'pass', value: support ? 'Turn on tree supports' : 'Probably not needed',
    detail: floating ? `${floating} spot${floating > 1 ? 's start' : ' starts'} in mid-air, like a drooping ear or a trunk. ${f1(op)}% of the surface faces steeply down.` : `${f1(op)}% of the surface faces steeply down and nothing starts in mid-air.` });

  const lost = s.cap.droppedVolume + s.base.droppedVolume;
  if (lost > 1) checks.push({ id: 'lost', title: 'Trimmed pieces', level: 'warn', value: `${lost.toFixed(0)} mm³ removed`, detail: 'The moving button cut a piece loose, so it was left out. Shrink the tail, move that detail or pick a larger size.' });

  const boxes = parts.map((p) => p.m.boundingBox());
  const hi = (i: number) => Math.max(...boxes.map((b) => b.max[i])), lo = (i: number) => Math.min(...boxes.map((b) => b.min[i]));
  const size: Vec3 = [hi(0) - lo(0), hi(1) - lo(1), hi(2) - s.ground];
  bag.dispose();
  const grams = gCap + gBase + gCup;
  return { checks, size, grams: { cap: gCap, base: gBase, cup: gCup }, metres: grams / PLA / (Math.PI * 0.875 ** 2) / 1000, minutes: 12 + grams * 4.2, thinSpots };
}
