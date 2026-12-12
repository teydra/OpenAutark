// Task 3.1.264: the real camera job in real Electron with Chromium's fake camera: a window that is never shown gets
// frames, takes a JPEG and a WebM clip, and is gone after each job. Never starts the app, never opens a real camera.
import { execFile } from 'node:child_process';
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { test } from 'node:test';
import electron from 'electron';
import { build } from 'esbuild';

const root = path.resolve(import.meta.dirname, '../..');
const run = promisify(execFile);

test('camera window: hidden, it gets frames from the (fake) camera: a photo, then a clip', { timeout: 65_000 }, async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'autark-camera-'));
  try {
    await build({
      absWorkingDir: root,
      stdin: {
        contents: [
          'export { CameraCapture, CAMERA_ORIGIN, CAMERA_PARTITION } from "./src/main/camera.ts";',
          'export { electronAnalyzerWindows } from "./src/main/media-analyzer-window.ts";',
          'export { PRIVILEGED_SCHEMES } from "./src/main/protocols/handlers.ts";',
        ].join('\n'),
        resolveDir: root,
      },
      bundle: true, platform: 'node', format: 'cjs', external: ['electron'],
      outfile: path.join(dir, 'camera-under-test.cjs'),
    });
    const fixture = path.join(dir, 'fixture.cjs');
    await copyFile(path.join(import.meta.dirname, 'fixtures/camera-window.cjs'), fixture);
    const env = { ...process.env, CAMERA_PROFILE: path.join(dir, 'profile') };
    delete env.ELECTRON_RUN_AS_NODE;
    await run(electron, [fixture], { cwd: dir, env, timeout: 50_000, windowsHide: true });
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
