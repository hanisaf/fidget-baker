/**
 * MX-style switch dimensions in mm, measured from the top of the plate.
 * 3.3 pins + 5.0 below plate + 6.6 housing + 3.6 stem = 18.5, the overall
 * height on Cherry's drawings. Published stem cross sizes vary by about
 * 0.1 mm between sources, which is why the stem fit is adjustable.
 */
export const MX = {
  cutout: 14.0,
  plate: 1.5,
  flange: 15.6,
  below: 5.0,
  pins: 3.3,
  housingTop: 6.6,
  stemTop: 10.2,
  travel: 4.0,
  crossLength: 4.0,
  crossX: 1.3,
  crossY: 1.1,
} as const;

/** Outside of the post that grips the stem. It has to pass through the opening in the switch housing. */
export const POST = { x: 6.5, y: 5, r: 1 } as const;

/** Bottom of the pressed part at rest. Level with the stem post, so it prints flat without supports. */
export const CAP_Z = 6.8;
/** Free space kept around the moving part. */
export const CLEARANCE = 0.5;
export const CHAMBER_DEPTH = MX.below + MX.pins + 1;

export interface Fit { hole: number; stem: number }
export const DEFAULT_FIT: Fit = { hole: 0.05, stem: 0.05 };

export interface SwitchKind {
  id: string; name: string; feel: string; color: string;
  /** Force curve on the way down: [travel mm, force g]. Representative, not a datasheet. */
  down: [number, number][];
  actuation: number; reset: number; click: boolean; quiet: boolean;
  note: string;
}
export const SWITCHES: SwitchKind[] = [
  { id: 'blue', name: 'Blue', feel: 'Clicky', color: '#2f7fd1', click: true, quiet: false, actuation: 2.2, reset: 1.5,
    down: [[0, 32], [1.2, 50], [1.8, 60], [2.2, 44], [3.2, 54], [3.85, 62], [4, 110]], note: 'A sharp click on every press. The classic fidget choice, and the loudest.' },
  { id: 'brown', name: 'Brown', feel: 'Tactile', color: '#8a5a3c', click: false, quiet: false, actuation: 2, reset: 1.8,
    down: [[0, 30], [0.9, 43], [1.5, 55], [2, 45], [3, 51], [3.85, 60], [4, 110]], note: 'A soft bump you can feel, without the click.' },
  { id: 'red', name: 'Red', feel: 'Smooth', color: '#d13b3b', click: false, quiet: false, actuation: 2, reset: 1.8,
    down: [[0, 30], [2, 45], [3.85, 60], [4, 110]], note: 'No bump. Light and easy for small fingers.' },
  { id: 'white', name: 'Box White', feel: 'Crisp click', color: '#e9e9ea', click: true, quiet: false, actuation: 1.8, reset: 1.4,
    down: [[0, 30], [1.1, 45], [1.5, 52], [1.8, 38], [2.8, 47], [3.5, 55], [4, 110]], note: 'A thinner, crisper click, on the way down and on the way up.' },
  { id: 'silent', name: 'Silent Red', feel: 'Quiet', color: '#e79aa8', click: false, quiet: true, actuation: 1.9, reset: 1.7,
    down: [[0, 30], [1.9, 45], [3.4, 57], [4, 100]], note: 'Damped at both ends. The one for classrooms.' },
];

export function forceAt(kind: SwitchKind, x: number): number {
  const c = kind.down;
  if (x <= 0) return 0;
  for (let i = 1; i < c.length; i++) {
    if (x <= c[i][0]) {
      const [x0, f0] = c[i - 1], [x1, f1] = c[i];
      const t = (x - x0) / (x1 - x0);
      return f0 + (f1 - f0) * (t * t * (3 - 2 * t) * 0.5 + t * 0.5);
    }
  }
  return c[c.length - 1][1];
}
