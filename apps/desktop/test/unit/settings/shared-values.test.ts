// One value for all companies of a PC (runtime/settings/shared-values.ts): stores of several companies on one shared
// folder – what one changes shows in the others, what is a company's own does not, and the first start of this version
// takes the old values over the same way whichever company comes first.

import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Logger } from '../../../src/runtime/contracts.ts';
import { bind } from '../../../src/runtime/root/person.ts';
import { RootWatcher } from '../../../src/runtime/root/watcher.ts';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { stripJsonc } from '../../../src/shared/jsonc.ts';
import { securityChange } from '../../../src/shared/model/security-settings.ts';
import type { Settings } from '../../../src/shared/model/system.ts';
import { clock, memoryDb, recordingBus, tempDir } from '../store/helpers.ts';

const env = { locale: 'en-US', timezone: 'Europe/Vienna' };
type Plain = Record<string, unknown>;

/** A PC with the companies `files` (folder → settings.json), none started yet; `timezone`: its system's. */
function pc(t: TestContext, files: Record<string, Plain>, timezone = env.timezone) {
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
  const open = (id: string, log?: Logger) => {
    const recorder = recordingBus();
    const watchers: RootWatcher[] = [];
    const store = new SettingsStore({
      db: dbs.get(id), bus: recorder.bus, clock: clock(), env: { ...env, timezone }, dataDir: path.join(dir, id), app: app(id), log,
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
  'company-4': company('Ada', { preferences: { openAtLogin: true }, profile: { name: 'Ada', company: 'C' } }),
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
      assert.equal('usage' in settings, false, `${id}: the count's old switch (removed 20.12.2026) is not taken over`);
      assert.equal(settings.security?.pcUse ?? 'shared', 'shared', id);
      if (id !== 'company-4') assert.equal(settings.security?.mode, id === 'company-3' ? 'secure' : 'trust', id); // never merged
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

// Task 2.1.86 (Stanislaus 21.12.2026: one profile, the same picture in all his companies), review of PR 907.
const picture = (letter: string) => letter.repeat(64);
const withPicture = (name: string, letter: string): Plain => ({ profile: { name, company: 'C', avatarFileId: picture(letter) } });
/** A logger that keeps what it was told. */
function told() {
  const lines: { level: string; message: string; data?: Record<string, unknown> }[] = [];
  const at = (level: string) => (message: string, data?: Record<string, unknown>) => { lines.push({ level, message, data }); };
  return { lines, log: { debug: at('debug'), info: at('info'), warn: at('warn'), error: at('error') } satisfies Logger };
}

test('review 907: the person\'s picture is one in all their companies here – taken from the one that had it, then followed', (t) => {
  const here = pc(t, { 'company-1': company('Ada'), 'company-2': withPicture('Ada', 'a') });
  const a = here.open('company-1'); const b = here.open('company-2');
  assert.deepEqual([a.store.get().profile.avatarFileId, b.store.get().profile.avatarFileId], [picture('a'), picture('a')], 'the first start: the one somebody set');
  a.store.update({ profile: { avatarFileId: picture('b') } });
  b.look();
  assert.equal(b.store.get().profile.avatarFileId, picture('b'));
  assert.equal(here.file('company-2').profile.avatarFileId, picture('b'), 'the file shows the picture in force');
  b.store.update({ profile: { avatarFileId: null as never } }); // how the picture is taken out (settings.update removes a key without a default)
  a.look();
  assert.equal(a.store.get().profile.avatarFileId, undefined, 'removed, it is gone in both');
});

test('review 907, ORENDA\'s shape: a company of another profile with the same name shares no picture and no value of the person', (t) => {
  const here = pc(t, { 'company-1': withPicture('Ada', 'a'), 'company-4': company('Ada', { preferences: { theme: 'light' } }) });
  bind(path.join(here.dir, 'company-1'), { id: '11111111-1111-4111-8111-111111111111', storeId: '11111111-1111-4111-8111-111111111111' });
  bind(path.join(here.dir, 'company-4'), { id: '44444444-4444-4444-8444-444444444444', storeId: '44444444-4444-4444-8444-444444444444' });
  const ours = here.open('company-1'); const theirs = here.open('company-4');
  assert.equal(ours.store.get().profile.avatarFileId, picture('a'));
  assert.equal(theirs.store.get().profile.avatarFileId, undefined, 'their first start takes nothing of ours');
  assert.equal(ours.store.get().preferences.theme, 'system', 'and ours nothing of theirs');
  ours.store.update({ profile: { avatarFileId: picture('b') }, preferences: { keepPcAwake: false } });
  theirs.store.update({ profile: { avatarFileId: picture('c') }, preferences: { theme: 'dark' } });
  ours.look(); theirs.look();
  assert.deepEqual([ours.store.get().profile.avatarFileId, theirs.store.get().profile.avatarFileId], [picture('b'), picture('c')]);
  assert.deepEqual([ours.store.get().preferences.theme, theirs.store.get().preferences.theme], ['system', 'dark']);
  assert.equal(theirs.store.get().preferences.keepPcAwake, false, 'a value of the PC holds for both, as before');
  const people = here.all().filter(([name]) => name.startsWith('people/') && name.endsWith('.profile.avatarFileId.json'));
  assert.equal(people.length, 2, 'two people, two files');
  const of = (events: typeof ours.events) => events.filter((entry) => entry.event === 'settings.updated' && JSON.stringify(entry).includes(picture('c'))).length;
  assert.equal(of(ours.events), 0, 'their picture is never announced in our company');
  assert.ok(of(theirs.events) >= 1, 'only in theirs');
  assert.ok(!JSON.stringify(here.file('company-1')).includes(picture('c')), 'nor written into our settings');
  assert.ok(!JSON.stringify(here.file('company-4')).includes(picture('b')), 'and ours not into theirs');
});

test('review 907: of two pictures the first company\'s holds; the other stays in that company\'s earlier settings and is said once, without the value', (t) => {
  const here = pc(t, { 'company-1': withPicture('Ada', 'a'), 'company-2': withPicture('Ada', 'b') });
  // Like a PC on the version before: the earlier settings were kept already, when the picture was no shared key yet.
  mkdirSync(path.join(here.shared, 'before'), { recursive: true });
  writeFileSync(path.join(here.shared, 'before', 'company-2.json'), JSON.stringify({ 'preferences.theme': 'light' }));
  const { lines, log } = told();
  const a = here.open('company-1', log); const b = here.open('company-2', log);
  assert.deepEqual([a.store.get().profile.avatarFileId, b.store.get().profile.avatarFileId], [picture('a'), picture('a')]);
  const kept = JSON.parse(readFileSync(path.join(here.shared, 'before', 'company-2.json'), 'utf8'));
  assert.equal(kept['profile.avatarFileId'], picture('b'), 'the picture it gave up can be found again');
  assert.equal(kept['preferences.theme'], 'light', 'what was kept before stays as it was');
  assert.equal(b.store.valueBefore('profile.avatarFileId'), picture('b'));
  assert.equal(JSON.parse(readFileSync(path.join(here.shared, 'before', 'company-1.json'), 'utf8'))['profile.avatarFileId'], picture('a'));
  const said = lines.filter((line) => /gave way/.test(line.message));
  assert.deepEqual(said.map((line) => [line.level, line.data]), [['info', { key: 'profile.avatarFileId', companies: ['company-2'], kept: 'before' }]], 'once, with the company');
  assert.doesNotMatch(JSON.stringify(lines), /bbbbbbbb|aaaaaaaa/, 'no value in the log');
  here.open('company-2', log).store.get();
  assert.equal(lines.filter((line) => /gave way/.test(line.message)).length, 1, 'a later start says nothing again');
});

test('review 907: a picture the person changed in another company here is carried on to the sync, one another PC sent stays quiet', (t) => {
  const here = pc(t, { 'company-1': company('Ada'), 'company-2': company('Ada') });
  const a = here.open('company-1'); const b = here.open('company-2');
  a.store.get(); b.store.get();
  a.store.drainAdopted(); b.store.drainAdopted();
  a.store.update({ profile: { avatarFileId: picture('a') }, preferences: { theme: 'dark' } });
  b.look();
  assert.deepEqual(b.store.drainCarried(), ['profile.avatarFileId'], 'the picture goes on from this company too');
  assert.deepEqual(b.store.drainAdopted(), ['preferences.theme'], 'every other value stays quiet (18.12.2026)');
  a.store.update({ profile: { avatarFileId: picture('b') } }, { synced: true }); // written by the sync: another PC's change
  b.look();
  assert.equal(b.store.get().profile.avatarFileId, picture('b'));
  assert.deepEqual(b.store.drainCarried(), [], 'nothing goes round');
  assert.deepEqual(b.store.drainAdopted(), ['profile.avatarFileId']);
  assert.deepEqual(a.store.drainCarried(), []);
});

// Task 2.1.200 (Stanislaus 22.12.2026: his time zone and how he wants to be spoken to differed between his devices).
test('the time zone and the notes the person changed in another company here are carried on to the sync, those another PC sent stay quiet', (t) => {
  const here = pc(t, { 'company-1': company('Ada'), 'company-2': company('Ada') });
  const a = here.open('company-1'); const b = here.open('company-2');
  a.store.get(); b.store.get();
  a.store.drainAdopted(); b.store.drainAdopted();
  a.store.update({ profile: { timezone: 'Europe/Lisbon', notes: 'English, short' }, day: { workStart: '06:00' } });
  b.look();
  assert.deepEqual([b.store.get().profile.timezone, b.store.get().profile.notes], ['Europe/Lisbon', 'English, short']);
  assert.deepEqual(b.store.drainCarried().sort(), ['profile.notes', 'profile.timezone']);
  assert.deepEqual(b.store.drainAdopted(), ['day.workStart'], 'every other value stays quiet');
  a.store.update({ profile: { timezone: 'Europe/Vienna', notes: 'from another PC' } }, { synced: true });
  b.look();
  assert.equal(b.store.get().profile.notes, 'from another PC');
  assert.deepEqual(b.store.drainCarried(), [], 'nothing goes round');
  assert.deepEqual(b.store.drainAdopted().sort(), ['profile.notes', 'profile.timezone']);
});

test('a UTC that is only this PC\'s system\'s is never carried on; a zone the person picked is, also UTC on a PC whose system has another', (t) => {
  const server = pc(t, { 'company-1': company('Ada') }, 'Etc/UTC');
  const a = server.open('company-1');
  assert.equal(a.store.get().profile.timezone, 'Etc/UTC', 'nobody set it');
  mkdirSync(path.join(server.dir, 'company-2'));
  writeFileSync(path.join(server.dir, 'company-2', 'settings.json'), JSON.stringify({ profile: { name: 'Ada', company: 'C', timezone: 'Europe/Vienna' } })); // moved here from another PC
  const b = server.open('company-2');
  assert.equal(b.store.get().profile.timezone, 'Etc/UTC', 'one value on this PC');
  assert.deepEqual([b.store.drainCarried(), b.store.drainAdopted()], [[], ['profile.timezone']], 'the person\'s other PCs keep theirs');
  a.store.update({ profile: { timezone: 'Europe/Lisbon' } });
  b.look();
  assert.deepEqual(b.store.drainCarried(), ['profile.timezone']);

  const home = pc(t, { 'company-1': company('Ada'), 'company-2': company('Ada') });
  const c = home.open('company-1'); const d = home.open('company-2');
  c.store.get(); d.store.get();
  c.store.update({ profile: { timezone: 'UTC' } });
  d.look();
  assert.deepEqual(d.store.drainCarried(), ['profile.timezone'], 'picked on a PC whose system says Vienna');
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
