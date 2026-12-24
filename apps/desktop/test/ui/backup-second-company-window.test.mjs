// Restore in the real app, not in a test profile (a test profile opens no second company, main/index.ts): Settings, About,
// Restore opens the backup as a second company in a second process, that one waits for Start, and the running company and the
// backup folder stay as they are (6.1.27, runtime/portability/new-company.ts).
// Only on GitHub's Linux machines: an app without a test profile would meet the real network and, on Windows, the real company
// folders. Everything lies in a throwaway XDG_CONFIG_HOME, the meeting server is off, and only processes started here are ended.
// Run: npm run test:ui on CI   SCREENSHOTS=<dir> keeps the screenshots.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { unchanged } from '../unit/db/replacement-refusal.ts';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', 'electron');
const skip = !(process.platform === 'linux' && process.env.GITHUB_ACTIONS) && 'the real app without a test profile: only on GitHub, Linux';
/** The processes whose environment names our throwaway folder: only ours. */
function ours(base) {
  return readdirSync('/proc').filter((n) => /^\d+$/.test(n) && Number(n) !== process.pid).map(Number).filter((pid) => {
    try { return readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0').includes(`XDG_CONFIG_HOME=${base}/config`); } catch { return false; }
  });
}

test('Restore opens the backup as a second company beside the running one', { timeout: 400_000, skip }, async (t) => {
  const base = await mkdtemp(path.join(os.tmpdir(), 'workforce-second-company-'));
  for (const dir of ['config', 'home']) await mkdir(path.join(base, dir));
  const first = path.join(base, 'config', 'Autark');
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^WORKFORCE_/.test(k)));
  Object.assign(env, { XDG_CONFIG_HOME: path.join(base, 'config'), HOME: path.join(base, 'home'), WORKFORCE_FAKE_ENGINE: '1' });
  await mkdir(first);
  await writeFile(path.join(first, 'settings.json'), JSON.stringify({ devices: { relay: '' } })); // no meeting server
  let app, one, two;
  t.after(async () => {
    one?.close(); two?.close();
    await app?.close().catch(() => undefined);
    for (const pid of ours(base)) try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ }
    await new Promise((r) => setTimeout(r, 1000));
    await rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
  });
  app = await electron.launch({ executablePath: electronPath, args: [root], cwd: root, timeout: 60_000, env });
  assert.equal(await app.evaluate(({ app: a }) => a.getPath('userData')), first, 'the throwaway folder, no real one');
  // Playwright puts its own switches before the app's path; a person's start has the path first (companies.ts appCommand).
  await app.evaluate((_, dir) => { process.argv.splice(1, process.argv.length - 1, dir); }, root);
  const page = await app.firstWindow();
  const info = await runtimeInfo(first);
  one = await connect(info.port, info.token);
  assert.equal((await one.call('settings.get')).devices.relay, '', 'no meeting server');
  await one.call('settings.update', { onboarding: { step: 'done' }, profile: { company: 'Proof Company' } });
  const manager = (await one.call('agents.list')).find((a) => a.template === 'manager');
  const chat = await one.call('chats.create', { title: 'Brought along', agentIds: [manager.id] });
  const backup = await one.call('system.backup', { dir: path.join(base, 'snapshot') });
  const untouched = unchanged(backup.path);
  const after = await one.call('chats.create', { title: 'Made after the backup', agentIds: [manager.id] });

  await page.waitForSelector('.shell', { timeout: 60_000 });
  // Outside a test profile a new install asks for the terms before any page (runtime/root/terms.ts termsWaived).
  await page.locator('.first-run-card[data-card="terms"]').getByRole('button', { name: 'Accept and continue', exact: true }).click({ timeout: 20_000 });
  await page.evaluate(() => { location.hash = '#/settings/about'; });
  const row = page.locator('#settings-about .set-row', { has: page.locator('.set-row-label', { hasText: /^Restore$/ }) });
  await row.waitFor({ timeout: 20_000 });
  await row.locator('input[aria-label="Backup folder"]').fill(backup.path);
  await row.getByRole('button', { name: 'Restore', exact: true }).click();
  await row.getByRole('button', { name: 'Open', exact: true }).click();

  const companies = `${first} Companies`;
  let id;
  for (const end = Date.now() + 60_000; !id && Date.now() < end; await new Promise((r) => setTimeout(r, 300))) {
    id = existsSync(companies) ? readdirSync(companies).find((n) => /^company-\d+$/.test(n)) : undefined;
  }
  assert.ok(id, `a new company folder; the row says: ${await row.textContent()}`);
  const second = path.join(companies, id);
  const info2 = await runtimeInfo(second, 90_000);
  two = await connect(info2.port, info2.token);
  const [names1, names2] = await Promise.all([one, two].map(async (c) => (await c.call('settings.get')).profile.company));
  assert.deepEqual([names1, names2], ['Proof Company', 'Proof Company (backup)']);
  const work = await two.call('work.state');
  assert.deepEqual([work.stopped, work.why], [true, 'restored'], 'the copy waits');
  assert.equal((await one.call('work.state')).stopped, false, 'the original works on');
  const titles = async (c) => (await c.call('chats.list')).map((x) => x.title);
  const [chats1, chats2] = [await titles(one), await titles(two)];
  assert.ok(chats2.includes(chat.title) && !chats2.includes(after.title), 'the copy holds the state of the backup');
  assert.ok(chats1.includes(chat.title) && chats1.includes(after.title), 'the original kept everything');
  assert.notEqual(info.port, info2.port);
  assert.ok(!existsSync(path.join(second, 'restore-from.json')), 'the note is gone');
  untouched();
  if (process.env.SCREENSHOTS) await page.screenshot({ path: path.join(process.env.SCREENSHOTS, 'second-company-original.png') });
});
