// Electron start with an old profile (04.12.2026; main/old-profile.ts): the isolated test profile "<tmp>/Autark" holds a
// database at schema 90 (an Autark older than this version updates), settings, logs and an agent's file – as the customer's
// and the Linux laptop's profiles that stood at the repair screen "This data is from an older Autark (schema 90)…":
//   * the real app (main → runtime) starts without the repair screen: the first run's choice card, its one line saying
//     where the earlier data was moved and that nothing was deleted;
//   * "<tmp>/Autark-old-<time>" holds every file of the old profile byte for byte; the fresh profile is at this version's schema;
//   * a second start keeps both folders as they are and shows no repair screen.
// Run: npm run test:ui   (needs a fresh build)   SCREENSHOTS=<dir> keeps the screenshots.

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');

function hashes(dir) {
  const out = {};
  const walk = (sub) => {
    for (const name of readdirSync(path.join(dir, sub))) {
      const rel = sub ? `${sub}/${name}` : name;
      if (statSync(path.join(dir, rel)).isDirectory()) walk(rel);
      else out[rel] = createHash('sha256').update(readFileSync(path.join(dir, rel))).digest('hex');
    }
  };
  walk('');
  return out;
}

function schemaOf(dir) {
  const db = new DatabaseSync(path.join(dir, 'workforce.db'), { readOnly: true });
  try { return Number(db.prepare(`SELECT value FROM meta WHERE key = 'schema'`).get().value); } finally { db.close(); }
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

test('an Autark profile at schema 90 goes aside by itself; the app starts fresh and says where the data is', { timeout: 300_000 }, async (t) => {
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
  const before = hashes(profile);

  const first = await start(profile);
  try {
    assert.equal(await first.page.locator('.repair-card').count(), 0, 'no repair screen');
    const aside = readdirSync(parent).find((name) => name.startsWith('Autark-old-'));
    assert.ok(aside, `the old profile lies beside the new one (${readdirSync(parent).join(', ')})`);
    const moved = path.join(parent, aside);
    const line = first.page.locator('.first-run-card[data-card="first-run-choice"] .first-run-moved');
    await line.waitFor({ timeout: 30_000 });
    assert.equal((await line.textContent())?.trim(), `Your old Autark data is kept in ${moved}. Nothing was deleted.`);
    if (process.env.SCREENSHOTS) await first.page.screenshot({ path: path.join(process.env.SCREENSHOTS, 'old-profile-01-first-run.png') });
    assert.deepEqual(hashes(moved), before, 'every file of the old profile, byte for byte');
    assert.equal(schemaOf(profile) > 90, true, 'the fresh profile is at this version\'s schema');
    assert.match(readFileSync(path.join(profile, 'logs', 'main.log'), 'utf8'), new RegExp(`old profile set aside \\(older_schema, schema 90\\): ${aside}`));
    assert.deepEqual(first.errors, []);
  } finally {
    await first.app.close().catch(() => undefined);
  }

  const second = await start(profile);
  try {
    assert.equal(await second.page.locator('.repair-card').count(), 0);
    assert.equal(readdirSync(parent).filter((name) => name.startsWith('Autark')).length, 2, 'nothing moves at the second start');
  } finally {
    await second.app.close().catch(() => undefined);
  }
});
