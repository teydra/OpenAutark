// A PC's own device mark (2.1.163, 22.12.2026; devices/own-mark.ts), read on each system from what that system says: the same
// PC and folder give the same mark, everything else another one, and a system that says nothing gives none.
// Owns: these assertions. Never: reads this machine.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ownMark, type OwnMarkDeps } from '../../../src/runtime/devices/own-mark.ts';
import { isMark } from '../../../src/shared/company/index.ts';

const GUID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const BOARD = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const windows = (guid = GUID, hostname = 'DESK', board = BOARD): OwnMarkDeps => ({
  platform: 'win32', hostname: () => hostname,
  run: async (file, args) => {
    assert.match(file, /^[A-Z]:\\.*\\System32\\reg\.exe$/i, 'the system\'s own program, by its full path');
    assert.ok(args.includes('/reg:64'));
    if (args.includes('LastConfig')) return board ? `\r\nHKEY_LOCAL_MACHINE\\SYSTEM\\HardwareConfig\r\n    LastConfig    REG_SZ    {${board}}\r\n\r\n` : '';
    return guid ? `\r\nHKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Cryptography\r\n    MachineGuid    REG_SZ    ${guid}\r\n\r\n` : '';
  },
});
const app = (dataDir = 'C:\\Users\\x\\AppData\\Roaming\\Autark') => ({ dataDir });

test('one PC and folder is one mark; another machine, name or folder is another', async () => {
  const mark = await ownMark(app(), windows());
  assert.ok(isMark(mark));
  assert.ok(!mark!.includes(GUID));
  assert.notEqual(await ownMark(app(), windows(GUID, 'DESK', '8c9e6679-7425-40de-944b-e07fc1f90ae7')), mark, 'the same disk in another PC');
  assert.equal(await ownMark(app('c:\\users\\X\\appdata\\roaming\\autark'), windows(GUID.toUpperCase(), 'desk')), mark, 'Windows does not tell cases apart');
  for (const other of [await ownMark(app(), windows('1f8fad5b-d9cb-469f-a165-70867728950e')), await ownMark(app(), windows(GUID, 'DESK2')), await ownMark(app('D:\\Autark'), windows())]) assert.ok(isMark(other) && other !== mark);
});

test('every company of one app says the same mark', async () => {
  const companies = { first: 'C:\\A\\Autark', dir: 'C:\\A\\Autark Companies' };
  const [one, two] = [await ownMark({ dataDir: companies.first, companies }, windows()), await ownMark({ dataDir: 'C:\\A\\Autark Companies\\company-2', companies }, windows())];
  assert.equal(one, two);
});

test('Linux and macOS, and a system that gives nothing', async () => {
  const linux = (text: string | Error): OwnMarkDeps => ({ platform: 'linux', hostname: () => 'box', read: async (file) => { assert.equal(file, '/etc/machine-id'); if (text instanceof Error) throw text; return text; } });
  const id = 'b08dfa6083e7567a1921a715000001fb';
  assert.ok(isMark(await ownMark(app('/home/x/.config/Autark'), linux(`${id}\n`))));
  assert.notEqual(await ownMark(app('/home/x'), linux(id)), await ownMark(app('/home/X'), linux(id)), 'two folders there');
  assert.equal(await ownMark(app('/home/x'), linux('uninitialized\n')), undefined);
  assert.equal(await ownMark(app('/home/x'), linux(new Error('ENOENT'))), undefined);
  assert.equal(await ownMark(app(), windows('')), undefined);
  assert.equal(await ownMark(app(), windows(GUID, 'DESK', '')), undefined, 'no board id: a copied disk could not be told apart');
  const mac = (text: string): OwnMarkDeps => ({ platform: 'darwin', hostname: () => 'mac', run: async () => text });
  assert.ok(isMark(await ownMark(app('/Users/x'), mac('    "IOPlatformUUID" = "564D1234-ABCD-EF01-2345-6789ABCDEF01"\n'))));
  assert.equal(await ownMark(app('/Users/x'), mac('')), undefined);
});
