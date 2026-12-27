// The composer's one send path (src/ui/chat/composer/send.ts) with the level commands (composer/slash.ts,
// B-050 K4): Send and "/important text" send the whole draft – its files, secret
// handles and reply – at their level, and the draft is fresh afterwards, so nothing goes out a second time
// with the next message; a send the PC refuses gives the draft back as it was typed. The composer sends no silent key.
// Owns: these assertions only. Never: a real runtime (rpc.call is a fake) or rendering.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Attachment, ConversationSummary } from '../../../src/shared/model/chat.ts';
import type { SendLevel } from '../../../src/ui/chat/composer/draft.ts';
import { RpcError, rpc } from '../../../src/ui/lib/rpc.ts';

const sent: Array<Record<string, unknown>> = [];
let fail = false;
(rpc as unknown as { call: unknown }).call = async (method: string, params: Record<string, unknown>) => {
  if (method !== 'messages.send') return { ok: true };
  if (fail) throw new RpcError({ code: 'bad_request', message: 'refused' });
  sent.push(params);
  return { ...params, id: params.clientId, authorId: 'human', authorKind: 'human', state: 'final',
    attachments: params.attachments ?? [], meta: { chatRef: params.chatRef } };
};
const { draftFor, updateDraft } = await import('../../../src/ui/chat/composer/draft.ts');
const { sendDraft } = await import('../../../src/ui/chat/composer/send.ts');
const { parseSlash, runSlash } = await import('../../../src/ui/chat/composer/slash.ts');
const { negotiated, session } = await import('../../../src/ui/lib/session.ts');

const { conversations } = await import('../../../src/ui/lib/store.ts');
negotiated.value = session.value = { kind: 'owner', chatRefs: true, secure: true, allowedMethods: [] };
rpc.status.value = 'open';
conversations.value = ['ch_slash', 'ch_level', 'ch_fail', 'ch_marks'].map((id) => ({ id, chatRef: 'ref:' + id, members: [{ memberId: 'ag_eva', kind: 'agent' }] } as unknown as ConversationSummary));

const FILE: Attachment = { fileId: 'b'.repeat(64), name: 'report.pdf', mime: 'application/pdf', size: 12 };
const send = (conversationId: string, body: string, level: SendLevel) => sendDraft({ conversationId, body, level, mentions: () => [] });

/** Types `text` into a draft that carries a file, a secret handle and a reply. */
function fill(conversationId: string, text: string, level: SendLevel = 'normal'): void {
  updateDraft(conversationId, { text, attachments: [FILE], secrets: ['sec_1'], replyTo: 'msg_0', level });
}

/** The composer's Enter on a level command (Composer.tsx send → runSlash with its send). */
async function enter(conversationId: string): Promise<void> {
  const draft = draftFor(conversationId);
  const command = parseSlash(draft.peek().text);
  assert.ok(command, 'a level command');
  const clear = await runSlash(command, {
    chat: conversations.peek().find((chat) => chat.id === conversationId)!,
    setLevel: (level) => updateDraft(conversationId, { level }),
    send: (body, options) => send(conversationId, body, options?.level ?? draft.peek().level),
  });
  if (clear) updateDraft(conversationId, { text: '' });
}

test('"/important text" sends the draft\'s file, secret and reply, then the draft is fresh – the next message carries none of them', async () => {
  sent.length = 0;
  fill('ch_slash', '/important see attached');
  await enter('ch_slash');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].chatRef, 'ref:ch_slash');
  assert.match(String(sent[0].clientId), /^msg_/);
  assert.deepEqual({ body: sent[0].body, attachments: sent[0].attachments, secrets: sent[0].secrets, replyTo: sent[0].replyTo, priority: sent[0].priority, silent: sent[0].silent },
    { body: 'see attached', attachments: [FILE], secrets: ['sec_1'], replyTo: 'msg_0', priority: 'important', silent: undefined });
  const after = draftFor('ch_slash').peek();
  assert.deepEqual({ text: after.text, attachments: after.attachments, secrets: after.secrets ?? [], replyTo: after.replyTo, level: after.level },
    { text: '', attachments: [], secrets: [], replyTo: undefined, level: 'normal' });
  updateDraft('ch_slash', { text: 'next one' });
  assert.equal(await send('ch_slash', 'next one', draftFor('ch_slash').peek().level), true);
  assert.equal(sent[1].attachments, undefined, 'the file went out once');
  assert.equal(sent[1].secrets, undefined);
  assert.equal(sent[1].replyTo, undefined);
  assert.equal('silent' in sent[1], false, 'a normal message sends no silent key');
});

test('Send uses the draft\'s level', async () => {
  sent.length = 0;
  fill('ch_level', 'loud note', 'important');
  await send('ch_level', 'loud note', draftFor('ch_level').peek().level);
  assert.deepEqual([sent[0].priority, 'silent' in sent[0]], ['important', false]);
  assert.equal(draftFor('ch_level').peek().level, 'normal', 'back to normal once sent');
});

test('a refused send gives the draft back as typed – the command, its file, secret and reply', async () => {
  sent.length = 0;
  fail = true;
  fill('ch_fail', '/important see attached');
  await enter('ch_fail');
  fail = false;
  const back = draftFor('ch_fail').peek();
  assert.deepEqual({ text: back.text, attachments: back.attachments, secrets: back.secrets, replyTo: back.replyTo },
    { text: '/important see attached', attachments: [FILE], secrets: ['sec_1'], replyTo: 'msg_0' });
});

test('B-082: the hidden marks go out beside the plain body (only when there are some) and come back with a refused send', async () => {
  sent.length = 0;
  const text = 'ask Kodex now';
  const marks = { uncertain: [{ start: 4, end: 9, pct: 55, alts: [{ t: 'Codex', pct: 40 }] }], dictated: [{ start: 4, end: 13 }] };
  updateDraft('ch_marks', { text: `/important ${text}`, marks: { uncertain: marks.uncertain.map((m) => ({ ...m, start: m.start + 11, end: m.end + 11 })), dictated: [{ start: 15, end: 24 }] } });
  await enter('ch_marks');
  assert.equal(sent[0].body, text);
  assert.deepEqual(sent[0].marks, marks, 'moved to the sent text');
  assert.equal(draftFor('ch_marks').peek().marks, undefined, 'the fresh draft has none');
  updateDraft('ch_marks', { text: 'typed only' });
  await send('ch_marks', 'typed only', 'normal');
  assert.equal('marks' in sent[1], false, 'no marks key without marks');
  fail = true;
  updateDraft('ch_marks', { text, marks });
  await send('ch_marks', text, 'normal');
  fail = false;
  assert.deepEqual(draftFor('ch_marks').peek().marks, marks, 'back with the text');
  updateDraft('ch_marks', { text: `${text}!` });
  assert.deepEqual(draftFor('ch_marks').peek().marks, marks, 'typing after them keeps them (updateDraft moves marks along)');
  updateDraft('ch_marks', { text: 'ask Kodax now!' });
  assert.equal(draftFor('ch_marks').peek().marks?.uncertain, undefined, 'typing into the unsure word drops it');
});
