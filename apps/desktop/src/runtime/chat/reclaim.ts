// Files a chat deletion or a message deletion may free (MM6): collected while the rows still
// exist and handed to the blob clean-up of the store (files/cleanup.ts decides – it removes
// only files nothing else uses, never younger than 60 s, never while an agent works with
// them). A changed draft frees nothing: the composer clears it right before sending.
// A message that goes here because it is old (old-lines.ts) frees nothing either: another PC may still show it and get its
// files from this one. What it held is noted under its id. The note keeps those files from the clean-up (references.ts
// firstUse) until the message is deleted on a PC that still has it (devices/sync/tables.ts) or its chat is (lifecycle.ts).
// Owns: which file ids a chat (its draft and its mini-app takes included) and a message hold, and those notes.
// Never: removes anything itself or queues anything for a store without a clean-up (test fakes).

import type { Conversation, Message } from '../../shared/model/chat.ts';
import { toMessage } from '../../shared/model/from-row.ts';
import { json, type Db } from '../db/database.ts';
import { reclaimerOf } from '../files/cleanup.ts';
import { FILE_ID, OLD_LINE_FILES_NS, unqueuedIds } from '../files/references.ts';
import { blockFileIds } from '../media/outputs.ts';
import { MediaRepo } from '../media/repo.ts';
import { FileRepo } from '../store/files.ts';
import { KvRepo } from '../store/kv.ts';
import { APP_FILES_NS } from '../tasks/app-files.ts';

/** kv keys `<messageId>:…` of the messages of chat `?`. */
export const OF_CHAT_MESSAGE = `substr(key, 1, instr(key, ':') - 1) IN (SELECT id FROM messages WHERE conversation_id = ?)`;
/** The same keys of `count` messages, each a parameter. */
export const ofMessages = (count: number): string => `substr(key, 1, instr(key, ':') - 1) IN (${Array.from({ length: count }, () => '?').join(', ')})`;

const attachmentIds = (list: unknown): string[] => (Array.isArray(list) ? list : [])
  .map((item) => (item && typeof item === 'object' ? (item as { fileId?: unknown }).fileId : undefined))
  .filter((id): id is string => typeof id === 'string' && FILE_ID.test(id));

/** The files of one APP_FILES_NS value. */
const takeIds = (value: string): string[] => {
  const listed = json<{ ids?: unknown } | null>(value, null)?.ids;
  return (Array.isArray(listed) ? listed : []).filter((id): id is string => typeof id === 'string' && FILE_ID.test(id));
};

/** True when the store has a clean-up (collecting ids is skipped otherwise). */
export function canReclaim(files: unknown): boolean {
  return reclaimerOf(files) !== undefined;
}

/** Attachments and ```ui block files of one message. */
export function messageFileIds(message: Pick<Message, 'kind' | 'body' | 'attachments'>): string[] {
  const ids = new Set(attachmentIds(message.attachments));
  if (message.kind === 'text') for (const id of blockFileIds(message.body)) ids.add(id);
  return [...ids];
}

/** Every file a chat holds: its media rows, attachments and block files, its draft and its picture. */
export function chatFileIds(db: Db, conversation: Pick<Conversation, 'id' | 'settings'>, draft?: readonly unknown[]): string[] {
  const ids = new Set(new MediaRepo(db).fileIdsIn(conversation.id));
  const rows = db.all<{ attachments: string }>(`SELECT attachments FROM messages WHERE conversation_id = ? AND attachments <> '[]'`, [conversation.id]);
  for (const row of rows) for (const id of attachmentIds(json<unknown[]>(row.attachments, []))) ids.add(id);
  const fenced = db.all<{ body: string }>(
    `SELECT body FROM messages WHERE conversation_id = ? AND kind = 'text' AND (instr(body, '\`\`\`') > 0 OR instr(body, '~~~') > 0)`, [conversation.id]);
  for (const row of fenced) for (const id of blockFileIds(row.body)) ids.add(id);
  for (const id of attachmentIds(draft)) ids.add(id);
  if (conversation.settings.image && FILE_ID.test(conversation.settings.image)) ids.add(conversation.settings.image);
  return [...ids];
}

/**
 * X03: the takes registered for the chat's mini-app to-dos (kv APP_FILES_NS, keyed
 * `<messageId>:<block>`, value {ids, bytes}). Their entries go with the chat (chat/lifecycle.ts),
 * so nothing holds them any more. A take already queued is left out: it keeps its due time (a hold).
 */
export function chatAppTakes(db: Db, conversationId: string): string[] {
  const rows = db.all<{ value: string }>(`SELECT value FROM kv WHERE ns = ? AND ${OF_CHAT_MESSAGE}`, [APP_FILES_NS, conversationId]);
  return unqueuedIds(db, [...new Set(rows.flatMap((row) => takeIds(row.value)))]);
}

/** What an old message held: `files` go to the clean-up when the note ends. Those its text only `named` do not, as with a message that stands. */
interface OldLine { chat: string; files: string[]; named?: string[] }

/** Notes what these messages of one chat hold, right before they go as old ones: in the same transaction, while their takes are listed. */
export function noteOldLines(db: Db, chatRef: string, ids: readonly string[], now: number): void {
  const [kv, stored] = [new KvRepo(db), new FileRepo(db)];
  const takes = db.all<{ key: string; value: string }>(`SELECT key, value FROM kv WHERE ns = ? AND ${ofMessages(ids.length)}`, [APP_FILES_NS, ...ids]);
  for (const row of db.all(`SELECT * FROM messages WHERE id IN (${ids.map(() => '?').join(', ')})`, [...ids])) {
    const message = toMessage(row);
    const taken = takes.filter(({ key }) => key.startsWith(`${message.id}:`)).flatMap(({ value }) => takeIds(value));
    const files = [...new Set([...messageFileIds(message), ...taken])];
    const inText = message.kind === 'status' ? [] : message.body.match(/(?<![a-z0-9])[a-f0-9]{64}(?![a-z0-9])/g) ?? [];
    const named = [...new Set(inText)].filter((id) => !files.includes(id) && stored.get(id));
    if (files.length || named.length) kv.set(OLD_LINE_FILES_NS, message.id, { chat: chatRef, files, ...(named.length ? { named } : {}) } satisfies OldLine, now);
  }
}

/** The chat of an old message that held files, by its reference. */
export const oldLineChat = (db: Db, messageId: string): string | undefined => new KvRepo(db).get<OldLine>(OLD_LINE_FILES_NS, messageId)?.chat;

/** Ends the note of one old message, or those of a whole chat; returns the files it held that are not queued yet. */
export function forgetOldLines(db: Db, of: { message: string } | { chatRef: string }): string[] {
  const [where, value] = 'message' in of ? ['key = ?', of.message] : [`json_extract(value, '$.chat') = ?`, of.chatRef];
  const rows = db.all<{ value: string }>(`DELETE FROM kv WHERE ns = ? AND ${where} RETURNING value`, [OLD_LINE_FILES_NS, value]);
  return unqueuedIds(db, [...new Set(rows.flatMap((row) => json<OldLine>(row.value, { chat: '', files: [] }).files))]);
}

/** The chat took another reference (devices/sync/chat-ref.ts writeChat): its notes go along, or they would hold nothing. */
export function moveOldLines(db: Db, from: string, to: string): void {
  db.run(`UPDATE kv SET value = json_set(value, '$.chat', ?) WHERE ns = ? AND json_extract(value, '$.chat') = ?`, [to, OLD_LINE_FILES_NS, from]);
}

/** Hands file ids to the store's clean-up; never throws (a deletion must not fail on it). */
export function queueReclaim(files: unknown, ids: readonly string[]): void {
  if (!ids.length) return;
  try { reclaimerOf(files)?.reclaim(ids); } catch { /* the clean-up logs its own failures */ }
}
