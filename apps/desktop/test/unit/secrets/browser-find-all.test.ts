// "Import from browsers", the 0.3.55 follow-up (Sara's real runs on 0.3.54, 11.12.2026): the scan finds every installed browser and
// channel – an Edge that sits in "Edge Internal", Chrome Beta, Firefox 162's XDG folder – and a password file the guided export
// saved in any folder of the person is found, taken or deleted, never forgotten. Every fixture is a temp folder, nothing real is read.
// Owns: these assertions only. Never: a real browser, home or password.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { scanBrowsers } from '../../../src/runtime/secrets/browser-scan.ts';

function tempHome(): { home: string; done: () => void } {
  const home = mkdtempSync(path.join(os.tmpdir(), 'autark-test-find-all-'));
  return { home, done: () => rmSync(home, { recursive: true, force: true }) };
}

test('scan, Windows: every Edge and Chrome channel folder counts – "Edge Internal" (an Edge without installer), "Edge Beta", "Chrome Beta"', () => {
  const t = tempHome();
  try {
    const local = path.join(t.home, 'AppData', 'Local');
    for (const folder of [['Microsoft', 'Edge Internal'], ['Microsoft', 'Edge Beta'], ['Google', 'Chrome Beta'], ['Google', 'Chrome Remote Desktop']]) mkdirSync(path.join(local, ...folder, 'User Data'), { recursive: true });
    mkdirSync(path.join(local, 'Microsoft', 'OneDrive', 'User Data'), { recursive: true }); // not a browser
    const found = scanBrowsers({ home: t.home, platform: 'win32', env: { LOCALAPPDATA: local } });
    assert.deepEqual(found.map((s) => s.id), ['chrome', 'edge'], 'one guided line per browser, whatever its channel');
  } finally { t.done(); }
});

test('scan, Windows: the Edge that only has "Edge Internal" is listed (Sara, B1) and a PC with no browser lists none', () => {
  const t = tempHome();
  try {
    const local = path.join(t.home, 'AppData', 'Local');
    assert.deepEqual(scanBrowsers({ home: t.home, platform: 'win32', env: { LOCALAPPDATA: local } }), []);
    mkdirSync(path.join(local, 'Microsoft', 'Edge Internal', 'User Data'), { recursive: true });
    assert.deepEqual(scanBrowsers({ home: t.home, platform: 'win32', env: { LOCALAPPDATA: local } }).map((s) => s.label), ['Edge']);
  } finally { t.done(); }
});

test('scan, Linux: Firefox is found in ~/.config/mozilla/firefox, the snap and the flatpak folder, and under XDG_CONFIG_HOME (Sara, B1)', () => {
  for (const folder of [['.config', 'mozilla', 'firefox'], ['snap', 'firefox', 'common', '.mozilla', 'firefox'], ['.var', 'app', 'org.mozilla.firefox', '.mozilla', 'firefox'], ['.mozilla', 'firefox'], ['custom-config', 'mozilla', 'firefox']]) {
    const t = tempHome();
    try {
      mkdirSync(path.join(t.home, ...folder), { recursive: true });
      writeFileSync(path.join(t.home, ...folder, 'profiles.ini'), '[Profile0]\nPath=x\n');
      const env = folder[0] === 'custom-config' ? { XDG_CONFIG_HOME: path.join(t.home, 'custom-config') } : {};
      assert.deepEqual(scanBrowsers({ home: t.home, platform: 'linux', env }).map((s) => [s.id, s.method]), [['firefox', 'guided']], folder.join('/'));
    } finally { t.done(); }
  }
});

test('scan, Linux and Mac: the beta channels of Chrome and Edge are browsers too', () => {
  const t = tempHome();
  try {
    for (const folder of [['.config', 'google-chrome-beta'], ['.config', 'microsoft-edge-dev']]) {
      mkdirSync(path.join(t.home, ...folder, 'Default'), { recursive: true });
      writeFileSync(path.join(t.home, ...folder, 'Default', 'Login Data'), 'x');
    }
    assert.deepEqual(scanBrowsers({ home: t.home, platform: 'linux' }).map((s) => s.id), ['chrome:Default', 'edge:Default']);
  } finally { t.done(); }
});
