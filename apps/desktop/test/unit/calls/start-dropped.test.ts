// 7.1.13: a phone's call starts on PC A, the link breaks before the answer, and the page is on PC B when it gives the start up.
// A took the call and still has the phone's leg, its channel is back within the grace: B tells A, and the phone is out there too.
// Nobody hung up, so other devices stay in, a Join the phone made since stays in, and a call that others hold goes on.
// Owns: these assertions only; the two PCs and the phone are two-pcs.ts.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { callNotes, deviceNote } from '../../../src/runtime/calls/call-row.ts';
import { tellAgain } from '../../../src/runtime/devices/sync/came-again.ts';
import type { Message } from '../../../src/shared/model/chat.ts';
import { PHONE, settle, world, type Pc } from './two-pcs.ts';

const WINDOW = { key: 'pc', name: 'PC', personId: 'user:1' }; // the owner's window, as rpc/handlers/calls.ts callDevice names it
const ON_A = `dev_a/device:${PHONE}`;

async function stage(t: { after(fn: () => void): void }, room = false) {
  const w = await world({ room });
  t.after(w.stop);
  const ask = async (method: string, params: object) => { const got = await w.phone.call(method, params); await settle(); return got; };
  return {
    ...w,
    start: async (over: { callId?: string; stay?: string } = {}): Promise<string> => (await ask('calls.start', { conversationId: w.chat.id, ...over })).callId,
    /** The page gives its start up, as lost-pc.ts leaveCall says it. */
    drop: (callId: string, stay?: string) => ask('calls.end', { callId, dropped: true, ...(stay ? { stay } : {}) }),
    window: async (on: Pc, callId: string) => { on.log.joinDevice(w.chat.id, callId, WINDOW); await settle(); },
    /** The link to A breaks for 5 s: the page is on B, and A keeps the phone's leg. */
    toB: async () => { await w.phone.break(w.a); await w.time.to(w.time.now / 1000 + 5); await w.phone.open(w.a); assert.equal(w.phone.page, w.b); },
    /** Who is in on both PCs, now and when every grace is over. */
    after: async (callId: string) => {
      const both = () => { assert.deepEqual([w.running(w.b), w.devices(w.b, callId)], [w.running(w.a), w.devices(w.a, callId)], 'both PCs show the same call'); return w.running(w.a).length ? w.devices(w.a, callId) : []; };
      const now = both();
      await w.time.to(w.time.now / 1000 + 120);
      assert.deepEqual(both(), now, 'and so it stays');
      return now;
    },
  };
}

test('given up on B: the call that A took ends, nobody is in it', async (t) => {
  for (const stay of [undefined, 'first']) {
    const p = await stage(t);
    const callId = await p.start(stay ? { stay } : {});
    await p.toB();
    assert.deepEqual([p.running(p.a), p.running(p.b)], [[callId], [callId]], 'A holds it for the phone');
    await p.drop(callId); // the page has no stay to say: the answer that names the call never came
    assert.deepEqual(await p.after(callId), []);
  }
});

test('given up on B with a window in the call: only the phone is out, where a hang-up ends the chat\'s call', async (t) => {
  const p = await stage(t);
  const callId = await p.start({ stay: 'first' });
  await p.window(p.b, callId);
  await p.toB();
  await p.drop(callId);
  assert.deepEqual(await p.after(callId), ['dev_b/device:pc']);
});

test('given up on B, the window on B holds the call and the phone came in through A: the phone is out, the call goes on', async (t) => {
  const p = await stage(t, true);
  const callId = p.b.log.start(p.chat.id, WINDOW);
  await settle();
  await p.start({ callId, stay: 'first' });
  assert.deepEqual(new Set(p.devices(p.a, callId)), new Set(['dev_b/device:pc', ON_A]));
  await p.toB();
  await p.drop(callId);
  assert.deepEqual(await p.after(callId), ['dev_b/device:pc']);
});

test('given up is an older stay: the phone\'s newer Join on A stays in', async (t) => {
  const p = await stage(t);
  const callId = await p.start({ stay: 'second' });
  await p.toB();
  await p.drop(callId, 'first').catch(() => undefined);
  assert.deepEqual(await p.after(callId), [ON_A]);
});

test('B\'s word is late and the phone came in again on A meanwhile: it means the leg B knew, the newer one stays in', async (t) => {
  const p = await stage(t);
  const callId = await p.start({ stay: 'first' });
  await p.toB();
  const release = p.hold(p.b);
  await p.drop(callId);
  await p.phone.break(p.b);
  assert.equal(p.phone.page, p.a);
  await p.start({ callId, stay: 'second' });
  await release();
  assert.deepEqual(p.devices(p.a, callId), [ON_A]);
  await p.time.to(p.time.now / 1000 + 120);
  assert.deepEqual([p.running(p.a), p.devices(p.a, callId)], [[callId], [ON_A]]);
});

test('such a word counts in the call\'s own chat only, and is no leave of a device by itself', async (t) => {
  const p = await stage(t);
  const callId = await p.start({ stay: 'first' });
  const other = p.a.h.chats.create({ agentIds: ['ag_ava'], createdBy: 'user:1' as never, lead: 'ag_ava' });
  const word = (chat: string, participant: string, pc: string) => p.a.h.chats.send(deviceNote(chat, callId, { participant, name: 'Phone', pc }, true, false, undefined, undefined, true));
  p.hold(p.a); // only A counts here: B has no such chat
  word(other.id, `device:${PHONE}`, 'dev_b');
  word(p.chat.id, 'device:dev_other', 'dev_b');
  await settle();
  assert.deepEqual([p.running(p.a), p.devices(p.a, callId)], [[callId], [ON_A]]);
  word(p.chat.id, `device:${PHONE}`, 'dev_b');
  await settle();
  assert.deepEqual(p.running(p.a), []);
});

/** B's word about the phone's leg, as its note. */
const wordOf = (chat: string, callId: string, stay?: string) => deviceNote(chat, callId, { participant: `device:${PHONE}`, name: 'Phone', pc: 'dev_b', ...(stay ? { stay } : {}) }, true, false, undefined, undefined, true);

test('the word is none of the notes a call is read from when it opens on a PC: it undoes no Join there (heard-notes.ts)', async (t) => {
  const p = await stage(t);
  const callId = await p.start({ stay: 'first' });
  const leave = p.a.h.chats.send(deviceNote(p.chat.id, callId, { participant: 'device:dev_other', name: 'Tablet', pc: 'dev_b' }, true));
  const word = p.a.h.chats.send(wordOf(p.chat.id, callId));
  await settle();
  const ids = callNotes(p.a.services, p.chat.id, callId).map(({ id }) => id);
  assert.deepEqual([ids.includes(leave.id), ids.includes(word.id)], [true, false]);
});

test('the word comes a second time, through another PC, and the phone is in again: without a stay it says nothing more, with one it means that stay', async (t) => {
  const p = await stage(t, true);
  const callId = p.a.log.start(p.chat.id, WINDOW);
  await settle();
  await p.start({ callId, stay: 'first' });
  const word = p.a.h.chats.send(wordOf(p.chat.id, callId));
  await settle();
  assert.deepEqual(p.devices(p.a, callId), ['dev_a/device:pc'], 'the first time it counts');
  await p.start({ callId, stay: 'second' });
  const again = async (stay?: string) => { tellAgain(p.a.h.bus, { ...word, ...wordOf(p.chat.id, callId, stay) } as Message); await settle(); return new Set(p.devices(p.a, callId)); };
  assert.deepEqual(await again(), new Set(['dev_a/device:pc', ON_A]));
  assert.deepEqual(await again('first'), new Set(['dev_a/device:pc', ON_A]));
  assert.deepEqual(await again('second'), new Set(['dev_a/device:pc']), 'it did not count before: the PC that may say it says it now');
});
