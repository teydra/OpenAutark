// Owns: launching the real side browser, driver and caster for a page shown in a narrow pane and watched from a tablet:
// lent to the watcher's size, kept through a navigation, back in its pane. Fresh profile, in-memory pages; never starts
// the app entry point, uses live data, or opens a listening socket.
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

test('a page in a narrow pane takes the size of whoever watches it from a tablet, and goes back', { timeout: 65_000 }, async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'autark-side-lend-'));
  try {
    await build({
      absWorkingDir: root,
      stdin: {
        contents: 'export { WorkspaceBrowser } from "./src/main/workspace-browser.ts"; export { SideDriver } from "./src/main/side-driver/driver.ts"; export { SideCaster } from "./src/main/side-driver/caster.ts";',
        resolveDir: root,
      },
      bundle: true, platform: 'node', format: 'cjs', external: ['electron'],
      outfile: path.join(dir, 'lend-under-test.cjs'),
    });
    const fixture = path.join(dir, 'fixture.cjs');
    await copyFile(path.join(import.meta.dirname, 'fixtures/side-lend.cjs'), fixture);
    const env = { ...process.env, SIDE_LEND_PROFILE: path.join(dir, 'profile') };
    delete env.ELECTRON_RUN_AS_NODE;
    await run(electron, [fixture], { cwd: dir, env, timeout: 50_000, windowsHide: true });
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
