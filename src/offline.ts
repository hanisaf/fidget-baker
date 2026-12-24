/** What the app can do without Claude: read colours from a photo and follow simple requests. */
import { FIELDS, SLOTS, getPath, normalizeSpec, setPath, type FidgetSpec, type Slot } from './spec.ts';
import { PRESETS } from './presets.ts';

type RGB = [number, number, number];
const hex = (c: RGB) => '#' + c.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('');
const lum = (c: RGB) => (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255;
const sat = (c: RGB) => { const hi = Math.max(...c); return hi ? (hi - Math.min(...c)) / hi : 0; };
const dist = (a: RGB, b: RGB) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const mix = (a: RGB, b: RGB, t: number): RGB => [0, 1, 2].map((i) => a[i] + (b[i] - a[i]) * t) as RGB;

/** Pull a four colour palette out of RGBA pixels, ignoring whatever background touches the border. */
export function paletteFromPixels(px: Uint8ClampedArray, w: number, h: number): { colors: Record<Slot, string>; coverage: number } {
  const at = (i: number): RGB => [px[i * 4], px[i * 4 + 1], px[i * 4 + 2]];
  const bg = new Uint8Array(w * h);
  const queue: number[] = [];
  for (let x = 0; x < w; x++) queue.push(x, (h - 1) * w + x);
  for (let y = 0; y < h; y++) queue.push(y * w, y * w + w - 1);
  for (const q of queue) bg[q] = 1;
  for (let k = 0; k < queue.length; k++) {
    const i = queue[k], x = i % w, y = (i / w) | 0, c = at(i);
    for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const j = ny * w + nx;
      if (!bg[j] && (px[j * 4 + 3] < 30 || dist(at(j), c) < 13)) { bg[j] = 1; queue.push(j); }
    }
  }
  let ids = [...bg.keys()].filter((i) => !bg[i]);
  const coverage = ids.length / (w * h);
  // Busy or flat backgrounds defeat the flood fill, so fall back to the middle of the frame.
  if (coverage < 0.06 || coverage > 0.9) ids = [...bg.keys()].filter((i) => Math.hypot((i % w) / w - 0.5, ((i / w) | 0) / h - 0.5) < 0.3);
  const pts = ids.map(at);

  let centers: RGB[] = [pts[pts.length >> 1]];
  while (centers.length < 6) centers.push(pts.reduce((a, b) => (Math.min(...centers.map((c) => dist(b, c))) > Math.min(...centers.map((c) => dist(a, c))) ? b : a)));
  let counts: number[] = [];
  for (let it = 0; it < 12; it++) {
    const sum = centers.map(() => [0, 0, 0, 0]);
    for (const p of pts) {
      let b = 0, bd = Infinity;
      centers.forEach((c, i) => { const d = dist(p, c); if (d < bd) { bd = d; b = i; } });
      sum[b][0] += p[0]; sum[b][1] += p[1]; sum[b][2] += p[2]; sum[b][3]++;
    }
    counts = sum.map((s) => s[3]);
    centers = centers.map((c, i) => (sum[i][3] ? [sum[i][0] / sum[i][3], sum[i][1] / sum[i][3], sum[i][2] / sum[i][3]] : c) as RGB);
  }
  const ranked = centers.map((c, i) => ({ c, n: counts[i] / pts.length })).sort((a, b) => b.n - a.n);
  let main = (ranked.find((r) => lum(r.c) > 0.16) ?? ranked[0]).c;
  // Photos are usually darker than the plastic you would choose.
  if (lum(main) < 0.55) main = mix(main, [255, 255, 255], 0.12);
  const lightest = ranked.filter((r) => r.n > 0.03).map((r) => r.c).sort((a, b) => lum(b) - lum(a))[0] ?? main;
  const light = lum(lightest) > lum(main) + 0.12 ? lightest : mix(main, [255, 250, 240], 0.75);
  const darkest = ranked.map((r) => r.c).sort((a, b) => lum(a) - lum(b))[0];
  const dark = lum(darkest) < 0.22 ? darkest : mix(darkest, [25, 20, 25], 0.8);
  const vivid = ranked.filter((r) => r.n > 0.01 && dist(r.c, main) > 60 && lum(r.c) > 0.2).map((r) => r.c).sort((a, b) => sat(b) - sat(a))[0];
  const accent: RGB = vivid && sat(vivid) > 0.3 ? vivid : [240, 145, 155];
  return { colors: { main: hex(main), light: hex(light), accent: hex(accent), dark: hex(dark) }, coverage };
}

const COLORS: Record<string, string> = {
  red: '#d6403a', orange: '#ef8a3c', yellow: '#f7cf4a', green: '#62b55a', teal: '#3fa99c', blue: '#4a8ed6', navy: '#2c4475', purple: '#9b74d4', violet: '#9b74d4',
  pink: '#f3a0b5', brown: '#8d5d3b', tan: '#cfa67a', beige: '#e6d2b3', cream: '#fff1d8', white: '#faf8f4', gray: '#9aa3ad', grey: '#9aa3ad', black: '#2a2a2e', gold: '#dcae3f', mint: '#a5e0c5', lavender: '#c6b3ec',
};
const NUM = new Map(FIELDS.filter((f) => f.kind === 'num').map((f) => [f.path, f]));
const has = (s: string, ...w: string[]) => w.some((x) => new RegExp(`\\b${x}\\b`).test(s));

/** Follow a plain request with keyword rules. Returns null when nothing was understood. */
export function reviseOffline(spec: FidgetSpec, request: string): { design: FidgetSpec; reply: string } | null {
  const next: any = structuredClone(spec);
  const done: string[] = [];
  let rest = request;
  const swap = /\b(?:make (?:it|this)|turn (?:it|this) into|change (?:it|this) (?:to|into)|i want)\s+(?:a|an)\s+([a-z]+)/i.exec(request);
  if (swap) {
    const p = PRESETS.find((x) => x.id === swap[1].toLowerCase() || x.spec.species === swap[1].toLowerCase());
    if (p) { Object.assign(next, structuredClone(p.spec), { size: spec.size }); done.push(`switched to the ${p.spec.species}`); rest = request.replace(swap[0], ' '); }
  }
  for (const clause of rest.toLowerCase().split(/[,.;!]|\band\b|\bbut\b|\bthen\b/)) {
    const c = clause.trim();
    if (!c) continue;
    const off = has(c, 'no', 'remove', 'without', 'lose', 'delete', 'drop');
    const amount = has(c, 'much', 'way', 'really', 'very', 'huge', 'giant', 'tiny') ? 2 : has(c, 'slightly', 'bit', 'little') ? 0.5 : 1;
    const up = has(c, 'bigger', 'larger', 'big', 'huge', 'giant', 'longer', 'taller', 'wider', 'fatter', 'rounder', 'chubbier', 'more', 'higher', 'further');
    const down = has(c, 'smaller', 'small', 'tiny', 'shorter', 'thinner', 'narrower', 'slimmer', 'less', 'lower', 'closer');
    const nudge = (path: string, frac: number, label: string) => {
      const f = NUM.get(path) as { min: number; max: number }, v = getPath(next, path) as number, dir = down ? -1 : 1;
      const to = Math.min(f.max, Math.max(f.min, v + dir * amount * frac * (f.max - f.min)));
      if (to !== v) { setPath(next, path, +to.toFixed(2)); done.push(`${label} ${dir > 0 ? 'up' : 'down'}`); }
    };
    const set = (path: string, v: unknown, label: string) => { if (getPath(next, path) !== v) setPath(next, path, v); done.push(label); };

    // "make it smaller", "large size": the whole thing, when no part is named.
    const word = /^(?:please )?(?:(?:make|print) )?(?:(?:it|this|the (?:whole|entire) (?:thing|toy|fidget)) )?(?:be )?(?:a |the )?(?:(?:much|bit|little|slightly|way|really|very) )*(small|smaller|smallest|tiny|medium|large|larger|largest|big|bigger|biggest)(?: (?:size|sized|overall|version))?$/.exec(c)?.[1];
    if (word) {
      const all = ['small', 'medium', 'large'], now = all.indexOf(next.size);
      const to = ['small', 'smallest', 'tiny'].includes(word) ? 0 : word === 'medium' ? 1 : ['large', 'largest', 'big', 'biggest'].includes(word) ? 2 : Math.min(2, Math.max(0, now + (word === 'smaller' ? -1 : 1)));
      set('size', all[to], to === now ? `already ${all[to]}` : `${all[to]} size`);
      continue;
    }
    const colour = Object.keys(COLORS).find((k) => has(c, k));
    if (colour) {
      const slot: Slot = has(c, 'eyes', 'eye', 'mouth', 'stripes', 'spots', 'hooves') ? 'dark' : has(c, 'belly', 'muzzle', 'paws', 'feet', 'tummy') ? 'light'
        : has(c, 'cheeks', 'nose', 'beak', 'horn', 'mane', 'inner', 'accent', 'bow', 'spikes', 'gills') ? 'accent' : 'main';
      next.colors[slot] = COLORS[colour];
      done.push(`${slot === 'main' ? 'main colour' : `${slot} colour`} ${colour}`);
    }
    if (has(c, 'ears', 'ear')) {
      if (off) set('ears.type', 'none', 'ears removed');
      else {
        const t = has(c, 'floppy', 'droopy') ? 'floppy' : has(c, 'pointy', 'pointed', 'sharp') ? 'pointy' : has(c, 'round') ? 'round' : has(c, 'bunny', 'rabbit', 'long') ? 'long' : null;
        if (t) set('ears.type', t, `${t} ears`);
        else if (next.ears.type === 'none') set('ears.type', 'round', 'ears added');
        if (up && !t || down) nudge('ears.size', 0.2, 'ear size');
      }
    }
    if (has(c, 'eyes', 'eye')) {
      if (has(c, 'sleepy', 'sleeping', 'closed')) set('eyes.type', 'sleepy', 'sleepy eyes');
      else if (has(c, 'happy', 'smiling')) set('eyes.type', 'happy', 'happy eyes');
      if (has(c, 'apart', 'wider', 'closer', 'together')) nudge('eyes.spacing', 0.15, 'eye spacing');
      else if (has(c, 'higher', 'lower')) nudge('eyes.height', 0.12, 'eye height');
      else if (up || down) nudge('eyes.size', 0.2, 'eye size');
    }
    if (has(c, 'tail')) {
      if (off) set('tail.type', 'none', 'tail removed');
      else {
        const t = has(c, 'fluffy', 'bushy') ? 'fluffy' : has(c, 'curly', 'curled') ? 'curl' : has(c, 'long') ? 'long' : has(c, 'pompom', 'bunny', 'stubby') ? 'stub' : null;
        if (t) set('tail.type', t, `${t} tail`); else if (next.tail.type === 'none') set('tail.type', 'long', 'tail added');
        if (up || down) nudge('tail.size', 0.2, 'tail size');
      }
    }
    if (has(c, 'nose', 'snout', 'muzzle', 'beak', 'trunk', 'bill') && !colour) { if (off) set('snout.type', 'none', 'snout removed'); else if (up || down) nudge('snout.size', 0.2, 'snout size'); }
    if (has(c, 'head', 'face') && (up || down)) { nudge('head.width', 0.12, 'head width'); if (!has(c, 'wider', 'narrower')) { nudge('head.height', 0.12, 'head height'); nudge('head.depth', 0.1, 'head depth'); } }
    if (has(c, 'body') && (up || down)) { if (!has(c, 'taller', 'shorter')) { nudge('body.width', 0.14, 'body width'); nudge('body.depth', 0.1, 'body depth'); } if (!has(c, 'wider', 'narrower')) nudge('body.height', 0.15, 'body height'); }
    if (has(c, 'shell', 'back') && (up || down)) nudge('back.height', 0.2, 'back height');
    for (const [w, path] of [['cheeks', 'face.cheeks'], ['blush', 'face.cheeks'], ['whiskers', 'face.whiskers'], ['belly', 'markings.belly'], ['loop', 'loop'], ['keyring', 'loop'], ['keychain', 'loop']] as const)
      if (has(c, w) && !(colour && path !== 'face.cheeks')) set(path, !off, `${w} ${off ? 'off' : 'on'}`);
    for (const [w, t] of [['stripes', 'stripes'], ['striped', 'stripes'], ['spots', 'spots'], ['spotty', 'spots'], ['spotted', 'spots']] as const) if (has(c, w)) set('markings.type', off ? 'none' : t, off ? 'markings removed' : t);
    for (const [w, t] of [['horn', 'horn'], ['horns', 'horns'], ['mane', 'mane'], ['bow', 'bow'], ['spikes', 'spikes'], ['antennae', 'antennae'], ['hair', 'tuft'], ['tuft', 'tuft']] as const)
      if (has(c, w) && !colour) { if (!off && next.topper.type === t && (up || down)) nudge('topper.size', 0.2, `${w} size`); else set('topper.type', off ? 'none' : t, off ? `${w} removed` : `${w} added`); }
    if (has(c, 'smile', 'smiling', 'mouth') && !has(c, 'eyes')) set('face.mouth', off ? 'none' : 'smile', off ? 'mouth removed' : 'smile added');
    if (has(c, 'wings') && (has(c, 'bat', 'dragon', 'big') || (off && next.limbs.wings !== 'none'))) set('limbs.wings', off ? 'none' : 'bat', off ? 'wings removed' : 'big wings added');
    else if (has(c, 'wings')) set('limbs.arms', off ? 'none' : 'wings', off ? 'wings removed' : 'wings added');
    if (has(c, 'arms')) set('limbs.arms', off ? 'none' : 'arms', off ? 'arms removed' : 'arms added');
  }
  if (!done.length) return null;
  const list = [...new Set(done)].join(', ');
  return { design: normalizeSpec(next), reply: `Done: ${list}.` };
}

/** A starting design from a photo without AI: the chosen animal wearing the photo's colours. */
export function designFromPalette(presetId: string, colors: Record<Slot, string>): FidgetSpec {
  const p = PRESETS.find((x) => x.id === presetId) ?? PRESETS[0];
  const s = structuredClone(p.spec);
  for (const k of SLOTS) s.colors[k] = colors[k];
  s.name = 'My ' + s.species;
  s.concept = `A ${s.species} in the colours of your photo.`;
  return normalizeSpec(s);
}
