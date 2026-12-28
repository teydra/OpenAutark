// Offline, opt-in: WORKFORCE_LIVE=1 node --test test/live/video-input.test.ts (under xvfb on Linux).
// No account, recorder or external media. Decode the actual cut and JPEGs, not just their metadata.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { build } from 'esbuild';
import type { inspect } from './fixtures/video-input-page.ts';

const root = path.resolve(import.meta.dirname, '../..');
const electron = path.join(root, 'node_modules/electron/dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
type Report = Awaited<ReturnType<typeof inspect>> & { sound: { startMs: number; seconds: number; peak: number }; edges: number[]; atMs: number[]; durationMs: number; sampled: number; unchanged: number; mime: string };

test('video input: one second with sound, and fewer pixels without losing movement', {
  skip: process.env.WORKFORCE_LIVE !== '1' && 'starts Electron: set WORKFORCE_LIVE=1', timeout: 180_000,
}, async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'wf-video-input-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }));
  const common = { absWorkingDir: root, bundle: true, minify: true };
  const main = path.join(dir, 'main.cjs');
  await build({
    ...common, entryPoints: ['test/live/fixtures/video-input-main.ts'], outfile: main,
    platform: 'node', format: 'cjs', target: 'node24', external: ['electron'],
  });
  const browser = { ...common, target: 'chrome140', format: 'iife' as const };
  await build({ ...browser, entryPoints: ['src/ui/preview/page.ts'], outfile: path.join(dir, 'preview.js') });
  await build({ ...browser, entryPoints: ['test/live/fixtures/video-input-page.ts'], outfile: path.join(dir, 'fixture.js'), globalName: 'Synthetic' });
  await writeFile(path.join(dir, 'fixture.html'), '<!doctype html><script src="fixture.js"></script>');
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const { stdout, stderr } = await promisify(execFile)(electron, [main], { cwd: dir, env, windowsHide: true, timeout: 150_000 });
  const line = stdout.split(/\r?\n/).find((s) => s.startsWith('RESULT '));
  assert.ok(line, stderr.slice(-2000));
  const { pictures, peak, duration, images, sound, edges, atMs, durationMs, sampled, unchanged, mime } = JSON.parse(line.slice(7)) as Report;
  t.diagnostic(`${durationMs} ms → ${mime} ${duration} s, audio peak ${peak}, marker at ${pictures.map((p) => p.x)} px`);
  assert.ok(Math.abs(durationMs - 4000) < 150 && Math.abs(duration - 1) < 0.15);
  assert.ok(peak > 0.1, 'decoded sound inside the requested second');
  t.diagnostic('Sound from the private cut: ' + JSON.stringify(sound) + '; chat preview edges: ' + edges.join(', '));
  assert.equal(sound.startMs, 2250);
  assert.ok(Math.abs(sound.seconds - 1) < 0.1 && sound.peak > 0.1, 'the cut reached the audio decoder');
  assert.ok(edges.length >= 1 && edges.length <= 4 && edges.every((edge) => edge <= 384), 'small chat preview');
  assert.ok(pictures.every((p) => p.green > 140 && p.blue < 90), 'green, not the blue opening');
  // At 2.50 and 3.00 s the marker starts at x=160 and x=320. Allow rounding by one frame.
  assert.ok(Math.abs(pictures[0].x - 160) <= 32 && Math.abs(pictures[1].x - 320) <= 32);

  const tokens = (w: number, h: number) => Math.ceil(w / 28) * Math.ceil(h / 28);
  const before = 6 * tokens(768, 432);
  const after = images.reduce((sum, p) => sum + tokens(p.width, p.height), 0);
  t.diagnostic(`${sampled} samples, ${unchanged} unchanged; Claude visual token estimate: ${before} (six full frames) → ${after}; ${images.map((p, i) => atMs[i] + 'ms:' + p.width + 'px').join(', ')}`);
  assert.equal(sampled, 16, 'four samples per second');
  assert.ok(unchanged >= 6 && images.length <= sampled - unchanged, 'unchanged samples dropped');
  assert.ok(after < before);
  assert.ok(images.length <= 12 && atMs.every((ms, i) => ms >= 0 && ms < 4000 && (!i || ms > atMs[i - 1])));
  assert.ok(atMs.filter((ms) => ms < 1900).length <= 2, 'skip repeated stills');
  assert.ok(images[0].blue > 100 && images[0].width === 768 && images[0].height === 432, 'sharp blue opening');
  assert.ok(images.some((p) => p.width === 192 && p.height === 108 && p.x >= 0), 'small motion frame');
  const moving = images.filter((p) => p.x >= 0);
  assert.ok(moving.length >= 3 && moving.at(-1)!.x > moving[0].x + 200, 'the marker moves across the frame');
});
