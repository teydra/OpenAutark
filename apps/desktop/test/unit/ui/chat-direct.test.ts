// Who opens the default 1:1 directly from "Message" on the owner's window, a phone link and a person's device (chats.direct from the real
// handler table – src/ui/chat/direct.ts), and the
// composer's /important (the level of the next message, or its text sent at that level; no /silent –
// src/ui/chat/composer/slash.ts).
// Owns: these assertions. Never: renders (the window check: test/ui/stability-window.test.mjs).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { sessionInfo } from '../../../src/runtime/rpc/handlers/session.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import { directReachable } from '../../../src/ui/chat/direct.ts';
import { session } from '../../../src/ui/lib/session.ts';

const table = createHandlerTable();
const device = (): ClientScope => ({ kind: 'device', deviceId: 'dv_phone', secure: true });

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
