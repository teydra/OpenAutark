// A <chat> block into a chat where a part of this agent stays (splits/stays.ts). That part answers there, so the block of the main
// part, or of another part, does not go out beside it: chat-out.ts holds it, as chat.send does (tools/builtin/chat-send.ts).
// While the turn can still be told, it reads who stays there, and the block it writes again goes out. None of the chat's new lines
// stand in that note: they are the part's. Once the turn can no longer be told (its final text), the part gets the words and
// decides. A wake for the turn's own thread, as for other held blocks, would go round without end: its next final block there
// would be held again, because the lines there never count as read by it.
// The words name the block without its tag: an answer that repeats them would open a block to that chat, and what follows the
// tag would go there instead of to whoever asked.
// Owns: these words and which block they are for. Never: posts, or holds a block itself.

import type { RuntimeServices } from '../contracts.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import { partIn, partName, type StayingPart } from '../context/stay-words.ts';
import type { ChatBlock } from './chat-blocks.ts';
import { notePart } from './note-part.ts';

/** The part of this agent that stays in the chat; undefined: none does, or it is the one that writes (`splitId`). */
export function otherPartIn(services: RuntimeServices, agentId: string, conversationId: string, splitId?: string): StayingPart | undefined {
  try {
    const part = partIn(services, agentId, conversationId);
    return part?.split.id === splitId ? undefined : part;
  } catch (error) {
    services.log.warn('the look for a part that stays failed', { conversationId, error: String(error) });
    return undefined;
  }
}

/** What the turn reads while it still works. */
export const staysNote = (to: string, part: StayingPart): string =>
  `My chat block to ${to} is held: my ${partName(part)} stays there and answers there. What it should know I tell it (agents.split_tell {to: ${part.split.idx}, group: "${part.group.id}", text}). If my words should go out all the same, I write the block again.`;

/** What the next turn reads of a block its part got. */
export const handedNote = (to: string, part: StayingPart): string =>
  `My chat block to ${to} went to my ${partName(part)} and not into the chat: it stays there and answers there.`;

/** Gives the part the words of a block that did not go out. False: it takes none any more. */
export async function handWords(services: RuntimeServices, agentId: string, splitId: string | undefined, part: StayingPart, to: string, block: ChatBlock): Promise<boolean> {
  const writer = splitId ? services.splits?.get(splitId)?.split : undefined;
  const from = writer ? `My other part #${writer.idx} “${excerpt(writer.title, 80)}”` : 'My origin';
  const files = block.files.length ? ` Its files: ${block.files.join(', ')}.` : '';
  const note = `${from} ended its turn with a chat block to ${to}. I stay there, so it came to me, and nobody there has read it.${files} What answers someone there or is new to them I say there now myself; only what I said there already I let be. Its words:\n${block.body}`;
  return (await notePart(services, agentId, part.split.id, note)) !== undefined;
}
