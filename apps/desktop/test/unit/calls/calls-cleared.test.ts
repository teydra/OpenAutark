// Calls the person took out of the Calls page's list (1.1.33; src/runtime/calls/cleared.ts, rpc calls.clear/calls.recent):
//   one chat's calls leave the list and the chat keeps them; a new call brings the entry back with that one only;
//   all of them leave, but not a call that runs or rings, nor later on when it is over;
//   a missed call taken out is no longer in the tab's red number;
//   what was taken out does not count against the list's length; a request without a chat never empties the list, and only
//   the person's own devices may do it.
// Owns: these assertions. Never: the sync between the person's PCs (devices/sync-calls-cleared.test.ts), the page.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID, SYSTEM_ID } from '../../../src/shared/ids.ts';
import { callState, type CallRecord } from '../../../src/shared/model/call.ts';
import type { RecentCall } from '../../../src/shared/model/call-live.ts';
import { clearCalls, listedCallIds } from '../../../src/runtime/calls/cleared.ts';
import { missedCount } from '../../../src/ui/calls/calls-list-model.ts';
import { register as callsRing } from '../../../src/runtime/rpc/handlers/calls-ring.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { agent } from '../chat/harness.ts';
import { OWNER, TestClient, rpcFixture, s1Table } from '../rpc/s1-helpers.ts';

function setup(t: { after(fn: () => void): void }) {
  const table = s1Table();
  callsRing(table);
  const f = rpcFixture({ table });
  t.after(f.cleanup);
  for (const name of ['Ava', 'Ben', 'Mia']) f.org.add(agent(`ag_${name.toLowerCase()}`, name));
  const chat = (id: string) => f.chats.create({ agentIds: [id], createdBy: HUMAN_ID }).id;
  let n = 0;
  /** A call's row as calls/call-log.ts writes it, a minute after the last; over by default. */
  const called = (conversationId: string, record: Partial<CallRecord> = {}): string => {
    f.clock.advance(60_000);
    const now = f.clock.now();
    const call: CallRecord = { id: `call_${++n}`, participant: 'device:pc', name: 'PC', startedAt: now, endedAt: now + 21_000, lines: [], ...record };
    const text = 'Call from PC';
    return f.chats.send({ conversationId, body: text, kind: 'status', silent: true, authorId: SYSTEM_ID, authorKind: 'system', mentions: [], meta: { status: { type: 'note', text }, call } }).id;
  };
  const owner = new TestClient(f.server, OWNER);
  const list = async (limit = 100) => (await owner.call<{ calls: RecentCall[] }>('calls.recent', { limit })).calls.map((call) => call.itemId);
  return { ...f, chat, called, owner, list };
}

test('one chat\'s calls leave the list, the chat keeps them, and a new call comes back alone', async (t) => {
  const f = setup(t);
  const [ava, ben] = [f.chat('ag_ava'), f.chat('ag_ben')];
  const first = f.called(ava);
  const other = f.called(ben);
  const second = f.called(ava);
  assert.deepEqual(await f.list(), [second, other, first]);
  let told = 0;
  f.bus.on('calls.cleared', () => { told++; });
  assert.deepEqual(await f.owner.call('calls.clear', { conversationId: ava }), { ok: true });
  assert.deepEqual(await f.list(), [other]);
  assert.equal(told, 1, 'every window of the person hears it');
  assert.deepEqual(f.chats.messages(ava).map((message) => message.id), [first, second], 'the chat still shows both calls');
  await f.owner.call('calls.clear', { conversationId: ava });
  assert.equal(told, 1, 'nothing left to take out, so nothing changed');
  const third = f.called(ava);
  assert.deepEqual(await f.list(), [third, other], 'only the new call counts');
});

test('taking all out leaves the calls that run or ring, also once they are over', async (t) => {
  const f = setup(t);
  const [ava, ben, mia] = [f.chat('ag_ava'), f.chat('ag_ben'), f.chat('ag_mia')];
  f.called(ava);
  const running = f.called(ava, { endedAt: undefined });
  f.called(ben);
  const ringing = f.called(mia, { endedAt: undefined, ring: { by: 'ag_mia', why: 'the build', until: f.clock.now() + 3_600_000 } });
  await f.owner.call('calls.clear', { all: true });
  assert.deepEqual(await f.list(), [ringing, running], 'the call before the running one is gone, the running one is not');
  f.db.run(`UPDATE messages SET meta = json_set(meta, '$.call.endedAt', ?) WHERE id = ?`, [f.clock.now(), running]);
  f.clock.advance(7_200_000); // the ring ran out
  assert.deepEqual(await f.list(), [ringing, running], 'a call that was not over when the list was emptied is still listed');
  await f.owner.call('calls.clear', { all: true });
  assert.deepEqual(await f.list(), []);
});

test('a missed call that was taken out leaves the tab\'s red number', async (t) => {
  const f = setup(t);
  const [ava, ben] = [f.chat('ag_ava'), f.chat('ag_ben')];
  for (const chat of [ava, ben]) f.called(chat, { ring: { by: 'ag_ava', why: 'the build', until: f.clock.now() + 1 } });
  const missed = async () => missedCount((await f.owner.call<{ calls: RecentCall[] }>('calls.recent', { limit: 100 })).calls, 0, f.clock.now());
  assert.equal(await missed(), 2);
  await f.owner.call('calls.clear', { conversationId: ava });
  assert.equal(await missed(), 1);
  await f.owner.call('calls.clear', { all: true });
  assert.equal(await missed(), 0);
});
test('what was taken out does not count against the list\'s length', async (t) => {
  const f = setup(t);
  const [ava, ben] = [f.chat('ag_ava'), f.chat('ag_ben')];
  const older = [f.called(ben), f.called(ben)];
  for (let i = 0; i < 5; i++) f.called(ava);
  await f.owner.call('calls.clear', { conversationId: ava });
  assert.deepEqual(await f.list(3), [older[1], older[0]]);
});

test('the list knows a running or ringing call by the same rule as callState', (t) => {
  const f = setup(t);
  const now = 5_000_000_000_000; // later than every row below
  const rings: Array<CallRecord['ring']> = [undefined];
  for (const until of [now - 5, now, now + 1]) for (const answeredAt of [undefined, now - 9]) for (const declined of [undefined, { at: now - 8, name: 'PC' }]) {
    rings.push({ by: 'ag_ava', why: 'x', until, ...(answeredAt ? { answeredAt } : {}), ...(declined ? { declined } : {}) });
  }
  const chat = f.chat('ag_ava');
  const live = new Map<string, boolean>();
  for (const ring of rings) for (const endedAt of [undefined, now - 1]) {
    const facts = { ...(ring ? { ring } : {}), ...(endedAt ? { endedAt } : {}) };
    live.set(f.called(chat, { endedAt: undefined, ...facts }), ['running', 'ringing'].includes(callState(facts, now)));
  }
  assert.ok([...live.values()].includes(true) && [...live.values()].includes(false));
  new KvRepo(f.db).set('calls-cleared', 'list', { [chat]: now }, 0); // all of them taken out: only the live rule keeps a row
  const listed = new Set(listedCallIds({ db: f.db, clock: { ...f.clock, now: () => now } }, 100));
  for (const [id, wanted] of live) assert.equal(listed.has(id), wanted, JSON.stringify(f.chats.message(id)!.meta.call));
});

test('only the person\'s own devices, and never the whole list by mistake', async (t) => {
  const f = setup(t);
  const ava = f.chat('ag_ava');
  const call = f.called(ava);
  for (const params of [{}, { all: false }, { conversationId: null }, { conversationId: ava, all: true }]) {
    await assert.rejects(f.owner.call('calls.clear', params), /one chat, or all/, JSON.stringify(params));
  }
  await assert.rejects(new TestClient(f.server, { kind: 'owner' }).call('calls.clear', { all: true }), 'the runtime\'s own token names no person');
  clearCalls(f.services, 'ch_nowhere');
  assert.deepEqual(await f.list(), [call]);
});
