// The Linux keyring at start (main/linux-keyring.ts, 3.1.81): which --password-store a start adds, so that Try again's new
// process (and every later start) asks the Secret Service also on a desktop Chromium does not know.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addedPasswordStore } from '../../../src/main/linux-keyring.ts';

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
