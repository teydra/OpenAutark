// Whose a setting is decides what travels (shared/model/settings-scope.ts; devices/sync/settings.ts and kinds/settings.ts):
// a value of one PC changes nothing on another, also when a PC on an older version still sends it inside a frozen section –
// there it goes on as it came; of another person's PC only the company's values arrive; and a value a company took over
// from another company of its PC is no change of its own, so companies on several PCs come to rest.

import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { POSITION_NS, positionOf } from '../../../src/runtime/devices/sync/position.ts';
import { hashOf } from '../../../src/runtime/devices/sync/feed.ts';
import { syncedSettings } from '../../../src/runtime/devices/sync/settings.ts';
import { RootWatcher } from '../../../src/runtime/root/watcher.ts';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import type { Settings } from '../../../src/shared/model/system.ts';
import { clock, tempDir } from '../store/helpers.ts';
import { link, makePc, Net, relink, type Pc } from './sync-net.ts';
import { edit, heldOf, send, settled, unit, withSettings, withStore } from './sync-kinds-rig.ts';

type Plain = Record<string, unknown>;
const part = (pc: { store: { current: Settings } }, section: string) => (pc.store.current as unknown as Record<string, Plain>)[section];
const lineOf = (pc: Pc, name: string) => pc.sync.core.feed.get('settings', name);

test('a PC\'s own value in a frozen section changes nothing on the other PC and goes on as it came', async () => {
  const net = new Net();
  const a = withStore(net, 'dev_a', { profile: { name: 'Alex' }, preferences: { theme: 'light', enterSends: true, openAtLogin: true }, voice: { realtime: 'off', localStt: 'whisper' } });
  const b = withStore(net, 'dev_b', { profile: { name: 'Alex' }, preferences: { theme: 'light', enterSends: true, openAtLogin: false }, voice: { realtime: 'off', localStt: '' } });
  link(a, b);
  await settled();
  assert.equal(part(b, 'preferences')!.openAtLogin, false, 'B starts as it did');
  assert.equal(part(b, 'voice')!.localStt, '', 'and keeps its own speech model');
  assert.deepEqual(await heldOf(b, 'preferences'), { theme: 'light', enterSends: true, openAtLogin: true }, 'the section goes on whole');

  edit(b, { preferences: { theme: 'dark' } }, 10);
  await settled();
  assert.deepEqual(part(a, 'preferences'), { theme: 'dark', enterSends: true, openAtLogin: true }, 'the theme arrives, A\'s start stays');
  assert.deepEqual(await heldOf(a, 'preferences'), { theme: 'dark', enterSends: true, openAtLogin: true }, 'nothing was left out on the way');

  await send(b, a, [unit(a, 'preferences', { theme: 'dark', enterSends: false, openAtLogin: false }, 900, 9_000), unit(a, 'voice', { realtime: 'auto', localStt: 'parakeet' }, 901, 9_000)]);
  assert.deepEqual(part(b, 'preferences'), { theme: 'dark', enterSends: false, openAtLogin: false });
  assert.deepEqual(part(b, 'voice'), { realtime: 'auto', localStt: '' }, 'an older PC\'s model choice is not taken');
  assert.deepEqual(await heldOf(b, 'voice'), { realtime: 'auto', localStt: 'parakeet' }, 'but goes on');
});

test('a PC\'s own value changed here is no change for the others', async () => {
  const net = new Net();
  const a = withStore(net, 'dev_a', { profile: { name: 'Alex' }, preferences: { theme: 'light', openAtLogin: false }, voice: { localStt: '' } });
  const before = [lineOf(a, 'preferences'), lineOf(a, 'voice')];
  assert.ok(before[0] && before[1]);
  edit(a, { preferences: { openAtLogin: true, keepPcAwake: false }, voice: { localStt: 'whisper' }, pointer: { pace: 0.5 } }, 10);
  await settled();
  assert.deepEqual([lineOf(a, 'preferences'), lineOf(a, 'voice')], before);
});

test('the first start of this version sends nothing: a frozen section says what this company said before', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const old = { theme: 'light', enterSends: true, openAtLogin: false };
  a.sync.core.feed.put('settings', 'preferences', { l: 5, at: 1, by: 'dev_a', h: hashOf({ value: old }) }); // noted by the version before
  withSettings(a, { profile: { name: 'Alex' }, preferences: { ...old, openAtLogin: true } }); // another company of this PC had it on
  Object.assign(a.h.services.settings, { valueBefore: (name: string) => (name === 'preferences.openAtLogin' ? false : undefined) });
  a.restart();
  const before = lineOf(a, 'preferences');
  edit(a as never, { routing: { work: 'acc_1:gpt' } }, 10);
  await settled();
  assert.deepEqual(lineOf(a, 'preferences'), before);
  assert.deepEqual(await heldOf(a, 'preferences'), old);
});

test('the other values of one PC never travel, and an older PC\'s copy of them changes nothing', async () => {
  const own = { preferences: { keepPcAwake: true, wakeForWork: true, closeUnused: true }, notifications: { computerUse: true }, pointer: { pace: 0.7 } };
  const net = new Net();
  const a = withStore(net, 'dev_a', { profile: { name: 'Alex' } });
  const b = withStore(net, 'dev_b', { profile: { name: 'Alex' }, ...structuredClone(own) });
  link(a, b);
  await settled();
  const names = ['preferences.keepPcAwake', 'preferences.wakeForWork', 'preferences.closeUnused', 'notifications.computerUse', 'pointer.pace'];
  const units = syncedSettings(b.store.current);
  assert.deepEqual(names.filter((name) => name in units), []);
  assert.equal(part(a, 'pointer')?.pace, undefined, 'the speed stays on B');
  await send(b, a, [...names.map((name, i) => unit(a, name, name === 'pointer.pace' ? 0.2 : false, 900 + i, 9_000)), unit(a, 'pointer', { pace: 0.2 }, 950, 9_000)]);
  for (const [section, keys] of Object.entries(own)) for (const [key, value] of Object.entries(keys)) assert.equal(part(b, section)![key], value, `${section}.${key}`);
  for (const name of names) assert.equal(await heldOf(b, name), undefined, `${name} goes no further`);
});

/** What is a person's own, in every form it travels in: frozen sections, single keys, sections added later. */
const personal = (who: 'alex' | 'mia') => {
  const alex = who === 'alex';
  return {
    preferences: { theme: alex ? 'dark' : 'light', enterSends: alex, openAtLogin: alex },
    notifications: { enabled: alex, sound: alex, quietHours: { from: alex ? '22:00' : '20:00', to: '07:00' }, pushFor: alex ? 'all' : 'asks' },
    day: { workStart: alex ? '06:00' : '10:00' },
  };
};

test('of another person\'s PC only the company\'s values arrive', async () => {
  const net = new Net();
  const a = withStore(net, 'dev_a', { profile: { name: 'Alex', company: 'Berger', logoFileId: 'b'.repeat(64), timezone: 'Europe/Vienna', notes: 'short lines' }, ...personal('alex'), voice: { vocabulary: ['Berger'], localStt: 'whisper' } });
  const b = withStore(net, 'dev_b', { profile: { name: 'Mia', company: '', timezone: 'Europe/Lisbon' }, ...personal('mia'), voice: { vocabulary: [], localStt: '' } });
  net.member('per_mia', 'Mia').role = 'ceo';
  link(a, b, 'per_mia');
  await settled();
  edit(a, { preferences: { theme: 'system' }, notifications: { sound: false }, day: { workStart: '05:00' }, voice: { vocabulary: ['Berger', 'Lab'] } }, 100);
  await settled();
  const mia = personal('mia');
  for (const section of ['preferences', 'notifications', 'day'] as const) assert.deepEqual(part(b, section), mia[section], section);
  assert.deepEqual(part(b, 'profile'), { name: 'Mia', company: 'Berger', logoFileId: 'b'.repeat(64), timezone: 'Europe/Lisbon' });
  assert.deepEqual(part(b, 'voice'), { vocabulary: ['Berger', 'Lab'], localStt: '' });
  assert.deepEqual(await heldOf(b, 'voice'), { vocabulary: ['Berger', 'Lab'], localStt: '' }, 'the other person\'s speech model does not travel on from here');
});

test('the calendar app a company brings reaches every person of it: their calendars are connected with it', async () => {
  const google = { googleClientId: '1234-abc.apps.googleusercontent.com', googleSecretId: 'sec_01jab3k9z7mx2c4q' };
  const microsoftClientId = '00000000-0000-4000-8000-000000000001';
  const net = new Net();
  const a = withStore(net, 'dev_a', { profile: { name: 'Alex' }, calendar: { ...google } });
  const b = withStore(net, 'dev_b', { profile: { name: 'Mia' } });
  net.member('per_mia', 'Mia').role = 'ceo';
  link(a, b, 'per_mia');
  await settled();
  assert.deepEqual(part(b, 'calendar'), google);
  edit(a, { calendar: { microsoftClientId } }, 100);
  await settled();
  assert.deepEqual(part(b, 'calendar'), { ...google, microsoftClientId });
});

test('a person\'s change reaches their other PC also when another person\'s PC answers first', async () => {
  const net = new Net();
  const a = withStore(net, 'dev_a', { profile: { name: 'Alex' }, preferences: { theme: 'light' } });
  const mia = withStore(net, 'dev_mia', { profile: { name: 'Mia' }, preferences: { theme: 'light' } });
  const a2 = withStore(net, 'dev_a2', { profile: { name: 'Alex' }, preferences: { theme: 'light' } });
  net.member('per_mia', 'Mia').role = 'ceo';
  link(a, mia, 'per_mia');
  link(a2, mia, 'per_mia');
  link(a, a2);
  await settled();
  net.part(a, a2);
  edit(a, { profile: { notes: 'short lines', deviceUse: 'Phone: shared', companyNote: 'Office PC: for the team' }, preferences: { theme: 'dark' } }, 100);
  await settled(); // Mia's PC has heard of it, and A2 has heard from Mia's
  net.together(a, a2);
  relink(net);
  await settled();
  assert.equal(part(a2, 'profile')!.notes, 'short lines');
  assert.equal(part(a2, 'preferences')!.theme, 'dark');
  assert.equal(part(mia, 'profile')!.notes, undefined);
  assert.equal(part(a2, 'profile')!.deviceUse, 'Phone: shared');
  assert.equal(part(mia, 'profile')!.deviceUse, undefined);
  for (const pc of [a2, mia]) assert.equal(part(pc, 'profile')!.companyNote, 'Office PC: for the team', 'the company\'s text is every CEO\'s');
  assert.equal(part(mia, 'preferences')!.theme, 'light');
});

test('device advice goes only to an updated PC of this person; upgrading recovers it after the cursor passed it', async () => {
  const net = new Net();
  const a = withStore(net, 'dev_a', { profile: { name: 'Alex' } });
  const b = withStore(net, 'dev_b', { profile: { name: 'Alex' } });
  const mia = withStore(net, 'dev_mia', { profile: { name: 'Mia' } });
  net.member('per_mia', 'Mia').role = 'ceo';
  link(a, b);
  link(a, mia, 'per_mia');
  await settled();
  edit(a, { profile: { deviceUse: 'Shared PC' } }, 100);
  await settled();

  const core = a.sync.core;
  const key = 'profile.deviceUse';
  const { who } = await core.serve({}, b.id);
  const old = await core.serve({ who }, b.id);
  assert.ok(old.rows.length && !old.rows.some((row) => row.id === key), 'a client unaware of the user scope gets no copy to relay');
  const kv = new KvRepo(b.h.db);
  kv.set(POSITION_NS, a.id, { after: old.next, epoch: old.epoch, retry: [], first: false, ownRow: true, cleared: true, terms: true, back: true }, 0);
  const position = positionOf(kv, b.sync.core.peer(a.id)!, [], b.sync.core.self()!.user, b.h.db);
  assert.deepEqual(position.retry, [['settings', key]]);
  const updated = await core.serve({ ...position, who, deviceUse: true }, b.id);
  assert.equal(updated.rows.find((row) => row.id === key)?.s?.value, 'Shared PC');
  const other = await core.serve({ who: (await core.serve({}, mia.id)).who, deviceUse: true, retry: position.retry }, mia.id);
  assert.ok(other.rows.length && !other.rows.some((row) => row.id === key), 'not even another CEO explicitly requesting the unit gets it');
});

type Id = 'x' | 'y';
interface Company { pc: Pc; store: SettingsStore; theme: () => string; picture: () => string | undefined }

/** PCs of one person, each with some of the companies x and y (each its own net), on the real store and its shared folder. */
function pcs(t: TestContext) {
  const nets = { x: new Net(), y: new Net() };
  const looks: (() => void)[] = [];
  let made = 0;
  const pcOf = <I extends Id>(...ids: I[]): Record<I, Company> => {
    const n = ++made;
    const temp = tempDir();
    t.after(() => temp.cleanup());
    const dir = path.join(temp.dir, 'companies');
    for (const id of ids) {
      mkdirSync(path.join(dir, id), { recursive: true });
      writeFileSync(path.join(dir, id, 'settings.json'), JSON.stringify({ profile: { name: 'Alex', company: id }, preferences: { theme: 'light' } }));
    }
    const open = (id: I): Company => {
      const pc = makePc(nets[id], `dev_${id}${n}`);
      const store = new SettingsStore({
        db: pc.h.db, bus: pc.h.bus, clock: pc.h.clock, env: { locale: 'en-US', timezone: 'Europe/Vienna' }, dataDir: path.join(dir, id),
        app: { dataDir: path.join(dir, id), companies: { first: path.join(dir, ids[0]!), dir } },
        sharedWatcher: (root: string) => {
          const watcher = new RootWatcher({ root, clock: clock(), watch: false, debounceMs: 1, maxWaitMs: 5 });
          looks.push(() => { watcher.nudge('device'); watcher.nudge('people'); watcher.flush(); });
          return watcher;
        },
      } as ConstructorParameters<typeof SettingsStore>[0]);
      t.after(() => store.close());
      store.get();
      Object.assign(pc.h.services, { settings: store });
      pc.restart();
      return { pc, store, theme: () => store.get().preferences.theme, picture: () => store.get().profile.avatarFileId };
    };
    return Object.fromEntries(ids.map((id) => [id, open(id)])) as Record<I, Company>;
  };
  /** What the shared folders and the links have to say is heard, a few times over. */
  const rest = async () => { for (let i = 0; i < 4; i++) { for (const look of looks) look(); await settled(); } };
  const rows = () => [nets.x, nets.y].flatMap((net) => net.calls.filter((call) => call.method === 'rows')).length;
  return { pcOf, rest, rows };
}

/** Two PCs with the same two companies of one person. */
function twoByTwo(t: TestContext) {
  const { pcOf, rest, rows } = pcs(t);
  const one = pcOf('x', 'y'); const two = pcOf('x', 'y');
  link(one.x.pc, two.x.pc);
  link(one.y.pc, two.y.pc);
  return { one, two, rest, rows, all: [one.x, one.y, two.x, two.y] };
}

test('two companies on two PCs follow one change and come to rest: what a company took over is no change of its own', async (t) => {
  const { one, two, rest, rows, all } = twoByTwo(t);
  await rest();
  const before = lineOf(one.y.pc, 'preferences')!;
  one.x.pc.h.clock.advance(10);
  one.x.store.update({ preferences: { theme: 'dark' } });
  await rest();
  assert.deepEqual(all.map((company) => company.theme()), ['dark', 'dark', 'dark', 'dark']);
  const after = lineOf(one.y.pc, 'preferences')!;
  assert.deepEqual([after.l, after.at, after.by], [before.l, before.at, before.by], 'Y on the first PC keeps its version');

  one.y.pc.h.clock.advance(10);
  one.y.store.update({ routing: { costMode: 'economy' } }); // an edit of its own names every unit
  await rest();
  assert.equal(lineOf(one.y.pc, 'preferences')!.l, before.l, 'and no later edit sends the value it took over');

  two.y.pc.h.clock.advance(50);
  two.y.store.update({ preferences: { theme: 'light' } });
  await rest();
  assert.deepEqual(all.map((company) => company.theme()), ['light', 'light', 'light', 'light'], 'back from the other company on the other PC');
  const quiet = rows();
  await rest();
  assert.equal(rows(), quiet, 'nothing goes on');
});

// Task 2.1.86, review of PR 907: the person's picture is one in all their companies on every PC – it is carried on by the
// company that took it over from the person's change here (settings/shared-values.ts CARRIED), and comes to rest.
const pictureOf = (letter: string) => letter.repeat(64);

test('review 907: a picture changed on one PC reaches a PC that holds only the person\'s other company, both ways, and comes to rest', async (t) => {
  const { pcOf, rest, rows } = pcs(t);
  const one = pcOf('x', 'y'); const two = pcOf('y');
  link(one.y.pc, two.y.pc);
  await rest();
  one.x.pc.h.clock.advance(10);
  one.x.store.update({ profile: { avatarFileId: pictureOf('a') } }); // x is on this PC only
  await rest();
  assert.deepEqual([one.x, one.y, two.y].map((company) => company.picture()), [pictureOf('a'), pictureOf('a'), pictureOf('a')]);
  const quiet = rows();
  await rest();
  assert.equal(rows(), quiet, 'nothing goes on');

  two.y.pc.h.clock.advance(50);
  two.y.store.update({ profile: { avatarFileId: pictureOf('b') } });
  await rest();
  assert.deepEqual([one.x, one.y, two.y].map((company) => company.picture()), [pictureOf('b'), pictureOf('b'), pictureOf('b')], 'back to the company on the first PC alone');
  const after = rows();
  await rest();
  assert.equal(rows(), after, 'nothing goes on');
});

test('review 907: two companies on two PCs follow the picture changed in either and come to rest', async (t) => {
  const { one, two, rest, rows, all } = twoByTwo(t);
  await rest();
  one.x.pc.h.clock.advance(10);
  one.x.store.update({ profile: { avatarFileId: pictureOf('a') } });
  await rest();
  assert.deepEqual(all.map((company) => company.picture()), [pictureOf('a'), pictureOf('a'), pictureOf('a'), pictureOf('a')]);
  two.y.pc.h.clock.advance(50);
  two.y.store.update({ profile: { avatarFileId: pictureOf('b') } });
  await rest();
  assert.deepEqual(all.map((company) => company.picture()), [pictureOf('b'), pictureOf('b'), pictureOf('b'), pictureOf('b')]);
  const quiet = rows();
  await rest();
  assert.equal(rows(), quiet, 'nothing goes on');
  assert.deepEqual(all.map((company) => company.theme()), ['light', 'light', 'light', 'light'], 'the other values as they were');
});

// Task 2.1.200 (Stanislaus 22.12.2026: his time zone and how he wants to be spoken to differed between his devices): the
// two are carried like the picture.
test('a time zone and notes changed on one PC reach a PC that holds only the person\'s other company, both ways, and come to rest', async (t) => {
  const { pcOf, rest, rows } = pcs(t);
  const one = pcOf('x', 'y'); const two = pcOf('y');
  link(one.y.pc, two.y.pc);
  await rest();
  const own = () => [one.x, one.y, two.y].map(({ store }) => { const { timezone, notes, deviceUse } = store.get().profile; return [timezone, notes, deviceUse]; });
  one.x.pc.h.clock.advance(10);
  one.x.store.update({ profile: { timezone: 'Europe/Lisbon', notes: 'English, short', deviceUse: 'Phone: shared', companyNote: 'x: office PC for the team' } }); // x is on this PC only
  await rest();
  assert.deepEqual(own(), Array(3).fill(['Europe/Lisbon', 'English, short', 'Phone: shared']));
  assert.deepEqual([one.x, one.y, two.y].map(({ store }) => store.get().profile.companyNote ?? ''), ['x: office PC for the team', '', ''], 'one company\'s text stays in it');
  const quiet = rows();
  await rest();
  assert.equal(rows(), quiet, 'nothing goes on');

  two.y.pc.h.clock.advance(50);
  two.y.store.update({ profile: { timezone: 'Europe/Vienna', notes: null, deviceUse: null } as never }); // cleared notes travel too
  await rest();
  assert.deepEqual(own(), Array(3).fill(['Europe/Vienna', '', '']), 'back to the company on the first PC alone');
  const after = rows();
  await rest();
  assert.equal(rows(), after, 'nothing goes on');
});

test('two companies on two PCs follow a time zone and notes changed in either and come to rest', async (t) => {
  const { one, two, rest, rows, all } = twoByTwo(t);
  await rest();
  one.x.pc.h.clock.advance(10);
  one.x.store.update({ profile: { timezone: 'Europe/Lisbon', notes: 'one' } });
  await rest();
  two.y.pc.h.clock.advance(50);
  two.y.store.update({ profile: { timezone: 'America/New_York', notes: 'two' } });
  await rest();
  assert.deepEqual(all.map(({ store }) => [store.get().profile.timezone, store.get().profile.notes]), Array(4).fill(['America/New_York', 'two']));
  const quiet = rows();
  await rest();
  assert.equal(rows(), quiet, 'nothing goes on');
});
