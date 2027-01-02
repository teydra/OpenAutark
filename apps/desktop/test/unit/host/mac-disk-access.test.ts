// Whether Autark has Full Disk Access on a Mac (host/mac-disk-access.ts): read from the TCC databases, which open only with
// it and never ask the person.
// Owns: these assertions only. Never: opens a real file – every open here is a fake.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diskAccess, diskAccessInfo, probeFiles, type DiskAccessDeps } from '../../../src/host/mac-disk-access.ts';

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
