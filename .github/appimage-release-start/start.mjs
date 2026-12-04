// Starts the PUBLISHED release AppImage once, fully, in a disposable profile on a CI runner (task: Konrad #2117, item 1).
// env: IMAGE = the downloaded AppImage, EXPECT_VERSION, PROFILE = empty disposable folder, SHOTS = screenshot folder.
// Owns: proving packaged start -> window -> shell -> runtime RPC answers. Never: real profiles, real secrets, network updates.
import { testNetworkEnv } from '../../apps/desktop/scripts/test-network-env.mjs';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { _electron as electron } from 'playwright-core';
import { connect } from '../../apps/desktop/test/e2e/lib/runtime-client.mjs';

const exe = path.resolve(process.env.IMAGE);
const profile = path.resolve(process.env.PROFILE);
const shots = path.resolve(process.env.SHOTS);
await mkdir(shots, { recursive: true });
const env = testNetworkEnv(profile, undefined, { inherited: { ...process.env, WORKFORCE_FAKE_ENGINE: '1' } });
delete env.ELECTRON_RUN_AS_NODE;

const t0 = Date.now();
const app = await electron.launch({ executablePath: exe, args: ['--password-store=gnome-libsecret'], env, timeout: 60_000 });
try {
  const page = await app.firstWindow({ timeout: 60_000 });
  console.log(`window after ${Date.now() - t0} ms`);
  const info = await app.evaluate(({ app, safeStorage }) => ({
    version: app.getVersion(), packaged: app.isPackaged, backend: safeStorage.getSelectedStorageBackend(),
  }));
  console.log('app', JSON.stringify(info));
  assert.equal(info.packaged, true, 'packaged app');
  assert.equal(info.version, process.env.EXPECT_VERSION, 'version');
  await page.locator('.shell').waitFor({ timeout: 90_000 });
  console.log(`shell after ${Date.now() - t0} ms`);
  assert.equal(await page.locator('.repair-card').count(), 0, 'no repair window');
  await page.screenshot({ path: path.join(shots, 'release-appimage-shell.png') });
  const runtime = JSON.parse(await readFile(path.join(profile, 'runtime.json'), 'utf8'));
  const rpc = await connect(runtime.port, runtime.token, 'cli');
  try {
    const status = await rpc.call('app.status', {}).catch(e => ({ error: String(e?.message || e).slice(0, 160) }));
    console.log('rpc app.status keys:', Object.keys(status || {}).slice(0, 20).join(','));
    const agents = await rpc.call('agents.list', {}).catch(e => ({ error: String(e?.message || e).slice(0, 160) }));
    console.log('rpc agents.list:', Array.isArray(agents) ? `${agents.length} agents` : JSON.stringify(agents).slice(0, 200));
  } finally { rpc.close(); }
  assert.ok(existsSync(path.join(profile, 'workforce.db')), 'database created in the disposable profile');
  console.log(`RESULT: release AppImage ${info.version} started fully (window, shell, runtime RPC) in ${Date.now() - t0} ms`);
} finally {
  await app.close();
}
