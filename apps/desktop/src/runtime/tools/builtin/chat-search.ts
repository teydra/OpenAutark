// Owns: the chat.search tool for one chat or all of the agent's chats.
// Both search modes use the same local turn and active membership checks.
import { WorkforceError } from '../../../shared/errors.ts';
import { localAgentId, text } from '../types.ts';
import { hitLines } from './chat-lines.ts';
import { clip, defineTool, internal, resolveChat } from './util.ts';

export const searchChats = defineTool<{ query: string; chatId?: string; limit?: number }>({
  name: 'chat.search',
  description: 'Searches the messages of all my chats; each hit comes back as its chat line.',
  inputSchema: { type: 'object', properties: { query: { type: 'string', minLength: 1 }, chatId: { type: 'string', description: 'One chat; default all of mine.' }, limit: { type: 'integer', minimum: 1, maximum: 50 } }, required: ['query'], additionalProperties: false },
  category: 'read',
  localAgentOnly: true,
  // Membership may have changed, and cached excerpts cannot be revalidated.
  suppressResultReplay: () => true,
  needs: {},
  describe: (args) => internal(`Search chats for "${clip(args.query, 60)}"`),
  async run(args, ctx) {
    const memberId = localAgentId(ctx);
    if (!memberId) throw new WorkforceError('forbidden', 'Chat search requires a verified agent of this company.');
    if (args.chatId) resolveChat(ctx, args.chatId, { read: true });
    const hits = ctx.services.chats.search(args.query, { conversationId: args.chatId, memberId, limit: args.limit ?? 10 });
    if (!hits.length) return text('No matches.');
    return text(hitLines(ctx, hits, args.query).join('\n'));
  },
});
