/** The order page: pick a character, see a rough price and email the order. No payment is taken. */
import '@fontsource-variable/fredoka';
import '@fontsource-variable/nunito';
import '../style.css';
import './order.css';
import type { Report } from '../checks.ts';
import { counterOf } from '../critter.ts';
import { h } from '../dom.ts';
import { Engine } from '../engine-client.ts';
import { Snapper, Stage } from '../scene.ts';
import { play, sound } from '../sound.ts';
import { SLOTS, normalizeSpec, type FidgetSpec, type Size, type Slot } from '../spec.ts';
import { DEFAULT_FIT, MX, SWITCHES, forceAt } from '../switch.ts';
import { COSTS, MAX_QUANTITY, ORDER_EMAIL, dollars, isSpecial, mailto, orderEmail, quote } from './quote.ts';
import { FILAMENTS, NAMES, filamentOf } from './colours.ts';
import { OFFERED, restore } from './saved.ts';
import { SETS } from './sets.ts';

const SAVE = 'fidgetorder.v1';
/** Every fidget sold is clicky. */
const CLICKY = SWITCHES.find((k) => k.id === 'blue')!;
const start = restore((() => { try { return JSON.parse(localStorage.getItem(SAVE) ?? 'null'); } catch { return null; } })());
/** Every ordered fidget has the counter: inside if it fits, otherwise in the base. */
const withCounter = (s: unknown): FidgetSpec => ({ ...normalizeSpec(s), counter: 'inside' });
const S = {
  preset: start.preset,
  spec: withCounter(start.spec),
  /** Null while the design is being measured, so an order never carries the size of an earlier design. */
  report: null as Report | null,
  quantity: 1, customer: '', note: '',
};
const save = () => { try { localStorage.setItem(SAVE, JSON.stringify({ preset: S.preset, spec: S.spec })); } catch { /* Private browsing. The page still works. */ } };

// ---------- layout ----------
const stageEl = h('div', { className: 'stage' }), status = h('div', { className: 'status', role: 'status' });
const panel = h('aside', { className: 'panel' }), title = h('div', { className: 'title' });
document.querySelector('#app')!.append(
  h('header', null, h('div', { className: 'brand' }, 'Fidget Baker ', h('span', null, 'orders')), title),
  h('main', null, h('section', { className: 'view' }, stageEl, status, h('div', { className: 'hud' }, h('span', { className: 'tip' }, 'Press the character to hear it. Drag beside it to turn.'))), panel),
);
const stage = new Stage(stageEl), engine = new Engine(), background = new Engine();
// A plain dark stem: the switch colour is not a choice here.
stage.setSwitchColor('#2c3038');

// ---------- modelling ----------
let building = false, dirty = false;
async function rebuild() {
  S.report = null; renderQuote(); save();
  if (building) { dirty = true; return; }
  building = true; status.textContent = 'Sculpting'; status.hidden = false;
  try {
    do {
      dirty = false;
      const r = await engine.run({ kind: 'build', spec: structuredClone(S.spec), fit: DEFAULT_FIT, quality: 'draft', report: true, section: null });
      if (dirty) continue;
      stage.setMeshes(r.meshes, r.ground, true); stage.setColors(S.spec.colors);
      S.report = r.report;
    } while (dirty);
    status.hidden = true;
  } catch (e) {
    console.error(e); status.textContent = 'Could not build that one. Try another character or size.';
  } finally { building = false; }
  renderQuote();
}

// ---------- pressing ----------
let held = false, wasDown = false, demo = 0;
const PUSH = 90;
stage.onPress = (down) => { held = down; };
stage.onFrame = (dt) => {
  demo = Math.max(0, demo - dt);
  const k = CLICKY, weight = S.report?.grams.cap ?? 12, down = held || demo > 0.25, n = 8;
  // Small steps, so fast presses still cross every event.
  for (let i = 0; i < n; i++) {
    const x = stage.travel, spare = (down ? PUSH : 0) + weight - forceAt(k, Math.max(x, 0.001));
    const y = Math.min(MX.travel, Math.max(0, x + Math.max(-130, Math.min(130, spare * 2.4)) * dt / n));
    if (x < k.actuation && y >= k.actuation && !wasDown) { wasDown = true; play('actuate', k, weight); }
    if (x > k.reset && y <= k.reset && wasDown) { wasDown = false; play('reset', k, weight); }
    if (x < 3.8 && y >= 3.8) play('bottom', k, weight);
    if (x > 0.05 && y <= 0.05) play('top', k, weight);
    stage.travel = y;
  }
};
window.addEventListener('keydown', (e) => { if (e.code === 'Space' && !(e.target as HTMLElement).closest('input,textarea,button')) { e.preventDefault(); held = true; } });
window.addEventListener('keyup', (e) => { if (e.code === 'Space') held = false; });
addEventListener('blur', () => { held = false; });

// ---------- choices ----------
const pretty = (s: string) => s[0].toUpperCase() + s.slice(1);
const change = (s: Partial<FidgetSpec>) => { S.spec = withCounter({ ...S.spec, ...s }); void rebuild(); };
/** One pressed button in a group. The group keeps its elements, so focus and scroll stay put. */
function choices<T>(className: string, name: string, options: { value: T; body: any; attrs?: Record<string, any> }[], value: T, pick: (v: T) => void) {
  const buttons = options.map((o) => h('button', { type: 'button', 'aria-pressed': String(o.value === value), ...o.attrs, onclick: () => {
    buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(options[i] === o)));
    pick(o.value);
  } }, o.body));
  return h('div', { className, role: 'group', 'aria-label': name }, buttons);
}

// Pick a part, then tap one of the filaments we stock for it.
let part: Slot = 'main';
const parts = SLOTS.map((k) => h('button', { type: 'button', onclick: () => { part = k; renderColours(); } }));
const spools = NAMES.map((n) => h('button', { type: 'button', title: n, 'aria-label': n, style: `background:${FILAMENTS[n]}`,
  onclick: () => { S.spec.colors[part] = FILAMENTS[n]; stage.setColors(S.spec.colors); save(); renderColours(); renderQuote(); } }));
const colours = h('div', { className: 'colours' }, h('div', { className: 'parts', role: 'group', 'aria-label': 'Part to colour' }, parts), h('div', { className: 'spools', role: 'group', 'aria-label': 'Colour' }, spools));
function renderColours() {
  parts.forEach((b, i) => {
    const k = SLOTS[i], hex = S.spec.colors[k];
    b.setAttribute('aria-pressed', String(k === part));
    b.replaceChildren(h('i', { style: `background:${hex}` }), h('b', null, pretty(k)), h('span', null, filamentOf(hex) ?? ''));
  });
  spools.forEach((b, i) => b.setAttribute('aria-pressed', String(FILAMENTS[NAMES[i]] === S.spec.colors[part])));
}
function renderName() {
  const input = h('input', { value: S.spec.name, maxLength: 40, 'aria-label': 'Name', onchange: () => { S.spec.name = input.value.trim() || pretty(S.spec.species); input.value = S.spec.name; save(); renderQuote(); } });
  title.replaceChildren(input, S.spec.name.toLowerCase().includes(S.spec.species.toLowerCase()) ? '' : h('span', null, `the ${S.spec.species}`));
}

// ---------- quote ----------
const price = h('div', { className: 'price', role: 'status' }), detail = h('p', { className: 'hint' }), included = h('ul', { className: 'included' }), sizePrice = h('p', { className: 'hint', role: 'status' });
const send = h('button', { type: 'submit', className: 'key primary big' }, 'Order by email');
const after = h('div', { hidden: true }), printing = h('span'), edition = h('span');
/** While developing, the button works without an address, so it can be tried. */
const open = !!ORDER_EMAIL || import.meta.env.DEV;
function renderQuote() {
  const r = S.report;
  after.hidden = true;
  send.disabled = !r || !open;
  price.textContent = `About ${dollars(quote(S.spec, S.quantity))}`;
  sizePrice.textContent = `${isSpecial(S.spec) ? `The special edition ${S.spec.species} in ${S.spec.size}` : pretty(S.spec.size)} is about ${dollars(quote(S.spec, 1))} each. Bigger ones take more plastic and printing time, so they cost more.`;
  detail.textContent = `For ${S.quantity === 1 ? 'one' : S.quantity} in ${S.spec.size}, before shipping and tax.${r ? ` This design is ${r.size.map((x) => x.toFixed(0)).join(' × ')} mm.` : ''}`;
  printing.textContent = r ? `This one takes roughly ${Math.max(1, Math.round(r.minutes / 60))} ${Math.round(r.minutes / 60) > 1 ? 'hours' : 'hour'} to print, longer in several colours.` : '';
  edition.textContent = isSpecial(S.spec) ? ` The ${S.spec.species} costs more because it is a special edition.` : '';
  included.replaceChildren(...[
    ...(isSpecial(S.spec) ? [`Special edition ${S.spec.species}`] : []),
    `${S.spec.name}, printed and put together`,
    'A real clicky keyboard switch',
    `Click counter with a phone tag and coin battery, ${counterOf(S.spec) === 'inside' ? 'hidden inside the body' : 'in a small base underneath'}`,
    ...(S.spec.loop ? ['Keyring loop'] : []),
  ].map((t) => h('li', null, t)));
}
function order() {
  if (!S.report || !open) return;
  const m = orderEmail({ spec: S.spec, kind: CLICKY, quantity: S.quantity, customer: S.customer.trim(), note: S.note, price: quote(S.spec, S.quantity), size: S.report.size });
  location.href = mailto(ORDER_EMAIL, m);
  const copy = h('button', { type: 'button', className: 'key small', onclick: async () => {
    try { await navigator.clipboard.writeText(`To: ${ORDER_EMAIL}\r\nSubject: ${m.subject}\r\n\r\n${m.body}`); copy.textContent = 'Copied'; } catch { copy.textContent = 'Could not copy'; }
  } }, 'Copy the order');
  after.replaceChildren(h('p', { className: 'reply', role: 'status' }, 'Your email app should now show the order. It is not placed until you press Send there.'),
    h('p', { className: 'hint' }, `No email app? Copy the order and send it to ${ORDER_EMAIL || 'us'} yourself.`), copy);
  after.hidden = false;
}

function characterPicker() {
  // One group of buttons, so only one is ever pressed, laid out in a row per set.
  const all = choices('sets', 'Character', OFFERED.map((p) => ({ value: p.id, attrs: { title: p.spec.concept, 'data-preset': p.id },
    body: [h('i', { style: `background:${p.spec.colors[p.spec.capColor]}` }), h('span', null, pretty(p.spec.species)), isSpecial(p.spec) ? h('em', null, 'Special edition') : null] })),
    S.preset, (id) => { S.preset = id; change({ ...structuredClone(OFFERED.find((p) => p.id === id)!.spec), size: S.spec.size, loop: S.spec.loop }); renderName(); renderColours(); });
  all.replaceChildren(...SETS.map((s) => h('div', { role: 'group', 'aria-label': s.title ?? 'More characters' }, s.title ? h('h3', null, s.title) : null,
    h('div', { className: 'presets' }, s.ids.map((id) => all.querySelector(`[data-preset="${id}"]`))))));
  return all;
}

function render() {
  const quantity = h('input', { type: 'number', min: 1, max: MAX_QUANTITY, step: 1, value: String(S.quantity), required: true,
    oninput: () => { const n = Math.round(+quantity.value); if (n >= 1 && n <= MAX_QUANTITY) { S.quantity = n; renderQuote(); } } });
  const name = h('input', { type: 'text', required: true, maxLength: 80, autocomplete: 'name', oninput: () => { S.customer = name.value; } });
  const note = h('textarea', { rows: 2, maxLength: 400, oninput: () => { S.note = note.value; } });
  panel.replaceChildren(
    h('section', null, h('h2', null, 'Pick a character'), characterPicker()),
    h('section', null, h('h2', null, 'Hear the click'),
      h('button', { type: 'button', className: 'key', onclick: () => { demo = 0.5; } }, 'Click it'),
      h('p', { className: 'hint' }, 'This is an imitation, so the real one will differ a little. A heavier character sounds deeper.'),
      h('label', { className: 'toggle' }, h('input', { type: 'checkbox', checked: sound.on, onchange: (e: Event) => { sound.on = (e.target as HTMLInputElement).checked; } }), h('span', null, 'Play sounds'))),
    h('section', null, h('h2', null, 'Size and colours'),
      choices<Size>('segmented', 'Size', (['small', 'medium', 'large'] as const).map((v) => ({ value: v, body: pretty(v) })), S.spec.size, (size) => change({ size })),
      sizePrice,
      colours,
      h('p', { className: 'hint' }, 'Not all colours may be available at the time you order. If one is out, we will tell you when we email your quote.'),
      h('label', { className: 'toggle' }, h('input', { type: 'checkbox', checked: S.spec.loop, onchange: (e: Event) => change({ loop: (e.target as HTMLInputElement).checked }) }), h('span', null, 'Keyring loop'))),
    h('section', { className: 'worth' }, h('h2', null, 'Why it is worth it'),
      h('p', null, 'Press the character down. It pushes back a little, then gives way with a sharp click, and springs up ready for the next one. It is the kind of click people love in a mechanical keyboard, in a little character that sits on your desk.'),
      h('h3', null, 'Play with friends'),
      h('p', null, 'Your fidget works with Fidget Club, our free web app. Open it on your phone, let it learn the sound of your fidget, and it counts your clicks as you go. Join a club with friends or classmates and climb the leaderboard together.'),
      h('ul', { className: 'included' }, [
        'See your clicks for this session and your total so far',
        'Compete with everyone in your club to see who fidgets most',
        'Add more than one fidget, each with its own name, character and count',
        'Nothing to install. You sign in with a Google account',
        'No audio is recorded or sent. Only a small profile of how your fidget sounds is saved',
      ].map((t) => h('li', null, t))),
      h('p', null, h('a', { href: '/play/', target: '_blank', rel: 'noreferrer' }, 'See Fidget Club')),
      h('h3', null, 'It remembers every click'),
      h('p', null, 'A tiny circuit inside is designed to count each press and keep the lifetime total, even when your phone is away. Tap it with your phone to see your number, with no charging. Adding those clicks to your club with a tap is planned.'),
      h('h3', null, 'A real switch, not a toy button'),
      h('p', null, 'Inside is a full-size mechanical keyboard switch. You feel the click as well as hear it, and the head or shell sinks about 4 mm under your finger.'),
      h('h3', null, 'It is yours'),
      h('p', null, 'You pick the character, name, size and colours, and we make that one for you. ', printing),
      h('h3', null, 'Where the money goes'),
      h('p', null, `The biggest costs are the counter circuit and about ${Math.round(COSTS.workHours * 60)} minutes of work by hand on each one: printing, fitting the switch, wiring the counter and testing it. The rest is the plastic, the switch, the battery and the packaging.`, edition)),
    h('section', null, h('h2', null, 'Your rough price'), price, detail, included,
      h('form', { onsubmit: (e: Event) => { e.preventDefault(); order(); } },
        h('label', { className: 'field' }, 'How many?', quantity), h('label', { className: 'field' }, 'Your name', name), h('label', { className: 'field' }, 'Anything else? (optional)', note), send),
      h('p', { className: open ? 'hint' : 'reply' }, open ? 'You pay nothing now. The button writes an email for you to send, and we reply with the actual quote.' : 'Ordering is not open yet.'), after,
      h('p', { className: 'safety' }, 'Contains small parts and a coin battery, which is dangerous if swallowed. Not for children under 3 or anyone who still puts toys in their mouth.')),
  );
}

render(); renderName(); renderColours();
void rebuild();
(async () => {
  const snapper = new Snapper();
  for (const p of OFFERED) {
    const r = await background.run({ kind: 'build', spec: p.spec, fit: DEFAULT_FIT, quality: 'thumb', report: false, section: null });
    // Swap the picture in place, so nothing the customer is doing gets interrupted.
    panel.querySelector(`[data-preset="${p.id}"] i`)?.replaceWith(h('img', { src: snapper.shoot(r.meshes, p.spec.colors, 160), alt: '' }));
  }
})().catch((e) => console.warn('Character pictures failed', e));
