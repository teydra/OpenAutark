// End-to-end flows of backup and restore over the real headless runtime (demo engine, temp
// profiles), exactly as the desktop window and the CLI reach them over WebSocket RPC.
// No installation replaces its data (836f74bdf8, #766): a backup opens as a new company beside the
// running one (24.12.2026, runtime/portability/new-company.ts). Only the desktop app can open a
// company, so the headless system.restore refuses; the new company is staged here as the desktop
// does it, and its first start runs for real:
//  1. Backup → later changes → the headless restore is refused and changes nothing; the backup
//     opened as a new company has the backed-up state (chat, attached file) and waits for Start.
//  2. (An agent's export file went: nobody called agents.export; Duplicate is the skill page team/duplicate.)
//  3. Media library: an attachment is measured, an agent describes it with its media tool, and
//     the person finds it by that description.
//  4. MM7: beside a second installation (another data folder = another PC) the backup opens as a new
//     company; no CLI login (accounts/ is not in a backup) and no secret value travels, and the headless
//     runtime says it cannot restart itself (the desktop app's restart is RuntimeHost's, unit-tested).
//  5. MM8: the workspace's and agents' skills are in the new company.
// Run: npm run build && node --test test/e2e/runtime-portability.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stageNewCompany } from '../../src/runtime/portability/new-company.ts';
import { startRuntime } from './lib/runtime-client.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const ICON = path.join(root, 'assets', 'icon.png'); // real 1024×1024 PNG of this repo
const REFUSED = { code: 'unavailable', message: /^A backup opens as a new company only in the Autark desktop app/ };

async function attachIcon(client, conversationId, body) {
  const ref = await client.call('files.upload', { name: 'icon.png', mime: 'image/png', dataBase64: (await readFile(ICON)).toString('base64') });
  await client.call('messages.send', { conversationId, body, attachments: [{ fileId: ref.id, name: ref.name, mime: ref.mime, size: ref.size }] });
  return ref;
}

async function until(check, what, timeoutMs = 20_000) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error(`timeout waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

/** The backup opened as a new company: its first start puts the data in, and its agents wait for Start. */
async function openCopy(t, backupPath) {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'workforce-e2e-copy-'));
  stageNewCompany(dataDir, backupPath, Date.now());
  const runtime = await startRuntime({ dataDir });
  t.after(() => runtime.stop());
  assert.ok(!existsSync(path.join(dataDir, 'restore-from.json')), 'the first start put the backup in');
  const work = await runtime.client.call('work.state');
  assert.equal(work.stopped, true, 'the agents of the new company wait');
  assert.equal(work.why, 'restored');
  assert.equal((await runtime.client.call('system.restoreStatus')).last?.from, path.resolve(backupPath));
  return runtime;
}

/** No restore is waiting, none was tried and no data was moved aside. */
function assertUntouched(dataDir) {
  const names = readdirSync(dataDir);
  assert.ok(!names.includes('restore-from.json'), 'no restore is staged for the next start');
  assert.ok(!names.includes('restore-failed.json'), 'no restore was tried');
  assert.ok(!names.some((name) => name.startsWith('before-restore-')), 'no data was moved aside');
}

test('a headless restore is refused and changes nothing; the backup opens as a new company with the backed-up state', { timeout: 180_000 }, async (t) => {
  const backups = await mkdtemp(path.join(os.tmpdir(), 'workforce-e2e-backups-'));
  t.after(() => rm(backups, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const first = await startRuntime({ keepData: true });
  // Stopped by hand before the restart; this only covers a failure before that point (a live
  // child would keep the test process running, and keepData would leave its profile behind).
  let firstStopped = false;
  t.after(async () => {
    if (firstStopped) return;
    await first.stop();
    await rm(first.dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined);
  });
  const { client } = first;
  const manager = (await client.call('agents.list')).find((agent) => agent.template === 'manager');
  const kept = await client.call('chats.create', { title: 'Kept by the backup', agentIds: [manager.id] });
  const icon = await attachIcon(client, kept.id, 'Logo for the backup');

  const backup = await client.call('system.backup', { dir: path.join(backups, 'snapshot') });
  assert.ok(backup.bytes > 0, 'the backup has content');
  assert.ok(existsSync(path.join(backup.path, 'manifest.json')), 'the manifest is written');

  const later = await client.call('chats.create', { title: 'Created after the backup', agentIds: [manager.id] });
  await assert.rejects(client.call('system.restore', { path: path.join(first.dataDir, 'nowhere') }), { code: 'bad_request', message: /outside the data folder/ });
  await assert.rejects(client.call('system.restore', { path: backup.path }), REFUSED);
  assert.equal((await client.call('system.restoreStatus')).staged, undefined);
  assert.ok((await client.call('chats.list')).some((chat) => chat.id === later.id));
  await first.stop();
  firstStopped = true;

  const second = await startRuntime({ dataDir: first.dataDir });
  t.after(() => second.stop());
  const chats = await second.client.call('chats.list');
  assert.ok(chats.some((chat) => chat.id === kept.id) && chats.some((chat) => chat.id === later.id), 'the next start has everything, also what came after the backup');
  assertUntouched(first.dataDir);

  const copy = await openCopy(t, backup.path);
  const saved = await copy.client.call('chats.list');
  assert.ok(saved.some((chat) => chat.id === kept.id), 'the backed-up chat is in the new company');
  assert.ok(!saved.some((chat) => chat.id === later.id), 'the later chat is not');
  const read = await copy.client.call('files.read', { id: icon.id });
  assert.equal(Buffer.from(read.dataBase64, 'base64').length, icon.size, 'the attached file is in it with its bytes');
});

test('media library: measured on attach, described by an agent, found by the person', { timeout: 180_000 }, async (t) => {
  const runtime = await startRuntime();
  t.after(() => runtime.stop());
  const { client } = runtime;
  const manager = (await client.call('agents.list')).find((agent) => agent.template === 'manager');
  const chat = await client.call('chats.create', { title: 'Brand assets', agentIds: [manager.id] });
  await client.call('events.subscribe', { topics: ['chats', `chat:${chat.id}`] });
  const icon = await attachIcon(client, chat.id, 'Our app icon');

  const measured = await until(async () => (await client.call('media.list', { conversationId: chat.id })).find((row) => row.fileId === icon.id && row.width), 'the probe');
  assert.equal(measured.kind, 'image');
  assert.equal(measured.width, 1024);
  assert.equal(measured.height, 1024);
  assert.equal(measured.description, undefined, 'nothing is described automatically');

  const args = JSON.stringify({ fileId: icon.id, description: 'App icon: a white W on a blue rounded square.', tags: ['icon', 'brand'] });
  await client.call('messages.send', { conversationId: chat.id, body: `@Manager describe it [[tool:media.describe ${args}]]` });
  const described = await client.waitFor('media.upserted', (row) => row.fileId === icon.id && row.description, 90_000).catch(async (error) => {
    const page = await client.call('messages.list', { conversationId: chat.id });
    const lines = (page.items ?? page).map((message) => `${message.authorId} [${message.state}] ${String(message.body).slice(0, 160)} ${message.error ? JSON.stringify(message.error) : ''}`);
    throw new Error(`${error.message}\n${lines.join('\n')}`);
  });
  assert.equal(described.describedBy, manager.id, 'the agent is recorded as author');
  assert.deepEqual(described.tags, ['icon', 'brand']);

  const found = await client.call('media.list', { text: 'blue square' });
  assert.ok(found.some((row) => row.fileId === icon.id), 'the person finds it by the description');
  assert.ok(!(await client.call('media.list', { text: 'zebra' })).some((row) => row.fileId === icon.id));

  const edited = await client.call('media.describe', { fileId: icon.id, description: 'App icon (white W, blue).', tags: ['icon'] });
  assert.equal(edited.describedBy, 'human', 'a person’s edit is recorded as the person’s');
});

test('beside a second installation the backup opens as a new company; no login and no secret value travels', { timeout: 240_000 }, async (t) => {
  const backups = await mkdtemp(path.join(os.tmpdir(), 'workforce-e2e-backups-'));
  t.after(() => rm(backups, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const oldPc = await startRuntime({ keepData: true });
  let oldStopped = false;
  t.after(async () => {
    if (!oldStopped) await oldPc.stop();
    await rm(oldPc.dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined);
  });
  const manager = (await oldPc.client.call('agents.list')).find((agent) => agent.template === 'manager');
  const moved = await oldPc.client.call('chats.create', { title: 'Moved to the new PC', agentIds: [manager.id] });
  await oldPc.client.call('secrets.save', { label: 'Shop login', kind: 'password', value: 'e2e-placeholder-value' });

  // A CLI login of the old installation (a placeholder file in its home), there before the backup is taken.
  const login = path.join('accounts', 'codex', 'acc_e2emovedhome01', 'auth.json');
  await mkdir(path.dirname(path.join(oldPc.dataDir, login)), { recursive: true });
  await writeFile(path.join(oldPc.dataDir, login), '{"note":"e2e placeholder, not a login"}');
  const backup = await oldPc.client.call('system.backup', { dir: path.join(backups, 'snapshot') });
  assert.ok(existsSync(path.join(oldPc.dataDir, login)), 'the old installation has the login');
  assert.ok(!existsSync(path.join(backup.path, 'accounts')), 'no CLI login in the backup');
  await oldPc.stop();
  oldStopped = true;

  const newPc = await startRuntime({ keepData: true });
  const newData = newPc.dataDir;
  let running = newPc; // the live runtime of the second installation (null while stopped)
  t.after(async () => {
    if (running) await running.stop();
    await rm(newData, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined);
  });
  await assert.rejects(newPc.client.call('system.restore', { path: backup.path }), REFUSED);
  const status = await newPc.client.call('system.restoreStatus');
  assert.equal(status.staged, undefined);
  assert.equal(status.canRestart, false, 'a headless runtime cannot restart itself');
  await assert.rejects(newPc.client.call('system.restartRuntime'), (error) => error.code === 'unavailable');
  running = null;
  await newPc.stop();

  running = await startRuntime({ dataDir: newData, keepData: true });
  assert.ok(!(await running.client.call('chats.list')).some((chat) => chat.id === moved.id), 'nothing of the backup arrived');
  assertUntouched(newData);

  const copy = await openCopy(t, backup.path);
  assert.ok((await copy.client.call('chats.list')).some((chat) => chat.id === moved.id), 'the data is in the new company');
  assert.ok(!existsSync(path.join(copy.dataDir, login)), 'the login never travels');
  assert.equal((await copy.client.call('system.restoreStatus')).last.reentry.secrets, 1, 'the secret has to be entered again');
});

test('the workspace’s and the agents’ skills are in the company opened from the backup', { timeout: 180_000 }, async (t) => {
  const backups = await mkdtemp(path.join(os.tmpdir(), 'workforce-e2e-backups-'));
  t.after(() => rm(backups, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const first = await startRuntime({ keepData: true });
  let firstStopped = false;
  t.after(async () => {
    if (firstStopped) return;
    await first.stop();
    await rm(first.dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined);
  });
  const { client } = first;
  const manager = (await client.call('agents.list')).find((agent) => agent.template === 'manager');
  await client.call('skills.save', { name: 'house-voice', description: 'How we write.', body: 'Short and warm.' });
  await client.call('skills.save', { name: 'weekly-review', description: 'The manager’s weekly review.', body: 'Check every team.', ownerAgentId: manager.id });
  const before = await client.call('skills.list');
  const reviewAt = before.find((skill) => skill.name === 'weekly-review').path;
  const slug = path.basename(path.dirname(path.dirname(reviewAt))); // <workspace>/agents/<slug>/skills/<name>

  const backup = await client.call('system.backup', { dir: path.join(backups, 'snapshot') });
  const manifest = JSON.parse(await readFile(path.join(backup.path, 'manifest.json'), 'utf8'));
  assert.equal(manifest.format, 'workforce-backup');
  const voiceSaved = path.join(backup.path, 'workspace-skills', 'house-voice');
  const reviewSaved = path.join(backup.path, 'workspace-agent-skills', slug, 'weekly-review');
  assert.match(await readFile(path.join(voiceSaved, 'SKILL.md'), 'utf8'), /Short and warm/, 'the workspace skills are in the backup');
  assert.match(await readFile(path.join(reviewSaved, 'SKILL.md'), 'utf8'), /Check every team/, 'the agents’ own skills too');

  await client.call('skills.delete', { name: 'house-voice' });
  await client.call('skills.delete', { name: 'weekly-review' });
  await assert.rejects(client.call('system.restore', { path: backup.path }), REFUSED);
  assert.ok(!(await client.call('skills.list')).some((skill) => skill.name === 'house-voice' || skill.name === 'weekly-review'), 'the refused restore brought nothing back');
  await first.stop();
  firstStopped = true;

  const second = await openCopy(t, backup.path);
  const skills = await second.client.call('skills.list');
  assert.ok(skills.some((skill) => skill.name === 'house-voice'), 'the workspace skill is there');
  const review = skills.find((skill) => skill.name === 'weekly-review');
  assert.equal(review?.ownerAgentId, manager.id, 'the manager’s own skill is there');
  assert.match((await second.client.call('files.readPath', { path: path.join(review.path, 'SKILL.md') })).text, /Check every team/);
});
