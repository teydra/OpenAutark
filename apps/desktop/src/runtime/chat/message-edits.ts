// Editing and deleting a message. Everyone edits only their own text messages – the person's words never stand under
// another author. A change of own text in a chat with agents (an agent's: of a posted message, never a streaming
// placeholder; a plugin's own line too) gets a quiet 'note' line at the end of the log (details `edited`/`deleted`, `seq`, `by`, `at` –
// shared/model/message-changes.ts), which context/render.ts turns into "· CEO edited #12; it now reads: …" or
// "· CEO deleted their message from 11:05 (#12)"; the person's views hide these notices. A deleted text message of the
// person or a colleague leaves a quiet tombstone line (same seq and time, details.tombstone); the message goes with
// everything it held (chat/lifecycle.ts removeMessage). A title taken from the first line follows it (retitle).
// An agent's edited line is marked finished when its new text is (shared/text/chat-marks.ts), and loses the mark otherwise.
// demoteMessage stores a braked important line as normal.
// Owns: those rules and the notice and tombstone rows. Never: keeps the old text, wakes anyone or notifies the person.

import { HUMAN_ID, SYSTEM_ID, newId } from '../../shared/ids.ts';
import { WorkforceError } from '../../shared/errors.ts';
import type { Message, StatusLine } from '../../shared/model/chat.ts';
import { isPluginAuthor } from '../../shared/model/external-contacts.ts';
import { personalText } from '../../shared/model/message-changes.ts';
import { asks, FINISHED_SIGN, finishedBody, isFinished, takeFinished } from '../../shared/text/chat-marks.ts';
import { deriveTitle } from '../../shared/text/chat-names.ts';
import { removeMessage, type ChatCore } from './lifecycle.ts';

export function editMessage(core: ChatCore, message: Message, body: string, by: string): Message {
  if (by === HUMAN_ID ? !personalText(message) || message.authorId !== HUMAN_ID : by !== message.authorId) { // F-52: never a colleague's words
    const text = by === HUMAN_ID ? 'Only your own messages can be edited.' : 'Only the author can edit this message.';
    throw new WorkforceError('forbidden', text, { details: { messageId: message.id } });
  }
  if (message.state === 'streaming') throw new WorkforceError('conflict', 'This message is still being written.', { details: { messageId: message.id } });
  const { words, finished } = markedEdit(message, body);
  if (words === message.body && finished === isFinished(message)) return message;
  const was = message.body;
  message.body = words;
  if (finished !== isFinished(message)) message.meta = { ...message.meta, finished };
  message.editedAt = core.s.clock.now();
  core.msgs.update(message);
  retitle(core, message, was);
  core.s.bus.emit('message.updated', message);
  core.emitConversation(message.conversationId);
  if (personalText(message) || message.authorKind === 'agent' || isPluginAuthor(message.authorId)) notice(core, message, { edited: message.id }, by); // B-050 K3: every author alike
  return message;
}

/** The stored text of an edited line and whether it is marked finished: by the word at its start, or by the sign the line already had and still begins with. */
function markedEdit(message: Message, body: string): { words: string; finished: boolean } {
  if (message.authorKind !== 'agent' || message.kind !== 'text') return { words: body, finished: isFinished(message) };
  const mark = takeFinished(body);
  const finished = (mark.finished || (isFinished(message) && body.startsWith(FINISHED_SIGN))) && message.meta.level !== 'quiet' && !asks(mark.text);
  return { words: !mark.finished ? body : finished ? finishedBody(mark.text) : mark.text || FINISHED_SIGN, finished };
}

export function deleteMessage(core: ChatCore, message: Message, by: string): void {
  removeMessage(core, message, by);
  retitle(core, message, message.body);
  if (personalText(message) && (by === HUMAN_ID || by === message.authorId)) { // K3: a colleague's own line like the owner's
    tombstone(core, message);
    notice(core, message, { deleted: message.id, at: message.createdAt }, by);
  } else if (by === message.authorId && (message.authorKind === 'agent' || isPluginAuthor(message.authorId)) && message.kind === 'text' && message.state !== 'streaming') {
    // K10: other agents may hold its text. Never for a run's own placeholder that is still streaming (an internal
    // or empty answer, a held one, an interrupted turn – agents/turn-finish.ts, turn-guard.ts): it was never posted
    // as a line, so a notice would only tell colleagues about a message they never got (B-050 live test, 28.10.).
    notice(core, message, { deleted: message.id, at: message.createdAt }, by);
  }
}

/** An unnamed room (never the default 1:1) still titled by `was`, its first human line's words, takes that line's new words,
 * once it is deleted the next one's (never a call line's, as chat/service.ts send): no header keeps deleted words. */
export function retitle(core: ChatCore, message: Message, was: string): void {
  const chat = core.convs.get(message.conversationId);
  if (!chat || chat.titleNamed || chat.settings.direct || message.authorKind !== 'human' || message.kind !== 'text' || chat.title !== deriveTitle(was)) return;
  const row = core.s.db.get<{ id: string; seq: number }>(`SELECT id, seq FROM messages WHERE conversation_id = ? AND author_kind = 'human' AND kind = 'text' ORDER BY seq LIMIT 1`, [chat.id]);
  if (row && row.seq < message.seq) return; // an earlier line named it
  const first = row && core.msgs.get(row.id);
  chat.title = first && !first.meta.call ? deriveTitle(first.body) : '';
  chat.updatedAt = core.s.clock.now();
  core.convs.update(chat);
  core.emitConversation(chat.id);
}

function tombstone(core: ChatCore, message: Message): void {
  const stone = systemLine(core, message.conversationId, { type: 'note', text: 'Message deleted', details: { tombstone: message.id } }, message.createdAt);
  stone.seq = message.seq;
  core.msgs.insert(stone); // the deleted row freed its seq
  core.s.bus.emit('message.created', stone);
  core.emitConversation(message.conversationId);
}

/**
 * One notice per change, only when an agent other than `by` is a member: render.ts shows agents only
 * the newest per message, so repeated edits never read twice. Its seq is quiet (ConversationRepo.nextSeq):
 * a line only agents read leaves the chat's place in the person's list and its updatedAt alone.
 */
function notice(core: ChatCore, message: Message, change: { edited: string } | { deleted: string; at: number }, by: string): void {
  if (!core.convs.members(message.conversationId).some((member) => member.kind === 'agent' && member.memberId !== by)) return;
  const text = `Message #${message.seq} was ${'edited' in change ? 'edited' : 'deleted'}`;
  const line = systemLine(core, message.conversationId, { type: 'note', text, details: { ...change, seq: message.seq, by } }, core.s.clock.now());
  core.s.db.tx(() => {
    line.seq = core.convs.nextSeq(line.conversationId, line.createdAt, { quiet: true });
    core.msgs.insert(line);
  });
  core.s.bus.emit('message.created', line);
  core.emitConversation(line.conversationId);
}

/** B-050 K4: an important line past the important brake (chat/delivery.ts) is stored as normal – its badge and its push agree. */
export function demoteMessage(core: ChatCore, message: Message): void {
  if (message.priority !== 'important') return;
  message.priority = 'normal';
  core.msgs.update(message);
  core.s.bus.emit('message.updated', message);
  core.emitConversation(message.conversationId);
}

/** A quiet status row from the system; the caller sets its seq. */
function systemLine(core: ChatCore, conversationId: string, status: StatusLine, createdAt: number): Message {
  return {
    id: newId('msg', core.s.clock.now()), conversationId, seq: 0, authorId: SYSTEM_ID, authorKind: 'system',
    kind: 'status', body: status.text, attachments: [], mentions: [], priority: 'normal', state: 'final', silent: true, meta: { status },
    createdAt,
  };
}
