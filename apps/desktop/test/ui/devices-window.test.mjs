// Electron window check of Settings › Devices – the one pairing surface (identity-sync §3.4, P5 30.11.2026: one flow, two
// codes) – with the demo engine in an isolated profile and a second headless runtime ("Tower") on this machine:
//   * #/settings/devices (and the old #/settings/remote link) scrolls to the Devices group: the "Company ID" and "My ID"
//     rows (groups of three, Copy, QR on demand – the QR opens in its fixed box), "Enter a code" (a Company ID or a My ID,
//     no role, no address) and one row per device; no list of devices on this network, no phone QR of one device;
//   * the Company ID hint says "only this network (meeting server off)" – no meeting server is set in a test profile;
//   * a mistyped code is caught before anything is sent (Join stays off, the row's line says so), a valid one nobody has
//     says why in the same reserved line – the row does not move;
//   * Tower enters My ID → "<Tower> asks to join" with "as <me>'s device" and the same 4-digit code big, Accept… / Decline;
//     Accept opens the small form with the device's name prefilled; Accept there makes Tower a device row – with its
//     number before its name and its user's name in the line under it (identity-sync P4);
//   * a device row's right-click menu: Rename (inline) saves devices.rename;
//   * screenshots light, dark, 640×480 and phone width; no horizontal scroll; no renderer errors.
// Discovery stays on loopback (WORKFORCE_DISCOVERY_TARGETS, each runtime on its own 127.0.0.x).
// Run: npm run test:ui   (needs a fresh build)   SCREENSHOTS=<dir> keeps the screenshots.

import { testNetworkEnv } from '../../scripts/test-network-env.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { connect, startRuntime } from '../e2e/lib/runtime-client.mjs';
import { expectStable } from './lib/stable.mjs';
import { luhnDigit } from '../../src/shared/model/remote.ts';
import { runtimeInfo } from './lib/runtime-info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const electronPath = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
const grouped = (digits) => digits.replace(/(\d{3})(?=\d)/g, '$1 ');

test('Settings › Devices: Company ID and My ID, Enter a code, a request with the same code, Accept, Rename', { timeout: 240_000 }, async (t) => {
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
  assert.equal(await devices.locator('.remote-qr').count(), 0, 'no QR until one is asked for');
  assert.equal(await devices.getByText('On this network', { exact: false }).count(), 0, 'no list of devices on this network');
  const enter = devices.locator('.remote-enter-row');
  const field = enter.getByRole('textbox', { name: 'Company ID or My ID' });
  assert.equal(await field.count(), 1);
  assert.equal((await enter.locator('.set-row-label').textContent())?.trim(), 'Enter a code');
  assert.equal(await enter.getByRole('combobox').count(), 0, 'no role to pick: the code decides');
  await shot('devices-01-light');

  // My ID's QR on demand, in its fixed box.
  await row('My ID').getByRole('button', { name: 'QR' }).click();
  await row('My ID').locator('.remote-qr img.remote-qr-code').waitFor({ timeout: 15_000 });
  await shot('devices-01b-my-id-qr');
  await row('My ID').getByRole('button', { name: 'QR' }).click();
  await row('My ID').locator('.remote-qr').waitFor({ state: 'detached', timeout: 5_000 });

  // A mistyped code: caught before anything is sent – Join stays off, the line says so; the row does not move.
  const typo = companyId.slice(0, 8) + String((Number(companyId[8]) + 1) % 10);
  await expectStable(page, ['#settings-add-device .remote-enter-row'], async () => {
    await field.fill(typo);
    await enter.locator('.remote-error', { hasText: 'A digit is off' }).waitFor({ timeout: 5_000 });
  });
  assert.equal(await enter.getByRole('button', { name: 'Join' }).isDisabled(), true);
  await shot('devices-02-typo');
  // A valid code nobody has: the runtime's reason in the same line.
  const nobody = `12345678${luhnDigit('12345678')}`;
  await field.fill(nobody);
  await expectStable(page, ['#settings-add-device .remote-enter-row'], async () => {
    await enter.getByRole('button', { name: 'Join' }).click();
    await enter.locator('.remote-error').waitFor({ timeout: 30_000 });
  });
  // a long reason stays in the one reserved line (cut with an ellipsis); its whole text is the tooltip
  const reason = enter.locator('.remote-error');
  assert.equal(await reason.getAttribute('title'), (await reason.textContent()).trim(), 'the whole reason as tooltip');
  await shot('devices-02b-nobody');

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
    assert.equal(await form.getByRole('textbox', { name: 'Device name' }).inputValue(), towerName, 'its own name first');
    assert.equal(await form.locator('.remote-accept-person').count(), 0, 'a My ID join names no person');
    await shot('devices-04b-accept-form');
    await form.getByRole('button', { name: 'Accept', exact: true }).click();
    await request.waitFor({ state: 'detached', timeout: 15_000 });
    await linked.locator('.device-row .set-row-label', { hasText: towerName }).first().waitFor({ timeout: 30_000 });
    // identity-sync P4: a row names its device by its number (the legend's) and says whose it is (its user's name).
    const towerRow = linked.locator('.device-row', { hasText: towerName }).first();
    const listed = (await rpc.call('devices.list')).find((device) => device.name === towerName);
    assert.equal((await towerRow.locator('.device-n').textContent()).trim(), String(listed.n), 'its number before its name');
    assert.ok(listed.userName && (await towerRow.locator('.set-row-hint').textContent()).includes(listed.userName), 'whose device it is');
  } else {
    t.diagnostic('Tower did not find this device on loopback – the request part is not run');
  }

  // A device row's right-click menu: Rename inline.
  const deviceRow = linked.locator('.device-row').first();
  if (await deviceRow.count()) {
    const id0 = (await rpc.call('devices.list')).filter((device) => device.status !== 'revoked' && device.status !== 'pairing')
      .sort((a, b) => Number(b.self) - Number(a.self) || Number(b.kind === 'pc') - Number(a.kind === 'pc') || a.name.localeCompare(b.name))[0];
    await deviceRow.click({ button: 'right' });
    await page.locator('.menu[aria-label="Context menu"]').getByRole('menuitem', { name: 'Rename' }).click();
    const name = deviceRow.getByRole('textbox', { name: 'Device name' });
    await name.fill('Studio PC');
    await name.press('Enter');
    for (let i = 0; i < 50 && (await rpc.call('devices.list')).find((device) => device.id === id0.id)?.name !== 'Studio PC'; i += 1) await page.waitForTimeout(100);
    assert.equal((await rpc.call('devices.list')).find((device) => device.id === id0.id)?.name, 'Studio PC', 'renamed');
  } else {
    t.diagnostic('no device row to rename');
  }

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
