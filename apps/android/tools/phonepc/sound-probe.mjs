// Throwaway: which recordings on the emulator hear what is injected, and which playbacks leave it.
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { say, ear } from './emulator-sound.mjs';
const [, , live, out] = process.argv, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const RATE = 24000, tone = Int16Array.from({ length: 3 * RATE }, (_, at) => 12000 * Math.sin(at / RATE * 2 * Math.PI * 440));
const C = (name, inRate, preset, outRate, listen, busy = false) => ({ name, inRate, preset, outRate, listen, busy });
const cases = [
  C('native: 16k voice recognition', 16000, 6, 0, false), C('48k voice recognition', 48000, 6, 0, false), C('48k camcorder (page)', 48000, 5, 0, false),
  C('48k voice communication', 48000, 7, 0, false), C('16k camcorder', 16000, 5, 0, false), C('24k voice recognition', 24000, 6, 0, false), C('44.1k camcorder', 44100, 5, 0, false),
  C('only out', 0, 0, 48000, true), C('only out, nobody listens', 0, 0, 48000, false), C('only out, again', 0, 0, 48000, true),
  C('native + out', 16000, 6, 48000, false), C('native + out + ear', 16000, 6, 48000, true), C('page + out', 48000, 5, 48000, false), C('page + out + ear', 48000, 5, 48000, true),
  C('page + ear, no out', 48000, 5, 0, true), C('native again', 16000, 6, 0, false), C('page again', 48000, 5, 0, false),
  C('native, busy phone', 16000, 6, 0, false, true), C('page + out + ear, busy phone', 48000, 5, 48000, true, true), C('native + out + ear, busy phone', 16000, 6, 48000, true, true),
];
const adb = (...args) => {
  const child = spawn('adb', args); let text = '';
  child.stdout.on('data', (some) => { text += some; }); child.stderr.on('data', (some) => { text += some; });
  return new Promise((resolve) => child.on('close', () => resolve(text.trim())));
};
const errors = () => { const text = readFileSync(live, 'utf8'); return [/pcm_readi failed/g, /pcm_writei failed/g].map((what) => (text.match(what) ?? []).length); };
const rows = [];
for (const one of cases) {
  const busy = one.busy ? adb('shell', 'for i in 1 2 3 4 5 6; do timeout 14 sh -c "while :; do :; done" & done; wait') : undefined;
  if (busy) await sleep(1500);
  const before = errors(), stop = one.listen ? ear(RATE) : undefined;
  const phone = adb('shell', `/data/local/tmp/probe ${one.inRate} ${one.preset} ${one.outRate} 1 9`);
  await sleep(2500);
  const began = Date.now(), took = () => `after ${Date.now() - began} ms`;
  const said = one.inRate ? await Promise.race([say(tone, RATE).then(() => `taken ${took()}`, (error) => `NOT taken ${took()}: ${error.message}`), sleep(25_000).then(() => 'no end')]) : '-';
  const heard = await Promise.race([phone, sleep(20_000).then(() => 'the probe did not end')]);
  let left = '-';
  if (stop) {
    const back = stop(); let loud = 0;
    for (let at = 0; at + 480 <= back.length; at += 480) if (back.subarray(at, at + 480).some((value) => Math.abs(value) > 800)) loud += 20;
    left = `${Math.round(back.length / RATE * 1000)} ms came out, loud ${loud} ms`;
  }
  await sleep(4500); await busy;
  const after = errors();
  const row = `${one.name} | ${heard} | said: ${said} | ear: ${left} | errors r${after[0] - before[0]} w${after[1] - before[1]}`;
  rows.push(row); console.log(row); writeFileSync(out, rows.join('\n'));
}
process.exit(0);
