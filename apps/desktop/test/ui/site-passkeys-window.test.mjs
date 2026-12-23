// A website tab opens the system's passkey window only after a click in it (23.12.2026: a sign-in page opened it by itself
// and locked Autark's whole window). The real side browser with its real preload, a fresh profile and in-memory pages.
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

test('a website asks for a passkey only after a click, in the page and in its frames', { timeout: 65_000 }, async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'autark-site-passkeys-'));
  const bundle = { absWorkingDir: root, bundle: true, platform: 'node', format: 'cjs', external: ['electron'] };
  try {
    await build({
      ...bundle,
      stdin: {
        contents: 'export { WorkspaceBrowser } from "./src/main/workspace-browser.ts"; export { SideDriver } from "./src/main/side-driver/driver.ts";',
        resolveDir: root,
      },
      outfile: path.join(dir, 'workspace-under-test.cjs'),
    });
    await build({ ...bundle, entryPoints: ['src/preload/site.ts'], outfile: path.join(dir, 'site.cjs') });
    const fixture = path.join(dir, 'fixture.cjs');
    await copyFile(path.join(import.meta.dirname, 'fixtures/site-passkeys.cjs'), fixture);
    const env = { ...process.env, SITE_PASSKEYS_PROFILE: path.join(dir, 'profile') };
    delete env.ELECTRON_RUN_AS_NODE;
    await run(electron, [fixture], { cwd: dir, env, timeout: 50_000, windowsHide: true });
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
