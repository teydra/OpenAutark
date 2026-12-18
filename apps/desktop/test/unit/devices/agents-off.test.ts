// "Agents may work on this device" is one switch for the whole PC (runtime/devices/agents-off.ts): off in one company, no
// other company's agent works here either – at once, at the next start, in a company added later; from before this
// version the stricter answer wins; a change nobody heard yet is never undone by another announcement.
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
import { clock, memoryDb, recordingBus, tempDir } from '../store/helpers.ts';

const env = { locale: 'en-US', timezone: 'Europe/Vienna' };
const row = (id: string, name: string, self: boolean): DeviceRecord =>
  ({ id, name, kind: 'pc', role: 'home', fingerprint: `fp_${id}`, addresses: [], caps: {}, status: 'online', self });

/** A PC whose companies open one by one; `off`: agents were off there before this version. */
function pc(t: TestContext, options: { companies?: boolean } = {}) {
  const temp = tempDir();
  t.after(() => temp.cleanup());
  const dir = path.join(temp.dir, 'companies');
  const file = path.join(dir, '.settings', 'device', 'devices.commOnly.json');
  const open = (id: string, off = false) => {
    const dataDir = path.join(dir, id);
    mkdirSync(dataDir, { recursive: true });
    const { bus, of } = recordingBus();
    const db = memoryDb();
    const repo = new DevicesRepo(db);
    repo.upsert(row('dev_t', 'Tower', true));
    repo.upsert(row('dev_n', 'Notebook', false));
    const numbers = createNumbers({ db, clock: clock(), bus, ownerName: () => 'Ada' });
    const n = numbers.self()!.device;
    numbers.setCommOnly(n, off);
    const watchers: RootWatcher[] = [];
    const store = new SettingsStore({
      db, bus, clock: clock(), env, dataDir, app: { dataDir, ...(options.companies === false ? {} : { companies: { first: path.join(dir, 'company-1'), dir } }) },
      sharedWatcher: (root: string) => { const watcher = new RootWatcher({ root, clock: clock(), watch: false, debounceMs: 1, maxWaitMs: 5 }); watchers.push(watcher); return watcher; },
    } as ConstructorParameters<typeof SettingsStore>[0]);
    t.after(() => store.close());
    const told: string[] = [];
    shareAgentsOff({ numbers, bus, shared: store.onThisPc, told: (ref) => told.push(ref) });
    return {
      numbers, bus, told, n,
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
  a.flip(false);
  assert.equal(here.open('company-3', true).off(), false);
  assert.equal(here.said(), false);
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
