// The security mode after the first run, window side (owner 19.11.2026; before: B-085's careful PC access):
// src/ui/onboarding/security-mode.ts setSecurityMode sends the app's line to the Manager first (one clientId per
// direction until a try went through) and only then writes settings.json `security` (security-model.ts switchMode);
// src/ui/onboarding/ai-notice.ts secureNotice is the quiet line while the company is in Secure mode, whose action opens
// Settings › Security (where the mode change needs the double confirm) – never a one-click switch.
// Owns: these assertions only. Never: a real runtime, a socket or a window.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SECURE_NOTICE_ID, SECURE_NOTICE_PRIORITY, secureNotice, type SecureNoticeInput } from '../../../src/ui/onboarding/ai-notice.ts';
import { SECURE_MODE_LINE, setSecurityMode, TRUST_MODE_LINE } from '../../../src/ui/onboarding/security-mode.ts';
import { NOTICE_PRIORITY } from '../../../src/ui/shell/notices.ts';
import type { SessionInfo } from '../../../src/shared/api/methods.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { securityDefaults, type SecurityMode } from '../../../src/shared/model/security-settings.ts';
import type { Settings } from '../../../src/shared/model/system.ts';
import { SECURE_NOTICE } from '../../../src/shared/text/permission-words.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { loadSession, session } from '../../../src/ui/lib/session.ts';
import { allAgents, conversations, settings } from '../../../src/ui/lib/store.ts';

const input = (mode: SecurityMode | undefined, extra: Partial<SecureNoticeInput> = {}): SecureNoticeInput => ({
  settings: { onboarding: { completed: true, step: 'done' }, ...(mode ? { security: securityDefaults(mode) } : {}) },
  loaded: true, writable: true, ...extra,
});

/** Every rpc call setSecurityMode makes, in order; `fail` makes that method throw once. */
function stubRpc(fail?: string) {
  const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  let failing = fail;
  Object.assign(rpc, {
    call: async (method: string, params: Record<string, unknown>) => {
      calls.push({ method, params });
      if (method === failing) { failing = undefined; throw new Error(`${method} refused`); }
      if (method === 'chats.direct') return { ...managerChat, id: 'ch_direct', chatRef: 'ref_direct' };
      if (method === 'settings.update') return settings.value;
      return { id: 'ms_1' };
    },
  });
  return calls;
}

const owner = (allowedMethods: string[] = []) => ({ kind: 'owner', chatRefs: true, capabilities: [], secure: true, allowedMethods }) as unknown as SessionInfo;
const managerChat = { id: 'ch_boss', chatRef: 'ref_boss', settings: {}, createdAt: 1, members: [{ memberId: 'ag_boss', kind: 'agent' }, { memberId: HUMAN_ID, kind: 'human' }] };

async function world(mode: SecurityMode = 'trust', chats: unknown[] = [managerChat]) {
  settings.value = { onboarding: { completed: true, step: 'done' }, security: securityDefaults(mode) } as unknown as Settings;
  await loadSession(async () => owner());
  allAgents.value = [{ id: 'ag_boss', name: 'Manager', mode: 'manager', template: 'manager', createdAt: 1 }] as never;
  conversations.value = chats as never;
}

test('setSecurityMode secure: one line to the Manager\'s first chat as the person, with a clientId, then the section', async () => {
  await world('trust');
  const calls = stubRpc();
  await setSecurityMode('secure');
  assert.deepEqual(calls.map((call) => call.method), ['messages.send', 'settings.update']);
  assert.equal(calls[0].params.conversationId, 'ch_boss');
  assert.equal(calls[0].params.body, SECURE_MODE_LINE);
  assert.deepEqual(calls[0].params.mentions, ['ag_boss']);
  assert.match(String(calls[0].params.clientId), /^msg_/);
  assert.equal(calls[0].params.chatRef, 'ref_boss');
  assert.deepEqual(calls[1].params, { security: securityDefaults('secure') }, 'a company only ever in Trust AI starts Secure from its defaults');
});

test('setSecurityMode: the same mode does nothing; no first chat – the default 1:1 from chats.direct', async () => {
  await world('secure');
  let calls = stubRpc();
  await setSecurityMode('secure');
  assert.deepEqual(calls, []);
  await world('secure', []);
  calls = stubRpc();
  await setSecurityMode('trust');
  assert.deepEqual(calls.map((call) => call.method), ['chats.direct', 'messages.send', 'settings.update']);
  assert.equal(calls[1].params.body, TRUST_MODE_LINE);
  assert.equal(calls[1].params.chatRef, 'ref_direct');
  // 2.1.82: Trust AI's Yes on money, publishing and messages (Secure's Ask there kept Trust AI asking); the rest waits for the way back
  assert.deepEqual(calls[2].params, { security: { ...securityDefaults('secure'), mode: 'trust', money: 'yes', publish: 'yes', message: 'yes' } }, 'Secure values wait for the way back');
});

test('setSecurityMode: a refused send leaves the mode; the retry and a double click carry the same clientId', async () => {
  await world('trust');
  const calls = stubRpc('messages.send');
  await assert.rejects(setSecurityMode('secure'), /messages\.send refused/);
  assert.deepEqual(calls.map((call) => call.method), ['messages.send'], 'no settings write');
  await Promise.all([setSecurityMode('secure'), setSecurityMode('secure')]);
  const sends = calls.filter((call) => call.method === 'messages.send');
  assert.equal(new Set(sends.map((call) => call.params.clientId)).size, 1, 'one clientId: the chat service keeps one message');
  await world('trust');
  const next = stubRpc();
  await setSecurityMode('secure');
  assert.notEqual(next[0].params.clientId, sends[0].params.clientId, 'a new one after a try went through');
});

test('a retry keeps its author, chat and message id, never a reassigned number', async () => {
  await world();
  const calls = stubRpc('settings.update');
  await assert.rejects(setSecurityMode('secure'), /settings.update refused/);
  const old = calls[0].params;
  const other = { ...managerChat, chatRef: 'ref_other' };
  await world('trust', [other]);
  await assert.rejects(setSecurityMode('secure'), /reconnect/);
  assert.equal(calls.length, 2, 'neither another Manager chat nor a settings write');
  await world('trust', [other, { ...managerChat, id: 'renumbered' }]);
  session.value = owner();
  await assert.rejects(setSecurityMode('secure'), /reconnect/);
  assert.equal(calls.length, 2, 'a cached session cannot send');
  await loadSession(async () => owner());
  await setSecurityMode('secure');
  assert.deepEqual(calls[2].params, { ...old, conversationId: 'renumbered' });
});
