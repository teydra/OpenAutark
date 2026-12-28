// 25.12.2026 a user without a company lives in one company folder that is not set up yet, and a small file in it says so
// (src/host/user-home.ts), on real temp folders: what is written is read again; whatever is not exactly such a file means
// "no home", so that the folder is listed; a write that stops halfway never makes a wrong one; a user finds his own home
// and nobody else's; and there are homes only together with My ID (homeOn in shared/model/my-id.ts).
// Owns: these assertions only. Never: touches the real data folders.

import { after, test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { homeOf, isHome, readHome, removeHome, USER_HOME_FILE, writeHome } from '../../../src/host/user-home.ts';
import { homeOn } from '../../../src/shared/model/my-id.ts';

const ADA = '0a1b2c3d-1111-4222-8333-444455556666';
const BEN = '9f8e7d6c-aaaa-4bbb-8ccc-ddddeeeeffff';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-user-home-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

let made = 0;
/** A new folder; `mark`: what its file holds, word for word. */
function folder(mark?: string, name = 'company-2'): string {
  const dir = path.join(tmp, String(++made), name);
  fs.mkdirSync(dir, { recursive: true });
  if (mark !== undefined) fs.writeFileSync(fileOf(dir), mark);
  return dir;
}
const fileOf = (dir: string) => path.join(dir, USER_HOME_FILE);
const text = (mark: object) => JSON.stringify({ version: 1, user: ADA, ...mark });

type Call = 'writeFileSync' | 'renameSync' | 'rmSync' | 'readFileSync' | 'fsyncSync';
/** Until the test ends the code meets `instead` in place of one file call. */
function change(t: TestContext, name: Call, instead: (real: (...args: unknown[]) => unknown, ...args: unknown[]) => unknown): void {
  const real = fs[name] as (...args: unknown[]) => unknown;
  t.mock.method(fs, name, ((...args: unknown[]) => instead(real, ...args)) as never);
  syncBuiltinESMExports();
  t.after(() => asBefore(t));
}
const asBefore = (t: TestContext) => { t.mock.restoreAll(); syncBuiltinESMExports(); };
const refused = (code: string) => Object.assign(new Error(code), { code });

test('another program has the mark open for a moment: it is read all the same', (t) => {
  const dir = folder(text({}));
  let held = 2;
  change(t, 'readFileSync', (real, ...args) => {
    if (args[0] === fileOf(dir) && held-- > 0) throw refused('EBUSY');
    return real(...args);
  });
  assert.deepEqual(readHome(dir), { user: ADA });
});

test('there are homes only together with My ID, and today there are none', () => {
  assert.equal(homeOn(), false, 'the change that turns it on changes this line');
  assert.equal(homeOn({ myId: true }), false, 'My ID alone brings no homes');
  assert.equal(homeOn({ home: true, myId: false }), false, 'no home without My ID');
  assert.equal(homeOn({ home: true, myId: true }), true);
});

test('what is written is read again, and nothing else is left in the folder', () => {
  assert.equal(USER_HOME_FILE, 'user-home.json');
  const dir = folder();
  for (const home of [{ user: ADA, begin: 'new' }, { user: BEN, begin: 'connect' }, { user: ADA }, { user: 'legacy' }] as const) {
    writeHome(dir, home);
    assert.deepEqual(readHome(dir), home);
    assert.equal(isHome(dir), true);
    assert.deepEqual(JSON.parse(fs.readFileSync(fileOf(dir), 'utf8')), { version: 1, ...home });
    assert.deepEqual(fs.readdirSync(dir), [USER_HOME_FILE]);
  }
});

test('a mark goes again, also one that nobody can read; where there is none nothing happens', () => {
  for (const mark of [text({}), '', '{"vers']) {
    const dir = folder(mark);
    fs.writeFileSync(path.join(dir, 'settings.json'), '{}');
    removeHome(dir);
    assert.equal(isHome(dir), false);
    assert.deepEqual(fs.readdirSync(dir), ['settings.json'], 'the mark alone goes');
    removeHome(dir);
    assert.deepEqual(fs.readdirSync(dir), ['settings.json']);
  }
  removeHome(path.join(tmp, 'never-made'));
});

test('no file, an empty one, half of one: this is no home', () => {
  assert.equal(readHome(path.join(tmp, 'never-made')), undefined, 'no folder');
  assert.equal(readHome(folder()), undefined, 'no file');
  const whole = text({ begin: 'new' });
  assert.equal(isHome(folder(whole)), true);
  for (let length = 0; length < whole.length; length++) assert.equal(readHome(folder(whole.slice(0, length))), undefined, `cut after ${length}`);
  for (const mark of ['null', '1', '"legacy"', '\0'.repeat(90), `[${whole}]`, '[1,"legacy"]']) assert.equal(readHome(folder(mark)), undefined, mark);
});

test('without this version it is no home', () => {
  for (const version of [undefined, 0, 2, '1', true, null, [1]]) assert.equal(readHome(folder(text({ version }))), undefined, String(version));
});

test('without a person in it, it is no home', () => {
  for (const user of [undefined, null, '', 1, true, {}, 'Ada', 'LEGACY', 'legacy ', ADA.toUpperCase(), `${ADA}0`, ` ${ADA}`, `${ADA}\n`, ADA.replaceAll('-', '')]) {
    assert.equal(readHome(folder(text({ user }))), undefined, JSON.stringify(user));
  }
});

test('a person in a list is no person', () => {
  for (const user of [['legacy'], [ADA]]) assert.equal(readHome(folder(text({ user }))), undefined, JSON.stringify(user));
});

test('what is too large for a mark is not even opened', (t) => {
  const fits = folder(text({}).padEnd(1024));
  const larger = folder(text({}).padEnd(1025));
  const opened: unknown[] = [];
  change(t, 'readFileSync', (real, ...args) => { opened.push(args[0]); return real(...args); });
  assert.deepEqual(readHome(fits), { user: ADA });
  assert.equal(readHome(larger), undefined);
  asBefore(t);
  assert.deepEqual(opened, [fileOf(fits)]);
});

test('a folder with that name is no mark, and it stays', () => {
  const dir = folder();
  fs.mkdirSync(fileOf(dir));
  fs.writeFileSync(path.join(fileOf(dir), 'notes.txt'), 'mine');
  assert.equal(readHome(dir), undefined);
  removeHome(dir);
  assert.throws(() => writeHome(dir, { user: ADA }));
  assert.deepEqual(fs.readdirSync(dir), [USER_HOME_FILE]);
  assert.deepEqual(fs.readdirSync(fileOf(dir)), ['notes.txt']);
});

test('a link to a mark is no mark; it goes, and what it points to stays', { skip: process.platform === 'win32' && 'a link to a file needs a right of its own on Windows' }, () => {
  const other = folder(text({}));
  const dir = folder();
  fs.symlinkSync(fileOf(other), fileOf(dir));
  assert.equal(readHome(dir), undefined);
  removeHome(dir);
  assert.deepEqual(fs.readdirSync(dir), []);
  assert.equal(isHome(other), true);
});

test('an unknown beginning counts as none, and the home still counts', () => {
  for (const begin of ['later', 'NEW', '', null, 1, ['new'], {}]) assert.deepEqual(readHome(folder(text({ begin, more: 1 }))), { user: ADA }, JSON.stringify(begin));
});

test('for nobody no mark is written, and the one that is there stays', () => {
  const dir = folder();
  for (const user of ['', 'Ada', ADA.toUpperCase()]) assert.throws(() => writeHome(dir, { user }), TypeError);
  assert.deepEqual(fs.readdirSync(dir), []);
  writeHome(dir, { user: BEN, begin: 'new' });
  assert.throws(() => writeHome(dir, { user: 'Ada' }), TypeError);
  assert.deepEqual(readHome(dir), { user: BEN, begin: 'new' });
});

test('a write that stops halfway leaves what was there before', (t) => {
  for (const before of [undefined, { user: BEN, begin: 'connect' as const }]) {
    const dir = folder();
    if (before) writeHome(dir, before);
    const names = fs.readdirSync(dir);
    const seen: unknown[] = [];
    change(t, 'writeFileSync', (real, file, data) => {
      real(file, String(data).slice(0, 40));
      seen.push(readHome(dir)); // what another process finds in this moment, and for good when the power goes now
      throw refused('ENOSPC');
    });
    assert.throws(() => writeHome(dir, { user: ADA, begin: 'new' }), { code: 'ENOSPC' });
    asBefore(t);
    change(t, 'renameSync', () => { seen.push(readHome(dir)); throw refused('EIO'); });
    assert.throws(() => writeHome(dir, { user: ADA, begin: 'new' }), { code: 'EIO' });
    asBefore(t);
    assert.deepEqual(seen, [before, before]);
    assert.deepEqual(readHome(dir), before);
    assert.deepEqual(fs.readdirSync(dir), names, 'and nothing half stays');
  }
});

test('a file that another program holds for a moment is tried again', (t) => {
  for (const code of ['EPERM', 'EACCES', 'EBUSY']) {
    const dir = folder();
    let left = 2;
    const twice = (real: (...args: unknown[]) => unknown, ...args: unknown[]) => { if (left-- > 0) throw refused(code); return real(...args); };
    change(t, 'renameSync', twice);
    writeHome(dir, { user: ADA });
    asBefore(t);
    assert.equal(isHome(dir), true, code);
    left = 2;
    change(t, 'rmSync', twice);
    removeHome(dir);
    asBefore(t);
    assert.equal(isHome(dir), false, code);
  }
});

test('a mark that does not go is told, and anything but a held file at once', (t) => {
  for (const [code, tries] of [['EBUSY', 4], ['EIO', 1]] as const) {
    const dir = folder(text({}));
    let tried = 0;
    change(t, 'rmSync', () => { tried++; throw refused(code); });
    assert.throws(() => removeHome(dir), { code });
    asBefore(t);
    assert.equal(tried, tries);
    assert.equal(isHome(dir), true);
  }
});

test('a removal lasts through a power cut, and a drive that cannot promise that does not stop it', (t) => {
  for (const able of [true, false]) {
    const dir = folder(text({}));
    const told: unknown[] = [];
    change(t, 'fsyncSync', (real, fd) => {
      told.push({ folder: fs.fstatSync(fd as number).isDirectory(), marked: isHome(dir) });
      if (!able) throw refused('EINVAL');
      return real(fd);
    });
    removeHome(dir);
    asBefore(t);
    assert.deepEqual(told, [{ folder: true, marked: false }], 'the folder, once the mark is gone');
    assert.equal(isHome(dir), false);
  }
});

test('a user finds his own home and nobody else\'s', () => {
  const [none, ada, ben] = [folder(), folder(text({ user: ADA })), folder(text({ user: BEN }))].map((dir, i) => ({ id: `company-${i}`, dir }));
  assert.equal(homeOf([none, ada, ben], (user) => user === ADA), ada, 'the very folder that was handed in');
  assert.equal(homeOf([none, ada, ben], (user) => user === BEN), ben);
  assert.equal(homeOf([none, ada, ben], () => false), undefined);
  assert.equal(homeOf([none], () => true), undefined);
  assert.equal(homeOf([], () => true), undefined);
});

test('of two homes of one user it is always the same one, whatever order they come in', () => {
  const root = path.join(tmp, 'two');
  const [ten, two, three] = ['company-10', 'company-2', 'company-3'].map((name) => ({ dir: path.join(root, name) }));
  for (const [{ dir }, user] of [[ten, ADA], [two, ADA], [three, BEN]] as const) { fs.mkdirSync(dir, { recursive: true }); writeHome(dir, { user }); }
  for (const folders of [[ten, two, three], [three, two, ten], [two, ten, three]]) {
    const given = [...folders];
    assert.equal(homeOf(folders, (user) => user === ADA), two);
    assert.deepEqual(folders, given, 'the list of the caller stays as it is');
  }
});

test('where a mark cannot be read there is no home, and an answer that fails is a no', () => {
  const [broken, ada] = [folder(text({}).slice(0, -1)), folder(text({}))].map((dir) => ({ dir }));
  assert.equal(homeOf([broken], () => true), undefined);
  assert.equal(homeOf([broken, ada], () => true), ada);
  assert.equal(homeOf([ada], () => { throw new Error('the registrations cannot be read'); }), undefined);
});
