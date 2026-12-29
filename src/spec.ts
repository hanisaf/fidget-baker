/**
 * The design spec: one small, bounded description of a fidget animal.
 *
 * FIELDS is the single source of truth. It drives the sliders in the UI, the
 * clamping of anything untrusted (AI output, imported files, saved designs)
 * and the JSON schema Claude must answer in.
 *
 * Axes: X right, -Y towards the viewer, Z up. z = 0 is the top of the plate the
 * switch clips into. Lengths are in sculpting units: they set the proportions, and
 * the size choice decides how many millimetres one unit becomes.
 */
export const SLOTS = ['main', 'light', 'accent', 'dark'] as const;
export type Slot = (typeof SLOTS)[number];
/** `cup` closes the space for the click counter: a base under the animal, or a lid in its underside. */
export type PartId = 'cap' | 'base' | 'cup';

export interface Extra {
  label: string;
  on: 'head' | 'body';
  shape: 'ball' | 'cone' | 'rod' | 'disc';
  /** Direction from the centre of the head/body to where it attaches. */
  x: number; y: number; z: number;
  /** Direction it points. */
  dx: number; dy: number; dz: number;
  size: number;
  length: number;
  color: Slot;
  mirror: boolean;
}

export type Size = 'small' | 'medium' | 'large';

export interface FidgetSpec {
  name: string;
  species: string;
  concept: string;
  size: Size;
  press: 'head' | 'back';
  colors: Record<Slot, string>;
  capColor: Slot;
  baseColor: Slot;
  head: { width: number; depth: number; height: number; boxy: number };
  body: { width: number; depth: number; height: number; boxy: number };
  back: { width: number; depth: number; height: number };
  eyes: { type: 'dot' | 'big' | 'sleepy' | 'happy' | 'bulge'; size: number; spacing: number; height: number };
  ears: { type: 'none' | 'round' | 'pointy' | 'long' | 'floppy' | 'tufts'; size: number; spread: number; inner: boolean };
  snout: { type: 'none' | 'nose' | 'muzzle' | 'pig' | 'beak' | 'bill' | 'trunk' | 'long' | 'human' | 'dolphin'; size: number; height: number };
  face: { mouth: 'none' | 'smile' | 'cat'; cheeks: boolean; whiskers: boolean; brows: boolean };
  topper: { type: 'none' | 'horn' | 'horns' | 'antennae' | 'mane' | 'spikes' | 'tuft' | 'bow' | 'comb' | 'crest' | 'hair' | 'pigtails' | 'fin' | 'spout' | 'antenna' | 'wizard' | 'helmet'; size: number };
  tail: { type: 'none' | 'stub' | 'long' | 'curl' | 'fluffy' | 'fluke' | 'dino' | 'dragon' | 'coil' | 'shark'; size: number };
  limbs: { feet: 'none' | 'paws' | 'webbed' | 'hooves' | 'four' | 'claws' | 'tentacles'; arms: 'none' | 'arms' | 'wings' | 'flippers' | 'sides' | 'fins'; wings: 'none' | 'bat' };
  markings: { belly: boolean; bands: boolean; type: 'none' | 'stripes' | 'spots' | 'eyepatch' | 'plates' | 'ladybug' | 'giraffe' | 'cheetah' | 'gills'; outfit: 'none' | 'suit' | 'dress' };
  loop: boolean;
  counter: 'none' | 'base' | 'inside';
  extras: Extra[];
}

type NumField = { path: string; label: string; kind: 'num'; min: number; max: number; step: number; def: number; hint: string; when?: 'head' | 'back' };
type EnumField = { path: string; label: string; kind: 'enum'; options: readonly string[]; def: string; hint: string };
type BoolField = { path: string; label: string; kind: 'bool'; def: boolean; hint: string };
export type Field = NumField | EnumField | BoolField;

const num = (path: string, label: string, min: number, max: number, step: number, def: number, hint: string, when?: 'head' | 'back'): NumField =>
  ({ path, label, kind: 'num', min, max, step, def, hint, when });
const en = (path: string, label: string, options: readonly string[], hint: string, def = options[0]): EnumField =>
  ({ path, label, kind: 'enum', options, def, hint });
const bool = (path: string, label: string, def: boolean, hint: string): BoolField => ({ path, label, kind: 'bool', def, hint });

export const GROUPS: { title: string; fields: Field[] }[] = [
  {
    title: 'Body',
    fields: [
      en('press', 'What gets pressed', ['head', 'back'], 'head: sitting animal, the whole head is the button. back: low, wide animal (turtle, ladybug, hedgehog), its shell or back is the button and the head is fixed at the front'),
      num('body.width', 'Body width', 30, 60, 1, 38, 'mm'),
      num('body.depth', 'Body depth', 30, 60, 1, 36, 'mm, front to back'),
      num('body.height', 'Body height', 13, 34, 1, 20, 'mm from the table up to where the switch sits'),
      num('body.boxy', 'Body squareness', 2, 4, 0.1, 2.4, '2 is an egg, 4 is a soft cube'),
      en('limbs.feet', 'Feet', ['none', 'paws', 'webbed', 'hooves', 'four', 'claws', 'tentacles'], 'tentacles: eight octopus arms curling out over the table, with light suckers. Use them with no arms or tail. four: four stubby legs, for back-press animals. claws: body coloured feet with accent claws'),
      en('limbs.arms', 'Arms', ['none', 'arms', 'wings', 'flippers', 'sides', 'fins'], 'fins: a shark\'s flat side fins. sides: a person\'s arms hanging down, with hands. The rest are attached to the sides of the body. wings here are small folded bird wings'),
      en('limbs.wings', 'Big wings', ['none', 'bat'], 'bat: spread dragon or bat wings on the back, light coloured skin between body coloured bones'),
      en('tail.type', 'Tail', ['none', 'stub', 'long', 'curl', 'fluffy', 'fluke', 'dino', 'dragon', 'coil', 'shark'], 'stub: pompom, curl: pig, fluffy: fox or squirrel, fluke: fish or whale, dino: thick taper, dragon: thick, curls round to the side, with accent spikes up the back, coil: snake, the body lies in thick loops with a patterned back. Use it with no feet, arms or belly. shark: upright tail fin'),
      num('tail.size', 'Tail size', 0.6, 1.6, 0.05, 1, 'scale'),
    ],
  },
  {
    title: 'Head',
    fields: [
      num('head.width', 'Head width', 20, 56, 1, 40, 'mm. In head-press designs it is raised to at least 34 so the switch fits inside'),
      num('head.depth', 'Head depth', 18, 52, 1, 36, 'mm. At least 32 in head-press designs'),
      num('head.height', 'Head height', 18, 48, 1, 33, 'mm. At least 24 in head-press designs'),
      num('head.boxy', 'Head squareness', 2, 4, 0.1, 2.2, '2 is an egg, 4 is a soft cube'),
      num('back.width', 'Back width', 36, 60, 1, 42, 'mm, the pressed shell', 'back'),
      num('back.depth', 'Back depth', 36, 60, 1, 44, 'mm, the pressed shell', 'back'),
      num('back.height', 'Back height', 12, 30, 1, 17, 'mm, how domed the pressed shell is', 'back'),
    ],
  },
  {
    title: 'Face',
    fields: [
      en('eyes.type', 'Eyes', ['dot', 'big', 'sleepy', 'happy', 'bulge'], 'big: white eyeballs with pupils, sleepy and happy: closed arcs, bulge: frog eyes on top of the head'),
      num('eyes.size', 'Eye size', 1.8, 6, 0.1, 2.8, 'mm radius'),
      num('eyes.spacing', 'Eye spacing', 0.2, 0.75, 0.01, 0.42, 'distance from the centre line as a fraction of half the head width'),
      num('eyes.height', 'Eye height', -0.3, 0.6, 0.01, 0.12, 'fraction of half the head height, 0 is the middle'),
      en('snout.type', 'Snout', ['none', 'nose', 'muzzle', 'pig', 'beak', 'bill', 'trunk', 'long', 'human', 'dolphin'], 'dolphin: a short rounded beak in the head colour, human: a person\'s nose, nose: small nose only, muzzle: pale rounded muzzle with a nose, beak: pointed, bill: duck, trunk: elephant, long: horse, dinosaur or crocodile'),
      num('snout.size', 'Snout size', 0.6, 1.6, 0.05, 1, 'scale'),
      num('snout.height', 'Snout position', -0.5, 0.3, 0.01, -0.18, 'fraction of half the head height'),
      en('face.mouth', 'Mouth', ['none', 'smile', 'cat'], 'raised line', 'smile'),
      bool('face.cheeks', 'Rosy cheeks', false, 'accent coloured'),
      bool('face.brows', 'Eyebrows', false, 'thick dark eyebrows'),
      bool('face.whiskers', 'Whiskers', false, 'raised lines on the cheeks'),
    ],
  },
  {
    title: 'Ears and extras',
    fields: [
      en('ears.type', 'Ears', ['none', 'round', 'pointy', 'long', 'floppy', 'tufts'], 'long: bunny, floppy: hanging down, tufts: owl or lynx'),
      num('ears.size', 'Ear size', 4, 15, 0.5, 8, 'mm'),
      num('ears.spread', 'Ear spread', 10, 85, 1, 40, 'degrees from the top of the head, 85 is straight out to the side'),
      bool('ears.inner', 'Inner ear colour', true, 'accent coloured'),
      en('topper.type', 'On top', ['none', 'horn', 'horns', 'antennae', 'mane', 'spikes', 'tuft', 'bow', 'comb', 'crest', 'hair', 'pigtails', 'fin', 'spout', 'antenna', 'wizard', 'helmet'], 'antenna: one robot antenna with an accent ball, wizard: a pointed hat in the body colour and an accent beard, helmet: a knight, the head is the helmet with a light face opening and an accent plume, spout: a whale\'s jet of water in the accent colour, fin: a shark\'s back fin, hair: a person\'s short, side-swept dark hair, pigtails: a person\'s long dark hair, parted in the middle and tied at both sides with accent flowers, crest: dragon, two small ringed light horns with an accent fin between, mane: lion ruff, spikes: row down the middle, tuft: hair, comb: chicken'),
      num('topper.size', 'Topper size', 0.6, 1.6, 0.05, 1, 'scale'),
    ],
  },
  {
    title: 'Colour and markings',
    fields: [
      en('capColor', 'Button colour', SLOTS, 'which palette colour the pressed part uses'),
      en('baseColor', 'Body colour', SLOTS, 'which palette colour the rest uses'),
      en('markings.outfit', 'Outfit', ['none', 'suit', 'dress'], 'suit: jacket lines, buttons and an accent tie. dress: a flared, button-front dress with stitching, over an accent top with a collar and ruffled cuffs. The cuffs need arms set to sides. Turn the pale belly off with it'),
      bool('markings.belly', 'Pale belly', true, 'light coloured patch on the front of the body'),
      bool('markings.bands', 'Belly bands', false, 'raised lines across the pale belly, like a dragon or crocodile'),
      en('markings.type', 'Markings', ['none', 'stripes', 'spots', 'eyepatch', 'plates', 'ladybug', 'giraffe', 'cheetah', 'gills'], 'gills: three slits on each side of the head, eyepatch: panda, plates: turtle shell, ladybug: centre line and spots, giraffe: large accent patches all over, cheetah: many small dark spots, tear lines under the eyes and a dark tip on a long tail'),
    ],
  },
];
const SIZE: Field = en('size', 'Size', ['small', 'medium', 'large'], 'overall printed size. small is the tightest fit around the switch, each step up is 15% bigger. Change only when asked for a different overall size', 'medium');
const LOOP: Field = bool('loop', 'Keyring loop', false, 'ring on the body for a keychain');
const COUNTER: Field = en('counter', 'Click counter', ['none', 'base', 'inside'], 'room for an NFC tag, a circuit board and a battery. base: a screw-on base under any animal. inside: in the body, only for large, taller animals pressed on the head. Change only when asked', 'none');
export const FIELDS: Field[] = [SIZE, LOOP, COUNTER, ...GROUPS.flatMap((g) => g.fields)];

const DEFAULT_COLORS: Record<Slot, string> = { main: '#f2a65a', light: '#fff4e3', accent: '#f28b9b', dark: '#33272a' };

export function getPath(o: unknown, path: string): unknown {
  return path.split('.').reduce<any>((a, k) => (a == null ? undefined : a[k]), o);
}
export function setPath(o: any, path: string, v: unknown): void {
  const keys = path.split('.');
  const last = keys.pop()!;
  let a = o;
  for (const k of keys) a = a[k] ??= {};
  a[last] = v;
}

const clamp = (v: unknown, lo: number, hi: number, def: number) => {
  const n = typeof v === 'number' ? v : NaN;
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : def;
};
const text = (v: unknown, def: string, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : def);
const isHex = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
export const MAX_EXTRAS = 10;

/** Turn anything into a valid, printable spec. Never throws. */
export function normalizeSpec(input: unknown): FidgetSpec {
  const src = (input && typeof input === 'object' ? input : {}) as any;
  const out: any = {
    name: text(src.name, 'New friend', 40),
    species: text(src.species, 'animal', 40),
    concept: text(src.concept, '', 600),
    colors: {},
    extras: [],
  };
  for (const s of SLOTS) out.colors[s] = isHex(src.colors?.[s]) ? src.colors[s].toLowerCase() : DEFAULT_COLORS[s];
  for (const f of FIELDS) {
    const v = getPath(src, f.path);
    if (f.kind === 'num') setPath(out, f.path, clamp(v, f.min, f.max, f.def));
    else if (f.kind === 'enum') setPath(out, f.path, f.options.includes(v as string) ? v : f.def);
    else setPath(out, f.path, typeof v === 'boolean' ? v : f.def);
  }
  if (out.press === 'head') {
    out.head.width = Math.max(34, out.head.width);
    out.head.depth = Math.max(32, out.head.depth);
    out.head.height = Math.max(24, out.head.height);
  } else {
    // The shell must stay inside the body so it never overhangs the table edge oddly.
    out.head.width = Math.min(40, out.head.width);
    out.head.depth = Math.min(36, out.head.depth);
    out.head.height = Math.min(34, out.head.height);
  }
  if (Array.isArray(src.extras)) {
    for (const e of src.extras.slice(0, MAX_EXTRAS)) {
      if (!e || typeof e !== 'object') continue;
      const c = (k: string, lo: number, hi: number, d: number) => clamp(e[k], lo, hi, d);
      out.extras.push({
        label: text(e.label, 'detail', 40),
        on: e.on === 'body' ? 'body' : 'head',
        shape: ['ball', 'cone', 'rod', 'disc'].includes(e.shape) ? e.shape : 'ball',
        x: c('x', -1, 1, 0), y: c('y', -1, 1, 0), z: c('z', -1, 1, 1),
        dx: c('dx', -1, 1, 0), dy: c('dy', -1, 1, 0), dz: c('dz', -1, 1, 1),
        size: c('size', 1.5, 10, 3),
        length: c('length', 0, 26, 8),
        color: SLOTS.includes(e.color) ? e.color : 'main',
        mirror: e.mirror === true,
      } satisfies Extra);
    }
  }
  return out;
}

/** JSON schema for Claude. Ranges go in descriptions: structured outputs ignore min/max. */
export function specJsonSchema(): Record<string, unknown> {
  const obj = (properties: Record<string, any>) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
  const tree: any = {
    name: { type: 'string', description: 'A short, cute name for this character' },
    species: { type: 'string', description: 'The animal, one or two words' },
    concept: { type: 'string', description: 'One or two sentences on the design idea, written for a parent and child' },
  };
  const nested: Record<string, Record<string, any>> = {};
  for (const f of FIELDS) {
    const s = f.kind === 'num' ? { type: 'number', description: `${f.min} to ${f.max}. ${f.hint}` }
      : f.kind === 'enum' ? { type: 'string', enum: [...f.options], description: f.hint }
      : { type: 'boolean', description: f.hint };
    const [a, b] = f.path.split('.');
    if (b) (nested[a] ??= {})[b] = s; else tree[a] = s;
  }
  for (const k in nested) tree[k] = obj(nested[k]);
  tree.colors = obj(Object.fromEntries(SLOTS.map((s) => [s, { type: 'string', description: 'Hex colour like #a1b2c3' }])));
  const n = (description: string) => ({ type: 'number', description });
  tree.extras = {
    type: 'array',
    description: `Up to ${MAX_EXTRAS} freeform parts for features no other field covers. Usually empty`,
    items: obj({
      label: { type: 'string', description: 'What it is, for example "gill frond"' },
      on: { type: 'string', enum: ['head', 'body'] },
      shape: { type: 'string', enum: ['ball', 'cone', 'rod', 'disc'] },
      x: n('-1 to 1, direction from the centre of the part to where this attaches. +x is the right of the image'),
      y: n('-1 (front, facing the viewer) to 1 (back)'),
      z: n('-1 (down) to 1 (up)'),
      dx: n('-1 to 1, direction it points'), dy: n('-1 to 1'), dz: n('-1 to 1'),
      size: n('1.5 to 10, radius in mm'),
      length: n('0 to 26, mm, for cone and rod'),
      color: { type: 'string', enum: [...SLOTS] },
      mirror: { type: 'boolean', description: 'Also add a copy on the other side' },
    }),
  };
  return obj(tree);
}
