// A person's file upload into one of their chats (files.uploadChunk with `conversationId`, rpc/handlers/files.ts) – or, with
// none (''), for their own to-do (tasks.addLine's files: people/access.ts uploadedBy), like a screenshot:
// the chunks go through the same chunk sessions as the owner's (rpc/uploads.ts, under <temp>/people) and the
// finished file is recorded in person_uploads, so the person may read and attach it (people/access.ts). F13: a CEO
// also into a company chat (chatAccess) – sending it there makes them a member.
// Owns: that path and the rows. Never: limits beyond the chunk sessions' own.

import path from 'node:path';
import { WorkforceError } from '../../shared/errors.ts';
import type { ClientScope } from '../../shared/api/protocol.ts';
import type { FileRef } from '../../shared/model/system.ts';
import type { RuntimeServices } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import { stillHere } from '../rpc/actor.ts';
import { checkChatTarget } from '../rpc/chat-target.ts';
import { ChunkUploads, safeFileName } from '../rpc/uploads.ts';
import { chatAccess } from './access.ts';

export interface PersonChunk { uploadId: string; index: number; dataBase64: string; final: boolean; name: string; size?: number; conversationId: string; chatRef?: string }

const sessions = new WeakMap<object, ChunkUploads>();

/** One chunk of a person's upload into their chat; the final chunk answers the stored file (with their name). */
export async function personUpload(s: RuntimeServices, scope: Extract<ClientScope, { kind: 'person' }>, input: PersonChunk): Promise<{ received: number; file?: FileRef }> {
  const { personId, deviceId } = scope;
  const { conversationId, chatRef } = input;
  function checkAccess(): void {
    stillHere({ services: s, scope });
    checkChatTarget(s, conversationId, chatRef);
    if (!conversationId) return;
    const chat = s.chats.get(conversationId);
    if (!chat || !chatAccess(s.db, personId, chat)) throw new WorkforceError('not_found', 'Chat not found.', { details: { conversationId } });
  }
  checkAccess();
  let chunks = sessions.get(s);
  if (!chunks) sessions.set(s, (chunks = new ChunkUploads({ temp: path.join(s.paths.temp, 'people'), files: s.files, clock: s.clock, log: s.log })));
  const name = safeFileName(input.name);
  const result = await chunks.chunk({ ...input, name, mime: undefined, owner: `person:${personId}:${deviceId}` });
  // The number or access may have changed while storing the bytes. No await before recording the association.
  checkAccess();
  if (!result.file) return result;
  return { received: result.received, file: recordUpload(s, personId, result.file, name, conversationId) };
}

/** Records a stored file as the person's own upload ('' = in no chat) and answers it as they know it. */
export function recordUpload(s: Pick<RuntimeServices, 'db' | 'clock'>, personId: string, file: FileRef, name: string, conversationId: string): FileRef {
  const at = s.clock.now();
  s.db.run(
    `INSERT INTO person_uploads (file_id, person_id, conversation_id, name, size, created_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(person_id, file_id, conversation_id) DO UPDATE SET name = excluded.name, created_at = excluded.created_at`,
    [file.id, personId, conversationId, name, file.size, at],
  );
  return { ...file, name, createdAt: at };
}

/** The name the person gave a file they uploaded into that chat (undefined = not theirs there). */
export function uploadNameIn(db: Db, personId: string, fileId: string, conversationId: string): string | undefined {
  try {
    return db.get<{ name: string }>('SELECT name FROM person_uploads WHERE person_id = ? AND file_id = ? AND conversation_id = ?', [personId, fileId.toLowerCase(), conversationId])?.name;
  } catch {
    return undefined;
  }
}
