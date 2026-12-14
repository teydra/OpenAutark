// Synthetic provider requests held across revocation. No account, loopback listener or network.
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { CalendarEvent } from '../../../src/shared/model/calendar.ts';
import { CompanyKeys } from '../../../src/runtime/company/keys.ts';
import { generateEd25519, rawPublic, signEd25519 } from '../../../src/runtime/devices/keys.ts';
import { calendarConsent } from '../../../src/runtime/settings/calendar-consent.ts';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { withCaller } from '../../../src/runtime/rpc/caller.ts';
import { CalendarSourcesImpl, type SourcesDeps } from '../../../src/runtime/calendar/sources/index.ts';
import { googleGeneration } from '../../../src/runtime/calendar/sources/repo.ts';
import { SCOPE_APP_CALENDAR, SCOPE_READ } from '../../../src/runtime/calendar/sources/google.ts';
import { SecretVault } from '../../../src/runtime/secrets/service.ts';
import { FakeTimers } from '../apps/oauth-fixture.ts';
import { nullLogger } from '../fakes.ts';
import { clock, memoryDb, recordingBus } from '../store/helpers.ts';

export const meeting = { title: 'Synthetic', startAt: 10000, endAt: 20000 };
export const event = { id: 'synthetic', start: { dateTime: new Date(meeting.startAt).toISOString() }, end: { dateTime: new Date(meeting.endAt).toISOString() } };
const scope = { kind: 'owner', person: true, desktop: true } as const;

export type WriterResponse = (request: string) => Response | undefined;

export async function setup(t: TestContext, kind: 'google' | 'microsoft', defer: number | string = 1, writer?: WriterResponse) {
  const db = memoryDb();
  const { bus, of } = recordingBus();
  const time = clock();
  const timers = new FakeTimers();
  const host = {
    encrypt: async (plain: string) => Buffer.from(plain),
    decrypt: async (cipher: Uint8Array) => Buffer.from(cipher).toString(),
  };
  const secrets = new SecretVault({ db, clock: time, host });
  const saved: string[] = [];
  secrets.observe((id) => saved.push(id));
  const pauseEncryption = () => {
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const encrypt = host.encrypt;
    host.encrypt = async (plain) => {
      host.encrypt = encrypt;
      started.resolve();
      await release.promise;
      return encrypt(plain);
    };
    return { started: started.promise, release: release.resolve };
  };
  const pair = generateEd25519();
  const pc = { deviceId: 'dev_test', publicKey: rawPublic(pair.publicKey), sign: (data: Uint8Array) => signEd25519(pair.privateKey, data) };
  const keys = new CompanyKeys({ db, clock: time, log: nullLogger, host });
  const consent = calendarConsent(db, pc, time, 'synthetic');
  const settings = new SettingsStore({ bus, db, clock: time, calendarRangeDecision: consent.current });
  const changed = () => bus.emit('settings.updated', settings.get());
  const off = consent.bind(keys, changed);
  const change = (value: boolean) => {
    withCaller({ scope }, () => consent.set(scope, value));
    changed();
  };
  assert.throws(() => change(true), /verified company/);
  await keys.make();
  change(true);
  const held = Promise.withResolvers<Response>();
  const calls: string[] = [];
  const self = { user: 1, kind: 'pc', name: 'Synthetic PC', key: pc.publicKey.toString('base64url') };
  const numbers = { self: () => ({ user: 1, device: 1 }), device: () => self, devices: () => [self] };
  type LocalChange = (event: CalendarEvent | { removed: string }) => void;
  let local: LocalChange;
  const calendar = { onLocalChange(listener: LocalChange) { local = listener; return () => {}; } };
  const sources = new CalendarSourcesImpl({ db, clock: time, settings, bus, secrets, ...(writer ? { numbers, calendar } : {}) } as unknown as SourcesDeps, {
    timers, env: { WORKFORCE_MICROSOFT_CLIENT_ID: 'synthetic', WORKFORCE_GOOGLE_CLIENT_ID: 'synthetic' },
    fetch: async (url, init) => {
      if (new URL(url).hostname === 'login.microsoftonline.com') return Response.json({ access_token: 'synthetic' });
      const request = `${init.method} ${new URL(url).pathname}`;
      const hold = calls.length + 1 === defer || (request === defer && !calls.includes(request));
      calls.push(request);
      if (hold) return held.promise;
      return writer?.(request) ?? Response.json(kind === 'google' ? { items: [], nextSyncToken: 'synthetic' } : event);
    },
  });
  t.after(() => { sources.stop(); off(); db.close(); });
  const secret = await secrets.save({ label: 'Synthetic', kind: 'token', value: 'synthetic' });
  sources.repo.insert({ id: kind, kind, ownerId: HUMAN_ID, label: kind, secretId: secret.id, writable: true, visible: true, status: 'ok', createdAt: 1 });
  if (kind === 'google') {
    const generation = googleGeneration(HUMAN_ID, kind)!;
    sources.repo.setState(kind, { account: kind, generation, scopes: writer ? [SCOPE_READ, SCOPE_APP_CALENDAR] : [SCOPE_READ] }, time.now());
    sources.googleClient.tokens.hold(generation, 'synthetic', time.now() + 3_600_000);
  }
  sources.start();
  const unchanged = () => {
    assert.equal(sources.repo.get(kind)?.lastSyncAt, undefined);
    assert.equal(sources.repo.get(kind)?.syncToken, undefined);
    assert.equal(sources.repo.state(kind).horizon, undefined);
    assert.equal(sources.repo.get(kind)?.status, 'ok');
    assert.deepEqual(sources.rows.calendar.bySource(kind), []);
    assert.deepEqual(of('calendar.upserted'), []);
  };
  return { db, keys, settings, pc, time, sources, human: sources.human, change, calls, held, unchanged, secrets, saved, pauseEncryption, of,
    local: (row: Parameters<LocalChange>[0]) => local(row) };
}
