// A chat whose only agent is in a private space carries that space, so what was done there stays the space's
// (knowledge/acl.ts openRunPlace) – also the chats from before the agent moved in (a new chat takes the space when it is
// made, create.ts). Moving the agent out unmarks nothing, like a chat started in the space; into another private space, the
// new one counts. Each PC marks its own rows: the agent's space travels in the agent's row, and a chat's row from a PC that
// has no mark does not take it away (devices/sync/chat-ref.ts privateKept). updated_at stays: a mark is no edit of the chat,
// and must not win over a rename or an archive made elsewhere. Archived chats count too, and a task's own chat with one agent.
// Owns: that mark. Never: unmarks, announces (no screen reads a chat's space), or marks a voice room, an app-owned chat or a
// chat with several agents.

import type { Logger, RuntimeServices } from '../contracts.ts';

type Deps = Pick<RuntimeServices, 'db' | 'bus'> & { log?: Pick<Logger, 'warn'> };

/** Chats whose only agent is in a private space they do not carry yet. */
const UNMARKED = `SELECT c.id, a.space_id AS space FROM members m
  JOIN agents a ON a.id = m.member_id
  JOIN spaces p ON p.id = a.space_id AND p.kind = 'private'
  JOIN conversations c ON c.id = m.conversation_id
  WHERE m.kind = 'agent' AND m.left_at IS NULL AND c.space_id IS NOT a.space_id
    AND (SELECT COUNT(*) FROM members o WHERE o.conversation_id = c.id AND o.kind = 'agent' AND o.left_at IS NULL) = 1
    AND json_extract(c.settings, '$.system') IS NULL AND json_extract(c.settings, '$.room') IS NOT 1
    AND json_extract(c.settings, '$.everyone') IS NOT 1`;

/**
 * Marks what is unmarked now (main.ts, at start), then an agent's chats when the org announces it (a move, here or on a
 * linked PC), a space's when it is saved (one can turn private) and a chat when it is announced. Right after, not inside: a microtask, which reads
 * what was committed. Never throws: a failure is logged. Returns the unsubscribe.
 */
export function keepPrivateChats(s: Deps): () => void {
  let stopped = false;
  const queued = new Set<string>();
  const mark = (only = '', ...bound: string[]): void => {
    try {
      const rows = s.db.all<{ id: string; space: string }>(UNMARKED + only, bound);
      if (rows.length) s.db.tx(() => { for (const row of rows) s.db.run('UPDATE conversations SET space_id = ? WHERE id = ?', [row.space, row.id]); });
    } catch (error) {
      s.log?.warn('chats of an agent in a private space not marked', { error: String(error) });
    }
  };
  const soon = (only: string, id: string): void => {
    const key = only + id;
    if (queued.has(key)) return;
    queued.add(key);
    queueMicrotask(() => { queued.delete(key); if (!stopped) mark(only, id); });
  };
  mark();
  const offs = [
    s.bus.on('agent.upserted', (agent) => { if (agent.spaceId) soon(' AND a.id = ?', agent.id); }),
    s.bus.on('space.upserted', (space) => { if (space.kind === 'private') soon(' AND a.space_id = ?', space.id); }),
    s.bus.on('conversation.upserted', (chat) => soon(' AND c.id = ?', chat.id)),
  ];
  return () => { stopped = true; for (const off of offs) off(); };
}
