// Optional sonification: each crossed event becomes a short low rumble whose loudness and length grow with
// magnitude. Off by default; turned on by the user (which also satisfies browser autoplay rules).
let ctx: AudioContext | null = null;
let noise: AudioBuffer | null = null;
let lastAt = 0, inFlight = 0;

function ensure() {
  if (typeof window === "undefined") return null;
  if (!ctx) {
    ctx = new AudioContext();
    noise = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate);
    const d = noise.getChannelData(0);
    let b = 0;
    for (let i = 0; i < d.length; i++) { b = 0.985 * b + 0.015 * (Math.random() * 2 - 1); d[i] = b * 6; } // brown-ish noise
  }
  if (ctx.state === "suspended") ctx.resume();
  return ctx;
}

export function unlockSound() { ensure(); }

export function rumble(mag: number) {
  const c = ensure();
  if (!c || !noise || mag < 1.5) return;
  const now = c.currentTime;
  if (inFlight > 10 || (now - lastAt < 0.03 && mag < 4)) return;
  lastAt = now;
  const dur = Math.min(6, 0.25 + 0.35 * Math.max(mag - 1.5, 0) ** 1.3);
  const gain = Math.min(0.9, 0.04 * 10 ** (0.22 * (mag - 2)));
  const src = c.createBufferSource(); src.buffer = noise;
  const lp = c.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 70 + 220 / Math.max(mag - 1, 1);
  const g = c.createGain();
  g.gain.setValueAtTime(0, now); g.gain.linearRampToValueAtTime(gain, now + 0.02 + 0.03 * mag);
  g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
  src.connect(lp).connect(g).connect(c.destination);
  src.start(now, Math.random() * 2, dur + 0.1);
  inFlight++; src.onended = () => { inFlight--; };
}
