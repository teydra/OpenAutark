// A chat's number routes a row; only its reference identifies it across number changes.
// Owns: settling independently migrated copies, and re-offering history with its parent.
// Never: aliases a draft, pending send, recording or receipt to another reference.

import { randomUUID } from 'node:crypto';
import type { ConversationSettings } from '../../../shared/model/chat.ts';
import { laterKeep } from '../../chat/keep.ts';
import { json, type Db } from '../../db/database.ts';
import type { Entry } from './feed.ts';
import type { State, Wire } from './kinds/kind.ts';

const migrated = (ref: unknown): ref is string => typeof ref === 'string' && ref.startsWith('prior_');

/** Two PCs may already have the exact same version when each upgrades. Take only the
 * winning reference, not a second copy of the other fields. A member follows the company.
 * Called after access and precedence checks, only for a company PC's word. */
export function settledChat(wire: Wire, line: Entry, member: boolean, read: () => State | undefined): State | undefined {
  if (wire.k !== 'conversations' || line.gone || wire.l <= 0 || wire.l !== line.l || wire.at !== line.at || wire.by !== line.by) return;
  const ref = wire.s?.chat_ref;
  if (!migrated(ref)) return;
  const here = read();
  if (!here || !migrated(here.chat_ref) || here.chat_ref === ref || (!member && here.chat_ref > ref)) return;
  return { ...here, chat_ref: ref };
}

/** A winning row replaces the previous identity (migration 159 retires its draft).
 * Return true when this PC kept a later history setting. */
export function writeChat(db: Db, row: State, existed: boolean, put: (chat: State) => void): boolean {
  const id = String(row.id);
  const here = existed ? db.get<{ settings: string; chat_ref: string }>('SELECT settings, chat_ref FROM conversations WHERE id = ?', [id]) : undefined;
  const later = here && laterKeep(json<ConversationSettings>(here.settings, {}), json<ConversationSettings>(String(row.settings), {}));
  // An old writer cannot attest that this number still denotes the previous chat.
  const ref = typeof row.chat_ref === 'string' && row.chat_ref ? row.chat_ref : `prior_${randomUUID()}`;
  if (later) row.settings = JSON.stringify(later);
  put({ ...row, chat_ref: ref });
  if (here && here.chat_ref !== ref && migrated(here.chat_ref) && migrated(ref)) {
    // Committed history only. Re-sample those lines for phones; don't turn them into
    // new edits or translate the original sender's proof in message.meta.chatRef.
    db.run(
      `WITH replay AS MATERIALIZED (
         SELECT f.id, (SELECT MAX(seq) FROM feed) + ROW_NUMBER() OVER (ORDER BY f.seq) AS place
         FROM messages m JOIN feed f ON f.kind = 'messages' AND f.id = m.id
         WHERE m.conversation_id = ? AND f.gone = 0
       ) UPDATE feed SET seq = replay.place FROM replay WHERE feed.kind = 'messages' AND feed.id = replay.id`,
      [id],
    );
  }
  return Boolean(later);
}
