// Start the same isolated schema-90 profile twice without bypassing the normal move-aside check.
// Both starts must offer the older-version repair path and leave the original data in place.
// Run: npm run test:ui   (needs a fresh build)   SCREENSHOTS=<dir> keeps the screenshots.

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { assertNoReplacement } from './lib/restore-checks.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');

// Opening the database can change SQLite's journal mode and statistics. Compare the stored rows.
function assertOldData(profile) {
  const db = new DatabaseSync(path.join(profile, 'workforce.db'), { readOnly: true });
  try {
    assert.equal(db.prepare(`SELECT value FROM meta WHERE key = 'schema'`).get().value, '90');
    assert.equal(db.prepare(`SELECT title FROM tasks WHERE id = 't_1'`).get().title, 'Launch flyer');
  } finally { db.close(); }
}

async function start(profile) {
  const app = await electron.launch({
    executablePath: electronPath, args: [root, ...(process.platform === 'linux' ? ['--password-store=gnome-libsecret'] : [])], cwd: root, timeout: 60_000,
    env: testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1', ELECTRON_ENABLE_LOGGING: '0' }),
  });
  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.waitForSelector('.shell, .repair-card', { timeout: 60_000 });
  return { app, page, errors };
}

test('an Autark profile at schema 90 stays in place on both starts and opens in repair', { timeout: 300_000 }, async (t) => {
  const parent = await mkdtemp(path.join(os.tmpdir(), 'workforce-old-profile-'));
  const profile = path.join(parent, 'Autark');
  t.after(() => process.env.SCREENSHOTS ? undefined : rm(parent, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined));
  mkdirSync(path.join(profile, 'logs'), { recursive: true });
  mkdirSync(path.join(profile, 'agents', 'ag_1'), { recursive: true });
  const db = new DatabaseSync(path.join(profile, 'workforce.db'));
  db.exec(`CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL); CREATE TABLE tasks (id TEXT PRIMARY KEY, title TEXT);
    INSERT INTO meta (key, value) VALUES ('schema', '90'); INSERT INTO tasks (id, title) VALUES ('t_1', 'Launch flyer');`);
  db.close();
  writeFileSync(path.join(profile, 'settings.json'), '{"profile":{"name":"Test Person"}}\n');
  writeFileSync(path.join(profile, 'logs', 'runtime.log'), 'an old line\n');
  writeFileSync(path.join(profile, 'agents', 'ag_1', 'SYSTEM.md'), '# Mira\n');
  const settings = readFileSync(path.join(profile, 'settings.json'));
  const instructions = readFileSync(path.join(profile, 'agents', 'ag_1', 'SYSTEM.md'));

  for (const attempt of [1, 2]) {
    const { app, page, errors } = await start(profile);
    try {
      const card = page.locator('.repair-card');
      await card.waitFor({ timeout: 30_000 });
      assert.equal(await card.locator('#repair-title').textContent(), 'This data is from an older Autark');
      assert.match(await card.locator('.repair-detail').textContent(), /schema 90\b/);
      assert.equal(await card.getByRole('button', { name: 'Keep my old data' }).isEnabled(), true);
      assert.equal(await card.getByRole('button', { name: /^Start fresh/ }).count(), 0);
      assert.equal(await page.locator('.shell, .first-run-card').count(), 0);
      if (process.env.SCREENSHOTS) await page.screenshot({ path: path.join(process.env.SCREENSHOTS, `old-profile-0${attempt}-repair.png`) });
      assert.deepEqual(errors, []);
    } finally {
      await app.close();
    }
    assert.deepEqual(readdirSync(parent).filter(name => name.startsWith('Autark-old-')), []);
    assert.ok(!existsSync(path.join(profile, 'old-profile.json')));
    assertNoReplacement(profile);
    assertOldData(profile);
    assert.deepEqual(readFileSync(path.join(profile, 'settings.json')), settings);
    assert.deepEqual(readFileSync(path.join(profile, 'agents', 'ag_1', 'SYSTEM.md')), instructions);
    assert.match(readFileSync(path.join(profile, 'logs', 'runtime.log'), 'utf8'), /^an old line\n/);
  }
});
