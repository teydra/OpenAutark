// Who may read a row: its source row's scope, never who was in the chat (crosscheck A–D, 12.12.2026). Scopes are Rebuild A
// §2's – the company or one person – and A's one module decides them (branch vera/rebuild-a-scope). Until it is merged every
// row is the company's; then the body of scopeOf below is that module's scopeOf(row). The same stand-in stands on step 1's
// branch (moritz/d-ranges, same path and names): the two are one file when both are merged.
// Owns: the one call for a row's scope. Never: a rule of its own about chats, members or people.

import type { Message } from '../../shared/model/chat.ts';
import type { Run } from '../../shared/model/runs.ts';

/** The row a scope comes from: a chat's message, or a run (its principal's scope, A §2). */
export type ScopeOf = (row: Message | Run) => 'company' | `user:${string}`;

export const scopeOf: ScopeOf = () => 'company'; // Rebuild A §2: replace with `return aScopeOf(row)` when A's module is merged
