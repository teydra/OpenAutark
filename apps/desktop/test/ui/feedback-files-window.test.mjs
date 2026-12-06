// Owns: the real-window check of R42 – the feedback form takes any file, not only photos: the + picks a log and a ZIP,
// each becomes a chip (name, size, ×) in the attachments row while an image still becomes a photo; a file past the
// limit stays out and the message slot says its size and the limit; × removes a chip; light, dark and phone width. The
// team inbox lists a report's files by name and size with Save, and feedback.inboxFile hands back their bytes.
// Shots: 1-dock (the form as it opens), 2-attached (after picking a log, a ZIP and an image), 3-too-large, 4-phone,
// 5-dark, 6-inbox.
// Never: sends a report (the page's receiver is the build's; Send is not pressed), reaches Google or touches the person's
// profile (isolated demo profile, the fake mailbox of feedback-submit.mjs).
import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { feedbackSubmitFixture } from '../e2e/lib/feedback-submit.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');

test('feedback takes any file: chips with name and size, a clear limit message, the inbox lists them with Save', { timeout: 240_000 }, async (t) => {
  const delivery = await feedbackSubmitFixture();
  const profile = await mkdtemp(path.join(os.tmpdir(), 'wf-feedback-files-window-'));
  const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : path.join(profile, 'shots');
  await mkdir(shots, { recursive: true });
  let app;
  let rpc;
  t.after(async () => {
    rpc?.close?.();
    await delivery.close();
    await app?.close().catch(() => undefined);
    if (!process.env.SCREENSHOTS) await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
  }, { timeout: 30_000 });
  app = await electron.launch({ executablePath: electronPath, args: [root], cwd: root, timeout: 60_000,
    env: testNetworkEnv(profile, { ...delivery.env, WORKFORCE_FAKE_ENGINE: '1', ELECTRON_ENABLE_LOGGING: '0' }) });
  const page = await app.firstWindow();
  page.setDefaultTimeout(15_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.waitForSelector('.shell', { timeout: 60_000 });
  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' } });
  const size = async (width, height) => {
    await app.evaluate(({ BrowserWindow }, [w, h]) => { const win = BrowserWindow.getAllWindows()[0]; win.setMinimumSize(320, 320); win.setContentSize(w, h); }, [width, height]);
    await page.waitForFunction(([w, h]) => innerWidth === w && innerHeight === h, [width, height]);
  };
  await size(1120, 780);
  const shot = (name) => page.screenshot({ path: path.join(shots, `${name}.png`) });
  const feedback = page.locator('.frame-feedback-cell').getByRole('button', { name: 'Feedback', exact: true });
  const dock = page.locator('dialog.feedback-overlay[open] .feedback-dock');
  const plus = dock.locator('.feedback-plus');
  const messageText = () => page.evaluate(() => document.querySelector('.feedback-dock .feedback-message[role="alert"]')?.textContent ?? '');
  const pick = async (files) => {
    const chooser = page.waitForEvent('filechooser');
    await plus.click();
    await (await chooser).setFiles(files);
  };

  await feedback.click(); await dock.waitFor();
  await dock.getByRole('textbox', { name: 'Your feedback' }).fill('The export stops halfway – the log and the project are attached.');
  await shot('1-dock');

  const png = Buffer.from(await page.evaluate(() => {
    const canvas = document.createElement('canvas'); canvas.width = 64; canvas.height = 40;
    const ctx = canvas.getContext('2d'); ctx.fillStyle = '#2a7'; ctx.fillRect(0, 0, 64, 40);
    return canvas.toDataURL('image/png').split(',')[1];
  }), 'base64');
  const log = Buffer.from(Array.from({ length: 300 }, (_, i) => `12:00:${String(i % 60).padStart(2, '0')} export step ${i}`).join('\n'));
  await pick([
    { name: 'export.log', mimeType: 'text/plain', buffer: log },
    { name: 'project-backup.zip', mimeType: 'application/zip', buffer: Buffer.alloc(48_000, 7) },
    { name: 'screen.png', mimeType: 'image/png', buffer: png },
  ]);
  const chips = dock.locator('.feedback-file');
  await page.waitForFunction(() => document.querySelectorAll('.feedback-dock .feedback-file').length === 2);
  await page.waitForFunction(() => document.querySelectorAll('.feedback-photo').length === 1);
  await shot('2-attached');
  assert.deepEqual(await chips.locator('.feedback-file-name').allTextContents(), ['export.log', 'project-backup.zip']);
  assert.deepEqual(await chips.locator('.feedback-file-size').allTextContents(), [`${Math.round(log.length / 1000)} KB`, '48 KB']);
  assert.equal(await messageText(), '', 'all of it joined: no message');
  assert.match(await plus.getAttribute('aria-label'), /^Add photo or file – .*400 KB together/);

  await pick([{ name: 'core-dump.bin', mimeType: 'application/octet-stream', buffer: Buffer.alloc(600_000, 1) }]);
  await page.waitForFunction(() => /too large/.test(document.querySelector('.feedback-dock .feedback-message[role="alert"]')?.textContent ?? ''));
  assert.equal(await messageText(), '“core-dump.bin” is 600 KB – too large. Files can be up to 400 KB together, at most 4.');
  assert.equal(await chips.count(), 2, 'the file past the limit stays out, the others stay');
  assert.ok(await dock.locator('.feedback-message-foot').isVisible(), 'with file chips in the row the message takes the whole line under the field');
  await shot('3-too-large');

  await chips.filter({ hasText: 'project-backup.zip' }).getByRole('button', { name: 'Remove project-backup.zip' }).click();
  await page.waitForFunction(() => document.querySelectorAll('.feedback-dock .feedback-file').length === 1);
  await size(390, 760);
  await dock.waitFor();
  await shot('4-phone');
  await page.emulateMedia({ colorScheme: 'dark' });
  await size(1120, 780);
  await shot('5-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await page.keyboard.press('Escape'); await dock.waitFor({ state: 'detached' });

  // the team side: a letter with two files, opened and stored on this PC; the inbox lists them with Save
  const setup = await rpc.call('feedback.setup', { project: delivery.project, apiKey: delivery.apiKey, serviceAccountPath: delivery.serviceAccountFile });
  const { sealReport } = await import('../../src/runtime/feedback/seal.ts');
  const id = 'fc-window-files-one';
  delivery.docs.set(id, sealReport(setup.publicKey, Buffer.from(JSON.stringify({ v: 1, id, createdAt: Date.now(), appVersion: 'test', os: 'test',
    text: 'The export stops halfway – the log is attached.', files: [{ name: 'export.log', mime: 'text/plain', base64: log.toString('base64') }, { name: 'notes.pdf', mime: 'application/pdf', base64: Buffer.from('%PDF-1.4 tiny').toString('base64') }] }))));
  await feedback.click(); await dock.waitFor();
  await dock.getByRole('button', { name: 'Inbox', exact: true }).click();
  const inbox = page.getByRole('dialog', { name: 'Feedback inbox', exact: true });
  await inbox.waitFor();
  const files = inbox.locator('.feedback-inbox-file');
  await page.waitForFunction(() => document.querySelectorAll('.feedback-inbox-file').length === 2);
  assert.deepEqual(await files.locator('span').allTextContents(), ['export.log', 'notes.pdf']);
  assert.equal(await files.getByRole('button', { name: 'Save', exact: true }).count(), 2);
  const received = (await rpc.call('feedback.inboxList')).find((item) => item.id === id);
  assert.deepEqual(received.files.map((file) => file.name), ['export.log', 'notes.pdf']);
  assert.equal((await rpc.call('feedback.inboxFile', { id, index: 0 })).dataBase64, log.toString('base64'));
  await shot('6-inbox');
  assert.deepEqual(errors, []);
});
