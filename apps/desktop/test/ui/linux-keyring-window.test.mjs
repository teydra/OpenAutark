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

test('Linux password store: plain first steps, technical names behind More', { skip: process.platform !== 'linux', timeout: 60_000 }, async () => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'autark-keyring-words-'));
  const shots = process.env.SCREENSHOTS && path.resolve(process.env.SCREENSHOTS);
  const technical = /GNOME Keyring|KWallet|Secret Service|D-Bus/;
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
      assert.doesNotMatch(await card.textContent(), technical);
      assert.equal(await card.getByRole('button', { name: 'Try again', exact: true }).isEnabled(), true);
      const more = card.getByRole('button', { name: 'More…', exact: true });
      const details = card.locator('.repair-technical');
      assert.equal(await more.getAttribute('aria-expanded'), 'false');
      if (shots) {
        await mkdir(shots, { recursive: true });
        await page.screenshot({ path: path.join(shots, 'keyring-plain-words.png') });
      }
      await more.click();
      assert.equal(await more.getAttribute('aria-expanded'), 'true');
      assert.match(await details.textContent(), /GNOME Keyring or KWallet/);
      assert.doesNotMatch(await card.evaluate(el => [...el.children].filter(child => !child.matches('.repair-technical')).map(child => child.textContent).join(' ')), technical);
      if (shots) await page.screenshot({ path: path.join(shots, 'keyring-plain-words-more.png') });
      await more.click();
      assert.doesNotMatch(await card.textContent(), technical);
    } finally { await app.close(); }
  } finally { await rm(profile, { recursive: true, force: true }); }
});
