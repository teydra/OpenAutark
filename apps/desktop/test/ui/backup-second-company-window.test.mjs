// Restore in the real app, not in a test profile (a test profile opens no second company, main/index.ts): Settings, About,
// Restore opens the backup as a second company in a second process, that one waits for Start, and the running company and the
// backup folder stay as they are (6.1.27, runtime/portability/new-company.ts).
// Only on GitHub's machines: an app without a test profile would meet the real network and, on Windows, the real company
// folders. On Linux everything lies in a throwaway XDG_CONFIG_HOME; on Windows Electron takes the account's own AppData, so
// there the whole machine is the throwaway (build.yml, native-tcp-windows) and a folder that already exists is left alone.
// Windows has its own run because it deletes no file another window holds open. That case itself is in
// test/unit/portability/new-company.test.ts: here the backup opened without that guard too (24.12.2026).
// The meeting server is off, and at the end every Electron of this checkout is ended: both companies are its processes.
// Run: npm run test:ui on CI   SCREENSHOTS=<dir> keeps the screenshots.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { connect } from '../e2e/lib/runtime-client.mjs';
import { unchanged } from '../unit/db/replacement-refusal.ts';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const windows = process.platform === 'win32';
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', windows ? 'electron.exe' : 'electron');
const throwaway = windows ? process.env.RUNNER_ENVIRONMENT === 'github-hosted' : process.platform === 'linux'; // a runner of one's own keeps its AppData
const skip = !(process.env.GITHUB_ACTIONS && throwaway) && 'the real app without a test profile: only on GitHub, Linux and its own Windows machines';
/** The processes started here: the Electron of this checkout, and what it starts (on Linux by the throwaway folder in their environment, on Windows the adb server).
 *  The environment alone misses the second company on Linux; left running, it kept this file from ending, 45 minutes long (24.12.2026). */
function ours(base) {
  if (windows) {
    const list = execFileSync('powershell.exe', ['-NoProfile', '-Command', 'Get-Process electron -ErrorAction SilentlyContinue | Where-Object Path -eq $env:OURS | ForEach-Object Id; Get-Process adb -ErrorAction SilentlyContinue | ForEach-Object Id; exit 0'], { env: { ...process.env, OURS: electronPath }, encoding: 'utf8', timeout: 30_000 });
    return list.split(/\s+/).filter(Boolean).map(Number);
  }
  const read = (pid, name) => { try { return readFileSync(`/proc/${pid}/${name}`, 'utf8'); } catch { return ''; } }; // gone, or not ours to read
  return readdirSync('/proc').filter((n) => /^\d+$/.test(n) && Number(n) !== process.pid).map(Number)
    .filter((pid) => read(pid, 'cmdline').startsWith(electronPath) || read(pid, 'environ').split('\0').includes(`XDG_CONFIG_HOME=${base}/config`));
}

/** The end of each log of the companies in `dir`. */
function logs(dir) {
  if (!existsSync(dir)) return 'no second company was made';
  const files = readdirSync(dir, { recursive: true }).filter((name) => /[\\/]logs[\\/][^\\/]+$/.test(name));
  return files.map((name) => { try { return `--- ${name}\n${readFileSync(path.join(dir, name), 'utf8').slice(-4000)}`; } catch (error) { return `--- ${name}: ${error.message}`; } }).join('\n') || 'the second company wrote no log';
}

test('Restore opens the backup as a second company beside the running one', { timeout: 300_000, skip }, async (t) => {
  const begun = Date.now();
  const step = (words) => console.log(`${((Date.now() - begun) / 1000).toFixed(1)} s: ${words}`); // at once: a run that hangs shows where
  const base = await mkdtemp(path.join(os.tmpdir(), 'workforce-second-company-'));
  for (const dir of ['config', 'home']) await mkdir(path.join(base, dir));
  const first = path.join(windows ? process.env.APPDATA : path.join(base, 'config'), 'Autark');
  const companies = `${first} Companies`;
  for (const dir of [first, companies]) assert.ok(!existsSync(dir), `${dir} is there already: this machine is no throwaway`);
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^WORKFORCE_/.test(k)));
  Object.assign(env, windows ? {} : { XDG_CONFIG_HOME: path.join(base, 'config'), HOME: path.join(base, 'home') }, { WORKFORCE_FAKE_ENGINE: '1' });
  await mkdir(first);
  await writeFile(path.join(first, 'settings.json'), JSON.stringify({ devices: { relay: '' } })); // no meeting server
  let app, one, two, passed = false;
  t.after(async () => {
    if (!passed) t.diagnostic(logs(companies)); // before they go: why the copy did not open
    step(passed ? 'done, the apps close' : 'not passed, the apps close');
    one?.close(); two?.close();
    // Not app.close(): the tray keeps the app running after its window.
    try { for (const pid of ours(base)) try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } } catch (error) { step(`processes not listed: ${error.message}`); }
    await new Promise((r) => setTimeout(r, 1000));
    for (const dir of windows ? [base, first, companies] : [base]) await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
    step('the apps are gone');
  });
  step('the app starts');
  app = await electron.launch({ executablePath: electronPath, args: [root], cwd: root, timeout: 60_000, env });
  assert.equal(await app.evaluate(({ app: a }) => a.getPath('userData')), first, 'the throwaway folder, no real one');
  // Playwright puts its own switches before the app's path; a person's start has the path first (companies.ts appCommand).
  await app.evaluate((_, dir) => { process.argv.splice(1, process.argv.length - 1, dir); }, root);
  const page = await app.firstWindow();
  step('its window is there');
  const info = await runtimeInfo(first);
  one = await connect(info.port, info.token);
  assert.equal((await one.call('settings.get')).devices.relay, '', 'no meeting server');
  await one.call('settings.update', { onboarding: { step: 'done' }, profile: { company: 'Proof Company' } });
  const manager = (await one.call('agents.list')).find((a) => a.template === 'manager');
  const chat = await one.call('chats.create', { title: 'Brought along', agentIds: [manager.id] });
  step('the backup is made');
  const backup = await one.call('system.backup', { dir: path.join(base, 'snapshot') });
  // Backups made up to 0.3.76-beta.7 carry this folder of Chromium's, and the new company's window may hold its own open.
  const state = 'Extension State';
  t.diagnostic(`${state}: ${existsSync(path.join(first, state)) ? 'in the company folder' : 'not in the company folder'}, ${existsSync(path.join(backup.path, state)) ? 'in the backup' : 'not in the backup'}`);
  if (existsSync(path.join(first, state))) cpSync(path.join(first, state), path.join(backup.path, state), { recursive: true });
  const untouched = unchanged(backup.path);
  const after = await one.call('chats.create', { title: 'Made after the backup', agentIds: [manager.id] });

  step('the backup is there, Settings opens');
  await page.waitForSelector('.shell', { timeout: 60_000 });
  // Outside a test profile a new install asks for the terms before any page (runtime/root/terms.ts termsWaived).
  await page.locator('.first-run-card[data-card="terms"]').getByRole('button', { name: 'Accept and continue', exact: true }).click({ timeout: 20_000 });
  await page.evaluate(() => { location.hash = '#/settings/about'; });
  const row = page.locator('#settings-about .set-row', { has: page.locator('.set-row-label', { hasText: /^Restore$/ }) });
  await row.waitFor({ timeout: 20_000 });
  await row.locator('input[aria-label="Backup folder"]').fill(backup.path);
  await row.getByRole('button', { name: 'Restore', exact: true }).click();
  await row.getByRole('button', { name: 'Open', exact: true }).click();
  step('Restore and Open are pressed');

  let id;
  for (const end = Date.now() + 60_000; !id && Date.now() < end; await new Promise((r) => setTimeout(r, 300))) {
    id = existsSync(companies) ? readdirSync(companies).find((n) => /^company-\d+$/.test(n)) : undefined;
  }
  assert.ok(id, `a new company folder; the row says: ${await row.textContent()}`);
  const second = path.join(companies, id);
  step(`the new company's folder is there: ${id}`);
  const info2 = await runtimeInfo(second, 90_000);
  two = await connect(info2.port, info2.token);
  step('the new company answers');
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
  passed = true;
});
