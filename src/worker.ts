import Module, { type ManifoldToplevel } from 'manifold-3d';
import wasmUrl from 'manifold-3d/manifold.wasm?url';
import { buildFitTest, buildSolids, toMeshes, type MeshData, type Quality, type Solids } from './engine.ts';
import { inspect, type Report } from './checks.ts';
import { stl, stlZip, threeMf } from './export.ts';
import type { FidgetSpec } from './spec.ts';
import type { Fit } from './switch.ts';

export type Request =
  | { kind: 'build'; spec: FidgetSpec; fit: Fit; quality: Quality; report: boolean; section: number | null }
  | { kind: 'section'; section: number | null }
  | { kind: 'export'; spec: FidgetSpec; fit: Fit; format: '3mf' | 'stl' | 'fit' };
export interface BuildResult { meshes: MeshData[]; report: Report | null; ground: number }

const ready: Promise<ManifoldToplevel> = Module({ locateFile: () => wasmUrl }).then((w) => { w.setup(); return w; });
let last: Solids | null = null;

async function handle(r: Request): Promise<BuildResult | Uint8Array> {
  const w = await ready;
  if (r.kind === 'build') {
    const s = buildSolids(w, r.spec, r.fit, r.quality);
    last?.dispose();
    last = s;
    return { meshes: toMeshes(s, r.section), report: r.report ? inspect(w, s) : null, ground: s.ground };
  }
  if (r.kind === 'section') {
    if (!last) throw new Error('Nothing built yet');
    return { meshes: toMeshes(last, r.section), report: null, ground: last.ground };
  }
  const test = () => { const t = buildFitTest(w, r.fit); const b = stl(t.solid, -6); t.dispose(); return b; };
  if (r.format === 'fit') return test();
  const s = buildSolids(w, r.spec, r.fit, 'fine');
  try {
    // Never hand over a file that fails a check at print quality.
    const bad = inspect(w, s).checks.filter((c) => c.level === 'fail');
    if (bad.length) throw new Error(`${bad.map((c) => `${c.title}: ${c.value}`).join('. ')}. Fix this in the design first.`);
    return r.format === '3mf' ? threeMf(s, r.spec) : stlZip(s, r.spec, test());
  } finally { s.dispose(); }
}

self.onmessage = async (e: MessageEvent<{ id: number; req: Request }>) => {
  const { id, req } = e.data;
  try {
    const result = await handle(req);
    const transfer = result instanceof Uint8Array ? [result.buffer] : result.meshes.flatMap((m) => [m.positions.buffer, m.normals.buffer, m.indices.buffer]);
    self.postMessage({ id, result }, { transfer: transfer as Transferable[] });
  } catch (err) {
    self.postMessage({ id, error: err instanceof Error ? err.message : String(err) });
  }
};
