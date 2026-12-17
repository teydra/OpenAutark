// Chat lines of the read tools (B-050 K5): chat.read and chat.search show a message exactly as the agent's context
// does – context/render.ts renderMessages: its label (chat, author, time, #seq), level, task link, reply, the Telegram
// note, files – each message on its own, plus the file ids a <chat files="…"> block can attach again. An edit or delete notice is left out where the context leaves
// it out (render.ts changeNotice over the whole page). One message asked for by seq comes whole, once – its line with
// the full body (render.ts cuts a long body elsewhere and points to chat.read for the rest).
// Owns: that framing. Never: a line format of its own (render.ts owns it), or images.

import type { Message } from '../../../shared/model/chat.ts';
import type { ToolContext } from '../types.ts';
import { renderContext } from '../../context/delta.ts';
import { changeNotice, lineIndex, renderMessages, type RenderContext } from '../../context/render.ts';
import { matchAt } from '../../../shared/text/normalize.ts';
import { clip } from './util.ts';

const fileIds = (message: Pick<Message, 'attachments'>) => (message.attachments.length ? `[files: ${message.attachments.map((file) => `${file.name} (${file.fileId})`).join(', ')}]` : '');

/** One message as the context renders it ('' when the context shows nothing for it); `whole`: its body uncut. */
function rendered(rctx: RenderContext, message: Message, whole = false): string {
  return renderMessages(rctx, [message], { images: false, whole }).lines.join('\n');
}

/** chat.read: the page in seq order; `full`: each message with its whole body (chat.read of one line by its seq).
 *  `room`: the characters the caller keeps, newest first – a longer page tells every change: its line may be the one cut. */
export function readLines(ctx: ToolContext, messages: Message[], options: { full?: boolean; room?: number } = {}): string[] {
  const rctx = renderContext(ctx.services, ctx.agent.id);
  const { byId, latest } = lineIndex(messages);
  const page = (held: ReadonlyMap<string, Message>) => messages.flatMap((message) => {
    if (message.kind === 'status' && changeNotice(rctx, message, held, latest) === null) return []; // as in the context
    const line = rendered(rctx, message, options.full === true);
    return line ? [[line, fileIds(message)].filter(Boolean).join('\n')] : [];
  });
  const lines = page(byId);
  return lines.join('\n').length < (options.room ?? Infinity) ? lines : page(new Map());
}

/** chat.search: each hit as its line (its label names chat and #seq) with the matching snippet for the body, then its files – the matching names first. */
export function hitLines(ctx: ToolContext, hits: Array<{ message: Message; snippet: string }>, query: string): string[] {
  const rctx = renderContext(ctx.services, ctx.agent.id);
  return hits.map(({ message, snippet }) => {
    const named = (file: Message['attachments'][number]) => Number(matchAt(file.name, query) >= 0);
    const files = [...message.attachments].sort((a, b) => named(b) - named(a));
    const body = clip(snippet, 400) || '(file)'; // without words the context renders no label
    const line = rendered(rctx, { ...message, body, attachments: [], meta: { ...message.meta, marks: undefined } }); // B-082: marks fit only the whole body
    const more = files.length > 5 ? ` +${files.length - 5} more` : '';
    return [line || `${message.conversationId} #${message.seq} ${body}`, fileIds({ attachments: files.slice(0, 5) }) + more].filter(Boolean).join('\n');
  });
}
