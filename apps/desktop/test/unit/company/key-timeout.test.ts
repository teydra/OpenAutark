// 5.1.7 (04.12.2026): under memory pressure the keychain answered the company key's decrypt after the 15 s deadline.
// The old load counted that as "not readable", and the next ensureKey made a new key – a new Company ID for every
// device and every code handed out (five times on one day). Now: a stored key is never replaced by a new one, a
// timeout is asked again with longer deadlines (LOAD_RETRY_MS) instead of being taken for an unreadable key, and
// remote.qr and pairing load the stored key again when the keychain answers later.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { CompanyKeys } from '../../../src/runtime/company/keys.ts';
import { CompanyState } from '../../../src/runtime/company/state.ts';
import type { Numbers } from '../../../src/runtime/numbers/types.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { register } from '../../../src/runtime/rpc/handlers/remote.ts';
import { codeLink } from '../../../src/shared/company/index.ts';
import type { Host } from '../../../src/runtime/host.ts';
import type { Logger } from '../../../src/runtime/contracts.ts';
import { ManualClock, fakeHost, memoryDb, silentLog } from '../devices/fakes.ts';
import { acceptOn, World, settle } from './rig.ts';

/** The longer deadlines after a first timeout (keys.ts LOAD_RETRY_MS). */
const LOAD_RETRY_MS = [60_000, 180_000];

/** A keychain that does not answer in time for the first `timeouts` asks (as Electron's host bridge rejects then), then opens. */
function slowKeychain(timeouts: number): { host: Pick<Host, 'encrypt' | 'decrypt'>; asked: Array<number | undefined> } {
  const base = fakeHost();
  const asked: Array<number | undefined> = [];
  let left = timeouts;
  return {
    asked,
    host: {
      encrypt: (plain) => base.encrypt(plain),
      decrypt: async (cipher, options?: { deadlineMs?: number }) => {
        asked.push(options?.deadlineMs);
        if (left-- > 0) throw new WorkforceError('timeout', 'The app did not answer (decrypt).');
        return base.decrypt(cipher);
      },
    },
  };
}

function recordingLog(): { log: Logger; lines: string[] } {
  const lines: string[] = [];
  const at = (level: string) => (message: string) => { lines.push(`${level} ${message}`); };
  return { lines, log: { ...silentLog, debug: at('debug'), info: at('info'), warn: at('warn'), error: at('error') } as Logger };
}

const storedPub = (db: ReturnType<typeof memoryDb>) => new KvRepo(db).get<{ pub: string }>('company', 'key')?.pub;

test('5.1.7 bootstrap preserves a company key row even when its value is unusable', async () => {
  const db = memoryDb();
  const kv = new KvRepo(db);
  const existing = { pub: '', cipher: '', gen: 0 };
  kv.set('company', 'key', existing, 1);
  const dev = await new World().add('Alpha', 'http://10.0.0.1:47812', { db });
  assert.equal(dev.company.keys.has(), false);
  assert.deepEqual(kv.get('company', 'key'), existing);
});

test('5.1.7 bootstrap never overwrites a key that arrived while its encryption was pending', async () => {
  const db = memoryDb();
  const host = fakeHost();
  let started!: () => void;
  let finish!: () => void;
  const entered = new Promise<void>((resolve) => { started = resolve; });
  const pending = new Promise<void>((resolve) => { finish = resolve; });
  const start = new World().add('Alpha', 'http://10.0.0.1:47812', {
    db,
    companyHost: { decrypt: host.decrypt, encrypt: async (plain) => { started(); await pending; return host.encrypt(plain); } },
  });
  await entered;
  const arriving = new CompanyKeys({ db, host, clock: new ManualClock(), log: silentLog });
  const peer = await arriving.make(0);
  finish();
  const dev = await start;
  assert.equal(storedPub(db), peer.pub);
  assert.equal(await dev.company.keys.ready(), true);
  assert.equal(dev.company.keys.pub(), peer.pub);
});

test('5.1.7 ensureKey: a restart whose first decrypt times out keeps the stored key – no new key, the same Company ID', async () => {
  const first = await new World().add('Alpha', 'http://10.0.0.1:47812');
  const before = first.company.ids().companyId!;
  const pub = storedPub(first.db);
  assert.match(before, /^\d{9}$/);
  first.company.stop();

  const slow = slowKeychain(1);
  const again = await new World().add('Alpha', 'http://10.0.0.1:47812', { db: first.db, companyHost: slow.host });
  await settle(20);
  assert.equal(storedPub(again.db), pub, 'the stored key is not replaced');
  assert.equal(again.company.ids().companyId, before, 'the Company ID stays');
  assert.equal(again.company.keys.gen(), 0);
  assert.deepEqual(slow.asked, [undefined, LOAD_RETRY_MS[0]], 'the timeout was asked again with the longer deadline');
});

test('5.1.7 ensureKey: while every ask times out, a CEO device with a stored key still makes no key', async () => {
  const first = await new World().add('Alpha', 'http://10.0.0.1:47812');
  const before = first.company.ids().companyId!;
  const pub = storedPub(first.db);
  first.company.stop();

  const again = await new World().add('Alpha', 'http://10.0.0.1:47812', { db: first.db, companyHost: slowKeychain(Infinity).host });
  await settle(20);
  assert.equal(again.company.keys.has(), false);
  assert.equal(storedPub(again.db), pub, 'the stored key is not replaced');
  assert.equal(again.company.keys.storedCompanyId(), before, 'the stored key still names the Company ID');
  again.bus.emit('settings.updated', {} as never);
  await settle(20);
  assert.equal(storedPub(again.db), pub, 'not after a settings change either');
});

test('5.1.7 load: a timeout is no unreadable key – asked again with each longer deadline; a key that does not open is asked once', async () => {
  const db = memoryDb();
  const clock = new ManualClock();
  const made = new CompanyKeys({ db, host: fakeHost(), clock, log: silentLog });
  await made.make(0);
  const id = made.companyId();

  const timeouts = slowKeychain(Infinity);
  const slow = recordingLog();
  const waiting = new CompanyKeys({ db, host: timeouts.host, clock, log: slow.log });
  await waiting.load();
  assert.equal(await waiting.ready(), false);
  assert.deepEqual(timeouts.asked, [undefined, ...LOAD_RETRY_MS], 'the default deadline, then each longer one');
  assert.ok(slow.lines.some((line) => line.startsWith('warn company key load timed out')), slow.lines.join('\n'));
  assert.ok(!slow.lines.some((line) => line.includes('not readable')), 'a timeout is not logged as an unreadable key');
  assert.equal(waiting.storedCompanyId(), id);

  const asked: number[] = [];
  const foreign = recordingLog();
  const unreadable = new CompanyKeys({
    db, clock, log: foreign.log,
    host: { encrypt: fakeHost().encrypt, decrypt: async () => { asked.push(1); throw new Error('Error while decrypting the ciphertext provided to safeStorage.decryptString.'); } },
  });
  await unreadable.load();
  await settle(4);
  assert.deepEqual(asked, [1], 'a key that does not open is not asked again by itself');
  assert.ok(foreign.lines.some((line) => line.startsWith('warn company key not readable here')), foreign.lines.join('\n'));

  const late = slowKeychain(1);
  const loaded = recordingLog();
  const later = new CompanyKeys({ db, host: late.host, clock, log: loaded.log });
  await later.load();
  assert.equal(await later.ready(), true);
  assert.equal(later.companyId(), id);
  assert.ok(loaded.lines.includes('info company key loaded'), loaded.lines.join('\n'));
});

test('5.1.7 take: while the stored key is not loaded, a losing key from a linked device does not replace it; my own key is held', async () => {
  const db = memoryDb();
  const clock = new ManualClock();
  const made = new CompanyKeys({ db, host: fakeHost(), clock, log: silentLog });
  const mine = await made.make(3);
  const other = new CompanyKeys({ db: memoryDb(), host: fakeHost(), clock, log: silentLog });
  const losing = await other.make(0);

  const waiting = new CompanyKeys({ db, host: slowKeychain(Infinity).host, clock, log: silentLog });
  await waiting.load();
  assert.equal(await waiting.take(losing), false, 'a lower generation does not win over the stored key');
  assert.equal(storedPub(db), mine.pub);
  assert.equal(await waiting.take(mine), true, 'my own key handed back is held');
  assert.equal(waiting.pub(), mine.pub);
  assert.equal(waiting.gen(), 3);
});

test('5.1.7 remote.qr: loads the stored key again when the keychain answers after the start gave up', async () => {
  const first = await new World().add('Alpha', 'http://10.0.0.1:47812');
  const before = first.company.ids().companyId!;
  first.company.stop();

  const again = await new World().add('Alpha', 'http://10.0.0.1:47812', { db: first.db, companyHost: slowKeychain(1 + LOAD_RETRY_MS.length).host });
  await settle(20);
  assert.equal(again.company.keys.has(), false, 'the start and its retries timed out');

  const handlers = new Map<string, (params: unknown, ctx: unknown) => Promise<unknown>>();
  register({ add: (name: string, _meta: unknown, fn: (params: unknown, ctx: unknown) => Promise<unknown>) => { handlers.set(name, fn); } } as never);
  const answer = await handlers.get('remote.qr')!({}, { extras: { remote: again.remote, company: again.company, pwa: { qr: async (text: string) => `qr:${text}` } } }) as { companyId?: { code: string; url: string; qrDataUrl: string } };
  assert.equal(answer.companyId?.code, before, 'the QR shows the Company ID that was stored');
  assert.equal(answer.companyId?.url, codeLink(before, again.company.keys.pub()), 'its link names the company\'s key');
  assert.equal(answer.companyId?.qrDataUrl, `qr:${answer.companyId?.url}`);
  assert.equal(again.company.keys.has(), true);
});

test('5.1.7 pairing: a search for the Company ID loads the stored key again on a device whose start gave up; the next search pairs', async () => {
  const first = await new World().add('Alpha', 'http://10.0.0.1:47812');
  const before = first.company.ids().companyId!;
  first.company.stop();

  const world = new World();
  const a = await world.add('Alpha', 'http://10.0.0.1:47812', { db: first.db, companyHost: slowKeychain(1 + LOAD_RETRY_MS.length).host });
  await settle(20);
  assert.equal(a.company.keys.has(), false, 'the start and its retries timed out');
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false });
  await assert.rejects(() => world.ask(b, before, 'Bea'), /No device with this code is online/, 'the probe that found no certificate yet');
  await settle(20);
  assert.equal(a.company.keys.has(), true, 'that probe loaded the stored key again');
  b.remote.cancel();
  await world.ask(b, before, 'Bea');
  const row = a.remote.state().incoming[0];
  assert.ok(row, 'the request shows on the device that had to load its key again');
  acceptOn(a, row.id);
  await settle(20);
  assert.equal(b.remote.state().outgoing?.status, 'accepted');
  assert.equal(b.company.ids().companyId, before, 'the new device holds the stored company key');
  assert.equal(a.company.ids().companyId, before);
});

for (const kind of ['employee', 'ceo'] as const) {
  test(`5.1.7 state: never forwards member input (link ${kind}) to key storage while the stored key is unloaded`, async (t) => {
    const db = memoryDb();
    const deps = { db, host: fakeHost(), clock: new ManualClock(), log: silentLog };
    await new CompanyKeys(deps).make(0);
    const keys = new CompanyKeys(deps);
    assert.equal(keys.hasStoredRow(), true);
    assert.equal(keys.has(), false);

    const persist = t.mock.method(keys, 'take', async () => false);
    const numbers = {
      deviceByKey: (key: string) => key === 'member' ? { key, user: 2 } : undefined,
      user: () => ({ n: 2, role: 'member', status: 'active' }),
    } as unknown as Numbers;
    const state = new CompanyState({
      db, keys, log: silentLog, numbers: () => numbers,
      selfKey: 'self', removeHere: () => {}, linkKind: () => kind,
    });

    assert.equal((await state.receive({ key: {} }, 'member')).key, false);
    assert.equal(persist.mock.callCount(), 0, 'authorization must reject before calling key storage');
  });
}
