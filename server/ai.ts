/** Local API: lets the page use Claude with credentials that stay on this computer. */
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
import Anthropic from '@anthropic-ai/sdk';
import { MODEL, UserError, design, explain, type Body } from '../src/claude.ts';

const LIMIT = 12 * 1024 * 1024;
async function readJson(req: IncomingMessage): Promise<Body> {
  // Requiring JSON makes browsers block other websites from spending your credits.
  if (!req.headers['content-type']?.startsWith('application/json')) throw new UserError('Expected JSON.');
  const parts: Buffer[] = [];
  let size = 0;
  for await (const c of req) { size += c.length; if (size > LIMIT) throw new UserError('That picture is too large.'); parts.push(c); }
  return JSON.parse(Buffer.concat(parts).toString('utf8'));
}

export function aiPlugin(): Plugin {
  let status: { at: number; ready: boolean } | null = null;
  const handler = async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const path = req.url?.split('?')[0];
    if (path !== '/api/status' && path !== '/api/design') return next();
    const send = (code: number, data: unknown) => { res.statusCode = code; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(data)); };
    try {
      if (path === '/api/status') {
        if (!status || Date.now() - status.at > (status.ready ? 600_000 : 5_000)) {
          // Looking up a model is free and proves the credentials work.
          const ready = await Promise.resolve().then(() => new Anthropic({ maxRetries: 0, timeout: 8000 }).models.retrieve(MODEL)).then(() => true, () => false);
          status = { at: Date.now(), ready };
        }
        return send(200, { ready: status.ready });
      }
      if (req.method !== 'POST') return send(405, { error: 'Use POST.' });
      send(200, await design(new Anthropic(), await readJson(req)));
    } catch (e) {
      const [code, error] = explain(e);
      if (code >= 500) console.error('[design]', e);
      send(code, { error });
    }
  };
  return {
    name: 'fidget-ai',
    configureServer: (s) => { s.middlewares.use(handler); },
    configurePreviewServer: (s) => { s.middlewares.use(handler); },
  };
}
