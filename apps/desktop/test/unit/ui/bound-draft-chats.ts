// Composer tests give both the summary and the saved row an opaque reference. A test can
// change either address without changing that reference. Never load storage before the test installs it.
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';

export const ref = (id: string) => 'thread:/' + id;
export const target = (conversationId: string) => ({ conversationId, chatRef: ref(conversationId) });
export const refs = (...ids: string[]): Record<string, string> => Object.fromEntries(ids.map((id) => [id, ref(id)]));
export const summary = (id: string, chatRef = ref(id)): ConversationSummary => ({
  id, chatRef, title: 'Launch', titleNamed: true, createdBy: 'human', pinned: false, settings: {},
  lastSeq: 0, createdAt: 1, updatedAt: 1, members: [], unread: 0, openTasks: 0,
});

export async function showChats(...ids: string[]): Promise<void> {
  const { conversations } = await import('../../../src/ui/lib/store.ts');
  conversations.value = ids.map((id) => summary(id));
}

export const plainPrefix = (scope: string) => 'draft-row-v2:' + encodeURIComponent(scope) + ':';
export const plainKey = (scope: string, id: string) => plainPrefix(scope) + encodeURIComponent(ref(id));
export const pickedKey = (scope: string, id: string) => 'picked-draft-v2:' + encodeURIComponent(scope) + '/' + encodeURIComponent(ref(id));
