// Round 44 B, G, H: nothing is sent after a disconnect and no chunk or message is sent twice.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Bridges } from '../../../src/runtime/bridges/service.ts';
import { VoiceRow } from '../../../src/runtime/calls/voice-row.ts';
import { GROUP_ID, TOKEN, bridgeSetup, until } from './fake-telegram.ts';

const LIMITED = { status: 429, body: { ok: false, error_code: 429, parameters: { retry_after: 3 } } };
const TWO_CHUNKS = 'X'.repeat(4091) + ' tail'; // "Sam: " + 4091 fills the first chunk

/** One linked group; `wait.then` runs during the next retry_after wait. */
async function linked() {
  const s = bridgeSetup();
  const wait: { then?: () => void } = {};
  const bridges = new Bridges({ services: () => s.h.services, fetch: s.telegram.fetch, sleep: async () => wait.then?.() });
  const link = (externalChatId: number) => bridges.connectTelegram({ conversationId: s.chat.id, botToken: TOKEN, externalChatId: String(externalChatId) });
  const row = await link(GROUP_ID);
  await until(() => s.telegram.polls() >= 2);
  const send = async (body: string) => { s.h.chats.send({ conversationId: s.chat.id, authorId: 'human', body }); await bridges.settled(); };
  const requests = () => s.telegram.calls.filter((call) => call.method === 'sendMessage').map((call) => [String(call.body.chat_id), String(call.body.text).length]);
  return { ...s, bridges, row, link, send, wait, requests };
}

test('disconnect during a rate-limit wait: the refused message is not tried again, the other link still gets it', async () => {
  const s = await linked();
  await s.link(-100555);
  s.telegram.sendRules.push(() => LIMITED);
  s.wait.then = () => s.bridges.disconnect(s.row.id);
  await s.send('Stop here');
  assert.deepEqual(s.requests().filter(([chatId]) => chatId === String(GROUP_ID)).length, 1);
  assert.deepEqual(s.telegram.sent, [{ chatId: '-100555', text: 'Sam: Stop here' }]);
  s.bridges.stop();
});

test('disconnect while the first chunk goes out: the next chunk stays here', async () => {
  const s = await linked();
  s.telegram.sendRules.push(() => { s.bridges.disconnect(s.row.id); return undefined; });
  await s.send(TWO_CHUNKS);
  assert.deepEqual(s.requests(), [[String(GROUP_ID), 4096]]);
  s.bridges.stop();
});

test('a group that moved resumes at the refused chunk', async () => {
  const s = await linked();
  s.telegram.sendRules.push(() => undefined, () => ({ status: 400, body: { ok: false, error_code: 400, parameters: { migrate_to_chat_id: -100999 } } }));
  await s.send(TWO_CHUNKS);
  assert.deepEqual(s.telegram.sent.map((x) => [x.chatId, x.text.length]), [['-100777', 4096], ['-100999', 4]]);
  s.bridges.stop();
});

test('an important message over the brake counts as normal and is sent once', async () => {
  const s = await linked();
  for (let i = 1; i <= 6; i++) s.h.chats.postAgentMessage(s.chat.id, 'ag_ada', `run_${i}`, { body: `item ${i}`, priority: 'important' });
  await s.bridges.settled();
  assert.deepEqual(s.telegram.sent.map((x) => x.text), [1, 2, 3, 4, 5, 6].map((i) => `Ada: item ${i}`));
  assert.equal(s.h.chats.messages(s.chat.id).find((m) => m.body === 'item 6')?.priority, 'normal');
  s.bridges.stop();
});

test('a streamed line is sent once when it is finished, not on a later update', async () => {
  const s = await linked();
  const voice = new VoiceRow(() => s.h.services, { conversationId: s.chat.id, agentId: 'ag_ada', callId: 'call_1', name: 'Ada' });
  voice.write('Hello.');
  voice.write('Hello. Still');
  await s.bridges.settled();
  assert.equal(s.telegram.sent.length, 0);
  const line = voice.close('Hello. Still here.')!;
  s.h.services.bus.emit('message.updated', { ...line, meta: { ...line.meta, model: 'later' } });
  await s.bridges.settled();
  assert.deepEqual(s.telegram.sent.map((x) => x.text), ['Ada: Hello. Still here.']);
  s.bridges.stop();
});
