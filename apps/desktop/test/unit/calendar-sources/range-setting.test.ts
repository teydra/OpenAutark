// The local calendar opt-in with synthetic settings, in-memory SQLite and a recording fetch.
// Owns: checks at the provider boundary. Never: the network, browser or real accounts.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import type { PowerEvent } from '../../../src/shared/api/host-bridge.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { CalendarSourcesImpl, type SourcesDeps } from '../../../src/runtime/calendar/sources/index.ts';
import { SecretVault } from '../../../src/runtime/secrets/service.ts';
import { googleGeneration } from '../../../src/runtime/calendar/sources/repo.ts';
import { SCOPE_READ, SCOPE_EVENTS_OWNED } from '../../../src/runtime/calendar/sources/google.ts';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { calendarConsent } from '../../../src/runtime/settings/calendar-consent.ts';
import { CompanyKeys } from '../../../src/runtime/company/keys.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate, SCHEMA_VERSION } from '../../../src/runtime/db/migrate.ts';
import { ensurePreUpgradeBackup } from '../../../src/runtime/db/upgrade.ts';
import { BootJournal } from '../../../src/runtime/repair/journal.ts';
import { RepairService } from '../../../src/runtime/repair/service.ts';
import { nullLogger } from '../fakes.ts';
import { RANGE_CONSENT } from '../../../src/runtime/portability/machine-bound.ts';
import { generateEd25519, rawPublic, signEd25519 } from '../../../src/runtime/devices/keys.ts';
import { RpcServer } from '../../../src/runtime/rpc/server.ts';
import { fakeExtras, s1Table, TestClient } from '../rpc/s1-helpers.ts';
import { settingsPatch, syncedSettings } from '../../../src/runtime/devices/sync/settings.ts';
import { settingsKind } from '../../../src/runtime/devices/sync/kinds/settings.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { clock, memoryDb, recordingBus, tempDir } from '../store/helpers.ts';
import { FakeTimers } from '../apps/oauth-fixture.ts';
import { GOOGLE_EXPORT } from './ics-fixtures.ts';

const DAY = 86_400_000;
const today = Date.UTC(2026, 9, 17);
const past = { from: today - 200 * DAY, to: today - 195 * DAY };
const meeting = { title: 'Invented', startAt: today, endAt: today + 3_600_000 };
const settle = () => new Promise<void>((done) => setImmediate(done));

const desktop: ClientScope = { kind: 'owner', person: true, desktop: true };
function identity() {
  const pair = generateEd25519();
  return { deviceId: 'dev_invented', publicKey: rawPublic(pair.publicKey), sign: (data: Uint8Array) => signEd25519(pair.privateKey, data) };
}

async function fixture(t: TestContext, rangeSync?: boolean, dataDir?: string, db = memoryDb()) {
  const { bus } = recordingBus();
  const time = clock();
  const timers = new FakeTimers();
  const pc = identity();
  const hostKey = { encrypt: async (plain: string) => Buffer.from(plain), decrypt: async (cipher: Uint8Array) => Buffer.from(cipher).toString() };
  const keys = new CompanyKeys({ db, host: hostKey, clock: time, log: nullLogger });
  await keys.make();
  const extras = fakeExtras();
  let unbind: (() => void) | undefined;
  const load = () => {
    unbind?.();
    const consent = calendarConsent(db, pc, time, dataDir ?? 'invented');
    extras.setCalendarRangeSync = consent.set;
    const store = new SettingsStore({ db, bus, clock: time, dataDir, calendarRangeDecision: consent.current, env: { locale: 'en-US', timezone: 'UTC' } });
    unbind = consent.bind(keys, () => bus.emit('settings.updated', store.get()));
    return store;
  };
  const settings = load();
  const secrets = new SecretVault({ db, host: hostKey, clock: time });
  let power: (event: PowerEvent) => void = () => {};
  const host = { onPower(fn: typeof power) { power = fn; return () => { power = () => {}; }; } };
  const deps = { db, bus, clock: time, settings, secrets, host } as unknown as SourcesDeps;
  const rpc = new RpcServer({ services: () => deps as RuntimeServices, extras: () => extras, table: s1Table() });
  const owner = new TestClient(rpc, desktop);
  const change = (rangeSync: boolean) => owner.call('settings.update', { calendar: { rangeSync } });
  if (rangeSync !== undefined) await change(rangeSync);
  const calls: URL[] = [];
  const sources = new CalendarSourcesImpl(deps, {
    timers, env: {}, fetch: async (url) => {
      calls.push(new URL(url));
      if (url === 'https://feed.invalid/events.ics') return new Response(GOOGLE_EXPORT);
      return new Response(JSON.stringify({ items: [], nextSyncToken: 'invented-cursor' }));
    },
  });
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    sources.stop(); unbind?.(); rpc.close(); db.close();
  };
  t.after(close);
  const add = async (id: string, ownerId: string, scopes = [SCOPE_READ]) => {
    const { id: secretId } = await secrets.save({ label: id, kind: 'token', value: 'invented' });
    const generation = googleGeneration(ownerId, id)!;
    sources.repo.insert({ id, ownerId, secretId, kind: 'google', label: id, visible: true, writable: false, status: 'ok', createdAt: 1 });
    sources.repo.setState(id, { account: id, generation, scopes }, time.now());
    sources.googleClient.tokens.hold(generation, 'invented-access', time.now() + DAY);
  };
  await add('own', HUMAN_ID);
  sources.start();
  const restart = () => {
    sources.stop();
    deps.settings.close?.();
    deps.settings = load();
    sources.start();
  };
  return { deps, sources, human: sources.human, calls, add, time, timers, settings, power, secrets, rpc, owner, change, restart, pc, extras, keys, hostKey, close };
}

for (const value of [undefined, false]) {
  test(`rangeSync ${value}: no view, online, scheduled or direct meeting requests, ordinary sync still works`, async (t) => {
    const { sources, human, calls, timers, power, time, secrets } = await fixture(t, value);
    const use = t.mock.method(secrets, 'use');
    assert.equal(human.view({}, past, true), false);
    power('online');
    await assert.rejects(human.put(HUMAN_ID, meeting), { code: 'unavailable' });
    await assert.rejects(human.remove('row'), { code: 'unavailable' });
    await assert.rejects(human.reply('row', 'accepted'), { code: 'unavailable' });
    await sources.sync();
    await sources.freshen([HUMAN_ID]);
    assert.equal(await sources.refreshForWrite('own'), false);
    assert.equal(calls.length, 0);
    assert.deepEqual(timers.pending.map((timer) => timer.ms), [4000]);
    timers.fireAll();
    await settle();
    assert.equal(calls.length, 1, 'one original startup sync');
    assert.equal(calls[0].searchParams.get('timeMin'), new Date(today - 7 * DAY).toISOString());
    assert.equal(sources.repo.state('own').horizon, today + (61 + 7) * DAY);
    time.advance(20 * 60_000);
    human.view({}, past, true);
    power('online');
    sources.update('own', { visible: false }, HUMAN_ID);
    assert.equal(timers.pending.length, 0);
    await settle();
    assert.equal(calls.length, 1);
    await Promise.all([human.sync('own'), human.sync('own')]);
    assert.equal(calls.length, 2, 'one shared manual sync');
    time.advance(60_000);
    power('resume');
    await settle();
    assert.equal(calls.length, 3);
    assert.equal(timers.pending.length, 0);
    assert.equal(use.mock.callCount(), 0);
  });
}

test('rangeSync true: only the owner is polled, with existing OAuth, writer and agent restrictions', async (t) => {
  const { add, sources, human, calls, timers, time } = await fixture(t, true);
  await add('no-read', HUMAN_ID, [SCOPE_EVENTS_OWNED]);
  timers.fireAll();
  await settle();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].searchParams.get('timeMin'), new Date(today - 30 * DAY).toISOString());
  assert.equal(sources.repo.state('own').horizon, today + (366 + 7) * DAY);
  await add('other', 'per_invented123');
  assert.equal(human.view({}, past, true), true);
  await settle();
  assert.equal(calls.length, 2, 'only the visible owner account with read scope');
  assert.equal(calls[1].searchParams.has('syncToken'), false);
  assert.equal(sources.repo.get('other')?.lastSyncAt, undefined);
  assert.deepEqual(timers.pending.map((timer) => timer.ms), [120_000]);
  sources.rows.replace(sources.repo.get('other')!, [{ ...meeting, externalId: 'invitation' }]);
  const other = sources.rows.calendar.byExternal('other', 'invitation')!;
  await assert.rejects(human.remove(other.id), { code: 'forbidden' });
  await assert.rejects(human.reply(other.id, 'accepted'), { code: 'forbidden' });
  await assert.rejects(human.put(HUMAN_ID, meeting, { rowId: other.id }), { code: 'forbidden' });
  await assert.rejects(human.put('per_invented123', meeting), { code: 'forbidden' });
  await assert.rejects(human.put(HUMAN_ID, meeting, { sourceId: 'other' }), /No connected calendar/);
  await assert.rejects(human.put(HUMAN_ID, meeting, { sourceId: 'own' }), /without permission/);
  await assert.rejects(human.put(HUMAN_ID, meeting, { sourceId: 'no-read' }), { code: 'bad_request' });
  time.advance(120_000);
  await sources.sync();
  await sources.freshen([HUMAN_ID]);
  await assert.rejects(sources.removeMeeting(other.id), /Calendar MCP/);
  await assert.rejects(sources.replyMeeting(other.id, 'accepted'), /Calendar MCP/);
  await assert.rejects(sources.putMeeting(HUMAN_ID, meeting, { rowId: other.id }), /Calendar MCP/);
  assert.equal(await sources.refreshForWrite('own'), false);
  assert.equal(calls.length, 2, 'no agent REST or unauthorized write');
  timers.fireAll();
  await settle();
  assert.equal(calls.length, 4, 'one home and one held window');
  assert.equal(sources.repo.get('other')?.lastSyncAt, undefined);
});

test('turning off discards queued work and the next human read replaces a wide cursor', async (t) => {
  const { sources, human, calls, timers, time, change } = await fixture(t, true);
  timers.fireAll();
  await settle();
  assert.equal(sources.repo.get('own')?.syncToken, 'invented-cursor');
  time.advance(20 * 60_000);
  human.view({}, past, true);
  await change(false);
  await settle();
  assert.equal(calls.length, 1);
  assert.equal(timers.pending.length, 0);
  await human.sync('own');
  assert.equal(calls.length, 2);
  assert.equal(calls[1].searchParams.get('timeMin'), new Date(today - 7 * DAY).toISOString());
  assert.equal(calls[1].searchParams.has('syncToken'), false);
  assert.equal(timers.pending.length, 0);
});

test('a new ICS link and subsequent sync only use the wider window for the opted-in owner', async (t) => {
  const { sources, change, time, human } = await fixture(t);
  const link = { url: 'https://feed.invalid/events.ics' };
  const mine = await sources.addIcs(link, HUMAN_ID);
  const september = (id: string) => sources.rows.calendar.bySource(id).some((row) => row.startAt < Date.UTC(2026, 9, 1));
  assert.equal(september(mine.id), false);
  await change(true);
  time.advance(60_000);
  await human.sync(mine.id);
  assert.equal(september(mine.id), true);
  assert.equal(september((await sources.addIcs(link, HUMAN_ID)).id), true);
  assert.equal(september((await sources.addIcs(link, 'per_invented123')).id), false);
  assert.equal(september((await sources.addIcs({ ...link, room: 'room:invented' }, HUMAN_ID)).id), false);
  await change(false);
  time.advance(60_000);
  await human.sync(mine.id);
  assert.equal(september(mine.id), false);
});

test('a late response cannot advance the cursor or start a second request after opt-out', async (t) => {
  const { sources, change, human, timers } = await fixture(t, true);
  const held = Promise.withResolvers<void>();
  const read = t.mock.method(sources.googleClient, 'read', async () => {
    await held.promise;
    return { full: [], keep: () => sources.repo.patch('own', { syncToken: 'late' }) };
  });
  human.view({}, past, true);
  timers.fireAll();
  await settle();
  assert.equal(read.mock.callCount(), 1);
  await change(false);
  held.resolve();
  await settle();
  assert.equal(sources.repo.get('own')?.syncToken, undefined);
  assert.equal(read.mock.callCount(), 1);
  assert.equal(timers.pending.length, 0);
});

for (const enabled of [false, true]) {
  test(`rangeSync ${enabled}: an existing Outlook write succeeds, only opt-in schedules a read`, async (t) => {
    const { sources, timers, time, change } = await fixture(t, enabled);
    timers.fireAll();
    await settle();
    sources.repo.insert({ id: 'outlook', ownerId: HUMAN_ID, kind: 'microsoft', label: 'Invented', visible: true,
      writable: true, status: 'ok', createdAt: 1, lastSyncAt: time.now() });
    t.mock.method(sources.microsoftClient, 'put', async () => ({ ...meeting, externalId: 'made' }));
    const read = t.mock.method(sources.microsoftClient, 'read', async () => ({ full: [] }));
    const row = await sources.putMeeting(HUMAN_ID, meeting, { sourceId: 'outlook' });
    assert.equal(row.externalId, 'made');
    assert.deepEqual(timers.pending.map((timer) => timer.ms), enabled ? [1000] : []);
    time.advance(1000);
    timers.fireAll();
    await settle();
    assert.equal(read.mock.callCount(), enabled ? 1 : 0);
    if (enabled) {
      await sources.putMeeting(HUMAN_ID, meeting, { sourceId: 'outlook' });
      await change(false);
      assert.equal(timers.pending.length, 0, 'opt-out clears a pending write refresh');
    }
  });
}

test('a securely paired phone can configure calendar apps without granting or replacing range consent', async (t) => {
  const { rpc, settings, change } = await fixture(t);
  const device = { kind: 'device', deviceId: 'dev_phone', secure: true } as const;
  const phone = new TestClient(rpc, device);
  const lan = new TestClient(rpc, { ...device, secure: false });
  const googleClientId = 'invented.apps.googleusercontent.com';
  const microsoftClientId = '00000000-0000-4000-8000-000000000713';
  await assert.rejects(lan.call('settings.update', { calendar: { googleClientId } }), { code: 'forbidden' });
  await assert.rejects(phone.call('settings.update', { calendar: { googleClientId, rangeSync: true } }), { code: 'bad_request' });
  assert.equal(settings.get().calendar?.googleClientId, undefined);
  await phone.call('settings.update', { calendar: { googleClientId } });
  assert.equal(settings.get().calendar?.googleClientId, googleClientId);
  assert.equal(settings.calendarRangeEnabled(), false);

  await change(true);
  const decision = settings.calendarRangeDecision();
  assert.ok(decision);
  await phone.call('settings.update', { calendar: { microsoftClientId } });
  assert.equal(settings.get().calendar?.microsoftClientId, microsoftClientId);
  await assert.rejects(phone.call('settings.update', { calendar: { rangeSync: false } }), { code: 'forbidden' });
  assert.equal(settings.calendarRangeDecision(), decision);
});

test('only an explicit desktop owner RPC changes consent in either security mode', async (t) => {
  const { deps, rpc, settings, extras, owner, change } = await fixture(t);
  assert.throws(() => extras.setCalendarRangeSync!(desktop, true), { code: 'forbidden' });
  const patch = { calendar: { rangeSync: true } };
  await assert.rejects(rpc.call('settings.update', patch, desktop), { code: 'forbidden' });
  const refused: ClientScope[] = [
    { kind: 'owner' }, { kind: 'owner', agentId: 'ag_invented' }, { kind: 'owner', person: true },
    { kind: 'owner', person: true, main: true }, { kind: 'owner', person: true, desktop: true, agentId: 'ag_invented' },
    { kind: 'device', secure: true, deviceId: 'dev_phone' }, { kind: 'peer', deviceId: 'dev_other' },
  ];
  for (const mode of ['secure', 'trust']) {
    Object.assign(deps, { security: { current: () => ({ mode }) } });
    for (const scope of refused) {
      await assert.rejects(new TestClient(rpc, scope).call('settings.update', patch), { code: 'forbidden' });
    }
    await assert.rejects(owner.call('settings.update', { calendar: { rangeSync: 'true' } }), { code: 'bad_request' });
    await assert.rejects(owner.call('settings.update', { ...patch, profile: {} }), { code: 'bad_request' });
    assert.equal(settings.calendarRangeEnabled(), false);
    await change(true);
    assert.equal(settings.calendarRangeEnabled(), true);
    await change(false);
    assert.equal(settings.calendarRangeEnabled(), false);
  }
});

test('file edits cannot opt in at startup or reload, and revocation survives a restart', async (t) => {
  const temp = tempDir('invented-calendar-');
  t.after(temp.cleanup);
  const file = path.join(temp.dir, 'settings.json');
  const edit = (name: string, rangeSync: boolean) => writeFileSync(file, JSON.stringify({ profile: { name }, calendar: { rangeSync } }));
  edit('First', true);
  const { settings, sources, deps, human, change, restart, calls, pc, time, keys } = await fixture(t, undefined, temp.dir);
  sources.repo.insert({ id: 'outlook', ownerId: HUMAN_ID, kind: 'microsoft', label: 'Invented', visible: true,
    writable: true, status: 'ok', createdAt: 1, lastSyncAt: time.now() });
  const read = t.mock.method(sources.microsoftClient, 'read', async () => ({ full: [] }));
  const put = t.mock.method(sources.microsoftClient, 'put', async () => ({ ...meeting, externalId: 'made' }));
  const direct = () => human.put(HUMAN_ID, meeting, { sourceId: 'outlook' });
  const off = async () => {
    const before = [calls.length, read.mock.callCount(), put.mock.callCount()];
    assert.equal(deps.settings.get().calendar?.rangeSync, undefined);
    assert.equal(human.view({}, past, true), false);
    await assert.rejects(direct(), { code: 'unavailable', message: /range sync is off/ });
    await settle();
    assert.deepEqual([calls.length, read.mock.callCount(), put.mock.callCount()], before);
  };
  assert.equal(settings.get().profile.name, 'First');
  await off();
  edit('Reload', true);
  settings.fromDisk();
  assert.equal(settings.get().profile.name, 'Reload');
  deps.bus.emit('settings.updated', { ...settings.get(), calendar: { rangeSync: true } });
  await off();
  await change(true);
  edit('Third', false);
  settings.fromDisk();
  assert.equal(settings.get().calendar?.rangeSync, true);
  settings.update({ profile: { name: 'Fourth' } });
  assert.doesNotMatch(readFileSync(file, 'utf8'), /rangeSync/);
  for (const other of [calendarConsent(deps.db, identity(), time, temp.dir), calendarConsent(deps.db, pc, time, 'another-company')]) {
    const off = other.bind(keys, () => {});
    assert.equal(other.enabled(), false);
    off();
  }
  restart();
  assert.equal(deps.settings.get().calendar?.rangeSync, true);
  assert.equal(human.view({}, past, true), true);
  await settle();
  assert.ok(read.mock.callCount() > 0);
  assert.equal((await direct()).externalId, 'made');
  assert.equal(put.mock.callCount(), 1);
  await change(false);
  await off();
  edit('Last', true);
  restart();
  await off();
  new KvRepo(deps.db).set(...RANGE_CONSENT, true, time.now());
  restart();
  await off();
});

test('only local owner consent enables range sync, including after adoption of older saved sync units', async (t) => {
  const { settings, deps, human, change } = await fixture(t);
  const before = syncedSettings(settings.get());
  assert.throws(() => settings.update({ calendar: { rangeSync: true } }), /calendar\.rangeSync/);
  assert.deepEqual(settingsPatch(settings.get(), { 'calendar.rangeSync': true, calendar: { rangeSync: true } }), {});
  const kv = new KvRepo(deps.db);
  kv.set('sync.settings', 'calendar', { keys: { rangeSync: true } }, 1);
  kv.set('sync.settings', 'calendar.rangeSync', { v: true }, 1);
  const kind = settingsKind(deps as RuntimeServices);
  const off = kind.listen!(() => {});
  t.after(() => { off?.(); });
  assert.equal(human.view({}, past, false), false);
  assert.equal(kind.has('calendar.rangeSync'), false);
  assert.equal(kind.has('calendar'), false);
  await kind.write('calendar', { value: { rangeSync: true } }, { at: 1 } as never, false);
  assert.equal(kv.has('sync.settings', 'calendar'), false);
  assert.equal(settings.calendarRangeEnabled(), false);
  await change(true);
  assert.deepEqual(syncedSettings(settings.get()), before);
  assert.equal(human.view({}, null, false), true);
});

test('a failed local write leaves range sync off for this process and reports the failure', async (t) => {
  const { deps, change, human } = await fixture(t, true);
  deps.db.exec('PRAGMA query_only = ON');
  await assert.rejects(change(false), { code: 'unavailable' });
  assert.equal(human.view({}, past, true), false);
  await assert.rejects(change(true), { code: 'unavailable' });
  assert.equal(human.view({}, past, true), false);
});

test('same-PC repair cannot restore consent revoked by the desktop owner after the pre-update copy', async (t) => {
  const { dir, cleanup } = tempDir('synthetic-repair-');
  t.after(cleanup);
  const file = path.join(dir, 'workforce.db');
  const live = new Db(file);
  migrate(live);
  const { settings, change, pc, time, keys, hostKey, close } = await fixture(t, true, dir, live);
  assert.equal(settings.calendarRangeEnabled(), true);
  const version = '1.0.0';
  const backup = ensurePreUpgradeBackup(live, { dataDir: dir, file, version, from: SCHEMA_VERSION });
  await change(false);
  assert.equal(new KvRepo(live).has(...RANGE_CONSENT), false);
  close();
  const service = new RepairService({
    dataDir: dir, version, journal: new BootJournal({ dataDir: dir }), problem: { code: 'schema_newer', version, at: 1 },
    host: { restart: async () => {}, openPath: async () => {} },
  });
  await service.restore(backup.id);
  const db = new Db(file);
  try {
    const restored = new CompanyKeys({ db, host: hostKey, clock: time, log: nullLogger });
    await restored.load();
    assert.equal(restored.verifiedPub(), keys.pub());
    const consent = calendarConsent(db, pc, time, dir);
    consent.bind(restored, () => {});
    assert.equal(consent.enabled(), false);
    assert.equal(new KvRepo(db).has(...RANGE_CONSENT), false);
  } finally { db.close(); }
});
