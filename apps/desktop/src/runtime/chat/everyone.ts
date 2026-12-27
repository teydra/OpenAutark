// Chats with everyone in them (settings.everyone; the meeting a company starts with has it, chat/company-room.ts): each
// person of the company is a member, also who joins later – quietly, so nobody is rung and no line is posted. Who left such a
// chat or was taken out of it stays out, until they join the company anew; who is only invited comes in once they joined.
// Agents are added by hand, as in any chat.
// Owns: adding those people – at the start, when a person comes and when a chat gets the setting. Never: removes anyone, or
// adds to a chat of the company on a member's PC (the company's PCs decide who is in; the person's own chats there have it too).

import { SYSTEM_ID } from '../../shared/ids.ts';
import type { RuntimeServices } from '../contracts.ts';
import { isSeat } from '../devices/sync/home.ts';
import { fromCompany } from '../devices/sync/own-room.ts';
import { isRestricted } from '../../shared/model/meeting.ts';

type Services = Pick<RuntimeServices, 'db' | 'chats' | 'bus' | 'log'>;

/** The company's people who are not in chat `id` and did not leave it themselves (leaving the company ends every membership). */
const missing = (s: Services, id: string): string[] => s.db.all<{ id: string }>(
  `SELECT p.id FROM people p LEFT JOIN members m ON m.conversation_id = ? AND m.member_id = p.id
   WHERE p.status = 'active' AND p.id <> 'human' AND (m.member_id IS NULL OR (m.left_at IS NOT NULL
     AND EXISTS (SELECT 1 FROM people_audit a WHERE a.person_id = p.id AND a.action = 'revoked' AND a.at >= m.left_at)))
   ORDER BY p.created_at, p.id`, [id]).map((row) => row.id);

function invite(s: Services, id: string): void {
  try {
    const settings = s.chats.get(id)?.settings;
    if (!settings?.everyone || isRestricted(settings) || (isSeat(s.db) && fromCompany(s.db, id))) return;
    const add = missing(s, id);
    if (add.length) s.chats.setMembers(id, { add }, SYSTEM_ID, { quiet: true });
  } catch (error) {
    s.log.warn('not everyone added to a chat', { id, error: String(error) });
  }
}

/** Keeps those chats complete from now on. Returns the listeners' removal. */
export function keepEveryoneIn(s: Services): () => void {
  const all = (): void => { // `defaultRoom`: the same setting by its older name (shared/model/from-row.ts)
    for (const { id } of s.db.all<{ id: string }>("SELECT id FROM conversations WHERE settings LIKE '%\"everyone\"%' OR settings LIKE '%\"defaultRoom\"%'")) invite(s, id);
  };
  all();
  const offs = [
    s.bus.on('person.upserted', all),
    s.bus.on('conversation.upserted', (chat) => { if (chat.settings.everyone) invite(s, chat.id); }),
  ];
  return () => { for (const off of offs) off(); };
}
