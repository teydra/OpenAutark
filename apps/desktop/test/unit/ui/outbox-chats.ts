// The summaries a phone has even offline. The durable reference is deliberately not the displayed number.
// Owns: fake chat identities and expected storage keys. Never: installs a session or opens a connection.
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';

export const ref = (id: string) => 'ref/' + id;
export const binding = (id: string, scope = 'owner') => ({
  chatRef: ref(id),
  recordKey: 'composer-v2:' + encodeURIComponent(scope) + ':' + encodeURIComponent(ref(id)),
});
export const lineSlot = (id: string, message: string, scope = 'owner') => 'chat-v2:' + binding(id, scope).recordKey + ':' + message;
export const draftSlot = (id: string, scope = 'owner') => 'draft-row-v2:' + encodeURIComponent(scope) + ':' + encodeURIComponent(ref(id));

export async function showChats(...ids: string[]): Promise<void> {
  const { conversations } = await import('../../../src/ui/lib/store.ts');
  conversations.value = ids.map((id) => ({ id, chatRef: ref(id), members: [{ memberId: 'ag_eva', kind: 'agent' }] } as unknown as ConversationSummary));
}
