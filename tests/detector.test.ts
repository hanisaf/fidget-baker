import { expect, test } from 'vitest';
import { Counter, Detector, PRESSES, groupPresses, learn, type Hit, type SoundProfile } from '../src/club/detector.ts';

const RATE = 48000;
/** Repeatable random numbers, so a failure can be reproduced. */
function rng(seed: number) { return () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; }; }
function room(seconds: number, noise: number, seed = 1) {
  const r = rng(seed), a = new Float32Array(seconds * RATE);
  for (let i = 0; i < a.length; i++) a[i] = (r() * 2 - 1) * noise;
  return a;
}
function knock(a: Float32Array, at: number, freq: number, gain: number, decay = 0.005) {
  const from = Math.round(at * RATE);
  for (let i = 0; i < RATE * 0.05 && from + i < a.length; i++) a[from + i] += gain * Math.exp(-i / RATE / decay) * Math.sin((2 * Math.PI * freq * i) / RATE);
}
/** A press, then a quieter release. */
function press(a: Float32Array, at: number, hold = 0.1, gain = 0.3) {
  knock(a, at, 4300, gain); knock(a, at, 1500, gain * 0.5, 0.008);
  knock(a, at + hold, 4300, gain * 0.5); knock(a, at + hold, 1500, gain * 0.25, 0.008);
}
function hear(a: Float32Array): Hit[] {
  const hits: Hit[] = [], d = new Detector(RATE, (h) => hits.push(h));
  for (let i = 0; i < a.length; i += 1024) d.push(a.subarray(i, i + 1024));
  return hits;
}
function count(a: Float32Array, p: SoundProfile) { let n = 0; const c = new Counter(p, () => n++); hear(a).forEach((h) => c.hit(h)); return n; }
function calibrate(noise = 0.001) {
  const a = room(PRESSES + 1, noise);
  for (let i = 0; i < PRESSES; i++) press(a, 0.5 + i, 0.09 + (i % 3) * 0.01, 0.25 + (i % 4) * 0.03);
  const hits = hear(a);
  expect(groupPresses(hits)).toHaveLength(PRESSES);
  return learn(hits);
}

test('counts each press once, not the release', () => {
  const a = room(12, 0.001, 7);
  for (let i = 0; i < 40; i++) press(a, 0.5 + i * 0.27, 0.1);
  expect(count(a, calibrate())).toBe(40);
});
test('still counts in a noisier room', () => {
  const a = room(12, 0.006, 9);
  for (let i = 0; i < 20; i++) press(a, 0.5 + i * 0.5);
  expect(count(a, calibrate(0.004))).toBe(20);
});
test('silence, hum and voice-like sound count nothing', () => {
  const p = calibrate();
  expect(count(room(5, 0.004, 3), p)).toBe(0);
  const a = room(6, 0.001, 4);
  for (let s = 0; s < 5; s++) for (let i = 0; i < RATE * 0.4; i++) {
    const t = i / RATE, env = Math.min(1, t / 0.01) * Math.min(1, (0.4 - t) / 0.05);
    for (let k = 1; k < 20; k++) a[Math.round((0.5 + s) * RATE) + i] += (env * 0.2 * Math.sin(2 * Math.PI * 140 * k * t)) / k;
  }
  expect(count(a, p)).toBe(0);
});
test('a knock that sounds different is ignored', () => {
  const a = room(6, 0.001, 5);
  for (let i = 0; i < 8; i++) knock(a, 0.5 + i * 0.6, 500, 0.6, 0.007);
  expect(hear(a).length).toBeGreaterThan(0);
  expect(count(a, calibrate())).toBe(0);
});
test('survives a stray knock while learning', () => {
  const a = room(PRESSES + 2, 0.001);
  for (let i = 0; i < PRESSES - 1; i++) press(a, 0.5 + i);
  knock(a, PRESSES + 0.5, 500, 0.5);
  const b = room(6, 0.001, 8);
  for (let i = 0; i < 10; i++) press(b, 0.5 + i * 0.5);
  expect(count(b, learn(hear(a)))).toBe(10);
});
