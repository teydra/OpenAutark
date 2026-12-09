// Phone check 08.12.2026: the call screen read a provider's raw error ('… Invalid parameter "sdp": expected a single
// line – using the free voice'). The line says what happened and which voice runs now; a reason is in it only when the
// person can act on it (sign in again, a limit); the raw reason stays on the call's record. Runs the real way: VoiceCalls
// with the ChatGPT engine over a scripted provider, calls.voiceMiss over RPC, and a device's report to an older PC.
// Owns: these assertions only. Never: a real login, provider, microphone or window.

import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { callRecord } from '../../../src/shared/model/call.ts';
import type { Account } from '../../../src/shared/model/providers.ts';
import { CallLog } from '../../../src/runtime/calls/call-log.ts';
import { stopVoice, voiceCallsOf, wireVoice } from '../../../src/runtime/calls/voice/wiring.ts';
import { register as callsVoice } from '../../../src/runtime/rpc/handlers/calls-voice.ts';
import { liveMiss, reportMiss } from '../../../src/ui/chat/call/realtime-call.ts';
import { agent } from '../chat/harness.ts';
import { OWNER, TestClient, rpcFixture, s1Table } from '../rpc/s1-helpers.ts';

const DEVICE = { key: 'phone-1', name: 'Phone' };
const RAW = 'Invalid parameter "sdp": expected a single line';
const PLAIN = 'ChatGPT Live didn\'t connect – using the free voice.';
const SIGN_IN = 'ChatGPT Live didn\'t connect: The ChatGPT login for calls needs a fresh sign-in in Codex – using the free voice.';

/** A chat with a running call on a plan voice whose provider answers `status`. */
function setup(t: TestContext, status: number, account: Partial<Account> = {}) {
  const table = s1Table();
  callsVoice(table);
  const f = rpcFixture({ table });
  t.after(f.cleanup);
  writeFileSync(path.join(f.paths.accounts, 'auth.json'), JSON.stringify({ auth_mode: 'chatgpt', tokens: { access_token: 'fake-access-token-for-tests-0123456789', account_id: 'acct-test-0000' } }));
  const plan = { id: 'acc_plan', provider: 'codex', auth: 'cli', label: 'Plan', home: f.paths.accounts, state: 'ok', enabled: true, priority: 0, planVoice: true, ...account } as unknown as Account;
  f.org.add(agent('ag_ada', 'Ada'));
  const chat = f.chats.create({ agentIds: ['ag_ada'], createdBy: HUMAN_ID, lead: 'ag_ada' });
  Object.assign(f.services, { accounts: { list: () => [plan], get: () => plan, apiKey: async () => '' }, catalog: { list: () => [] } });
  const log = new CallLog(() => f.services);
  wireVoice(f.services, { log } as never, { fetch: async () => ({ status, headers: { get: () => null }, text: async () => JSON.stringify({ error: { message: RAW } }) }) });
  t.after(() => stopVoice(f.services));
  const callId = log.start(chat.id, DEVICE);
  const owner = new TestClient(f.server, OWNER);
  const rows = () => f.chats.messages(chat.id, { limit: 50 });
  return {
    callId,
    notes: () => rows().map((message) => message.meta.status?.text).filter((text) => !!text && /didn't connect|live voice/.test(text)),
    failures: () => ((rows().map((message) => callRecord(message)).find(Boolean) as { voiceFailures?: Array<{ why: string }> } | undefined)?.voiceFailures ?? []).map((one) => one.why),
    connect: () => assert.rejects(voiceCallsOf(f.services)!.connect(callId, DEVICE.key, 'v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\n')),
    miss: async (why: string, id: string | undefined = callId) => (await owner.call('calls.voiceMiss', { conversationId: chat.id, engine: 'codex-live', why, ...(id ? { callId: id } : {}) }) as { line: string }).line,
  };
}

test('a provider\'s raw reason is on the call\'s record, never in the line – also when the device reports it back', async (t) => {
  const s = setup(t, 400);
  await s.connect();
  assert.deepEqual(s.notes(), [PLAIN]);
  assert.equal(await s.miss(`ChatGPT Live didn't connect: ${RAW}`), PLAIN);
  assert.deepEqual(s.notes(), [PLAIN], 'one line in the call, not the same one twice');
  assert.equal(s.failures().length, 2);
  assert.ok(s.failures().every((why) => why.includes(RAW)), 'both raw reasons are kept for debugging');
});

test('a refusal before any engine opened (the phone\'s own report alone) gets the plain line', async (t) => {
  const s = setup(t, 400);
  assert.equal(await s.miss('Invalid parameter sdp: expected a single line'), PLAIN);
  assert.deepEqual(s.notes(), [PLAIN]);
  assert.deepEqual(s.failures(), ['Invalid parameter sdp: expected a single line']);
});

test('a reason the person can act on is said: the ChatGPT login needs a sign-in', async (t) => {
  const s = setup(t, 401);
  await s.connect();
  assert.deepEqual(s.notes(), [SIGN_IN]);
  assert.equal(await s.miss('The ChatGPT login for calls needs a fresh sign-in in Codex.'), SIGN_IN);
  assert.deepEqual(s.notes(), [SIGN_IN]);
});

test('a plan that cannot run now: the line says why in the runtime\'s words, not the device\'s', async (t) => {
  const s = setup(t, 400, { coolingUntil: Date.parse('2100-01-01T00:00:00Z') });
  assert.match(await s.miss('some device text', undefined), /^ChatGPT Live didn't connect: .*until .* – using the free voice\.$/);
});

test('a PC too old for calls.voiceMiss: the device shows the plain line, not its error', async () => {
  reportMiss('c1', { engine: 'codex-live', why: RAW }, undefined, (async () => { throw new Error('unknown method'); }) as never);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(liveMiss.value?.line, PLAIN);
});
