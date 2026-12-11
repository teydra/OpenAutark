// Which cloud folder an exported password file was in (security review 10.12.2026): OneDrive on Windows (the variables its
// client sets), iCloud Drive on a Mac (also a Desktop or Documents that iCloud syncs). Paths are passed in; nothing is read.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cloudFolder, type CloudPc } from '../../../src/runtime/secrets/cloud-folder.ts';

const win = (env: CloudPc['env']): CloudPc => ({ platform: 'win32', home: 'C:\\Users\\probe', env });

test('Windows: a file under any of the OneDrive variables is in OneDrive, whatever the case of the path', () => {
  for (const name of ['OneDrive', 'OneDriveConsumer', 'OneDriveCommercial']) {
    assert.equal(cloudFolder('c:\\users\\probe\\onedrive - probe\\Dokumente\\a.csv', win({ [name]: 'C:\\Users\\probe\\OneDrive - Probe' })), 'OneDrive');
  }
});

test('Windows: Downloads, a folder that only starts like OneDrive, and a PC without OneDrive are not', () => {
  const pc = win({ OneDrive: 'C:\\Users\\probe\\OneDrive', OneDriveConsumer: '' });
  for (const file of ['C:\\Users\\probe\\Downloads\\a.csv', 'C:\\Users\\probe\\OneDrive-old\\a.csv', 'D:\\a.csv']) assert.equal(cloudFolder(file, pc), undefined);
  assert.equal(cloudFolder('C:\\Users\\probe\\OneDrive\\a.csv', win(undefined)), undefined);
});

test('macOS: iCloud Drive itself, and Desktop or Documents only while iCloud syncs that folder', () => {
  const synced = '/Users/probe/Library/Mobile Documents/com~apple~CloudDocs/Documents';
  const pc: CloudPc = { platform: 'darwin', home: '/Users/probe', exists: (dir) => dir === synced };
  assert.equal(cloudFolder('/Users/probe/Library/Mobile Documents/com~apple~CloudDocs/a.csv', pc), 'iCloud');
  assert.equal(cloudFolder('/Users/probe/Documents/a.csv', pc), 'iCloud');
  assert.equal(cloudFolder('/Users/probe/Desktop/a.csv', pc), undefined);
  assert.equal(cloudFolder('/Users/probe/Downloads/a.csv', pc), undefined);
});

test('Linux: no folder counts', () => {
  assert.equal(cloudFolder('/home/probe/OneDrive/a.csv', { platform: 'linux', home: '/home/probe', env: { OneDrive: '/home/probe/OneDrive' }, exists: () => true }), undefined);
});
