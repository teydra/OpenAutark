// The code of the open company, live, at its place beside My ID (28.12.2026): an iPhone and an older app know no other number.
// The real window in an isolated profile and a second runtime ("Tower") on this machine. Not the demo engine: the demo has no My ID
// (runtime/person/start.ts), and neither has a test profile, as it has no folder for several companies. So the page gets one answer from
// here: myId.get says that this PC waits for its number. The company's code, its QR code and the request are the runtime's own:
//   * the profile menu shows no number and no small code; "iPhone or older Autark app" stands under the name;
//   * behind it: the company's code large, as QR code and digits, with the company's name and Copy, and that it works on this network only;
//   * Tower types the digits that stand there → "<Tower> asks to join" stands over the code and leads to Settings › Devices.
// The menu's views with a stand-in: my-id-menu.test.mjs. The answer to a request: devices-window.test.mjs.
// Run: npm run test:ui   (needs a fresh build)   SCREENSHOTS=<dir> keeps the screenshots.

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { connect, startRuntime } from '../e2e/lib/runtime-client.mjs';
import { shownLabel } from '../../src/shared/text/device-label.ts';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
/** Page init script (before the app captures the port built-ins, lib/runtime-port.ts): this PC has a My ID and no number yet. */
const WAITS = `(() => {
  const post = MessagePort.prototype.postMessage;
  const dispatch = EventTarget.prototype.dispatchEvent;
  const answers = {
    'myId.get': { is: 'in', waits: 'offline', companies: 1, devices: [{ key: 'k-here', name: 'This PC', kind: 'pc', here: true }], news: [] },
    'myId.companies': [],
    'myId.loads': { loads: [], waiting: [] },
  };
  MessagePort.prototype.postMessage = function (frame, ...rest) {
    const method = frame && typeof frame === 'object' ? frame.method : undefined;
    if (!Object.hasOwn(answers, method ?? '')) return post.call(this, frame, ...rest);
    setTimeout(() => dispatch.call(this, new MessageEvent('message', { data: { id: frame.id, result: answers[method] } })), 0);
  };
})();`;
const grouped = (digits) => digits.replace(/(\d{3})(?=\d)/g, '$1 ');

test('the older code stands behind its own row in the profile menu, and a device that types it asks to join', { timeout: 240_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-older-code-'));
  const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : path.join(profile, 'shots');
  await mkdir(shots, { recursive: true });
  const tower = await startRuntime({ env: { WORKFORCE_DISCOVERY_TARGETS: '127.0.0.6,127.0.0.5' } });
  const { WORKFORCE_FAKE_ENGINE: _demo, ...inherited } = process.env;
  const app = await electron.launch({
    executablePath: electronPath, args: [root], cwd: root, timeout: 60_000,
    env: testNetworkEnv(profile, { ELECTRON_ENABLE_LOGGING: '0' }, { inherited, discovery: '127.0.0.5,127.0.0.6' }),
  });
  let rpc;
  t.after(async () => {
    rpc?.close?.();
    await tower.stop();
    await app.close().catch(() => undefined);
    if (!process.env.SCREENSHOTS) await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
  });

  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.waitForSelector('.shell', { timeout: 60_000 });
  await app.evaluate(({ BrowserWindow }) => { const [win] = BrowserWindow.getAllWindows(); win.setSize(1280, 820); });
  await page.addInitScript(WAITS);
  await page.reload();
  await page.waitForSelector('.shell', { timeout: 60_000 });
  const shot = async (name) => { await page.waitForTimeout(400); await page.screenshot({ path: path.join(shots, `${name}.png`) }); };
  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' } });

  await page.evaluate(() => { location.hash = '#/settings/devices'; });
  await page.locator('#settings-add-device').waitFor({ timeout: 15_000 });
  const { myId } = (await rpc.call('remote.state')).self;
  assert.match(myId, /^\d{9}$/, 'this device holds the company\'s key');

  await page.getByRole('button', { name: 'Profile menu', exact: true }).click();
  const menu = page.locator('.popover.profile-menu');
  const row = menu.getByRole('button', { name: 'iPhone or older Autark app', exact: true });
  await row.waitFor({ timeout: 15_000 });
  assert.equal(await menu.getByText(grouped(myId)).count(), 0, 'the code of the open company does not stand there as if it were My ID');
  await shot('older-code-01-menu');

  await row.click();
  await menu.getByRole('img', { name: 'QR code of Older My ID' }).waitFor({ timeout: 15_000 });
  await menu.getByText(grouped(myId), { exact: true }).waitFor({ timeout: 5_000 });
  await menu.getByText(/^On an iPhone or in an older Autark app, scan or type this/).waitFor({ timeout: 5_000 });
  await menu.getByText('Right now this works only on the same network.').waitFor({ timeout: 10_000 });
  assert.equal(await menu.getByRole('button', { name: 'Copy Older My ID' }).count(), 1);
  await shot('older-code-02-large');

  // What stands on the screen is what the other device types.
  const read = (await menu.locator('.my-id-large .my-id-number').textContent()).replace(/\D/g, '');
  const name = shownLabel((await tower.client.call('remote.state')).self.name);
  const out = await tower.client.call('remote.connect', { code: read }).catch((error) => { t.diagnostic(`Tower found nobody: ${error.message}`); return undefined; });
  if (out) {
    const asks = menu.getByRole('menuitem', { name: `${name} asks to join` });
    await asks.waitFor({ timeout: 15_000 });
    await shot('older-code-03-asks');
    await asks.click();
    await menu.waitFor({ state: 'detached', timeout: 5_000 });
    await page.locator('#settings-add-device').getByText(`${name} asks to join`).first().waitFor({ timeout: 15_000 });
  } else assert.notEqual(process.platform, 'linux', 'on Linux both find each other on loopback');
  assert.deepEqual(errors, []);
});
