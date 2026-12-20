// Loaded before every window test (`node --test --import ./test/ui/lib/env.mjs`, package.json test:ui and CI).
// Each test hands `...process.env` to its Electron, so what is set here reaches every test window:
// - AUTARK_NO_COUNT: a test window never counts as a new user (#539, 10.12.2026).
// - XDG_RUNTIME_DIR (Linux): a fresh private one, so a test's Electron never joins the desktop's own
//   accessibility bus and cannot break it for the person's apps (Ben, 08.12.2026).
// Every Electron a window test launches also gets --mute-audio: Chromium's fake microphone beeps, and a call
// or a played take would sound on the speakers of the PC the tests run on (19.12.2026). Playback still runs.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron } from 'playwright-core';
import { chooseChromium, ensureElectron, redirectEsbuild } from './windows-blocked-binaries.mjs';

process.env.AUTARK_NO_COUNT = '1';
// Windows with Smart App Control: esbuild-wasm for test files that bundle, an Electron that its installer could not unpack,
// and Edge for page tests where Playwright's headless shell may not start.
redirectEsbuild();
await chooseChromium();
const electronState = ensureElectron();
if (process.platform === 'win32' && !['present', 'unpacked'].includes(electronState)) console.warn(`window tests: no usable Electron – ${electronState}`);
const launch = electron.launch.bind(electron);
electron.launch = (options = {}) => launch({ ...options, args: [...(options.args ?? []), '--mute-audio'] });
if (process.platform === 'linux') {
  const dir = mkdtempSync(join(tmpdir(), 'autark-ui-xdg-'));
  process.env.XDG_RUNTIME_DIR = dir;
  process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
}
