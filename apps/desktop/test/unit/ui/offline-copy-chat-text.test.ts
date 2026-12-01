// FCMX0UP4 (condition B): the device's copy (src/ui/pwa/offline-cache.ts) never keeps received chat
// text – no lastPreview.text, no conversation.draft – with or without the opt-in copy of recent messages, and a copy
// written before the update is cleaned at the first start after it, also without the PC.
// Owns: these assertions only. Never: a real IndexedDB or phone.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';
import { OFFLINE_VERSION, currentCopy, readCopy, restoreOfflineCopy } from '../../../src/ui/pwa/offline-cache.ts';
import type { OfflineCopy } from '../../../src/ui/pwa/offline-cache.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';
import { session } from '../../../src/ui/lib/session.ts';
import { cachedAt, conversations, drafts, loaded } from '../../../src/ui/lib/store.ts';

const chat = (extra: Record<string, unknown> = {}) => ({
  id: 'ch_main', title: 'Manager', members: [], unread: 0, working: [], openTasks: 0,
  lastPreview: { authorId: 'ag_manager', text: 'The contract number is 4711', at: 5 }, draft: 'my half-written answer', ...extra,
}) as unknown as ConversationSummary;

function stored(): Record<string, unknown> {
  return {
    v: OFFLINE_VERSION, at: 1, session: null, settings: null, systemInfo: null, conversations: [chat()], agents: [], archivedAgents: [],
    todos: [], tasks: [], activity: [], accounts: [], drafts: { ch_main: 'own unsent draft' }, secretDrafts: {}, draftFiles: {}, calendarWindow: null,
  };
}

function reset(): void {
  loaded.value = false;
  cachedAt.value = null;
  session.value = null;
  conversations.value = [];
  drafts.value = {};
  rpc.status.value = 'connecting';
}

test('B: the copy written from live data keeps no lastPreview.text and no conversation.draft', () => {
  reset();
  try {
    conversations.value = [chat()];
    const copy = currentCopy(7);
    const text = JSON.stringify(copy);
    assert.equal(text.includes('4711'), false, 'no received text of the last line');
    assert.equal(text.includes('half-written'), false, 'no draft of the PC');
    assert.deepEqual(copy.conversations[0].lastPreview, { authorId: 'ag_manager', text: '', at: 5 }, 'who and when stay for the order');
    assert.equal(conversations.value[0].lastPreview?.text, 'The contract number is 4711', 'the live list in memory is untouched');
  } finally { reset(); }
});

test('B: a stored copy reads without that text, and an old copy is cleaned at the first start, offline too', async () => {
  reset();
  const written: OfflineCopy[] = [];
  try {
    assert.equal(JSON.stringify(readCopy(stored())).includes('4711'), false);
    rpc.status.value = 'closed'; // without the PC
    assert.equal(await restoreOfflineCopy(async () => stored(), async (copy) => { written.push(copy); }), true);
    assert.equal(written.length, 1, 'the cleaned copy is written back at once');
    assert.equal(JSON.stringify(written[0]).includes('4711'), false);
    assert.equal(JSON.stringify(written[0]).includes('half-written'), false);
    assert.equal(written[0].drafts.ch_main, 'own unsent draft', 'V1: the own unsent drafts stay');
    assert.equal(conversations.value[0].lastPreview?.text, '', 'nothing of it is shown either');
    reset();
    const clean = { ...stored(), conversations: [chat({ lastPreview: { authorId: 'a', text: '', at: 1 }, draft: undefined })] };
    delete clean.conversations[0].draft;
    await restoreOfflineCopy(async () => clean, async (copy) => { written.push(copy); });
    assert.equal(written.length, 1, 'a clean copy is not written again');
  } finally { reset(); }
});

Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (key: string) => key === 'wf.account' ? 'owner' : null,
  setItem: () => undefined,
} });
