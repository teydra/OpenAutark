// The keyring name of a data folder from the old product name (src/main/keyring-name.ts), on real temp folders and a fake app.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createDecipheriv, pbkdf2Sync } from 'node:crypto';
import { OLD_FOLDER } from '../../../src/shared/model/old-profile.ts';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { KEYRING_MARKER, applyKeyringName, readMarker } from '../../../src/main/keyring-name.ts';

const root = mkdtempSync(path.join(os.tmpdir(), 'wf-keyring-'));
after(() => rmSync(root, { recursive: true, force: true }));
let counter = 0;
function folder(marker?: string): string {
  counter += 1;
  const dir = path.join(root, `d${counter}`);
  mkdirSync(dir, { recursive: true });
  if (marker !== undefined) writeFileSync(path.join(dir, KEYRING_MARKER), marker);
  return dir;
}

function fakeApp(dir: string, packaged = true) {
  const calls: string[] = [];
  let ready: () => void = () => {};
  const whenReady = new Promise<void>((resolve) => { ready = resolve; });
  return {
    calls, ready, whenReady: () => whenReady, isPackaged: packaged,
    getName: () => 'Autark',
    setName: (name: string) => { calls.push(`setName ${name}`); },
    getPath: (_name: 'userData') => dir,
    setPath: (_name: 'userData', value: string) => { calls.push(`setPath ${value}`); },
  };
}

test('the marker is one line of a name, or none', () => {
  assert.equal(readMarker(folder()), null);
  assert.equal(readMarker(folder('Old Name\n')), 'Old Name');
  assert.equal(readMarker(folder('two\nlines')), null);
  assert.equal(readMarker(folder('   ')), null);
});

test('a moved folder on macOS and Linux: the old name first, the folder pinned, the real name back at ready', async () => {
  for (const platform of ['darwin', 'linux']) {
    const dir = folder(OLD_FOLDER + '\n');
    const app = fakeApp(dir);
    applyKeyringName(app, platform);
    assert.deepEqual(app.calls, [`setName ${OLD_FOLDER}`, `setPath ${dir}`]);
    app.ready();
    await app.whenReady();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(app.calls.at(-1), 'setName Autark');
  }
});

test('Windows, development, a fresh folder and a marker with the own name call nothing on the app', () => {
  const moved = folder(OLD_FOLDER + '\n');
  for (const [app, platform] of [[fakeApp(moved), 'win32'], [fakeApp(moved, false), 'darwin'], [fakeApp(folder()), 'darwin'], [fakeApp(folder('Autark')), 'linux']] as const) {
    applyKeyringName(app, platform);
    assert.deepEqual(app.calls, []);
  }
});

test('Mac copy preserves a v10 fixture unchanged, then stops using the original name', () => {
  // Synthetic saved blob using Chromium's Mac v10 derivation. No application profile or real key.
  const blob = Buffer.from('7631308d565632defff123ed0b38d19f2078f5bdeaf25587788999189edf0ed6247bee', 'hex');
  const keys = new Map([[OLD_FOLDER, 'fixture-key']]);
  const dir = folder(OLD_FOLDER);
  const app = fakeApp(dir);
  function openUnder(name: string) {
    const key = pbkdf2Sync(keys.get(name)!, 'saltysalt', 1003, 16, 'sha1');
    const cipher = createDecipheriv('aes-128-cbc', key, Buffer.alloc(16, 0x20));
    return Buffer.concat([cipher.update(blob.subarray(3)), cipher.final()]).toString('utf8');
  }
  assert.equal(openUnder(OLD_FOLDER), 'expected saved fixture');
  applyKeyringName(app, 'darwin', () => {
    keys.set('Autark', keys.get(OLD_FOLDER)!);
    return 'copied';
  });
  assert.equal(readMarker(dir), null);
  assert.deepEqual(app.calls, []);
  assert.equal(openUnder('Autark'), 'expected saved fixture');
  assert.equal(openUnder(OLD_FOLDER), 'expected saved fixture');
  applyKeyringName(app, 'darwin', () => assert.fail('already migrated'));
});

test('Mac conflict keeps legacy name and marker; a denied prompt stops before starting storage', () => {
  const dir = folder(OLD_FOLDER);
  const denied = fakeApp(dir);
  assert.equal(applyKeyringName(denied, 'darwin', () => 'denied'), 'denied');
  assert.deepEqual(denied.calls, []);
  assert.equal(readMarker(dir), OLD_FOLDER);
  const conflict = fakeApp(dir);
  applyKeyringName(conflict, 'darwin', () => 'unavailable');
  assert.deepEqual(conflict.calls, [`setName ${OLD_FOLDER}`, `setPath ${dir}`]);
  assert.equal(readMarker(dir), OLD_FOLDER);
});

test('does not try to copy unrecognized marker names or non-Mac keyrings', () => {
  applyKeyringName(fakeApp(folder('Other Name')), 'darwin', () => assert.fail('not the original product'));
  applyKeyringName(fakeApp(folder(OLD_FOLDER)), 'linux', () => assert.fail('Mac only'));
});
