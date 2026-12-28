/**
 * Hears fidget clicks in raw microphone samples. No browser APIs, so it can be tested with made-up sound.
 *
 * A click is a sudden jump in level that dies away within about 50 ms. That alone rejects speech and hum.
 * A SoundProfile, learned from a few presses, then rejects knocks that sound different from this fidget,
 * and keeps the release of the button from counting as a second click.
 */
export interface SoundProfile {
  /** Average spectrum of a press: level in each band relative to the mean, in dB. */
  shape: number[];
  /** How far from `shape` a sound may be, in dB. */
  tolerance: number;
  /** Quietest sound to accept, in dB. */
  minLevel: number;
  /** After a click, ignore everything for this long. Covers the release. */
  deadMs: number;
}
export interface Hit { ms: number; level: number; shape: number[] }

const FFT = 1024, HOP_MS = 4, DECAY_MS = 48, EDGES = [300, 600, 1000, 1600, 2400, 3400, 4800, 6600, 9000, 12000];
export const PRESSES = 8;
/** Pressing slower than this during calibration keeps the presses apart. */
export const PRESS_GAP_MS = 400;
const db = (x: number) => 10 * Math.log10(x + 1e-12);

export class Detector {
  private hop: number;
  private frame: number[] = [];
  private last = 0;
  private floor = 1e-7;
  private samples = 0;
  private history: number[] = [];
  private pending: { at: number; peak: number; tail: number[]; frames: number; audio: number[] } | null = null;

  constructor(private rate: number, private onHit: (h: Hit) => void) { this.hop = Math.round((rate * HOP_MS) / 1000); }

  push(block: Float32Array) {
    for (const x of block) {
      this.frame.push(x);
      if (this.frame.length === this.hop) { this.step(this.frame); this.frame = []; }
    }
  }

  private step(frame: number[]) {
    this.samples += frame.length;
    let e = 0;
    // First difference: takes out rumble and handling noise, keeps the sharp part of a click.
    for (const x of frame) { const d = x - this.last; e += d * d; this.last = x; }
    e /= frame.length;
    const p = this.pending;
    if (!p) {
      if (e > this.floor * 16 && e > 2e-8) {
        // Keep the frame before as well, since a click may start at its very end.
        this.pending = { at: this.samples - frame.length, peak: e, tail: [], frames: 0, audio: [...this.history, ...frame] };
      } else this.floor += (e - this.floor) * (e > this.floor ? 0.02 : 0.1);
      this.history = frame;
      return;
    }
    p.frames++;
    p.audio.push(...frame);
    if (p.frames <= 4) p.peak = Math.max(p.peak, e);
    if (p.frames * HOP_MS > DECAY_MS - 16) p.tail.push(e);
    if (p.frames * HOP_MS < DECAY_MS) return;
    this.pending = null;
    this.history = frame;
    const tail = p.tail.reduce((a, b) => a + b, 0) / p.tail.length;
    if (tail < p.peak * 0.12) this.onHit({ ms: (p.at / this.rate) * 1000, level: db(p.peak), shape: spectrum(p.audio, this.rate) });
    // Still loud: a steady sound has started. Take it as the new background.
    else this.floor = Math.max(this.floor, tail);
  }
}

/** Counts the hits that match a profile. `sensitivity` runs from -1 (strict) to 1 (generous). */
export class Counter {
  private until = -Infinity;
  sensitivity = 0;
  constructor(private profile: SoundProfile, private onClick: () => void) {}
  hit(h: Hit) {
    if (h.ms < this.until || !matches(h, this.profile, this.sensitivity)) return;
    this.until = h.ms + this.profile.deadMs;
    this.onClick();
  }
}

export function matches(h: Hit, p: SoundProfile, sensitivity = 0) {
  return h.level >= p.minLevel - sensitivity * 8 && distance(h.shape, p.shape) <= p.tolerance * (1 + sensitivity * 0.5);
}

/** Sort hits into presses. A press and its release land in the same group. */
export function groupPresses(hits: Hit[]): Hit[][] {
  const groups: Hit[][] = [];
  for (const h of hits) {
    const g = groups.at(-1);
    if (g && h.ms - g[0].ms < PRESS_GAP_MS) g.push(h); else groups.push([h]);
  }
  return groups;
}

export function learn(hits: Hit[]): SoundProfile {
  const groups = groupPresses(hits);
  if (!groups.length) throw new Error('No clicks heard');
  const loudest = groups.map((g) => g.reduce((a, b) => (b.level > a.level ? b : a)));
  // The median shrugs off a stray knock among the presses.
  const shape = loudest[0].shape.map((_, i) => median(loudest.map((h) => h.shape[i])));
  const tolerance = clamp(median(loudest.map((h) => distance(h.shape, shape))) * 2.5, 5, 10);
  const profile: SoundProfile = { shape, tolerance, minLevel: median(loudest.map((h) => h.level)) - 12, deadMs: 0 };
  const spans = groups.map((g) => { const m = g.filter((h) => matches(h, profile)); return m.length ? m.at(-1)!.ms - m[0].ms : 0; });
  profile.deadMs = clamp(median(spans) + 40, 90, 300);
  return profile;
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
function median(v: number[]) { const s = [...v].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }
function distance(a: number[], b: number[]) { return Math.sqrt(a.reduce((s, x, i) => s + (x - b[i]) ** 2, 0) / a.length); }

function spectrum(audio: number[], rate: number): number[] {
  const re = new Float64Array(FFT), im = new Float64Array(FFT);
  const n = Math.min(audio.length, FFT);
  for (let i = 0; i < n; i++) re[i] = audio[i] * (0.5 + 0.5 * Math.cos((Math.PI * i) / n));
  fft(re, im);
  const bands = EDGES.slice(1).map((hi, b) => {
    const from = Math.max(1, Math.floor((EDGES[b] * FFT) / rate)), to = Math.min(FFT / 2, Math.max(from + 1, Math.floor((hi * FFT) / rate)));
    let s = 0;
    for (let i = from; i < to; i++) s += re[i] ** 2 + im[i] ** 2;
    return s / Math.max(1, to - from);
  });
  // Bands far below the loudest are mostly room noise, so they are levelled off.
  const top = Math.max(...bands), v = bands.map((x) => Math.max(db(x), db(top) - 30));
  const mean = v.reduce((a, b) => a + b, 0) / v.length;
  return v.map((x) => Math.round((x - mean) * 10) / 10);
}

function fft(re: Float64Array, im: Float64Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = (-2 * Math.PI) / len;
    for (let i = 0; i < n; i += len) for (let k = 0; k < len / 2; k++) {
      const c = Math.cos(a * k), s = Math.sin(a * k), p = i + k, q = p + len / 2;
      const x = re[q] * c - im[q] * s, y = re[q] * s + im[q] * c;
      re[q] = re[p] - x; im[q] = im[p] - y; re[p] += x; im[p] += y;
    }
  }
}
