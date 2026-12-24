// 8.1.22: a person takes their running live voice call from the phone (PC A holds it) to the window of PC B, whose way to the
// voice provider is broken. The call must go on where it was, the window must hear the true reason, and the next Join must
// work. With a working way the call moves as before, and then only one device shows it as its own.
// Played: the provider's network (one fetch). The stage is two-pcs.ts.
// Owns: these assertions only. Never: a provider's protocol or the page's buttons.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TAKEN_OVER } from '../../../src/shared/model/call.ts';
import type { Account } from '../../../src/shared/model/providers.ts';
import type { LiveFetch } from '../../../src/runtime/calls/voice/live-webrtc.ts';
import { stopVoice, wireVoice } from '../../../src/runtime/calls/voice/wiring.ts';
import { OWNER, TestClient } from '../rpc/s1-helpers.ts';
import { PHONE, live, settle } from './two-pcs.ts';

const plan = { id: 'acc_plan', provider: 'codex', auth: 'cli', home: '/logins/plan', state: 'ok', enabled: true, priority: 0, planVoice: true } as unknown as Account;
const ON_PHONE = `dev_a/device:${PHONE}`, ON_WINDOW = 'dev_b/device:pc';
const broken = () => Promise.reject(Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('getaddrinfo'), { code: 'ENOTFOUND' }) }));
const refused: LiveFetch = async () => ({ status: 401, headers: { get: () => null }, text: async () => '' });

/** The phone's live call on A, and B's window with a ChatGPT plan whose way to the provider is `net.fetch`. */
async function moving({ accounts = [plan] } = {}) {
  const w = await live();
  const net = { fetch: broken as LiveFetch, asked: [] as Array<{ url: string; headers: Record<string, string>; body?: string }> };
  Object.assign(w.b.services, { accounts: { list: () => accounts, get: () => accounts[0], apiKey: async () => '' } });
  stopVoice(w.b.services);
  wireVoice(w.b.services, { log: w.b.log } as never, { fetch: (url, init) => { net.asked.push({ url, headers: init.headers, body: init.body }); return net.fetch(url, init); } });
  const window = new TestClient(w.b.rpc, OWNER);
  const join = async (extra: object = {}) => { const got = await window.call<{ holder: string }>('calls.start', { conversationId: w.chat.id, callId: w.callId, ...extra }); await settle(); return got; };
  return { ...w, net, join, stop: () => { stopVoice(w.b.services); w.stop(); } };
}

test('B cannot reach the voice provider: the call stays on the phone, its voice goes on, and the window hears why', async (t) => {
  const w = await moving();
  t.after(w.stop);
  const error = await w.join().then(() => undefined, (caught: Error) => caught);
  await settle();
  assert.deepEqual([w.holder(w.a, w.callId), w.holder(w.b, w.callId)], [ON_PHONE, ON_PHONE], 'the phone holds the call on both PCs');
  assert.deepEqual(w.ends, [], 'the phone\'s live voice was not ended');
  assert.equal(w.peer.closed, false);
  assert.match(error?.message ?? '', /can't reach ChatGPT/);
  assert.match(error?.message ?? '', /internet/);
  assert.match(error?.message ?? '', /stays on Phone/i, 'it names where the call goes on');
  assert.doesNotMatch(error?.message ?? '', /account/);
  assert.equal(w.net.asked.length, 1);
  assert.deepEqual([w.net.asked[0]!.headers, w.net.asked[0]!.body], [{}, undefined], 'the question carries no login and nothing of the call');
});

test('the way is back: the same Join takes the call, and only the window holds it', async (t) => {
  const w = await moving();
  t.after(w.stop);
  await w.join().catch(() => undefined);
  w.net.fetch = refused; // any answer is an answer: the login is asked when the voice opens
  assert.equal((await w.join()).holder, ON_WINDOW);
  assert.deepEqual([w.holder(w.a, w.callId), w.holder(w.b, w.callId)], [ON_WINDOW, ON_WINDOW]);
  assert.deepEqual(w.ends, [TAKEN_OVER], 'the phone lets go only now');
  assert.deepEqual([w.running(w.a), w.running(w.b)], [[w.callId], [w.callId]], 'both list the one call, so the other device offers Join and no second call');
});

test('one click brings the call back to the phone', async (t) => {
  const w = await moving();
  t.after(w.stop);
  w.net.fetch = refused;
  await w.join();
  const back = await w.phone.asPage('calls.start', { conversationId: w.chat.id, callId: w.callId });
  await settle();
  assert.equal(back.holder, ON_PHONE);
  assert.deepEqual([w.holder(w.a, w.callId), w.holder(w.b, w.callId)], [ON_PHONE, ON_PHONE]);
});

test('the phone does not see the window\'s PC, so it offers Call instead of Join: that one click brings the call back too', async (t) => {
  const w = await moving();
  t.after(w.stop);
  w.net.fetch = refused;
  await w.join();
  const { online } = w.a.services.devices;
  Object.assign(w.a.services.devices, { online: () => false });
  assert.deepEqual(w.running(w.a), [], 'the phone\'s PC lists no call to join');
  const quiet = await w.phone.asPage('calls.start', { conversationId: w.chat.id, handoff: false });
  assert.deepEqual([quiet.callId, quiet.joined, w.holder(w.a, w.callId)], [w.callId, true, ON_WINDOW], 'a line that asks for no sound takes nothing');
  const back = await w.phone.asPage('calls.start', { conversationId: w.chat.id });
  await settle();
  Object.assign(w.a.services.devices, { online });
  assert.deepEqual([back.callId, back.holder, back.joined], [w.callId, ON_PHONE, undefined]);
  assert.deepEqual([w.holder(w.a, w.callId), w.holder(w.b, w.callId)], [ON_PHONE, ON_PHONE]);
});

test('a silent provider holds the Join up for seconds only, and the call stays', async (t) => {
  const w = await moving();
  t.after(w.stop);
  w.net.fetch = (_url, init) => new Promise((_resolve, reject) => { init.signal?.addEventListener('abort', () => reject(new Error('aborted'))); });
  const error = await w.join().then(() => undefined, (caught: Error) => caught);
  assert.match(error?.message ?? '', /can't reach ChatGPT/);
  assert.equal(w.holder(w.b, w.callId), ON_PHONE);
});

test('no question where no live voice would move: listening beside, a PC without a live voice, a call whose PC is gone', async (t) => {
  const beside = await moving();
  t.after(beside.stop);
  await beside.join({ handoff: false });
  assert.deepEqual([beside.net.asked.length, beside.holder(beside.b, beside.callId)], [0, ON_PHONE]);

  beside.stop();
  const plain = await moving({ accounts: [] });
  t.after(plain.stop);
  await plain.join();
  assert.deepEqual([plain.net.asked.length, plain.holder(plain.b, plain.callId)], [0, ON_WINDOW]);

  plain.stop();
  const gone = await moving();
  t.after(gone.stop);
  Object.assign(gone.b.services.devices, { online: () => false });
  await gone.join().catch(() => undefined);
  assert.equal(gone.net.asked.length, 0, 'nothing goes on there that a refusal could keep');
});
