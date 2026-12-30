// 25.11.2026 (owner 24.11. #228: the input line must always be there while agents work): a send that is still on its
// way (messages.send answers late while an agent works) never holds the next line. sendDraft empties the draft before
// its first await, so the composer is free at once; the chat outbox gives the lines in order, and one without an answer
// waits there without touching the field;
// the work view above the composer ends at a share of the window and scrolls in itself, so the composer under it stays on screen.
// Owns: these assertions only. Never: a real runtime (rpc.call is a fake) or rendering.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';
import { RpcError, rpc } from '../../../src/ui/lib/rpc.ts';

const sent: string[] = [];
const gates: Array<{ body: string; release: (ok: boolean) => void }> = [];
(rpc as unknown as { call: unknown }).call = (method: string, params: { body?: string; clientId?: string; conversationId: string; chatRef: string }) => {
  if (method !== 'messages.send') return Promise.resolve({ ok: true });
  sent.push(params.body ?? '');
  return new Promise((resolve, reject) => gates.push({
    body: params.body ?? '',
    release(ok) {
      if (!ok) reject(new RpcError({ code: 'unavailable', message: 'lost' }));
      else resolve({ ...params, id: params.clientId, authorId: 'human', authorKind: 'human', state: 'final',
        attachments: [], meta: { chatRef: params.chatRef } });
    },
  }));
};
const { draftFor, updateDraft } = await import('../../../src/ui/chat/composer/draft.ts');
const { sendDraft } = await import('../../../src/ui/chat/composer/send.ts');
const { conversations, messagesFor } = await import('../../../src/ui/lib/store.ts');
const { negotiated, session } = await import('../../../src/ui/lib/session.ts');

negotiated.value = session.value = { kind: 'owner', chatRefs: true, secure: true, allowedMethods: [] };
rpc.status.value = 'open';
conversations.value = ['ch_busy', 'ch_late'].map((id) => ({ id, chatRef: 'ref:' + id, members: [{ memberId: 'ag_eva', kind: 'agent' }] } as unknown as ConversationSummary));

const send = (id: string) => sendDraft({ conversationId: id, body: draftFor(id).peek().text, level: 'normal', mentions: () => [] });
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

test('the draft is empty right after Send, and a second line can be written and sent while the first is on its way', async () => {
  sent.length = 0; gates.length = 0;
  updateDraft('ch_busy', { text: 'first line' });
  const first = send('ch_busy');
  assert.equal(draftFor('ch_busy').peek().text, '', 'emptied before the answer');
  updateDraft('ch_busy', { text: 'second line' });
  const second = send('ch_busy');
  assert.equal(draftFor('ch_busy').peek().text, '', 'the field is free again at once');
  await tick();
  const lines = messagesFor('ch_busy').peek();
  assert.deepEqual(lines.map(line => [line.body, line.state, line.meta.pending]), [['first line', 'sending', undefined], ['second line', 'sending', undefined]]);
  assert.notEqual(lines[0].id, lines[1].id);
  assert.deepEqual(sent, ['first line'], 'the second goes after the first, in the chat order');
  gates[0].release(true);
  await tick();
  assert.deepEqual(sent, ['first line', 'second line']);
  gates[1].release(true);
  assert.deepEqual(await Promise.all([first, second]), [true, true]);
  assert.equal(draftFor('ch_busy').peek().text, '');
});

test('a send without an answer never touches the field – neither a newer draft nor an empty one', async () => {
  sent.length = 0; gates.length = 0;
  updateDraft('ch_late', { text: 'lost line' });
  const failing = send('ch_late');
  updateDraft('ch_late', { text: 'typed meanwhile' });
  await tick();
  gates[0].release(false);
  assert.equal(await failing, false);
  assert.equal(draftFor('ch_late').peek().text, 'typed meanwhile');
  const waiting = messagesFor('ch_late').peek().find(line => line.state === 'sending');
  assert.deepEqual([waiting?.body, waiting?.meta.pending], ['lost line', 'waiting'], 'it waits in the outbox for the next connect');
});

test('the work view stands on the composer, ends at a share of the window and scrolls in itself, and the composer never shrinks', () => {
  const styles = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui/styles');
  const view = readFileSync(path.join(styles, '../chat/ChatView.tsx'), 'utf8');
  const composer = readFileSync(path.join(styles, 'composer.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const work = readFileSync(path.join(styles, 'work-view.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(view, /<WorkView [^\n]*\/>\s*<Composer /);
  assert.match(work, /\.work-rows \{[^}]*max-height: min\(\d+vh, \d+px\);[^}]*overflow-y: auto;/);
  assert.match(composer, /\.composer-area \{[^}]*flex: none;/);
});
