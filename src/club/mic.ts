import { Detector, type Hit } from './detector.ts';

const WORKLET = `registerProcessor('tap', class extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(1024); this.n = 0; }
  process([input]) {
    if (input[0]) { this.buf.set(input[0], this.n); this.n += input[0].length; if (this.n >= 1024) { this.port.postMessage(this.buf); this.n = 0; } }
    return true;
  }
});`;

/** Listens until stop() is called. Sound is analysed on the phone and never stored or sent. Call from a tap: phones insist. */
export async function listen(onHit: (h: Hit) => void, onLost: () => void): Promise<{ stop(): void }> {
  const ctx = new AudioContext();
  let stream: MediaStream | null = null;
  const stop = () => { stream?.getTracks().forEach((t) => { t.onended = null; t.stop(); }); if (ctx.state !== 'closed') void ctx.close(); };
  try {
    if (!navigator.mediaDevices) throw new Error('The microphone only works on a secure (https) page.');
    // Phone call clean-up treats clicks as noise and removes them, so it is turned off.
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
    await ctx.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url));
    await ctx.resume();
    const node = new AudioWorkletNode(ctx, 'tap', { numberOfOutputs: 0 }), detector = new Detector(ctx.sampleRate, onHit);
    node.port.onmessage = (e) => detector.push(e.data);
    ctx.createMediaStreamSource(stream).connect(node);
    stream.getTracks().forEach((t) => { t.onended = () => { stop(); onLost(); }; });
    return { stop };
  } catch (e) {
    stop();
    if ((e as Error).name === 'NotAllowedError') throw new Error('Microphone access is off. Allow it for this site in your browser settings, then try again.');
    if ((e as Error).name === 'NotFoundError') throw new Error('No microphone found on this device.');
    throw e;
  }
}
