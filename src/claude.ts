/** Turns a photo or a sentence into a design spec with Claude. Runs on the local server, or in the browser with the user's own key. */
import Anthropic from '@anthropic-ai/sdk';
import { normalizeSpec, specJsonSchema, type FidgetSpec } from './spec.ts';

export const MODEL = 'claude-opus-5-6';

const SYSTEM = `You design small 3D-printed fidget toys for children. Each toy is a cute, chunky animal with a real mechanical keyboard switch hidden inside. It prints as two parts: a body that holds the switch, and a button that sits on the switch stem. Pressing the button clicks the switch.

You describe a design by filling in a parametric spec. A modelling engine turns that spec into solid geometry, carves the switch socket and keeps the button's travel clear, so you never need to think about the socket.

How the spec maps to the toy:
- press "head": a sitting animal whose whole head is the button. Right for most animals and stuffed toys.
- press "back": a low, wide animal whose shell or back is the button, with a fixed head at the front. Right for turtles, beetles, hedgehogs, and animals known for their back.
- There are only four colours: main, light, accent and dark. dark is also used for eyes and mouths, accent for cheeks, inner ears, beaks, horns and manes, light for bellies and muzzles. Pick them so the animal is recognisable and the eyes contrast with the head.
- Use extras for a feature that makes this particular animal recognisable and that no other field covers. Keep them short and thick, because thin parts snap. Do not use extras to repeat something a field already does.

When you are given a photo, capture what makes that animal or toy itself: its real colours, the proportions of head to body, ear shape and position, eye size and spacing, markings, and one or two distinctive quirks. Simplify and exaggerate the way a good plush designer would. If the photo has several subjects, pick the main one. If a person is in the photo, ignore them. If there is no animal or toy, design a friendly animal inspired by the colours and say so in the reply.

When you are given a current design and a change request, change what was asked for and keep everything else as it is, including the name. The rendered picture shows how the current design really looks, so use it to judge the size of the change. If something cannot be done with this spec, get as close as you can and say what you could not do.

In reply, talk to a parent and child in one to three short plain sentences: what you made or changed, and anything you could not do. Do not list field names.`;

const SCHEMA = {
  type: 'object',
  properties: { reply: { type: 'string', description: 'One to three short sentences for the parent and child' }, design: specJsonSchema() },
  required: ['reply', 'design'],
  additionalProperties: false,
};

export interface Body { photo?: string; render?: string; current?: FidgetSpec; request?: string; earlier?: string[] }

function image(dataUrl: unknown): Anthropic.Beta.BetaImageBlockParam | null {
  const m = typeof dataUrl === 'string' && /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  return m ? { type: 'image', source: { type: 'base64', media_type: m[1] as 'image/png', data: m[2] } } : null;
}

export class UserError extends Error {}

export async function design(client: Anthropic, body: Body): Promise<{ reply: string; design: FidgetSpec }> {
  const content: Anthropic.Beta.BetaContentBlockParam[] = [];
  const text = (t: string) => content.push({ type: 'text', text: t });
  const photo = image(body.photo), render = image(body.render);
  if (photo) { text('Photo of the animal or toy to base the design on:'); content.push(photo); }
  if (body.current) {
    text(`Current design:\n${JSON.stringify(normalizeSpec(body.current))}`);
    if (render) { text('How the current design looks:'); content.push(render); }
  }
  const earlier = (Array.isArray(body.earlier) ? body.earlier : []).filter((x) => typeof x === 'string').slice(-12);
  if (earlier.length) text(`Earlier requests, already applied, oldest first:\n${earlier.map((x) => `- ${x.slice(0, 500)}`).join('\n')}`);
  const ask = typeof body.request === 'string' ? body.request.trim().slice(0, 2000) : '';
  if (!photo && !ask) throw new UserError('Add a photo or say what you would like.');
  text(ask ? `Request: ${ask}` : 'Design a fidget based on this photo.');

  for (let attempt = 0; ; attempt++) {
    const msg = await client.beta.messages.stream({
      model: MODEL,
      max_tokens: 32000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      thinking: { type: 'adaptive' },
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMA } },
      system: SYSTEM,
      messages: [{ role: 'user', content }],
    }).finalMessage();
    const stop = msg.stop_reason as string;
    if (stop === 'schema_enforcement_failed' && attempt === 0) continue;
    if (stop === 'refusal') throw new UserError('Claude declined that request. Try a different photo or wording.');
    if (stop !== 'end_turn') throw new UserError('Claude did not finish the design. Try again.');
    const last = msg.content.filter((b) => b.type === 'text').at(-1);
    const out = JSON.parse(last?.text ?? 'null');
    if (!out?.design) throw new UserError('Claude did not return a design. Try again.');
    return { reply: String(out.reply ?? ''), design: normalizeSpec(out.design) };
  }
}

/** An HTTP status and a plain sentence for whatever went wrong. */
export function explain(e: unknown): [number, string] {
  if (e instanceof UserError) return [422, e.message];
  if (e instanceof SyntaxError) return [502, 'The design came back garbled. Try again.'];
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) return [401, 'Claude did not accept the sign-in. Check your key or sign in again.'];
  if (e instanceof Anthropic.RateLimitError) return [429, 'Claude is busy or your rate limit is used up. Wait a minute and try again.'];
  if (e instanceof Anthropic.BadRequestError) return [400, `Claude could not use that request: ${e.message}`];
  if (e instanceof Anthropic.APIConnectionError) return [503, 'Could not reach Claude. Check your internet connection.'];
  if (e instanceof Anthropic.APIError) return [502, `Claude had a problem (${e.status ?? 'unknown'}). Try again.`];
  return [500, e instanceof Error ? e.message : 'Something went wrong.'];
}

/** A client for a key typed into the page. Requests go straight from the browser to Anthropic. */
export const keyClient = (apiKey: string, options: { fetch?: typeof fetch } = {}) =>
  new Anthropic({ ...options, apiKey, baseURL: 'https://api.anthropic.com', dangerouslyAllowBrowser: true });

/** Looking up a model is free and proves the key works. Throws a plain sentence if it does not. */
export async function checkKey(client: Anthropic): Promise<void> {
  try { await client.models.retrieve(MODEL, {}, { maxRetries: 0, timeout: 15_000 }); } catch (e) {
    if (e instanceof Anthropic.NotFoundError) throw new Error(`That key works, but it cannot use ${MODEL}, which this app needs.`);
    if (e instanceof Anthropic.AuthenticationError) throw new Error('Claude did not accept that key. Check that you copied all of it.');
    throw new Error(explain(e)[1]);
  }
}
