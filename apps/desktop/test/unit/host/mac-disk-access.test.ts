// 2.1.90 (a friend's Mac asked "Allow Autark to access …?" for one folder after another): whether Autark has Full Disk Access
// (host/mac-disk-access.ts) – read from the TCC databases, which open only with it and never ask – and the words and button
// Settings › General and the first run show for it (ui/settings/disk-access-view.ts).
// Owns: these assertions only. Never: opens a real file – every open here is a fake.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DISK_ACCESS_SETTINGS, diskAccess, diskAccessInfo, probeFiles, systemSettingsUrl, type DiskAccessDeps } from '../../../src/host/mac-disk-access.ts';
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

test('2.1.90: the window may open System Settings only by a pane\'s name, never by an address', () => {
  assert.equal(DISK_ACCESS_SETTINGS, 'x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles');
  assert.equal(systemSettingsUrl('disk-access'), DISK_ACCESS_SETTINGS);
  for (const other of [DISK_ACCESS_SETTINGS, 'x-apple.systempreferences:com.apple.preference.security?Privacy_Camera', 'file:///etc/passwd', '', undefined, null, 1, {}]) {
    assert.equal(systemSettingsUrl(other), undefined, JSON.stringify(other));
  }
});

test('2.1.90: Settings › General says why and where while it is off, with the button only in the Mac\'s own window', () => {
  const own = diskAccessView({ diskAccess: 'missing' }, true)!;
  assert.equal(own.label, 'Full Disk Access is off');
  assert.equal(own.open, true);
  assert.equal(own.granted, false);
  assert.match(own.hint, /macOS keeps asking/);
  assert.match(own.hint, /security mode still decides/);
  assert.match(own.hint, /System Settings › Privacy & Security › Full Disk Access/);
  assert.match(own.hint, /If Autark is not in the list, add it with \+; if macOS asks how much to allow, choose full access, not single folders/, 'macOS 27.3+');
  assert.match(own.hint, /Quit & Reopen \(Autark restarts\)\.$/, 'macOS counts the switch only from the next start');
  const phone = diskAccessView({ diskAccess: 'missing' }, false)!;
  assert.equal(phone.open, false, 'a phone or browser cannot open the Mac\'s System Settings');
  assert.match(phone.hint, /on the Mac, in System Settings/);
});

test('2.1.90: once it is on the row says so without a button; elsewhere, or while unknown, there is no row', () => {
  assert.deepEqual(diskAccessView({ diskAccess: 'granted' }, true), { label: 'Full Disk Access', hint: 'On – macOS no longer asks when agents open files', open: false, granted: true });
  for (const info of [{}, null, undefined]) assert.equal(diskAccessView(info, true), undefined);
});

test('2.1.90: the first run says why and that it is done after Start (no button: Quit & Reopen would empty the card), and thanks once it is on', () => {
  const off = diskAccessNote({ diskAccess: 'missing' }, true)!;
  assert.equal(off.open, false, 'Quit & Reopen restarts Autark, and the About card keeps what was typed only until Start');
  assert.equal(off.granted, false);
  assert.match(off.text, /^Without it, macOS keeps asking/);
  assert.match(off.text, / After Start, turn on Full Disk Access once in Settings › General\.$/);
  assert.doesNotMatch(off.text, /Quit & Reopen/);
  assert.deepEqual(diskAccessNote({ diskAccess: 'granted' }, true), { text: 'Full Disk Access is on – macOS will not ask again when agents open files.', open: false, granted: true });
  assert.equal(diskAccessNote({}, true), undefined);
  assert.equal(diskAccessNote({ diskAccess: 'missing' }, false)!.open, false);
});
