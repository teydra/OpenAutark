// Sending the composer's draft (split from Composer.tsx): Send, /important with text
// (composer/slash.ts) and the Plus menu's "Send as important" send the whole draft –the text (or the command's text), its
// files (a held dictation piece too), secret handles, how it was dictated (SM8) and its hidden marks (B-082 `marks`, only
// when it has some) and the message it replies to – at one level.
// B-083 (owner 08.11.: "Die soll es einfach selbst erkennen"): no Ultra hint any more – the agent splits itself when it pays.
// Schlank 26.11.2026: the line goes into the page's chat outbox (pending-sends.ts) under a message id made here; the
// field empties at once and the draft is fresh for the next message (level back to normal); once the outbox holds the
// line the saved draft is emptied too. The outbox gives the line to the PC and, on a refusal, back to the field – the
// composer never waits on the network for it.
// Einfach-Runde 29.11.2026: the draft becomes the outbox entry – the same object (`...saved`) with the id, the time and what
// goes out added; no second copy of its fields is made.
// 16.11.2026: a key in the text is stored by the runtime before the message (runtime/secrets/text-capture.ts); the
// message comes back with its handle, and one notice in the status line says so (message-keys.ts noteSavedKeys).
// 2.1.114: the recordings of the draft's takes go along (draft-takes.ts), named by the marks – with the line's speech, how
// they were recorded.
// A Send waiting on dictation keeps its original audience, just like a Send waiting on the PC.
// Owns: turning the draft into one outbox line. Never: parses commands (slash.ts), delivers, or renders.

import { newId } from '../../../shared/ids.ts';
import { draftFor, draftTarget, emptyForSend, flushDraft, savedRevisions, type SendLevel } from './draft.ts';
import { takeDraftSpeech } from './draft-speech.ts';
import { marksFor } from './draft-marks.ts';
import { renameTakes, takesToSend } from './draft-takes.ts';
import { isLocalFile } from '../../lib/local-files.ts';
import { spokenFrom } from '../../lib/spoken-from.ts';
import { recordingsOf, recordKey } from './record-take.ts';
import { ownAttachments } from './draft-fields.ts';
import { queueLine } from '../pending-sends.ts';

export interface DraftSend {
  conversationId: string;
  /** For a Send that waited for dictation: the chat, audience and author at the tap. */
  chatRef?: string;
  roomPublished?: string;
  recordKey?: string;
  /** The text to send: the draft's, or a level command's text. */
  body: string;
  level: SendLevel;
  /** The agents the sent text @mentions (composer/target.ts mentionsIn). */
  mentions: (body: string) => string[];
  /** The message id of a line already shown while dictating (Composer.tsx). */
  id?: string;
}

/** Hands the draft to the outbox; true once a PC holds the line (false: it waits for one, or came back to the field). */
export function sendDraft(send: DraftSend): Promise<boolean> {
  const { conversationId, level } = send;
  const target = draftTarget(conversationId);
  const key = recordKey(conversationId);
  if (!key || !target || (send.chatRef !== undefined && send.chatRef !== target.chatRef)
    || (send.recordKey !== undefined && send.recordKey !== key)) return Promise.resolve(false);
  const id = send.id ?? newId('msg');
  const saved = draftFor(conversationId).peek();
  const body = send.body.trim(), mentions = send.mentions(body);
  const fitting = marksFor(saved.text, saved.marks, body);
  const { files, held, names } = takesToSend(conversationId, fitting);
  const attachments = [...saved.attachments, ...files];
  if (!ownAttachments(attachments, target.chatRef) || key !== recordKey(conversationId) || draftFor(conversationId).peek() !== saved) return Promise.resolve(false);
  const speech = takeDraftSpeech(conversationId, saved.attachments);
  const sentMarks = renameTakes(fitting, names);
  const marks = renameTakes(saved.marks, names); // a refused line comes back with its takes
  const recordings = recordingsOf(saved.attachments, key);
  // A line whose file can't be stored lives in memory only: the saved draft keeps its words, the last typed ones too, until a PC has it.
  if (saved.attachments.some((file) => isLocalFile(file.fileId))) flushDraft(conversationId);
  const draftRevisions = savedRevisions(conversationId);
  const kept = emptyForSend(conversationId);
  return queueLine({
    ...saved, ...(marks ? { marks } : {}), attachments,
    id, ...target, roomPublished: send.roomPublished, at: Date.now(), body, mentions, as: level, draftRevisions,
    ...(speech ? { speech: { ...speech, from: spokenFrom(speech.recording ? 'voice' : 'field') } } : {}),
    ...(sentMarks ? { sentMarks } : {}), ...(held ? { held } : {}),
    recordKey: key, ...(recordings.length ? { recordings } : {}),
  }, kept);
}
