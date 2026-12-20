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
      // D2 (20.12.2026): one notice without buttons; the technical line sits behind Technical details, setup steps behind Help
      const plain = () => card.evaluate(el => [...el.children].filter(child => !child.matches('.repair-technical')).map(child => child.textContent).join(' '));
      assert.doesNotMatch(await plain(), technical);
      assert.equal(await card.getByRole('link', { name: 'Help', exact: true }).count(), 1);
      assert.equal(await card.getByRole('button').count(), 0, 'the notice has no buttons');
      if (shots) {
        await mkdir(shots, { recursive: true });
        await page.screenshot({ path: path.join(shots, 'keyring-plain-words.png') });
      }
    } finally { await app.close(); }
  } finally { await rm(profile, { recursive: true, force: true }); }
});
