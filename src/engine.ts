/** Solid modelling: turns primitives into watertight parts with a working switch socket. */
import type { Manifold as M, ManifoldToplevel, Vec3 } from 'manifold-3d';
import { SLOTS, type FidgetSpec, type PartId, type Slot } from './spec.ts';
import { buildCritter, counterOf, type Critter, type Part } from './critter.ts';
import { compile, dot, type Prim, type Sdf } from './geom-math.ts';
import { counterParts, CUP_HEIGHT, insideParts } from './counter.ts';
import { CAP_Z, CHAMBER_DEPTH, CLEARANCE, MX, POST, type Fit } from './switch.ts';

export type Quality = 'thumb' | 'draft' | 'fine';
const EDGE: Record<Quality, number> = { thumb: 1.9, draft: 1.25, fine: 0.7 };
const SEG: Record<Quality, number> = { thumb: 16, draft: 24, fine: 40 };

export interface PartSolid { id: PartId; whole: M; regions: { slot: Slot; solid: M }[]; droppedVolume: number }
/** `ground` is the table. `bed` is the underside of the body, which is higher when a counter base or lid goes under it. */
export interface Solids { cap: PartSolid; base: PartSolid; cup: PartSolid | null; counter: FidgetSpec['counter']; ground: number; bed: number; dispose(): void }
export const partsOf = (s: Solids): PartSolid[] => [s.cap, s.base, ...(s.cup ? [s.cup] : [])];
/** The height each part rests at when it is printed. */
export const bedOf = (s: Solids, id: PartId) => (id === 'cap' ? CAP_Z : id === 'base' ? s.bed : s.ground);
export interface MeshData { part: PartId; slot: Slot; positions: Float32Array; normals: Float32Array; indices: Uint32Array }

/** WASM objects are not garbage collected, so every intermediate goes in a bag. */
export class Bag {
  private items = new Set<M>();
  add<T extends M>(m: T): T { this.items.add(m); return m; }
  dispose() { for (const m of this.items) m.delete(); this.items.clear(); }
}

function primSolid(w: ManifoldToplevel, bag: Bag, p: Prim, seg: number): M {
  const { Manifold } = w;
  if (p.k === 'ell') {
    const [u, v, n] = p.axes ?? [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
    const s = bag.add(Manifold.sphere(1, p.n > 2 || Math.max(...p.r) > 2.5 ? seg * 2 : seg));
    return bag.add(s.warp((q: Vec3) => {
      const k = p.n === 2 ? 1 : (Math.abs(q[0]) ** p.n + Math.abs(q[1]) ** p.n + Math.abs(q[2]) ** p.n) ** (-1 / p.n);
      const a = q[0] * k * p.r[0], b = q[1] * k * p.r[1], c = q[2] * k * p.r[2];
      for (let i = 0; i < 3; i++) q[i] = p.c[i] + u[i] * a + v[i] * b + n[i] * c;
    }));
  }
  if (p.k === 'tri') return bag.add(Manifold.hull([p.a, p.b, p.c].map((c) => bag.add(bag.add(Manifold.sphere(p.r, seg)).translate(c)))));
  if (p.k === 'cone') {
    const a = bag.add(bag.add(Manifold.sphere(p.ra, seg)).translate(p.a));
    const b = bag.add(bag.add(Manifold.sphere(p.rb, seg)).translate(p.b));
    const h = bag.add(Manifold.hull([a, b]));
    if (!p.flat) return h;
    const { n, s } = p.flat;
    return bag.add(h.warp((q: Vec3) => {
      const t = dot([q[0] - p.a[0], q[1] - p.a[1], q[2] - p.a[2]], n) * (s - 1);
      for (let i = 0; i < 3; i++) q[i] += n[i] * t;
    }));
  }
  throw new Error('box primitives are only used in smooth bodies');
}

function bounds(part: Part, pad: number) {
  const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
  for (const c of [...part.prims, ...part.details.flatMap((d) => d.prims.map((p) => compile(p)))]) {
    for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], c.c[i] - c.R - pad); hi[i] = Math.max(hi[i], c.c[i] + c.R + pad); }
  }
  return { min: lo as Vec3, max: hi as Vec3 };
}

/** Is there any of the moving part within CLEARANCE at any point of its travel, or on its way out? */
/** Extra room below a fully pressed button, so its sharp rim clears at any mesh quality. */
const UNDER = 0.4;
/** Rims around the button thinner than this are trimmed to a blunt, printable edge. */
const MIN_RIM = 1.15;
function sweptCap(cap: Sdf): Sdf {
  const f: Sdf = (x, y, z) => Math.max(cap(x, y, z), CAP_Z - z);
  const down = MX.travel + UNDER;
  return (x, y, z) => {
    let d = 1e3;
    for (let i = 0; i <= 4; i++) d = Math.min(d, f(x, y, z + down * i / 4));
    // Anything the cap would hit while being lifted straight off.
    for (let t = 2.4; z - t > CAP_Z - 1; t += 2.4) d = Math.min(d, f(x, y, z - t));
    return d - CLEARANCE;
  };
}

function box(w: ManifoldToplevel, bag: Bag, sx: number, sy: number, z0: number, z1: number, x = 0, y = 0) {
  return bag.add(bag.add(w.Manifold.cube([sx, sy, z1 - z0], true)).translate([x, y, (z0 + z1) / 2]));
}

/** Width of the space below the plate, for the clips and pins. */
const CHAMBER = 15.8;
/** Everything removed from the body so an MX switch drops in from above and clips. */
function socket(w: ManifoldToplevel, bag: Bag, fit: Fit): M {
  const hole = MX.cutout + fit.hole;
  const pocket = MX.flange + 0.8;
  return bag.add(w.Manifold.union([
    box(w, bag, pocket, pocket, 0, 12),
    box(w, bag, hole, hole, -MX.plate - 0.01, 0.01),
    box(w, bag, CHAMBER, CHAMBER, -CHAMBER_DEPTH, -MX.plate),
    // Slots for a switch puller or a flat screwdriver.
    box(w, bag, 5, pocket + 2.6, 0, 12),
  ]));
}

/** Everything removed from the pressed part: room for the switch housing. */
function capCavity(w: ManifoldToplevel, bag: Bag, fit: Fit): M {
  const inner = CAVITY, roof = CAVITY_ROOF;
  // Rounded corners keep the walls even where a small head curves in.
  const c = inner / 2 - 2;
  const room = bag.add(w.Manifold.hull([[c, c], [-c, c], [c, -c], [-c, -c]].map(([x, y]) => bag.add(bag.add(w.Manifold.cylinder(roof - CAP_Z + 5, 2, 2, 24)).translate([x, y, CAP_Z - 5])))));
  return bag.add(room.subtract(stemPost(w, bag, fit)));
}
const CAVITY = MX.flange + 1.4;
const CAVITY_ROOF = MX.housingTop + MX.travel + 0.6;

/**
 * The post that grips the stem. One arm of the cross runs right through it, so
 * the two halves spring apart and hold without glue. Chosen by printing the
 * candidates in prototypes/stem-fit: B1 won (stem fit 0.1), and a full button
 * then fitted best at 0.05, now the default.
 */
function stemPost(w: ManifoldToplevel, bag: Bag, fit: Fit): M {
  const { x, y, r } = POST, top = CAVITY_ROOF + 0.5;
  const px = x / 2 - r, py = y / 2 - r;
  const post = bag.add(w.Manifold.hull([[px, py], [-px, py], [px, -py], [-px, -py]].map(([a, b]) => bag.add(bag.add(w.Manifold.cylinder(top - CAP_Z, r, r, 32)).translate([a, b, CAP_Z])))));
  return bag.add(post.subtract(bag.add(w.Manifold.union([
    slot(w, bag, MX.crossLength + 0.1 + fit.stem, MX.crossX + fit.stem),
    slot(w, bag, MX.crossY + fit.stem, y + 4),
  ]))));
}
/** One arm of the cross, flared at the mouth: it prints on the bed, where the first layer spreads inwards. */
function slot(w: ManifoldToplevel, bag: Bag, x: number, y: number): M {
  const fx = x > y ? 0.1 : 0.6, fy = x > y ? 0.6 : 0.1;
  const flare = bag.add(w.Manifold.hull([box(w, bag, x + fx, y + fy, CAP_Z - 0.01, CAP_Z + 0.2), box(w, bag, x, y, CAP_Z + 0.2, CAP_Z + 0.7)]));
  return bag.add(box(w, bag, x, y, CAP_Z - 0.01, CAP_Z + 4.1).add(flare));
}

function finish(w: ManifoldToplevel, bag: Bag, part: Part, cuts: { above: number; remove: M[] }, q: Quality, edge: number): PartSolid {
  const { Manifold } = w;
  const sdf = part.skin;
  const b = bounds(part, 1.5);
  b.min[2] = Math.max(b.min[2], cuts.above - 2.5);
  const skin = bag.add(Manifold.levelSet((p) => -sdf(p[0], p[1], p[2]), b, edge));
  const details = part.details.map((d) => ({ slot: d.color, solid: bag.add(Manifold.union(d.prims.map((p) => primSolid(w, bag, p, SEG[q])))) }));

  let whole = bag.add(Manifold.union([skin, ...details.map((d) => d.solid)]));
  whole = bag.add(whole.trimByPlane([0, 0, 1], cuts.above));
  const remove = bag.add(Manifold.union(cuts.remove));
  whole = bag.add(whole.subtract(remove));
  // The moving part can slice a tail tip or ear clean off. Keep only what is attached.
  const pieces = whole.decompose().map((m) => bag.add(m)).sort((x, y) => y.volume() - x.volume());
  let droppedVolume = 0;
  if (pieces.length > 1) {
    droppedVolume = pieces.slice(1).reduce((s, m) => s + m.volume(), 0);
    whole = pieces[0];
  }

  // Split into colours. Later details win where they overlap; the pieces fit together exactly.
  const bySlot = new Map<Slot, M[]>();
  let rest = whole;
  for (const d of [...details].reverse()) {
    const [inside, outside] = rest.split(d.solid).map((m) => bag.add(m));
    if (!inside.isEmpty()) bySlot.set(d.slot, [...(bySlot.get(d.slot) ?? []), inside]);
    rest = outside;
  }
  bySlot.set(part.color, [...(bySlot.get(part.color) ?? []), rest]);
  const regions = SLOTS.filter((s) => bySlot.has(s)).map((slot) => {
    const list = bySlot.get(slot)!;
    return { slot, solid: list.length === 1 ? list[0] : bag.add(Manifold.union(list)) };
  }).filter((r) => r.solid.volume() > 0.01);
  return { id: part.id, whole, regions, droppedVolume };
}

export function buildSolids(w: ManifoldToplevel, spec: FidgetSpec, fit: Fit, q: Quality): Solids {
  const bag = new Bag();
  try {
    const critter: Critter = buildCritter(spec);
    // Smaller models get a finer grid, so they keep the same detail.
    const edge = EDGE[q] * Math.min(1, Math.max(0.6, critter.scale));
    const cap = finish(w, bag, critter.cap, { above: CAP_Z, remove: [capCavity(w, bag, fit)] }, q, edge);

    const swept = sweptCap(critter.cap.all);
    // Far from the body there is nothing to cut, so skip the expensive part.
    const body = critter.base.all, skip = edge * 4;
    const bb = bounds(critter.base, 1), cb = bounds(critter.cap, CLEARANCE + 1);
    const lo: Vec3 = [Math.max(bb.min[0], cb.min[0]), Math.max(bb.min[1], cb.min[1]), CAP_Z - MX.travel - UNDER - CLEARANCE - 1.5];
    const hi: Vec3 = [Math.min(bb.max[0], cb.max[0]), Math.min(bb.max[1], cb.max[1]), Math.max(bb.max[2], 6) + 2];
    const cut = bag.add(w.Manifold.levelSet((p) => {
      const out = body(p[0], p[1], p[2]);
      if (out > skip) return -1;
      const gap = swept(p[0], p[1], p[2]);
      // Distance to the cut plus distance to the outside is how thick the rim is here.
      return -Math.min(gap, gap - Math.min(0, out) - MIN_RIM);
    }, { min: lo, max: hi }, edge * 0.85));
    const base = finish(w, bag, critter.base, { above: critter.ground, remove: [socket(w, bag, fit), cut] }, q, edge);
    const dispose = () => bag.dispose();
    const counter = counterOf(spec);
    if (counter === 'none') return { cap, base, cup: null, counter, ground: critter.ground, bed: critter.ground, dispose };
    if (counter === 'inside') {
      const { hollow, lidHoles, joint } = insideParts(w, bag, critter.ground, CHAMBER);
      const above = (m: M) => bag.add(bag.add(m.trimByPlane([0, 0, 1], joint)).subtract(hollow));
      const below = (m: M) => bag.add(bag.add(m.trimByPlane([0, 0, -1], -joint)).subtract(lidHoles));
      const part = (id: PartId, cut: (m: M) => M): PartSolid => ({
        id, whole: cut(base.whole), droppedVolume: id === 'base' ? base.droppedVolume : 0,
        regions: base.regions.map((r) => ({ slot: r.slot, solid: cut(r.solid) })).filter((r) => r.solid.volume() > 0.01),
      });
      return { cap, base: part('base', above), cup: part('cup', below), counter, ground: critter.ground, bed: joint, dispose };
    }
    const c = counterParts(w, bag, base.whole, critter.ground, { side: CHAMBER, bottom: -CHAMBER_DEPTH });
    const standing: PartSolid = { ...base, whole: bag.add(bag.add(base.whole.add(c.foot)).subtract(c.holes)) };
    // The foot takes the body colour, around whatever was already there.
    const added = bag.add(c.foot.subtract(base.whole));
    const slots = base.regions.some((r) => r.slot === critter.base.color) ? base.regions : [...base.regions, { slot: critter.base.color, solid: added }];
    standing.regions = slots.map((r) => ({ slot: r.slot, solid: bag.add((r.slot === critter.base.color && r.solid !== added ? bag.add(r.solid.add(added)) : r.solid).subtract(c.holes)) }));
    const cup: PartSolid = { id: 'cup', whole: c.cup, regions: [{ slot: critter.base.color, solid: c.cup }], droppedVolume: 0 };
    return { cap, base: standing, cup, counter, ground: c.joint - CUP_HEIGHT, bed: c.joint, dispose };
  } catch (e) {
    bag.dispose();
    throw e;
  }
}

/** Meshes for display. `section` slices the model open at that x. */
export function toMeshes(s: Solids, section: number | null = null): MeshData[] {
  const out: MeshData[] = [];
  const bag = new Bag();
  for (const part of partsOf(s)) for (const r of part.regions) {
    const m = section === null ? r.solid : bag.add(r.solid.trimByPlane([-1, 0, 0], -section));
    if (m.isEmpty()) continue;
    const mesh = bag.add(m.calculateNormals(42)).getMesh();
    const n = mesh.vertProperties.length / mesh.numProp;
    const positions = new Float32Array(n * 3), normals = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) for (let j = 0; j < 3; j++) {
      positions[i * 3 + j] = mesh.vertProperties[i * mesh.numProp + j];
      normals[i * 3 + j] = mesh.vertProperties[i * mesh.numProp + 3 + j];
    }
    out.push({ part: part.id, slot: r.slot, positions, normals, indices: new Uint32Array(mesh.triVerts) });
  }
  bag.dispose();
  return out;
}

/** Position-only triangles for file export, with vertices shared so the mesh is watertight. */
export function rawMesh(m: M): { v: Float32Array; t: Uint32Array } {
  const mesh = m.getMesh();
  const n = mesh.vertProperties.length / mesh.numProp;
  const map = new Uint32Array(n).map((_, i) => i);
  mesh.mergeFromVert?.forEach((from, i) => { map[from] = mesh.mergeToVert[i]; });
  const index = new Int32Array(n).fill(-1);
  const v: number[] = [];
  const t = new Uint32Array(mesh.triVerts.length);
  mesh.triVerts.forEach((raw, i) => {
    const k = map[raw];
    if (index[k] < 0) {
      index[k] = v.length / 3;
      for (let j = 0; j < 3; j++) v.push(mesh.vertProperties[k * mesh.numProp + j]);
    }
    t[i] = index[k];
  });
  return { v: new Float32Array(v), t };
}

/**
 * Small pieces to dial in the fit before printing the animal: one switch hole
 * at the current setting and three slices of a button, a notch looser each
 * time. The slices print mouth down like the button, so they fit like it too.
 */
export function buildFitTest(w: ManifoldToplevel, fit: Fit): { solid: M; dispose(): void } {
  const bag = new Bag();
  const frameH = 6;
  let block = box(w, bag, 21, 21, -frameH, 0);
  block = bag.add(block.subtract(bag.add(w.Manifold.union([
    box(w, bag, MX.cutout + fit.hole, MX.cutout + fit.hole, -MX.plate - 0.01, 1),
    box(w, bag, 15.8, 15.8, -frameH - 1, -MX.plate),
  ]))));
  const pieces = [block];
  const depth = 11, top = CAVITY_ROOF + 1.8;
  [-0.05, 0, 0.05].forEach((d, i) => {
    const cut = [box(w, bag, CAVITY, depth + 1, CAP_Z - 1, CAVITY_ROOF)];
    // One, two or three grooves on top tell the pieces apart.
    for (let k = 0; k <= i; k++) cut.push(box(w, bag, 1, 7, top - 0.6, top + 1, (k - i / 2) * 2.5));
    const bridge = bag.add(box(w, bag, CAVITY + 3, depth, CAP_Z, top).subtract(bag.add(w.Manifold.union(cut))));
    const piece = bag.add(bridge.add(stemPost(w, bag, { ...fit, stem: fit.stem + d })));
    pieces.push(bag.add(piece.translate([(i - 1) * (CAVITY + 7), 20, -frameH - CAP_Z])));
  });
  const solid = bag.add(w.Manifold.union(pieces));
  return { solid, dispose: () => bag.dispose() };
}

