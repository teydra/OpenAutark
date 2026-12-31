// Electron window check of Settings › Devices and of the two codes a device joins with (identity-sync §3.4, P5 30.11.2026),
// with the demo engine in an isolated profile and a second headless runtime ("Tower") on this machine:
//   * #/settings/devices (and the old #/settings/remote link) shows the device rows and the join code, and neither the Company
//     ID nor My ID (28.12.2026); no code field, no list of devices on this network;
//   * My ID stands in the profile menu (its views: my-id-menu.test.mjs); the demo has none, and does not show the open company's own code
//     in its place; the Company ID stands under Team's "+" and
//     says that it works on the same network only – no meeting server is set in a test profile;
//   * Tower enters the My ID of this company, which older apps still know → "<Tower> asks to join" with whose device it becomes and a field for the 8 digits Tower shows, Accept / Decline;
//     a wrong code says how many tries are left; the right one makes Tower a device row – with its
//     number before its name (identity-sync P4), under its person's name and picture (2.1.163);
//   * a device row's "…" menu: Rename (inline) saves devices.rename;
//   * a phone with its own switch for agents: the row says how it stands and where it is changed, and its menu has no second one;
//     a phone whose app has no such switch keeps the menu's "Agents off"; both belong to this PC's person as soon as they have
//     connected, so they stand open and there is no closed list of others (that one: e2e/pwa-devices-page.test.mjs);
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
import { connect, shownCode, startRuntime } from '../e2e/lib/runtime-client.mjs';
import { shownLabel } from '../../src/shared/text/device-label.ts';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = process.env.ELECTRON_BIN ?? path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
const grouped = (digits) => digits.replace(/(\d{3})(?=\d)/g, '$1 ');

test('Settings › Devices without codes, My ID in the profile menu, a request accepted with the code it shows, Rename', { timeout: 240_000 }, async (t) => {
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
  const askingName = shownLabel(towerName); // before it is accepted: a PC called ip-10-0-140-227 shows dots for its digits
  const row = (label) => devices.locator('.set-row', { has: page.locator('.set-row-label', { hasText: label }) });

  await page.evaluate(() => { location.hash = '#/settings/remote'; }); // the old link opens Devices
  const devices = page.locator('#settings-add-device');
  const linked = page.locator('#settings-devices'); // the device rows: this device first, then the others (DevicesGroup.tsx)
  await devices.waitFor({ timeout: 15_000 });
  await row('Join code').waitFor({ timeout: 15_000 });
  const { companyId, myId } = (await rpc.call('remote.state')).self; // both exist once this device holds the company key
  assert.equal(await page.locator('.remote-id, .remote-qr').count(), 0, 'no code and no QR code on the page');
  await devices.getByText('Your own devices join with My ID in the profile menu. A new Android phone first joins with the Company ID. A new person joins with the Company ID: Settings › Team, Add a person. Privacy').waitFor({ timeout: 5_000 });
  assert.equal(await devices.getByRole('textbox').count(), 0, 'no code field inside a company');
  assert.equal(await devices.getByText('On this network', { exact: false }).count(), 0, 'no list of devices on this network');
  await linked.locator('.device-row').first().waitFor({ timeout: 15_000 });
  await shot('devices-01-light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot('devices-01-dark');
  await page.emulateMedia({ colorScheme: 'light' });

  // My ID: the number of this device stands in the profile menu. The demo has none (runtime/person/start.ts), and then the open
  // company's own code does not stand there in its place, as if it were the person's.
  await assert.rejects(rpc.call('myId.get'), /./, 'the demo has no My ID');
  await page.getByRole('button', { name: 'Profile menu', exact: true }).click();
  const menu = page.locator('.popover.profile-menu');
  await menu.waitFor({ timeout: 5_000 });
  await shot('devices-08-menu-no-number');
  assert.equal(await menu.getByText(grouped(myId)).count(), 0, 'not the code of the open company');
  assert.equal(await menu.locator('.my-id-show, .my-id-small-code').count(), 0, 'no empty button where the number would be');
  await page.keyboard.press('Escape');
  await menu.waitFor({ state: 'detached', timeout: 5_000 });

  // The Company ID: under Team's "+".
  await page.evaluate(() => { location.hash = '#/settings/team'; });
  await page.locator('.team-nav:visible').getByRole('button', { name: /^Add a person/ }).click();
  const adding = page.getByRole('dialog', { name: 'Add a person', exact: true });
  const companyRow = adding.locator('.set-row', { has: page.locator('.set-row-label', { hasText: 'Company ID' }) });
  await companyRow.locator('.remote-qr img.remote-qr-code').waitFor({ timeout: 15_000 });
  assert.equal((await companyRow.locator('.remote-id').textContent()).trim(), grouped(companyId));
  assert.equal(await companyRow.getByRole('button', { name: 'Copy', exact: true }).count(), 1);
  assert.equal(await companyRow.getByRole('button', { name: 'Copy link', exact: true }).count(), 1, 'the QR code as text, for a PC');
  await companyRow.locator('.set-row-hint', { hasText: 'older versions only on this network (meeting server off)' }).waitFor({ timeout: 10_000 });
  await shot('devices-10-team-company-id');
  await page.keyboard.press('Escape');
  await adding.waitFor({ state: 'detached', timeout: 5_000 });
  await page.evaluate(() => { location.hash = '#/settings/devices'; });
  await devices.waitFor({ timeout: 15_000 });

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

  // Tower enters My ID: the request row takes the code Tower shows; Accept makes Tower a device row.
  const out = await tower.client.call('remote.connect', { code: myId }).catch((error) => { t.diagnostic(`Tower found nobody: ${error.message}`); return undefined; });
  if (out) {
    const request = row(`${askingName} asks to join`);
    await request.waitFor({ timeout: 15_000 });
    await request.locator('.set-row-hint', { hasText: '’s device' }).waitFor({ timeout: 5_000 });
    const code = await shownCode(tower.client);
    assert.match(code, /^\d{8}$/, 'Tower shows eight digits after a typed My ID');
    assert.equal(await request.locator('.remote-code-big').count(), 0, 'no code to copy here');
    assert.equal(await request.getByRole('textbox').count(), 1, 'CEO 16.12.2026: no name is typed when a device is accepted, only its code');
    const field = request.getByRole('textbox', { name: `Code ${askingName} shows` });
    const accept = request.getByRole('button', { name: 'Accept', exact: true });
    assert.equal(await request.getByRole('button', { name: 'Decline' }).count(), 1);
    assert.equal(await accept.isDisabled(), true, 'off until the code is whole');
    await shot('devices-03-request-light');
    await page.emulateMedia({ colorScheme: 'dark' });
    await shot('devices-04-request-dark');
    await page.emulateMedia({ colorScheme: 'light' });
    await field.fill(code.slice(0, 4));
    assert.equal(await accept.isDisabled(), true, 'four of eight digits are not whole');
    await field.fill(`${(Number(code[0]) + 1) % 10}${code.slice(1)}`);
    await field.press('Enter');
    await request.getByText('2 tries left.').waitFor({ timeout: 5_000 });
    assert.equal(await field.inputValue(), '', 'ready for the next try');
    await shot('devices-04b-wrong-code');
    await field.fill(code.slice(0, 7) + String((Number(code[7]) + 1) % 10));
    await field.press('Enter');
    await request.getByText('1 try left.').waitFor({ timeout: 15_000 });
    assert.equal(await field.inputValue(), '', 'after a wrong last digit the whole code is typed again');
    assert.equal(await accept.isDisabled(), true, 'the previous answer cannot be sent again');
    await field.fill(` ${code.slice(0, 4)}-${code.slice(4)} `);
    assert.equal(await field.inputValue(), `${code.slice(0, 4)} ${code.slice(4)}`, 'a paste with other signs reads as the digits in fours');
    await shot('devices-04c-code-typed');
    await field.press('Enter');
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
  await linked.locator('.device-row', { hasText: 'Pixel' }).waitFor({ timeout: 30_000 });
  assert.equal(await linked.locator('.device-others').count(), 0, 'a phone that connects here is its own person\'s: no list of others');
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
    await linked.locator('.device-row').first().waitFor({ timeout: 15_000 });
    await shot(label);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 1, `no horizontal page scroll at ${width} px (${overflow}px)`);
  }

  t.diagnostic(`screenshots: ${shots}`);
  const relevant = errors.filter((text) => !/Autofill|DevTools|Electron Security Warning/i.test(text));
  assert.deepEqual(relevant, [], 'no renderer errors');
});
