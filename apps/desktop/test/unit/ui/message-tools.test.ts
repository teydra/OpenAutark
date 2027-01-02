// F30 (owner 16.11.2026): a message's Copy and Reply (src/ui/chat/message-tools.ts, MessageActions.tsx, MessageItem.tsx,
// chat.css). Copy selection uses only marked text touching the message; a touch long press's
// own one-word pick never counts, and on touch a long press selects natively (FCMWSYY3: no sheet of ours). Copy and Reply
// are two small icons in every finished text message's meta row – after the time on the left, before the markers in the
// own bubble – always rendered (nothing moves), seen on hover or focus, always on touch. reply() is the one way the menu,
// the icon and the phone's swipe answer a message: the draft's reply, never on a streaming or non-text row.
// Owns: these assertions. Never: renders or a real selection (the selection is a fake).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import type { ConversationSummary, Message } from '../../../src/shared/model/chat.ts';
import type { SessionInfo } from '../../../src/shared/api/methods.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { session } from '../../../src/ui/lib/session.ts';

(rpc as unknown as { onOpen: unknown }).onOpen = () => () => undefined;
(rpc as unknown as { call: unknown }).call = async () => ({ ok: true });
const { canReply, copyable, fingerDevice, menuSelection, reply, selectedIn } = await import('../../../src/ui/chat/message-tools.ts');
const { conversations } = await import('../../../src/ui/lib/store.ts');
const { draftFor } = await import('../../../src/ui/chat/composer/draft.ts');

const read = (file: string) => readFileSync(new URL(`../../../${file}`, import.meta.url), 'utf8');
const message = (patch: Partial<Message> = {}): Message => ({
  id: 'msg_1', conversationId: 'cv_tools', seq: 1, authorId: 'ag_mara', authorKind: 'agent', kind: 'text', body: 'Call **Anna** back at 10.', attachments: [], mentions: [],
  priority: 'normal', state: 'final', silent: false, meta: {}, createdAt: 1, ...patch,
}) as Message;

/** A fake selection of `text` whose range touches the nodes in `touches`. */
const selection = (text: string, touches: unknown[]) => ({
  isCollapsed: text.length === 0, rangeCount: text ? 1 : 0, toString: () => text,
  getRangeAt: () => ({ intersectsNode: (node: unknown) => touches.includes(node) }),
});

test('Copy selection uses only marked text touching the message', () => {
  const row = {} as Node;
  const other = {} as Node;
  assert.equal(selectedIn(row, selection('Anna back', [row])), 'Anna back', 'a selection inside the message');
  assert.equal(selectedIn(row, selection('elsewhere', [other])), '', 'a selection in another message is not this one\'s');
  assert.equal(selectedIn(row, selection('', [row])), '', 'no selection');
  assert.equal(selectedIn(row, selection('   ', [row])), '', 'only blanks selected');
  assert.equal(selectedIn(null, selection('Anna', [row])), '');
  assert.equal(menuSelection({ touch: false, at: row }, selection('Anna', [row])), 'Anna', 'the mouse\'s selection counts');
  assert.equal(menuSelection({ touch: true, at: row }, selection('Anna', [row])), '', 'a long press\'s one word is the browser\'s pick, not a selection to copy');
});

test('reply(): the draft answers the message; nothing on a streaming or non-text row or where this connection cannot send', () => {
  const owner = { kind: 'owner', allowedMethods: [], capabilities: [] } as unknown as SessionInfo;
  session.value = owner;
  conversations.value = [{ id: 'cv_tools', chatRef: 'ref:tools' } as ConversationSummary];
  assert.equal(reply(message()), true);
  assert.equal(draftFor('cv_tools').value.replyTo, 'msg_1');
  assert.equal(reply(message({ id: 'msg_2', state: 'streaming' })), false);
  assert.equal(reply(message({ id: 'msg_3', kind: 'status' })), false);
  assert.equal(draftFor('cv_tools').value.replyTo, 'msg_1', 'unchanged');
  assert.equal(reply(message({ id: 'msg_4', state: 'failed' })), true, 'a failed answer can be answered too (as the menu always could)');
  session.value = { kind: 'device', allowedMethods: ['messages.list'], capabilities: [] } as unknown as SessionInfo;
  assert.equal(canReply(message()), false);
  assert.equal(reply(message({ id: 'msg_5' })), false, 'a phone that may not send has no reply');
  assert.equal(draftFor('cv_tools').value.replyTo, undefined, 'its field is its own (composer/draft-fields.ts)');
  session.value = owner;
  assert.equal(draftFor('cv_tools').value.replyTo, 'msg_4', 'and the owner’s is as it was');
  session.value = null;
  assert.match(read('src/ui/chat/Composer.tsx'), /useEffect\(\(\) => \{ if \(replyTo\) fieldRef\.current\?\.focus\(\); \}, \[replyTo\]\);/, 'the composer takes the focus for the reply');
});
