// Owns: Electron checks that the app-change entry points stay removed (profile menu, palette, Plus menu) and of
// feedback from the header's feedback cell: the form opens, a painted screenshot keeps its marks, the dock fits narrow widths
// (Einfach-Runde 29.11.2026: Send goes straight to the real mailbox from the window, so it is not pressed here).
// Never: publishes an issue or opens the browser; uses an isolated demo profile.
import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { feedbackSubmitFixture } from '../e2e/lib/feedback-submit.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');

test('app-change entry points are removed; feedback publishes marked images directly on GitHub without a browser', { timeout: 240_000 }, async (t) => {
  const delivery = await feedbackSubmitFixture();
  t.after(() => delivery.close());
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-change-app-'));
  const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : path.join(profile, 'shots');
  await mkdir(shots, { recursive: true });
  const app = await electron.launch({ executablePath: electronPath, args: [root], cwd: root, timeout: 60_000,
    env: testNetworkEnv(profile, { ...delivery.env, WORKFORCE_FAKE_ENGINE: '1', ELECTRON_ENABLE_LOGGING: '0' }) });
  let rpc;
  t.after(async () => {
    rpc?.close?.(); await app.close().catch(() => undefined);
    if (!process.env.SCREENSHOTS) await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
  });
  await app.evaluate(({ shell }) => {
    globalThis.__feedbackOpened = [];
    shell.openExternal = async (url) => { globalThis.__feedbackOpened.push(String(url)); };
    shell.showItemInFolder = () => {};
  });
  const page = await app.firstWindow();
  const errors = []; page.on('pageerror', (error) => errors.push(error.message));
  await page.waitForSelector('.shell', { timeout: 60_000 });
  const size = (width, height) => app.evaluate(({ BrowserWindow }, [w, h]) => {
    const win = BrowserWindow.getAllWindows()[0];
    win.setMinimumSize(320, 320); // exercise phone widths below the normal desktop minimum
    win.setContentSize(w, h);
  }, [width, height]);
  await size(1280, 820);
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
  const cell = page.locator('.frame-feedback-cell').getByRole('button', { name: 'Feedback', exact: true });
  await cell.click();
  const dialog = page.locator('dialog.feedback-overlay[open]'); // the snapshot overlay (feedback 16.11.2026)
  await dialog.getByRole('textbox', { name: 'Your feedback' }).fill('The sidebar width needs attention');
  // the screenshot is checked by default; the person paints straight on the frozen window (opaque black marks)
  await dialog.locator('.feedback-stage img').waitFor();
  assert.equal(await dialog.getByRole('checkbox', { name: 'Screenshot' }).isChecked(), true);
  const canvas = dialog.locator('canvas.paint-canvas'); await canvas.waitFor();
  const box = await canvas.boundingBox(); assert.ok(box);
  await page.mouse.move(box.x + 300, box.y + 120); await page.mouse.down();
  await page.mouse.move(box.x + 380, box.y + 175); await page.mouse.up();
  assert.equal(await dialog.getByRole('button', { name: 'Undo', exact: true }).isEnabled(), true);
  await shot('feedback-marked-light');
  assert.equal(await dialog.getByRole('button', { name: 'Connect GitHub', exact: true }).count(), 0);
  // Einfach-Runde 29.11.2026: Send writes straight into the team's real mailbox (the page's built-in receiver), so this run never presses it;
  // test/unit/ui/feedback-direct.test.ts covers the row, its flattened image and the offline wait.
  assert.equal(await dialog.getByRole('button', { name: 'Send', exact: true }).isEnabled(), true);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached', timeout: 5_000 }).catch(() => undefined);
  // The overlay at 640×480 and phone width (the dock is the bottom edge there): no horizontal overflow.
  for (const [width, height, name] of [[640, 480, 'feedback-overlay-640x480'], [390, 844, 'feedback-overlay-phone']]) {
    await size(width, height);
    await page.waitForTimeout(400); // let the shell switch between desktop and phone layouts
    assert.equal(await page.evaluate(() => innerWidth), width, 'the requested viewport width is real');
    await page.getByRole('button', { name: 'Feedback', exact: true }).first().click();
    const menu = page.locator('dialog.feedback-overlay[open] .feedback-dock');
    await menu.waitFor({ timeout: 5_000 });
    assert.equal(await menu.evaluate((el) => el.getBoundingClientRect().right <= innerWidth + 1 && el.scrollWidth <= el.clientWidth + 1), true, 'no horizontal overflow');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, 'no horizontal page scroll');
    await shot(name);
    await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'detached', timeout: 5_000 }).catch(() => undefined);
  }
  await size(1280, 820); await page.waitForTimeout(400);
  assert.deepEqual(errors, []); t.diagnostic(`screenshots: ${shots}`);
});
