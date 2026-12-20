// Gap b1 G4 (owner, company-2 #83: "dass die KI theoretisch auch die Möglichkeit hat, das zu machen"): an agent sends a
// voice message like a person does – media.speak with send: the spoken file goes into this chat as my line, its words the
// body and the file marked as what the body says (meta.dictation), so it shows as a player with its words folded below
// (ui/chat/message-rows.ts spokenFile), exactly like a person's voice message (runtime/chat/speech-meta.ts).
// Owns: that one line. Never: making the speech (media-generate-flow.ts).

import type { Attachment } from '../../../shared/model/chat.ts';
import type { MediaInfo } from '../../../shared/model/media.ts';
import type { ToolContext } from '../types.ts';

/** The voice message's attachment from the stored speech. */
export const voiceAttachment = (info: MediaInfo): Attachment => ({
  fileId: info.fileId, name: info.name, mime: info.mime, size: info.size ?? 0, ...(info.durationMs ? { durationMs: info.durationMs } : {}),
});

/** Sends the stored speech into the run's chat as my voice message; the fields tell the result what happened. */
export function sendVoiceMessage(ctx: Pick<ToolContext, 'agent' | 'conversationId' | 'services'>, text: string, info: MediaInfo): Record<string, unknown> {
  if (!ctx.conversationId) return { sent: false, sendNote: 'This run has no chat of mine, so nothing was sent: attach the fileId to a message.' };
  const message = ctx.services.chats.send({
    conversationId: ctx.conversationId, body: text.trim(), authorId: ctx.agent.id, authorKind: 'agent',
    attachments: [voiceAttachment(info)], meta: { dictation: { fileId: info.fileId } },
  });
  return { sent: true, messageId: message.id, sendNote: 'Sent into this chat as my voice message, its words below it: I do not repeat them.' };
}
