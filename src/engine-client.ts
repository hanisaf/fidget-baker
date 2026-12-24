import type { BuildResult, Request } from './worker.ts';

export class Engine {
  private w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  private n = 0;
  private waiting = new Map<number, { ok: (v: any) => void; no: (e: Error) => void }>();
  constructor() {
    this.w.onmessage = (e) => {
      const p = this.waiting.get(e.data.id);
      this.waiting.delete(e.data.id);
      if (e.data.error !== undefined) p?.no(new Error(e.data.error)); else p?.ok(e.data.result);
    };
    this.w.onerror = (e) => {
      for (const p of this.waiting.values()) p.no(new Error(e.message || 'The modelling engine stopped. Reload the page.'));
      this.waiting.clear();
    };
  }
  run(req: Extract<Request, { kind: 'export' }>): Promise<Uint8Array<ArrayBuffer>>;
  run(req: Exclude<Request, { kind: 'export' }>): Promise<BuildResult>;
  run(req: Request): Promise<any> {
    const id = ++this.n;
    return new Promise((ok, no) => { this.waiting.set(id, { ok, no }); this.w.postMessage({ id, req }); });
  }
}
