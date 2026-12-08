// The Linux keyring at start (main/linux-keyring.ts, 3.1.81): which --password-store a start adds, so that Try again's new
// process (and every later start) asks the Secret Service also on a desktop Chromium does not know; and when the one line
// before the system's keyring prompt shows.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addedPasswordStore, keyringNotice } from '../../../src/main/linux-keyring.ts';

test('outside KDE a Linux start without its own --password-store asks the Secret Service', () => {
  for (const env of [{}, { XDG_CURRENT_DESKTOP: 'X-Cinnamon' }, { XDG_CURRENT_DESKTOP: 'sway' }, { XDG_CURRENT_DESKTOP: 'ubuntu:GNOME', DESKTOP_SESSION: 'ubuntu' }]) {
    assert.equal(addedPasswordStore('linux', env, false), 'gnome-libsecret', JSON.stringify(env));
  }
});

test('KDE keeps KWallet, the person’s own switch stays, and other systems are left alone', () => {
  for (const env of [{ XDG_CURRENT_DESKTOP: 'KDE' }, { DESKTOP_SESSION: 'plasma' }, { KDE_FULL_SESSION: 'true' }]) {
    assert.equal(addedPasswordStore('linux', env, false), undefined, JSON.stringify(env));
  }
  assert.equal(addedPasswordStore('linux', {}, true), undefined);
  assert.equal(addedPasswordStore('win32', {}, false), undefined);
  assert.equal(addedPasswordStore('darwin', {}, false), undefined);
});

test('the line before the keyring prompt: first start on Linux only, in the system’s language', (t) => {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'wf-keyring-notice-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const first = { platform: 'linux', testData: false, background: false, dataDir };
  assert.match(keyringNotice(first)!.beforePrompt, /keeps your keys in the system keyring/);
  assert.equal(keyringNotice({ ...first, language: 'de-AT' })!.proceed, 'Weiter');
  assert.equal(keyringNotice({ ...first, platform: 'win32' }), undefined);
  assert.equal(keyringNotice({ ...first, testData: true }), undefined, 'automated runs never wait for a click');
  assert.equal(keyringNotice({ ...first, background: true }), undefined);
  writeFileSync(path.join(dataDir, 'workforce.db'), 'x');
  assert.equal(keyringNotice(first), undefined, 'not again once Autark has data there');
});
