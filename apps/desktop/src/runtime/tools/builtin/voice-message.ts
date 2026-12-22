// An agent's voice message (media.speak with send, 2.1.122): its speech posted into a chat as its own line, the spoken words
// the body and the file marked meta.dictation – the same mark a person's voice message has, so the chat draws both alike
// (ui/chat/VoicePlayer.tsx, the words folded below), search finds it by its words and another agent reads it as text.
// It lands like a chat.send line: the same rooms (agents/chat-line.ts) and the same look at what others wrote meanwhile.
// All that can stop it is asked before the speech is made, so a message that cannot go out costs nothing.
// Owns: where a voice message may go, how long it is, what is spoken of a text, the result the agent reads. Never: makes the
// speech or books it (media-generate-flow.ts).

import type { MediaInfo } from '../../../shared/model/media.ts';
import { speakable } from '../../../shared/voice/conversation-parts.ts';
import { lineTarget, postLine } from '../../agents/chat-line.ts';
import { stripIdle } from '../../agents/idle-mark.ts';
import { lineList } from '../../agents/pre-send.ts';
import type { ToolContext, ToolOutput } from '../types.ts';
import { failure, json } from '../types.ts';
import { HELD_NEXT, unseenLines } from './chat-send.ts';

/** About two minutes of speech; an uncompressed WAV of that length still plays in the chat (ui/lib/files.ts PREVIEW_MAX). */
export const VOICE_MESSAGE_CHARS = 1800;
/** What the agent reads when no speech came: the message itself is still owed. */
export const UNSENT_NOTE = 'No voice message went out, so I write it instead.';

export interface VoiceMessageArgs { text: string; send?: boolean; to?: string; force?: boolean }

/** A voice message that may go out once its speech is there: the chat it belongs to, and the step that posts it. */
export interface Outgoing { chatId: string; post(info: MediaInfo): Promise<Record<string, unknown>> }

/** Whether this speech is meant as a message (a chat named in `to` says so as well). */
export const isVoiceMessage = (args: VoiceMessageArgs): boolean => args.send ?? args.to !== undefined;

const wordsOf = (args: VoiceMessageArgs): string => stripIdle(args.text).text.trim();

/** What is said of a text: a message's words without their Markdown, any other speech as it is given. */
export const spokenText = (args: VoiceMessageArgs): string => (isVoiceMessage(args) ? speakable(wordsOf(args)) : args.text);

/** The voice message these args ask for, or why it cannot go out now; undefined when the speech is only a file. */
export function voiceMessage(args: VoiceMessageArgs, ctx: ToolContext): Outgoing | ToolOutput | undefined {
  if (!isVoiceMessage(args)) return undefined;
  const to = args.to?.trim() || ctx.conversationId;
  if (!to) return failure('Nothing was sent: this run has no chat of mine. Give to: a chat or task id.');
  const spoken = spokenText(args);
  if (!spoken) return failure('Nothing was sent: the text has no words to say.');
  if (spoken.length > VOICE_MESSAGE_CHARS) return failure(`Nothing was sent: ${spoken.length} characters are too long to listen to (at most ${VOICE_MESSAGE_CHARS}, about two minutes). I say the gist and write the rest.`);
  const target = lineTarget(ctx.services, ctx.agent.id, to);
  if (!('conversationId' in target)) return failure(`Nothing was sent. ${'refused' in target ? target.refused : `I am no member of a chat ${to} (chat.list shows mine).`}`);
  const news = args.force || target.taskRoom ? [] : unseenLines(ctx, target.conversationId);
  if (news.length) return json({ ok: false, held: true, heldIn: [{ chatId: target.conversationId, newLines: lineList(news) }], next: HELD_NEXT });
  return {
    chatId: target.conversationId,
    async post(info) {
      try {
        const { message, fileErrors } = await postLine(ctx.services, {
          agentId: ctx.agent.id, runId: ctx.runId, to, target, level: 'normal', body: wordsOf(args), files: [info.fileId], meta: { dictation: { fileId: info.fileId } },
        });
        const sent = { chatId: message.conversationId, seq: message.seq };
        if (fileErrors.length) return { sent, note: `Only the words went out. ${fileErrors.join(' ')}` };
        return { sent, note: 'It is out as my voice message with its words below it, so I do not write them again.' };
      } catch (error) {
        ctx.services.log.warn('voice message not posted', { runId: ctx.runId, error: String(error) });
        return { ok: false, note: `The speech is stored, but it failed to post (${String(error).slice(0, 200)}). ${UNSENT_NOTE}` };
      }
    },
  };
}
