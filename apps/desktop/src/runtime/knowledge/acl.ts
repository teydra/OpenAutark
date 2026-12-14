// Which memory folders are an agent's: company, its branch, its own folder, its chats, the references, every free top folder, and –
// so that agents under one manager find each other's knowledge without asking – the folders of its teammates in the same branch
// (same manager, its own reports, its manager). Never another branch's folder. Relevance, not a permission: it decides what a
// search offers.
// Owns: that rule. Never: ranking or writing.

import type { Db } from '../db/database.ts';

/** Branch and chat memberships of an agent. */
export function agentReach(db: Db, agentId: string): { spaceId?: string; conversations: string[] } {
  const agent = db.get<{ space_id: string | null }>('SELECT space_id FROM agents WHERE id = ?', [agentId]);
  const rows = db.all<{ conversation_id: string }>(
    'SELECT conversation_id FROM members WHERE member_id = ? AND left_at IS NULL ORDER BY conversation_id', [agentId]);
  return { spaceId: agent?.space_id ?? undefined, conversations: rows.map((row) => row.conversation_id) };
}

/** The teammates whose notes a search offers too: id → name. */
export function teammates(db: Db, agentId: string): Map<string, string> {
  const me = db.get<{ space_id: string | null; manager_id: string | null }>('SELECT space_id, manager_id FROM agents WHERE id = ?', [agentId]);
  if (!me) return new Map();
  const rows = db.all<{ id: string; name: string }>(
    'SELECT id, name FROM agents WHERE archived_at IS NULL AND id != ? AND space_id IS ? AND (manager_id IS ? OR manager_id = ? OR id = ?)',
    [agentId, me.space_id, me.manager_id, agentId, me.manager_id]);
  return new Map(rows.map((row) => [row.id, row.name]));
}

/** Does the memory note `rel` belong to what `agentId` reaches? */
export function reaches(db: Db, agentId: string, mates: ReadonlyMap<string, string> = teammates(db, agentId)): (rel: string) => boolean {
  const { spaceId, conversations } = agentReach(db, agentId);
  const chats = new Set(conversations);
  return (rel) => {
    const [top, owner] = rel.split('/');
    if (top === 'agents') return owner === agentId || mates.has(owner);
    if (top === 'branches') return owner === spaceId;
    if (top === 'chats') return chats.has(owner);
    return true;
  };
}
