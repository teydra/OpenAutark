// Point this one adapter at D's FindService when it lands. Until then use the authorized chat search,
// never read/decrypt the visible transcript or build a second index on the client.
// Owns: the one call behind "Search in this chat". Never: filters or ranks hits itself.
import { rpc } from '../../lib/rpc.ts';

export function findInChat(conversationId: string, text: string) {
  return rpc.call('chats.search', { text, conversationId, limit: 20 });
}
