// Owns: Electron checks that the app-change entry points stay removed (profile menu, palette, Plus menu) and that the
// header's feedback cell opens the feedback form beside the view. Never: sends feedback; uses an isolated demo profile.
import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');

test('app-change entry points are removed; the megaphone opens the feedback form', { timeout: 240_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-change-app-'));
  const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : path.join(profile, 'shots');
  await mkdir(shots, { recursive: true });
  const app = await electron.launch({ executablePath: electronPath, args: [root], cwd: root, timeout: 60_000,
    env: testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1', ELECTRON_ENABLE_LOGGING: '0' }) });
  let rpc;
  t.after(async () => {
    rpc?.close?.(); await app.close().catch(() => undefined);
    if (!process.env.SCREENSHOTS) await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
  });
  const page = await app.firstWindow();
  const errors = []; page.on('pageerror', (error) => errors.push(error.message));
  await page.waitForSelector('.shell', { timeout: 60_000 });
  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' } });
  const shot = (name) => page.screenshot({ path: path.join(shots, `${name}.png`) });
  const hash = (value) => page.evaluate((next) => { location.hash = next; }, value);
  await page.getByRole('button', { name: 'Profile menu', exact: true }).click();
  assert.equal(await page.getByRole('menuitem', { name: 'Change this app', exact: true }).count(), 0);
  await page.getByRole('menuitem', { name: /Settings/ }).waitFor();
  assert.equal(await page.getByRole('menuitem', { name: 'Feedback', exact: true }).count(), 0, 'B-055 Q4: Feedback has its own header cell');
  await page.locator('.frame-feedback-cell').getByRole('button', { name: 'Feedback', exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+K' : 'Control+K');
  await page.locator('.palette-input').fill('Change this app');
  assert.equal(await page.locator('.palette-row', { hasText: 'Change this app' }).count(), 0);
  await page.keyboard.press('Escape');
  const first = (await rpc.call('chats.list'))[0];
  await hash(`#/chat/${first.id}`);
  await page.locator('.composer-plus[aria-label="Add"]').click();
  assert.equal(await page.getByRole('menuitem', { name: 'Change this app', exact: true }).count(), 0);
  await page.keyboard.press('Escape');
  await hash('#/settings');
  await page.locator('.settings-view').waitFor();
  assert.equal(await page.getByRole('button', { name: 'Change this app…', exact: true }).count(), 0);
  assert.equal(await page.locator('[aria-label="Use my changes"]').count(), 0, 'no customize section');
  await shot('change-removed-settings');
  // The header's megaphone opens the feedback form where the person is: a field and Send (not pressed – it writes to the real project).
  await page.locator('.frame-feedback-cell').getByRole('button', { name: 'Feedback', exact: true }).click();
  await page.locator('.panel-host .feedback-form').waitFor({ timeout: 20_000 }); // it opens once the window's screenshot is taken
  assert.equal(await page.locator('.panel-host .feedback-form').count(), 1, 'in the window\'s fixed area');
  await page.getByRole('textbox', { name: 'Feedback' }).fill('The sidebar width needs attention');
  assert.equal(await page.getByRole('button', { name: 'Send', exact: true }).isEnabled(), true);
  assert.equal(await page.locator('dialog[open]').count(), 0, 'no overlay');
  await shot('feedback-form');
  assert.deepEqual(errors, []); t.diagnostic(`screenshots: ${shots}`);
});
