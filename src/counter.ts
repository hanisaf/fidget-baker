/**
 * Room for the click counter: an NFC tag, a board and a battery. See
 * hardware/README.md for the circuit. All in real mm, whatever size the animal
 * is, because the electronics never change size. There are two ways:
 *
 * - `base`: a cup screwed under any animal. It prints open side up, and the body
 *   prints flat on a new foot.
 * - `inside`: a hollow in a large body. The bottom slice of the animal is the
 *   lid. The hollow has a sloped ceiling, so it needs no supports.
 */
import type { CrossSection, Manifold as M, ManifoldToplevel } from 'manifold-3d';
import type { Bag } from './engine.ts';
import { CHAMBER_DEPTH } from './switch.ts';

export const CUP = {
  /** The outline is a rounded square at least this wide, grown where the animal's feet need it. */
  side: 37, corner: 6,
  /** Room for the 32 mm board with a CR2032, or a XIAO without header pins and a thin LiPo. */
  bay: 33, height: 7.5,
  /** Recess for a 25 mm coin tag, with this much plastic between it and the phone. */
  tag: 26, tagDepth: 1.2, floor: 1,
  /** Foot added under the body, which also covers its lowest millimetre. */
  foot: 3, overlap: 1,
  /** Four M2 x 8 screws from below. The holes in the body are small, so the screws cut their own thread. */
  screwAt: 14.3, screwHead: 4.2, screwHole: 2.4, screwPilot: 1.7, screwBite: 3.2, screwSeat: 5,
} as const;
export const INSIDE = {
  /** Thickness of the lid. The tag sits in it with `CUP.floor` below. */
  lid: 2.6, bay: 27, height: 7, board: 26, tag: 25.6,
  /** Two M2 x 8 screws, either side of the hollow, each in a small rounded haunch. */
  screwAt: 15.9, haunch: 3.2, headDepth: 1.6, pilotDepth: 7.4,
  /** Least outside radius of the body around the hollow. */
  core: 15.2,
} as const;
/** How far below the switch plate the table must be for the hollow to clear the switch pins. */
export const INSIDE_DEPTH = CHAMBER_DEPTH + INSIDE.height + INSIDE.lid;

/** Height of the cup by itself. */
export const CUP_HEIGHT = CUP.floor + CUP.tagDepth + CUP.height;

export interface CounterParts {
  /** Solid added under the body, before `holes` are cut. */
  foot: M;
  /** Cut from the body and its foot: the way through to the switch pins, and the screws. */
  holes: M;
  cup: M;
  /** Underside of the body with its foot. The cup starts here and goes down. */
  joint: number;
}

export function counterParts(w: ManifoldToplevel, bag: Bag, body: M, ground: number, chamber: { side: number; bottom: number }): CounterParts {
  const { Manifold, CrossSection } = w;
  const flat: CrossSection[] = [];
  const keep = (c: CrossSection) => { flat.push(c); return c; };
  try {
    const joint = ground - CUP.foot, bottom = joint - CUP_HEIGHT, top = ground + CUP.overlap;
    const inner = CUP.side - 2 * CUP.corner;
    const square = keep(keep(CrossSection.square([inner, inner], true)).offset(CUP.corner, 'Round', 2, 64));
    // Wide enough for everything that used to stand on the table.
    const feet = keep(keep(body.slice(ground + 0.4)).offset(1, 'Round', 2, 32));
    const outline = keep(CrossSection.hull([square, feet]));
    const slab = (inset: number, z0: number, z1: number) =>
      bag.add(bag.add((inset ? keep(outline.offset(-inset, 'Round', 2, 64)) : outline).extrude(z1 - z0)).translate([0, 0, z0]));
    const tube = (d: number, z0: number, z1: number, x = 0, y = 0) => bag.add(bag.add(Manifold.cylinder(z1 - z0, d / 2, d / 2, d > 10 ? 96 : 32)).translate([x, y, z0]));
    const corners = [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([x, y]) => [x * CUP.screwAt, y * CUP.screwAt] as const);

    const foot = bag.add(Manifold.hull([slab(0, joint, top - 1), slab(1, top - 0.05, top)]));
    const holes = bag.add(Manifold.union([
      bag.add(bag.add(Manifold.cube([chamber.side, chamber.side, chamber.bottom - joint + 2], true)).translate([0, 0, (chamber.bottom + joint) / 2])),
      ...corners.map(([x, y]) => tube(CUP.screwPilot, joint - 1, joint + CUP.screwBite, x, y)),
    ]));

    const shell = bag.add(Manifold.hull([slab(0.6, bottom, bottom + 0.05), slab(0, bottom + 0.6, joint)]));
    const shelf = joint - CUP.height;
    const cup = bag.add(shell.subtract(bag.add(Manifold.union([
      tube(CUP.bay, shelf, joint + 1),
      tube(CUP.tag, shelf - CUP.tagDepth, shelf + 1),
      // A notch to get a fingernail or tweezers under the tag.
      tube(6, shelf - CUP.tagDepth, shelf + 1, CUP.tag / 2, 0),
      ...corners.flatMap(([x, y]) => [tube(CUP.screwHole, bottom - 1, joint + 1, x, y), tube(CUP.screwHead, bottom - 1, joint - CUP.screwSeat, x, y)]),
    ]))));
    return { foot, holes, cup, joint };
  } finally { for (const c of flat) c.delete(); }
}

/** What to cut from a body with the counter inside, and from the slice below `joint` that becomes its lid. */
export function insideParts(w: ManifoldToplevel, bag: Bag, ground: number, chamber: number): { hollow: M; lidHoles: M; joint: number } {
  const { Manifold } = w;
  const joint = ground + INSIDE.lid, top = joint + INSIDE.height, r = INSIDE.bay / 2;
  const tube = (d: number, z0: number, z1: number, x = 0, y = 0) => bag.add(bag.add(Manifold.cylinder(z1 - z0, d / 2, d / 2, d > 10 ? 96 : 32)).translate([x, y, z0]));
  const sides = [-INSIDE.screwAt, INSIDE.screwAt];
  // 45 degrees up to the width of the chamber above.
  const slope = bag.add(bag.add(Manifold.cylinder(r - chamber / 2, r, chamber / 2, 96)).translate([0, 0, top - 0.01]));
  const hollow = bag.add(Manifold.union([
    tube(INSIDE.bay, joint - 1, top), slope,
    // Joins the hollow to the chamber on tall bodies, where they do not meet by themselves.
    bag.add(bag.add(Manifold.cube([chamber, chamber, Math.max(0.1, -CHAMBER_DEPTH - top + 1)], true)).translate([0, 0, (top - CHAMBER_DEPTH) / 2])),
    ...sides.map((x) => tube(CUP.screwPilot, joint - 1, joint + INSIDE.pilotDepth, x)),
  ]));
  const lidHoles = bag.add(Manifold.union([
    tube(INSIDE.tag, ground + CUP.floor, joint + 1),
    tube(4, ground + CUP.floor, joint + 1, 0, 12),
    ...sides.flatMap((x) => [tube(CUP.screwHole, ground - 1, joint + 1, x), tube(CUP.screwHead, ground - 1, ground + INSIDE.headDepth, x)]),
  ]));
  return { hollow, lidHoles, joint };
}
