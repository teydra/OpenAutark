// A real Company ID from a new folder, on two successive sockets at the loopback meeting server.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { CompanyKeys, companyIdOfKey, markNewCompany } from '../../../src/runtime/company/keys.ts';
import { DeviceIdentity } from '../../../src/runtime/devices/identity.ts';
import { b64url, fingerprintOf } from '../../../src/runtime/devices/keys.ts';
import { RelayClient } from '../../../src/runtime/devices/rendezvous/relay-client.ts';
import { systemClock } from '../../../src/runtime/system/clock.ts';
import { realTimers } from '../../../src/runtime/flow/timers.ts';
import { GRANT_PART, DELIVERY_MAX_MS, DELIVERY_GRACE_MS } from '../../../src/runtime/remote/request-limits.ts';
import { GRANT_MAX, certText } from '../../../src/shared/company/index.ts';
import { fakeHost, memoryDb, silentLog } from '../devices/fakes.ts';
import { startRelay, until } from './rig.ts';

const noop = () => {};
const events = { changed: noop, presence: noop, incoming: noop, pair: async () => ({}) };

async function registration(t: TestContext, pair = async (_from: string, _body: unknown): Promise<unknown> => ({})) {
  let at = Date.now();
  const now = () => at;
  // Advance both ends through the discovery rests; wire and ICE deadlines stay real.
  const timers = {
    ...realTimers,
    set: (fn: () => void, ms: number) => ms > 0 && ms % 20_100 === 0
      ? setTimeout(() => { at += ms; fn(); }, 0)
      : realTimers.set(fn, ms),
  };
  const db = memoryDb(), other = memoryDb();
  const deps = { db, host: fakeHost(), clock: systemClock, log: silentLog };
  const identity = await DeviceIdentity.load(deps);
  const keys = new CompanyKeys(deps);
  markNewCompany(db);
  assert.equal(await keys.makeInitial(), true);
  const company = keys.pub()!;
  const number = companyIdOfKey(company, true), legacy = companyIdOfKey(company);
  const body = { company, device: 1, user: 1, key: b64url(identity.publicKey) };
  const cert = { ...body, sig: keys.sign(certText(body)) };
  const records = new Map<string, string>();
  const server = await startRelay(0, { now, numbers: {
    create: async (id: string, long: string) => {
      if (records.has(id)) return false;
      records.set(id, long);
      return true;
    },
    get: async (id: string) => records.has(id) ? { long: records.get(id), state: 'taken' } : undefined,
    setUp: async () => {},
  } });
  const common = { log: silentLog, now, timers, events: { ...events, pair }, stun: () => [] };
  const caller = new RelayClient({ ...common, socket: (url) => new WebSocket(url), identity: await DeviceIdentity.load({ ...deps, db: other }) });
  const frames: string[] = [];
  let proceed = Promise.withResolvers<void>();
  const owner = new RelayClient({
    ...common, identity,
    companyNumber: (ask) => keys.reserve(async (op, claim) => {
      if (op === 'have') {
        frames.push('waiting');
        await proceed.promise;
      }
      return ask(op, claim);
    }),
    socket: (url) => {
      const ws = new WebSocket(url);
      const send = ws.send.bind(ws);
      ws.send = ((data: string) => {
        const frame = JSON.parse(data);
        if (frame.t === 'company') frames.push(frame.op);
        if (frame.t === 'hello' || frame.t === 'update') frames.push(frame.t + ':' + frame.findable);
        send(data);
      }) as WebSocket['send'];
      return ws;
    },
  });
  t.after(async () => { owner.stop(); caller.stop(); proceed.resolve(); await server.close(); db.close(); other.close(); });
  owner.setPeers([], true, undefined, { cert, shifted: true, users: [1], removed: [] });
  caller.configure(server.url);
  await until(() => caller.state().status, (s) => s === 'connected', 'caller registered');

  return { caller, owner, server, frames, number, legacy, company, identity, keys, records, body, cert, now,
    proceed: () => proceed.resolve(), reset: () => { proceed = Promise.withResolvers<void>(); } };
}

test('a reserved company is hidden until have on every connection and never advertises its legacy ID', { timeout: 20_000 }, async (t) => {
  const { caller, owner, server, frames, number, legacy, company, identity, keys, records, body, cert, proceed, reset } = await registration(t);
  for (const first of [true, false]) {
    frames.length = 0;
    reset();
    owner.configure(server.url);
    await until(() => frames, (list) => list.includes('waiting'), 'ready to bind');
    const before = first ? ['hello:false', 'take', 'waiting'] : ['hello:false', 'waiting'];
    assert.deepEqual(frames, before);
    assert.deepEqual([...records], [[number, fingerprintOf(Buffer.from(company, 'base64url'))]]);
    assert.equal(keys.companyId(), first ? undefined : number);
    assert.deepEqual(await caller.find(number), []);
    assert.deepEqual(await caller.find(legacy), []);

    proceed();
    await until(() => frames, (list) => list.includes('update:true'), 'discovery enabled');
    assert.deepEqual(frames, [...before, 'have', 'update:true']);
    assert.equal(keys.storedCompanyId(), number);
    await owner.find(legacy); // round trip after the update on this same socket
    assert.deepEqual(await caller.find(legacy), []);
    const found = await caller.find(number, undefined, first ? undefined : { company, fp: identity.fingerprint });
    assert.equal(found.length, 1);
    assert.equal(found[0].fp, identity.fingerprint);
    assert.deepEqual(found[0].cert, cert);
    assert.deepEqual(await caller.find(number, undefined, { company: body.key }), [], 'wrong company pin');

    owner.configure(undefined);
    await until(() => server.stats().devices, (count) => count === 1, 'only caller left');
    assert.deepEqual(await caller.find(number), []);
  }
});

test('reserved ID: a maximum grant, retries and Cancel through real single-use introductions at default quotas', { timeout: 60_000 }, async (t) => {
  const piece = 'x'.repeat(GRANT_PART);
  const { caller, owner, server, frames, number, now, proceed } = await registration(t, async (_from, value) => {
    const { kind, part } = (value as { body: { kind: string; part?: number } }).body;
    return part === undefined ? { kind } : { status: 'part', part, grant: piece };
  });
  proceed();
  owner.configure(server.url);
  await until(() => frames, (list) => list.includes('update:true'), 'discovery enabled');
  await owner.find('811926419'); // round trip after enabling discovery
  const [{ fp, box }] = await caller.find(number);
  const post = (kind: string, index?: number, signal?: AbortSignal) =>
    caller.request(fp, box, { op: 'pair', body: { kind, part: index } }, { timeoutMs: 15_000, signal });
  for (const kind of ['wellKnown', 'remote1', 'remote2', 'remoteName', 'remote3', 'remote3', 'remote3'])
    assert.deepEqual(await post(kind), { kind });
  const start = now();
  const stop = new AbortController();
  const waiting = post('remote3', 0, stop.signal);
  stop.abort();
  await assert.rejects(waiting, { code: 'cancelled' });
  assert.equal(now(), start, 'no discovery sleep after leaving');
  assert.deepEqual(await post('remoteCancel'), { kind: 'remoteCancel' });
  assert.equal(now(), start, 'one search kept for Cancel');

  // A second attempt shares the first attempt's quota.
  for (const kind of ['wellKnown', 'remote1', 'remote2', 'remoteName', 'remote3'])
    assert.deepEqual(await post(kind), { kind });
  let previous = now();
  for (let index = 0; index < Math.ceil(GRANT_MAX / GRANT_PART); index++) {
    assert.deepEqual(await post('remote3', index), { status: 'part', part: index, grant: piece });
    assert.ok(now() - previous < DELIVERY_GRACE_MS, 'received before the grant could expire');
    previous = now();
    if (index === 12) assert.deepEqual(await post('remote3', index), { status: 'part', part: index, grant: piece }, 'retry the same part');
  }
  assert.ok(now() - start > 60_000 && now() - start < DELIVERY_MAX_MS);
});
