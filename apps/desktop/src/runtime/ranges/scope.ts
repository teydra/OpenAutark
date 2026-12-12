// Who may get a range back: its source row's scope, never who was in the chat (crosscheck A–D, 12.12.2026). Scopes are
// Rebuild A §2's – the company or one person – and A's one module decides them. Until it is in main every row is the
// company's; then the body of scopeOf below is A's call (branch vera/rebuild-a-scope, runtime/scope.ts):
//   aScopeOf(db, 'trigger' in row ? { kind: 'run', run: row } : { kind: 'message', conversationId: row.conversationId })
// and RangeScope (shared/model/ranges.ts) becomes A's Scope.
// Owns: the one call the tagger makes for a row's scope. Never: a rule of its own about chats, members or people.

import type { Message } from '../../shared/model/chat.ts';
import type { Run } from '../../shared/model/runs.ts';
import type { Db } from '../db/database.ts';

/** The row a range's scope comes from: a chat's message, or the run whose items it covers (its principal's scope, A §2).
 *  Undefined: neither the company's nor one person's (a 1:1 of two people) – such a row is not tagged. */
export type ScopeOf = (db: Db, row: Message | Run) => 'company' | `user:${number}` | undefined;

export const scopeOf: ScopeOf = () => 'company';
