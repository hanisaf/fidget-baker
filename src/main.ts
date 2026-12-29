import '@fontsource-variable/fredoka';
import '@fontsource-variable/nunito';
import './style.css';
import { h, svg } from './dom.ts';
import { Engine } from './engine-client.ts';
import type { Check, Report } from './checks.ts';
import { slug } from './export.ts';
import { designFromPalette, paletteFromPixels, reviseOffline } from './offline.ts';
import { counterOf, fitsInside } from './critter.ts';
import { PRESETS } from './presets.ts';
import { Snapper, Stage, type View } from './scene.ts';
import { play, sound } from './sound.ts';
import { GROUPS, SLOTS, getPath, normalizeSpec, setPath, type Field, type FidgetSpec, type Size, type Slot } from './spec.ts';
import { DEFAULT_FIT, MX, SWITCHES, forceAt, type Fit, type SwitchKind } from './switch.ts';
import type { BuildResult } from './worker.ts';

type Step = 'design' | 'bench' | 'print';
interface Version { spec: FidgetSpec; label: string; thumb: string }

const SAVE = 'fidgetmaker.v1';
/** Only written when the user asks to be remembered. Kept apart from the design, so it can never be saved or exported with one. */
const KEY = 'fidgetmaker.key';
const saved = (() => { try { return JSON.parse(localStorage.getItem(SAVE) ?? 'null'); } catch { return null; } })();
const S = {
  step: 'design' as Step,
  spec: normalizeSpec(saved?.spec ?? PRESETS[0].spec),
  versions: [] as Version[],
  current: 0,
  fit: { hole: num(saved?.fit?.hole, -0.1, 0.4, DEFAULT_FIT.hole), stem: num(saved?.fit?.stem, -0.05, 0.4, DEFAULT_FIT.stem) } as Fit,
  kind: SWITCHES.find((k) => k.id === saved?.kind) ?? SWITCHES[0],
  report: null as Report | null,
  requests: [] as string[],
  photo: null as string | null,
  photoNote: '',
  ask: '',
  reply: S0(),
  /** Can the local server reach Claude? Null while finding out. */
  server: null as boolean | null,
  /** The user's own API key, used in preference to the server. */
  key: readKey(),
  keyDraft: '',
  keyRemember: false,
  keyError: '',
  keyBusy: false,
  busy: '' as string,
  open: new Set<string>(),
  view: 'whole' as View,
  section: null as number | null,
  thin: false,
  push: 90,
  presses: 0,
  animal: 'cat',
};
function readKey() { try { return localStorage.getItem(KEY) ?? ''; } catch { return ''; } }
const connected = () => !!S.key || !!S.server;
function S0() { return { text: '', error: false }; }
function num(v: unknown, lo: number, hi: number, d: number) { return typeof v === 'number' && v >= lo && v <= hi ? v : d; }
const save = () => localStorage.setItem(SAVE, JSON.stringify({ spec: S.spec, fit: S.fit, kind: S.kind.id }));

const engine = new Engine();
const background = new Engine();
const snapper = new Snapper();
const presetThumbs = new Map<string, string>();

// ---------- layout ----------
const stageEl = h('div', { className: 'stage' });
const panel = h('aside', { className: 'panel' });
const hud = h('div', { className: 'hud' });
const steps = h('nav', { className: 'steps', 'aria-label': 'Steps' });
const title = h('div', { className: 'title' });
const status = h('div', { className: 'status', role: 'status' });
const strip = h('div', { className: 'versions' });
document.querySelector('#app')!.append(
  h('header', null, h('div', { className: 'brand' }, 'Fidget Baker'), steps, title),
  h('main', null, h('section', { className: 'view' }, stageEl, status, hud, strip), panel),
);
const stage = new Stage(stageEl);

// ---------- modelling ----------
let building = false, dirty = false, wantCommit: string | null = null;
let lastMeshes: BuildResult['meshes'] = [];
/** Rebuild with whatever the spec is now. Calls made while busy collapse into one. */
async function rebuild(commit: string | null = null) {
  wantCommit = commit ?? wantCommit;
  if (building) { dirty = true; return; }
  building = true;
  status.textContent = 'Sculpting';
  status.hidden = false;
  try {
    do {
      dirty = false;
      const spec = structuredClone(S.spec), label = wantCommit;
      const r = await engine.run({ kind: 'build', spec, fit: { ...S.fit }, quality: 'draft', report: true, section: null });
      stage.setMeshes(r.meshes, r.ground, true);
      stage.setColors(S.spec.colors);
      lastMeshes = r.meshes;
      S.report = r.report;
      showSize();
      stage.setThin(r.report?.thinSpots ?? [], S.thin);
      if (label && !dirty) { wantCommit = null; commitVersion(spec, label); }
    } while (dirty);
    if (S.section !== null) await cut();
    status.hidden = true;
    if (S.step !== 'design') render();
  } catch (e) {
    status.textContent = `Could not build that design. ${(e as Error).message}`;
  } finally { building = false; }
  save();
}
let cutting = false, cutAgain = false;
async function cut() {
  if (cutting) { cutAgain = true; return; }
  cutting = true;
  do {
    cutAgain = false;
    const r = await engine.run({ kind: 'section', section: S.section });
    stage.setMeshes(r.meshes, r.ground, false);
  } while (cutAgain);
  cutting = false;
}
function commitVersion(spec: FidgetSpec, label: string) {
  S.versions.push({ spec, label, thumb: snapper.shoot(lastMeshes, spec.colors, 128) });
  if (S.versions.length > 30) S.versions.shift();
  S.current = S.versions.length - 1;
  renderStrip();
}
function setSpec(spec: FidgetSpec, label: string) { S.spec = normalizeSpec(spec); void rebuild(label); renderTitle(); }

// ---------- press simulation ----------
let held = false, wasDown = false, auto = false, clock = 0;
const buttonGrams = () => S.report?.grams.cap ?? 12;
function press(down: boolean) { if (S.view === 'whole') held = down; }
stage.onPress = press;
stage.onFrame = (dt) => {
  if (auto) { clock += dt; held = clock % 0.55 < 0.24; }
  // Small steps, so fast presses still cross every event.
  const n = 8;
  for (let i = 0; i < n; i++) {
    const x = stage.travel, force = forceAt(S.kind, Math.max(x, 0.001));
    const spare = held ? S.push + buttonGrams() - force : buttonGrams() - force;
    const v = Math.max(-130, Math.min(130, spare * 2.4));
    const y = Math.min(MX.travel, Math.max(0, x + v * dt / n));
    if (x < S.kind.actuation && y >= S.kind.actuation && !wasDown) { wasDown = true; S.presses++; play('actuate', S.kind, buttonGrams()); if (navigator.userActivation?.hasBeenActive) navigator.vibrate?.(S.kind.click ? 12 : 6); }
    if (x > S.kind.reset && y <= S.kind.reset && wasDown) { wasDown = false; play('reset', S.kind, buttonGrams()); }
    if (x < 3.8 && y >= 3.8) play('bottom', S.kind, buttonGrams());
    if (x > 0.05 && y <= 0.05) play('top', S.kind, buttonGrams());
    stage.travel = y;
  }
  updateCurve();
};
window.addEventListener('keydown', (e) => { if (e.code === 'Space' && !e.repeat && !(e.target as HTMLElement).closest('input,textarea,select,button,summary')) { e.preventDefault(); press(true); } });
window.addEventListener('keyup', (e) => { if (e.code === 'Space') press(false); });
addEventListener('blur', () => press(false));

// ---------- small controls ----------
const button = (label: string, onclick: () => void, cls = '', attrs: Record<string, any> = {}) => h('button', { type: 'button', className: `key ${cls}`, onclick, ...attrs }, label);
function slider(label: string, value: number, min: number, max: number, step: number, show: (v: number) => string, oninput: (v: number) => void, onchange?: (v: number) => void) {
  const out = h('output', null, show(value));
  const input = h('input', { type: 'range', min, max, step, 'aria-label': label });
  input.value = String(value);
  input.addEventListener('input', () => { out.textContent = show(+input.value); oninput(+input.value); });
  if (onchange) input.addEventListener('change', () => onchange(+input.value));
  return h('label', { className: 'slider' }, h('span', null, label), out, input);
}
function toggle(label: string, on: boolean, fn: (v: boolean) => void) {
  return h('label', { className: 'toggle' }, h('input', { type: 'checkbox', checked: on, onchange: (e: Event) => fn((e.target as HTMLInputElement).checked) }), h('span', null, label));
}
function segmented<T extends string>(name: string, options: [T, string][], value: T, fn: (v: T) => void) {
  return h('div', { className: 'segmented', role: 'group', 'aria-label': name }, options.map(([v, l]) => h('button', { type: 'button', 'aria-pressed': String(v === value), onclick: () => fn(v) }, l)));
}
const pretty = (s: string) => ({ main: 'Main colour', light: 'Light colour', accent: 'Accent colour', dark: 'Dark colour' } as Record<string, string>)[s] ?? s[0].toUpperCase() + s.slice(1);

function fieldControl(f: Field): HTMLElement | null {
  if (f.kind === 'num' && f.when && f.when !== S.spec.press) return null;
  const v = getPath(S.spec, f.path);
  const put = (x: unknown) => { const s = structuredClone(S.spec); setPath(s, f.path, x); S.spec = normalizeSpec(s); };
  if (f.kind === 'num') {
    const unit = f.hint.startsWith('degrees') ? '°' : '';
    return slider(f.label, v as number, f.min, f.max, f.step, (x) => `${+x.toFixed(2)}${unit}`, (x) => { put(x); void rebuild(); }, (x) => { put(x); void rebuild(f.label); });
  }
  if (f.kind === 'bool') return toggle(f.label, v as boolean, (x) => { put(x); void rebuild(f.label); });
  const sel = h('select', { onchange: () => { put(sel.value); void rebuild(f.label); if (f.path === 'press') render(); } }, f.options.map((o) => h('option', { value: o, selected: o === v }, pretty(o))));
  return h('label', { className: 'select' }, h('span', null, f.label), sel);
}

const dims = h('p', { className: 'hint' });
function showSize() { if (S.report) dims.textContent = `${S.report.size.map((x) => x.toFixed(0)).join(' × ')} mm, about ${(S.report.grams.cap + S.report.grams.base + S.report.grams.cup).toFixed(0)} g. Small is the tightest fit around the switch, and each step up is 15% bigger.`; }
const COUNTER_HINT = {
  none: 'Adds room for an NFC tag, a board and a battery.',
  base: 'A screw-on base for a 25 mm coin tag, a 32 mm board and a battery. It fits every animal.',
  inside: 'In the body, for a 25 mm coin tag, a 26 mm board and a battery. The underside of the animal is the lid.',
  small: 'This only fits inside at Large size, so the base is used for now.',
  low: 'This animal is too low to fit it inside, so it uses the base.',
};
function sizeSection() {
  showSize();
  return h('section', null, h('h2', null, 'Size'),
    segmented<Size>('Size', [['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']], S.spec.size, (v) => { if (v !== S.spec.size) { setSpec({ ...S.spec, size: v }, `${pretty(v)} size`); render(); } }), dims,
    toggle('Keyring loop', S.spec.loop, (v) => { setSpec({ ...S.spec, loop: v }, v ? 'Keyring loop' : 'No loop'); render(); }),
    h('h2', null, 'Click counter'),
    segmented<FidgetSpec['counter']>('Click counter', [['none', 'Off'], ['base', 'Base'], ['inside', 'Inside']], S.spec.counter, (v) => { if (v !== S.spec.counter) { setSpec({ ...S.spec, counter: v }, v === 'none' ? 'No counter' : v === 'base' ? 'Counter base' : 'Counter inside'); render(); } }),
    h('p', { className: 'hint' }, COUNTER_HINT[S.spec.counter === 'inside' && !fitsInside(S.spec) ? (fitsInside({ ...S.spec, size: 'large' }) ? 'small' : 'low') : S.spec.counter]));
}

// ---------- design ----------
async function loadPhoto(file: File | undefined) {
  if (!file) return;
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 1024 / Math.max(bmp.width, bmp.height));
    const c = h('canvas', { width: Math.max(1, Math.round(bmp.width * k)), height: Math.max(1, Math.round(bmp.height * k)) });
    const g = c.getContext('2d')!;
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(bmp, 0, 0, c.width, c.height);
    // Redrawing also drops the location and camera data stored in the file.
    S.photo = c.toDataURL('image/jpeg', 0.88);
    S.reply = S0();
  } catch { S.reply = { text: 'That file could not be read as a picture. Try a JPG, PNG or WebP.', error: true }; }
  render();
}
async function pixels(url: string) {
  const img = new Image(); img.src = url; await img.decode();
  const k = 150 / Math.max(img.width, img.height), w = Math.max(8, Math.round(img.width * k)), ht = Math.max(8, Math.round(img.height * k));
  const g = h('canvas', { width: w, height: ht }).getContext('2d', { willReadFrequently: true })!;
  g.drawImage(img, 0, 0, w, ht);
  return paletteFromPixels(g.getImageData(0, 0, w, ht).data, w, ht);
}
async function colourMatch() {
  if (!S.photo) return;
  const { colors } = await pixels(S.photo);
  S.requests = [];
  S.reply = { text: 'Started from the closest animal in your photo’s colours. Adjust the shape below.', error: false };
  setSpec({ ...designFromPalette(S.animal, colors), size: S.spec.size, counter: S.spec.counter }, 'Photo colours');
  render();
}
async function askClaude(body: Record<string, unknown>, busy: string): Promise<{ reply: string; design: FidgetSpec }> {
  S.busy = busy; S.reply = S0(); render();
  try {
    if (S.key) {
      const { design, explain, keyClient } = await import('./claude.ts');
      try { return await design(keyClient(S.key), body); } catch (e) { throw new Error(explain(e)[1]); }
    }
    const r = await fetch('/api/design', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const data = await r.json().catch(() => ({ error: 'The design service is not running. Start the app with npm start.' }));
    if (!r.ok) throw new Error(data.error ?? 'Something went wrong. Try again.');
    return data;
  } finally { S.busy = ''; }
}
async function designPhoto() {
  try {
    const r = await askClaude({ photo: S.photo, request: S.photoNote }, 'Looking at your photo and sketching a design. This can take a minute.');
    S.requests = S.photoNote ? [S.photoNote] : [];
    S.reply = { text: r.reply, error: false };
    setSpec({ ...r.design, size: S.spec.size, counter: S.spec.counter }, 'From photo');
  } catch (e) { S.reply = { text: (e as Error).message, error: true }; }
  render();
}
async function revise(text: string) {
  text = text.trim();
  if (!text || S.busy) return;
  S.ask = text;
  if (connected()) {
    try {
      const r = await askClaude({ photo: S.photo, current: S.spec, render: snapper.shoot(lastMeshes, S.spec.colors, 512, '#e4efec'), request: text, earlier: S.requests }, 'Reworking the design.');
      S.requests.push(text); S.ask = '';
      S.reply = { text: r.reply, error: false };
      setSpec(r.design, text);
    } catch (e) { S.reply = { text: (e as Error).message, error: true }; }
  } else {
    const r = reviseOffline(S.spec, text);
    if (r) { S.requests.push(text); S.ask = ''; S.reply = { text: r.reply, error: false }; setSpec(r.design, text); }
    else S.reply = { text: 'I did not follow that. Without Claude connected I only know simple requests, like “bigger ears”, “make it blue” or “add stripes”.', error: true };
  }
  render();
}

async function connectKey() {
  const key = S.keyDraft.trim();
  if (S.keyBusy) return;
  S.keyError = '';
  if (!/^sk-ant-[\w-]+$/.test(key)) { S.keyError = 'That does not look like a Claude API key. They start with sk-ant-.'; return render(); }
  S.keyBusy = true; render();
  try {
    const { checkKey, keyClient } = await import('./claude.ts');
    await checkKey(keyClient(key));
    S.key = key; S.keyDraft = '';
    if (S.keyRemember) try { localStorage.setItem(KEY, key); } catch { /* Storage is off, so it lasts until the page closes. */ }
  } catch (e) { S.keyError = (e as Error).message; }
  S.keyBusy = false;
  render();
}
function forgetKey() {
  S.key = ''; S.keyRemember = false;
  try { localStorage.removeItem(KEY); } catch { /* Nothing was stored. */ }
  render();
}
function connectSection(): HTMLElement | null {
  if (S.key) return h('section', null, h('h2', null, 'Claude is connected'),
    h('p', { className: 'hint' }, `Using your API key ending in ${S.key.slice(-4)}. Designs are billed to that key’s account.`),
    h('div', null, button('Remove key', forgetKey, 'small')));
  if (S.server === null) return null;
  const form = h('form', { className: 'connect', onsubmit: (e: Event) => { e.preventDefault(); void connectKey(); } },
    h('input', { type: 'password', placeholder: 'sk-ant-...', value: S.keyDraft, 'aria-label': 'Claude API key', autocomplete: 'off', spellcheck: false, disabled: S.keyBusy, oninput: (e: Event) => { S.keyDraft = (e.target as HTMLInputElement).value; } }),
    toggle('Remember on this device', S.keyRemember, (v) => { S.keyRemember = v; }),
    S.keyError ? h('p', { className: 'reply error', role: 'alert' }, S.keyError) : null,
    h('button', { type: 'submit', className: 'key primary', disabled: S.keyBusy }, S.keyBusy ? 'Checking the key' : 'Connect'),
    h('p', { className: 'hint' }, 'Get a key from the ', h('a', { href: 'https://platform.claude.com/settings/keys', target: '_blank', rel: 'noreferrer' }, 'Claude Console'),
      '. It is sent only to Anthropic, and is forgotten when you close or reload the page unless you choose to remember it. Only remember it on a device you trust.'));
  if (S.server) return h('section', null, h('h2', null, 'Claude is connected'), h('details', { open: !!(S.keyDraft || S.keyError || S.keyBusy) }, h('summary', null, 'Use a different API key'), form));
  return h('section', null, h('h2', null, 'Connect Claude'),
    h('p', { className: 'hint' }, 'With your API key, Claude can design from the photo itself and follow free-form requests.'), form);
}

function designPanel(): HTMLElement[] {
  const file = h('input', { type: 'file', accept: 'image/*', className: 'sr', id: 'photo', onchange: () => loadPhoto(file.files?.[0]) });
  const drop = h('label', {
    htmlFor: 'photo', className: 'drop',
    ondragover: (e: DragEvent) => { e.preventDefault(); drop.classList.add('over'); },
    ondragleave: () => drop.classList.remove('over'),
    ondrop: (e: DragEvent) => { e.preventDefault(); void loadPhoto(e.dataTransfer?.files[0]); },
  }, S.photo ? h('img', { src: S.photo, alt: 'Your photo' }) : null, h('span', null, S.photo ? 'Change photo' : 'Drop in a photo of a pet or stuffed toy, or click to choose one'));

  const photoTools: any[] = [];
  if (S.photo) {
    if (connected()) photoTools.push(
      h('input', { type: 'text', placeholder: 'Anything to keep in mind? (optional)', value: S.photoNote, 'aria-label': 'Notes for the design', oninput: (e: Event) => { S.photoNote = (e.target as HTMLInputElement).value; } }),
      button('Design it from the photo', () => void designPhoto(), 'primary', { disabled: !!S.busy }),
      h('p', { className: 'hint' }, 'This sends the photo to Claude.'));
    const pick = h('select', { 'aria-label': 'Closest animal', onchange: () => { S.animal = pick.value; } }, PRESETS.map((p) => h('option', { value: p.id, selected: p.id === S.animal }, pretty(p.spec.species))));
    const manual = h('div', { className: 'row' }, pick, button('Use its colours', () => void colourMatch(), connected() ? '' : 'primary', { disabled: !!S.busy }));
    if (connected()) photoTools.push(h('details', null, h('summary', null, 'Or just match the colours'), manual));
    else photoTools.push(h('p', { className: 'hint' }, 'Pick the closest animal. It will wear your photo’s colours, and the photo stays on this computer.'), manual);
  }

  const ask = h('textarea', { rows: 2, placeholder: 'Bigger ears, a sleepy face, and make it blue', value: S.ask, 'aria-label': 'What should change?', disabled: !!S.busy,
    oninput: () => { S.ask = ask.value; }, onkeydown: (e: KeyboardEvent) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void revise(ask.value); } } });

  return [
    h('section', null, h('h2', null, 'Start with a character'),
      h('div', { className: 'presets' }, PRESETS.map((p) => h('button', { type: 'button', title: p.spec.concept, 'data-preset': p.id, onclick: () => { S.requests = []; S.reply = { text: p.spec.concept, error: false }; S.photo = null; setSpec({ ...structuredClone(p.spec), size: S.spec.size, counter: S.spec.counter }, p.spec.name); render(); } },
        presetThumbs.has(p.id) ? h('img', { src: presetThumbs.get(p.id)!, alt: '' }) : h('i', { style: `background:${p.spec.colors[p.spec.capColor]}` }), h('span', null, pretty(p.spec.species)))))),
    h('section', null, h('h2', null, 'Or start from a photo'), drop, file, ...photoTools),
    ...[connectSection()].filter((x) => x !== null),
    sizeSection(),
    h('section', { className: 'revise' }, h('h2', null, 'Change it'),
      S.reply.text ? h('p', { className: S.reply.error ? 'reply error' : 'reply' }, S.reply.text) : null,
      S.busy ? h('p', { className: 'busy' }, S.busy) : null,
      ask, button('Change it', () => void revise(ask.value), 'primary', { disabled: !!S.busy }),
      h('div', { className: 'chips' }, ['Bigger ears', 'Rounder head', 'Sleepy eyes', 'Add a keyring loop', 'Add spots'].map((t) => h('button', { type: 'button', disabled: !!S.busy, onclick: () => void revise(t) }, t)))),
    h('section', null, h('h2', null, 'Colours'),
      h('div', { className: 'swatches' }, SLOTS.map((k) => h('label', null, h('input', { type: 'color', value: S.spec.colors[k],
        oninput: (e: Event) => { S.spec.colors[k] = (e.target as HTMLInputElement).value; stage.setColors(S.spec.colors); }, onchange: () => { commitVersion(structuredClone(S.spec), 'Colours'); save(); } }), pretty(k).replace(' colour', ''))))),
    h('section', null, h('h2', null, 'Fine-tune'),
      GROUPS.map((g) => h('details', { open: S.open.has(g.title), ontoggle: (e: Event) => { (e.target as HTMLDetailsElement).open ? S.open.add(g.title) : S.open.delete(g.title); } }, h('summary', null, g.title), g.fields.map(fieldControl))),
      S.spec.extras.length ? h('details', { open: S.open.has('x'), ontoggle: (e: Event) => { (e.target as HTMLDetailsElement).open ? S.open.add('x') : S.open.delete('x'); } }, h('summary', null, 'Special parts'),
        S.spec.extras.map((x, i) => h('div', { className: 'extra' },
          slider(pretty(x.label), x.size, 1.5, 10, 0.1, (v) => `${v}`, (v) => { S.spec.extras[i].size = v; void rebuild(); }, () => void rebuild(x.label)),
          button('Remove', () => { const s = structuredClone(S.spec); s.extras.splice(i, 1); setSpec(s, `No ${x.label}`); render(); }, 'small')))) : null),
  ];
}

// ---------- workbench ----------
let dot: SVGCircleElement | null = null, readout: HTMLElement | null = null, counter: HTMLElement | null = null;
const CW = 320, CH = 150, X = (t: number) => 34 + t / 4 * (CW - 46), Y = (f: number) => CH - 24 - Math.min(f, 110) / 110 * (CH - 36);
function curve(k: SwitchKind) {
  const pts = Array.from({ length: 121 }, (_, i) => { const t = i / 30; return `${X(t).toFixed(1)},${Y(t ? forceAt(k, t) : k.down[0][1]).toFixed(1)}`; }).join(' ');
  const s = svg(`<svg viewBox="0 0 ${CW} ${CH}" class="curve" role="img" aria-label="Force needed at each point of the press, for ${k.name} switches">
    ${[0, 50, 100].map((f) => `<line x1="${X(0)}" x2="${X(4)}" y1="${Y(f)}" y2="${Y(f)}" class="grid"/><text x="${X(0) - 6}" y="${Y(f) + 4}" text-anchor="end">${f}</text>`).join('')}
    ${[0, 1, 2, 3, 4].map((t) => `<text x="${X(t)}" y="${CH - 8}" text-anchor="${t === 4 ? 'end' : 'middle'}">${t}${t === 4 ? ' mm' : ''}</text>`).join('')}
    <line x1="${X(k.actuation)}" x2="${X(k.actuation)}" y1="${Y(100)}" y2="${Y(0)}" class="act"/><text x="${X(k.actuation) + 5}" y="${Y(96)}" class="actlabel">clicks here</text>
    <polyline points="${pts}"/><circle r="5.5"/></svg>`);
  dot = s.querySelector('circle');
  return s;
}
function updateCurve() {
  if (S.step !== 'bench' || !dot || !readout || !counter) return;
  const t = stage.travel, f = t ? forceAt(S.kind, t) : S.kind.down[0][1];
  dot.setAttribute('cx', String(X(t))); dot.setAttribute('cy', String(Y(f)));
  readout.textContent = `${t.toFixed(1)} mm down, ${t ? f.toFixed(0) : 0} g`;
  counter.textContent = `${S.presses} ${S.presses === 1 ? 'press' : 'presses'}`;
}
const LEVEL = { pass: 'OK', warn: 'Check', fail: 'Fix' };
const checkRow = (c: Check) => h('details', { className: `check ${c.level}` }, h('summary', null, h('b', null, LEVEL[c.level]), h('span', null, c.title), h('em', null, c.value)), h('p', null, c.detail));

function benchPanel(): HTMLElement[] {
  readout = h('span'); counter = h('span');
  const hold = button('Press and hold', () => {}, 'primary big', { onpointerdown: () => press(true), onpointerup: () => press(false), onpointerleave: () => press(false),
    onkeydown: (e: KeyboardEvent) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) press(true); }, onkeyup: () => press(false) });
  const s = S.section ?? 0, half = S.report ? S.report.size[0] / 2 : 25;
  return [
    h('section', null, h('h2', null, 'Try the click'),
      h('div', { className: 'switches' }, SWITCHES.map((k) => h('button', { type: 'button', 'aria-pressed': String(k === S.kind), onclick: () => { S.kind = k; stage.setSwitchColor(k.color); save(); render(); } }, h('i', { style: `background:${k.color}` }), h('b', null, k.name), h('span', null, k.feel)))),
      h('p', { className: 'hint' }, S.kind.note),
      curve(S.kind), h('div', { className: 'readout' }, readout, counter),
      hold,
      h('p', { className: 'hint' }, 'You can also press the character itself, or hold the space bar. Force curves are typical values, and the sound is synthesised.'),
      slider('How hard you press', S.push, 20, 150, 5, (v) => `${v} g`, (v) => { S.push = v; }),
      h('div', { className: 'row' }, toggle('Sound', sound.on, (v) => { sound.on = v; }), toggle('Keep clicking', auto, (v) => { auto = v; clock = 0; if (!v) held = false; if (v) setView('whole'); }))),
    h('section', null, h('h2', null, 'Look inside'),
      toggle('Slice it open', S.section !== null, (v) => { S.section = v ? 0 : null; stage.turnTo(v ? 'slice' : 'front'); void cut(); render(); }),
      S.section !== null ? slider('Slice position', s, -Math.floor(half), Math.floor(half), 0.5, (v) => `${v} mm`, (v) => { S.section = v; void cut(); }) : null,
      S.report?.thinSpots.length ? toggle('Mark thin spots', S.thin, (v) => { S.thin = v; stage.setThin(S.report?.thinSpots ?? [], v); }) : null),
    h('section', null, h('h2', null, 'Checks'), S.report ? S.report.checks.map(checkRow) : h('p', { className: 'hint' }, 'Measuring the design.'),
      h('p', { className: 'hint' }, 'These checks catch common problems. They are not a toy safety certification.')),
  ];
}

// ---------- print ----------
function download(data: BlobPart, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  h('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
async function exportFile(format: '3mf' | 'stl' | 'fit') {
  S.busy = format === 'fit' ? 'Making the fit test.' : 'Building at full detail and checking it.'; S.reply = S0(); render();
  const n = slug(S.spec.name);
  try {
    const data = await background.run({ kind: 'export', spec: S.spec, fit: S.fit, format });
    const [name, type] = format === '3mf' ? [`${n}.3mf`, 'model/3mf'] : format === 'stl' ? [`${n}-stl.zip`, 'application/zip'] : ['fit-test.stl', 'model/stl'];
    download(data, name, type);
    S.reply = { text: `Saved ${name} to your downloads.`, error: false };
  } catch (e) { S.reply = { text: (e as Error).message, error: true }; }
  S.busy = ''; render();
}
function printPanel(): HTMLElement[] {
  const r = S.report, bad = r?.checks.filter((c) => c.level !== 'pass') ?? [];
  const blocked = !r || bad.some((c) => c.level === 'fail') || !!S.busy;
  const fitSlider = (key: keyof Fit, label: string, lo: number, hi: number) => slider(label, S.fit[key], lo, hi, 0.01, (v) => `${v >= 0 ? '+' : ''}${v.toFixed(2)} mm`, (v) => { S.fit[key] = v; }, () => { save(); void rebuild(); });
  const jsonIn = h('input', { type: 'file', accept: '.json', className: 'sr', id: 'json', onchange: async () => {
    try { const s = JSON.parse(await jsonIn.files![0].text()); if (!s?.colors || !s?.head) throw 0; setSpec(s, 'Opened file'); S.reply = { text: 'Design opened.', error: false }; } catch { S.reply = { text: 'That is not a Fidget Baker design file.', error: true }; }
    render();
  } });
  return [
    sizeSection(),
    h('section', null, h('h2', null, 'What you will print'),
      r ? h('dl', null, ...[['Size', r.size.map((x) => x.toFixed(0)).join(' × ') + ' mm'], ['Filament', `about ${(r.grams.cap + r.grams.base + r.grams.cup).toFixed(0)} g, ${r.metres.toFixed(1)} m`], ['Time', `very roughly ${(r.minutes / 60).toFixed(1)} hours in one colour`], ['Also needed', counterOf(S.spec) === 'none' ? '1 MX-style switch' : `1 MX-style switch, a 25 mm coin NFC tag, ${counterOf(S.spec) === 'base' ? 'four' : 'two'} M2 × 8 screws`]].flatMap(([a, b]) => [h('dt', null, a), h('dd', null, b)])) : null,
      bad.map(checkRow)),
    h('section', null, h('h2', null, 'First, test the fit'),
      h('p', null, 'Printers vary by about a tenth of a millimetre, and the stem needs to be tighter than that. This small print has one switch hole and three bridges with a stem post inside, marked with 1, 2 or 3 grooves. Bridge 2 matches the setting below, and each step is 0.05 mm.'),
      button('Download fit test', () => void exportFile('fit'), '', { disabled: !!S.busy }),
      fitSlider('stem', 'Stem fit', -0.05, 0.4), fitSlider('hole', 'Switch hole', -0.1, 0.4),
      h('p', { className: 'hint' }, 'Higher is looser.')),
    h('section', null, h('h2', null, 'Then print the animal'),
      S.busy ? h('p', { className: 'busy' }, S.busy) : null,
      S.reply.text ? h('p', { className: S.reply.error ? 'reply error' : 'reply' }, S.reply.text) : null,
      button('Download 3MF, in colour', () => void exportFile('3mf'), 'primary big', { disabled: blocked }),
      h('p', { className: 'hint' }, 'Each colour is a separate part, so you can give it its own filament in Bambu Studio, OrcaSlicer or PrusaSlicer.'),
      button('Download STL files', () => void exportFile('stl'), '', { disabled: blocked }),
      h('p', { className: 'hint' }, 'One colour, plus the split colours, the fit test and printing notes.')),
    h('section', null, h('h2', null, 'Put it together'),
      h('ol', null, h('li', null, 'Print flat side down: 0.2 mm layers, 3 walls, 15% infill. Block supports inside the switch cavity.'), h('li', null, 'Push the switch into the body, pins down, until it snaps.'), h('li', null, 'Push the button onto the stem, lining up the cross. It grips like a keycap, without glue.'), h('li', null, 'For a child, glue the button to the stem and the switch to the body.'),
        counterOf(S.spec) === 'none' ? null : h('li', null, `Lay the tag in the recess of the ${counterOf(S.spec) === 'base' ? 'counter base, put the board and battery on top, and screw the base' : 'lid, put the board and battery in the hollow, and screw the lid'} on from below. Never leave a coin cell where a child can reach it.`)),
      h('p', { className: 'safety' }, 'The switch is a small part. Not for children under 3 or anyone who still puts toys in their mouth. Tug hard on every part before you hand it over.')),
    h('section', null, h('h2', null, 'Keep the design'), h('div', { className: 'row' },
      button('Save design file', () => download(JSON.stringify(S.spec, null, 2), `${slug(S.spec.name)}.fidget.json`, 'application/json')), h('label', { className: 'key', htmlFor: 'json' }, 'Open design file'), jsonIn)),
  ];
}

// ---------- shell ----------
function setView(v: View) { S.view = v; stage.view = v; if (v !== 'whole') { held = false; auto = false; } renderHud(); }
function go(step: Step) {
  S.step = step; S.reply = S0();
  if (step !== 'bench') { auto = false; held = false; if (S.section !== null) { S.section = null; stage.turnTo('front'); void cut(); } S.thin = false; stage.setThin([], false); }
  setView(step === 'print' ? 'bed' : 'whole');
  render(); panel.scrollTop = 0;
}
function renderHud() {
  hud.replaceChildren(S.step === 'design' ? h('span', { className: 'tip' }, 'Press the character to click it. Drag beside it to turn.')
    : segmented<View>('View', [['whole', 'Together'], ['exploded', 'Taken apart'], ['bed', 'On the printer']], S.view, setView));
}
function renderTitle() {
  const input = h('input', { value: S.spec.name, maxLength: 40, 'aria-label': 'Name', onchange: () => { S.spec.name = input.value.trim() || S.spec.species; input.value = S.spec.name; save(); } });
  title.replaceChildren(input, S.spec.name.toLowerCase().includes(S.spec.species.toLowerCase()) ? '' : h('span', null, `the ${S.spec.species}`));
}
function renderStrip() {
  strip.hidden = S.step !== 'design' || S.versions.length < 2;
  strip.replaceChildren(...S.versions.map((v, i) => h('button', { type: 'button', title: v.label, 'aria-label': `Go back to: ${v.label}`, 'aria-pressed': String(i === S.current), onclick: () => { S.current = i; S.spec = structuredClone(v.spec); void rebuild(); renderTitle(); render(); } }, h('img', { src: v.thumb, alt: '' }))));
  strip.scrollLeft = strip.scrollWidth;
}
function render() {
  const y = panel.scrollTop;
  steps.replaceChildren(...([['design', 'Design'], ['bench', 'Workbench'], ['print', 'Print']] as const).map(([id, l]) => h('button', { type: 'button', 'aria-current': S.step === id ? 'step' : null, onclick: () => go(id) }, l)));
  dot = null;
  panel.replaceChildren(...(S.step === 'design' ? designPanel() : S.step === 'bench' ? benchPanel() : printPanel()));
  panel.scrollTop = y;
  renderHud(); renderStrip();
}

stage.setSwitchColor(S.kind.color);
render(); renderTitle();
void rebuild('Start');
fetch('/api/status').then((r) => r.json()).then((d) => { S.server = !!d.ready; }, () => { S.server = false; }).then(() => { if (S.step === 'design') render(); });
(async () => {
  for (const p of PRESETS) {
    const r = await background.run({ kind: 'build', spec: p.spec, fit: DEFAULT_FIT, quality: 'thumb', report: false, section: null });
    presetThumbs.set(p.id, snapper.shoot(r.meshes, p.spec.colors, 160));
    // Swap the picture in place, so nothing the user is doing gets interrupted.
    panel.querySelector(`[data-preset="${p.id}"] i`)?.replaceWith(h('img', { src: presetThumbs.get(p.id)!, alt: '' }));
  }
})().catch((e) => console.warn('Preset pictures failed', e));
