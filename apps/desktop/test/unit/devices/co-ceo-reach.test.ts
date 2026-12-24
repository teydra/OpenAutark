// What came to main while another CEO's PC got a link of its own ('coceo', devices/mesh-methods.ts), over the real mesh: that PC
// asks an agent of the company for its next model, asks to be removed and gets its login for a meeting; what an agent read
// (the Context view) stays with the PCs of the person it worked for. A phone of the one CEO is never a leg of the other's.
// Owns: these assertions. Never: what those ways do with a request (their own tests), or the older ones (co-ceo-pc.test.ts).

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { ROUTE_METHOD, startRouteAnswers } from '../../../src/runtime/agents/route-ask.ts';
import { phoneKey, phoneLegs } from '../../../src/runtime/calls/phone-legs.ts';
import { stopMeetingRelay, wireMeetingRelay } from '../../../src/runtime/calls/relay/relay-wiring.ts';
import { REMOVE_ME_METHOD, RemoveSelf } from '../../../src/runtime/company/remove-self.ts';
import { CONTEXT_METHOD, startContextAnswers } from '../../../src/runtime/context/context-ask.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { createNumbers } from '../../../src/runtime/numbers/index.ts';
import type { DeviceEntry, UserEntry } from '../../../src/runtime/numbers/types.ts';
import type { CallJoin, CallRecord } from '../../../src/shared/model/call.ts';
import { agent, harness } from '../chat/harness.ts';
import { silentLog } from './fakes.ts';
import { idOf, linkedPair, settle } from './mesh-nodes.ts';
import { record } from './sync-net.ts';

const [STAN, LENA] = [1, 2];
const users: UserEntry[] = ([[STAN, 'human'], [LENA, 'per_lena']] as const).map(([n, ref]) => ({ n, kind: 'human', name: ref, role: 'ceo', ref, status: 'active', addedAt: n }));
const pc = (n: number, user: number, ref: string, key: string): DeviceEntry => ({ n, user, kind: 'pc', name: ref, key, commOnly: false, addedAt: 100 + n, ref });
const refused = (error: unknown) => (error as { code?: string }).code === 'forbidden' && /belongs to another CEO/.test((error as Error).message);

/** Stan's PC `a` with an agent on it, linked with a PC whose row names `owner`. */
async function linked(t: TestContext, owner: number) {
  const { low: a, high: b } = await linkedPair();
  const [self, other] = [a.mesh.self(), a.mesh.list().find((one) => one.id === idOf(b))!] as unknown as Array<{ id: string; publicKey: string }>;
  const numbers = createNumbers({ db: a.db, clock: a.clock, bus: a.bus, stampIds: true });
  const theirs = pc(2, owner, other!.id, other!.publicKey);
  numbers.join({ users, devices: [pc(1, STAN, self!.id, self!.publicKey), theirs] }, { user: STAN, device: 1 });
  a.db.run('UPDATE devices SET user_n = ? WHERE id = ?', [owner, other!.id]);
  const removed: string[] = [];
  const s = {
    db: a.db, clock: a.clock, bus: a.bus, log: silentLog, numbers, devices: a.mesh,
    org: { get: (id: string) => (id === 'ag_ava' ? agent('ag_ava', 'Ava') : undefined) },
    modes: { get: () => ({}) }, router: { route: async () => ({ modelId: 'claude-opus-5-6', reason: 'Its own model' }) },
  } as never;
  startRouteAnswers(s, a.mesh);
  startContextAnswers(s, a.mesh);
  new RemoveSelf({ s, company: { selfKey: self!.publicKey, remove: (key: string) => { removed.push(key); } } as never, mesh: a.mesh });
  wireMeetingRelay(s, { log: { onEnd: () => () => undefined } as never, rings: {} as never });
  t.after(() => stopMeetingRelay(s));
  return {
    removed, key: other!.publicKey, give: (to: number) => numbers.put({ list: 'devices', entry: { ...theirs, user: to } }),
    ask: (method: string, params: unknown = {}) => b.mesh.call(idOf(a), method, params),
  };
}

test('another CEO\'s PC asks an agent that works here for its next model, as the person\'s own PC does', async (t) => {
  for (const owner of [LENA, STAN]) {
    const { ask } = await linked(t, owner);
    assert.deepEqual(await ask(ROUTE_METHOD, { agentId: 'ag_ava' }), { route: { modelId: 'claude-opus-5-6', reason: 'Its own model' } }, String(owner));
  }
});

test('what an agent read goes to the PCs of the person it worked for, and to them as soon as the PC is theirs', async (t) => {
  const { ask, give } = await linked(t, LENA);
  await assert.rejects(ask(CONTEXT_METHOD, { id: 'ag_ava' }), refused);
  give(STAN);
  await ask(CONTEXT_METHOD, { id: 'ag_ava' });
});

test('another CEO\'s PC can have itself removed here', async (t) => {
  const { ask, removed, key } = await linked(t, LENA);
  assert.deepEqual(await ask(REMOVE_ME_METHOD), { ok: true });
  assert.deepEqual(removed, [], 'the answer is out first');
  for (let i = 0; i < 100 && !removed.length; i++) await new Promise((resolve) => setTimeout(resolve, 10));
  await settle();
  assert.deepEqual(removed, [key]);
});

test('another CEO\'s PC reaches the meeting relay, for its own devices only', async (t) => {
  const { ask } = await linked(t, LENA);
  await assert.rejects(ask('calls.relay', { op: 'login', conversationId: 'c1', callId: 'v1', leg: 'dev_someone/device:pc' }), /for its own devices only/);
});

test('one key on the PCs of two CEOs is two phones: the hang-up of the one takes no leg of the other', () => {
  const h = harness();
  const repo = new DevicesRepo(h.db);
  repo.upsert(record('stan_pc', { self: true }));
  for (const id of ['stan_two', 'lena_pc']) repo.upsert(record(id));
  h.services.numbers = createNumbers({ db: h.db, clock: h.clock, bus: h.bus, stampIds: true });
  h.services.numbers.join({ users, devices: [pc(1, STAN, 'stan_pc', 'key_stan_pc'), pc(2, STAN, 'stan_two', 'key_stan_two'), pc(3, LENA, 'lena_pc', 'key_lena_pc')] }, { user: STAN, device: 1 });
  for (const [id, user] of [['stan_two', STAN], ['lena_pc', LENA]] as const) h.db.run('UPDATE devices SET user_n = ? WHERE id = ?', [user, id]);
  const leg = (at: string, personId?: string): CallJoin => ({ participant: 'device:dev_phone', name: 'Phone', pc: at, ...(personId ? { personId } : {}) });
  const call = { id: 'v1', ...leg('stan_pc'), startedAt: 1, lines: [], joined: [leg('stan_two'), leg('lena_pc', 'user:2')] } as CallRecord;
  assert.deepEqual(phoneLegs(h.services, call, leg('stan_pc')).map((one) => one.pc), ['stan_pc', 'stan_two']);
  assert.deepEqual(phoneLegs(h.services, call, leg('lena_pc', 'user:2')).map((one) => one.pc), ['lena_pc']);
  assert.deepEqual(['stan_two', 'lena_pc'].map((at) => phoneKey(h.services, leg(at))), ['dev_phone', undefined]);
});