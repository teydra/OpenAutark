// A phone as a member of a synced folder (devices/folders/phone-source.ts, service.ts): PC a holds it, PC b syncs with it
// through a, and it may move over to b. The stand-in answers the steps as the app does (apps/android …/phoneuse/FolderFiles.java; its own rules are tested
// there, test/phoneuse/FolderFilesTest.java), with a throwaway folder as its shared storage and pages of two entries.

import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { test, type TestContext } from 'node:test';
import { diskSource } from '../../../src/runtime/devices/folders/disk.ts';
import { phoneSource } from '../../../src/runtime/devices/folders/phone-source.ts';
import { SAID } from '../../../src/runtime/devices/folders/said.ts';
import { OWN, WHY } from '../../../src/runtime/devices/folders/source.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { bytesOf } from './folders-engine-rig.ts';
import { Device, PIECE, calm, code, down, mesh, places, treeOf, until, up } from './folders-rig.ts';
import { record } from './sync-net.ts';

const CHUNK = 384 * 1024;
const PAGE = 2;
let tick = Date.UTC(2026, 1, 2);

class Phone {
  readonly id = 'phone';
  readonly storage: string;
  use: 'on' | 'off' | undefined = 'on';
  /** The PCs that hold its link: one, or for a moment also one whose link is dead already. */
  private holders: Device[];
  /** What every step ends with instead. */
  refuses: Error | undefined;
  readonly steps: string[] = [];
  /** The folders whose lists were asked for, page by page; the sync's own ones are left out. */
  readonly listed: string[] = [];
  /** Called as a step arrives. */
  onStep: ((what: string) => void) | undefined;

  constructor(dir: string, holder: Device, ...others: Device[]) {
    this.storage = path.join(dir, 'storage');
    mkdirSync(this.storage);
    this.holders = [holder];
    for (const device of [holder, ...others]) {
      device.pc.repo.upsert(record(this.id, { kind: 'phone', role: 'client', name: 'Pixel', status: 'offline' }));
      device.pc.h.services.phones = {
        useOf: (id) => (id === this.id && this.holders.includes(device) ? this.use : undefined),
        files: async (_id, args) => {
          if (this.holders[0] !== device) throw new WorkforceError('unavailable', 'the link is dead');
          return JSON.parse(JSON.stringify(await this.step(JSON.parse(JSON.stringify(args)))));
        },
      };
    }
  }
  /** The app connects to another PC. The one before hears of it now, or (`dead`) goes on believing it holds the phone. */
  goTo(device: Device, dead = false): void {
    const [before] = this.holders;
    this.holders = dead ? [device, before] : [device];
    if (!dead) before.pc.h.services.bus.emit('phoneUse.attached', { deviceId: this.id, on: false });
    device.pc.h.services.bus.emit('phoneUse.attached', { deviceId: this.id, on: true });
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
  read(rel: string): string | undefined { return bytesOf(this.file(rel))?.toString('utf8'); }
  tree(): Record<string, string> { return treeOf(this.root); }

  private async step(args: Record<string, any>): Promise<unknown> {
    assert.equal(args.action, 'folder');
    this.steps.push(args.do);
    if (args.do === 'list') this.listed.push(...args.dirs.filter((dir: string) => !dir.startsWith(OWN)));
    this.onStep?.(args.do);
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
      case 'state': {
        const all = existsSync(root) ? readdirSync(root, { recursive: true }).map(String).filter((one) => !one.startsWith(OWN)).sort() : [];
        return { state: createHash('sha256').update(JSON.stringify(all.map((one) => [one, kind(path.join(root, one)), row(path.join(root, one))]))).digest('hex') };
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
const shown = async (device: Device) => (await device.folders.list())[0].members.find((one) => one.device === 'phone')!;
const hold = async (device: Device) => (await shown(device)).hold;

test('a phone is a full member through the PC that holds it: files, changes, deletions and decisions go both ways', async (t) => {
  const { net, a, b, phone } = withPhone(t);
  const big = randomBytes(PIECE + CHUNK + 7);
  phone.write('photo.jpg', big).write('deep/er/one.txt', '1').write('deep/two.txt', '2').write('three.txt', '3');
  b.write('plan.md', 'one').write('from-pc.bin', randomBytes(PIECE + 9));
  const id = await b.folders.set({ name: 'Notes', places: [...places(a, b), onPhone('/sdcard/Notes/')] });
  await calm(a, b);
  assert.equal(Object.keys(phone.tree()).length, 6);
  assert.deepEqual([a.tree(), b.tree()], [phone.tree(), phone.tree()]);
  assert.deepEqual((await b.folders.list())[0].members.find((one) => one.device === 'phone'), { id: (await b.folders.list())[0].members.find((one) => one.device === 'phone')!.id, device: 'phone', name: 'Pixel', path: 'Notes', online: true, files: 6, waiting: 0, problems: 0 });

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
  const [open] = (await b.folders.list())[0].conflicts;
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
    assert.match((await hold(a)) ?? '', why, name);
    assert.equal(await hold(b), await hold(a), 'the other PC says the same');
    assert.deepEqual([(await shown(a)).online, (await shown(b)).online], name === 'away' ? [false, false] : [true, true], `${name}: offline only when it is not connected`);
    assert.deepEqual([a.read('plan.md'), a.read('keep.txt'), b.read('keep.txt')], [name, 'k', 'k'], name);
    comes();
    await calm(a, b);
    assert.deepEqual([await hold(a), (await shown(a)).online, (await shown(b)).online], [undefined, true, true], name);
    assert.deepEqual([phone.read('plan.md'), phone.read('keep.txt')], [name, 'k'], name);
    assert.equal(a.conflicts().length, 0, name);
  }
});

test('a name that never travels does not reach the phone', async () => {
  const source = phoneSource('Notes', async () => assert.fail('no step'), { room: () => true, carried: () => {} });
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

test('one PC and one phone: what changes on the phone is on the PC as soon as it was seen, not with the regular look at the PC\'s own folder', async (t) => {
  const { dir, all: [a] } = mesh(t, 'a');
  const phone = new Phone(dir, a);
  a.write('plan.md', 'one');
  await a.folders.set({ name: 'Notes', places: [...places(a), onPhone()] });
  await calm(a);
  const seen = () => a.pc.h.services.bus.emit('phoneUse.attached', { deviceId: 'phone', on: true }); // the phone alone is looked at
  phone.write('plan.md', 'two').write('photo.jpg', randomBytes(CHUNK + 5));
  seen();
  await until(() => a.read('plan.md') === 'two' && a.tree()['photo.jpg'] === phone.tree()['photo.jpg'], 'the phone\'s changes on the PC');
  a.write('plan.md', 'three');
  await until(() => phone.read('plan.md') === 'three', 'the PC\'s change on the phone');
});

test('a phone\'s line carries each content once: the other PC takes it from the one the phone hangs off', async (t) => {
  const { a, b, phone } = withPhone(t);
  a.write('plan.md', 'one');
  await a.folders.set({ name: 'Notes', places: [...places(a, b), onPhone()] });
  await calm(a, b);
  const reads = () => phone.steps.filter((step) => step === 'read').length;

  phone.steps.length = 0;
  phone.write('film.mp4', randomBytes(12 * CHUNK));
  await calm(a, b);
  assert.deepEqual([a.tree(), b.tree()], [phone.tree(), phone.tree()]);
  assert.ok(reads() >= 12 && reads() <= 15, `12 pieces, not 24: ${reads()}`);

  // The PC in between cannot take it (its own copy rests): the other one gets it from the phone all the same.
  const aside = `${a.root} aside`;
  renameSync(a.root, aside);
  phone.steps.length = 0;
  phone.write('second.mp4', randomBytes(3 * CHUNK));
  await calm(a, b);
  assert.deepEqual([b.tree(), reads()], [phone.tree(), 3]);
  renameSync(aside, a.root);
  await calm(a, b);
  assert.deepEqual([a.tree(), a.conflicts(), reads()], [phone.tree(), [], 3], 'and afterwards takes it from the other PC');
});

const MB = 1024 * 1024;
/** How the phone reaches this PC from now on. */
const by = (device: Device, via: 'direct' | 'relay') => device.pc.h.services.bus.emit('relay.updated', { status: 'connected', peersOnline: 0, relayed: [], phones: [{ deviceId: 'phone', name: 'Pixel', via, direct: 0, relay: 0, since: 0 }] });
/** The day's allowance over the meeting server is used up except for `left` bytes of files. */
const spend = (device: Device, left: number) => {
  const { allowance } = device.folders['pieces'];
  allowance.carried('phone', 64 * MB / 1.35 - left - allowance['used'] / 1.35);
};

test('over the meeting server a phone\'s folder leaves the day to the chats: small files go on, a large one waits, says why, and comes with a direct link', async (t) => {
  const { a, b, phone } = withPhone(t);
  a.write('plan.md', 'one');
  await a.folders.set({ name: 'Notes', places: [...places(a, b), onPhone()] });
  await calm(a, b);
  by(a, 'relay');
  spend(a, MB);
  phone.write('from-phone.mp4', randomBytes(2 * MB)).write('small.txt', 's');
  b.write('from-b.mp4', randomBytes(2 * MB + 1)).write('plan.md', 'two');
  phone.steps.length = 0;
  await calm(a, b);
  assert.deepEqual([a.read('small.txt'), b.read('small.txt'), phone.read('plan.md')], ['s', 's', 'two']);
  assert.equal(a.tree()['from-b.mp4'], b.tree()['from-b.mp4'], 'between the PCs it goes on');
  assert.deepEqual([a.read('from-phone.mp4'), b.read('from-phone.mp4'), phone.read('from-b.mp4')], [undefined, undefined, undefined]);
  const waits = async (device: Device) => (await device.folders.list())[0].problems.map(({ path: rel, why }) => `${rel}: ${why}`).sort();
  assert.deepEqual([(await shown(a)).online, (await shown(a)).hold, (await shown(a)).waiting, await waits(a), await waits(b)],
    [true, undefined, 1, [`from-b.mp4: ${SAID.internet}`, `from-phone.mp4: ${SAID.internet}`], [`from-phone.mp4: ${SAID.internet}`]]);
  const seenOn = async (device: Device, name: string) => { const { waiting, stuck, problems } = (await device.folders.list())[0].members.find((one) => one.name === name)!; return [waiting, stuck, problems]; };
  for (const device of [a, b]) for (const name of ['Pixel', 'b']) assert.deepEqual(await seenOn(device, name), [1, { files: 1, why: SAID.internet }, 0], `${name} on ${device.id}: every device says why`);
  phone.steps.length = 0;
  await calm(a, b);
  assert.deepEqual([...new Set(phone.steps)].sort(), ['mark', 'state'], 'what waits costs the phone nothing');

  by(a, 'direct');
  await until(() => JSON.stringify([a.tree(), b.tree()]) === JSON.stringify([phone.tree(), phone.tree()]) && Object.keys(phone.tree()).length === 4, 'all of it once the phone is in the same network');
});

test('over the meeting server the lists of a phone\'s folder count too: without room for the next one its changes wait and it says so, what goes there still arrives, and nothing placed since counts as deleted', async (t) => {
  const { a, b, phone } = withPhone(t);
  a.write('plan.md', 'one');
  for (let n = 0; n < 40; n += 1) a.write(`note ${n}.md`, `${n}`);
  await a.folders.set({ name: 'Notes', places: [...places(a, b), onPhone()] });
  await calm(a, b);
  const { allowance } = a.folders['pieces'];
  const used = () => allowance['used'];
  by(a, 'relay');
  const before = used();
  phone.write('small.txt', 's');
  await calm(a, b);
  assert.equal(b.read('small.txt'), 's');
  assert.ok(used() - before > 41 * 50, `a changed file costs the whole list: ${used() - before}`);

  spend(a, 1000); // room for a small file, not for the list
  phone.write('later.txt', 'l');
  phone.listed.length = 0;
  await calm(a, b);
  a.write('to the phone.md', 'here');
  await calm(a, b);
  await calm(a, b);
  assert.deepEqual(phone.listed, [], 'no list of the folder goes');
  assert.deepEqual([phone.read('to the phone.md'), b.read('to the phone.md'), b.read('later.txt')], ['here', 'here', undefined]);
  assert.equal((await shown(a)).hold, SAID.lists);

  by(a, 'direct');
  await until(() => b.read('later.txt') === 'l', 'the change once the phone is in the same network');
  await calm(a, b);
  assert.deepEqual([(await shown(a)).hold, phone.read('to the phone.md'), b.read('to the phone.md'), a.conflicts()], [undefined, 'here', 'here', []]);
});

test('the first list after a start goes only while something is left for today too', async () => {
  const asked: unknown[] = [];
  let room = false;
  const source = phoneSource('Notes', async ({ do: what }) => { asked.push(what); return what === 'state' ? { state: '1' } : { rows: [[0, 'a.md', 'f', 1, 1, 1]], unread: [] }; }, { room: () => room, carried: () => {} });
  assert.equal(await source.list(), undefined);
  assert.deepEqual(asked, ['state'], 'no list goes');
  room = true;
  assert.deepEqual([...(await source.list())!.files.keys()], ['a.md']);
});

test('a file that was begun over the meeting server and broke off goes on with its rest: that much was left for it', async (t) => {
  const { a, phone, b } = withPhone(t);
  a.write('plan.md', 'one');
  await a.folders.set({ name: 'Notes', places: [...places(a, b), onPhone()] });
  await calm(a, b);
  spend(a, 5 * CHUNK + 1000);
  let appends = 0;
  phone.onStep = (what) => { if (what === 'append' && ++appends === 4) phone.refuses = new WorkforceError('unavailable', 'the link broke off'); };
  a.write('film.mp4', randomBytes(5 * CHUNK));
  await calm(a, b);
  assert.equal(phone.read('film.mp4'), undefined);
  phone.refuses = undefined;
  await calm(a, b);
  assert.equal(phone.tree()['film.mp4'], a.tree()['film.mp4']);
  assert.equal(appends, 7, 'the three pieces that had arrived were not sent again, the one that broke off was');
});

const runner = (device: Device) => [...[...device.folders.store.folders().values()][0].values()].find((one) => one.device === 'phone')!.through;

test('the phone connects to another PC: that one goes on where the first left off – no question, no deleted file back, and only what changed is read', async (t) => {
  const { net, a, b, phone } = withPhone(t);
  phone.write('photo.jpg', randomBytes(PIECE)).write('gone.txt', 'g').write('list.txt', 'one');
  a.write('from-a.md', 'a').write('plan.md', 'one');
  await a.folders.set({ name: 'Notes', places: [...places(a, b), onPhone()] });
  await calm(a, b);

  for (const [to, other] of [[b, a], [a, b]] as const) {
    phone.goTo(to);
    phone.steps.length = 0;
    await calm(a, b);
    assert.deepEqual([runner(a), runner(b)], [to.id, to.id], 'both know who runs it');
    assert.ok(!phone.steps.some((step) => step === 'hash' || step === 'setMark'), `nothing is read again or linked anew: ${phone.steps}`);
    assert.deepEqual([(await shown(a)).online, (await shown(b)).online, await hold(a), await hold(b)], [true, true, undefined, undefined]);
    assert.deepEqual([other.engines.length, to.engines.length], [1, 2]);
    phone.write('list.txt', `on the phone at ${to.id}`);
    other.write('plan.md', `made on ${other.id}`);
    await calm(a, b);
    for (const one of [a, b, phone]) assert.deepEqual([one.read('list.txt'), one.read('plan.md')], [`on the phone at ${to.id}`, `made on ${other.id}`]);
  }

  // The PCs are apart, a is out of reach: the phone at b, with what was changed and deleted on it on the way.
  down(net);
  phone.goTo(b);
  phone.write('list.txt', 'on the way'); rmSync(phone.file('gone.txt'));
  await calm(a, b);
  assert.deepEqual([b.read('list.txt'), b.read('gone.txt'), b.conflicts()], ['on the way', undefined, []]);
  assert.deepEqual([a.read('list.txt'), a.read('gone.txt')], ['on the phone at a', 'g'], 'a knows nothing of it yet');
  up(net);
  await calm(a, b);
  assert.deepEqual([a.tree(), a.conflicts(), b.conflicts()], [b.tree(), [], []]);
  assert.deepEqual(a.tree(), phone.tree());
});

test('the phone was at both PCs while they were apart: afterwards the one it is at runs it, and no edit is lost', async (t) => {
  const { net, a, b, phone } = withPhone(t);
  a.write('list.txt', 'one').write('plan.md', 'one').write('stays.md', 's');
  await a.folders.set({ name: 'Notes', places: [...places(a, b), onPhone()] });
  await calm(a, b);
  down(net);
  phone.goTo(b);
  phone.write('list.txt', 'at b');
  b.write('plan.md', 'made on b');
  await calm(a, b);
  assert.equal(phone.read('plan.md'), 'made on b');
  phone.goTo(a);
  phone.write('list.txt', 'at b, then at a').write('new.txt', 'new');
  await calm(a, b);
  assert.equal(a.read('new.txt'), 'new');
  assert.deepEqual([a.read('plan.md'), a.conflicts().sort()], ['one', ['list.txt', 'plan.md']], 'a cannot know yet that these come from b: it asks, and replaces nothing');
  up(net);
  await calm(a, b);
  assert.deepEqual([runner(a), runner(b), await hold(a)], ['a', 'a', undefined]);
  assert.ok(!a.conflicts().includes('plan.md'), 'what came from b settles by itself');
  const wrote = [a, b, phone].map((one) => one.read('list.txt'));
  assert.ok(wrote.includes('at b, then at a'), 'the newest edit is there');
  assert.ok(wrote.every((text) => text === 'at b, then at a') || a.conflicts().includes('list.txt'), 'the same everywhere, or asked');
  for (const one of [a, b, phone]) assert.deepEqual([one.read('new.txt'), one.read('plan.md'), one.read('stays.md')], ['new', 'made on b', 's']);
});

test('the PC before still believes it holds the phone: the two do not take it from each other in turns', async (t) => {
  const { a, b, phone } = withPhone(t);
  a.write('list.txt', 'one');
  await a.folders.set({ name: 'Notes', places: [...places(a, b), onPhone()] });
  await calm(a, b);
  phone.goTo(b, true);
  await calm(a, b);
  assert.deepEqual([runner(a), runner(b), a.engines.length], ['b', 'b', 1]);
  phone.write('list.txt', 'two');
  await calm(a, b);
  assert.equal(a.read('list.txt'), 'two');
});

test('an unchanged folder on the phone is looked at with one short answer, its list travels only when something changed', async (t) => {
  const { a, b, phone } = withPhone(t);
  for (let i = 0; i < 9; i++) phone.write(`${i}.txt`, String(i));
  await a.folders.set({ name: 'Notes', places: [...places(a, b), onPhone()] });
  await calm(a, b);
  phone.steps.length = 0;
  await calm(a, b);
  assert.deepEqual([...new Set(phone.steps)].sort(), ['mark', 'state']);
  phone.write('3.txt', 'changed');
  await calm(a, b);
  assert.ok(phone.steps.includes('list'));
  assert.equal(b.read('3.txt'), 'changed');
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
  assert.deepEqual([existsSync(a.root), existsSync(phone.root), (await a.folders.list()).length], [false, false, 0]);

  await set('/storage/emulated/0/Notes');
  for (const at of ['Notes', '/sdcard/notes', 'Notes/in']) {
    await assert.rejects(b.folders.set({ name: 'Other', places: [...places(b), onPhone(at)] }), (error: unknown) => code('bad_request')(error) && /overlaps with Notes/.test(String(error)), at);
  }
  phone.steps.length = 0;
  await b.folders.set({ name: 'Other', places: [...places(b), onPhone('Notes 2')] });
  assert.ok(phone.steps.includes('root'));
});
