// How res/raw/call_chime.wav was made (09.12.2026): synthesised by apps/desktop/src/shared/model/ringtone.ts – three soft
// sine "marimba" notes, no sample from anywhere, so the file is ours. Run from apps/android: node tools/make-call-chime.mjs
// It writes the WAV (16 kHz, mono, 16 bit, one 3 s period: chime + pause) and prints peak and RMS.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CHIME_RATE, renderChime, wavBytes } from '../../desktop/src/shared/model/ringtone.ts';

const samples = renderChime(CHIME_RATE);
const out = fileURLToPath(new URL('../app/src/main/res/raw/call_chime.wav', import.meta.url));
writeFileSync(out, wavBytes(samples, CHIME_RATE));
let peak = 0, sum = 0;
for (const value of samples) { peak = Math.max(peak, Math.abs(value)); sum += value * value; }
console.log(`${out}: ${samples.length} samples, peak ${(20 * Math.log10(peak)).toFixed(1)} dBFS, rms ${(20 * Math.log10(Math.sqrt(sum / samples.length))).toFixed(1)} dBFS`);
