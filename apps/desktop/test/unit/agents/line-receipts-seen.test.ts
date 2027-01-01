// 19.12.2026 (2.1.34, check 1 and 3): what a phone cannot work out itself – "the agent had this line in a model call" – the PC
// answers per line in sync.receipts (`seen`, devices/sync/receipts.ts). Its source is the agent's cursor on the PC that
// runs it, which finishTurn moves only when a turn ends done with the line in its input. A line after that input, a failed
// turn, and the cursor of an agent that runs on another PC (in this store it is a copy) never put anyone in `seen`; for
// such an agent counts what its own PC answered (test/unit/devices/had-ticks.test.ts).
// Real chats, real planTurn/finishTurn and Feed (the change list the receipts read), a fake engine result and a small numbers list.
// Owns: these assertions only. Never: a real mesh, engines, timers or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planTurn } from '../../../src/runtime/agents/turn-prepare.ts';
import { finishTurn } from '../../../src/runtime/agents/turn-finish.ts';
import { markHad } from '../../../src/runtime/chat/had-line.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { Feed } from '../../../src/runtime/devices/sync/feed.ts';
import { HAS_NS } from '../../../src/runtime/devices/sync/notices.ts';
import { lineReceipts } from '../../../src/runtime/devices/sync/receipts.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import type { DeviceEntry } from '../../../src/runtime/numbers/types.ts';
import { agent } from '../chat/harness.ts';
import { FakeNumbers, OWNER, record } from '../devices/sync-net.ts';
import { setup } from './fixture.ts';

const THIS: DeviceEntry = { n: 1, user: 1, kind: 'pc', name: 'studio-server', key: 'key_this', commOnly: false, addedAt: 0 };
const FAR: DeviceEntry = { n: 2, user: 1, kind: 'pc', name: 'laptop', key: 'key_dev_far', commOnly: false, addedAt: 0 }; // `record('dev_far')` has this public key

/** The fixture's PC with its change list running and a numbers list of two devices: this one (n 1) and a laptop (n 2). */
function pc() {
  const h = setup();
  new Feed(h.db, () => h.clock.now()).watch();
  const numbers = new FakeNumbers(h.bus, { user: 1, device: THIS.n });
  numbers.know({ list: 'users', entry: OWNER });
  numbers.know({ list: 'devices', entry: THIS });
  numbers.know({ list: 'devices', entry: FAR });
  Object.assign(h.services, { numbers });
  return h;
}
type Pc = ReturnType<typeof pc>;

const receipts = (h: Pc, chatId: string, ...ids: string[]) => lineReceipts(h.services, chatId, ids);
async function turn(h: Pc, runId: string, lastSeq: number, result: Parameters<Pc['attempt']>[0], control?: { lastSeq: number; steeredSeq: number }) {
  const request = h.request({ runId, ...(control ? { control } : {}) });
  const plan = (await planTurn(h.services, request))!;
  finishTurn(h.services, plan, { ...h.routed(), lastSeq }, request, h.attempt(result), undefined);
}

test('`seen` names the agent that runs here once a done turn had the line – and not before, not for a later line', async () => {
  const h = pc();
  const first = h.chats.send({ conversationId: h.chat.id, authorId: 'human', authorKind: 'human', body: 'Please confirm with OK' });
  let held = receipts(h, h.chat.id, first.id)[first.id];
  assert.ok(held, 'the line is one of this chat\'s own lines');
  assert.ok(held.members.includes(h.tom.id), 'it is on the agent\'s PC (this one): delivered');
  assert.deepEqual(held.seen, [], 'but no model call had it');

  await turn(h, 'run_1', first.seq, { text: 'OK', stop: 'done' });
  assert.deepEqual(receipts(h, h.chat.id, first.id)[first.id].seen, [h.tom.id], 'the call had it: two bold ticks');

  const later = h.chats.send({ conversationId: h.chat.id, authorId: 'human', authorKind: 'human', body: 'And one more thing' });
  held = receipts(h, h.chat.id, first.id, later.id)[later.id];
  assert.deepEqual(held.seen, [], 'a line written after the call has not been in one');
  assert.deepEqual(receipts(h, h.chat.id, first.id, later.id)[first.id].seen, [h.tom.id], 'the earlier line stays read');
});

test('a failed or interrupted turn, and a line left out of the input, leave `seen` empty', async () => {
  const h = pc();
  const first = h.chats.send({ conversationId: h.chat.id, authorId: 'human', authorKind: 'human', body: 'Please confirm with OK' });
  await turn(h, 'run_failed', first.seq, { text: '', stop: 'error', error: { code: 'internal', message: 'The model could not complete this turn.' } });
  assert.deepEqual(receipts(h, h.chat.id, first.id)[first.id].seen, []);
  await turn(h, 'run_interrupted', first.seq, { text: 'Half', stop: 'interrupted' });
  assert.deepEqual(receipts(h, h.chat.id, first.id)[first.id].seen, []);
  const second = h.chats.send({ conversationId: h.chat.id, authorId: 'human', authorKind: 'human', body: 'Written meanwhile' });
  await turn(h, 'run_done', first.seq, { text: 'OK', stop: 'done' }); // its input ended at the first line
  const out = receipts(h, h.chat.id, first.id, second.id);
  assert.deepEqual(out[first.id].seen, [h.tom.id]);
  assert.deepEqual(out[second.id].seen, [], 'standing in the chat is not being read');
});

test('an agent that runs on another PC is in `seen` only by what that PC answered – its cursor in this store is only a copy', () => {
  const h = pc();
  h.org.add(agent('ag_far', 'Far', { deviceId: 'dev_far' }));
  new DevicesRepo(h.db).upsert(record('dev_far'));
  const chat = h.chats.create({ agentIds: ['ag_far'], createdBy: 'human' });
  const line = h.chats.send({ conversationId: chat.id, authorId: 'human', authorKind: 'human', body: 'Hello Far' });
  assert.deepEqual(receipts(h, chat.id, line.id)[line.id].members.includes('ag_far'), false, 'the laptop has not asked for the line yet');
  new KvRepo(h.db).set(HAS_NS, String(FAR.n), { after: 1_000_000 }, h.clock.now()); // the laptop has taken everything of this PC
  h.chats.markRead(chat.id, 'ag_far', line.seq); // what a joined copy of the chat looks like here
  const held = receipts(h, chat.id, line.id)[line.id];
  assert.ok(held.members.includes('ag_far'), 'delivered: its device holds the line');
  assert.deepEqual(held.seen, [], 'but whether a model call had it only that PC can say');
  markHad(h.services, chat.id, 'ag_far', line.seq); // it said so (devices/sync/had-ask.ts)
  assert.deepEqual(receipts(h, chat.id, line.id)[line.id].seen, ['ag_far']);
});

test('lines of another chat get no receipt', () => {
  const h = pc();
  const other = h.chats.create({ agentIds: [h.tom.id], createdBy: 'human' });
  const line = h.chats.send({ conversationId: other.id, authorId: 'human', authorKind: 'human', body: 'Elsewhere' });
  assert.deepEqual(receipts(h, h.chat.id, line.id), {});
});
