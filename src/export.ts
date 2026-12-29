/** Print files: binary STL and multi-colour 3MF, laid flat on the bed. */
import { strToU8, zipSync, type Zippable } from 'fflate';
import type { Manifold as M } from 'manifold-3d';
import { CUP, INSIDE } from './counter.ts';
import { counterOf } from './critter.ts';
import { bedOf, partsOf, rawMesh, type PartSolid, type Solids } from './engine.ts';
import type { FidgetSpec, PartId, Slot } from './spec.ts';

export function stl(m: M, drop = 0): Uint8Array {
  const { v, t } = rawMesh(m);
  const n = t.length / 3;
  const buf = new ArrayBuffer(84 + n * 50), d = new DataView(buf);
  d.setUint32(80, n, true);
  for (let i = 0, o = 84; i < n; i++, o += 50) {
    const p = [0, 1, 2].map((k) => { const j = t[i * 3 + k] * 3; return [v[j], v[j + 1], v[j + 2] - drop]; });
    const [a, b, c] = p;
    const e = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], f = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const nx = e[1] * f[2] - e[2] * f[1], ny = e[2] * f[0] - e[0] * f[2], nz = e[0] * f[1] - e[1] * f[0], l = Math.hypot(nx, ny, nz) || 1;
    [nx / l, ny / l, nz / l, ...a, ...b, ...c].forEach((x, k) => d.setFloat32(o + k * 4, x, true));
  }
  return new Uint8Array(buf);
}

const partName = (s: Solids, id: PartId) => (id === 'cap' ? 'Button' : id === 'base' ? 'Body' : s.counter === 'inside' ? 'Lid' : 'Counter base');
const esc = (s: string) => s.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);
const SLOT_NAMES: Record<Slot, string> = { main: 'Main', light: 'Light', accent: 'Accent', dark: 'Dark' };

/**
 * Each colour is its own closed solid inside one multi-part object, so slicers
 * can give each a filament. Colours are also stored as base materials.
 */
export function threeMf(s: Solids, spec: FidgetSpec): Uint8Array {
  const slots = Object.keys(SLOT_NAMES) as Slot[];
  const chunks: string[] = [`<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">\n<metadata name="Title">${esc(spec.name)}</metadata>\n<metadata name="Application">Fidget Baker</metadata>\n<resources>\n<basematerials id="1">`];
  for (const k of slots) chunks.push(`<base name="${SLOT_NAMES[k]}" displaycolor="${spec.colors[k].toUpperCase()}FF"/>`);
  chunks.push('</basematerials>\n');
  let id = 2;
  const items: string[] = [];
  const A = s.cap.whole.boundingBox(), B = s.base.whole.boundingBox();
  for (const part of [s.base, s.cap, ...(s.cup ? [s.cup] : [])]) {
    const label = partName(s, part.id);
    const ids: number[] = [];
    for (const r of part.regions) {
      const { v, t } = rawMesh(r.solid);
      chunks.push(`<object id="${id}" type="model" name="${label} ${SLOT_NAMES[r.slot]}" pid="1" pindex="${slots.indexOf(r.slot)}"><mesh><vertices>`);
      let x = '';
      for (let i = 0; i < v.length; i += 3) x += `<vertex x="${+v[i].toFixed(5)}" y="${+v[i + 1].toFixed(5)}" z="${+v[i + 2].toFixed(5)}"/>`;
      chunks.push(x, '</vertices><triangles>');
      x = '';
      for (let i = 0; i < t.length; i += 3) x += `<triangle v1="${t[i]}" v2="${t[i + 1]}" v3="${t[i + 2]}"/>`;
      chunks.push(x, '</triangles></mesh></object>\n');
      ids.push(id++);
    }
    chunks.push(`<object id="${id}" type="model" name="${esc(spec.name)} ${label}"><components>${ids.map((i) => `<component objectid="${i}"/>`).join('')}</components></object>\n`);
    // Side by side with an 8 mm gap, around the middle of a 256 mm bed.
    const dx = part.id === 'cap' ? 128 + 4 - A.min[0] : part.id === 'base' ? 128 - 4 - B.max[0] : 128 - 12 - B.max[0] + B.min[0] - part.whole.boundingBox().max[0];
    items.push(`<item objectid="${id}" transform="1 0 0 0 1 0 0 0 1 ${dx.toFixed(3)} 128 ${(-bedOf(s, part.id)).toFixed(3)}"/>`);
    id++;
  }
  chunks.push(`</resources>\n<build>${items.join('')}</build>\n</model>`);
  return zipSync({
    '[Content_Types].xml': strToU8('<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>'),
    '_rels/.rels': strToU8('<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>'),
    '3D/3dmodel.model': strToU8(chunks.join('')),
  }, { level: 6 });
}

export const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'fidget';

export function stlZip(s: Solids, spec: FidgetSpec, fitTest: Uint8Array): Uint8Array {
  const n = slug(spec.name);
  const file = (p: PartSolid) => `${n}-${slug(partName(s, p.id))}`;
  const files: Zippable = {
    ...Object.fromEntries(partsOf(s).map((p) => [`${file(p)}.stl`, stl(p.whole, bedOf(s, p.id))])),
    'fit-test.stl': fitTest,
    [`${n}.fidget.json`]: strToU8(JSON.stringify(spec, null, 2)),
    'README.txt': strToU8(guide(spec)),
  };
  for (const p of partsOf(s)) for (const r of p.regions) files[`by-colour/${file(p)}-${r.slot}.stl`] = stl(r.solid, bedOf(s, p.id));
  return zipSync(files, { level: 6 });
}

export const guide = (spec: FidgetSpec) => `${spec.name.toLowerCase().includes(spec.species.toLowerCase()) ? spec.name : `${spec.name} the ${spec.species}`}
Made with Fidget Baker

YOU NEED
- 1 MX-style mechanical switch (3 or 5 pin, any colour)
- PLA or PETG
${counterOf(spec) === 'none' ? '' : `- For the click counter: a 25 mm coin NFC tag and ${counterOf(spec) === 'base' ? 'four' : 'two'} M2 x 8 screws, pan head, up to 4 mm wide
`}
PRINT
1. Print fit-test.stl first. The switch should click into the frame, and one of the
   three small bridges should push onto the stem firmly by hand and stay on. The
   grooves on top count them: 1 is tightest, 3 is loosest. Each step is 0.05 mm of
   stem fit. Print them as they lie, without supports.
2. If the middle bridge is not the best one, change Stem fit in the app and export again.
3. Print the body and the button as they lie, flat side down.
   0.16 to 0.2 mm layers, 3 walls, 15% infill. The switch cavity bridges on its own.
   Block supports inside the switch cavity.

ASSEMBLE
1. Press the switch into the body, pins down, until both clips snap.
2. Push the button onto the stem. Line up the cross. It grips like a keycap, without glue.
3. For a child, put a drop of glue on the stem post and on the switch rim, and let it cure.
${counterOf(spec) === 'base' ? `
COUNTER BASE
1. Print the counter base as it lies, open side up, without supports.
2. Lay the tag in the round recess in the floor. It is ${CUP.floor} mm from the table there. The notch
   is for lifting it out again. A dab of tape stops it rattling.
3. The board and battery go on top, up to ${CUP.height} mm high and ${CUP.bay - 1} mm across. The switch pins
   can be reached through the hole under the body.
4. Hold the cup under the body and put the four screws in from below. They cut their own
   thread, so stop as soon as they are snug.
` : counterOf(spec) === 'inside' ? `
COUNTER INSIDE
1. Print the lid as it lies, recess up, without supports. It is the bottom slice of the animal.
2. Lay the tag in the round recess in the lid. It is ${CUP.floor} mm from the table there.
3. The board and battery go in the hollow, up to ${INSIDE.height} mm high and ${INSIDE.board} mm across. The switch pins
   can be reached through it. Keep supports out of the hollow, its ceiling is sloped.
4. Put the lid on and the two screws in from below. They cut their own thread, so stop as
   soon as they are snug.
` : ''}${counterOf(spec) === 'none' ? '' : `
A swallowed coin cell can kill a child within hours. Never leave the battery uncovered or the
screws loose around children.
`}
SAFETY
Contains small parts (the switch). Not for children under 3, or for any child who still
puts toys in their mouth. Pull hard on every part before handing it over. This design has
not been tested or certified against any toy safety standard.
`;
