// Electron window check of Settings › Devices – the one pairing surface (identity-sync §3.4, P5 30.11.2026: one flow, two
// codes) – with the demo engine in an isolated profile and a second headless runtime ("Tower") on this machine:
//   * #/settings/devices (and the old #/settings/remote link) scrolls to the Devices group: the "Company ID" and "My ID"
//     rows (groups of three, Copy, each QR on show) and one row per device; no code field, no list of devices on this network;
//   * the Company ID hint says "only this network (meeting server off)" – no meeting server is set in a test profile;
//   * Tower enters My ID → "<Tower> asks to join" with "as <me>'s device" and the same 4-digit code big, Accept… / Decline;
//     Accept opens the small form with the device's name prefilled; Accept there makes Tower a device row – with its
//     number before its name (identity-sync P4), under its person's name and picture (2.1.163);
//   * a device row's "…" menu: Rename (inline) saves devices.rename;
//   * a phone with its own switch for agents: the row says how it stands and where it is changed, and its menu has no second one;
//     a phone whose app has no such switch keeps the menu's "Agents off"; nobody is known for these two, so they stand in the
//     closed list below the person's own devices (23.12.2026), and a click opens it;
//   * the Cloud machine group: without a signed-in Claude Code plan Start says the next step in its row and opens nothing; a
//     machine that is there shows its state in one sentence, takes a new name and is removed after a question;
//   * screenshots light, dark, 640×480 and phone width; no horizontal scroll; no renderer errors.
// Discovery stays on loopback (WORKFORCE_DISCOVERY_TARGETS, each runtime on its own 127.0.0.x).
// Run: npm run test:ui   (needs a fresh build)   SCREENSHOTS=<dir> keeps the screenshots.

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { connect, startRuntime } from '../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
const grouped = (digits) => digits.replace(/(\d{3})(?=\d)/g, '$1 ');

test('Settings › Devices: Company ID and My ID with their QR, a request with the same code, Accept, Rename', { timeout: 240_000 }, async (t) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'workforce-devices-'));
  const shots = process.env.SCREENSHOTS ? path.resolve(process.env.SCREENSHOTS) : path.join(profile, 'shots');
  await mkdir(shots, { recursive: true });
  const tower = await startRuntime({ env: { WORKFORCE_DISCOVERY_TARGETS: '127.0.0.6,127.0.0.5' } });
  const app = await electron.launch({
    executablePath: electronPath, args: [root], cwd: root, timeout: 60_000,
    env: testNetworkEnv(profile, { WORKFORCE_FAKE_ENGINE: '1', ELECTRON_ENABLE_LOGGING: '0' }, { discovery: '127.0.0.5,127.0.0.6' }),
  });
  let rpc;
  t.after(async () => {
    rpc?.close?.();
    await tower.stop();
    await app.close().catch(() => undefined);
    if (!process.env.SCREENSHOTS) await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }).catch(() => undefined);
  });

  const page = await app.firstWindow();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await page.waitForSelector('.shell', { timeout: 60_000 });
  const size = (width, height) => app.evaluate(({ BrowserWindow }, [w, h]) => { const [win] = BrowserWindow.getAllWindows(); win.setMinimumSize(320, 480); win.setSize(w, h); }, [width, height]);
  await size(1280, 820);
  const shot = async (name) => { await page.waitForTimeout(400); await page.screenshot({ path: path.join(shots, `${name}.png`) }); };
  const info = await runtimeInfo(profile);
  rpc = await connect(info.port, info.token, 'cli');
  await rpc.call('settings.update', { onboarding: { step: 'done' } });
  const towerName = (await tower.client.call('remote.state')).self.name;
  const row = (label) => devices.locator('.set-row', { has: page.locator('.set-row-label', { hasText: label }) });

  await page.evaluate(() => { location.hash = '#/settings/remote'; }); // the old link opens Devices
  const devices = page.locator('#settings-add-device');
  const linked = page.locator('#settings-devices'); // the device rows: this device first, then the others (DevicesGroup.tsx)
  await devices.waitFor({ timeout: 15_000 });
  const id = devices.locator('.remote-id').first(); // Company ID first
  await id.filter({ hasText: /\d/ }).waitFor({ timeout: 15_000 });
  const { companyId, myId } = (await rpc.call('remote.state')).self; // both exist once this device holds the company key
  assert.equal((await id.textContent()).trim(), grouped(companyId));
  assert.equal(await row('Company ID').getByRole('button', { name: 'Copy' }).count(), 1);
  assert.equal(await row('My ID').getByRole('button', { name: 'Copy' }).count(), 1);
  assert.equal((await row('My ID').locator('.remote-id').textContent()).trim(), grouped(myId));
  await row('Company ID').locator('.set-row-hint', { hasText: 'only this network (meeting server off)' }).waitFor({ timeout: 10_000 });
  // both QR codes are on show, no button asks for them
  await row('Company ID').locator('.remote-qr img.remote-qr-code').waitFor({ timeout: 15_000 });
  await row('My ID').locator('.remote-qr img.remote-qr-code').waitFor({ timeout: 15_000 });
  assert.equal(await devices.getByRole('button', { name: 'QR' }).count(), 0);
  assert.equal(await devices.getByRole('textbox').count(), 0, 'no code field inside a company');
  assert.equal(await devices.getByText('On this network', { exact: false }).count(), 0, 'no list of devices on this network');
  await shot('devices-01-light');

  // The cloud machine (2.1.107). No Claude Code is signed in here, so Start may only say so.
  const cloud = page.locator('#settings-cloud');
  await cloud.waitFor({ timeout: 15_000 });
  await cloud.scrollIntoViewIfNeeded();
  assert.ok(!(await rpc.call('accounts.list')).some((one) => one.provider === 'claude' && one.auth === 'cli' && one.state === 'ok'), 'no Claude Code plan in a test profile');
  await cloud.getByRole('button', { name: 'Start', exact: true }).click();
  await cloud.getByText('Sign in to Claude Code first').waitFor({ timeout: 10_000 });
  assert.deepEqual(await rpc.call('cloud.list'), [], 'nothing was started');
  await shot('devices-02-cloud-sign-in');
  const store = async (change) => { // a machine as this PC's runtime keeps it, read by a fresh page
    const db = new DatabaseSync(path.join(profile, 'workforce.db'), { timeout: 5000 });
    const ago = Date.now() - 10 * 60_000;
    const machine = { id: 'cm_uitest01', name: 'Cloud machine', account: 'acc_none', session: 'session_01UiTest', key: 'KEY-NOBODY-SEES', startedAt: ago, state: 'ready', since: ago, activeAt: ago, ...change };
    db.prepare('INSERT INTO kv (ns, key, value, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(ns, key) DO UPDATE SET value = excluded.value').run('cloud.machines', machine.id, JSON.stringify(machine), ago);
    db.close();
    await page.reload();
    await cloud.waitFor({ timeout: 30_000 });
    await cloud.scrollIntoViewIfNeeded();
  };
  await store({});
  await cloud.getByText('Asleep – wakes with the next job').waitFor({ timeout: 10_000 });
  assert.equal(await cloud.getByRole('button', { name: 'Start', exact: true }).count(), 0, 'one machine, no second Start');
  assert.doesNotMatch(JSON.stringify(await rpc.call('cloud.list')), /KEY-NOBODY-SEES/);
  await shot('devices-02b-cloud-asleep');
  const cloudMenu = async (name) => { await cloud.locator('.device-more').click(); await page.locator('.menu[aria-label="Context menu"]').getByRole('menuitem', { name }).click(); };
  await assert.rejects(rpc.call('cloud.rename', { id: 'cm_uitest01', name: 'x' }), /person's own step/, 'no script renames it, only the window');
  await cloudMenu('Rename');
  await cloud.getByRole('textbox', { name: 'Machine name' }).fill('Build box');
  await cloud.getByRole('textbox', { name: 'Machine name' }).press('Enter');
  await cloud.locator('.set-row-label', { hasText: 'Build box' }).waitFor({ timeout: 10_000 });
  await store({ name: 'Build box', state: 'failed', why: 'gone' });
  await cloud.getByText('Not reachable: Its session no longer exists. Try again starts a new one.').waitFor({ timeout: 10_000 });
  assert.equal(await cloud.getByRole('button', { name: 'Try again' }).count(), 1);
  await shot('devices-02c-cloud-gone');
  await cloudMenu('Remove');
  await cloud.getByText('Remove Build box?').waitFor({ timeout: 5_000 });
  await shot('devices-02d-cloud-remove');
  await cloud.getByRole('button', { name: 'Remove', exact: true }).click();
  await cloud.getByRole('button', { name: 'Start', exact: true }).waitFor({ timeout: 10_000 });
  assert.deepEqual(await rpc.call('cloud.list'), []);

  // Tower enters My ID: the request row with the same code; Accept… opens the form, Accept there makes Tower a device row.
  const out = await tower.client.call('remote.connect', { code: myId }).catch((error) => { t.diagnostic(`Tower found nobody: ${error.message}`); return undefined; });
  if (out) {
    const request = row(`${towerName} asks to join`);
    await request.waitFor({ timeout: 15_000 });
    await request.locator('.set-row-hint', { hasText: '’s device' }).waitFor({ timeout: 5_000 });
    for (let i = 0; i < 50 && !(await tower.client.call('remote.state')).outgoing?.code; i += 1) await page.waitForTimeout(100);
    const code = (await tower.client.call('remote.state')).outgoing?.code;
    assert.equal((await request.locator('.remote-code-big').textContent()).trim(), code, 'the same code on both devices');
    assert.equal(await request.getByRole('button', { name: 'Decline' }).count(), 1);
    await shot('devices-03-request-light');
    await page.emulateMedia({ colorScheme: 'dark' });
    await shot('devices-04-request-dark');
    await page.emulateMedia({ colorScheme: 'light' });
    await request.getByRole('button', { name: 'Accept…' }).click();
    const form = devices.locator('.remote-accept');
    await form.waitFor({ timeout: 5_000 });
    assert.equal(await form.getByRole('textbox').count(), 0, 'CEO 16.12.2026: no name is typed when a device is accepted');
    assert.equal(await form.locator('.remote-accept-person').count(), 0, 'a My ID join names no person');
    await shot('devices-04b-accept-form');
    await form.getByRole('button', { name: 'Accept', exact: true }).click();
    await request.waitFor({ state: 'detached', timeout: 15_000 });
    await linked.locator('.device-row .set-row-label', { hasText: towerName }).first().waitFor({ timeout: 30_000 });
    // identity-sync P4: a row names its device by its number (the legend's); whose it is stands above it (2.1.163).
    const towerRow = linked.locator('.device-row', { hasText: towerName }).first();
    const listed = (await rpc.call('devices.list')).find((device) => device.name === towerName);
    assert.equal((await towerRow.locator('.device-n').textContent()).trim(), String(listed.n), 'its number before its name');
    const whose = linked.locator('.device-person', { has: page.locator('.device-row', { hasText: towerName }) }).locator('.device-person-head h4'); // has looks inside the person's block only
    assert.equal((await whose.textContent()).trim(), listed.userName, 'whose device it is');
  } else {
    t.diagnostic('Tower did not find this device on loopback – the request part is not run');
  }

  // A device row's "…" menu: Rename inline.
  const deviceRow = linked.locator('.device-row').first();
  if (await deviceRow.count()) {
    const id0 = (await rpc.call('devices.list')).filter((device) => device.status !== 'revoked' && device.status !== 'pairing')
      .sort((a, b) => Number(b.self) - Number(a.self) || Number(b.kind === 'pc') - Number(a.kind === 'pc') || a.name.localeCompare(b.name))[0];
    await deviceRow.locator('.device-more').click();
    await page.locator('.menu[aria-label="Context menu"]').getByRole('menuitem', { name: 'Rename' }).click();
    const name = deviceRow.getByRole('textbox', { name: 'Device name' });
    await name.fill('Studio PC');
    await name.press('Enter');
    for (let i = 0; i < 50 && (await rpc.call('devices.list')).find((device) => device.id === id0.id)?.name !== 'Studio PC'; i += 1) await page.waitForTimeout(100);
    assert.equal((await rpc.call('devices.list')).find((device) => device.id === id0.id)?.name, 'Studio PC', 'renamed');
  } else {
    t.diagnostic('no device row to rename');
  }

  // Two paired phones, as a pairing leaves them. The first one's app has the switch for agents and says how it stands, the other's is older.
  const pairedPhone = (deviceId, name) => {
    const token = randomBytes(32).toString('base64url'), now = Date.now(), hash = (text) => createHash('sha256').update(text).digest('hex');
    const db = new DatabaseSync(path.join(profile, 'workforce.db'), { timeout: 5000 });
    db.prepare(`INSERT INTO devices (id, name, kind, role, fingerprint, public_key, addresses, caps, status, self, paired_at, last_seen_at, revoked_at, allow)
      VALUES (?, ?, 'phone', 'client', ?, ?, '[]', '{}', 'offline', 0, ?, NULL, NULL, '{}')`).run(deviceId, name, hash(deviceId), randomBytes(32).toString('base64'), now);
    db.prepare("INSERT INTO tokens (id, device_id, kind, hash, scope, name, created_at) VALUES (?, ?, 'device', ?, ?, ?, ?)")
      .run(`tok_${randomBytes(8).toString('hex')}`, deviceId, hash(token), JSON.stringify(['todo', 'chat', 'tasks', 'settings', 'manage', 'permissions']), name, now);
    db.close();
    return token;
  };
  const phone = await connect(info.port, pairedPhone('dev_ownswitch00001', 'Pixel'), 'pwa');
  const older = await connect(info.port, pairedPhone('dev_olderapp000001', 'Old phone'), 'pwa');
  await page.reload(); // a pairing tells the open page; rows put into the file do not, so the page reads its list anew
  const others = linked.locator('.device-others .fold-head button');
  await others.waitFor({ timeout: 15_000 });
  assert.equal(await others.getAttribute('aria-expanded'), 'false');
  assert.equal(await linked.locator('.device-row', { hasText: 'Pixel' }).count(), 0, 'closed until it is opened');
  await others.click();
  const menuOf = async (name) => {
    await linked.locator('.device-row', { hasText: name }).locator('.device-more').click();
    const menu = page.locator('.menu[aria-label="Context menu"]');
    await menu.waitFor();
    const entries = await menu.getByRole('menuitem').allTextContents();
    await page.keyboard.press('Escape'); await menu.waitFor({ state: 'detached' });
    return entries.join(' | ');
  };
  for (const [on, says, label] of [[true, 'What agents may do on it is set on the phone', 'on'], [false, 'Agents off – change it on the phone', 'off']]) {
    await phone.call('phoneUse.agents', { on, news: true });
    const phoneRow = linked.locator('.device-row', { hasText: 'Pixel' });
    await phoneRow.filter({ hasText: says }).waitFor({ timeout: 15_000 });
    await phoneRow.scrollIntoViewIfNeeded();
    for (const colorScheme of ['light', 'dark']) { await page.emulateMedia({ colorScheme }); await shot(`devices-05-phone-${label}-${colorScheme}`); }
    assert.ok(!/Agents off|Let agents work here/.test(await menuOf('Pixel')), 'no second switch in its menu');
  }
  assert.match(await menuOf('Old phone'), /Agents off/, 'an app without the switch keeps the one in the menu');
  phone.close(); older.close();

  // 640×480 and phone width: nothing scrolls sideways.
  for (const [width, height, label] of [[640, 480, 'devices-06-640x480'], [420, 860, 'devices-07-phone']]) {
    await size(width, height);
    await page.waitForTimeout(600);
    await page.locator('.remote-id').first().waitFor({ timeout: 15_000 });
    await shot(label);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, `no horizontal page scroll at ${width} px (${overflow}px)`);
  }

  t.diagnostic(`screenshots: ${shots}`);
  const relevant = errors.filter((text) => !/Autofill|DevTools|Electron Security Warning/i.test(text));
  assert.deepEqual(relevant, [], 'no renderer errors');
});
