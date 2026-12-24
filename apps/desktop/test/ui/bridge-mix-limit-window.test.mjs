// The limiter in front of both mixes of a call's seat in an outside meeting (src/ui/meeting/mix-limit.ts, bridge-page.ts),
// measured in real Electron's Web Audio, offline: two voices at once no longer go past full scale – the 16-bit sound the mix
// sends on would clip there –, and one voice alone comes out as loud as it went in. The limiter is bundled by the test
// (esbuild); no app, no profile, no sound device.
// Owns: these measurements. Never: the mixes' sources or where they go.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { _electron as electron } from 'playwright-core';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
const HARNESS = `const { app, BrowserWindow } = require('electron');
app.setPath('userData', process.env.MIX_TEST_DATA);
app.whenReady().then(() => new BrowserWindow({ show: false }).loadURL('data:text/html,<title>mix</title>'));
app.on('window-all-closed', () => app.quit());
`;
// Hz, as the bridge's window test: the call's person, a web guest
const INSIDE = 1310;
const GUEST = 2870;

/** dB of a ratio. */
const db = (ratio) => 20 * Math.log10(ratio);

test('two voices at once stay under full scale in the bridge mix, one voice alone is as loud as before', { timeout: 120_000 }, async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'workforce-mix-limit-'));
  const bundle = await build({
    stdin: { contents: "export { limited } from './src/ui/meeting/mix-limit.ts';", resolveDir: root, loader: 'ts' },
    bundle: true, platform: 'browser', format: 'iife', globalName: 'MixLimit', write: false, logLevel: 'error',
  });
  const harness = path.join(dir, 'harness.cjs');
  await writeFile(harness, HARNESS);
  const app = await electron.launch({ executablePath: electronPath, args: [harness], cwd: dir, timeout: 60_000, env: { ...process.env, MIX_TEST_DATA: path.join(dir, 'data') } });
  t.after(async () => {
    await app.close().catch(() => undefined);
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });
  const page = await app.firstWindow();
  await page.waitForURL(/^data:/); // the window is there before its page: a script added too early goes with the empty one
  await page.addScriptTag({ content: bundle.outputFiles[0].text });

  /** One second of tones that start at once at their peak level, straight into the output or through the limiter: the loudest sample, and the loudest and the mean power of the second half. */
  const mixed = (voices, held) => page.evaluate(async ([tones, through]) => {
    const rate = 48_000;
    const ctx = new OfflineAudioContext(1, rate, rate);
    const into = through ? globalThis.MixLimit.limited(ctx, ctx.destination) : ctx.destination;
    for (const [hertz, peak] of tones) {
      const tone = new OscillatorNode(ctx, { frequency: hertz });
      tone.connect(new GainNode(ctx, { gain: peak })).connect(into);
      tone.start();
    }
    const samples = (await ctx.startRendering()).getChannelData(0);
    let peak = 0, late = 0, power = 0;
    for (let at = 0; at < samples.length; at++) {
      const level = Math.abs(samples[at]);
      peak = Math.max(peak, level);
      if (at >= rate / 2) { late = Math.max(late, level); power += level * level; }
    }
    return { peak, late, power: power / (rate / 2) };
  }, [voices, held]);

  const two = [[INSIDE, 0.7], [GUEST, 0.7]];
  const plain = await mixed(two, false);
  assert.ok(plain.peak > 1.3, `without a limiter two voices go past full scale: ${plain.peak}`);
  const held = await mixed(two, true);
  t.diagnostic(`two voices at -3 dBFS each: ${db(plain.peak).toFixed(2)} dBFS without the limiter, ${db(held.peak).toFixed(2)} dBFS with it`);
  assert.ok(held.peak < 1, `two voices at once stay under full scale, also as they start: ${held.peak}`);
  const loudest = await mixed([[INSIDE, 1], [GUEST, 1]], true);
  assert.ok(loudest.peak < 1, `two voices at full scale too: ${loudest.peak}`);

  for (const level of [0.7, 0.25]) {
    const [alone, through] = [await mixed([[INSIDE, level]], false), await mixed([[INSIDE, level]], true)];
    t.diagnostic(`one voice at ${db(level).toFixed(1)} dBFS: ${db(through.late / alone.late).toFixed(3)} dB louder through the limiter`);
    assert.ok(Math.abs(db(through.late / alone.late)) < 0.05 && Math.abs(10 * Math.log10(through.power / alone.power)) < 0.05, `one voice alone at ${level} is as loud as before: ${JSON.stringify([alone, through])}`);
    assert.ok(through.peak <= alone.peak * 1.006, `and never louder as it starts: ${JSON.stringify([alone, through])}`);
  }
});
