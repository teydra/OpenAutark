// Whose a setting is decides what travels (shared/model/settings-scope.ts; devices/sync/settings.ts and kinds/settings.ts):
// a value of one PC changes nothing on another, also when a PC on an older version still sends it inside a frozen section –
// there it goes on as it came; of another person's PC only the company's values arrive; and a value a company took over
// from another company of its PC is no change of its own, so companies on several PCs come to rest.

import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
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
    usage: { count: !alex },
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
  for (const section of ['preferences', 'notifications', 'day', 'usage'] as const) assert.deepEqual(part(b, section), mia[section], section);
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
  edit(a, { profile: { notes: 'short lines' }, preferences: { theme: 'dark' } }, 100);
  await settled(); // Mia's PC has heard of it, and A2 has heard from Mia's
  net.together(a, a2);
  relink(net);
  await settled();
  assert.equal(part(a2, 'profile')!.notes, 'short lines');
  assert.equal(part(a2, 'preferences')!.theme, 'dark');
  assert.equal(part(mia, 'profile')!.notes, undefined);
  assert.equal(part(mia, 'preferences')!.theme, 'light');
});

/** Two PCs with the same two companies (each its own net) of one person, on the real store and its shared folder. */
function twoByTwo(t: TestContext) {
  const nets = { x: new Net(), y: new Net() };
  const looks: (() => void)[] = [];
  const pcOf = (n: 1 | 2) => {
    const temp = tempDir();
    t.after(() => temp.cleanup());
    const dir = path.join(temp.dir, 'companies');
    for (const id of ['x', 'y']) {
      mkdirSync(path.join(dir, id), { recursive: true });
      writeFileSync(path.join(dir, id, 'settings.json'), JSON.stringify({ profile: { name: 'Alex', company: id }, preferences: { theme: 'light' } }));
    }
    const open = (id: 'x' | 'y') => {
      const pc = makePc(nets[id], `dev_${id}${n}`);
      const store = new SettingsStore({
        db: pc.h.db, bus: pc.h.bus, clock: pc.h.clock, env: { locale: 'en-US', timezone: 'Europe/Vienna' }, dataDir: path.join(dir, id),
        app: { dataDir: path.join(dir, id), companies: { first: path.join(dir, 'x'), dir } },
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
      return { pc, store, theme: () => store.get().preferences.theme };
    };
    return { x: open('x'), y: open('y') };
  };
  const one = pcOf(1); const two = pcOf(2);
  link(one.x.pc, two.x.pc);
  link(one.y.pc, two.y.pc);
  /** What the shared folders and the links have to say is heard, a few times over. */
  const rest = async () => { for (let i = 0; i < 4; i++) { for (const look of looks) look(); await settled(); } };
  const rows = () => [nets.x, nets.y].flatMap((net) => net.calls.filter((call) => call.method === 'rows')).length;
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
