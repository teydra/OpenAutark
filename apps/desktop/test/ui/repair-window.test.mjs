// Electron window check of the repair screen (23.10.2026) with the demo engine in an isolated profile.
// The profile holds the representative old data (test/unit/repair/old-profile.ts), a copy of it from
// before an earlier update (made by db/upgrade.ts), and a database marked as saved by a newer app:
//   * the window shows the repair screen instead of the app: title, the technical line, Try again,
//     Export diagnostics and one "Before the update to …" copy with Restore; no overlay applies;
//   * a drag strip keeps the frameless window movable; Try again with a problem that comes back
//     returns to the screen with every button enabled and a note (no lock-up);
//   * Export diagnostics writes the file and says where;
//   * Restore asks first, then reports the refusal and leaves the repair session and both databases intact;
//   * light, dark, 640×480 and phone width (no horizontal page scroll); no renderer errors.
// Run: npm run test:ui   (needs a fresh build)   SCREENSHOTS=<dir> keeps the screenshots.

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { unchanged } from '../unit/db/replacement-refusal.ts';
import { backupDir, openDatabase } from '../../src/runtime/db/upgrade.ts';
import { writeOldProfile } from '../unit/repair/old-profile.ts';
import { assertNoReplacement, refusal, watchRuntime } from './lib/restore-checks.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const testVersion = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')).version;
async function assertLog(file, pattern) {
  for (let i = 0; i < 50; i++) { if (pattern.test(await readFile(file, 'utf8'))) return; await new Promise(resolve => setTimeout(resolve, 100)); }
  assert.match(await readFile(file, 'utf8'), pattern);
}
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');

test('repair screen: a newer data schema, diagnostics and refusal to restore the pre-update copy', { timeout: 300_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-repair-'));
  const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : path.join(profile, 'shots');
  await mkdir(shots, { recursive: true });
  writeOldProfile(profile);
  openDatabase({ file: path.join(profile, 'workforce.db'), dataDir: profile, version: '0.1.9' }).close();
  const db = new DatabaseSync(path.join(profile, 'workforce.db'));
  db.prepare(`UPDATE meta SET value = '9999' WHERE key = 'schema'`).run();
  db.close();
  await mkdir(path.join(profile, 'custom'), { recursive: true });
  await writeFile(path.join(profile, 'custom', 'theme.css'), ':root { --chrome: #ff00ff; }\n'); // must not apply on the repair screen

  const app = await electron.launch({
    executablePath: electronPath, args: [root, ...(process.platform === 'linux' ? ['--password-store=gnome-libsecret'] : [])], cwd: root, timeout: 60_000,
    env: testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1', ELECTRON_ENABLE_LOGGING: '0' }),
  });
  t.after(async () => {
    await app.close().catch(() => undefined);
    if (!process.env.SCREENSHOTS) await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
  });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const size = (width, height) => app.evaluate(({ BrowserWindow }, [w, h]) => { const [win] = BrowserWindow.getAllWindows(); win.setSize(w, h); }, [width, height]);
  const theme = (value) => page.evaluate((next) => { document.documentElement.dataset.theme = next; }, value);
  const shot = async (name) => { await page.waitForTimeout(300); await page.screenshot({ path: path.join(shots, `${name}.png`) }); };
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

  const card = page.locator('.repair-card');
  await card.waitFor({ timeout: 60_000 });
  assert.equal(await page.locator('#repair-title').textContent(), 'Your data is from a newer version');
  assert.match(await card.locator('.repair-detail').textContent(), /schema 9999/);
  assert.equal(await card.getByRole('button', { name: 'Try again' }).count(), 1);
  const copy = card.locator('.repair-copy');
  assert.equal(await copy.count(), 1);
  assert.match(await copy.locator('span').textContent(), /^Before the update to 0\.1\.9 · /);
  assert.equal(await page.locator('.shell').count(), 0, 'the app is not shown');
  const chrome = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--chrome').trim().toLowerCase());
  assert.notEqual(chrome, '#ff00ff', 'no overlay on the repair screen');

  await size(1280, 820);
  await theme('light'); await shot('repair-01-light');
  await theme('dark'); await shot('repair-02-dark');
  await theme('light');
  await size(640, 480); await shot('repair-03-640x480');
  assert.ok(await overflow() <= 1);
  await size(390, 800); await shot('repair-04-phone');
  assert.ok(await overflow() <= 1, 'no horizontal scroll at phone width');
  await size(1280, 820);
  const strip = await page.evaluate(() => getComputedStyle(document.querySelector('.repair-view'), '::before').height);
  assert.equal(strip, '48px', 'a drag strip of the header row height keeps the frameless window movable');

  // Try again with a problem that comes back (the data is still from a newer version): the screen
  // returns with every button enabled and says so – it never stays locked on "Starting again…".
  await card.getByRole('button', { name: 'Try again' }).click();
  await card.locator('.repair-note', { hasText: 'Choose “Other version…”' }).waitFor({ timeout: 90_000 });
  assert.equal(await card.getByRole('button', { name: 'Try again' }).isEnabled(), true);
  assert.equal(await card.getByRole('button', { name: 'Export diagnostics' }).isEnabled(), true);
  assert.equal(await copy.getByRole('button', { name: 'Restore' }).isEnabled(), true);
  await shot('repair-04b-retry-again');

  await card.getByRole('button', { name: 'Export diagnostics' }).click();
  await card.locator('.repair-note', { hasText: 'Saved to' }).waitFor({ timeout: 15_000 });
  assert.match(await card.locator('.repair-note').textContent(), /diagnostics-.*\.txt/);
  const [diagnostics] = await readdir(path.join(profile, 'diagnostics'));
  assert.match(await readFile(path.join(profile, 'diagnostics', diagnostics), 'utf8'), /Start problem: schema_newer/);
  const logFile = path.join(await app.evaluate(({ app }) => app.getPath('userData')), 'logs', 'main.log');
  assert.match(await readFile(logFile, 'utf8'), /test: showItemInFolder not shown: .*diagnostics-/);
  assert.match(await app.evaluate(({ shell }) => String(shell.openExternal)), /not shown/, 'direct shell calls use the quiet stub');
  await app.evaluate(async ({ shell }) => { await shell.openExternal('https://example.com/quiet-shell-test'); });
  await assertLog(logFile, /test: openExternal not shown: https:\/\/example.com\/quiet-shell-test/);

  const checkRuntime = await watchRuntime(page);
  const checkCopies = unchanged(backupDir(profile));
  const database = path.join(profile, 'workforce.db');
  const journal = path.join(profile, 'boot.json');
  const before = await readFile(database);
  const pinned = await readFile(journal);
  await copy.getByRole('button', { name: 'Restore' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.waitFor();
  await shot('repair-05-confirm');
  await dialog.getByRole('button', { name: 'Restore' }).click();
  await card.locator('.repair-note.error', { hasText: refusal }).waitFor({ timeout: 15_000 });
  assert.equal(await page.locator('.shell').count(), 0);
  assert.match(await card.locator('.repair-detail').textContent(), /schema 9999/);
  assert.equal(await copy.getByRole('button', { name: 'Restore' }).isEnabled(), true);
  assert.equal(await card.getByRole('button', { name: 'Export diagnostics' }).isEnabled(), true);
  await shot('repair-06-refused');
  assert.deepEqual(await readFile(database), before);
  assert.deepEqual(await readFile(journal), pinned);
  checkCopies();
  assertNoReplacement(profile);
  await checkRuntime();
  assert.deepEqual(errors, []);
});

test('fallback repair screens offer the right escape routes when data could not be moved automatically', { timeout: 240_000 }, async (t) => {
  const parent = await mkdtemp(path.join(os.tmpdir(), 'workforce-repair-states-'));
  t.after(() => rm(parent, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined));
  const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : path.join(parent, 'shots');
  await mkdir(shots, { recursive: true });
  for (const [name, title, action] of [
    ['too-old-data', 'This data is from an older Autark', 'Keep my old data'],
    ['too-old-folder', 'This data is from an older Autark', 'Keep my old data'],
    ['data-unreadable', 'Your data could not be read', 'Export my data'],
    ['crash-loop', 'Autark stopped while starting', 'Try again'],
  ]) {
    const dir = path.join(parent, name);
    const profile = path.join(dir, 'Autark');
    await mkdir(profile, { recursive: true });
    const data = path.join(profile, 'workforce.db');
    if (name === 'too-old-data') {
      const db = new DatabaseSync(data);
      try { db.exec("CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT); INSERT INTO meta VALUES ('schema','90')"); }
      finally { db.close(); }
    } else if (name === 'too-old-folder') {
      const legacy = path.join(dir, 'Proactive Agent Workforce');
      await mkdir(legacy);
      await writeFile(path.join(legacy, 'workforce.db'), 'A representative legacy data file');
    } else if (name === 'data-unreadable') {
      await writeFile(data, Buffer.alloc(8192, 0x5a));
    } else {
      const at = Date.now();
      await writeFile(path.join(profile, 'boot.json'), JSON.stringify({
        version: testVersion, attempts: 3, phase: 'repair', at,
        repair: { code: 'crash_loop', attempts: 3, version: testVersion, at },
      }));
    }
    const app = await electron.launch({
      executablePath: electronPath, args: [root, ...(process.platform === 'linux' ? ['--password-store=gnome-libsecret'] : [])], cwd: root, timeout: 40_000,
      env: testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1', WORKFORCE_TEST_KEEP_PROFILE: '1', ELECTRON_ENABLE_LOGGING: '0' }),
    });
    try {
      const page = await app.firstWindow();
      const card = page.locator('.repair-card');
      await card.waitFor({ timeout: 40_000 });
      assert.equal(await page.locator('#repair-title').textContent(), title);
      const recommended = card.getByRole('button', { name: action, exact: true });
      assert.equal(await recommended.isEnabled(), true);
      assert.equal(await recommended.evaluate(el => el.classList.contains('primary') || el.classList.contains('btn-primary')), true);
      assert.equal(await card.getByRole('button', { name: 'Other version…' }).isEnabled(), true);
      assert.equal(await card.getByRole('button', { name: /^Start fresh/ }).count(), 0);
      if (name.startsWith('too-old') || name === 'data-unreadable') {
        const choices = card.locator('.repair-choices');
        assert.equal(await choices.getByRole('button').count(), 1);
        assert.equal(await choices.getByRole('button', { name: action, exact: true }).isEnabled(), true);
        assert.equal(await card.getByRole('button', { name: 'Export my data' }).isEnabled(), true);
      }
      if (name.startsWith('too-old')) {
        assert.match((await card.locator('.repair-choices').textContent()) ?? '', /Install Autark 0\.3\.14, open it once, then update\./);
        assert.equal(await card.getByRole('button', { name: 'Release page' }).count(), 0);
      }
      await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].setSize(900, 690); });
      await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
      await page.screenshot({ path: path.join(shots, `${name}.png`) });
      if (name === 'data-unreadable') {
        await recommended.click();
        const report = card.locator('.repair-note');
        await report.waitFor({ timeout: 30_000 });
        assert.match((await report.textContent()) ?? '', /Saved to/, await readFile(path.join(profile, 'logs', 'runtime.log'), 'utf8'));
        const downloads = `${profile}-downloads`;
        const names = await readdir(downloads);
        assert.equal(names.length, 1);
        assert.match(names[0], /.zip$/);
        assert.equal((await readFile(path.join(downloads, names[0]))).readUInt32LE(0), 0x04034b50);
        assert.deepEqual(await readFile(data), Buffer.alloc(8192, 0x5a));
      }
    } finally { await app.close(); }
  }
});
