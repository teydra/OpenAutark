// 16.11.2026 (system-Q2): "/feedback text" in a chat sends like the feedback menu's Send, without claiming a kind, and says so in one
// toast. Einfach-Runde 29.11.2026: this device writes its own row (ui/feedback/report.ts → the page's outbox → direct.ts) – no
// runtime call at all: the toast names the report number, or says that a report which found no connection waits and goes by itself,
// or why the mailbox refused it.
// Owns: these assertions. Never: a real mailbox (the outbox's send is a fake) or rendering.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { DirectFailed } from '../../../src/ui/feedback/direct.ts';
import type { OutboxEntry } from '../../../src/ui/feedback/outbox.ts';

const rpcCalls: string[] = [];
(rpc as unknown as { call: unknown }).call = async (method: string) => { rpcCalls.push(method); return { ok: true }; };
const { feedbackOutbox } = await import('../../../src/ui/feedback/outbox.ts');
const { runSlash } = await import('../../../src/ui/chat/composer/slash.ts');
const { session } = await import('../../../src/ui/lib/session.ts');
const { toasts } = await import('../../../src/ui/lib/toasts.ts');

const sent: OutboxEntry[] = [];
let failure: unknown;
(feedbackOutbox as unknown as { deps: { send: (entry: OutboxEntry) => Promise<unknown> } }).deps.send = async (entry) => {
  if (failure) throw failure;
  sent.push(entry);
  return { id: entry.clientId, receiptId: 'c0fd8641-9cb7-46f5-b790-b6be9ba14381' };
};

const ctx = { chat: { id: 'ch_1' } as ConversationSummary, openModelMenu: () => undefined, setLevel: () => undefined, send: async () => true };
const last = () => toasts.value[toasts.value.length - 1];
const owner = () => { session.value = { kind: 'owner', capabilities: [], secure: true, allowedMethods: [] }; };

test('"/feedback text" sends the report itself; the toast names its number; no runtime call', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  owner();
  assert.equal(await runSlash({ name: 'feedback', arg: 'The sidebar flickers' }, ctx), true, 'the field clears');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].text, 'The sidebar flickers');
  assert.deepEqual([sent[0].where.view, sent[0].where.conversationId], ['chat', 'ch_1'], 'no kind is claimed');
  assert.match(last().title, /^Feedback sent · No\. [0-9A-Z]{1,8}$/);
  assert.deepEqual(rpcCalls, [], 'no feedback.create / feedback.send – nothing goes through a runtime');
});

test('"/feedback text" that finds no connection waits in the outbox and goes by itself; a refusal says why', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  owner();
  failure = new DirectFailed('Feedback could not be sent right now; it goes by itself later.', false);
  assert.equal(await runSlash({ name: 'feedback', arg: 'Offline report' }, ctx), true, 'the field clears: it is kept');
  assert.equal(last().title, 'Feedback waits');
  assert.match(String(last().body), /goes by itself as soon as there is a connection/);
  failure = new DirectFailed('The feedback mailbox refused this report.', true);
  assert.equal(await runSlash({ name: 'feedback', arg: 'Refused report' }, ctx), false, 'refused: the words stay in the composer');
  assert.equal(last().title, 'Feedback could not be sent');
  failure = undefined;
});