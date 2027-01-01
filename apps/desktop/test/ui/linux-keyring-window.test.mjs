// The Linux startup screen without a working password store. Run with an isolated D-Bus session and Xvfb.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { testNetworkEnv } from '../../scripts/test-network-env.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));

// D2 (20.12.2026): one notice without buttons. Its plain words name the next step (GNOME Keyring or KWallet are what a
// Linux user enables); the runtime's own line sits folded behind Technical details.
test('Linux password store: plain next step, the runtime\'s line behind Technical details', { skip: process.platform !== 'linux', timeout: 60_000 }, async () => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'autark-keyring-words-'));
  const shots = process.env.SCREENSHOTS && path.resolve(process.env.SCREENSHOTS);
  const technical = /Secret Service|D-Bus|No system keyring|secrets cannot be stored/;
  try {
    const app = await electron.launch({
      executablePath: path.join(root, 'node_modules/electron/dist/electron'),
      args: [root],
      cwd: root,
      timeout: 30_000,
      env: testNetworkEnv(profile, {
        WORKFORCE_FAKE_ENGINE: '1',
        DBUS_SESSION_BUS_ADDRESS: 'unix:path=' + path.join(profile, 'no-bus'),
      }),
    });
    try {
      const page = await app.firstWindow();
      const card = page.locator('.repair-card');
      await card.getByRole('heading', { name: 'Autark can’t open your computer’s password store', exact: true }).waitFor({ timeout: 20_000 });
      const plain = () => card.evaluate(el => [...el.children].filter(child => !child.matches('.repair-technical')).map(child => child.textContent).join(' '));
      assert.match(await plain(), /enable GNOME Keyring or KWallet, then open Autark again/);
      assert.doesNotMatch(await plain(), technical);
      assert.equal(await card.locator('button').count(), 0, 'no buttons since D2');
      assert.equal(await card.getByRole('link', { name: 'Help', exact: true }).getAttribute('href'), 'https://github.com/teydra/OpenAutark#installing');
      const details = card.locator('details.repair-technical');
      assert.equal(await details.evaluate(el => el.open), false, 'the technical line starts folded');
      if (shots) {
        await mkdir(shots, { recursive: true });
        await page.screenshot({ path: path.join(shots, 'keyring-plain-words.png') });
      }
      await details.locator('summary').click();
      assert.equal(await details.evaluate(el => el.open), true);
      assert.match(await details.textContent(), /No system keyring is available/);
      if (shots) await page.screenshot({ path: path.join(shots, 'keyring-plain-words-more.png') });
      await details.locator('summary').click();
      assert.equal(await details.evaluate(el => el.open), false);
      // "then open Autark again" has to be a new start: closing this window ends the app instead of leaving it in the tray.
      const child = app.process();
      const ended = new Promise(resolve => { if (child.exitCode !== null) resolve(true); else child.once('exit', () => resolve(true)); });
      await app.evaluate(({ BrowserWindow }) => { for (const window of BrowserWindow.getAllWindows()) if (window.isVisible()) window.close(); }).catch(() => undefined);
      assert.equal(await Promise.race([ended, new Promise(resolve => { setTimeout(() => resolve(false), 15_000).unref(); })]), true, 'closing the notice quits');
    } finally { await app.close().catch(() => undefined); }
  } finally { await rm(profile, { recursive: true, force: true }); }
});
