// 2.1.90 (a friend's Mac asked "Allow Autark to access …?" for one folder after another): whether Autark has Full Disk Access
// (host/mac-disk-access.ts) – read from the TCC databases, which open only with it and never ask – and the words
// Settings on a phone and the first run show for it (ui/settings/disk-access-view.ts).
// Owns: these assertions only. Never: opens a real file – every open here is a fake.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diskAccess, diskAccessInfo, probeFiles, type DiskAccessDeps } from '../../../src/host/mac-disk-access.ts';
import { diskAccessNote, diskAccessView } from '../../../src/ui/settings/disk-access-view.ts';

const HOME = '/Users/ada';
const USER_DB = '/Users/ada/Library/Application Support/com.apple.TCC/TCC.db';
const SYSTEM_DB = '/Library/Application Support/com.apple.TCC/TCC.db';
const fail = (code: string) => Object.assign(new Error(`${code}: operation failed`), { code });

/** A Mac whose files answer as `answers` says (a code: that error; missing: opens); `opened` lists every try. */
function mac(answers: Record<string, string | undefined>, platform: NodeJS.Platform = 'darwin') {
  const opened: string[] = [];
  const deps: DiskAccessDeps = {
    platform, home: HOME,
    open: (file) => { opened.push(file); const code = answers[file]; if (code) throw fail(code); },
  };
  return { deps, opened };
}

test('2.1.90: the probe reads the person\'s own TCC database first, then the PC\'s – nothing in a folder that would ask', () => {
  assert.deepEqual(probeFiles(HOME), [USER_DB, SYSTEM_DB]);
  assert.deepEqual(probeFiles(`${HOME}/`), [USER_DB, SYSTEM_DB], 'a trailing slash in HOME');
  for (const file of probeFiles(HOME)) assert.doesNotMatch(file, /\/(Desktop|Documents|Downloads|Library\/Mobile Documents)\b/);
});

test('2.1.90: an open TCC database means Full Disk Access; one open is enough', () => {
  const { deps, opened } = mac({});
  assert.equal(diskAccess(deps), 'granted');
  assert.deepEqual(opened, [USER_DB]);
});

test('2.1.90: "Operation not permitted" (EPERM), TCC\'s refusal, means it is missing; EACCES (a Unix mode) tells nothing', () => {
  const { deps, opened } = mac({ [USER_DB]: 'EPERM', [SYSTEM_DB]: 'EPERM' });
  assert.equal(diskAccess(deps), 'missing');
  assert.deepEqual(opened, [USER_DB], 'the first refusal decides');
  const unix = mac({ [USER_DB]: 'EACCES', [SYSTEM_DB]: 'EACCES' });
  assert.equal(diskAccess(unix.deps), undefined, 'no row rather than a wrong one');
  assert.deepEqual(unix.opened, [USER_DB, SYSTEM_DB]);
  assert.equal(diskAccess(mac({ [USER_DB]: 'EACCES', [SYSTEM_DB]: 'EPERM' }).deps), 'missing');
});

test('2.1.90: a missing user database falls back to the PC\'s; when neither can tell, nothing is claimed', () => {
  assert.equal(diskAccess(mac({ [USER_DB]: 'ENOENT' }).deps), 'granted');
  assert.equal(diskAccess(mac({ [USER_DB]: 'ENOENT', [SYSTEM_DB]: 'EPERM' }).deps), 'missing');
  assert.equal(diskAccess(mac({ [USER_DB]: 'ENOENT', [SYSTEM_DB]: 'ENOENT' }).deps), undefined);
  assert.equal(diskAccess(mac({ [USER_DB]: 'EIO', [SYSTEM_DB]: 'EBUSY' }).deps), undefined);
});

test('2.1.90: only a Mac is probed – Windows and Linux open nothing and SystemInfo gets no field', () => {
  for (const platform of ['win32', 'linux'] as const) {
    const { deps, opened } = mac({}, platform);
    assert.equal(diskAccess(deps), undefined, platform);
    assert.deepEqual(diskAccessInfo(deps), {}, platform);
    assert.deepEqual(opened, [], platform);
  }
  assert.deepEqual(diskAccessInfo(mac({}).deps), { diskAccess: 'granted' });
  assert.deepEqual(diskAccessInfo(mac({ [USER_DB]: 'EPERM' }).deps), { diskAccess: 'missing' });
  assert.deepEqual(diskAccessInfo(mac({ [USER_DB]: 'ENOENT', [SYSTEM_DB]: 'ENOENT' }).deps), {});
});

test('Settings seen from a phone: why, and that the switch is turned on at the Mac; once on it says so; elsewhere no row', () => {
  const off = diskAccessView({ diskAccess: 'missing' })!;
  assert.deepEqual([off.label, off.granted], ['Full Disk Access is off', false]);
  assert.match(off.hint, /macOS keeps asking .*security mode still decides .* Turn it on at the Mac: Autark's Settings › General opens the switch\.$/);
  assert.deepEqual(diskAccessView({ diskAccess: 'granted' }), { label: 'Full Disk Access', hint: 'On – macOS no longer asks when agents open files', granted: true });
  for (const info of [{}, null, undefined]) assert.equal(diskAccessView(info), undefined);
});

test('the first run says why and that the switch comes after Start (macOS restarts Autark for it), and thanks once it is on', () => {
  const off = diskAccessNote({ diskAccess: 'missing' })!;
  assert.equal(off.granted, false);
  assert.match(off.text, /^Without it, macOS keeps asking.* After Start, a small window shows you the switch; it also stands in Settings › General\.$/);
  assert.deepEqual(diskAccessNote({ diskAccess: 'granted' }), { text: 'Full Disk Access is on – macOS will not ask again when agents open files.', granted: true });
  assert.equal(diskAccessNote({}), undefined);
});
