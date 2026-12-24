/** Small vector helpers and the signed distance functions the animals are sculpted from. */
export type V3 = [number, number, number];
export const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
export const norm = (a: V3): V3 => { const l = len(a); return l < 1e-9 ? [0, 0, 1] : mul(a, 1 / l); };
export const lerp = (a: V3, b: V3, t: number): V3 => add(a, mul(sub(b, a), t));

/** Orthonormal axes [u, v, n]: n as given, v as close to `up` as possible. */
export function frame(n: V3, up: V3 = [0, 0, 1]): [V3, V3, V3] {
  let u = cross(up, n);
  if (len(u) < 1e-3) u = cross([0, 1, 0], n);
  u = norm(u);
  return [u, cross(n, u), n];
}

export type Prim =
  /** Superellipsoid. n = 2 is an ellipsoid, higher is squarer. axes are its local x, y, z. */
  | { k: 'ell'; c: V3; r: V3; n: number; axes?: [V3, V3, V3] }
  /** Two spheres and the cone between them, optionally squashed along one axis. */
  | { k: 'cone'; a: V3; b: V3; ra: number; rb: number; flat?: { n: V3; s: number } }
  /** Flat triangle with rounded edges, 2r thick. */
  | { k: 'tri'; a: V3; b: V3; c: V3; r: number }
  /** Rounded box. h is the half size including the rounding. */
  | { k: 'box'; c: V3; h: V3; r: number };

export type Sdf = (x: number, y: number, z: number) => number;
export interface Compiled { f: Sdf; c: V3; R: number; k: number }

export function compile(p: Prim, k = 0): Compiled {
  if (p.k === 'ell') {
    const { c, r, n } = p;
    const [u, v, w] = p.axes ?? [[1, 0, 0], [0, 1, 0], [0, 0, 1]] as [V3, V3, V3];
    const rmin = Math.min(...r);
    const f: Sdf = (x, y, z) => {
      const dx = x - c[0], dy = y - c[1], dz = z - c[2];
      const a = Math.abs(dx * u[0] + dy * u[1] + dz * u[2]) / r[0];
      const b = Math.abs(dx * v[0] + dy * v[1] + dz * v[2]) / r[1];
      const d = Math.abs(dx * w[0] + dy * w[1] + dz * w[2]) / r[2];
      if (n === 2) {
        const k0 = Math.sqrt(a * a + b * b + d * d);
        if (k0 < 1e-6) return -rmin;
        const g = Math.hypot(a / r[0], b / r[1], d / r[2]);
        return (k0 - 1) * k0 / g;
      }
      const an = a ** (n - 1), bn = b ** (n - 1), dn = d ** (n - 1);
      const s = an * a + bn * b + dn * d;
      if (s < 1e-9) return -rmin;
      const k0 = s ** (1 / n);
      const g = Math.hypot(an / r[0], bn / r[1], dn / r[2]) * k0 / s;
      return (k0 - 1) / g;
    };
    return { f, c, R: Math.max(...r) * (n > 2 ? 3 ** (0.5 - 1 / n) : 1), k };
  }
  if (p.k === 'box') {
    const { c, h, r } = p;
    const f: Sdf = (x, y, z) => {
      const a = Math.abs(x - c[0]) - h[0] + r, b = Math.abs(y - c[1]) - h[1] + r, d = Math.abs(z - c[2]) - h[2] + r;
      return Math.hypot(Math.max(a, 0), Math.max(b, 0), Math.max(d, 0)) + Math.min(Math.max(a, b, d), 0) - r;
    };
    return { f, c, R: len(h), k };
  }
  if (p.k === 'tri') {
    const { a, b, c, r } = p;
    const n = norm(cross(sub(b, a), sub(c, a)));
    const edges = ([[a, b], [b, c], [c, a]] as const).map(([o, e]) => { const d = sub(e, o); return { o, d, l: dot(d, d), inward: cross(n, d) }; });
    const f: Sdf = (x, y, z) => {
      const q: V3 = [x, y, z];
      let inside = true, best = Infinity;
      for (const { o, d, l, inward } of edges) {
        const v = sub(q, o);
        if (dot(v, inward) < 0) inside = false;
        const t = Math.min(1, Math.max(0, dot(v, d) / l));
        best = Math.min(best, len(sub(v, mul(d, t))));
      }
      return (inside ? Math.abs(dot(sub(q, a), n)) : best) - r;
    };
    const m = mul(add(add(a, b), c), 1 / 3);
    return { f, c: m, R: Math.max(len(sub(a, m)), len(sub(b, m)), len(sub(c, m))) + r, k };
  }
  const { a, b, ra, rb, flat } = p;
  const ba = sub(b, a);
  const l2 = dot(ba, ba), rr = ra - rb, a2 = l2 - rr * rr;
  const mid = mul(add(a, b), 0.5);
  const R = Math.sqrt(l2) / 2 + Math.max(ra, rb);
  let f: Sdf;
  if (a2 <= 1e-6) {
    const c = ra >= rb ? a : b, r = Math.max(ra, rb);
    f = (x, y, z) => Math.hypot(x - c[0], y - c[1], z - c[2]) - r;
  } else {
    const il2 = 1 / l2;
    f = (px, py, pz) => {
      const x = px - a[0], y = py - a[1], z = pz - a[2];
      const yy = x * ba[0] + y * ba[1] + z * ba[2];
      const zz = yy - l2;
      const qx = x * l2 - ba[0] * yy, qy = y * l2 - ba[1] * yy, qz = z * l2 - ba[2] * yy;
      const x2 = qx * qx + qy * qy + qz * qz;
      const y2 = yy * yy * l2, z2 = zz * zz * l2;
      const kk = Math.sign(rr) * rr * rr * x2;
      if (Math.sign(zz) * a2 * z2 > kk) return Math.sqrt(x2 + z2) * il2 - rb;
      if (Math.sign(yy) * a2 * y2 < kk) return Math.sqrt(x2 + y2) * il2 - ra;
      return (Math.sqrt(x2 * a2 * il2) + yy * rr) * il2 - ra;
    };
  }
  if (flat) {
    const { n, s } = flat, g = f, e = 1 / s - 1;
    f = (x, y, z) => {
      const t = ((x - a[0]) * n[0] + (y - a[1]) * n[1] + (z - a[2]) * n[2]) * e;
      return g(x + n[0] * t, y + n[1] * t, z + n[2] * t) * s;
    };
  }
  return { f, c: mid, R, k };
}

const FAR = 1e3;
/** Smooth union, skipping parts whose bounding sphere cannot matter. */
export function blend(parts: Compiled[]): Sdf {
  return (x, y, z) => {
    let d = FAR;
    for (const p of parts) {
      const lo = Math.hypot(x - p.c[0], y - p.c[1], z - p.c[2]) - p.R;
      if (lo > d + p.k) continue;
      const e = d === FAR && lo > 12 ? lo : p.f(x, y, z);
      const h = p.k > 0 ? Math.max(p.k - Math.abs(d - e), 0) / p.k : 0;
      d = Math.min(d, e) - h * h * p.k * 0.25;
    }
    return d;
  };
}

/** March a ray until it touches the surface. Null if it misses. */
export function march(f: Sdf, o: V3, dir: V3, max = 140): V3 | null {
  let t = 0;
  for (let i = 0; i < 260 && t < max; i++) {
    const p = add(o, mul(dir, t));
    const d = f(p[0], p[1], p[2]);
    if (d < 0.02) return p;
    t += Math.max(0.02, d * 0.7);
  }
  return null;
}
export function gradient(f: Sdf, p: V3, e = 0.15): V3 {
  const [x, y, z] = p;
  return norm([f(x + e, y, z) - f(x - e, y, z), f(x, y + e, z) - f(x, y - e, z), f(x, y, z + e) - f(x, y, z - e)]);
}
