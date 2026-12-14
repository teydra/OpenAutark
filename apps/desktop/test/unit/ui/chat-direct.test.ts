// Who opens the default 1:1 directly from "Message" on the owner's window, a phone link and a person's device (chats.direct from the real
// handler table – src/ui/chat/direct.ts), and the
// composer's /important and /silent (the level of the next message, or its text sent at that level –
// src/ui/chat/composer/slash.ts).
// Owns: these assertions. Never: renders (the window check: test/ui/stability-window.test.mjs).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { sessionInfo } from '../../../src/runtime/rpc/handlers/session.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import type { ConversationSummary, MessageLevel } from '../../../src/shared/model/chat.ts';
import { directReachable } from '../../../src/ui/chat/direct.ts';
import { parseSlash, runSlash } from '../../../src/ui/chat/composer/slash.ts';
import { session } from '../../../src/ui/lib/session.ts';

const table = createHandlerTable();
const as = (scope: ClientScope): void => { session.value = sessionInfo(table, scope); };
const device = (): ClientScope => ({ kind: 'device', deviceId: 'dv_phone', secure: true });

test('direct: the owner and a phone open the default 1:1 themselves', () => {
  as({ kind: 'owner' });
  assert.equal(directReachable(), true);
  as(device());
  assert.equal(directReachable(), true, 'chats.direct belongs to the chat capability');
});

test('direct: permission to create a meeting room does not enable Message without chats.direct', () => {
  session.value = { ...sessionInfo(table, device()), allowedMethods: ['chats.create'] };
  assert.equal(directReachable(), false);
});

/** A colleague's device (F-52): the session lists exactly the person variants. */
const person = (): void => {
  session.value = { ...sessionInfo(table, { kind: 'person', personId: 'per_anna0000001', deviceId: 'dv_anna', tokenId: 'tk_anna', secure: true }), kind: 'person' };
};

test('direct: a person\'s device opens the default 1:1 with a colleague, an agent or the owner (chats.direct), not a new chat per click (K1)', () => {
  person();
  assert.equal(directReachable(), true);
  assert.ok(!(session.value?.allowedMethods as readonly string[] | undefined)?.includes('people.directChat'), 'one way: chats.direct');
});

test('slash: /important and /silent set the next message\'s level, or send their text at that level', async () => {
  as({ kind: 'owner' });
  assert.deepEqual(parseSlash('/silent'), { name: 'silent', arg: '' });
  assert.deepEqual(parseSlash('/silent  see the notes'), { name: 'silent', arg: 'see the notes' });
  const levels: MessageLevel[] = [];
  const sent: Array<{ body: string; level?: MessageLevel }> = [];
  const ctx = {
    chat: { id: 'ch_1' } as ConversationSummary, openSchedule: () => undefined, openModelMenu: () => undefined,
    setLevel: (level: MessageLevel) => { levels.push(level); },
    send: async (body: string, options?: { level?: MessageLevel }) => { sent.push({ body, level: options?.level }); return true; },
  };
  assert.equal(await runSlash({ name: 'silent', arg: '' }, ctx), true, 'the command clears the field');
  assert.equal(await runSlash({ name: 'important', arg: '' }, ctx), true);
  assert.deepEqual(levels, ['silent', 'important']);
  assert.equal(await runSlash({ name: 'silent', arg: 'see the notes' }, ctx), true);
  assert.equal(await runSlash({ name: 'important', arg: 'now please' }, ctx), true);
  assert.deepEqual(sent, [{ body: 'see the notes', level: 'silent' }, { body: 'now please', level: 'important' }]);
});
