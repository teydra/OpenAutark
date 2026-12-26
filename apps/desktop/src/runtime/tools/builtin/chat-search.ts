// Owns: chat.read with a query – the lines of one chat or all of the agent's chats that hold its words (chat.search
// before 19.12.2026, now an old name of chat.read). Both search modes use the same local turn and active membership checks;
// the registry asks for a verified local agent and withholds a replayed result for such a call (chat.ts localAgentOnly,
// suppressResultReplay).
import { WorkforceError } from '../../../shared/errors.ts';
import type { ToolContext, ToolOutput } from '../types.ts';
import { localAgentId, text } from '../types.ts';
import { goneBefore } from '../../context/gone-lines.ts';
import { hitLines } from './chat-lines.ts';
import { resolveChat } from './util.ts';

/** Hits a search shows when the call names no limit, and the most it shows. */
export const SEARCH_LIMIT = 10;
export const SEARCH_MAX = 50;

/** A call of chat.read that searches (an empty query too: the schema refuses it). */
export const searches = (args: Record<string, unknown>): boolean => args.query !== undefined;

export function searchChats(args: { query: string; chat?: string; limit?: number }, ctx: ToolContext): ToolOutput {
  const memberId = localAgentId(ctx);
  if (!memberId) throw new WorkforceError('forbidden', 'Chat search requires a verified agent of this company.');
  if (args.chat) resolveChat(ctx, args.chat);
  const limit = Math.min(args.limit ?? SEARCH_LIMIT, SEARCH_MAX);
  const hits = ctx.services.chats.search(args.query, { conversationId: args.chat, memberId, limit });
  const gone = args.chat ? goneBefore(ctx.services, args.chat) : undefined; // the words may have stood there
  return text([...(hits.length ? hitLines(ctx, hits, args.query) : ['No matches.']), ...(gone ? [gone] : [])].join('\n'));
}
