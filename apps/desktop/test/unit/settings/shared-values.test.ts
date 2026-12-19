// One value for all companies of a PC (runtime/settings/shared-values.ts): stores of several companies on one shared
// folder – what one changes shows in the others, what is a company's own does not, and the first start of this version
// takes the old values over the same way whichever company comes first.

import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { RootWatcher } from '../../../src/runtime/root/watcher.ts';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { stripJsonc } from '../../../src/shared/jsonc.ts';
import { securityChange } from '../../../src/shared/model/security-settings.ts';
import type { Settings } from '../../../src/shared/model/system.ts';
import { clock, memoryDb, recordingBus, tempDir } from '../store/helpers.ts';

const env = { locale: 'en-US', timezone: 'Europe/Vienna' };
type Plain = Record<string, unknown>;

/** A PC with the companies `files` (folder → settings.json), none started yet. */
function pc(t: TestContext, files: Record<string, Plain>) {
  const temp = tempDir();
  t.after(() => temp.cleanup());
  const dir = path.join(temp.dir, 'companies');
  const ids = Object.keys(files);
  for (const id of ids) {
    mkdirSync(path.join(dir, id), { recursive: true });
    writeFileSync(path.join(dir, id, 'settings.json'), JSON.stringify(files[id]));
  }
  const app = (id: string) => ({ dataDir: path.join(dir, id), companies: { first: path.join(dir, ids[0]!), dir } });
  const dbs = new Map(ids.map((id) => [id, memoryDb()]));
  const open = (id: string) => {
    const recorder = recordingBus();
    const watchers: RootWatcher[] = [];
    const store = new SettingsStore({
      db: dbs.get(id), bus: recorder.bus, clock: clock(), env, dataDir: path.join(dir, id), app: app(id),
      sharedWatcher: (root: string) => { const watcher = new RootWatcher({ root, clock: clock(), watch: false, debounceMs: 1, maxWaitMs: 5 }); watchers.push(watcher); return watcher; },
    } as ConstructorParameters<typeof SettingsStore>[0]);
    t.after(() => store.close());
    /** What the operating system's event does: the folder is looked at. */
    const look = () => { for (const watcher of watchers) { watcher.nudge('device'); watcher.nudge('people'); watcher.flush(); } };
    return { store, look, ...recorder };
  };
  const file = (id: string): Settings => JSON.parse(stripJsonc(readFileSync(path.join(dir, id, 'settings.json'), 'utf8')));
  const shared = path.join(dir, '.settings');
  const all = () => readdirSync(shared, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
    .map((entry) => { const full = path.join(entry.parentPath, entry.name); return [path.relative(shared, full).replaceAll('\\', '/'), readFileSync(full, 'utf8')]; })
    .sort(([a], [b]) => (a! < b! ? -1 : 1));
  return { dir, open, file, shared, all };
}

const company = (name: string, rest: Plain = {}): Plain => ({ profile: { name, company: 'C' }, ...rest });

test('a device value and a value of the person show in the other company at once, a company value does not', (t) => {
  const here = pc(t, { 'company-1': company('Ada'), 'company-2': company('Ada') });
  const a = here.open('company-1'); const b = here.open('company-2');
  a.store.get(); b.store.get();
  a.store.update({ preferences: { keepPcAwake: false, theme: 'dark' }, profile: { company: 'Only A' } });
  b.look();
  assert.equal(b.store.get().preferences.keepPcAwake, false);
  assert.equal(b.store.get().preferences.theme, 'dark');
  assert.equal(b.store.get().profile.company, 'C');
  assert.equal(here.file('company-2').preferences.theme, 'dark', 'the file shows the value in force');
  assert.equal(b.events.filter((entry) => entry.event === 'settings.updated').length, 1, 'announced once');
});

test('two people on one PC share the device values only', (t) => {
  const here = pc(t, { 'company-1': company('Ada'), 'company-2': company('Bo') });
  const a = here.open('company-1'); const b = here.open('company-2');
  a.store.get(); b.store.get();
  a.store.update({ preferences: { keepPcAwake: false, theme: 'dark' } });
  b.look();
  assert.equal(b.store.get().preferences.keepPcAwake, false);
  assert.equal(b.store.get().preferences.theme, 'system');
});

test('a company without a name keeps the person\'s values to itself', (t) => {
  const here = pc(t, { 'company-1': company('Ada', { preferences: { theme: 'light' } }), 'company-2': { profile: { company: 'New' } } });
  assert.equal(here.open('company-1').store.get().preferences.theme, 'light');
  const b = here.open('company-2');
  assert.equal(b.store.get().preferences.theme, 'system');
  b.store.update({ profile: { name: 'Ada' } });
  assert.equal(b.store.get().preferences.theme, 'light', 'named: their values hold here too');
});

test('the beta switch holds in every company of the same person on this PC, not in another person\'s', (t) => {
  const here = pc(t, { 'company-1': company('Ada'), 'company-2': company('Ada'), 'company-3': company('Ben') });
  const [a, b, c] = ['company-1', 'company-2', 'company-3'].map((id) => here.open(id)) as [ReturnType<typeof here.open>, ReturnType<typeof here.open>, ReturnType<typeof here.open>];
  for (const { store } of [a, b, c]) assert.equal(store.get().preferences.betaVersions, false, 'off until the person turns it on');
  a.store.update({ preferences: { betaVersions: true } });
  a.look(); b.look(); c.look();
  assert.deepEqual([a, b, c].map(({ store }) => store.get().preferences.betaVersions), [true, true, false]);
});

test('two companies changing different keys at the same time lose nothing', (t) => {
  const here = pc(t, { 'company-1': company('Ada'), 'company-2': company('Ada') });
  const a = here.open('company-1'); const b = here.open('company-2');
  a.store.get(); b.store.get();
  a.store.update({ preferences: { theme: 'dark' } });
  b.store.update({ preferences: { enterSends: false } }); // has not heard of a's change yet
  a.look(); b.look();
  for (const { store } of [a, b]) {
    assert.equal(store.get().preferences.theme, 'dark');
    assert.equal(store.get().preferences.enterSends, false);
  }
});

test('a shared file that is half written or not valid keeps the last value', (t) => {
  const here = pc(t, { 'company-1': company('Ada'), 'company-2': company('Ada') });
  const a = here.open('company-1');
  a.store.update({ preferences: { keepPcAwake: false } });
  const file = path.join(here.shared, 'device', 'preferences.keepPcAwake.json');
  for (const text of ['{"val', '{"value": "maybe"}', '']) {
    writeFileSync(file, text);
    a.look();
    assert.equal(a.store.get().preferences.keepPcAwake, false, text);
    assert.equal(here.open('company-1').store.get().preferences.keepPcAwake, false, `after a start: ${text}`);
  }
});

test('an edit of settings.json goes on to the other company; after a start the shared value wins', (t) => {
  const here = pc(t, { 'company-1': company('Ada'), 'company-2': company('Ada') });
  const a = here.open('company-1'); const b = here.open('company-2');
  a.store.get(); b.store.get();
  const edit = (id: string, theme: string) => { const data = here.file(id); data.preferences.theme = theme as never; writeFileSync(path.join(here.dir, id, 'settings.json'), JSON.stringify(data)); };
  edit('company-1', 'light');
  a.store.fromDisk(); b.look();
  assert.equal(b.store.get().preferences.theme, 'light');
  edit('company-2', 'dark'); // the app is closed
  assert.equal(here.open('company-2').store.get().preferences.theme, 'light');
});

// Like the PC this was found on: theme, start with the PC and the speech model differ, one company says 'team'.
const four = (): Record<string, Plain> => ({
  'company-2': company('Ada', { preferences: { theme: 'light' }, voice: { localStt: 'fastconformer-de-int8' }, security: { mode: 'trust' } }),
  'company-3': company('Ada', { security: { mode: 'secure' } }),
  'company-4': company('Ada', { preferences: { openAtLogin: true }, profile: { name: 'Ada', company: 'C', language: 'de' } }),
  'company-6': company('Ada', { security: { mode: 'trust', pcUse: 'team' }, usage: { count: false } }),
});

test('the first start takes the old values over the same way whichever company comes first', (t) => {
  const orders = [['company-2', 'company-3', 'company-4', 'company-6'], ['company-6', 'company-4', 'company-3', 'company-2'], ['company-4', 'company-6', 'company-2', 'company-3']];
  let first: unknown;
  for (const order of orders) {
    const here = pc(t, four());
    const open = Object.fromEntries(order.map((id) => [id, here.open(id)]));
    for (const id of order) open[id]!.store.get();
    for (const id of order) {
      const settings = open[id]!.store.get();
      assert.equal(settings.preferences.theme, 'light', id);
      assert.equal(settings.preferences.openAtLogin, true, id);
      assert.equal(settings.voice.localStt, 'fastconformer-de-int8', id);
      assert.equal(settings.usage?.count, false, id);
      assert.equal(settings.security?.pcUse ?? 'shared', 'shared', id);
      if (id !== 'company-4') assert.equal(settings.security?.mode, id === 'company-3' ? 'secure' : 'trust', id); // never merged
      assert.equal(settings.profile.language, id === 'company-4' ? 'de' : 'en', 'the language stays each company\'s');
    }
    assert.match(open['company-6']!.store.notice() ?? '', /other people use it too/);
    const files = here.all();
    const before = JSON.parse(files.find(([name]) => name === 'before/company-6.json')![1]!);
    assert.equal(before['security.pcUse'], 'team', 'the old value is kept');
    assert.equal(JSON.parse(files.find(([name]) => name === 'before/company-2.json')![1]!)['preferences.openAtLogin'], false);
    first ??= files;
    assert.deepEqual(files, first);
  }
});

test('one team only: a second company takes it over only with a yes there, the stricter choice at once', (t) => {
  const here = pc(t, { 'company-1': company('Ada', { security: { mode: 'trust' } }), 'company-2': company('Ada', { security: { mode: 'trust' } }) });
  const a = here.open('company-1'); const b = here.open('company-2');
  a.store.get(); b.store.get();
  a.store.update({ security: { pcUse: 'team' } });
  b.look();
  assert.equal(b.store.get().security?.pcUse ?? 'shared', 'shared');
  assert.match(b.store.notice() ?? '', /one team uses it alone/);
  b.store.update({ security: { pcUse: 'team' } });
  assert.equal(b.store.get().security?.pcUse, 'team');
  assert.equal(b.store.notice(), undefined);
  a.store.update({ security: { pcUse: 'shared' } });
  b.look();
  assert.equal(b.store.get().security?.pcUse ?? 'shared', 'shared');
  assert.equal(b.store.get().security?.mode, 'trust');
});

test('the choice a company already has, chosen again, holds for the whole PC', (t) => {
  const here = pc(t, { 'company-1': company('Ada', { security: { mode: 'trust' } }), 'company-2': company('Ada', { security: { mode: 'trust' } }) });
  const a = here.open('company-1'); const b = here.open('company-2');
  a.store.get(); b.store.get();
  a.store.update({ security: { pcUse: 'team' } });
  b.look();
  assert.match(b.store.notice() ?? '', /one team uses it alone/);
  b.store.update({ security: { pcUse: 'shared' } }); // what company 2 says already: the person's answer to the notice
  assert.equal(b.store.notice(), undefined);
  a.look();
  assert.equal(a.store.get().security?.pcUse ?? 'shared', 'shared', 'no company stays looser than the last answer');
  b.look();
  assert.equal(b.store.notice(), undefined, 'the notice does not come back');
});

test('a choice made before the other company\'s change was heard is the last word too', (t) => {
  const here = pc(t, { 'company-1': company('Ada'), 'company-2': company('Ada') });
  const a = here.open('company-1'); const b = here.open('company-2');
  a.store.get(); b.store.get();
  a.store.update({ preferences: { theme: 'dark' } });
  b.store.update({ preferences: { theme: 'system' } }); // still what company 2 shows
  a.look(); b.look();
  assert.equal(a.store.get().preferences.theme, 'system');
  assert.equal(b.store.get().preferences.theme, 'system');
});

test('another security switch, its section sent whole, answers nothing about who uses this PC', (t) => {
  const security = { mode: 'trust', pcUse: 'shared' };
  const here = pc(t, { 'company-1': company('Ada', { security }), 'company-2': company('Ada', { security }) });
  const a = here.open('company-1'); const b = here.open('company-2');
  a.store.get(); b.store.get();
  a.store.update({ security: { pcUse: 'team' } });
  b.look();
  const files = here.all();
  b.store.update({ security: securityChange(b.store.get().security!, { commands: 'ask' }) });
  assert.equal(b.store.get().security?.commands, 'ask');
  assert.equal(b.store.get().security?.pcUse, 'shared', 'its own stricter value stays');
  assert.deepEqual(here.all(), files, 'the PC still says one team only');
  assert.match(b.store.notice() ?? '', /one team uses it alone/, 'the question stays open');
  b.store.update({ security: securityChange(b.store.get().security!, { pcUse: 'team' }) });
  assert.equal(b.store.get().security?.pcUse, 'team', 'chosen, it goes');
  assert.equal(b.store.notice(), undefined);
});

test('a value taken over from another company is named to the sync once, an own change is not', (t) => {
  const here = pc(t, { 'company-1': company('Ada'), 'company-2': company('Ada') });
  const a = here.open('company-1'); const b = here.open('company-2');
  a.store.get(); b.store.get();
  a.store.drainAdopted(); b.store.drainAdopted();
  a.store.update({ preferences: { theme: 'dark' } });
  b.look();
  assert.deepEqual(a.store.drainAdopted(), []);
  assert.deepEqual(b.store.drainAdopted(), ['preferences.theme']);
  assert.deepEqual(b.store.drainAdopted(), []);
});

test('without a companies folder nothing is shared and nothing is written beside the data folder', (t) => {
  const temp = tempDir();
  t.after(() => temp.cleanup());
  const data = path.join(temp.dir, 'data');
  mkdirSync(data);
  const store = new SettingsStore({ bus: recordingBus().bus, clock: clock(), env, dataDir: data });
  store.update({ preferences: { theme: 'dark' } });
  assert.equal(store.get().preferences.theme, 'dark');
  assert.equal(existsSync(path.join(temp.dir, '.settings')), false);
});
