// End-to-end (Punkt 7, Konrad 28.11.2026): another system rings the person from outside over the real headless runtime
// (demo engine, its own temp data folder – no phone, no linked PC, no push subscription, so nothing rings at any real
// device) and the real HTTP `POST /rpc` with `Authorization: Bearer <connector token>`, as an integration would do it:
//  1. without the person's switch the ring is refused (not_allowed);
//  2. the switch is refused for runtime.json's token (what agents' wf and scripts hold) and taken from the person;
//  3. then calls.ring rings: the chat holds the ringing row with ring.from, the live list has it;
//  4. a second ring while it rings comes back as `already`; a wrong token answers 401;
//  5. the person declines – a ring right after is rate_limited (an hour of quiet after a decline);
//  6. switched off it is refused again; the connector removed, its token answers 403 (revoked).
// Run: npm run build && node --test test/e2e/external-calls.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { connect, startRuntime } from './lib/runtime-client.mjs';

/** One RPC request over POST /rpc with a bearer token: the HTTP status and the RPC answer. */
async function post(port, token, method, params) {
  const res = await fetch(`http://127.0.0.1:${port}/rpc`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ id: 1, method, params }),
  });
  return { status: res.status, body: await res.json() };
}

test('an outside system rings the person over POST /rpc only with the person\'s switch, limited and revocable', { timeout: 180_000 }, async (t) => {
  const live = await startRuntime();
  t.after(() => live.stop());
  const chat = (await live.client.call('chats.list')).find((one) => one.members.some((member) => member.kind === 'agent') && !one.settings?.system);
  assert.ok(chat, 'a chat with an agent');
  const { memberId, token } = await live.client.call('chats.connectExternal', { conversationId: chat.id, name: 'Monitoring' });

  // 1. off by default
  const off = await post(live.port, token, 'calls.ring', { conversationId: chat.id, why: 'Server down' });
  assert.equal(off.status, 200);
  assert.deepEqual([off.body.error?.code, off.body.error?.details?.reason], ['forbidden', 'not_allowed']);

  // 2. the switch: not from runtime.json's token, yes from the person
  const launch = JSON.parse(await readFile(path.join(live.dataDir, 'runtime.json'), 'utf8'));
  const script = await connect(live.port, launch.token);
  t.after(() => script.close());
  await assert.rejects(script.call('chats.allowExternalCalls', { conversationId: chat.id, memberId, allow: true }), (error) => error.code === 'forbidden');
  assert.deepEqual(await live.client.call('chats.allowExternalCalls', { conversationId: chat.id, memberId, allow: true }), { memberId, allowed: true });
  assert.deepEqual(await live.client.call('chats.externalCallers', { conversationId: chat.id }), { allowed: [memberId] });

  // 3. it rings
  const rung = await post(live.port, token, 'calls.ring', { conversationId: chat.id, why: 'Server down' });
  assert.equal(rung.status, 200);
  assert.equal(rung.body.error, undefined, JSON.stringify(rung.body.error));
  const { callId, until } = rung.body.result;
  assert.match(callId, /^call/);
  assert.ok(Date.parse(until) > Date.now());
  const rows = await live.client.call('messages.list', { conversationId: chat.id, limit: 50 });
  const row = rows.find((message) => message.meta?.call?.id === callId);
  assert.ok(row, 'the ringing row in the chat');
  assert.deepEqual(row.meta.call.ring.from, { memberId, name: 'Monitoring' });
  assert.equal(row.meta.call.ring.why, 'Monitoring: Server down');
  assert.equal(row.body, 'An external system connected to this chat requested this call.');
  const scriptRows = await script.call('messages.list', { conversationId: chat.id, limit: 50 });
  assert.doesNotMatch(JSON.stringify(scriptRows), /Server down/);
  const { calls } = await live.client.call('calls.live');
  assert.ok(calls.some((call) => call.callId === callId && call.state === 'ringing'), 'it rings now');
  console.log(`[e2e] rang from outside: ${row.body}`);

  const backup = await live.client.call('chats.connectExternal', { conversationId: chat.id, name: 'Backup' });
  await live.client.call('chats.allowExternalCalls', { conversationId: chat.id, memberId: backup.memberId, allow: true });

  // 4. once at a time across connectors; a wrong token is not let in
  const again = await post(live.port, backup.token, 'calls.ring', { conversationId: chat.id, why: 'Server down again' });
  assert.deepEqual(again.body.result, { ok: true, already: 'ringing', callId });
  const wrong = await post(live.port, `${token.slice(0, -4)}AAAA`, 'calls.ring', { conversationId: chat.id, why: 'x' });
  assert.equal(wrong.status, 401);

  // 5. the person declines: no ring for an hour
  await live.client.call('calls.decline', { callId });
  const quiet = await post(live.port, backup.token, 'calls.ring', { conversationId: chat.id, why: 'Still down' });
  assert.equal(quiet.body.error?.code, 'rate_limited');
  assert.ok(quiet.body.error?.retryAfterMs > 50 * 60_000, `waits ${quiet.body.error?.retryAfterMs} ms`);

  // 6. switched off, then removed
  await live.client.call('chats.allowExternalCalls', { conversationId: chat.id, memberId, allow: false });
  const stopped = await post(live.port, token, 'calls.ring', { conversationId: chat.id, why: 'x' });
  assert.equal(stopped.body.error?.details?.reason, 'not_allowed');
  await live.client.call('chats.members', { id: chat.id, remove: [memberId] });
  const revoked = await post(live.port, token, 'calls.ring', { conversationId: chat.id, why: 'x' });
  assert.equal(revoked.status, 403);
  console.log('[e2e] refused: not allowed, runtime.json token, wrong token (401), after decline (rate_limited), switched off, removed (403)');
});
