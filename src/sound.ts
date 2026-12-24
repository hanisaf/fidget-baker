/** Switch sounds, synthesised. A heavier button gives a deeper, softer bottom-out. */
import type { SwitchKind } from './switch.ts';
let ctx: AudioContext | null = null;
let noise: AudioBuffer;
export const sound = { on: true };

function audio(): AudioContext {
  if (!ctx) {
    ctx = new AudioContext();
    noise = ctx.createBuffer(1, ctx.sampleRate * 0.25, ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}
function burst(freq: number, q: number, gain: number, decay: number, delay = 0) {
  const a = audio(), t = a.currentTime + delay;
  const src = a.createBufferSource(); src.buffer = noise;
  const f = a.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq * (0.97 + Math.random() * 0.06); f.Q.value = q;
  const g = a.createGain(); g.gain.setValueAtTime(gain * (0.9 + Math.random() * 0.2), t); g.gain.exponentialRampToValueAtTime(1e-4, t + decay);
  src.connect(f).connect(g).connect(a.destination); src.start(t, Math.random() * 0.1, decay + 0.02);
}
function body(freq: number, gain: number, decay: number) {
  const a = audio(), t = a.currentTime;
  const o = a.createOscillator(); o.type = 'triangle'; o.frequency.setValueAtTime(freq * 1.25, t); o.frequency.exponentialRampToValueAtTime(freq, t + 0.02);
  const g = a.createGain(); g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(1e-4, t + decay);
  o.connect(g).connect(a.destination); o.start(t); o.stop(t + decay + 0.02);
}
export function play(event: 'actuate' | 'reset' | 'bottom' | 'top', k: SwitchKind, buttonGrams: number) {
  if (!sound.on) return;
  const soft = k.quiet ? 0.22 : 1;
  if (event === 'actuate' && k.click) { burst(k.id === 'white' ? 5600 : 4300, 5, 1.5, 0.018); burst(2600, 3, 0.7, 0.03, 0.004); }
  else if (event === 'actuate' && k.id === 'brown') burst(1500, 2, 0.12, 0.02);
  else if (event === 'reset' && k.id === 'white') { burst(6100, 5, 1.1, 0.015); burst(3000, 3, 0.5, 0.02, 0.003); }
  else if (event === 'bottom') { const f = 330 / Math.cbrt(Math.max(4, buttonGrams) / 10); body(f, 0.32 * soft, 0.07); burst(k.quiet ? 600 : 1500, 1.2, 0.9 * soft, 0.035); }
  else if (event === 'top') { burst(k.quiet ? 800 : 2300, 1.6, 0.45 * soft, 0.028); body(480, 0.08 * soft, 0.035); }
}
