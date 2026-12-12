import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
test('the person can open and close a full-window Context view from an agent profile', { timeout: 90_000 }, async (t) => {
  const profile = await mkdtemp(path.join(tmpdir(), 'autark-context-viewer-'));
  let connection;
  const app = await electron.launch({
    executablePath: path.join(root, 'node_modules/electron/dist', process.platform === 'win32' ? 'electron.exe' : 'electron'),
    args: [root], cwd: root, env: testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1' }),
  });
  t.after(async () => { connection?.close(); await app.close(); await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); });
  const page = await app.firstWindow();
  const info = await runtimeInfo(profile);
  connection = await connect(info.port, info.token, 'cli');
  await connection.call('settings.update', { onboarding: { step: 'done' } });
  const manager = (await connection.call('agents.list')).find((agent) => agent.template === 'manager');
  assert.ok(manager);
  await page.evaluate((id) => { location.hash = '#/team/' + id; }, manager.id);
  const link = page.getByRole('button', { name: /^(Context|Kontext) \{…\}$/ });
  await link.click();
  const viewer = page.getByRole('dialog', { name: /^(Context|Kontext)$/ });
  await viewer.getByText(/No request has been captured on this PC yet|Auf diesem PC wurde noch keine Anfrage erfasst/).waitFor();
  const width = await page.evaluate(() => innerWidth);
  assert.equal((await viewer.boundingBox()).width, width);
  await page.keyboard.press('Escape');
  await viewer.waitFor({ state: 'hidden' });
  assert.equal(await link.isVisible(), true);
});
