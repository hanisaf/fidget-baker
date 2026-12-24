import Module from 'manifold-3d';
export async function wasm() { const w = await Module(); w.setup(); return w; }
