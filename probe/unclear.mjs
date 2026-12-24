// THROWAWAY: sounds a person makes that hold no word (task 8.1.12): node probe/unclear.mjs <folder>
// The phone's ear takes each for somebody speaking, and the real hearing writes nothing for it, alone and behind the name (looked at on 23.12.
// with VoiceEar and the real hearing before the first run). A voice behind a wall was no use: the hearing makes words up for that.
import fs from 'node:fs';
import path from 'node:path';

const R = 16_000, out = process.argv[2];
const biquad = (x, f, q) => { // low pass
  const w = 2 * Math.PI * f / R, a = Math.sin(w) / (2 * q), c = Math.cos(w), b = [(1 - c) / 2, 1 - c, (1 - c) / 2], A = [1 + a, -2 * c, 1 - a];
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  return x.map((s) => { const y = (b[0] * s + b[1] * x1 + b[2] * x2 - A[1] * y1 - A[2] * y2) / A[0]; x2 = x1; x1 = s; y2 = y1; y1 = y; return y; });
};
const low = (x, f) => biquad(biquad(biquad(x, f, 0.54), f, 0.707), f, 1.3);
const level = (x, rms) => {
  const top = 0.1 * x.reduce((most, y) => Math.max(most, Math.abs(y)), 0), loud = x.filter((s) => Math.abs(s) > top);
  const now = Math.sqrt(loud.reduce((sum, y) => sum + y * y, 0) / loud.length);
  return x.map((s) => s * rms / now);
};
const cat = (...xs) => Float64Array.from(xs.flatMap((x) => [...x]));
const hum = (seconds, from, to, wobble = 0) => {
  const n = Math.round(seconds * R), o = new Float64Array(n);
  let p = 0;
  for (let i = 0; i < n; i++) {
    const t = i / n;
    p += 2 * Math.PI * (from + (to - from) * t + wobble * Math.sin(12 * t)) / R;
    for (let h = 1; h <= 12; h++) o[i] += Math.sin(p * h) / h ** 1.6;
    o[i] *= Math.min(1, i / 800, (n - i) / 1600);
  }
  return low(o, 320);
};
const sounds = { hum: hum(1.1, 125, 105), hum2: cat(hum(0.35, 130, 120), new Float64Array(1200), hum(0.5, 150, 110)), sing: hum(1.6, 180, 220, 25) };
fs.mkdirSync(out, { recursive: true });
for (const [name, sound] of Object.entries(sounds)) {
  const whole = level(sound, 2300), data = Buffer.alloc(whole.length * 2); // bare 16 bit samples, 16 kHz
  whole.forEach((s, i) => data.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(s))), i * 2));
  fs.writeFileSync(path.join(out, name + '.raw'), data);
}
console.log(Object.keys(sounds).join(' '));
