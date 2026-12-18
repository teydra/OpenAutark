// "Agents may work on this device" is one switch for the whole PC (runtime/devices/agents-off.ts): off in one company, no
// other company's agent works here either – at once, at the next start, in a company added later; from before this
// version the stricter answer wins; a change nobody heard yet is never undone by another announcement; an "off" that could
// not be shared wins at the next start, one that was only taken over follows the person's later "on".
// Owns: these assertions only. Never: a network, the operating system's watcher.

import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { shareAgentsOff } from '../../../src/runtime/devices/agents-off.ts';
import { DevicesRepo, type DeviceRecord } from '../../../src/runtime/devices/repo.ts';
import { createNumbers } from '../../../src/runtime/numbers/index.ts';
import { RootWatcher } from '../../../src/runtime/root/watcher.ts';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { clock, memoryDb, recordingBus, tempDir } from '../store/helpers.ts';

const env = { locale: 'en-US', timezone: 'Europe/Vienna' };
const row = (id: string, name: string, self: boolean): DeviceRecord =>
  ({ id, name, kind: 'pc', role: 'home', fingerprint: `fp_${id}`, addresses: [], caps: {}, status: 'online', self });

/** A PC whose companies open one by one, again after a close; `off`: what the company's own list says by then. */
function pc(t: TestContext, options: { companies?: boolean } = {}) {
  const temp = tempDir();
  t.after(() => temp.cleanup());
  const dir = path.join(temp.dir, 'companies');
  const file = path.join(dir, '.settings', 'device', 'devices.commOnly.json');
  const dbs = new Map<string, ReturnType<typeof memoryDb>>();
  /** `breaks`: the shared write fails, or the app ends right after it – before this company noted it. */
  const open = (id: string, off?: boolean, breaks?: 'write' | 'after') => {
    const dataDir = path.join(dir, id);
    mkdirSync(dataDir, { recursive: true });
    const { bus, of } = recordingBus();
    const db = dbs.get(id) ?? memoryDb();
    dbs.set(id, db);
    const repo = new DevicesRepo(db);
    repo.upsert(row('dev_t', 'Tower', true));
    repo.upsert(row('dev_n', 'Notebook', false));
    const numbers = createNumbers({ db, clock: clock(), bus, ownerName: () => 'Ada' });
    const n = numbers.self()!.device;
    if (off !== undefined) numbers.setCommOnly(n, off);
    const watchers: RootWatcher[] = [];
    const store = new SettingsStore({
      db, bus, clock: clock(), env, dataDir, app: { dataDir, ...(options.companies === false ? {} : { companies: { first: path.join(dir, 'company-1'), dir } }) },
      sharedWatcher: (root: string) => { const watcher = new RootWatcher({ root, clock: clock(), watch: false, debounceMs: 1, maxWaitMs: 5 }); watchers.push(watcher); return watcher; },
    } as ConstructorParameters<typeof SettingsStore>[0]);
    t.after(() => store.close());
    const told: string[] = [];
    const shared = store.onThisPc;
    const broken = { now: breaks };
    if (shared) {
      const write = shared.write.bind(shared);
      shared.write = (...args) => {
        if (broken.now !== 'write') write(...args);
        if (broken.now) throw new Error('EBUSY');
      };
    }
    shareAgentsOff({ db, clock: clock(), numbers, bus, shared, told: (ref) => told.push(ref) });
    return {
      numbers, bus, told, n, broken,
      close: () => store.close(),
      /** What this company last had in common with the PC. */
      agreed: () => new KvRepo(db).get<boolean>('agents-off', 'agreed'),
      off: () => numbers.device(n)!.commOnly,
      flip: (value: boolean) => numbers.setCommOnly(n, value),
      changes: () => of('numbers.changed').length,
      /** What the operating system's event does: the folder is looked at. */
      look: () => { for (const watcher of watchers) { watcher.nudge('device'); watcher.flush(); } },
    };
  };
  return { open, file, said: () => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).value : undefined) };
}

test('off in one company is off in the other at once, and on again; its windows and its PCs hear it once', (t) => {
  const here = pc(t);
  const a = here.open('company-1'); const b = here.open('company-2');
  const before = b.changes();
  a.flip(true);
  b.look();
  assert.equal(b.off(), true);
  assert.equal(b.changes() - before, 1, 'announced once: the sync carries it');
  assert.deepEqual(b.told, ['dev_t'], 'the open device list hears it');
  b.look(); a.look();
  assert.equal(b.changes() - before, 1, 'the same value again is no change');
  b.flip(false);
  a.look();
  assert.equal(a.off(), false);
});

test('from before this version the stricter answer wins, whichever company starts first', (t) => {
  for (const order of [[false, true], [true, false]]) {
    const here = pc(t);
    const first = here.open('company-1', order[0]);
    const second = here.open('company-2', order[1]);
    first.look(); second.look();
    assert.deepEqual([first.off(), second.off(), here.said()], [true, true, true], `off before: ${order.join(', ')}`);
  }
});

test('where no company has agents off nothing is written', (t) => {
  const here = pc(t);
  here.open('company-1'); here.open('company-2');
  assert.equal(here.said(), undefined);
});

test('a company that starts later takes what the person said for this PC', (t) => {
  const here = pc(t);
  const a = here.open('company-1');
  a.flip(true);
  assert.equal(here.open('company-2').off(), true, 'before any agent of it runs');
});

test('off everywhere, then on again while a company was closed: it follows when it starts', (t) => {
  const here = pc(t);
  const a = here.open('company-1'); const b = here.open('company-2');
  a.flip(true); b.look();
  assert.equal(b.off(), true);
  b.close();
  a.flip(false);
  const again = here.open('company-2');
  a.look();
  assert.deepEqual([a.off(), again.off(), here.said(), again.agreed()], [false, false, false, false]);
  assert.deepEqual(again.told, ['dev_t']);
});

test('an "off" that could not be shared wins at the next start, whatever the PC said before', (t) => {
  for (const spoken of [false, true]) {
    const here = pc(t);
    const a = here.open('company-1'); const b = here.open('company-2');
    if (spoken) { a.flip(true); b.look(); a.flip(false); b.look(); }
    assert.equal(here.said(), spoken ? false : undefined);
    b.broken.now = 'write';
    b.flip(true);
    assert.deepEqual([b.off(), here.said()], [true, spoken ? false : undefined], 'it holds in its company');
    b.close();
    const again = here.open('company-2');
    a.look();
    assert.deepEqual([a.off(), again.off(), here.said(), again.agreed()], [true, true, true, true], `the PC said on before: ${spoken}`);
  }
});

test('the first start of this version: a company whose own list says off wins over the PC\'s on', (t) => {
  const here = pc(t);
  const a = here.open('company-1');
  a.flip(true); a.flip(false);
  const b = here.open('company-2', true);
  assert.equal(b.agreed(), true, 'noted once it was written');
  a.look();
  assert.deepEqual([a.off(), b.off(), here.said()], [true, true, true]);
});

test('while the shared value cannot be read an "off" stays and nothing is noted', (t) => {
  const here = pc(t);
  const a = here.open('company-1'); const b = here.open('company-2');
  a.flip(true); b.look(); b.close();
  for (const [index, damaged] of ['{"value": fal', '{"value": null}', ''].entries()) {
    writeFileSync(here.file, damaged);
    const again = here.open('company-2');
    again.look();
    assert.deepEqual([again.off(), again.agreed(), readFileSync(here.file, 'utf8')], [true, true, damaged]);
    again.close();
    const added = here.open(`company-${index + 3}`, true);
    assert.deepEqual([added.off(), added.agreed()], [true, undefined], 'nor by one that never shared its own');
    added.close();
  }
});

test('the app ends between the shared write and the note: agents never go on by themselves', (t) => {
  const here = pc(t);
  const a = here.open('company-1'); const b = here.open('company-2');
  b.broken.now = 'after';
  b.flip(true);
  assert.deepEqual([here.said(), b.agreed()], [true, undefined]);
  b.close();
  a.look(); a.flip(false); // on again meanwhile: this company cannot know what its own "off" was, so off stays
  const again = here.open('company-2');
  a.look();
  assert.deepEqual([a.off(), again.off(), here.said()], [true, true, true]);

  again.broken.now = 'after';
  again.flip(false);
  assert.equal(here.said(), false);
  again.close();
  a.look(); a.flip(true);
  assert.equal(here.open('company-2').off(), true, 'an "on" nobody noted never outlives a later "off"');
});

test('an "off" that could not be shared is written again until it works; an ended app writes nothing more', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const here = pc(t);
  const a = here.open('company-1'); const b = here.open('company-2');
  b.broken.now = 'write';
  b.flip(true);
  t.mock.timers.tick(5 * 60_000);
  assert.deepEqual([b.off(), here.said(), b.agreed()], [true, undefined, undefined]);
  b.broken.now = undefined;
  t.mock.timers.tick(60_000);
  a.look();
  assert.deepEqual([a.off(), here.said(), b.agreed()], [true, true, true]);

  b.broken.now = 'write';
  b.flip(false);
  b.close();
  b.broken.now = undefined;
  t.mock.timers.tick(5 * 60_000);
  assert.equal(here.said(), true);
});

test('an "on" that cannot be shared is tried once more, then the PC\'s off holds here again', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const here = pc(t);
  const a = here.open('company-1'); const b = here.open('company-2');
  a.flip(true); b.look();
  const before = b.told.length;
  b.broken.now = 'write';
  b.flip(false);
  assert.equal(b.off(), false);
  t.mock.timers.tick(60_000);
  assert.deepEqual([b.off(), here.said(), b.told.length], [true, true, before + 1], 'the device list says so');
  b.broken.now = undefined;
  t.mock.timers.tick(5 * 60_000);
  assert.deepEqual([a.off(), b.off(), here.said()], [true, true, true], 'nothing goes on later by itself');
});

test('an "off" this company cannot store is taken at the next look, never answered with "on" for the whole PC', (t) => {
  const here = pc(t);
  const a = here.open('company-1'); const b = here.open('company-2');
  const store = b.numbers.setCommOnly;
  let tried = 0;
  b.numbers.setCommOnly = () => { tried++; throw new Error('SQLITE_BUSY'); };
  a.flip(true);
  try { b.look(); } catch { /* who hears the error is the watcher's matter */ }
  assert.ok(tried > 0, 'the write was tried');
  assert.deepEqual([b.off(), here.said()], [false, true]);
  b.numbers.setCommOnly = store;
  b.bus.emit('numbers.changed', { list: 'devices', n: b.n });
  a.look();
  assert.deepEqual([a.off(), b.off(), here.said(), b.agreed()], [true, true, true, true]);
});

test('another announcement about this device does not undo a change not heard yet', (t) => {
  const here = pc(t);
  const a = here.open('company-1'); const b = here.open('company-2');
  a.flip(true);
  b.bus.emit('numbers.changed', { list: 'devices', n: b.n }); // a new name of this device, before the folder was looked at
  assert.deepEqual([a.off(), b.off(), here.said()], [true, true, true]);
});

test('a file that cannot be read changes nothing; the next change writes it whole', (t) => {
  const here = pc(t);
  const a = here.open('company-1'); const b = here.open('company-2');
  a.flip(true); b.look();
  writeFileSync(here.file, '{"value": fal');
  a.look(); b.look();
  assert.deepEqual([a.off(), b.off()], [true, true], 'agents stay off');
  b.flip(false); a.look();
  assert.deepEqual([a.off(), here.said()], [false, false]);
});

test('the switch of another device stays in its company', (t) => {
  const here = pc(t);
  const a = here.open('company-1'); const b = here.open('company-2');
  a.numbers.setCommOnly(a.numbers.devices().find((entry) => entry.ref === 'dev_n')!.n, true);
  b.look();
  assert.deepEqual([b.off(), here.said()], [false, undefined]);
});

test('without a companies folder the switch is this company\'s alone', (t) => {
  const here = pc(t, { companies: false });
  const a = here.open('company-1');
  a.flip(true);
  assert.deepEqual([a.off(), here.said()], [true, undefined]);
});
