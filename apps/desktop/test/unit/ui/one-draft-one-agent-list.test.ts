// Einfach-Runde 2, point 16 (30.11.2026): a chat's draft lives once – in its field's signal (src/ui/chat/composer/draft.ts) –
// and the chat list's "Draft: …" preview reads that signal (draftText), so it follows the field at once instead of a 600 ms
// mirror; the saved drafts (the PC's ui.state, this device's copy) go into the fields nobody changed here (seedDrafts). The
// agents are one list (lib/store.ts allAgents): active and archived are filters on `archivedAt`, so a restored agent is
// there once – never also still in an archived list.
// Owns: these assertions. Never: a real runtime (rpc.call and rpc.onOpen are fakes).

import { test } from 'node:test';
import { refs, showChats, summary } from './bound-draft-chats.ts';
import assert from 'node:assert/strict';
import { effect } from '@preact/signals';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';
import type { Agent } from '../../../src/shared/model/org.ts';
import { rpc } from '../../../src/ui/lib/rpc.ts';

(rpc as unknown as { onOpen: unknown }).onOpen = () => () => undefined;
const saved: string[] = [];
(rpc as unknown as { call: unknown }).call = async (method: string, params: { text?: string }) => { if (method === 'ui.saveDraft') saved.push(params.text ?? ''); return { ok: true }; };
const { loadSession } = await import('../../../src/ui/lib/session.ts');
rpc.status.value = 'open';
await loadSession(async () => ({ kind: 'owner', secure: true, chatRefs: true, allowedMethods: [] }));
await showChats('ch_copy', 'ch_mine', 'ch_new', 'ch_preview');
const { draftFor, draftText, flushDraft, seedDrafts, updateDraft } = await import('../../../src/ui/chat/composer/draft.ts');
const { rowPreview } = await import('../../../src/ui/chat/row-preview.ts');
const { agentMap, agents, allAgents, knownAgentMap, upsertById } = await import('../../../src/ui/lib/store.ts');

const chat = (id: string, draft?: string) => ({ ...summary(id), members: [{ memberId: 'human', kind: 'human' }], ...(draft ? { draft } : {}) }) as unknown as ConversationSummary;

test('the preview follows the field: every keystroke, at once – also for a chat that had no draft yet', () => {
  const seen: string[] = [];
  const stop = effect(() => { seen.push(draftText('ch_preview')); });
  try {
    updateDraft('ch_preview', { text: 'Call Anna' });
    assert.equal(seen[0], '');
    assert.equal(seen.at(-1), 'Call Anna', 'no wait for the save: the list reads the field itself');
    updateDraft('ch_preview', { text: 'Call Anna back' });
    assert.equal(seen.at(-1), 'Call Anna back');
    assert.equal(rowPreview(chat('ch_preview', draftText('ch_preview')), () => undefined), 'Draft: Call Anna back');
    assert.equal(saved.length, 0, 'the save still waits for its debounce');
    flushDraft('ch_preview');
    assert.equal(draftText('ch_preview'), 'Call Anna back', 'saving changes nothing the list shows');
  } finally { stop(); }
});

test('saved drafts fill the fields nobody changed here; a newer save replaces them, a draft changed here stays', () => {
  seedDrafts({ draftScope: 'owner', draftRefs: refs('ch_copy', 'ch_mine'), drafts: { ch_copy: 'from the copy', ch_mine: 'old save' } }); // this device's copy at start
  assert.equal(draftText('ch_copy'), 'from the copy');
  updateDraft('ch_mine', { text: 'typed here' });
  flushDraft('ch_mine');
  seedDrafts({ draftRefs: refs('ch_copy', 'ch_mine', 'ch_new'), drafts: { ch_copy: 'newer on the PC', ch_mine: 'old save', ch_new: 'from the phone' } }); // the PC's ui.state
  assert.equal(draftText('ch_copy'), 'newer on the PC', 'the PC is newer than the copy');
  assert.equal(draftText('ch_new'), 'from the phone');
  assert.equal(draftText('ch_mine'), 'typed here', 'changed on this page: never overwritten');
  seedDrafts({ draftRefs: refs('ch_mine'), drafts: { ch_mine: 'old save' } }); // a reconnect: the copy's draft was sent from another device meanwhile
  assert.equal(draftText('ch_copy'), '', 'a draft the save leaves out is empty again');
  assert.equal(draftFor('ch_copy').peek().text, '', 'the field and the preview are one');
});

test('one agent list: archiving and restoring move one row between the filters – a restored agent appears once', () => {
  const otto = { id: 'ag_otto', name: 'Otto', role: 'Support' } as Agent;
  allAgents.value = [otto, { id: 'ag_lena', name: 'Lena', role: 'Research' } as Agent];
  upsertById(allAgents, { ...otto, archivedAt: 5 }); // 'agent.upserted' after agents.archive (store-events.ts)
  assert.deepEqual(agents.value.map((agent) => agent.id), ['ag_lena']);
  assert.deepEqual(allAgents.value.filter((agent) => agent.archivedAt !== undefined).map((agent) => agent.id), ['ag_otto']);
  assert.equal(knownAgentMap.value.get('ag_otto')?.name, 'Otto', 'an archived agent still names its old chats');
  upsertById(allAgents, otto); // agents.restore's answer (team/menus.ts) …
  upsertById(allAgents, otto); // … and its 'agent.upserted'
  assert.deepEqual(agents.value.map((agent) => agent.id), ['ag_otto', 'ag_lena']);
  assert.ok(allAgents.value.every((agent) => agent.archivedAt === undefined), 'out of "Archived" the moment it is back');
  assert.equal(allAgents.value.length, 2, 'once');
  assert.equal(agentMap.value.size, 2);
  assert.equal(knownAgentMap.value.size, 2);
  allAgents.value = [];
});
