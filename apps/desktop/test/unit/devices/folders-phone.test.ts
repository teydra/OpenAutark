// A phone as a member of a synced folder (devices/folders/phone-source.ts, service.ts): PC a holds it, PC b syncs with it
// through a. The stand-in answers the steps as the app does (apps/android …/phoneuse/FolderFiles.java; its own rules are tested
// there, test/phoneuse/FolderFilesTest.java), with a throwaway folder as its shared storage and pages of two entries.

import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { test, type TestContext } from 'node:test';
import { diskSource } from '../../../src/runtime/devices/folders/disk.ts';
import { phoneSource } from '../../../src/runtime/devices/folders/phone-source.ts';
import { OWN, WHY } from '../../../src/runtime/devices/folders/source.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { Device, PIECE, calm, code, down, mesh, places, treeOf, up } from './folders-rig.ts';
import { record } from './sync-net.ts';

const CHUNK = 384 * 1024;
const PAGE = 2;
let tick = Date.UTC(2026, 1, 2);

class Phone {
  readonly id = 'phone';
  readonly storage: string;
  use: 'on' | 'off' | undefined = 'on';
  /** What every step ends with instead. */
  refuses: Error | undefined;
  readonly steps: string[] = [];

  constructor(dir: string, holder: Device, ...others: Device[]) {
    this.storage = path.join(dir, 'storage');
    mkdirSync(this.storage);
    for (const device of [holder, ...others]) device.pc.repo.upsert(record(this.id, { kind: 'phone', role: 'client', name: 'Pixel', status: 'offline' }));
    holder.pc.h.services.phones = {
      useOf: (id) => (id === this.id ? this.use : undefined),
      files: async (_id, args) => JSON.parse(JSON.stringify(await this.step(JSON.parse(JSON.stringify(args))))),
    };
  }
  get root(): string { return path.join(this.storage, 'Notes'); }
  file(rel: string): string { return path.join(this.root, rel); }
  write(rel: string, text: string | Buffer): this {
    mkdirSync(path.dirname(this.file(rel)), { recursive: true });
    writeFileSync(this.file(rel), text);
    tick += 60_000;
    utimesSync(this.file(rel), tick / 1000, tick / 1000);
    return this;
  }
  read(rel: string): string | undefined { return existsSync(this.file(rel)) ? readFileSync(this.file(rel), 'utf8') : undefined; }
  tree(): Record<string, string> { return treeOf(this.root); }

  private async step(args: Record<string, any>): Promise<unknown> {
    assert.equal(args.action, 'folder');
    this.steps.push(args.do);
    if (this.refuses) throw this.refuses;
    const root = path.join(this.storage, args.path), disk = diskSource(root);
    const row = (file: string): number[] => { const info = statSync(file); return [info.size, Math.floor(info.mtimeMs), Math.floor(info.ctimeMs)]; };
    const kind = (file: string): string => {
      const info = lstatSync(file, { throwIfNoEntry: false });
      return !info ? '' : info.isSymbolicLink() ? 'l' : info.isDirectory() ? 'd' : info.isFile() ? 'f' : 'o';
    };
    switch (args.do) {
      case 'root':
        if (!existsSync(path.dirname(root))) throw new WorkforceError('bad_request', `The folder ${args.path} would lie in does not exist on the phone.`);
        if (args.make) mkdirSync(root, { recursive: true });
        return { path: args.path };
      case 'mark': { const mark = await disk.mark(); return 'missing' in mark ? { there: false } : { there: true, ...mark }; }
      case 'setMark': await disk.setMark(args.text); return {};
      case 'list': {
        const rows: unknown[] = [], unread: number[] = [];
        let after: string | undefined = args.after;
        for (let at: number = args.at; at < args.dirs.length; at++, after = undefined) {
          const dir = path.join(root, args.dirs[at]);
          if (kind(dir) !== 'd') { unread.push(at); continue; }
          for (const name of readdirSync(dir).sort().filter((one) => after === undefined || one > after)) {
            if (rows.length === PAGE) return { rows, unread, at, after };
            after = name;
            const what = kind(path.join(dir, name));
            rows.push([at, name, what, ...(what === 'f' ? row(path.join(dir, name)) : [0, 0, 0])]);
          }
        }
        return { rows, unread };
      }
      case 'kinds': return { kinds: args.paths.map((one: string) => kind(path.join(root, OWN, one))) };
      case 'hash': { const found = await disk.hash(args.rel); return found ? { sha: found.sha, entry: row(path.join(root, args.rel)), fresh: found.entry.stamp === '' } : {}; }
      case 'read': {
        const piece = await disk.read(args.rel, args.offset);
        return piece ? { ...piece, data: Buffer.from(piece.data, 'base64').subarray(0, CHUNK).toString('base64') } : {};
      }
      case 'put': {
        const put = await disk.put(args.rel, args as never);
        if (put === 'changed') return {};
        if (put === 'later' || put === 'gone') return { [put]: true };
        if ('problem' in put) return { problem: Object.entries(WHY).find(([, why]) => why === put.problem)![0] };
        return { done: true, ...(put.entry ? { entry: row(path.join(root, args.rel)) } : {}) };
      }
      case 'back': await disk.back(args.rel, args.aside, args.sha); return {};
      case 'held': { const held = await disk.held(args.sha, args.size); return held === 'full' ? { full: true } : { held }; }
      case 'append': {
        const bytes = Buffer.from(args.data, 'base64');
        assert.ok(bytes.length <= CHUNK);
        await disk.append(args.sha, args.offset, bytes);
        return {};
      }
      case 'whole': return { whole: await disk.whole(args.sha) };
      case 'copy': return { whole: await disk.copy(args.rel, args.sha) };
      case 'drop': for (const one of args.paths) { assert.match(one, /^(parts|trash)\/[^/]+$/); rmSync(path.join(root, OWN, one), { recursive: true, force: true }); } return {};
      default: throw new Error(`Unknown step ${args.do}`);
    }
  }
}

function withPhone(t: TestContext) {
  const { net, dir, all: [a, b] } = mesh(t, 'a', 'b');
  return { net, a, b, phone: new Phone(dir, a, b) };
}
const onPhone = (at = 'Notes') => ({ device: 'phone', path: at, through: 'a' });
const shown = (device: Device) => device.folders.list()[0].members.find((one) => one.device === 'phone')!;
const hold = (device: Device) => shown(device).hold;

test('a phone is a full member through the PC that holds it: files, changes, deletions and decisions go both ways', async (t) => {
  const { net, a, b, phone } = withPhone(t);
  const big = randomBytes(PIECE + CHUNK + 7);
  phone.write('photo.jpg', big).write('deep/er/one.txt', '1').write('deep/two.txt', '2').write('three.txt', '3');
  b.write('plan.md', 'one').write('from-pc.bin', randomBytes(PIECE + 9));
  const id = await b.folders.set({ name: 'Notes', places: [...places(a, b), onPhone('/sdcard/Notes/')] });
  await calm(a, b);
  assert.equal(Object.keys(phone.tree()).length, 6);
  assert.deepEqual([a.tree(), b.tree()], [phone.tree(), phone.tree()]);
  assert.deepEqual(b.folders.list()[0].members.find((one) => one.device === 'phone'), { id: b.folders.list()[0].members.find((one) => one.device === 'phone')!.id, device: 'phone', name: 'Pixel', path: 'Notes', online: true, files: 6, waiting: 0, problems: 0 });

  rmSync(phone.file('deep/two.txt'));
  phone.write('plan.md', 'from the phone');
  b.remove('three.txt');
  await calm(a, b);
  assert.deepEqual([a.tree(), b.tree()], [phone.tree(), phone.tree()]);
  assert.deepEqual(Object.keys(b.tree()), ['deep/er/one.txt', 'from-pc.bin', 'photo.jpg', 'plan.md']);
  assert.equal(b.read('plan.md'), 'from the phone');
  assert.ok(readdirSync(phone.file(`${OWN}/trash`), { recursive: true }).some((one) => String(one).endsWith('three.txt')), 'recoverable on the phone');

  down(net);
  phone.write('plan.md', 'phone, apart');
  b.write('plan.md', 'b, apart');
  await calm(a, b);
  up(net);
  await calm(a, b);
  assert.deepEqual([phone.read('plan.md'), a.read('plan.md'), b.read('plan.md')], ['phone, apart', 'phone, apart', 'b, apart']);
  const [open] = b.folders.list()[0].conflicts;
  assert.deepEqual(open.versions.map((one) => [...one.devices].sort()).sort(), [['Pixel', 'a'], ['b']]);
  await b.folders.settle({ folder: id, path: 'plan.md', shown: open.shown, keep: open.versions.find((one) => one.devices[0] === 'b')!.keep });
  await calm(a, b);
  assert.deepEqual([phone.read('plan.md'), a.read('plan.md'), b.read('plan.md')], ['b, apart', 'b, apart', 'b, apart']);
});

test('a phone that is away, says no, has an older app or lost the folder never counts as emptied; afterwards it catches up', async (t) => {
  const { a, b, phone } = withPhone(t);
  a.write('plan.md', 'one').write('keep.txt', 'k');
  await a.folders.set({ name: 'Notes', places: [...places(a, b), onPhone()] });
  await calm(a, b);
  const aside = path.join(phone.storage, 'elsewhere');
  const cases: Array<[string, RegExp, () => void, () => void]> = [
    ['away', /Pixel is not connected to a/, () => { phone.use = undefined; }, () => { phone.use = 'on'; }],
    ['permission', /All files access/, () => { phone.refuses = new WorkforceError('unavailable', 'Allow All files access on the phone.'); }, () => { phone.refuses = undefined; }],
    ['older app', /update it first/, () => { phone.refuses = new WorkforceError('bad_request', 'Invalid transfer id.'); }, () => { phone.refuses = undefined; }],
    ['folder gone', /not there on the phone/, () => renameSync(phone.root, aside), () => renameSync(aside, phone.root)],
    ['folder empty', /./, () => { renameSync(phone.root, aside); mkdirSync(phone.root); }, () => { rmSync(phone.root, { recursive: true }); renameSync(aside, phone.root); }],
  ];
  for (const [name, why, goes, comes] of cases) {
    goes();
    b.write('plan.md', name);
    await calm(a, b);
    assert.match(hold(a) ?? '', why, name);
    assert.equal(hold(b), hold(a), 'the other PC says the same');
    assert.deepEqual([shown(a).online, shown(b).online], name === 'away' ? [false, false] : [true, true], `${name}: offline only when it is not connected`);
    assert.deepEqual([a.read('plan.md'), a.read('keep.txt'), b.read('keep.txt')], [name, 'k', 'k'], name);
    comes();
    await calm(a, b);
    assert.deepEqual([hold(a), shown(a).online, shown(b).online], [undefined, true, true], name);
    assert.deepEqual([phone.read('plan.md'), phone.read('keep.txt')], [name, 'k'], name);
    assert.equal(a.conflicts().length, 0, name);
  }
});

test('a name that never travels does not reach the phone', async () => {
  const source = phoneSource('Notes', async () => assert.fail('no step'));
  for (const rel of ['../up.txt', '.git/config', `${OWN}/mark`, 'sub/a:b', '']) {
    assert.deepEqual(await source.put(rel, { expect: '', sha: 'x', at: 1, aside: '' }), { problem: WHY.name }, rel);
  }
});

test('a phone that comes back is looked at at once, not with the next regular look', async (t) => {
  const { a, b, phone } = withPhone(t);
  a.write('plan.md', 'one');
  await a.folders.set({ name: 'Notes', places: [...places(a, b), onPhone()] });
  await calm(a, b);
  phone.use = undefined;
  phone.write('plan.md', 'two');
  await calm(a, b);
  phone.use = 'on';
  a.pc.h.services.bus.emit('phoneUse.attached', { deviceId: 'phone', on: true });
  for (let i = 0; i < 200 && b.read('plan.md') !== 'two'; i++) await sleep(25);
  assert.equal(b.read('plan.md'), 'two');
});

test('a phone\'s place is checked before anything is made, and one place holds one synced folder', async (t) => {
  const { a, b, phone } = withPhone(t);
  const set = (at: string, name = 'Notes') => a.folders.set({ name, places: [...places(a), onPhone(at)] });
  await assert.rejects(set('Not/There'), code('bad_request'));
  phone.use = undefined;
  await assert.rejects(set('Notes'), code('unavailable'));
  phone.use = 'on';
  phone.refuses = new WorkforceError('bad_request', 'Invalid transfer id.');
  await assert.rejects(set('Notes'), /does not know synced folders yet: update it first/);
  phone.refuses = undefined;
  assert.deepEqual([existsSync(a.root), existsSync(phone.root), a.folders.list().length], [false, false, 0]);

  await set('/storage/emulated/0/Notes');
  for (const at of ['Notes', '/sdcard/notes', 'Notes/in']) {
    await assert.rejects(b.folders.set({ name: 'Other', places: [...places(b), onPhone(at)] }), (error: unknown) => code('bad_request')(error) && /overlaps with Notes/.test(String(error)), at);
  }
  phone.steps.length = 0;
  await b.folders.set({ name: 'Other', places: [...places(b), onPhone('Notes 2')] });
  assert.ok(phone.steps.includes('root'));
});
